const JSZip = require('jszip');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const { createHash } = require('crypto');
const MB = 1024 ** 2;

async function readEntry(entry, limit) {
  const chunks = [];
  let size = 0;
  return new Promise((resolve, reject) => {
    const stream = entry.internalStream('nodebuffer');
    stream.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        stream.pause();
        reject(new Error('File too large'));
      } else chunks.push(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.resume();
  });
}

// No paths from the archive are ever written to disk.
async function unpack(files) {
  const accepted = [], skipped = [], seen = new Set();
  let remaining = 80 * MB, count = 0;
  async function add(path, read) {
    if (++count > 100) throw new Error('Too many files');
    const filename = path.split(/[\\/]/).pop().replace(/[\x00-\x1f]/g, '').slice(-200);
    if (!/\.(pdf|docx)$/i.test(filename)) return skipped.push(filename + ' — unsupported type');
    try {
      const content = await read(Math.min(8 * MB, remaining));
      if (content.length > 8 * MB || content.length > remaining) throw new Error();
      remaining -= content.length;
      const pdf = /\.pdf$/i.test(filename);
      if (!content.subarray(0,5).toString().startsWith(pdf ? '%PDF-' : 'PK\x03\x04')) throw new Error();
      const digest = createHash('sha256').update(content).digest('hex');
      if (seen.has(digest)) return skipped.push(filename + ' — duplicate');
      seen.add(digest);
      accepted.push({ filename, content, digest });
    } catch { skipped.push(filename + ' — invalid or exceeds size limit'); }
  }
  for (const file of files) {
    const bytes = Buffer.from(file.buffer);
    if (!/\.zip$/i.test(file.originalname)) {
      await add(file.originalname, () => bytes);
      continue;
    }
    let zip;
    try { zip = await JSZip.loadAsync(bytes); }
    catch { skipped.push(file.originalname + ' — unreadable or encrypted ZIP'); continue; }
    for (const entry of Object.values(zip.files)) {
      if (entry.dir || entry.name.startsWith('__MACOSX/')) continue;
      await add(entry.name, limit => readEntry(entry, limit));
    }
  }
  return { accepted, skipped };
}

async function extract(content) {
  const bytes = Buffer.from(content);
  if (bytes[0] === 80) {
    const zip = await JSZip.loadAsync(bytes);
    // Rebuild with only the bounded document body, excluding external relationships.
    const body = await readEntry(zip.file('word/document.xml'), 4 * MB);
    const safe = new JSZip();
    safe.file('word/document.xml', body);
    const buffer = await safe.generateAsync({ type: 'nodebuffer' });
    return (await require('mammoth').extractRawText({ buffer })).value;
  }
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdf.getDocument({ ...require('../config/pdfResources'), data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true });
  try {
    const doc = await task.promise;
    if (doc.numPages > 50) throw new Error();
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      text += items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('') + '\n';
      page.cleanup();
    }
    return text;
  } finally { await task.destroy(); }
}

function run(input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 192 } });
    const timer = setTimeout(() => worker.terminate(), 45000);
    worker.once('message', result => { resolve(result); worker.terminate(); });
    worker.once('error', reject);
    worker.once('exit', () => { clearTimeout(timer); reject(new Error('Document processing stopped')); });
  });
}
if (!isMainThread) {
  (workerData.files ? unpack(workerData.files) : extract(workerData.content))
    .then(result => parentPort.postMessage(result));
}
module.exports = { run, unpack, extract };
