const express = require('express');
const { randomUUID } = require('crypto');
const scoring = require('../services/candidateScoring');

// Match private UUIDs before the normal integer job routes. Negative application
// numbers are stable across sorting and can't identify a registered applicant.
module.exports = function pilotDirect(app, pool, { authorize, unlock, attempts, handler, uuid }) {
  const router = express.Router();
  router.param('id', (req, res, next, id) => {
    if (!uuid.test(id)) return next('router');
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.post('/jobs/:id/verify-access', ...attempts, unlock);
  router.post('/jobs/:id/clear-access', (req,res) => {
    if (req.session.pilot?.id === req.params.id) delete req.session.pilot;
    res.json({ success:true });
  });
  router.get('/jobs/:id/check-access', authorize, handler(async (req,res) => {
    const { rows:[stats] } = await pool.query(
      'SELECT 0 AS views_count,count(*)::int AS applicants_count FROM pilot_cvs WHERE batch_id=$1',[req.params.id]);
    res.json({ success:true, authorized:true, stats });
  }));
  router.get('/jobs/:id',authorize,(req,res) => res.json({ ...req.pilotBatch, imported:true }));
  router.get('/applications/job/:id',authorize,handler(async (req,res) => {
    const applications = await candidates(pool,req.params.id);
    res.json({ success:true, jobTitle:req.pilotBatch.title, applications });
  }));
  router.patch('/jobs/:id/imports/:number/status',authorize,handler(async (req,res) => {
    const { status } = req.body;
    if (!['pending','shortlisted','accepted','rejected'].includes(status) || !/^-[1-9]\d*$/.test(req.params.number))
      return res.status(400).json({ error:'Invalid candidate or stage.' });
    const result = await pool.query('UPDATE pilot_cvs SET stage=$3 WHERE batch_id=$1 AND application_no=$2 RETURNING id',
      [req.params.id,-Number(req.params.number),status]);
    if (!result.rowCount) return res.status(404).json({ error:'Unknown candidate.' });
    res.json({ success:true });
  }));
  router.post('/jobs/:id/bulk-reject',authorize,handler(async (req,res) => {
    const { targetStatuses, filters } = req.body;
    if (!Array.isArray(targetStatuses) || Object.keys(filters || {}).length)
      return res.status(400).json({ error:'Profile filters are unavailable for imported CVs.' });
    const result = await pool.query(`UPDATE pilot_cvs SET stage='rejected'
      WHERE batch_id=$1 AND stage=ANY($2::text[]) AND stage IN ('pending','shortlisted') RETURNING id`,
      [req.params.id,targetStatuses]);
    res.json({ success:true, message:result.rowCount + ' marked rejected. No emails sent.' });
  }));

  // Continue into the shared dossier and overview handlers after authorization.
  router.post('/ai/job-dossier/:id',authorize,(req,res,next)=>next('router'));
  router.get('/ai/overview/:id',authorize,(req,res,next)=>next('router'));

  router.post('/ai/analyze-job/:id',authorize,handler(async (req,res) => {
    const { applicationIds, additionalInstructions, focusAreas } = req.body;
    const ids = Array.isArray(applicationIds) ? applicationIds.map(Number) : null;
    if (ids && (!ids.length || ids.some(i=>!Number.isSafeInteger(i) || i>=0)))
      return res.status(400).json({error:'Select imported candidates.'});
    const instructions = String(additionalInstructions || '') + (Array.isArray(focusAreas) && focusAreas.length ?
      '\nPRIORITIZE THESE AREAS: ' + focusAreas.join(', ') + '.' : '');
    const options = scoring.settings({ ...req.body, instructions, source:'cv_only' });
    options.force = req.body.force === true;
    const runId = randomUUID();
    const result = await pool.query(`UPDATE pilot_cvs SET status='queued',failure=NULL,
      run_id=$3,analysis_options=$4,lease=NULL,started_at=NULL
      WHERE batch_id=$1 AND ($2::int[] IS NULL OR application_no=ANY($2))
      AND status NOT IN ('running','queued') RETURNING application_no`,
      [req.params.id,ids?.map(i=>-i) ?? null,runId,options]);
    if (!result.rowCount) return res.status(409).json({error:'Analysis already in progress or no candidates selected.'});
    res.json({success:true,runId,total:result.rowCount,startTime:new Date()});
  }));
  router.get('/ai/progress/:id',authorize,handler(async (req,res) => {
    const run = req.query.runId;
    if (run && !uuid.test(run)) return res.status(400).json({error:'Invalid run.'});
    const {rows:[stats]} = await pool.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE status IN ('done','failed','stopped'))::int AS processed,
      bool_or(status='stopped') AS stopped FROM pilot_cvs
      WHERE batch_id=$1 AND ($2::uuid IS NULL OR run_id=$2)`,[req.params.id,run || null]);
    res.json({success:true,...stats,status:stats.stopped || !stats.total ? 'stopped' : 'running'});
  }));
  router.post('/ai/stop-analysis/:id',authorize,handler(async (req,res) => {
    if (!uuid.test(req.body.runId)) return res.status(400).json({error:'Invalid run.'});
    await pool.query(`UPDATE pilot_cvs SET status='stopped' WHERE batch_id=$1 AND run_id=$2 AND status='queued'`,
      [req.params.id,req.body.runId]);
    res.json({success:true});
  }));
  app.use('/api',router);
};

async function candidates(db,id) {
  const {rows} = await db.query(`SELECT -application_no AS id, imported_at AS applied_at, stage AS status,
    id AS file_id, candidate,filename,contact_details,status AS analysis_status,failure,report,
    (report->>'score')::int AS match_score FROM pilot_cvs WHERE batch_id=$1
    ORDER BY match_score DESC NULLS LAST,application_no`,[id]);
  return rows.map(row => {
    const {filename,candidate,file_id,contact_details,report:raw,...fields} = row;
    const contact = contact_details || {};
    const report = JSON.parse(JSON.stringify(raw), (key,value) =>
      typeof value === 'string' ? value.replaceAll('<','‹').replaceAll('>','›') : value);
    // Legacy templates interpolate names directly into markup.
    const name = (candidate || filename.replace(/\.[^.]+$/,'')).replace(/[<>&"']/g,' ').trim() || 'Candidate';
    return { ...fields, imported:true,first_name:name,last_name:'',email:contact.email || '—',phone:contact.phone || '',
      skills:report?.skills_analysis?.matched?.join(', ') || '',
      cv_path:'/pilot/'+id+'/cv/'+file_id, profession:contact.profession || '',city:contact.city || '',job_id:id,
      verdict:row.analysis_status === 'failed' ? 'Error' : report?.verdict || 'Pending',
      ai_headline:row.failure || report?.headline,full_report:JSON.stringify(report || {}),
      pros_json:report?.pros,cons_json:report?.cons,detailed_strengths:report?.skills_analysis?.matched,
      detailed_weaknesses:report?.skills_analysis?.missing,interview_questions:report?.interview_guide };
  });
}
module.exports.candidates = candidates;
