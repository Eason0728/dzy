// dd_apv_unitpay.py／dd_apv_adv.py 與 test/dd/apv_flow_oracle_check.py 的受測後端：
// 把真的 apps-script/platform/*.gs 放進 vm（沿用 test/fixtures/apv-adv-harness.mjs，全部假人假資料、只在記憶體、不連任何網路）。
// 一行一個 JSON 指令、一行一個 JSON 回覆。APV_GS_DIR＝改用別的 .gs 資料夾（只給變異驗證用）。
import readline from 'node:readline';
import crypto from 'node:crypto';
import { freshApp, post, rowsOf } from '../fixtures/apv-adv-harness.mjs';

const DIR = process.env.APV_GS_DIR || undefined;
let app = null;
const files = new Map();

function init(q) {
  app = freshApp({ people: q.people, dir: DIR, now: q.now });
  app.sb.console = { log() {}, warn() {}, error: (...a) => process.stderr.write(a.join(' ') + '\n') };
  const rg = app.sheets.regions._data;
  rg.splice(1);
  q.regions.forEach((r) => rg.push([r.code, r.name, r.brand, r.stores, r.supervisor, 'TRUE', '', '']));
  Object.assign(app.props, q.props);
  files.clear();
  return { ok: true };
}

const OPS = {
  init,
  post: (q) => post(app, q.who, q.action, q.payload),
  now: (q) => { app.now = q.now; return { ok: true }; },
  put: (q) => {
    const sha = crypto.randomBytes(32).toString('hex');
    const bytes = q.b64 ? Buffer.from(q.b64, 'base64').length : 1000;
    const r = app.sb.apvFileRegister_(q.emp, { kind: q.kind || 'receipt', bytes, sha256: sha });
    if (!r.ok) return r;
    const c = app.sb.apvFileCommit_(r.id);
    if (!c.ok) return c;
    files.set(r.id, { mime: q.mime || 'image/jpeg', b64: q.b64 || '' });
    return { ok: true, data: { id: r.id, bytes } };
  },
  get: (q) => (files.has(q.id) ? { ok: true, data: files.get(q.id) } : { ok: false, error: 'not_found' }),
  rows: (q) => ({ ok: true, data: rowsOf(app, q.sheet) }),
  monthly: (q) => app.sb.apvAdvMonthlyRun_(q.when)
};

const rl = readline.createInterface({ input: process.stdin });
process.stdout.write(JSON.stringify({ ready: true }) + '\n');
rl.on('line', (line) => {
  let out;
  try {
    const q = JSON.parse(line);
    out = OPS[q.op](q);
  } catch (e) { out = { ok: false, error: 'bridge: ' + e.message }; }
  process.stdout.write(JSON.stringify(out) + '\n');
});
