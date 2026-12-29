const bcrypt = require('bcryptjs');
const { newKey } = require('../middleware/directAccess');
const { encryptAccessKey } = require('../utils/directAccessKey');
const scoring = require('./candidateScoring');
const files = require('./pilotFiles');
const { extractContacts } = require('./pilotContacts');

async function processNext(pool, parse = files.run, analyze = scoring.analyze) {
  const { rows: [cv] } = await pool.query(`
    WITH picked AS (
      SELECT c.id FROM pilot_cvs c JOIN pilot_batches b ON b.id=c.batch_id
      WHERE (b.delete_after IS NULL OR b.delete_after>now()) AND (status='queued'
        OR (status='running' AND started_at < now()-interval '15 minutes'))
      ORDER BY started_at NULLS FIRST, c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED
    )
    UPDATE pilot_cvs c SET status='running', started_at=now(), lease=gen_random_uuid()
    FROM picked, pilot_batches b WHERE c.id=picked.id AND b.id=c.batch_id
    RETURNING c.id,c.filename,c.content,c.lease,c.analysis_options,c.report,b.title,b.description,b.job_dossier`);
  if (!cv) return false;
  let contacts, candidate, report, failure = 'Could not read CV. Check for scans, encryption or damaged files.';
  try {
    const text = (await parse({ content: cv.content })).replaceAll('\0', '').trim();
    contacts = extractContacts(text);
    if (text.replace(/\s/g,'').length < 40) throw new Error();
    const heading = text.split(/[\r\n]/)[0].trim();
    candidate = /^[\p{L} .’'-]{3,65}$/u.test(heading) ? heading : cv.filename;
    failure = 'Analysis failed. Retry when the AI service is available.';
    report = await analyze({
      ...cv.analysis_options, previousReport: cv.report,
      job: { title: cv.title, description: cv.description, job_dossier: cv.job_dossier }, candidate: {},
      cvInfo: { text, status: { reason: 'uploaded_cv' } }, source: 'cv_only'
    });
    failure = null;
  } catch { /* Never persist parser errors or provider payloads containing personal data. */ }
  await pool.query(`UPDATE pilot_cvs SET status=$3,candidate=COALESCE($4,candidate),report=COALESCE($5,report),failure=$6,contact_details=COALESCE($7,contact_details,'{}'::jsonb),lease=NULL
    WHERE id=$1 AND lease=$2`, [cv.id, cv.lease, failure ? 'failed' : 'done', candidate, report, failure, contacts]);
  if (failure) void require('./operations').record('pilot',true);
  return true;
}

// Upgrade earlier imports locally, preserving reports, scores, and stage.
async function backfillContacts(pool, parse = files.run) {
  const { rows:[cv] } = await pool.query(`SELECT id,content FROM pilot_cvs
    WHERE contact_details IS NULL AND status NOT IN ('queued','running')
    ORDER BY application_no LIMIT 1`);
  if (!cv) return false;
  let contacts = {};
  try { contacts = extractContacts(await parse({ content:cv.content })); }
  catch { /* An unreadable file must not block the rest of the batch. */ }
  await pool.query('UPDATE pilot_cvs SET contact_details=$2 WHERE id=$1 AND contact_details IS NULL',
    [cv.id,contacts]);
  return true;
}

// Also run when idle so a restart between scoring and issuance is recoverable.
async function issueReadyPassword(pool) {
  const ready = `access_key_hash IS NULL
    AND EXISTS (SELECT 1 FROM pilot_cvs WHERE batch_id=b.id AND status='done')
    AND NOT EXISTS (SELECT 1 FROM pilot_cvs WHERE batch_id=b.id AND status IN ('queued','running'))`;
  const { rows:[batch] } = await pool.query(`SELECT id FROM pilot_batches b
    WHERE ${ready} ORDER BY created_at LIMIT 1`);
  if (!batch) return false;
  const password = newKey();
  const encrypted = encryptAccessKey(password);
  const hash = await bcrypt.hash(password,10);
  // Only one worker can issue a key. Retries and added CVs keep the existing password.
  await pool.query(`WITH issued AS (
    UPDATE pilot_batches b SET access_key_hash=$2,access_key_encrypted=$3,
      is_direct_access_enabled=true,access_expires_at=now()+interval '30 days'
    WHERE b.id=$1 AND ${ready} RETURNING id,created_by
  ) INSERT INTO direct_access_audit(admin_id,resource,action)
    SELECT created_by,'batch/' || id::text,'issue' FROM issued`,[batch.id,hash,encrypted]);
  return true;
}

async function purgeScheduled(pool) {
  return pool.query(`DELETE FROM pilot_batches WHERE delete_after IS NOT NULL AND delete_after <= now()`);
}

function start(pool) {
  let nextCleanup = 0;
  async function tick() {
    let delay = 10000;
    try {
      if (Date.now() >= nextCleanup) {
        await purgeScheduled(pool);
        nextCleanup = Date.now() + 60000;
      }
      const processed = process.env.DEEPSEEK_API_KEY && await processNext(pool);
      if (await issueReadyPassword(pool) || processed || await backfillContacts(pool)) delay = 100;
    } catch { void require('./operations').record('queue',true); require('../utils/logger').error('Pilot queue unavailable. Check database migration.'); }
    setTimeout(tick, delay).unref();
  }
  tick();
}
module.exports = { processNext, issueReadyPassword, backfillContacts, purgeScheduled, start };
