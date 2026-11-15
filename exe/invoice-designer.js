// InvoiceDesigner – command-line converter: ERP partial-invoice PDF → designed PDF.
// It runs the web app (app/index.html) unchanged in the Edge / Chrome already installed on the machine, headless,
// and prints it with the browser's own print engine – the same result as "PDF איכותי / הדפסה".
// Built into a single Windows EXE with Node SEA (see build.sh). Only Node built-ins are used.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto');
const { spawn } = require('child_process');

const VERSION = '1.0.0';
const EXIT = { OK: 0, WARNINGS: 1, ARGS: 2, NOT_INVOICE: 3, RENDER: 4, TIMEOUT: 5, NO_BROWSER: 6 };

/* ---------- embedded files (SEA assets), or the repository files when run with plain node ---------- */
let sea = null; try { sea = require('node:sea'); if(!sea.isSea()) sea = null; } catch(e) { sea = null; }
const ROOT = path.join(__dirname, '..');
const FILES = {
  'index.html':        () => path.join(ROOT, 'app', 'index.html'),
  'pdf.min.js':        () => require.resolve('pdfjs-dist/build/pdf.min.js', { paths: [__dirname, ROOT] }),
  'pdf.worker.min.js': () => require.resolve('pdfjs-dist/build/pdf.worker.min.js', { paths: [__dirname, ROOT] }),
};
const asset = name => sea ? Buffer.from(sea.getAsset(name)) : fs.readFileSync(FILES[name]());

/* ---------- arguments ---------- */
function parseArgs(argv){
  const a = {};
  for(let i = 0; i < argv.length; i++){
    const k = argv[i];
    if(k === '--help' || k === '-h' || k === '/?') a.help = true;
    else if(k === '--version' || k === '-v') a.version = true;
    else if(k.startsWith('--')){ a[k.slice(2)] = argv[i + 1]; i++; }
    else (a._ = a._ || []).push(k);
  }
  return a;
}
const HELP = `InvoiceDesigner ${VERSION}
שימוש:
  InvoiceDesigner.exe --in "<חשבון.pdf>" --out "<מעוצב.pdf>" [--logo "<לוגו.png>"] [--log "<לוג.txt>"]
                      [--checks "<התרעות.txt>"] [--json "<נתונים.json>"] [--status "<סטטוס.txt>"]
                      [--timeout 120] [--browser "<msedge.exe>"]
  --status: קובץ שורה אחת לפרוצדורה: <קוד יציאה><TAB><הודעה>
קודי יציאה: 0 הצלחה | 1 הצלחה עם התרעות | 2 ארגומנט/קובץ חסר | 3 לא חשבון חלקי | 4 כשל בעיצוב/הדפסה | 5 חריגת זמן | 6 לא נמצא דפדפן`;

/* ---------- log ---------- */
let logFile = null;
const t0 = Date.now();
function log(msg){
  const line = `${new Date().toISOString()} +${((Date.now() - t0) / 1000).toFixed(1)}s ${msg}`;
  if(logFile) try { fs.appendFileSync(logFile, line + os.EOL, 'utf8'); } catch(e) {}
  if(process.stdout.isTTY) console.log(line);
}

/* ---------- browser ---------- */
function findBrowser(explicit){
  const pf = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean);
  const list = [explicit, process.env.INVOICE_DESIGNER_BROWSER,
    ...pf.map(p => path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ...pf.map(p => path.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  return list.find(p => { try { return fs.statSync(p).isFile(); } catch(e) { return false; } });
}

// minimal Chrome DevTools Protocol client over the built-in WebSocket (Node 22+)
function cdp(wsUrl){
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map(), waiters = [];
    ws.onopen = () => resolve({
      send(method, params = {}, sessionId){
        return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej, method });
          ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
      },
      once(method){ return new Promise(res => waiters.push({ method, res })); },
      close(){ try { ws.close(); } catch(e) {} }
    });
    ws.onerror = e => reject(new Error('DevTools connection failed: ' + (e.message || e.type)));
    ws.onmessage = ev => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if(m.id && pending.has(m.id)){ const p = pending.get(m.id); pending.delete(m.id);
        m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result); }
      else if(m.method){ const k = waiters.findIndex(w => w.method === m.method); if(k >= 0) waiters.splice(k, 1)[0].res(m.params); }
    };
  });
}

