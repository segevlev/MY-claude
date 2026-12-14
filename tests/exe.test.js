// End-to-end test of the converter (exe/invoice-designer.js – the program inside InvoiceDesigner.exe) on the synthetic invoice.
// Run: node tests/exe.test.js   (needs Chrome/Chromium/Edge; set INVOICE_DESIGNER_BROWSER, or Playwright's Chromium is used;
//                                 pdftotext from poppler-utils for the content checks; `npm install` in exe/ for pdf.js)
// To test the packaged build instead: EXE=exe/dist/invoice-designer-linux node tests/exe.test.js
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');

const repo = path.join(__dirname, '..'), sample = path.join(__dirname, 'fixtures', 'sample-invoice.pdf');
const browser = process.env.INVOICE_DESIGNER_BROWSER || (() => {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers';
  try { for(const d of fs.readdirSync(base)) for(const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
    const p = path.join(base, d, sub); if(fs.existsSync(p)) return p; } } catch(e) {}
})();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exe-test-'));
const run = (args) => spawnSync(process.env.EXE || process.execPath,
  [...(process.env.EXE ? [] : [path.join(repo, 'exe', 'invoice-designer.js')]), ...args, ...(browser ? ['--browser', browser] : [])], { encoding: 'utf8' });

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if(!cond) failed++; };
const text = f => { try { return execFileSync('pdftotext', [f, '-'], { encoding: 'utf8' }); } catch(e) { return null; } };

console.log('converter');
const out = path.join(tmp, 'תיקייה עם רווח', 'מעוצב.pdf'), status = path.join(tmp, 'status.txt'), checks = path.join(tmp, 'checks.txt'), json = path.join(tmp, 'data.json');
const r = run(['--in', sample, '--out', out, '--status', status, '--checks', checks, '--json', json, '--log', path.join(tmp, 'run.log')]);
ok(r.status === 1, `exit code 1 – success with the invoice's one warning (got ${r.status})`);
ok(fs.existsSync(out) && fs.readFileSync(out).subarray(0, 5).toString() === '%PDF-', 'designed PDF written (Hebrew path with spaces)');
ok(fs.existsSync(status) && /^1\t/.test(fs.readFileSync(status, 'utf8')), 'status file: "1<TAB>…"');
ok(fs.existsSync(checks) && /תאריך התשלום המחושב/.test(fs.readFileSync(checks, 'utf8')), 'checks file lists the warning');
const data = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : {};
ok((data.items || []).length === 5 && Math.abs(data.items.reduce((t, i) => t + i.total, 0) - 41870.7) < 0.01, 'all 5 items read, total 41,870.70');
const t = text(out);
if(t === null) console.log('  – pdftotext not installed: content checks skipped');
else {
  ok(/54,996\.18/.test(t) && /13,125\.48/.test(t) && /41,870\.70/.test(t), 'the PDF has the totals (41,870.70 · 13,125.48 · 54,996.18)');
  ok(/פירוט סעיפי החשבון/.test(t) && /ריכוז לפי מבנה/.test(t), 'the PDF has the structures summary and the items table');
  ok(!/invoice_PC/.test(t), 'no browser header in the PDF');
  const pages = (execFileSync('pdfinfo', [out], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/) || [])[1];
  ok(pages === '4', `4 pages: page 1, structures, items, indexation table (got ${pages})`);
  ok(/טבלת התייקרויות לחשבונות חלקיים/.test(t) && /13,125\.48[\s\S]*סה"כ כללי|סה"כ כללי[\s\S]*13,125\.48/.test(t), 'the indexation table is on the last page, with its total');
}

console.log('errors');
ok(run(['--in', path.join(tmp, 'missing.pdf'), '--out', path.join(tmp, 'x.pdf'), '--log', path.join(tmp, 'e.log')]).status === 2, 'missing input → exit 2');
fs.writeFileSync(path.join(tmp, 'not-pdf.pdf'), 'hello');
ok(run(['--in', path.join(tmp, 'not-pdf.pdf'), '--out', path.join(tmp, 'x.pdf'), '--log', path.join(tmp, 'e.log')]).status === 2, 'not a PDF → exit 2');
ok(run(['--in', sample]).status === 2, 'missing --out → exit 2');
const nb = spawnSync(process.env.EXE || process.execPath, [...(process.env.EXE ? [] : [path.join(repo, 'exe', 'invoice-designer.js')]),
  '--in', sample, '--out', path.join(tmp, 'x.pdf'), '--log', path.join(tmp, 'e.log'), '--browser', path.join(tmp, 'no-browser.exe'), '--status', path.join(tmp, 'nb.txt')], { encoding: 'utf8' });
ok(nb.status === 6 && /^6\t/.test(fs.readFileSync(path.join(tmp, 'nb.txt'), 'utf8')), 'browser not found → exit 6, written to the status file');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
