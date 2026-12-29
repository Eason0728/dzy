// node test/perm-audit-scope-1225.mock.test.mjs —— 2026-12-25 主管指示的權限計算（Perms.gs，純函式）：稽核範圍
//   C1ALT 稽核：區經理 am、區督導 osv、品牌總監 odir 保留填寫（audit.write），範圍收成本品牌有對照的店／負責區域，不補「看全部店」audit.read
// 用 vm 載入 Perms.gs（單檔），假 SpreadsheetApp／Utilities。全部假資料（dzy 是 public repo，不得出現真實同仁資料）。
//
// 白話規則與手算對照（改之前先寫好，測試逐條照這張表）：
//   範圍受限的填單者（permAuditWriteScoped_）＝主要身分是區經理 store:am／區督導 office:osv／品牌總監 office:odir（PERM_AUDIT_SCOPED_TITLES），
//     有 audit.write（規則或個別例外都算）、沒有 audit.read（任何來源）、有 audit.read.brand／own，且 audit.write 不是兼任身分的規則給的。
//   稽核範圍＝「有 audit.read」或「有 audit.write 但不是範圍受限的填單者」→ 全部（店長、廠長、廚藝總監另被給 audit.write＝照改動前全部）；
//            否則有 audit.read.brand → 本品牌有店別對照的店（區督導 osv／oam 且區域開關開＝只看自己負責區域的店，沒有區域＝無）；
//            否則有 audit.read.own → 自己店（＋區經理當區域負責人時的區域店）。
//   假店別對照：mala-gf→sxl-gf、mzt-gf→mzt-gf、mzt-js→mzt-js、ck→ck、yiwu-js→yw-js（小辛辣美村 mala-mc、一悟文興 yiwu-wx 沒對照）
//   ① 墨竹亭區經理（mzt-gf，am）        改前：全部 → 改後：[mzt-gf, mzt-js]，仍有 audit.write，沒有 audit.read
//   ② 小辛辣區督導（mala-hq，osv，區域關）改前：全部 → 改後：[sxl-gf]
//   ③ 一悟品牌總監（yiwu-hq，odir）       改前：全部 → 改後：[yw-js]；一悟沒有任何對照時 → []
//   ④ 墨竹亭區督導（區域開、負責 [mzt-js]）改前：全部 → 改後：[mzt-js]；區域開但沒負責區域 → []
//   ⑤ 管理部同仁、財務部同仁、執行長     改前改後都：全部；店長（mzt-gf）改前改後都：[mzt-gf]
//   ⑥ 店長、廠長、廚藝總監各帶 audit.write 個別例外：改前改後都＝全部、補 audit.read（不在三種職稱）
//   ⑦ 區經理／區督導／品牌總監的 audit.write 只來自個別例外（規則表沒給）：一樣收範圍（大腦 2026-12-25 決定）
//   ⑧ 品牌總監另有兼任身分、該身分的規則給 audit.write：照舊全部（填寫權另有來源）；兼任身分沒給稽核權限：照樣收範圍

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
  titles: { sm: { parent: 'store' }, am: { parent: 'store' }, ft: { parent: 'store' }, pt: { parent: 'store' }, fm: { parent: 'store' }, rdd: { parent: 'store' }, ofs: { parent: 'office' }, osv: { parent: 'office' }, odir: { parent: 'office' },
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
const merged = (r) => P.permMergePerms_([], r.perms, r.auditScoped);
const region = (emp, stores) => ({ on: true, idx: { bySupervisor: emp ? { [emp]: ['R1'] } : {}, byRegion: { R1: { stores } } } });

// ===== 稽核：C1ALT =====
{
  const am = run({ unit: 'mzt-gf', title: 'am' });
  ok(eq(am.auditScope, ['mzt-gf', 'mzt-js']), '① 墨竹亭區經理：範圍＝墨竹亭有對照的兩家', am.auditScope);
  ok(has(am, 'audit.write') && !has(am, 'audit.read'), '① 墨竹亭區經理：仍有填寫 audit.write、計算結果沒有 audit.read', am.perms);
  ok(merged(am).indexOf('audit.write') !== -1 && merged(am).indexOf('audit.read') === -1, '① 合併登入權限（permMergePerms_）不補「看全部店」audit.read', merged(am));
  ok(am.auditScoped === true && P.permAuditWriteScoped_(am.perms, 'store:am', false) === true, '① permAuditWriteScoped_：區經理＝範圍受限的填單者（permCompute_ 回 auditScoped=true）');

  const osv = run({ unit: 'mala-hq', title: 'osv' });
  ok(eq(osv.auditScope, ['sxl-gf']) && has(osv, 'audit.write') && merged(osv).indexOf('audit.read') === -1, '② 小辛辣區督導（區域關）：[sxl-gf]、仍可填、不補 audit.read（美村沒對照被略過）', osv);

  const odir = run({ unit: 'yiwu-hq', title: 'odir' });
  ok(eq(odir.auditScope, ['yw-js']) && has(odir, 'audit.write'), '③ 一悟品牌總監：只有一悟有對照的 yw-js', odir);
  const odirNoMap = run({ unit: 'yiwu-hq', title: 'odir' }, { storeMap: { 'mala-gf': 'sxl-gf', 'mzt-gf': 'mzt-gf' } });
  ok(eq(odirNoMap.auditScope, []), '③ 一悟沒有任何店別對照：範圍 []（看不到，不是全部）', odirNoMap.auditScope);
  ok(!odir.auditScope.includes('sxl-gf') && !odir.auditScope.includes('mzt-gf') && !odir.auditScope.includes('ck'), '③ 品牌範圍不含他牌與央廚');

  const osvR = run({ unit: 'mzt-hq', title: 'osv', emp_no: 'E7' }, { regionCtx: region('E7', ['mzt-js']) });
  ok(eq(osvR.auditScope, ['mzt-js']) && has(osvR, 'audit.write'), '④ 墨竹亭區督導（區域開、負責 mzt-js）：只有負責區域', osvR);
  const osvNone = run({ unit: 'mzt-hq', title: 'osv', emp_no: 'E8' }, { regionCtx: region('', ['mzt-js']) });
  ok(eq(osvNone.auditScope, []), '④ 區域開但沒有負責區域：[]（照區域規格第 6 節）', osvNone.auditScope);
  const amR = run({ unit: 'mzt-gf', title: 'am', emp_no: 'E9' }, { regionCtx: region('E9', ['mzt-js']) });
  ok(eq(amR.auditScope, ['mzt-gf', 'mzt-js']), '④ 區經理（區域開、是區負責人）：照 audit.read.brand＝本品牌（區域限制只套 osv／oam）', amR.auditScope);
  const odirR = run({ unit: 'mzt-hq', title: 'odir', emp_no: 'E10' }, { regionCtx: region('E10', ['mzt-js']) });
  ok(eq(odirR.auditScope, ['mzt-gf', 'mzt-js']), '④ 品牌總監（區域開）：本品牌（區域只限區督導）', odirR.auditScope);

  const all = [
    ['管理部同仁', { unit: 'dzy-hq', dept: 'mgmt', title: 'hs' }], ['財務部同仁', { unit: 'dzy-hq', dept: 'fin', title: 'hs' }],
    ['財務部總監', { unit: 'dzy-hq', dept: 'fin', title: 'hm' }], ['營運相關同仁', { unit: 'dzy-hq', dept: 'ops', title: 'hs' }],
    ['執行長', { unit: 'dzy-hq', dept: 'mgmt', title: 'ceo' }], ['總經理', { unit: 'dzy-hq', dept: '', title: 'gm' }], ['董事長', { unit: 'dzy-hq', dept: '', title: 'chair' }]
  ];
  all.forEach(([name, s]) => { const r = run(s); ok(r.auditScope === 'all', '⑤ ' + name + '：照舊全部', r); });
  ok(merged(run({ unit: 'dzy-hq', dept: 'mgmt', title: 'hs' })).indexOf('audit.read') !== -1, '⑤ 管理部同仁：照舊有 audit.read');
  const sm = run({ unit: 'mzt-gf', title: 'sm' });
  ok(eq(sm.auditScope, ['mzt-gf']) && !has(sm, 'audit.write'), '⑤ 店長：照舊只有自己店、沒有填寫', sm);
  ok(P.permMergePerms_(['*'], []).indexOf('audit.read') === -1 && P.permMergePerms_(['*'], [])[0] === '*', 'admin（*）：合併不多補', P.permMergePerms_(['*'], []));

  // 邊界：只有 audit.write（沒有 brand／own）照舊全部；有 audit.read 的照舊全部；角色本身有 audit.write 照舊補 audit.read
  const onlyWrite = run({ unit: 'mala-gf', title: 'ft' }, { exs: [{ perm: 'audit.write', mode: 'add', until: '' }] });
  ok(onlyWrite.auditScope === 'all' && merged(onlyWrite).indexOf('audit.read') !== -1, '邊界：正職只有 audit.write 例外（沒有 brand／own）→ 照舊全部、補 audit.read', onlyWrite);
  const amRead = run({ unit: 'mzt-gf', title: 'am' }, { exs: [{ perm: 'audit.read', mode: 'add', until: '' }] });
  ok(amRead.auditScope === 'all', '邊界：區經理另有 audit.read 例外 → 全部', amRead.auditScope);
  // ⑥ 不在三種職稱的人另被給 audit.write：照改動前＝全部、補 audit.read（Codex B1；大腦 2026-12-25：只有 am／osv／odir 收範圍）
  const exW = { exs: [{ perm: 'audit.write', mode: 'add', until: '' }] };
  [['店長', { unit: 'mzt-gf', title: 'sm' }], ['廠長', { unit: 'ck', title: 'fm' }], ['廚藝總監', { unit: 'ck', title: 'rdd' }]].forEach(([name, st]) => {
    const r0 = run(st), r = run(st, exW);
    ok(has(r0, 'audit.read.own') && !has(r0, 'audit.write'), '⑥ 前置：' + name + '本來只有 audit.read.own', r0.perms);
    ok(r.auditScope === 'all' && r.auditScoped === false && has(r, 'audit.write') && merged(r).indexOf('audit.read') !== -1, '⑥ ' + name + '帶 audit.write 個別例外 → 全部、登入權限補 audit.read（同改動前）', r);
  });
  // ⑦ 三種職稱的 audit.write 只來自個別例外（規則表沒給）：一樣收範圍
  const RULES_NO_W = RULES.filter((r) => ['R902', 'R903', 'R904'].indexOf(r.rule_id) === -1);
  [['區經理', { unit: 'mzt-gf', title: 'am' }, ['mzt-gf', 'mzt-js']], ['區督導', { unit: 'mala-hq', title: 'osv' }, ['sxl-gf']], ['品牌總監', { unit: 'yiwu-hq', title: 'odir' }, ['yw-js']]].forEach(([name, st, want]) => {
    const r0 = run(st, { rules: RULES_NO_W });
    const r = run(st, Object.assign({ rules: RULES_NO_W }, exW));
    ok(!has(r0, 'audit.write') && eq(r0.auditScope, want), '⑦ 前置：' + name + '規則表沒給 audit.write', r0);
    ok(r.auditScoped === true && eq(r.auditScope, want) && has(r, 'audit.write') && merged(r).indexOf('audit.read') === -1, '⑦ ' + name + '的 audit.write 只來自個別例外 → 一樣收範圍 ' + JSON.stringify(want) + '、不補 audit.read', r);
  });
  // ⑧ 兼任身分：該身分的規則給 audit.write → 全部；兼任身分沒給稽核 → 照樣收範圍
  const RULES_XW = RULES.concat([{ rule_id: 'R990', ladder: 'hq', dept: 'it', title: '*', perm: 'audit.write' }]);
  const odirX = run({ unit: 'mzt-hq', title: 'odir', extra_depts: ['it:hs'] }, { rules: RULES_XW });
  ok(odirX.auditScope === 'all' && odirX.auditScoped === false && merged(odirX).indexOf('audit.read') !== -1, '⑧ 品牌總監兼任資訊部、資訊部規則給 audit.write → 全部（填寫權另有兼任身分來源）', odirX);
  const odirX2 = run({ unit: 'mzt-hq', title: 'odir', extra_depts: ['it:hs'] });
  ok(odirX2.auditScoped === true && eq(odirX2.auditScope, ['mzt-gf', 'mzt-js']), '⑧ 品牌總監兼任資訊部、資訊部沒給稽核權限 → 照樣收成本品牌', odirX2);
  ok(P.permMergePerms_(['audit.write'], ['audit.read.own']).indexOf('audit.read') !== -1, '邊界：角色本身有 audit.write → 照舊補 audit.read（範圍本來就放寬成全部）');
  const W = (perms, lt, x) => P.permAuditWriteScoped_(perms, lt, x);
  ok(!W(null, 'store:am') && !W(['audit.write'], 'store:am') && !W(['audit.write', 'audit.read', 'audit.read.brand'], 'store:am') && !W(['audit.read.brand'], 'store:am') && W(['audit.write', 'audit.read.own'], 'store:am')
    && W(['audit.write', 'audit.read.brand'], 'office:osv') && W(['audit.write', 'audit.read.brand'], 'office:odir')
    && !W(['audit.write', 'audit.read.own'], 'store:sm') && !W(['audit.write', 'audit.read.own'], 'store:fm') && !W(['audit.write', 'audit.read.own'], 'store:rdd') && !W(['audit.write', 'audit.read.brand'], 'office:am')
    && !W(['audit.write', 'audit.read.brand'], 'office:osv', true) && !W(['audit.write', 'audit.read.brand', '*'], 'office:osv') && !W(['audit.write', 'audit.read.brand'], ''),
    'permAuditWriteScoped_ 真值表（只有 store:am／office:osv／office:odir；兼任身分給的填寫、* → 不收）');
  ok(eq(P.PERM_AUDIT_SCOPED_TITLES, ['store:am', 'office:osv', 'office:odir']), '職稱名單集中在 PERM_AUDIT_SCOPED_TITLES');
  ok(P.permMergePerms_([], ['audit.write', 'audit.read.own']).indexOf('audit.read') !== -1 && P.permMergePerms_([], ['audit.write', 'audit.read.own'], false).indexOf('audit.read') !== -1 && P.permMergePerms_([], ['audit.write', 'audit.read.own'], true).indexOf('audit.read') === -1, 'permMergePerms_：只有 auditScoped=true 才不補 audit.read（沒傳＝照舊補）');
}

console.log(`\n通過 ${passed} / 失敗 ${failed}（共 ${passed + failed}）`);
if (failed) process.exit(1);
