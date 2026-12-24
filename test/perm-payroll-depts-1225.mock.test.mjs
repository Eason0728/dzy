// node test/perm-payroll-depts-1225.mock.test.mjs —— 2026-12-25 主管指示的權限計算（Perms.gs，純函式）：薪酬部門名單
//   C8 薪酬：財務部、人資部、管理部（全部職稱；主要或兼任）＝payroll.write＋payroll.admin＋全部門市（PERM_PAYROLL_ALL_DEPTS）
//   2026-12-25 主管指示「人資同仁跟總監跟管理部要人資六個功能全開」：管理部現在的成員就是董事長／執行長／總經理 → hr、mgmt 改成不分職稱
// 用 vm 載入 Perms.gs（單檔），假 SpreadsheetApp／Utilities。全部假資料（dzy 是 public repo，不得出現真實同仁資料）。
//
// 白話規則與手算對照（改之前先寫好，測試逐條照這張表）：
//   薪酬：主要或兼任身分是 fin／hr／mgmt（任何職稱）→ 有 payroll.write＋payroll.admin；來源有財務部就標 fin（照舊），否則主要身分優先
//   ⑥ 財務部同仁／總監：照舊有，來源 fin        ⑦ 人資部同仁、人資總監：改前沒有 → 改後有，來源 hr
//   ⑧ 管理部同仁、管理總監：改前沒有 → 改後有，來源 mgmt   ⑨ 資訊部同仁兼任人資部同仁：改後有，來源 hr＋via extra
//   ⑩ 資訊部總監、品牌總監、店長：照舊沒有
//   ⑪ 主要部門管理部的董事長／執行長／總經理：改前沒有 → 改後有，來源 mgmt；主要部門不填或不是 fin／hr／mgmt、又沒兼任的高層（假設組合）：照舊沒有
//   ⑫ 執行長（主要部門 mgmt）兼任人資總監（hr:hm）：改後有，來源 mgmt（主要身分優先）；主要部門不填的執行長兼任 hr:hm：有，來源 hr＋via extra

'use strict';

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'platform', 'Perms.gs'), 'utf8');

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra) : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function makeSheet(rows) {
  const data = (rows || []).map((r) => r.slice());
  return {
    getLastRow: () => data.length,
    getRange(row, col, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      const range = {
        getValues() {
          const out = [];
          for (let r = 0; r < nr; r++) {
            const src = data[row - 1 + r] || [];
            const o = [];
            for (let c = 0; c < nc; c++) { const v = src[col - 1 + c]; o.push(v === undefined ? '' : v); }
            out.push(o);
          }
          return out;
        },
        setValues(vals) {
          for (let r = 0; r < vals.length; r++) {
            const ri = row - 1 + r;
            while (data.length <= ri) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              const ci = col - 1 + c;
              while (data[ri].length <= ci) data[ri].push('');
              data[ri][ci] = vals[r][c];
            }
          }
          return range;
        }
      };
      return range;
    },
    _data: data
  };
}
function load() {
  const sheets = {};
  const ss = { getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; } };
  const sb = {
    console,
    SpreadsheetApp: { getActive: () => ss },
    Utilities: { formatDate: (d) => new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10) }
  };
  vm.createContext(sb);
  vm.runInContext(SRC, sb, { filename: 'Perms.gs' });
  return { sb, sheets };
}

const { sb: P } = load();
const ORG = {
  units: {
    'mala-gf': { ladder: 'store', parent: 'mala' }, 'mala-mc': { ladder: 'store', parent: 'mala' }, 'mala-hq': { ladder: 'office', parent: 'mala' },
    'mzt-gf': { ladder: 'store', parent: 'mzt' }, 'mzt-js': { ladder: 'store', parent: 'mzt' }, 'mzt-hq': { ladder: 'office', parent: 'mzt' },
    'yiwu-js': { ladder: 'store', parent: 'yiwu' }, 'yiwu-wx': { ladder: 'store', parent: 'yiwu' }, 'yiwu-hq': { ladder: 'office', parent: 'yiwu' },
    ck: { ladder: 'store', parent: 'ck' },
    'dzy-hq': { ladder: 'hq', parent: 'dzy' }
  },
  depts: { ops: { active: true }, mgmt: { active: true }, fin: { active: true }, hr: { active: true }, it: { active: true } },
  titles: { sm: { parent: 'store' }, am: { parent: 'store' }, ft: { parent: 'store' }, pt: { parent: 'store' }, ofs: { parent: 'office' }, osv: { parent: 'office' }, odir: { parent: 'office' },
    hs: { parent: 'hq' }, hm: { parent: 'hq' }, ceo: { parent: 'hq' }, gm: { parent: 'hq' }, chair: { parent: 'hq' } }
};
const STORE_MAP = { 'mala-gf': 'sxl-gf', ck: 'ck', 'mzt-gf': 'mzt-gf', 'mzt-js': 'mzt-js', 'yiwu-js': 'yw-js' };
const TODAY = '2026-12-25';

