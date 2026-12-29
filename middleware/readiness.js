// Register before sessions so monitoring never creates a visitor or session.
module.exports = function readiness(app, pool) {
  let initialized = false;
  app.get('/health', (req, res) => res.set('Cache-Control','no-store').json({ status:'healthy' }));
  app.get('/ready', async (req, res) => {
    res.set('Cache-Control','no-store');
    if (initialized) {
      try {
        await pool.query({
          text: 'SELECT j.access_version, b.access_key_hash, b.delete_after, c.contact_details FROM jobs j, pilot_batches b, pilot_cvs c LIMIT 0',
          query_timeout: 2000
        });
        if (initialized) return res.json({ status:'ready' });
      } catch { /* Expose no database details in public probes. */ }
    }
    res.status(503).json({ status:'unavailable' });
  });
  return value => { initialized = value; };
};