async function waitFile(file, ms){
  const end = Date.now() + ms;
  while(Date.now() < end){
    try { const t = fs.readFileSync(file, 'utf8'); if(t.includes('\n')) return t; } catch(e) {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('the browser did not start (no DevToolsActivePort)');
}

/* ---------- local web server for the app (loopback only, random port) ---------- */
function serve(){
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
  // the app loads pdf.js and html2pdf from a CDN; here they are served locally, so it works offline
  const html = asset('index.html').toString('utf8')
    .replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js\/[^"']+\/pdf\.min\.js/g, '/pdf.min.js')
    .replace(/<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/html2pdf[^"]*"><\/script>/, '')   // not needed headless
    .replace('<script src="/pdf.min.js"></script>', '<script src="/pdf.min.js"></script><script>window.PDF_WORKER_SRC = "/pdf.worker.min.js";</script>');
  const files = { '/': html, '/index.html': html, '/pdf.min.js': asset('pdf.min.js'), '/pdf.worker.min.js': asset('pdf.worker.min.js') };
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0], body = files[u];
    if(body === undefined){ res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(u) || '.html'] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise((res, rej) => server.listen(0, '127.0.0.1', () => res(server)).on('error', rej));
}

/* ---------- status file for the Priority procedure: "<exit code>\t<message>" ---------- */
let statusFile = null;
function writeStatus(code, msg){
  if(!statusFile) return;
  try { fs.mkdirSync(path.dirname(statusFile), { recursive: true }); fs.writeFileSync(statusFile, `${code}\t${String(msg).replace(/[\r\n\t]+/g, ' ')}\r\n`, 'utf8'); } catch(e) {}
}

/* ---------- main ---------- */
async function run(a){
  const inFile = path.resolve(a.in), outFile = path.resolve(a.out);
  if(!fs.existsSync(inFile)) throw Object.assign(new Error('input file not found: ' + inFile), { code: EXIT.ARGS });
  const pdf = fs.readFileSync(inFile);
  if(pdf.subarray(0, 5).toString() !== '%PDF-') throw Object.assign(new Error('input is not a PDF file'), { code: EXIT.ARGS });

  // logo: --logo, else config.json next to the EXE
  let logo = a.logo;
  if(!logo){ try { logo = JSON.parse(fs.readFileSync(path.join(path.dirname(process.execPath), 'config.json'), 'utf8')).logo; } catch(e) {} }
  let logoData;
  if(logo){
    if(!fs.existsSync(logo)) log('warning: logo not found: ' + logo);
    else { const ext = path.extname(logo).slice(1).toLowerCase().replace('jpg', 'jpeg');
      logoData = `data:image/${ext === 'svg' ? 'svg+xml' : ext};base64,` + fs.readFileSync(logo).toString('base64'); }
  }

  if(a.browser && !fs.existsSync(a.browser)) throw Object.assign(new Error('browser not found: ' + a.browser), { code: EXIT.NO_BROWSER });
  const browser = findBrowser(a.browser);
  if(!browser) throw Object.assign(new Error('Microsoft Edge / Google Chrome not found. Install Edge, or pass --browser "<path to msedge.exe>"'), { code: EXIT.NO_BROWSER });
  log('browser: ' + browser);

  const server = await serve(), port = server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'InvoiceDesigner-'));
  const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--window-size=1400,1000', ...(process.platform !== 'win32' && process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let stderr = ''; proc.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });   // kept for the log if the browser fails
  proc.on('exit', code => { if(code) log(`browser exited with code ${code}`); });
  let client;
  try{
    let active;
    try { active = await waitFile(path.join(profile, 'DevToolsActivePort'), 30000); }
    catch(e){ throw new Error(e.message + (stderr ? ' – browser output: ' + stderr.trim().split(/\r?\n/).slice(-3).join(' | ') : '')); }
    const [dport, dpath] = active.trim().split(/\r?\n/);
    client = await cdp(`ws://127.0.0.1:${dport}${dpath}`);
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
    const S = (m, p) => client.send(m, p, sessionId);
    await S('Page.enable'); await S('Runtime.enable');
    const loaded = client.once('Page.loadEventFired');
    await S('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await loaded;
    log('app loaded');

    const r = await S('Runtime.evaluate', { expression: `window.runHeadless(${JSON.stringify(pdf.toString('base64'))}, ${JSON.stringify({ logo: logoData })})`,
      awaitPromise: true, returnByValue: true });
    if(r.exceptionDetails) throw Object.assign(new Error('render: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)), { code: EXIT.RENDER });
    const res = r.result.value || {};
    if(!res.ok) throw Object.assign(new Error(res.error || 'unknown error'), { code: res.stage === 'parse' ? EXIT.NOT_INVOICE : EXIT.RENDER });
    log(`invoice parsed: ${res.account} – ${(res.data.items || []).length} items, ${res.warnings.length} warnings`);

    // the browser's print engine with the app's print CSS (@page: A4, margins, page numbers) – no browser header/footer
    const { data } = await S('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false,
      paperWidth: 8.27, paperHeight: 11.69, marginTop: 0, marginBottom: 0.55, marginLeft: 0.47, marginRight: 0.47 });
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const tmp = outFile + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(data, 'base64'));
    fs.renameSync(tmp, outFile);   // no half-written output
    log('written: ' + outFile);

    if(a.checks) fs.writeFileSync(a.checks, '﻿' + res.warnings.join(os.EOL), 'utf8');
    if(a.json) fs.writeFileSync(a.json, JSON.stringify(res.data, null, 2), 'utf8');
    return res.warnings.length ? EXIT.WARNINGS : EXIT.OK;
  } finally {
    if(client) client.close();
    try { proc.kill(); } catch(e) {}
    server.close();
    setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch(e) {} }, 300);
  }
}