// 規則＝預設 37 條＋正式環境另外打開的四條（區經理看自己品牌、三種職稱的稽核填寫；欄位同 perm_map，假編號）
const RULES = (() => {
  const d = load();
  d.sb.permInit_({ role: 'admin', id: 'boss' });
  return d.sb.permLoadTables_().rules.concat([
    { rule_id: 'R901', ladder: 'store', dept: '', title: 'am', perm: 'audit.read.brand' },
    { rule_id: 'R902', ladder: 'store', dept: '', title: 'am', perm: 'audit.write' },
    { rule_id: 'R903', ladder: 'office', dept: '', title: 'osv', perm: 'audit.write' },
    { rule_id: 'R904', ladder: 'office', dept: '', title: 'odir', perm: 'audit.write' }
  ]);
})();

function run(staff, extra) {
  const st = Object.assign({ emp_no: 'E1', status: 'active', unit: 'mala-gf', dept: '', title: 'ft', extra_depts: [] }, staff);
  const args = Object.assign({ staff: st, org: ORG, rules: RULES, exs: [], storeMap: STORE_MAP, today: TODAY }, extra || {});
  args.exs = (args.exs || []).map((x) => ('emp_no' in x ? x : Object.assign({ emp_no: st.emp_no }, x)));
  return P.permCompute_(args);
}
const has = (r, p) => r.perms.indexOf(p) !== -1;
const merged = (r) => P.permMergePerms_([], r.perms);
const region = (emp, stores) => ({ on: true, idx: { bySupervisor: emp ? { [emp]: ['R1'] } : {}, byRegion: { R1: { stores } } } });

