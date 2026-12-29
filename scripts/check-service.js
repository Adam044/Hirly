const { setTimeout: wait } = require('node:timers/promises');
const origin = new URL(process.env.BASE_URL || 'http://localhost:' + (process.env.PORT || 8080)).origin;
const watch = process.argv[2] === 'monitor';
const minutes = Number(process.argv[3] || 10);
async function check(path) {
  const start = Date.now();
  let status;
  try {
    const result = await fetch(origin + path, {signal:AbortSignal.timeout(5000), redirect:'error'});
    status = result.status;
    const expected = path === '/health' ? 'healthy' : 'ready';
    if (status !== 200 || (await result.json()).status !== expected) throw Error();
  } catch {
    process.exitCode = 1;
    status = 'failed ' + (status || 'connection');
  }
  console.log(new Date().toISOString(), path, status, Date.now()-start+'ms');
}
async function main() {
  const until = Date.now()+minutes*60000;
  do {
    await Promise.all(['/health','/ready'].map(check));
    if (!watch || Date.now()+30000 >= until) return;
    await wait(30000);
  } while (Date.now()<until);
}
main().catch(()=>{process.exitCode=1;});
