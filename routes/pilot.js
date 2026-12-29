const path = require('path');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const files = require('../services/pilotFiles');
const { encryptAccessKey, decryptAccessKey } = require('../utils/directAccessKey');
const { attempts, newKey, audit } = require('../middleware/directAccess');
const upload = multer({ limits: { files: 100, fields: 4, fieldSize: 64000, parts: 106 } }).array('files', 100);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const handler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, error, status = 400) => res.status(status).json({ error });
const active = '(delete_after IS NULL OR delete_after>now()) AND access_key_hash IS NOT NULL AND is_direct_access_enabled AND access_expires_at>now()';

async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}

module.exports = function register(app, pool, isAdmin) {
  const admin = '/admin/pilot', review = '/pilot/:id';
  app.use([admin, '/pilot'], (req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    next();
  });
  app.use(admin, isAdmin);
  app.use([review, admin + '/batch/:id'], (req,res,next) =>
    uuid.test(req.params.id) ? next() : fail(res,'Invalid batch.',404));
  const page = (req, res) => res.sendFile(path.resolve(__dirname, '../views/pilot.html'));
  app.get(admin, page);
  app.get(review, (req,res) => res.redirect('/applicants.html?job_id=' + req.params.id + '&mode=direct'));

  app.get(admin + '/history', handler(async (req, res) => {
    const { rows } = await pool.query(`SELECT b.id,b.title,b.company,b.created_at,b.access_expires_at,b.delete_after,
      b.is_direct_access_enabled, b.access_key_hash IS NOT NULL AS provisioned, count(c.id)::int AS total,
      count(*) FILTER (WHERE status='done')::int AS done,
      count(*) FILTER (WHERE status='failed')::int AS failed,
      count(*) FILTER (WHERE status='stopped')::int AS stopped
      FROM pilot_batches b LEFT JOIN pilot_cvs c ON c.batch_id=b.id
      GROUP BY b.id ORDER BY b.created_at DESC`);
    res.json(rows);
  }));

  app.post([admin, admin + '/batch/:id/add'], (req,res,next) => {
    if (!process.env.DEEPSEEK_API_KEY || Buffer.byteLength(process.env.DIRECT_ACCESS_SECRET || '') < 32)
      return fail(res, 'Configure DeepSeek and a persistent Direct Access secret first.', 503);
    if (!(Number(req.headers['content-length']) <= 50 * 1024 ** 2))
      return fail(res,'Upload up to 50 MB at a time.',413);
    upload(req,res,err => err ? fail(res,'Invalid upload. Select up to 100 files.') : next());
  }, handler(async (req,res) => {
    let id = req.params.id;
    const { company, title, description } = req.body;
    if (!id && [company,title,description].some((s,i) =>
      typeof s !== 'string' || !s.trim() || s.length > [160,200,16000][i] || s.includes('\0')))
      return fail(res,'Provide a company, job title and job description.');
    if (!req.files?.length) return fail(res,'Select CVs first.');
    let batch;
    try { batch = await files.run({ files: req.files }); }
    catch { return fail(res,'Archive processing stopped. Check the ZIP and limit uploads to 100 documents.'); }
    const { accepted, skipped } = batch;
    if (!accepted.length) return fail(res,'No usable files. ' + skipped.join(', '));
    await transaction(pool, async db => {
      if (!id) {
        const result = await db.query(`INSERT INTO pilot_batches(company,title,description,created_by,is_direct_access_enabled)
          VALUES($1,$2,$3,$4,false) RETURNING id`,
          [company.trim(),title.trim(),description.trim(),req.session.userId]);
        id = result.rows[0].id;
        await audit(db,req,'batch/'+id,'create');
      }
      for (const cv of accepted) {
        const inserted = await db.query(`INSERT INTO pilot_cvs(batch_id,filename,digest,content)
          VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [id,cv.filename,cv.digest,Buffer.from(cv.content)]);
        if (!inserted.rowCount) skipped.push(cv.filename + ' — duplicate');
      }
    });
    res.json({ id, skipped });
  }));

  app.post(admin + '/batch/:id/:action', handler(async (req,res) => {
    const { id, action } = req.params;
    if (action === 'retry') {
      await pool.query("UPDATE pilot_cvs SET status='queued',failure=NULL WHERE batch_id=$1 AND status IN ('failed','stopped')",[id]);
      return res.json({ id });
    }
    if (action === 'retention') {
      const days = req.body.days;
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365 ||
          req.body.confirmBatch !== id)) return fail(res,'Confirm the batch and choose 1–365 days.');
      const updated = await transaction(pool,async db => {
        const {rows:[row]} = await db.query(`UPDATE pilot_batches
          SET delete_after=now()+$2::int * interval '1 day'
          WHERE id=$1 AND (delete_after IS NULL OR delete_after>now()) RETURNING id,delete_after`,[id,days]);
        if (row) await audit(db,req,'batch/'+id,days === null ? 'cancel deletion' : 'delete after '+days+' days');
        return row;
      });
      if (!updated) return fail(res,'This batch is unavailable.',404);
      return res.json(updated);
    }
    if (action === 'delete') {
      await transaction(pool, async db => {
        await db.query('DELETE FROM pilot_batches WHERE id=$1',[id]);
        await audit(db,req,'batch/'+id,action);
      });
      return res.json({ id });
    }
    return manage(req,res,'pilot_batches',id,action);
  }));

  app.post('/admin/job-access/:jobId/:action', isAdmin, handler(async (req,res) => {
    if (!/^[1-9]\d*$/.test(req.params.jobId) || !['disable','extend'].includes(req.params.action))
      return fail(res,'Invalid job access request.');
    return manage(req,res,'jobs',req.params.jobId,req.params.action);
  }));

  async function manage(req,res,table,id,action) {
    const days = Number(req.body.days);
    if (action === 'extend' && (!Number.isInteger(days) || days < 1 || days > 365))
      return fail(res,'Choose 1–365 days.');
    if (!['disable','extend','rotate','reveal'].includes(action)) return fail(res,'Unknown action.');
    const key = action === 'rotate' ? newKey() : null;
    const hash = key && await bcrypt.hash(key,10);
    const row = await transaction(pool, async db => {
      let sql, params = [id];
      if (action === 'reveal') sql = `SELECT access_key_encrypted FROM ${table} WHERE id=$1 AND access_key_hash IS NOT NULL`;
      else {
        let change = 'is_direct_access_enabled=false,access_version=access_version+1';
        if (action === 'extend') {
          change = "is_direct_access_enabled=true,access_expires_at=now()+$2 * interval '1 day',access_version=access_version+1";
          params.push(days);
        }
        if (key) {
          change = "is_direct_access_enabled=true,access_expires_at=now()+interval '30 days',access_version=access_version+1,access_key_hash=$2,access_key_encrypted=$3";
          params.push(hash,encryptAccessKey(key));
        }
        sql = `UPDATE ${table} SET ${change} WHERE id=$1 AND access_key_hash IS NOT NULL RETURNING id`;
      }
      const result = await db.query(sql,params);
      if (result.rowCount) await audit(db,req,(table === 'jobs' ? 'job/' : 'batch/')+id,action);
      return result.rows[0];
    });
    if (!row) return fail(res,'Access record not found.',404);
    const password = action === 'reveal' ? decryptAccessKey(row.access_key_encrypted) : key;
    if (action === 'reveal' && !password) return fail(res,'Cannot decrypt password. Check the secret or rotate access.',409);
    res.json({ id,password });
  }

  const unlock = handler(async (req,res) => {
    const { id } = req.params, password = req.body.accessKey;
    const { rows: [batch] } = await pool.query(`SELECT access_key_hash,access_version FROM pilot_batches
      WHERE id=$1 AND ${active}`,[id]);
    if (!batch || typeof password !== 'string' || Buffer.byteLength(password)>72 ||
        !await bcrypt.compare(password,batch.access_key_hash)) return fail(res,'Incorrect password or inactive link.',401);
    req.session.pilot = { id, version: batch.access_version, until: Date.now()+21600000 };
    res.json({ success: true });
  });
  const authorize = handler(async (req,res,next) => {
    const grant = req.session.pilot;
    const { rows: [batch] } = await pool.query(`SELECT id,title,company,description,job_dossier FROM pilot_batches
      WHERE id=$1 AND access_version=$2 AND ${active}`,
      [req.params.id,grant?.id === req.params.id && grant.until > Date.now() ? grant.version : null]);
    if (!batch) {
      if (req.path.endsWith('/check-access')) return res.json({ success:true, authorized:false });
      return fail(res,'Access required.',req.originalUrl.startsWith('/api/') ? 403 : 401);
    }
    req.pilotBatch = batch;
    next();
  });
  require('./pilotDirect')(app,pool,{ authorize, unlock, attempts, handler, uuid });
  app.get(review + '/cv/:cv',authorize,handler(async (req,res) => {
    if (!uuid.test(req.params.cv)) return fail(res,'Unknown document.',404);
    const { rows: [cv] } = await pool.query('SELECT filename,content FROM pilot_cvs WHERE batch_id=$1 AND id=$2',
      [req.params.id,req.params.cv]);
    if (!cv) return fail(res,'Unknown document.',404);
    res.attachment(cv.filename).type('application/octet-stream').send(cv.content);
  }));
};