(async () => {
  const a = parseArgs(process.argv.slice(sea ? 1 : 2));
  if(a.version){ console.log(VERSION); process.exit(0); }
  if(a.help || !a.in || !a.out){ console.log(HELP); process.exit(a.help ? 0 : EXIT.ARGS); }
  const logDir = path.join(os.tmpdir(), 'InvoiceDesigner', 'logs');
  try { logFile = a.log ? path.resolve(a.log) : (fs.mkdirSync(logDir, { recursive: true }), path.join(logDir, new Date().toISOString().slice(0, 10) + '.log'));
        fs.mkdirSync(path.dirname(logFile), { recursive: true }); } catch(e) { logFile = null; }
  statusFile = a.status ? path.resolve(a.status) : null;
  log(`start ${VERSION}: --in "${a.in}" --out "${a.out}"`);
  const timeout = (parseInt(a.timeout, 10) || 120) * 1000;
  const timer = setTimeout(() => { log(`error: timeout after ${timeout / 1000}s`); writeStatus(EXIT.TIMEOUT, 'timeout'); process.exit(EXIT.TIMEOUT); }, timeout);
  let code;
  try { code = await run(a); log(`done: exit ${code}`); writeStatus(code, code === EXIT.OK ? 'OK' : 'OK with warnings'); }
  catch(e){ code = e.code || EXIT.RENDER; log(`error (exit ${code}): ${e.message}`); writeStatus(code, e.message); if(!process.stdout.isTTY) console.error(e.message); }
  clearTimeout(timer);
  setTimeout(() => process.exit(code), 400);   // let the cleanup finish
})();