// ===== 薪酬：PERM_PAYROLL_ALL_DEPTS =====
{
  ok(eq(Object.keys(P.PERM_PAYROLL_ALL_DEPTS), ['fin', 'hr', 'mgmt']) && P.PERM_PAYROLL_ALL_DEPTS.fin === '*' && P.PERM_PAYROLL_ALL_DEPTS.hr === '*' && P.PERM_PAYROLL_ALL_DEPTS.mgmt === '*', '名單集中在 PERM_PAYROLL_ALL_DEPTS（三個部門都不分職稱）');
  const yes = (r) => has(r, 'payroll.write') && has(r, 'payroll.admin') && P.permPayrollAll_(r.perms);
  const no = (r) => !has(r, 'payroll.write') && !has(r, 'payroll.admin') && !P.permPayrollAll_(r.perms);
  const src = (r) => { const s = r.sources.find((x) => x.perm === 'payroll.admin'); return s ? s.source + (s.via ? '+' + s.via : '') : ''; };
  const hq = (dept, title, ex) => run(Object.assign({ unit: 'dzy-hq', dept, title }, ex ? { extra_depts: ex } : {}));
  [['fin', 'hs'], ['fin', 'hm']].forEach(([d, t]) => { const r = hq(d, t); ok(yes(r) && src(r) === 'fin', `⑥ 財務部 ${t}：照舊有，來源 fin`, [r.perms, src(r)]); });
  [['hr', 'hs'], ['hr', 'hm']].forEach(([d, t]) => { const r = hq(d, t); ok(yes(r) && src(r) === 'hr', `⑦ 人資部 ${t}：有 payroll.write＋payroll.admin＋全部門市，來源 hr`, [r.perms, src(r)]); });
  [['mgmt', 'hs'], ['mgmt', 'hm']].forEach(([d, t]) => { const r = hq(d, t); ok(yes(r) && src(r) === 'mgmt', `⑧ 管理部 ${t}：有，來源 mgmt`, [r.perms, src(r)]); });
  const xhr = hq('it', 'hs', ['hr:hs']);
  ok(yes(xhr) && src(xhr) === 'hr+extra', '⑨ 資訊部同仁兼任人資部同仁：有，來源 hr＋via extra', src(xhr));
  const xmg = hq('it', 'hm', ['mgmt:hm']);
  ok(yes(xmg) && src(xmg) === 'mgmt+extra', '⑨ 資訊部總監兼任管理部總監：有，來源 mgmt＋via extra', src(xmg));
  const xmgLegacy = hq('ops', 'hs', ['mgmt']);
  ok(yes(xmgLegacy) && src(xmgLegacy) === 'mgmt+extra', '⑨ 舊格式兼任欄只寫 mgmt（照主要職稱換成部門同仁）：有', src(xmgLegacy));
  const hrFin = hq('hr', 'hs', ['fin:hs']);
  ok(yes(hrFin) && src(hrFin) === 'fin+extra', '⑨ 人資同仁兼任財務部：來源照舊標 fin＋via extra（財務部優先，跟改之前逐欄相同）', src(hrFin));
  const finHr = hq('fin', 'hs', ['hr:hs']);
  ok(yes(finHr) && src(finHr) === 'fin', '⑨ 財務同仁兼任人資部：來源 fin（主要身分）', src(finHr));
  [['it', 'hm'], ['ops', 'hs'], ['it', 'hs']].forEach(([d, t]) => ok(no(hq(d, t)), `⑩ 總部 ${d}/${t}：照舊沒有`, hq(d, t).perms));
  ok(no(run({ unit: 'mzt-hq', title: 'odir' })) && no(run({ unit: 'mzt-gf', title: 'sm' })) && no(run({ unit: 'mzt-gf', title: 'am' })), '⑩ 品牌總監、店長、區經理：照舊沒有');
  [['mgmt', 'chair'], ['mgmt', 'ceo'], ['mgmt', 'gm']].forEach(([d, t]) => { const r = hq(d, t); ok(yes(r) && src(r) === 'mgmt', `⑪ ${t}（主要部門管理部）：有 payroll.write＋payroll.admin＋全部門市，來源 mgmt`, [r.perms, src(r)]); });
  const hrCeo = hq('hr', 'ceo');
  ok(yes(hrCeo) && src(hrCeo) === 'hr', '⑪ 主要部門人資部的高層（假設組合）：有，來源 hr', src(hrCeo));
  [['', 'ceo'], ['', 'gm'], ['', 'chair'], ['ops', 'ceo'], ['it', 'gm'], ['ops', 'chair']].forEach(([d, t]) => ok(no(hq(d, t)), `⑪ ${t}（主要部門 ${d || '不填'}、沒兼任；假設組合）：照舊沒有`, hq(d, t).perms));
  const ceoHr = hq('mgmt', 'ceo', ['hr:hm']);
  ok(yes(ceoHr) && src(ceoHr) === 'mgmt', '⑫ 執行長（主要部門管理部）兼任人資總監：有，來源 mgmt（主要身分優先）', src(ceoHr));
  const ceoHrOnly = hq('', 'ceo', ['hr:hm']);
  ok(yes(ceoHrOnly) && src(ceoHrOnly) === 'hr+extra', '⑫ 執行長（主要部門不填）兼任人資總監：有，來源 hr＋via extra', src(ceoHrOnly));
  const rm = run({ unit: 'dzy-hq', dept: 'hr', title: 'hs' }, { exs: [{ perm: 'payroll.write', mode: 'remove', until: '' }] });
  ok(yes(rm), '人資同仁：remove 例外拿不掉衍生的薪酬（同財務部）', rm.perms);
  const off = run({ unit: 'dzy-hq', dept: 'hr', title: 'hs', status: 'disabled' });
  ok(no(off), '停用的人資同仁：沒有');
  const deptOff = P.permCompute_({ staff: { emp_no: 'E1', status: 'active', unit: 'dzy-hq', dept: 'ops', title: 'hs', extra_depts: ['mgmt:hs'] },
    org: Object.assign({}, ORG, { depts: Object.assign({}, ORG.depts, { mgmt: { active: false } }) }), rules: RULES, exs: [], storeMap: STORE_MAP, today: TODAY });
  ok(no(deptOff), '管理部停用：兼任管理部不產生身分 → 沒有', deptOff.perms);
  ok(P.permPayrollAllDeptOf_('office', { hr: true }, 'hs') === '' && P.permPayrollAllDeptOf_('hq', { hr: true }, 'hs') === 'hr' && P.permPayrollAllDeptOf_('hq', { fin: true }, 'chair') === 'fin' && P.permPayrollAllDeptOf_('hq', { mgmt: true }, 'chair') === 'mgmt' && P.permPayrollAllDeptOf_('hq', { hr: true }, 'gm') === 'hr' && P.permPayrollAllDeptOf_('hq', { ops: true }, 'ceo') === '' && P.permPayrollAllDeptOf_('hq', {}, 'chair') === '', 'permPayrollAllDeptOf_ 真值表（只認總部；fin／hr／mgmt 都不分職稱；其他部門或沒部門＝空）');
}

console.log(`\n通過 ${passed} / 失敗 ${failed}（共 ${passed + failed}）`);
if (failed) process.exit(1);
