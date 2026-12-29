const axios = require('axios');
const logger = require('../utils/logger');
const MODEL = 'deepseek-flash';
const aiCategories = new Set(['candidate', 'rubric', 'interview', 'job', 'collector']);
const failureMessages = {
  http:'HTTP server error', pilot:'CV processing failed', queue:'Pilot queue unavailable',
  collectorRun:'Job collection failed', provider:'DeepSeek request failed'
};
const lastAlert = new Map();
let database;
let lastWriteFailure = 0;
const insert = `INSERT INTO hirly_operations AS o
  (category,calls,failures,input_tokens,cached_tokens,output_tokens,missing_usage,peak_usd)
  VALUES ($1,1,$2,$3,$4,$5,$6,$7)
  ON CONFLICT (day,category) DO UPDATE SET
  calls=o.calls+1, failures=o.failures+excluded.failures,
  input_tokens=o.input_tokens+excluded.input_tokens,
  cached_tokens=o.cached_tokens+excluded.cached_tokens,
  output_tokens=o.output_tokens+excluded.output_tokens,
  missing_usage=o.missing_usage+excluded.missing_usage,
  peak_usd=o.peak_usd+excluded.peak_usd`;

// Flash list rates per million tokens. Off-peak is half price.
// https://api-docs.deepseek.com/quick_start/pricing
function usageValues(usage) {
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const input = usage?.prompt_tokens, output = usage?.completion_tokens;
  if (!valid(input) || !valid(output)) return [0,0,0,1,0];
  const hit = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens;
  const cached = valid(hit) ? Math.min(input,hit) : 0;
  const peak = ((input-cached)*0.30 + cached*0.006 + output*1.20)/1e6;
  return [input,cached,output,0,peak];
}

async function record(category, failed, usage) {
  if (!database) return;
  if (failed) {
    const kind = aiCategories.has(category) ? 'provider' : category;
    if (failureMessages[kind] && Date.now() - (lastAlert.get(kind) || 0) >= 60000) {
      lastAlert.set(kind,Date.now());
      logger.warn(failureMessages[kind]);
      require('../realtime/manager').logLiveEvent('error', failureMessages[kind]);
    }
  }
  const values = aiCategories.has(category) ? usageValues(usage) : [0,0,0,0,0];
  try {
    await database.query({text:insert, values:[category,Number(failed),...values], query_timeout:2500});
  } catch {
    if (Date.now()-lastWriteFailure > 60000) logger.warn('Operations metrics unavailable');
    lastWriteFailure = Date.now();
  }
}

async function completion(category, body, config, transport = axios) {
  try {
    const response = await transport.post('https://api.deepseek.com/chat/completions',
      {...body, model:MODEL, thinking:{type:'disabled'}}, config);
    await record(category, false, response.data?.usage);
    return response;
  } catch (error) {
    await record(category, true, error.response?.data?.usage);
    throw error;
  }
}

function install(pool) { database = pool; }

async function overview(pool) {
  const {rows} = await pool.query({text:`SELECT category,calls,failures,input_tokens,output_tokens,
    cached_tokens,missing_usage,peak_usd FROM hirly_operations
    WHERE day=(now() AT TIME ZONE 'UTC')::date`, query_timeout:3000});
  const ai = {calls:0, failures:0, input:0, cached:0, output:0, unknown:0, peak:0, reports:0, perReport:null};
  const errors = {http:0, pilot:0, collectorRun:0, queue:0};
  for (const row of rows) {
    if (!aiCategories.has(row.category)) {
      if (Object.hasOwn(errors,row.category)) errors[row.category]=Number(row.failures);
      continue;
    }
    ai.calls+=Number(row.calls);
    ai.failures+=Number(row.failures);
    ai.input+=Number(row.input_tokens);
    ai.cached+=Number(row.cached_tokens);
    ai.output+=Number(row.output_tokens);
    ai.unknown+=Number(row.missing_usage);
    ai.peak+=Number(row.peak_usd);
    if (row.category==='candidate') {
      ai.reports=Number(row.calls)-Number(row.failures);
      if (ai.reports) ai.perReport=Number(row.peak_usd)/ai.reports;
    }
  }
  return {ai,errors,metricsDelayed:lastWriteFailure>Date.now()-300000,
    connections:{open:pool.totalCount,waiting:pool.waitingCount,max:pool.options?.max}};
}

module.exports = {install,overview,completion,record,usageValues,MODEL};
