const express = require('express');
const { query, param, body } = require('express-validator');
const logger = require('../utils/logger');

module.exports = function registerApplicationsRoutes(app, pool, deps) {
  const {
    isAuthenticated,
    isEmployer,
    isEmployerOrDirectAccess,
    isEmployerVerified,
    isProfessional,
    isEmailVerified,
    upload,
    sendApplicationAcceptedEmail,
    sendApplicationRejectedEmail,
    sendApplicationInterviewScheduledEmail,
    handleValidationErrors
  } = deps;
  const router = express.Router();

  router.get(
    '/applications/check',
    isAuthenticated,
    [
      query('jobId').isInt({ min: 1 }),
      query('professionalId').isInt({ min: 1 })
    ],
    handleValidationErrors,
    async (req, res) => {
    let client;
    if (!req.session.userId || (req.session.userType !== 'professional' && req.session.userType !== 'freelancer' && req.session.userType !== 'admin')) {
        return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    const { jobId, professionalId } = req.query;
    if (!jobId || !professionalId) {
        return res.status(400).json({ success: false, error: 'Job ID and User ID are required.' });
    }
    try {
        client = await pool.connect();
        const result = await client.query('SELECT COUNT(*) AS count FROM applications WHERE job_id = $1 AND professional_id = $2', [jobId, professionalId]);
        const hasApplied = result.rows[0].count > 0;
        res.json({ success: true, hasApplied: hasApplied });
    } catch (err) {
        return res.status(500).json({ success: false, error: 'Database error while checking application status.' });
    } finally {
        if (client) client.release();
    }
    }
  );

  router.get(
    '/applications/job/:jobId',
    isEmployerOrDirectAccess,
    [param('jobId').isInt({ min: 1 })],
    handleValidationErrors,
    async (req, res) => {
    let client;
    const jobId = req.params.jobId;
    const employerId = req.session.userId;
    
    // Check if it's direct access and verify TTL (6 hours)
    const accessData = req.session.jobAccess ? (req.session.jobAccess[jobId] || req.session.jobAccess[String(jobId)]) : null;
    let isDirectAccess = false;
    
    if (accessData) {
      const SIX_HOURS = 6 * 60 * 60 * 1000;
      if (accessData.unlockedAt && (Date.now() - accessData.unlockedAt < SIX_HOURS)) {
        isDirectAccess = true;
      } else {
        // Session expired, clean up
        logger.info(`Direct access expired for job ${jobId}`);
        if (req.session.jobAccess) delete req.session.jobAccess[jobId];
      }
    }

    try {
      client = await pool.connect();
      const jobOwnerResult = await client.query('SELECT employer_id, title, is_confidential FROM jobs WHERE id = $1', [jobId]);
      const jobOwner = jobOwnerResult.rows[0];
      
      if (!jobOwner) {
        return res.status(404).json({ success: false, error: 'Job not found.' });
      }

      // Authorization check: Either must be the employer OR have valid direct access
      if (!isDirectAccess && jobOwner.employer_id !== employerId) {
        logger.warn('Access denied to job applications', {
          jobId,
          userId: employerId,
          userType: req.session.userType,
          isDirectAccess,
          hasSessionAccess: !!accessData
        });
        return res.status(403).json({ success: false, error: 'Access denied. Secure access required.' });
      }
      const result = await client.query(`
        SELECT
            a.id,
            a.job_id,
            a.professional_id,
            a.proposal_message,
            a.bid_amount,
            a.timeline,
            a.status,
            a.interview_at,
            a.interview_timezone,
            a.interview_message,
            a.applied_at,
            ae.match_score,
            u.first_name,
            u.last_name,
            u.slug,
            u.email,
            u.phone,
            u.city,
            u.gender,
            u.birthdate,
            u.profile_picture_url AS profile_picture,
            f.cv_path,
            f.skills,
            f.bio,
            f.interested_professions,
            j.job_type,
            j.currency,
            j.title AS job_title
        FROM applications a
        JOIN users u ON a.professional_id = u.id
        LEFT JOIN professionals f ON u.id = f.user_id
        LEFT JOIN application_ai_evaluations ae ON a.id = ae.application_id
        JOIN jobs j ON a.job_id = j.id
        WHERE a.job_id = $1
        ORDER BY
            CASE WHEN ae.match_score > 0 THEN 0 ELSE 1 END,
            ae.match_score DESC NULLS LAST,
            a.applied_at DESC
      `, [jobId]);
      const formattedApplications = result.rows.map(app => {
          if (!app.interested_professions) {
              app.interested_professions = [];
          }
          return app;
      });
      const jobTitle = jobOwner.title;
      res.json({ success: true, applications: formattedApplications, jobTitle: jobTitle });
    } catch (error) {
      res.status(500).json({ success: false, error: 'Server error.' });
    } finally {
      if (client) client.release();
    }
    }
  );

  router.patch(
    '/applications/:applicationId/status',
    upload.none(),
    [
      param('applicationId').isInt({ min: 1 }),
      body('status').isIn(['pending', 'accepted', 'rejected', 'interviewing', 'shortlisted']),
      body('rejectionReason').optional().trim().isLength({ max: 500 }),
      body('interviewAt').optional().isISO8601({ strict: true }),
      body('interviewTimezone').optional().isString().trim().isLength({ min: 1, max: 100 }),
      body('interviewMessage').optional().isString().trim().isLength({ max: 2000 })
    ],
    handleValidationErrors,
    async (req, res, next) => {
      let client;
      try {
        client = await pool.connect();
        const result = await client.query(`
          SELECT j.id AS job_id, j.employer_id
          FROM applications a
          JOIN jobs j ON j.id = a.job_id
          WHERE a.id = $1
        `, [req.params.applicationId]);
        const application = result.rows[0];

        if (!application) return next();

        const jobId = String(application.job_id);
        const accessData = req.session.jobAccess?.[jobId];
        const isDirectAccess = accessData?.unlockedAt
          && Date.now() - accessData.unlockedAt < 6 * 60 * 60 * 1000;
        const isJobOwner = req.session.userId
          && req.session.userType === 'employer'
          && String(application.employer_id) === String(req.session.userId);

        if (isDirectAccess || isJobOwner) return next();

        logger.warn('Direct access API request denied', {
          path: req.originalUrl,
          jobId,
          hasSession: !!req.session,
          hasJobAccess: !!req.session.jobAccess
        });
        return res.status(403).json({ error: 'Access Denied: Secure access required.' });
      } catch (error) {
        logger.error('Failed to authorize application status update:', error);
        return res.status(500).json({ success: false, error: 'Server error.' });
      } finally {
        if (client) client.release();
      }
    },
    async (req, res) => {
    let client;
    const applicationId = req.params.applicationId;
    const { status, rejectionReason, interviewAt, interviewTimezone, interviewMessage } = req.body;
    const employerId = req.session.userId;
    
    const validStatuses = ['pending', 'accepted', 'rejected', 'interviewing', 'shortlisted'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ success: false, error: 'Invalid application status.' });
    }
    if (status === 'interviewing') {
        if (!interviewAt || !interviewTimezone) {
            return res.status(400).json({ success: false, error: 'Interview date, time, and time zone are required.' });
        }
        if (new Date(interviewAt).getTime() <= Date.now()) {
            return res.status(400).json({ success: false, error: 'Interview date and time must be in the future.' });
        }
        try {
            new Intl.DateTimeFormat('en', { timeZone: interviewTimezone });
        } catch {
            return res.status(400).json({ success: false, error: 'Invalid interview time zone.' });
        }
    }
    try {
        client = await pool.connect();
        const applicationDetailsResult = await client.query(`
            SELECT a.status as current_status, j.id as job_id, j.employer_id, j.title, u.email, u.first_name, u.last_name
            FROM applications a
            JOIN jobs j ON a.job_id = j.id
            JOIN users u ON a.professional_id = u.id
            WHERE a.id = $1
        `, [applicationId]);
        const applicationDetails = applicationDetailsResult.rows[0];
        
        if (!applicationDetails) {
            return res.status(404).json({ success: false, error: 'Application not found.' });
        }

        const jobId = applicationDetails.job_id;
        const accessData = req.session.jobAccess?.[String(jobId)];
        const isDirectAccess = accessData?.unlockedAt
            && Date.now() - accessData.unlockedAt < 6 * 60 * 60 * 1000;

        if (!isDirectAccess && String(applicationDetails.employer_id) !== String(employerId)) {
            return res.status(403).json({ success: false, error: 'Access denied. You do not have permission to modify this application.' });
        }
        const updateResult = await client.query(`
            UPDATE applications
            SET status = $1,
                rejection_reason = $2,
                interview_at = CASE WHEN $1 = 'interviewing' THEN $3::timestamptz ELSE NULL END,
                interview_timezone = CASE WHEN $1 = 'interviewing' THEN $4 ELSE NULL END,
                interview_message = CASE WHEN $1 = 'interviewing' THEN $5 ELSE NULL END
            WHERE id = $6
            RETURNING id
        `, [
            status,
            status === 'rejected' ? rejectionReason || null : null,
            status === 'interviewing' ? interviewAt : null,
            status === 'interviewing' ? interviewTimezone : null,
            status === 'interviewing' ? interviewMessage || null : null,
            applicationId
        ]);
        if (updateResult.rowCount === 0) {
            return res.status(404).json({ success: false, error: 'Application not found or no changes made.' });
        }
        let emailSent = null;
        if (status === 'accepted') {
            const result = await sendApplicationAcceptedEmail(applicationDetails.email, applicationDetails.first_name, applicationDetails.title);
            emailSent = result.success;
        } else if (status === 'rejected') {
            const result = await sendApplicationRejectedEmail(applicationDetails.email, applicationDetails.first_name, applicationDetails.title, rejectionReason);
            emailSent = result.success;
        } else if (status === 'interviewing') {
            const result = await sendApplicationInterviewScheduledEmail(
                applicationDetails.email,
                applicationDetails.first_name,
                applicationDetails.title,
                interviewAt,
                interviewTimezone,
                interviewMessage || ''
            );
            emailSent = result.success;
        }
        if (emailSent === false) {
            logger.warn(`Application ${applicationId} status updated to ${status}, but notification email was not sent.`);
        }
        res.json({ success: true, emailSent, message: 'Application status updated successfully.' });
    } catch (error) {
        logger.error('Failed to update application status:', error);
        res.status(500).json({ success: false, error: 'Server error.' });
    } finally {
        if (client) client.release();
    }
    }
  );

  router.delete(
    '/user/applications/:applicationId',
    isAuthenticated,
    isProfessional,
    isEmailVerified,
    [param('applicationId').isInt({ min: 1 })],
    handleValidationErrors,
    async (req, res) => {
    let client;
    const applicationId = req.params.applicationId;
    const professionalId = req.session.userId;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const applicationResult = await client.query('SELECT professional_id FROM applications WHERE id = $1 FOR UPDATE', [applicationId]);
      const application = applicationResult.rows[0];
      if (!application || application.professional_id !== professionalId) {
        await client.query('ROLLBACK');
        return res.status(403).json({ success: false, error: 'Access denied. This application does not belong to you.' });
      }
      const deleteResult = await client.query('DELETE FROM applications WHERE id = $1 RETURNING id', [applicationId]);
      if (deleteResult.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, error: 'Application not found or already withdrawn.' });
      }
      await client.query('COMMIT');
      res.json({ success: true, message: 'Application withdrawn successfully.' });
    } catch (error) {
      if (client) await client.query('ROLLBACK');
      res.status(500).json({ success: false, error: 'Server error during application withdrawal.' });
    } finally {
      if (client) client.release();
    }
    }
  );

  router.get('/user/applications', isAuthenticated, isProfessional, async (req, res) => {
    let client;
    try {
      client = await pool.connect();
      const result = await client.query(`
        SELECT 
          a.id, a.job_id, j.title AS job_title, j.job_type, a.status, a.applied_at, a.proposal_message, 
          a.bid_amount, a.timeline, j.profession_required, j.job_image_path, j.currency, j.employer_id,
          j.is_external, j.external_company_name, j.external_source,
          u.first_name, u.last_name, e.company_name
        FROM applications a
        JOIN jobs j ON a.job_id = j.id
        LEFT JOIN users u ON j.employer_id = u.id
        LEFT JOIN employers e ON u.id = e.user_id
        WHERE a.professional_id = $1
        ORDER BY a.applied_at DESC
      `, [req.session.userId]);
      const formattedApplications = result.rows.map(app => {
        if (!app.profession_required) { app.profession_required = []; }
        return app;
      });
      res.json({ applications: formattedApplications });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load applications' });
    } finally {
      if (client) client.release();
    }
  });

  app.use('/api', router);
};