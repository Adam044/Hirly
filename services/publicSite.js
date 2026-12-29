// Marketing pages share one anonymous aggregate. Never include CV imports.
const sql = `SELECT
  (SELECT count(*) FROM users WHERE user_type IN ('professional','employer','freelancer')) AS users,
  (SELECT count(*) FROM employers WHERE employer_type='company') AS companies,
  (SELECT count(*) FROM employers) AS employers,
  (SELECT count(DISTINCT lower(trim(city))) FROM users WHERE nullif(trim(city),'') IS NOT NULL AND user_type != 'admin') AS cities,
  (SELECT count(DISTINCT lower(trim(profession))) FROM professionals WHERE nullif(trim(profession),'') IS NOT NULL) AS professions,
  count(*) FILTER (WHERE is_external IS TRUE) AS external,
  count(*) FILTER (WHERE is_external IS NOT TRUE) AS direct
  FROM jobs WHERE status='open' AND (deadline IS NULL OR deadline >= CURRENT_DATE)`;

function publicStats(pool, logger) {
  let cached, expires = 0, pending;
  return async html => {
    if (!html.includes('data-public-stat=')) return html;
    if (Date.now() >= expires) {
      pending ||= pool.query({text:sql, query_timeout:2000}).then(({rows:[counts]}) => {
        cached = { ...counts, jobs:Number(counts.external) + Number(counts.direct) };
        expires = Date.now() + 300000;
      }).catch(err => {
        expires = Date.now() + 30000;
        logger.warn('Public counters unavailable', {code:err.code});
      }).finally(() => { pending = null; });
      await pending;
    }
    return html.replace(/data-public-stat="([a-z]+)">—/g,(match,key) => {
      const count = Number(cached?.[key]);
      return Number.isFinite(count) ? match.slice(0,-1) + count.toLocaleString('en-US') : match;
    });
  };
}

function publicOrigin() {
  const site = new URL(process.env.BASE_URL || 'https://www.hirly.net');
  return site.hostname === 'hirly.net' ? 'https://www.hirly.net' : site.origin;
}

function canonicalUrl(path) {
  return publicOrigin() + path.replace(/\.html$/,'').replace(/^\/index$/,'/').replace(/^\/hirly\//,'/');
}
module.exports = {publicStats,publicOrigin,canonicalUrl};
