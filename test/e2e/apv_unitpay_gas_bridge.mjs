// e2e 用：真的平台後端（apps-script/platform/*.gs）放進 vm 當表單簽核的假後端（全部假人假資料、記憶體裡，不碰任何真資料）。
// 一行一個 JSON：{who, action, payload} → 回後端原樣回覆；{bridge:'upload', who} → 登記一個假照片。who＝e2e 帳號名。
// 給 test/e2e/e2e_apv_unitpay_cost_unit.py 用。
import crypto from 'node:crypto';
import readline from 'node:readline';
import { freshApp, peopleWith, post } from '../fixtures/apv-adv-harness.mjs';

const ADD = [['DZY928', '測試尾', 'remit', 'dzy-hq', 'fin', 'hs'], ['DZY930', '測試斗', 'staff', 'mzt-hq', '', 'osv']];
const WHO = { upboss: 'DZY930', uphead: 'DZY924', upacct: 'DZY928', upfin: 'DZY912', admin: 'admin' };

const app = freshApp({ v2: '1', monthly: '1', people: peopleWith({}, ADD), now: Date.now() });
app.sheets.regions._data.push(['r-mzt-b', '墨竹亭二區', 'mzt', 'mzt-js,mzt-lzl', 'DZY930', 'TRUE', '', '']);
app.sb.apvNow_ = () => Date.now();
app.props.APV_ADV_COST_UNIT_ON = '1';
app.props.APV_UNITPAY_V2_ON = '1';
const need = (r) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r; };
// 單位會計：自己單位（DZY909）、金山（DZY928）；六張犁故意不設
need(post(app, 'admin', 'apvAcctSave', { unit: 'mzt-hq', emps: ['DZY909'], expected_updated_at: 0 }));
need(post(app, 'admin', 'apvAcctSave', { unit: 'mzt-js', emps: ['DZY928'], expected_updated_at: 0 }));
need(post(app, 'DZY928', 'apvVendorSave', { name: '範例冷凍行', bank_code: '700', bank_name: '中華郵政', branch: '', acct_name: '範例冷凍行', acct_no: '00012345678901', note: '' }));

const rl = readline.createInterface({ input: process.stdin });
process.stdout.write(JSON.stringify({ ready: true }) + '\n');
rl.on('line', (line) => {
  let out;
  try {
    const q = JSON.parse(line);
    const emp = WHO[q.who];
    if (!emp) out = { ok: false, error: 'unauthorized' };
    else if (q.bridge === 'upload') {   // 照片路由在正式環境不走 Apps Script，這裡直接登記一個假檔
      const r = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: crypto.randomBytes(32).toString('hex') });
      app.sb.apvFileCommit_(r.id);
      out = { ok: true, data: { id: r.id, bytes: 1 } };
    } else out = post(app, emp, q.action, q.payload);
  } catch (e) { out = { ok: false, error: 'bridge: ' + e.message }; }
  process.stdout.write(JSON.stringify(out) + '\n');
});
