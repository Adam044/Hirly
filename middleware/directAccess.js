const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { randomBytes } = require('crypto');

const newKey = () => randomBytes(18).toString('base64url');
const limit = scope => rateLimit({
  windowMs: 15 * 60 * 1000, limit: scope === 'ip' ? 30 : 8,
  skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => ipKeyGenerator(req.ip) + (scope === 'ip' ? '' : ':' + String(req.params.jobId || req.params.id).toLowerCase()),
  message: { success: false, error: 'Too many attempts. Try again in 15 minutes.' }
});
const attempts = [limit('ip'), limit('resource')];
const audit = (db, req, resource, action) => db.query(
  'INSERT INTO direct_access_audit(admin_id,resource,action) VALUES($1,$2,$3)',
  [req.session.userId, resource, action]);

// Revalidate before any of the legacy routes can trust a session grant.
function refreshGrants(pool) {
  return async (req, res, next) => {
    const grants = req.session?.jobAccess;
    if (!grants || !Object.keys(grants).length) return next();
    try {
      const ids = Object.keys(grants).filter(id => /^[1-9]\d{0,9}$/.test(id));
      const { rows } = await pool.query(`SELECT id,access_version FROM jobs WHERE id=ANY($1::bigint[])
        AND is_direct_access_enabled AND (access_expires_at IS NULL OR access_expires_at>now())`, [ids]);
      for (const id of Object.keys(grants)) {
        const grant = grants[id];
        if (!rows.some(row => String(row.id) === id && row.access_version === grant?.version)
            || !(Date.now() - grant?.unlockedAt < 21600000)) delete grants[id];
      }
      next();
    } catch (err) { next(err); }
  };
}
module.exports = { attempts, newKey, audit, refreshGrants };
