const fs = require('node:fs');
const tls = require('node:tls');
const path = require('node:path');

// Supabase production CA from supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
module.exports = function postgres(connectionString = process.env.DATABASE_URL) {
  const url = new URL(connectionString);
  // pg parses URL options last. Keep TLS policy independent of provider query parameters.
  for (const key of [...url.searchParams.keys()]) {
    if (/^ssl/i.test(key)) url.searchParams.delete(key);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const ssl = local ? false : { rejectUnauthorized: true };
  if (ssl && /\.supabase\.(com|co)$/.test(url.hostname)) {
    ssl.ca = [...tls.rootCertificates, fs.readFileSync(path.join(__dirname, 'supabase-ca.crt'), 'utf8')];
  }
  return { connectionString: url.href, ssl };
};
