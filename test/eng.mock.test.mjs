// test/eng.mock.test.mjs —— 工程部門（新店工程＋文件圖面）後端 Eng.gs（2026-12-25）
// 每支 action 至少一個測試（label 開頭 [actionName]，A-report 的對照表靠它產生）；擋點、冪等、樂觀鎖、purge、上線把關、資料不遺失。
// 金額、延後、擋點、欄位裁切的純函式本身由 test/eng-calc.test.mjs 驗；這裡驗「Eng.gs 有沒有照它的回答去讀表、寫表、擋」。
// ⚠ dzy 是公開 repo：示範竹北店、示範工程師甲、示範加盟主甲、0900-000-001、示範水電行，全部假資料。
'use strict';

import fs from 'node:fs';
import { buildWorld, DEMO_PLANS, rid } from './eng-world.mjs';
import { READ_ACTIONS, BATCH_READ_ACTIONS } from '../platform/dryrun.js';
import { FEATURE_ORDER } from '../modules/perms/lib.js';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1800) : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let N = 0;
const nid = (pre) => rid(pre, ++N);

const ALL_ACTIONS = ['engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engTplGet', 'engDocFolders', 'engDocList', 'engAlerts', 'engHistory', 'engSetup', 'engProjectCreate', 'engProjectSave',
  'engProjectVoid', 'engStationPlan', 'engStationDone', 'engTodoSave', 'engTodoCheck', 'engTodoVoid', 'engTplSave', 'engTplImport', 'engChangeCreate', 'engChangeSave', 'engChangeSign', 'engChangeNotify',
  'engChangeDone', 'engChangeVoid', 'engBillAdd', 'engBillVoid', 'engDiarySave', 'engDiaryVoid', 'engHvStart', 'engHvItemSave', 'engHvItemVoid', 'engHvItemCheck', 'engDefectFix', 'engDefectRecheck',
  'engDocAdd', 'engDocSave', 'engDocVoid', 'engGoLive', 'engPurgeTest', 'engPmSave'];
const READS = ['engMe', 'engProjectList', 'engProjectGet', 'engTodoList', 'engTplGet', 'engDocFolders', 'engDocList', 'engAlerts', 'engHistory'];

// ── 通用斷言：每個「回錯誤」的寫入呼叫，前後各拍一次全部 eng_* 表的快照，必須完全相同（回錯誤時一格都不能寫；2026-12-25）──
const errChecked = {};   // action → 檢查過的錯誤回應次數
const errBad = [];       // 回錯誤卻改了表的呼叫
function wrapNoWriteOnError(w) {
  const raw = w.post;
  const snapAll = () => JSON.stringify(Object.keys(w.app.sheets).filter((k) => /^eng_/.test(k)).sort().map((k) => [k, w.app.sheets[k]._rows()]));
  w.post = (a, p, t) => {
    const isWrite = READS.indexOf(a) === -1;
    const before = isWrite ? snapAll() : null;
    const r = raw(a, p, t);
    if (isWrite && r && r.ok === false) {
      errChecked[a] = (errChecked[a] || 0) + 1;
      if (snapAll() !== before) errBad.push(a + ' → ' + r.error);
    }
    return r;
  };
}

// ── 世界 ──
function fresh() {
  const w = buildWorld();
  wrapNoWriteOnError(w);
  const E = w.T('eng1');
  const P = (a, p, who) => w.post(a, p, who ? (w.people[who] ? w.T(who) : who) : E);
  const snap = () => JSON.stringify(Object.keys(w.app.sheets).filter((k) => /^eng_/.test(k)).sort().map((k) => [k, w.app.sheets[k]._rows()]));
  const setup = () => w.post('engSetup', {}, w.admin);
  const mkProj = (extra, who) => {
    const id = (extra && extra.id) || nid('EP');
    const r = P('engProjectCreate', Object.assign({ id, store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice(), use_tpl: true }, extra || {}), who);
    if (!r.ok) throw new Error('建專案失敗 ' + JSON.stringify(r));
    return id;
  };
  const get = (id, who) => { const r = P('engProjectGet', { id }, who); if (!r.ok) throw new Error('get 失敗 ' + JSON.stringify(r)); return r.data; };
  const rowsOf = (sheet) => w.app.sheets[sheet]._rows().slice(1);
  return { w, E, P, snap, setup, mkProj, get, rowsOf };
}
const sumOf = (d) => d.sum;

// ════════════════════════════════════════════════════════════════════
// 0. 登記：權限碼、白名單、預設規則為空
// ════════════════════════════════════════════════════════════════════
{
  const { w } = fresh();
  const sb = w.sb;
  const CODES = ['platform.eng-edit', 'platform.eng-ops', 'platform.eng-fin'];
  ok(CODES.every((c) => sb.PERM_GRANTABLE.indexOf(c) !== -1) && sb.PERM_GRANTABLE[sb.PERM_GRANTABLE.length - 1] === 'platform.aihelp' && sb.PERM_GRANTABLE.indexOf('platform.eng-fin') === sb.PERM_GRANTABLE.length - 2, '[登記] 三碼進 PERM_GRANTABLE 且插在 platform.aihelp 前');
  ok(CODES.every((c) => sb.PERM_LOCKED.indexOf(c) !== -1), '[登記] 三碼進 PERM_LOCKED（只有 admin 能開）');
  ok(eq(Array.from(sb.PERM_GRANTABLE), FEATURE_ORDER), '[登記] 前端權限設定清單 FEATURE_ORDER 與後端 PERM_GRANTABLE 逐字一致');
  ok(sb.permName_('platform.eng-edit') === '新店工程：工程部（看全部、可修改）' && sb.permName_('platform.eng-ops') === '新店工程：只看進度與待辦' && sb.permName_('platform.eng-fin') === '新店工程：只看預算與變更單', '[登記] 三碼中文名');
  const code = fs.readFileSync(new URL('../apps-script/platform/Code.gs', import.meta.url), 'utf8');
  ok(ALL_ACTIONS.length === 42 && ALL_ACTIONS.every((a) => sb.CODE_ALLOWED_ACTIONS.indexOf(a) !== -1 && new RegExp("case '" + a + "': return handle").test(code)), '[登記] 42 支 action 都在 CODE_ALLOWED_ACTIONS 與分派');
  const mut = code.slice(code.indexOf('var MUTATING_ACTIONS'), code.indexOf('if (MUTATING_ACTIONS[action])'));
  ok(mut.length > 100 && !/\beng[A-Z]/.test(mut), '[登記] 不列 MUTATING_ACTIONS（engWithLock_ 自己上鎖）');
  ok(READS.every((a) => READ_ACTIONS.platform.includes(a)) && ALL_ACTIONS.filter((a) => READS.indexOf(a) === -1).every((a) => !READ_ACTIONS.platform.includes(a)), '[登記] dryrun.js READ_ACTIONS 只放 9 支讀取，33 支寫入（含 engPmSave）不在');
  ok(eq(Array.from(sb.CODE_BATCH_READ_ACTIONS).filter((a) => /^eng/.test(a)), ['engAlerts', 'engExtAlerts']) && BATCH_READ_ACTIONS.includes('engAlerts') && BATCH_READ_ACTIONS.includes('engExtAlerts') && eq(Array.from(sb.CODE_BATCH_READ_ACTIONS), BATCH_READ_ACTIONS), '[登記] batchRead 白名單 eng 開頭只有 engAlerts（第一批）與 engExtAlerts（第二批起，spec-batch2 5.6）（後端與 dryrun.js 逐字一致）');
  ok(!/'engFile|'engFiles/.test(code), '[登記] 檔案用的全域函式（engFile*_）不在 Code.gs 白名單');
  ok(Array.isArray(sb.ENG_PERM_DEFAULT_RULES) && sb.ENG_PERM_DEFAULT_RULES.length === 0, '[登記] ENG_PERM_DEFAULT_RULES 是空陣列');
  const src = fs.readFileSync(new URL('../apps-script/platform/Eng.gs', import.meta.url), 'utf8');
  ok(/var ENG_PERM_DEFAULT_RULES = \[\];/.test(src) && !/PERM_SHEET_MAP|permAcNextId_|perm_map/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), '[登記] Eng.gs 沒有任何寫 perm_map 的程式碼');
  const aih = fs.readFileSync(new URL('../apps-script/platform/AiHelpPages.gs', import.meta.url), 'utf8');
  ok((aih.match(/"m":"eng-newstore"/g) || []).length === 4 && (aih.match(/"m":"eng-docs"/g) || []).length === 1, '[登記] AiHelpPages.gs 有五列（新店專案、全部待辦、檢核表範本、預設點交清單、門市圖面）');
}

// ════════════════════════════════════════════════════════════════════
// 1. engSetup：只有管、只補不覆蓋、不補任何權限規則、新權限碼沒有任何職位拿得到
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, rowsOf } = fresh();
  ok(P('engMe', {}, 'eng1').error === 'not_inited', '[engSetup] 還沒初始化：工程部同仁打 engMe → not_inited');
  ok(P('engSetup', {}, 'eng1').error === 'forbidden' && P('engSetup', {}, 'ops').error === 'forbidden', '[engSetup] 非管理者不能初始化（連有 eng-edit 的人也不行）');
  ok(w.post('engSetup', {}, '').error === 'unauthorized', '[engSetup] 沒登入 → unauthorized');
  const pm0 = w.app.sheets.perm_map._rows().length;
  const s1 = w.post('engSetup', {}, w.admin);
  ok(s1.ok && s1.data.created.length === 15 && s1.data.tplSeeded === 14 && eq(s1.data.permAdded, []), '[engSetup] 管理者初始化：建 15 張表、範本放 14 項、permAdded 空', s1);
  ok(w.app.sheets.perm_map._rows().length === pm0, '[engSetup] perm_map 一列都沒多');
  const hit = w.app.sheets.perm_map._rows().filter((r) => r.some((c) => /platform\.eng-/.test(String(c))));
  ok(hit.length === 0, '[engSetup] 權限對照表找不到任何一列含三個新碼');
  const mapGet = w.post('permMapGet', {}, w.admin);
  ok(mapGet.ok && !JSON.stringify(mapGet.data.rules).includes('platform.eng-'), '[engSetup] permMapGet 回應裡也沒有（沒有任何職位預設拿得到）');
  const sheetsNow = w.sb.ENG_SHEET_ORDER.every((n) => w.app.sheets[n] && JSON.stringify(w.app.sheets[n]._rows()[0]) === JSON.stringify(w.sb.engHeaders_(n)));
  ok(sheetsNow, '[engSetup] 15 張表的表頭與 engHeaders_（eng_files 用 EngFiles.gs 的 ENG_FILES_H）一致');
  ok(rowsOf('eng_tpl').length === 14 && rowsOf('eng_settings').length === 1, '[engSetup] eng_tpl 14 列、eng_settings 只有 tpl_ver（live 沒設）');
  const before = JSON.stringify(Object.keys(w.app.sheets).filter((k) => /^eng_/.test(k)).map((k) => w.app.sheets[k]._rows()));
  const s2 = w.post('engSetup', {}, w.admin);
  const after = JSON.stringify(Object.keys(w.app.sheets).filter((k) => /^eng_/.test(k)).map((k) => w.app.sheets[k]._rows()));
  ok(s2.ok && s2.data.created.length === 0 && s2.data.tplSeeded === 0 && before === after, '[engSetup] 重按不覆蓋、不重複放範本');
  w.app.sheets.eng_tpl._data[1][2] = '"我改過的項目"';
  w.post('engSetup', {}, w.admin);
  ok(String(w.app.sheets.eng_tpl._rows()[1][2]) === '"我改過的項目"', '[engSetup] 範本被改過後重按也不覆蓋');
  w.app.sheets.eng_projects._data[0][1] = 'oops';
  const s3 = w.post('engSetup', {}, w.admin);
  ok(!s3.ok, '[engSetup] 表頭被改壞：停止初始化（不把資料寫錯位）', s3);
}

// ════════════════════════════════════════════════════════════════════
// 2. engMe
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup } = fresh();
  setup();
  const e = P('engMe', {}, 'eng1'), o = P('engMe', {}, 'ops'), f = P('engMe', {}, 'fin'), a = w.post('engMe', {}, w.admin);
  ok(e.ok && e.data.today === '2026-12-24' && e.data.roles.edit && !e.data.roles.ops && e.data.canUpload && e.data.live === false && e.data.stations.length === 8 && e.data.trades.length === 9 && e.data.docCats.length === 4 && e.data.limits.partBytes === 184320, '[engMe] 工：今天、身分、canUpload、八站、工種、圖面分類、上傳上限', e);
  ok(o.ok && !o.data.canUpload && o.data.docCats === undefined && o.data.limits === undefined && o.data.trades === undefined && o.data.roles.ops, '[engMe] 營：canUpload false、不給 trades／docCats／limits（修正單 10）', o);
  ok(f.ok && !f.data.canUpload && f.data.docCats === undefined && f.data.limits === undefined && f.data.trades === undefined, '[engMe] 財：同營', f);
  ok(a.ok && a.data.isAdmin && a.data.roles.edit && a.data.roles.ops && a.data.roles.fin && a.data.canUpload, '[engMe] 管理者：三種身分都有、canUpload（管可以上傳）');
}

// ════════════════════════════════════════════════════════════════════
// 3. engProjectCreate／Save／Void／Get／List
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const id = nid('EP');
  const body = { id, store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 2800000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice(), use_tpl: true };
  const r = P('engProjectCreate', body);
  ok(r.ok && r.data.id === id && r.data.ver === 1 && r.data.project.store === '示範竹北店' && r.data.project.owner.phone === '0900-000-001', '[engProjectCreate] 建專案：回 {id, ver, project}', r);
  const todos = r.data.project.todos;
  ok(todos.length === 14 && todos.every((t) => t.checker === 'eng'), '[engProjectCreate] use_tpl：依範本帶入 14 項待辦、checker 全是 eng');
  const fire = todos.find((t) => t.text === '消防安檢申請'), pay = todos.find((t) => t.text === '加盟金入帳確認');
  ok(fire.due === '2026-12-23' && fire.anchor.idx === 5 && fire.anchor.offset === -20 && pay.due === '2026-11-05' && pay.anchor.offset === 2, '[engProjectCreate] 待辦期限＝錨站預計日＋offset（點交 1/12 前 20 天＝12/23；簽約後 2 天）', { fire, pay });
  ok(rowsOf('eng_stations').length === 8 && rowsOf('eng_owners').length === 1 && rowsOf('eng_projects').length === 1, '[engProjectCreate] 八站、加盟主、專案各寫進對應的表');
  const sheetRow = rowsOf('eng_projects')[0];
  ok(String(sheetRow[w.sb.ENG_H.eng_projects.indexOf('test')]) === 'TRUE' && String(rowsOf('eng_owners')[0][2]) === '"0900-000-001"', '[engProjectCreate] 還沒上線＝test 記 TRUE；電話以 JSON 字串存（開頭 0 不被吃掉）');
  const d0 = rowsOf('eng_projects').length;
  const dup = P('engProjectCreate', body);
  ok(dup.ok && dup.data.dup === true && dup.data.id === id && rowsOf('eng_projects').length === d0 && rowsOf('eng_stations').length === 8 && rowsOf('eng_todos').length === 14, '[engProjectCreate] 同編號同人重送＝回原本那筆（dup:true），不重複寫', dup);
  const dup2 = P('engProjectCreate', body, 'eng2');
  ok(dup2.error === 'conflict', '[engProjectCreate] 同編號不同人 → conflict');
  const bad = (patch) => P('engProjectCreate', Object.assign({}, body, { id: nid('EP') }, patch));
  const s0 = snap();
  ok(['38,000', 1.5, 0.1, -5, 1e10, '2800000', null].every((b) => bad({ budget: b }).error === 'amount_invalid'), '[engProjectCreate] 預算送字串、小數、負數、超過上限、null → amount_invalid（D9）');
  ok(bad({ brand: 'xx' }).error === 'bad_request' && bad({ kind: '合資店' }).error === 'bad_request' && bad({ id: 'EP-1' }).error === 'bad_request' && bad({ store_name: '' }).error === 'bad_request', '[engProjectCreate] 品牌、種類、編號、店名不合 → bad_request');
  ok(bad({ plans: DEMO_PLANS.slice(0, 7) }).error === 'bad_request' && bad({ plans: ['2026-13-01'].concat(DEMO_PLANS.slice(1)) }).error === 'bad_request', '[engProjectCreate] 八站沒填滿或日期壞 → bad_request');
  const swapped = DEMO_PLANS.slice(); swapped[3] = '2026-11-01';
  ok(bad({ plans: swapped }).error === 'station_order', '[engProjectCreate] 後一站早於前一站 → station_order');
  ok(bad({ unit: 'no-such-unit' }).error === 'bad_request' && bad({ pm_emp: 'E99999' }).error === 'bad_request', '[engProjectCreate] 門市代號或負責人不存在 → bad_request');
  ok(bad({ owner: { name: '', phone: '0900-000-001' } }).error === 'bad_request' && bad({ owner: { name: '示範加盟主甲', phone: 'abc' } }).error === 'bad_request', '[engProjectCreate] 加盟主姓名空或電話格式錯 → bad_request');
  ok(snap() === s0, '[engProjectCreate] 全部被擋的請求一格都沒寫');
  // 修正單 1a、2：Create 的店名也過營、財的文字檢查
  ok(bad({ store_name: '示範竹北店 2800000' }).error === 'ops_text_leak' && bad({ store_name: '示範竹北店 NT$38,000' }).error === 'ops_text_leak', '[engProjectCreate] 店名含金額樣式 → ops_text_leak（修正單 1a）');
  ok(bad({ store_name: '示範加盟主甲的店' }).error === 'ops_text_leak', '[engProjectCreate] 店名含這個專案的加盟主姓名 → ops_text_leak');
  ok(bad({ store_name: '示範竹北店 0900-000-001' }).error === 'ops_text_leak', '[engProjectCreate] 店名含電話樣式 → ops_text_leak');
  ok(snap() === s0, '[engProjectCreate] 洩漏被擋時也沒寫任何東西');
  const noTpl = P('engProjectCreate', Object.assign({}, body, { id: nid('EP'), use_tpl: false, kind: '直營店' }));
  ok(noTpl.ok && noTpl.data.project.todos.length === 0 && !noTpl.data.project.owner && rowsOf('eng_owners').length === 1, '[engProjectCreate] 直營店：不寫加盟主；use_tpl false 不帶待辦');
  ok(P('engProjectCreate', body, 'ops').error === 'forbidden' && P('engProjectCreate', body, 'fin').error === 'forbidden' && P('engProjectCreate', body, 'plain').error === 'forbidden', '[engProjectCreate] 營、財、沒碼的人 → forbidden');

  // ── engProjectGet／engProjectList ──
  const g = get(id);
  ok(g.id === id && g.ver === 1 && g.test === true && g.stations.length === 8 && g.budget === 2800000, '[engProjectGet] 工：回完整專案', Object.keys(g));
  ok(P('engProjectGet', { id: 'EP-NOPE00-0000' }).error === 'not_found' && P('engProjectGet', {}).error === 'not_found', '[engProjectGet] 找不到 → not_found');
  const lst = P('engProjectList', {});
  ok(lst.ok && lst.data.rows.length === 2 && lst.data.kpis.live === 2, '[engProjectList] 工：兩個進行中專案、kpis.live 2', lst.data && lst.data.kpis);
  ok(P('engProjectList', { filter: 'done' }).data.rows.length === 0, '[engProjectList] filter done：沒有已開幕的');

  // ── engProjectSave ──
  const sv0 = snap();
  const noVer = P('engProjectSave', { id, store_name: '示範竹北二店' });
  ok(noVer.error === 'conflict' && noVer.current && noVer.current.id === id, '[engProjectSave] 沒帶 ver → conflict＋current（修正單 3）', noVer);
  ok(P('engProjectSave', { id, ver: 99, store_name: '示範竹北二店' }).error === 'conflict' && snap() === sv0, '[engProjectSave] ver 不符 → conflict，沒寫');
  const s1 = P('engProjectSave', { id, ver: 1, req_id: 'rq-1', store_name: '示範竹北二店', pm_emp: w.people.eng1.emp, unit: 'mala-gf' });
  ok(s1.ok && s1.data.ver === 2 && s1.data.project.store === '示範竹北二店' && s1.data.project.pm === '示範工程師甲' && s1.data.project.unit === 'mala-gf', '[engProjectSave] 改店名、負責人、對應門市：ver 1→2', s1);
  const s1b = P('engProjectSave', { id, ver: 1, req_id: 'rq-1', store_name: '示範竹北二店' });
  ok(s1b.ok && s1b.data.dup === true && s1b.data.ver === 2 && rowsOf('eng_projects').length === 2, '[engProjectSave] 斷線重按（同 req_id、舊 ver）＝視為已成功，不變兩次');
  ok(P('engProjectSave', { id, ver: 1, req_id: 'rq-other', store_name: 'zz' }).error === 'conflict', '[engProjectSave] 不同 req_id 拿舊 ver → conflict');
  ok(P('engProjectSave', { id, ver: 2, budget: 3000000 }).error === 'need_reason', '[engProjectSave] 改原預算沒寫原因 → need_reason（修正單 15）');
  const sb2 = P('engProjectSave', { id, ver: 2, budget: 3000000, reason: '加盟主追加設備' });
  ok(sb2.ok && sb2.data.project.budget === 3000000, '[engProjectSave] 改原預算＋原因：成功', sb2);
  const logRow = rowsOf('eng_log').filter((r) => String(r[2]) === '"engProjectSave"' || String(r[2]) === 'engProjectSave').pop();
  ok(logRow && /2,800,000/.test(String(logRow[5])) && /3,000,000/.test(String(logRow[5])) && /加盟主追加設備/.test(String(logRow[5])), '[engProjectSave] eng_log 記前後值與原因', logRow);
  ok(P('engProjectSave', { id, ver: 3, budget: -1, reason: 'x' }).error === 'amount_invalid', '[engProjectSave] 預算不合 → amount_invalid');
  ok(P('engProjectSave', { id, ver: 3, store_name: '示範竹北店 52,000' }).error === 'ops_text_leak', '[engProjectSave] 店名含金額 → ops_text_leak');
  ok(P('engProjectSave', { id, ver: 3, store_name: '示範加盟主甲分店' }).error === 'ops_text_leak', '[engProjectSave] 店名含本專案加盟主姓名 → ops_text_leak');
  // origs 只在沒有延後紀錄時可改
  const oid = mkProj({ id: nid('EP'), store_name: '示範中壢店' });
  const newOrigs = DEMO_PLANS.map((d) => d.replace('2026-', '2026-').replace('2027-01-29', '2027-02-05'));
  const so = P('engProjectSave', { id: oid, ver: 1, origs: newOrigs });
  const og = get(oid);
  ok(so.ok && og.stations[7].orig === '2027-02-05' && og.stations[7].plan === '2027-02-05' && og.origOpen === '2027-02-05', '[engProjectSave] 還沒有延後紀錄：origs 可改（原訂與預計一起改）', so);
  ok(P('engProjectSave', { id: oid, ver: 2, origs: DEMO_PLANS.slice(0, 7) }).error === 'bad_request', '[engProjectSave] origs 沒填滿 → bad_request');
  ok(P('engStationPlan', { project_id: oid, idx: 6, plan: '2027-01-22', reason: '場地交期', ver: 2 }).ok, '[engProjectSave] （前置）先做一次延後');
  ok(P('engProjectSave', { id: oid, ver: 3, origs: DEMO_PLANS.slice() }).error === 'bad_state', '[engProjectSave] 已經有延後紀錄：origs 不能再改 → bad_state');

  // 加盟主姓名反向掃（修正單 1b、2）
  const rid1 = mkProj({ id: nid('EP'), store_name: '示範新竹店', owner: { name: '示範加盟主乙', phone: '0900-000-002' } });
  const g1 = get(rid1);
  const tid = nid('ET');
  ok(P('engTodoSave', { id: tid, project_id: rid1, text: '請丙先生確認報價', dept: 'eng', due: '2027-01-01' }).ok, '[engProjectSave] （前置）待辦文字裡有「丙先生」');
  ok(P('engProjectSave', { id: rid1, ver: g1.ver, owner: { name: '丙先生', phone: '0900-000-002' } }).error === 'ops_text_leak', '[engProjectSave] 改加盟主姓名成「丙先生」：營運部看得到的待辦文字已含這個名字 → ops_text_leak（反向掃，修正單 1b）');
  const ch0 = nid('EC');
  ok(P('engChangeCreate', { id: ch0, project_id: rid1, title: '加盟主丁先生指定改款', amount: 1000, vendor: '示範木作行' }).ok, '[engProjectSave] （前置）變更單標題含「丁先生」');
  const rr = P('engProjectSave', { id: rid1, ver: g1.ver, owner: { name: '丁先生', phone: '0900-000-002' } });
  ok(rr.error === 'fin_text_leak', '[engProjectSave] 改加盟主姓名成「丁先生」：財務部看得到的變更單標題已含 → fin_text_leak（修正單 2）', rr);
  const rr2 = P('engProjectSave', { id: rid1, ver: g1.ver, owner: { name: '示範加盟主戊', phone: '0900-000-003' } });
  ok(rr2.ok && rr2.data.project.owner.name === '示範加盟主戊', '[engProjectSave] 改成沒出現在任何文字裡的名字：成功');

  // ── engProjectVoid ──
  const vid = mkProj({ id: nid('EP'), store_name: '示範南屯店' });
  ok(P('engProjectVoid', { id: vid, ver: 1, reason: '' }).error === 'reason_required', '[engProjectVoid] 沒寫原因 → reason_required');
  ok(P('engProjectVoid', { id: vid, ver: 5, reason: '重複建立' }).error === 'conflict', '[engProjectVoid] ver 不符 → conflict');
  const vv = P('engProjectVoid', { id: vid, ver: 1, reason: '重複建立' });
  ok(vv.ok && vv.data.ver === 2, '[engProjectVoid] 作廢成功', vv);
  ok(P('engProjectGet', { id: vid }).error === 'not_found' && !P('engProjectList', {}).data.rows.some((x) => x.id === vid), '[engProjectVoid] 作廢後讀不到、清單沒有');
  const incl = P('engProjectGet', { id: vid, include_void: true });
  ok(incl.ok && incl.data.id === vid && P('engProjectGet', { id: vid, include_void: true }, 'ops').error === 'not_found', '[engProjectVoid] 工可帶 include_void 看作廢的；營看不到', incl.ok ? Object.keys(incl.data) : incl);
  ok(P('engTodoSave', { id: nid('ET'), project_id: vid, text: 'x', dept: 'eng', due: '2027-01-01' }).error === 'not_found', '[engProjectVoid] 作廢專案不能再寫子項目 → not_found');
  ok(rowsOf('eng_projects').length === 5 && rowsOf('eng_todos').some((r) => String(r[1]) === JSON.stringify(vid)), '[engProjectVoid] 不刪列：專案與待辦的列都還在');
}

// ════════════════════════════════════════════════════════════════════
// 4. 站點：改預計日連動（F1～F7）、標完成
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const id = mkProj();
  const st = (d) => d.stations.map((s) => s.plan);
  const todo = (d, t) => d.todos.find((x) => x.text === t);
  let g = get(id);
  const fireDue0 = todo(g, '消防安檢申請').due, shopDue0 = todo(g, '店長人選確認').due;
  const r1 = P('engStationPlan', { project_id: id, idx: 2, plan: '2026-11-20', reason: '加盟主要求改吧台位置（變更單 01）', ver: g.ver, req_id: 'f1' });
  g = r1.data.project;
  ok(r1.ok && eq(st(g), ['2026-11-03', '2026-11-20', '2026-11-27', '2026-12-24', '2027-01-15', '2027-01-22', '2027-01-29', '2027-02-01']), '[engStationPlan] F1：圖面定稿 +3 天，後面各站順延', st(g));
  ok(g.stations[1].late === 3 && g.stations[1].why.indexOf('吧台') !== -1 && g.stations.every((s, i) => s.orig === DEMO_PLANS[i]) && g.open === '2027-02-01' && g.late === 3, '[engStationPlan] F1：該站 late 3、原因寫入、所有 orig 不動、專案 late 3', g.stations);
  ok(todo(g, '消防安檢申請').due === '2026-12-26' && todo(g, '店長人選確認').due === '2026-12-10' && todo(g, '加盟金入帳確認').due === '2026-11-05', '[engStationPlan] F1：錨在第 2 站之後的未完成待辦都 +3，錨在第 1 站的不動', { fire: todo(g, '消防安檢申請').due });
  ok(g.ver === 2 && todo(g, '消防安檢申請').ver === 2 && todo(g, '加盟金入帳確認').ver === 1, '[engStationPlan] F1：專案 ver 1→2、被推的待辦各自 ver+1、沒被推的不動');
  const delays = rowsOf('eng_delays');
  ok(delays.length === 1 && JSON.parse(delays[0][8]).stations.length === 7 && JSON.parse(delays[0][8]).todos.length >= 8, '[engStationPlan] F1：eng_delays 記一列，moved 含連動的站與待辦前後日期');
  // 已完成的待辦不動
  const cid = todo(g, '店長人選確認').id;
  ok(P('engTodoCheck', { id: cid, done: true, ver: todo(g, '店長人選確認').ver }).ok, '[engStationPlan] （前置）把「店長人選確認」打勾');
  g = get(id);
  const r2 = P('engStationPlan', { project_id: id, idx: 4, plan: '2026-12-29', reason: '排煙風管改道（變更單 03）', ver: g.ver });
  g = r2.data.project;
  ok(r2.ok && eq(st(g), ['2026-11-03', '2026-11-20', '2026-11-27', '2026-12-29', '2027-01-20', '2027-01-27', '2027-02-03', '2027-02-06']) && g.late === 8, '[engStationPlan] F2：設備進場再 +5，專案 late 8（開幕 2/6）', st(g));
  ok(g.stations[3].late === 5 && todo(g, '店長人選確認').due === '2026-12-10' && todo(g, '消防安檢申請').due === '2026-12-31', '[engStationPlan] F2：已完成的待辦不動、其餘錨站≥4 的 +5', { shop: todo(g, '店長人選確認').due });
  // F3：原因空白 → 一格都不寫
  const s3 = snap();
  const r3 = P('engStationPlan', { project_id: id, idx: 5, plan: '2027-01-25', reason: '   ', ver: g.ver });
  ok(r3.error === 'reason_required' && snap() === s3, '[engStationPlan] F3：原因空白 → reason_required，所有日期與 ver 都不變（整個 eng_* 逐格比對）', r3);
  ok(P('engStationPlan', { project_id: id, idx: 5, plan: '2027-01-25', reason: '今年 12,000 元', ver: g.ver }).error === 'ops_text_leak', '[engStationPlan] 原因含金額樣式 → ops_text_leak（營運部看得到延後原因）');
  ok(P('engStationPlan', { project_id: id, idx: 5, plan: '2027-01-25', reason: '示範加盟主甲要求', ver: g.ver }).error === 'ops_text_leak' && snap() === s3, '[engStationPlan] 原因含加盟主姓名 → ops_text_leak，沒寫');
  ok(P('engStationPlan', { project_id: id, idx: 5, plan: '2027-01-25', reason: '廠商延期', ver: g.ver, req_id: 'x' }).ok, '[engStationPlan] 原因合格就成功');
  g = get(id);
  // plan 沒變＝什麼都不做
  const s4 = snap();
  const r4 = P('engStationPlan', { project_id: id, idx: 5, plan: g.stations[4].plan, reason: '', ver: g.ver });
  ok(r4.ok && snap() === s4, '[engStationPlan] 預計日沒變：什麼都不做（回 ok，不加 ver）');
  // F7：兩人同時
  g = get(id);
  const a = P('engStationPlan', { project_id: id, idx: 7, plan: '2027-02-06', reason: '甲推三天', ver: g.ver }, 'eng1');
  const b = P('engStationPlan', { project_id: id, idx: 7, plan: '2027-02-05', reason: '乙推兩天', ver: g.ver }, 'eng2');
  ok(a.ok && b.error === 'conflict' && b.current && b.current.id === id && b.current.ver === a.data.ver, '[engStationPlan] F7：兩人同時改，後到的 conflict＋current（不會變成 +5）', b);
  ok(get(id).stations[6].plan === '2027-02-06', '[engStationPlan] F7：資料是甲的結果');
  ok(P('engStationPlan', { project_id: id, idx: 9, plan: '2027-02-06', reason: 'x', ver: 1 }).error === 'bad_request' && P('engStationPlan', { project_id: id, idx: 7, plan: 'bad', reason: 'x', ver: 1 }).error === 'bad_request', '[engStationPlan] 站別或日期壞 → bad_request');
  ok(P('engStationPlan', { project_id: id, idx: 7, plan: '2027-02-07', reason: 'x' }).error === 'conflict', '[engStationPlan] 沒帶 ver → conflict（修正單 3）');

  // F4／F5／F6：南屯
  const nid4 = mkProj({ id: nid('EP'), store_name: '示範南屯店', plans: ['2026-12-01', '2026-12-30', '2027-01-20', '2027-02-10', '2027-03-01', '2027-03-10', '2027-03-20', '2027-03-30'] });
  let n = get(nid4);
  const d1 = P('engStationDone', { project_id: nid4, idx: 1, done: '2026-12-08', reason: '加盟主晚簽', ver: n.ver });
  ok(d1.ok && d1.data.project.stations[0].done === '2026-12-08' && d1.data.project.stations[0].late === 7 && d1.data.project.stations[1].plan === '2026-12-30', '[engStationDone] 簽約晚 7 天完成：該站 late 7、不推後面的站（修正單 16）', d1);
  n = d1.data.project;
  const f4 = P('engStationPlan', { project_id: nid4, idx: 2, plan: '2026-12-27', reason: '加盟主提早確認', ver: n.ver });
  ok(f4.ok && f4.data.project.stations.map((s) => s.plan).join() === ['2026-12-01', '2026-12-27', '2027-01-17', '2027-02-07', '2027-02-26', '2027-03-07', '2027-03-17', '2027-03-27'].join() && f4.data.project.stations[0].plan === '2026-12-01', '[engStationPlan] F4：提早 3 天，後面各站與錨站≥2 的待辦都 −3，已完成的簽約不動', f4.data && f4.data.project.stations.map((s) => s.plan));
  n = f4.data.project;
  ok(P('engStationPlan', { project_id: nid4, idx: 2, plan: '2026-12-07', reason: '想更早', ver: n.ver }).error === 'station_order', '[engStationPlan] F5：圖面定稿改成早於簽約完成日 → station_order');
  ok(P('engStationPlan', { project_id: nid4, idx: 1, plan: '2026-12-10', reason: '補登', ver: n.ver }).error === 'station_done', '[engStationPlan] F6：已完成的站改 plan → station_done');
  // 標完成：提早或準時不用原因、不可晚於今天
  ok(P('engStationDone', { project_id: nid4, idx: 2, done: '2027-01-05', ver: n.ver }).error === 'bad_date', '[engStationDone] 完成日晚於今天 → bad_date');
  const d2 = P('engStationDone', { project_id: nid4, idx: 2, done: '2026-12-20', ver: n.ver });
  ok(d2.ok && d2.data.project.stations[1].done === '2026-12-20' && d2.data.project.stations[1].late === -3 && d2.data.project.stations[1].plan === '2026-12-27', '[engStationDone] 提早完成：不用原因、不改預計日（late 仍是原訂與預計的差）', d2);
  n = d2.data.project;
  ok(P('engStationDone', { project_id: nid4, idx: 3, done: '2026-12-10', ver: n.ver }).error === 'station_order', '[engStationDone] 完成日早於前一站完成日 → station_order');
    const undo = P('engStationDone', { project_id: nid4, idx: 2, done: '', ver: n.ver });
  ok(undo.ok && undo.data.project.stations[1].done === '' && undo.data.project.stations[2].plan === n.stations[2].plan, '[engStationDone] 取消完成（done 空）：不回推日期', undo);

  // 點交未完成不能標第 5 站完成（handover_open）→ 做完點交才行
  const hid = mkProj({ id: nid('EP'), store_name: '示範永康店', plans: ['2026-10-01', '2026-10-10', '2026-10-20', '2026-11-01', '2026-11-15', '2026-11-25', '2026-12-05', '2026-12-15'] });
  let h = get(hid);
  const lateDone = P('engStationDone', { project_id: hid, idx: 1, done: '2026-10-05', ver: h.ver });
  ok(lateDone.error === 'reason_required', '[engStationDone] 晚於預計日完成卻沒寫原因 → reason_required', lateDone);
  const lateOk = P('engStationDone', { project_id: hid, idx: 1, done: '2026-10-05', reason: '加盟主晚簽', ver: h.ver });
  ok(lateOk.ok && lateOk.data.project.stations[0].late === 4 && lateOk.data.project.stations[1].plan === '2026-10-10', '[engStationDone] 晚完成寫了原因：成功、該站 late 4、不推後面（修正單 16）', lateOk);
  h = lateOk.data.project;
  for (let i = 2; i <= 4; i++) { const r = P('engStationDone', { project_id: hid, idx: i, done: h.stations[i - 1].plan, ver: h.ver }); ok(r.ok, '[engStationDone] （前置）第 ' + i + ' 站完成'); h = r.data.project; }
  const blocked = P('engStationDone', { project_id: hid, idx: 5, done: '2026-11-15', ver: h.ver });
  ok(blocked.error === 'handover_open', '[engStationDone] 點交還沒開始就標第 5 站完成 → handover_open', blocked);
  const hs = P('engHvStart', { project_id: hid, ver: h.ver, items: [{ area: '吧台', name: '檯面' }], req_id: 'hs1' });
  ok(hs.ok && hs.data.project.handover.state === 'doing', '[engHvStart] 開始點交（自訂 1 項）→ handover.state doing', hs);
  h = hs.data.project;
  ok(P('engStationDone', { project_id: hid, idx: 5, done: '2026-11-15', ver: h.ver }).error === 'handover_open', '[engStationDone] 點交進行中仍擋 handover_open');
  const item = h.handover.items[0];
  const cBad = P('engHvItemCheck', { id: item.id, ver: item.ver, result: 'bad', photos: [w.upload('eng1')], defect: { text: '檯面右側刮痕', vendor: '示範木作行', due: '2026-11-20' } });
  ok(cBad.ok, '[engHvItemCheck] 點交不合格＋照片＋缺失說明：成功', cBad);
  h = cBad.data.project;
  const df = h.handover.defects[0];
  ok(h.handover.state === 'doing' && h.handover.items[0].result === 'bad' && df.state === 'open', '[engHvItemCheck] 項目 result bad、開一筆缺失 open、點交仍未完成');
  ok(P('engStationDone', { project_id: hid, idx: 5, done: '2026-11-15', ver: h.ver }).error === 'handover_open', '[engStationDone] 有 open 缺失時仍擋');
  ok(P('engDefectFix', { id: df.id, ver: df.ver, fixed_on: '2027-02-01' }).error === 'bad_date', '[engDefectFix] 修好日晚於今天 → bad_date');
  const fx = P('engDefectFix', { id: df.id, ver: df.ver, fixed_on: '2026-11-18', photos: [w.upload('eng1')] });
  ok(fx.ok && fx.data.project.handover.defects[0].state === 'fixed', '[engDefectFix] open→fixed（修好等複查）', fx);
  h = fx.data.project;
  ok(P('engStationDone', { project_id: hid, idx: 5, done: '2026-11-15', ver: h.ver }).error === 'handover_open', '[engStationDone] 缺失只是修好還沒複查通過：仍擋（沒有靠修好繞過）');
  const rc0 = P('engDefectRecheck', { id: df.id, ver: h.handover.defects[0].ver, pass: false, note: '' });
  ok(rc0.error === 'reason_required', '[engDefectRecheck] 複查不通過沒寫說明 → reason_required');
  const rc1 = P('engDefectRecheck', { id: df.id, ver: h.handover.defects[0].ver, pass: false, note: '還是有一道細痕' });
  ok(rc1.ok && rc1.data.project.handover.defects[0].state === 'open', '[engDefectRecheck] 複查不通過：fixed→open', rc1);
  h = rc1.data.project;
  const fx2 = P('engDefectFix', { id: df.id, ver: h.handover.defects[0].ver, fixed_on: '2026-11-19' });
  h = fx2.data.project;
  const rc2 = P('engDefectRecheck', { id: df.id, ver: h.handover.defects[0].ver, pass: true });
  ok(rc2.ok && rc2.data.project.handover.defects[0].state === 'closed' && rc2.data.project.handover.items[0].result === 'ok' && rc2.data.project.handover.state === 'done', '[engDefectRecheck] 複查通過：缺失 closed、該項自動改 ok、點交完成 done', rc2);
  h = rc2.data.project;
  const sd5 = P('engStationDone', { project_id: hid, idx: 5, done: '2026-11-15', ver: h.ver });
  ok(sd5.ok && sd5.data.project.stations[4].done === '2026-11-15', '[engStationDone] 點交完成後第 5 站可以標完成', sd5);
  ok(P('engDefectFix', { id: df.id, ver: 99, fixed_on: '2026-11-19' }).error === 'conflict', '[engDefectFix] ver 不符 → conflict');
  ok(P('engDefectRecheck', { id: df.id, ver: rc2.data.project.handover.defects[0].ver, pass: true }).error === 'bad_state', '[engDefectRecheck] 已 closed 再複查 → bad_state');
  ok(P('engDefectFix', { id: df.id, ver: rc2.data.project.handover.defects[0].ver, fixed_on: '2026-11-19' }).error === 'bad_state', '[engDefectFix] 已 closed 再修好 → bad_state');
}

// ════════════════════════════════════════════════════════════════════
// 4b. 最後一站（開幕）要前面各站都完成才能標完成（2026-12-25 工程部驗收；spec M 節「替主管做的決定」）。只擋第 8 站
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, snap } = fresh();
  setup();
  const plans = ['2026-10-01', '2026-10-05', '2026-10-10', '2026-10-15', '2026-10-20', '2026-10-25', '2026-11-01', '2026-11-10'];
  const oid = mkProj({ id: nid('EP'), store_name: '示範開幕店', plans });
  const done = (idx, d) => P('engStationDone', { project_id: oid, idx, done: d === undefined ? plans[idx - 1] : d, ver: get(oid).ver });
  const BLOCK = /前面還有站沒完成，不能標開幕/;
  // 直接打後端：前面一站都沒完成就標第 8 站 → 擋下、整個資料不變、專案沒變已開幕
  const s0 = snap();
  const e1 = done(8);
  ok(e1.ok === false && e1.error === 'earlier_open' && BLOCK.test(e1.message) && /簽約、圖面定稿/.test(e1.message) && snap() === s0 && get(oid).opened === false && get(oid).stations[7].done === '', '[engStationDone] 前面都沒完成就標第 8 站 → earlier_open＋白話 message，全表快照不變、專案沒有變已開幕', e1);
  // 其他站不受影響：前面沒完成也能先標第 7 站、第 3 站（工地會交錯）
  ok(done(7).ok && get(oid).stations[6].done === plans[6], '[engStationDone] 其他站不加順序限制：第 7 站先標完成可以');
  ok(done(3).ok && get(oid).stations[2].done === plans[2], '[engStationDone] 其他站不加順序限制：第 3 站先標完成可以');
  ok(done(7, '').ok && done(3, '').ok, '[engStationDone] （前置）把第 7、3 站取消完成');
  for (const i of [1, 2, 3, 4]) ok(done(i).ok, '[engStationDone] （前置）第 ' + i + ' 站完成');
  const s1 = snap();
  const e2 = done(8);
  ok(e2.error === 'earlier_open' && /點交、教育訓練、試營運/.test(e2.message) && snap() === s1, '[engStationDone] 前 4 站完成、還缺 5～7 → 擋下並列出站名，全表快照不變', e2);
  // 第 5 站要先把點交做完（原本的擋點照舊）
  ok(done(5).error === 'handover_open', '[engStationDone] 點交沒做完，第 5 站仍擋 handover_open（原本規則不變）');
  const hs = P('engHvStart', { project_id: oid, ver: get(oid).ver, items: [{ area: '吧台', name: '檯面' }], req_id: 'ob-hs' });
  ok(hs.ok, '[engHvStart] （前置）開始點交', hs);
  const it = hs.data.project.handover.items[0];
  ok(P('engHvItemCheck', { id: it.id, ver: it.ver, result: 'ok', photos: [w.upload('eng1')] }).ok, '[engHvItemCheck] （前置）點交唯一一項確認');
  ok(done(5).ok && done(6).ok, '[engStationDone] （前置）第 5、6 站完成');
  const s2 = snap();
  const e3 = done(8);
  ok(e3.error === 'earlier_open' && /（還沒完成：試營運）/.test(e3.message) && snap() === s2 && get(oid).opened === false, '[engStationDone] 只剩第 7 站沒完成 → 還是擋，message 只列試營運', e3);
  ok(done(7).ok, '[engStationDone] （前置）第 7 站完成');
  const ok8 = done(8);
  ok(ok8.ok && ok8.data.project.opened === true && ok8.data.project.stations[7].done === plans[7], '[engStationDone] 前 7 站都完成 → 第 8 站可以標完成、專案變已開幕', ok8);
  // 取消完成再完成：前面還是都完成 → 不受影響
  const c8 = done(8, '');
  ok(c8.ok && c8.data.project.opened === false && c8.data.project.stations[7].done === '', '[engStationDone] 取消第 8 站完成：不受限制');
  const again = done(8);
  ok(again.ok && again.data.project.opened === true, '[engStationDone] 取消後再標第 8 站完成：前面都完成 → 照樣可以（不受影響）', again);
  // 同一天重送＝什麼都不做（照舊 noop，不被新規則擋）
  const s3 = snap();
  ok(done(8).ok && snap() === s3, '[engStationDone] 第 8 站已完成、同一天重送 → 照舊成功且什麼都沒改');
  // 第四輪：開幕已完成後，取消第 1～7 站要擋 opened_locked（先取消開幕）；取消第 8 站本身可以；取消開幕後前面的站又可以取消
  const LOCK = /已經標開幕了，要先取消開幕才能改前面的站/;
  for (const i of [1, 4, 5, 7]) {
    const sl = snap();
    const el = done(i, '');
    ok(el.ok === false && el.error === 'opened_locked' && LOCK.test(el.message) && snap() === sl && get(oid).opened === true && get(oid).stations[i - 1].done === plans[i - 1], '[engStationDone] 開幕已完成：取消第 ' + i + ' 站 → opened_locked＋白話 message，全表快照不變、專案仍已開幕、該站仍完成', el);
  }
  ok(done(8, '').ok && get(oid).opened === false, '[engStationDone] （前置）取消第 8 站（開幕）本身可以');
  ok(done(4, '').ok && get(oid).stations[3].done === '', '[engStationDone] 取消開幕之後，前面的站又可以取消（第 4 站）');
  const s4 = snap();
  ok(done(8).error === 'earlier_open' && /設備進場/.test(done(8).message) && snap() === s4, '[engStationDone] 第 4 站被取消後再標開幕 → 擋下，指出設備進場');
  ok(done(4).ok && done(8).ok, '[engStationDone] 補回第 4 站完成後，開幕又可以標');
}

// ════════════════════════════════════════════════════════════════════
// 5. 待辦與檢核表範本
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const id = mkProj();
  let g = get(id);
  const tid = nid('ET');
  const t1 = P('engTodoSave', { id: tid, project_id: id, text: '申請招牌許可', dept: 'eng', due: '2026-12-31' });
  ok(t1.ok && t1.data.ver === 1, '[engTodoSave] 新增待辦', t1);
  let t = t1.data.project.todos.find((x) => x.id === tid);
  ok(t.anchor.idx === 1, '[engTodoSave] 錨站＝第一個還沒完成的站（簽約）', t.anchor);
  const dupT = P('engTodoSave', { id: tid, project_id: id, text: '申請招牌許可', dept: 'eng', due: '2026-12-31' });
  ok(dupT.ok && dupT.data.dup === true && dupT.data.ver === 1 && rowsOf('eng_todos').filter((r) => r[0] === JSON.stringify(tid)).length === 1, '[engTodoSave] 新增重送（同人、同編號、沒帶 ver）→ 回原列＋dup:true，不重複寫（修正單 3 之後）', dupT);
  const altT = P('engTodoSave', { id: tid, project_id: id, text: '別人想改', dept: 'eng', due: '2026-12-31' }, 'eng2');
  ok(altT.error === 'conflict' && get(id).todos.find((x) => x.id === tid).text === '申請招牌許可', '[engTodoSave] 不同人、同編號、沒帶 ver → conflict，原列不變');
  const chgd = P('engTodoSave', { id: tid, project_id: id, text: '帶錯 ver 的改法', dept: 'eng', due: '2026-12-31', ver: 7 });
  ok(chgd.error === 'conflict' && chgd.current, '[engTodoSave] 改既有待辦帶錯 ver → conflict＋current');
  const t2 = P('engTodoSave', { id: tid, project_id: id, text: '申請招牌許可（改）', dept: 'purchase', due: '2027-01-10', ver: 1, req_id: 'tq1' });
  t = t2.data.project.todos.find((x) => x.id === tid);
  ok(t2.ok && t.text === '申請招牌許可（改）' && t.deptCode === 'purchase' && t.due === '2027-01-10' && t.ver === 2 && t.anchor.idx === 1 && t.anchor.offset === 68, '[engTodoSave] 改名稱、部門、期限：錨站不變、offset 依新期限重算（11/03 → 1/10＝68 天；修正單 16）', t);
  ok(P('engTodoSave', { id: tid, project_id: id, text: 'x', dept: 'zzz', due: '2027-01-10', ver: 2 }).error === 'bad_dept', '[engTodoSave] 部門不在代號清單 → bad_dept（修正單 17）');
  ok(P('engTodoSave', { id: tid, project_id: id, text: 'x', dept: 'eng', due: '2027-13-10', ver: 2 }).error === 'bad_date', '[engTodoSave] 期限日期壞 → bad_date');
  ok(P('engTodoSave', { id: tid, project_id: id, text: '', dept: 'eng', due: '2027-01-10', ver: 2 }).error === 'bad_request', '[engTodoSave] 名稱空 → bad_request');
  ok(P('engTodoSave', { id: nid('ET'), project_id: id, text: '追加預算 38,000 元', dept: 'eng', due: '2027-01-10' }).error === 'ops_text_leak', '[engTodoSave] 名稱含金額 → ops_text_leak');
  ok(P('engTodoSave', { id: nid('ET'), project_id: id, text: '打給示範加盟主甲', dept: 'eng', due: '2027-01-10' }).error === 'ops_text_leak', '[engTodoSave] 名稱含本專案加盟主姓名 → ops_text_leak');
  ok(P('engChangeCreate', { id: nid('EC'), project_id: id, title: '加裝', amount: 1000, vendor: '示範水電行' }).ok && P('engTodoSave', { id: nid('ET'), project_id: id, text: '催示範水電行進場', dept: 'eng', due: '2027-01-10' }).error === 'ops_text_leak', '[engTodoSave] 名稱含本專案變更單的廠商名 → ops_text_leak');
  const fixedId = nid('ET');
  const fx = P('engTodoSave', { id: fixedId, project_id: id, text: '固定日期的事', dept: 'eng', due: '2027-02-01', anchor_idx: null });
  ok(fx.ok && !fx.data.project.todos.find((x) => x.id === fixedId).anchor, '[engTodoSave] anchor_idx 設空＝固定日期（延後時不跟著動）', fx.data.project.todos.find((x) => x.id === fixedId));
  ok(P('engTodoSave', { id: nid('ET'), project_id: id, text: 'x', dept: 'eng', due: '2027-01-10' }, 'ops').error === 'forbidden', '[engTodoSave] 營運部不能寫 → forbidden');

  // 打勾：設成指定值
  g = get(id);
  let cur = g.todos.find((x) => x.id === tid);
  const c1 = P('engTodoCheck', { id: tid, done: true, ver: cur.ver, req_id: 'ck1' });
  ok(c1.ok && c1.data.project.todos.find((x) => x.id === tid).done === '2026-12-24' && c1.data.project.todos.find((x) => x.id === tid).doneBy === '示範工程師甲', '[engTodoCheck] 打勾：記完成日與誰勾的', c1);
  const v1 = c1.data.ver;
  const c1b = P('engTodoCheck', { id: tid, done: true, ver: v1 });
  ok(c1b.ok && c1b.data.ver === v1, '[engTodoCheck] 再送一次 done:true（設成指定值，不是切換）：不變、ver 不加', c1b);
  const c2 = P('engTodoCheck', { id: tid, done: false, ver: v1 });
  ok(c2.ok && c2.data.project.todos.find((x) => x.id === tid).done === '' && c2.data.ver === v1 + 1, '[engTodoCheck] done:false 取消打勾', c2);
  ok(P('engTodoCheck', { id: tid, done: true, ver: 1 }).error === 'conflict' && P('engTodoCheck', { id: tid, done: 'yes', ver: 1 }).error === 'bad_request', '[engTodoCheck] ver 不符 → conflict；done 不是布林 → bad_request');
  ok(P('engTodoCheck', { id: tid, done: true, ver: c2.data.ver }, 'ops').error === 'forbidden', '[engTodoCheck] 營運部不能勾（第一批只有工程部勾）→ forbidden');
  // checker 不是 eng 的待辦，工也不能勾（先留欄位、之後才開放）
  const tdata = w.app.sheets.eng_todos._data;
  const colChecker = w.sb.ENG_H.eng_todos.indexOf('checker');
  const rowIdx = tdata.findIndex((r) => r[0] === JSON.stringify(tid));
  tdata[rowIdx][colChecker] = '"dept"';
  ok(P('engTodoCheck', { id: tid, done: true, ver: c2.data.ver + 0 }).error === 'forbidden', '[engTodoCheck] checker 是 dept 的待辦：工程部不能代勾 → forbidden');
  tdata[rowIdx][colChecker] = '"eng"';

  const vv = P('engTodoVoid', { id: tid, ver: 99 });
  ok(vv.error === 'conflict', '[engTodoVoid] ver 不符 → conflict');
  const vok = P('engTodoVoid', { id: tid, ver: c2.data.ver });
  ok(vok.ok && !vok.data.project.todos.some((x) => x.id === tid) && rowsOf('eng_todos').some((r) => r[0] === JSON.stringify(tid)), '[engTodoVoid] 作廢：畫面看不到、列還在（不刪列）', vok);
  ok(P('engTodoCheck', { id: tid, done: true, ver: 9 }).error === 'not_found', '[engTodoVoid] 作廢後打勾 → not_found');

  // engTodoList
  const tl = P('engTodoList', { dept: 'ops' });
  ok(tl.ok && tl.data.items.length === 4 && tl.data.items.every((x) => x.deptCode === 'ops' && x.projectId === id), '[engTodoList] 工：依部門篩選（營運部 4 項）', tl.data && tl.data.items.length);
  ok(P('engTodoList', { dept: 'nope' }).error === 'bad_dept', '[engTodoList] 部門代號不對 → bad_dept');
  ok(P('engTodoList', { include_done: true }).data.items.length >= P('engTodoList', {}).data.items.length, '[engTodoList] include_done 帶出已完成的');
  ok(P('engTodoList', {}, 'fin').error === 'forbidden', '[engTodoList] 財務部 → forbidden');

  // 檢核表範本
  const tg = P('engTplGet', {});
  ok(tg.ok && tg.data.ver === 'tpl-v1' && tg.data.items.length === 14 && tg.data.items[2].rule === '點交 前 20 天' && tg.data.items[2].text === '消防安檢申請', '[engTplGet] 版本與 14 項，規則文字「點交 前 20 天」', tg.data && tg.data.items[2]);
  const items = tg.data.items.map((x) => ({ text: x.text, dept: x.deptCode, anchorIdx: x.anchorIdx, offset: x.offset }));
  items.push({ text: '申請外送平台帳號', dept: 'ops', anchorIdx: 6, offset: -10 });
  ok(P('engTplSave', { items, expected_ver: 'tpl-v0' }).error === 'conflict', '[engTplSave] expected_ver 不符 → conflict＋current');
  ok(P('engTplSave', { items: [], expected_ver: 'tpl-v1' }).error === 'bad_request' && P('engTplSave', { items: [{ text: 'x', dept: 'zzz', anchorIdx: 1, offset: 0 }], expected_ver: 'tpl-v1' }).error === 'bad_dept', '[engTplSave] 空範本、部門壞 → 擋');
  ok(P('engTplSave', { items: [{ text: '付 50,000 元訂金', dept: 'fin', anchorIdx: 1, offset: 0 }], expected_ver: 'tpl-v1' }).error === 'ops_text_leak', '[engTplSave] 範本名稱含金額樣式 → ops_text_leak');
  const ts = P('engTplSave', { items, expected_ver: 'tpl-v1' });
  ok(ts.ok && ts.data.ver === 'tpl-v2' && P('engTplGet', {}).data.items.length === 15, '[engTplSave] 整份取代：15 項、版號 tpl-v2', ts);
  ok(get(id).todos.length >= 14, '[engTplSave] 只影響之後新建的專案（舊專案待辦不變）');
  const id2 = mkProj({ id: nid('EP'), store_name: '示範中壢店' });
  ok(get(id2).todos.length === 15, '[engTplSave] 新專案依新範本帶入 15 項');
  const csv = '項目,負責部門,哪一站,前或後,天數\n消防安檢申請,工程部,點交,前,20\n人員招募,營運部,教育訓練,前,24\n壞列,不存在部門,點交,前,5\n發票機,財務部,試營運,前,abc\n';
  const pv = P('engTplImport', { mode: 'preview', text: csv, expected_ver: 'tpl-v2' });
  ok(pv.ok && pv.data.items.length === 2 && pv.data.errors.length === 2 && pv.data.errors[0].row === 4 && pv.data.errors[1].row === 5, '[engTplImport] preview：認得 2 列、錯 2 列（列號 4、5）', pv.data);
  ok(P('engTplGet', {}).data.ver === 'tpl-v2', '[engTplImport] preview 不寫');
  ok(P('engTplImport', { mode: 'commit', text: csv, expected_ver: 'tpl-v2' }).error === 'bad_request', '[engTplImport] 有錯誤時 commit → bad_request（不寫）');
  ok(P('engTplImport', { mode: 'preview', text: '項目,x\n', expected_ver: 'tpl-v2' }).data.errors[0].row === 1, '[engTplImport] 表頭不對 → 第 1 列錯');
  const good = '﻿項目\t負責部門\t哪一站\t前或後\t天數\n消防安檢申請\t工程部\t點交\t前\t20\n發票機申請\t財務部\t試營運\t前\t30\n';
  ok(P('engTplImport', { mode: 'commit', text: good, expected_ver: 'tpl-v1' }).error === 'conflict', '[engTplImport] expected_ver 舊 → conflict');
  const cm = P('engTplImport', { mode: 'commit', text: good, expected_ver: 'tpl-v2' });
  ok(cm.ok && cm.data.ver === 'tpl-v3' && P('engTplGet', {}).data.items.length === 2, '[engTplImport] 含 BOM 的 Tab 分隔檔：commit 整份取代', cm);
  ok(P('engTplImport', { mode: 'oops', text: good, expected_ver: 'tpl-v3' }).error === 'bad_request' && P('engTplImport', { mode: 'preview', text: 'x'.repeat(200000), expected_ver: 'tpl-v3' }).error === 'bad_request', '[engTplImport] mode 壞或超過 180KB → bad_request');
  ok(P('engTplGet', {}, 'ops').error === 'forbidden' && P('engTplSave', { items, expected_ver: 'tpl-v3' }, 'fin').error === 'forbidden', '[engTplGet] 營、財 → forbidden');
}

// ════════════════════════════════════════════════════════════════════
// 6. 變更單、已請款、金額（D1～D10）
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const E1 = 'eng1';
  // 流程：開單 → 簽回 → 通知 → 完工
  const pid = mkProj({ store_name: '示範竹北店', use_tpl: false });
  const cid = nid('EC');
  const c0 = P('engChangeCreate', { id: cid, project_id: pid, title: '加裝冷藏櫃電源', amount: 38000, days: 2, vendor: '示範水電行' });
  ok(c0.ok && c0.data.project.changes[0].no === '01' && c0.data.project.changes[0].state === 'wait', '[engChangeCreate] 開變更單：編號 01、等簽回', c0);
  const dupC = P('engChangeCreate', { id: cid, project_id: pid, title: '加裝冷藏櫃電源', amount: 38000, days: 2, vendor: '示範水電行' });
  ok(dupC.ok && dupC.data.dup === true && rowsOf('eng_changes').length === 1, '[engChangeCreate] 同編號同人重送＝回原本那筆', dupC);
  ok(P('engChangeCreate', { id: cid, project_id: pid, title: 'x', amount: 1 }, 'eng2').error === 'conflict', '[engChangeCreate] 同編號不同人 → conflict');
  ok(['38,000', 1.5, 0, null, 1e9].every((a) => P('engChangeCreate', { id: nid('EC'), project_id: pid, title: 'x', amount: a }).error === 'amount_invalid'), '[engChangeCreate] 金額字串、小數、0、null、過大 → amount_invalid（D9）');
  ok(P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '', amount: 10 }).error === 'bad_request' && P('engChangeCreate', { id: nid('EC'), project_id: pid, title: 'x', amount: 10, days: -1 }).error === 'bad_request', '[engChangeCreate] 標題空、工期負 → bad_request');
  ok(P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '示範加盟主甲指定', amount: 10 }).error === 'fin_text_leak' && P('engChangeCreate', { id: nid('EC'), project_id: pid, title: 'x', amount: 10, vendor: '0900-000-001' }).error === 'fin_text_leak', '[engChangeCreate] 標題或廠商含加盟主姓名、電話 → fin_text_leak（修正單 2）');
  ok(P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '價格 38,000 元', amount: 10 }).ok, '[engChangeCreate] 財務部看得到的變更單標題，金額字樣不擋');
  // 反向掃：新廠商名不能已出現在營運部看得到的文字
  P('engTodoSave', { id: nid('ET'), project_id: pid, text: '聯絡永盛電機報價', dept: 'eng', due: '2027-01-05' });
  const rv = P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '改電', amount: 5000, vendor: '永盛電機' });
  ok(rv.error === 'ops_text_leak', '[engChangeCreate] 新廠商名已出現在營運部看得到的待辦文字 → ops_text_leak（反向掃，修正單 1b）', rv);
  // Save（只限 wait）
  let ver = 1;
  ok(P('engChangeSave', { id: cid, title: '改', amount: 39000 }).error === 'conflict', '[engChangeSave] 沒帶 ver → conflict');
  const sv = P('engChangeSave', { id: cid, ver, title: '加裝冷藏櫃電源（改）', amount: 39000, days: 3 });
  const chOf = (r, id) => r.data.project.changes.find((x) => x.id === id);
  ok(sv.ok && sv.data.ver === 2 && chOf(sv, cid).amt === 39000 && chOf(sv, cid).days === 3, '[engChangeSave] wait 時可改標題、金額、工期', sv);
  ver = 2;
  ok(P('engChangeSave', { id: cid, ver, amount: '39,000' }).error === 'amount_invalid' && P('engChangeSave', { id: cid, ver, vendor: '示範加盟主甲' }).error === 'fin_text_leak', '[engChangeSave] 金額不合、廠商含加盟主姓名 → 擋');
  // 通知廠商：沒簽回檔就擋（交辦 7-2）
  const s0 = snap();
  const n0 = P('engChangeNotify', { id: cid, ver });
  ok(n0.error === 'not_signed' && snap() === s0, '[engChangeNotify] 沒簽回就直接打通知廠商 → not_signed（後端擋，沒寫任何東西）', n0);
  ok(P('engChangeDone', { id: cid, ver, finished_on: '2026-12-24' }).error === 'bad_state', '[engChangeDone] wait 就直接完工 → bad_state');
  // 簽回
  ok(P('engChangeSign', { id: cid, ver, signed_on: '2026-12-24', files: [] }).error === 'need_signed_file', '[engChangeSign] 沒附簽回檔 → need_signed_file');
  const alienDoc = w.upload('eng2', 'doc');
  ok(P('engChangeSign', { id: cid, ver, signed_on: '2026-12-24', files: [alienDoc] }).error === 'file_invalid', '[engChangeSign] 檔案是別人上傳的 → file_invalid（修正單 7：只有本人）');
  ok(P('engChangeSign', { id: cid, ver, signed_on: '2026-12-24', files: ['E000000000000'] }).error === 'file_invalid', '[engChangeSign] 檔號不存在 → file_invalid');
  const doc = w.upload('eng1', 'doc');
  ok(P('engChangeSign', { id: cid, ver, signed_on: '2026-12-25', files: [doc] }).error === 'bad_date' && P('engChangeSign', { id: cid, ver, signed_on: '2026-12-01', files: [doc] }).error === 'bad_date', '[engChangeSign] 簽回日晚於今天、早於開單日 → bad_date（修正單 13）');
  ok(w.fileRow(doc).state === 'uploaded', '[engChangeSign] 被擋的簽回沒有把檔案綁走');
  const sg = P('engChangeSign', { id: cid, ver, signed_on: '2026-12-24', files: [doc], req_id: 'sg1' });
  ok(sg.ok && chOf(sg, cid).state === 'signed' && chOf(sg, cid).signedFiles[0].id === doc, '[engChangeSign] 簽回：state signed、簽回檔記下', sg);
  ok(w.fileRow(doc).state === 'bound' && w.fileRow(doc).bound_type === 'change_signed' && w.fileRow(doc).bound_id === cid, '[engChangeSign] 檔案在鎖內綁成 change_signed');
  const sgDup = P('engChangeSign', { id: cid, ver, signed_on: '2026-12-24', files: [doc], req_id: 'sg1' });
  ok(sgDup.ok && sgDup.data.dup === true && sgDup.data.ver === sg.data.ver, '[engChangeSign] 斷線重按（同 req_id）＝視為已成功');
  ok(P('engChangeSign', { id: cid, ver: sg.data.ver, signed_on: '2026-12-24', files: [w.upload('eng1', 'doc')] }).error === 'bad_state', '[engChangeSign] 已簽回再簽 → bad_state');
  ok(P('engChangeSave', { id: cid, ver: sg.data.ver, amount: 1 }).error === 'bad_state' && P('engChangeVoid', { id: cid, ver: sg.data.ver, reason: '改' }).error === 'bad_state', '[engChangeSave] 簽回後不能改金額、不能作廢 → bad_state（要取消就開負數變更單）');
  // 簽回檔不見了 → 通知被擋
  w.setFileState(doc, 'purged');
  ok(P('engChangeNotify', { id: cid, ver: sg.data.ver }).error === 'need_signed_file', '[engChangeNotify] 簽回檔已失效（不是 bound）→ need_signed_file');
  w.setFileState(doc, 'bound');
  ok(P('engChangeNotify', { id: cid, ver: sg.data.ver, notified_on: '2026-12-20' }).error === 'bad_date', '[engChangeNotify] 通知日早於簽回日 → bad_date');
  const nt = P('engChangeNotify', { id: cid, ver: sg.data.ver, req_id: 'nt1' });
  ok(nt.ok && chOf(nt, cid).state === 'work' && chOf(nt, cid).notified === '2026-12-24', '[engChangeNotify] 簽回後通知廠商：state work、日期今天', nt);
  ok(P('engChangeNotify', { id: cid, ver: nt.data.ver }).error === 'bad_state', '[engChangeNotify] 已通知再通知 → bad_state');
  ok(P('engChangeDone', { id: cid, ver: nt.data.ver, finished_on: '2026-12-20' }).error === 'bad_date' && P('engChangeDone', { id: cid, ver: nt.data.ver, finished_on: '2027-01-01' }).error === 'bad_date', '[engChangeDone] 完工日早於通知日、晚於今天 → bad_date');
  const dn = P('engChangeDone', { id: cid, ver: nt.data.ver, finished_on: '2026-12-24' });
  ok(dn.ok && chOf(dn, cid).state === 'done' && chOf(dn, cid).finished === '2026-12-24', '[engChangeDone] 完工', dn);
  // 作廢：只限 wait，作廢也佔號
  const vc = nid('EC');
  const c2 = P('engChangeCreate', { id: vc, project_id: pid, title: '多餘的單', amount: 777 });
  const vcNo = c2.data.project.changes.find((x) => x.id === vc).no;
  ok(Number(vcNo) === c0.data.project.changes.length + 1 || /^\d\d$/.test(vcNo), '[engChangeCreate] 後開的單編號往上加', vcNo);
  ok(P('engChangeVoid', { id: vc, ver: 1, reason: '' }).error === 'reason_required', '[engChangeVoid] 沒寫原因 → reason_required');
  const cv = P('engChangeVoid', { id: vc, ver: 1, reason: '開錯了' });
  ok(cv.ok && !cv.data.project.changes.some((x) => x.id === vc) && rowsOf('eng_changes').length >= 3, '[engChangeVoid] 作廢：畫面不顯示、列還在', cv);
  const c3 = P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '第三張', amount: 500 });
  ok(c3.data.project.changes.some((x) => Number(x.no) === Number(vcNo) + 1) && !c3.data.project.changes.some((x) => x.no === vcNo), '[engChangeCreate] 作廢的編號不重用，下一張接在它後面');

}
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  // ── 金額算例 D1～D8：每個身分看到一樣的數字 ──
  const mkChange = (p, amount, finalState) => {
    const id = nid('EC');
    P('engChangeCreate', { id, project_id: p, title: '示範變更 ' + amount, amount, vendor: '' });
    if (finalState === 'wait') return id;
    const f = w.upload('eng1', 'doc');
    P('engChangeSign', { id, ver: 1, signed_on: '2026-12-24', files: [f] });
    if (finalState === 'signed') return id;
    P('engChangeNotify', { id, ver: 2 });
    if (finalState === 'work') return id;
    P('engChangeDone', { id, ver: 3, finished_on: '2026-12-24' });
    return id;
  };
  const bill = (p, amt, on) => { const r = P('engBillAdd', { id: nid('EB'), project_id: p, billed_on: on || '2026-12-10', amount: amt, note: '第一期' }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.id; };
  const d1 = mkProj({ store_name: '示範竹北店', use_tpl: false, budget: 2800000 });
  mkChange(d1, 48000, 'done'); mkChange(d1, -14000, 'done'); mkChange(d1, 52000, 'work'); const c04 = mkChange(d1, 38000, 'wait');
  bill(d1, 1120000);
  const gd1 = get(d1);
  ok(gd1.sum.delta === 86000 && gd1.sum.countedN === 3 && gd1.sum.est === 2886000 && gd1.sum.over === 86000 && gd1.sum.line.text === '超出原預算 86,000' && gd1.sum.waitN === 1 && gd1.sum.waitAmt === 38000 && gd1.sum.billedPct === 39 && gd1.billed === 1120000, '[engProjectGet] D1：竹北店 delta +86,000（3 張）、est 2,886,000、超出 86,000、等簽回 1 張 38,000、已請款 39%', gd1.sum);
  ok(get(d1, 'fin').sum.est === 2886000 && get(d1, 'fin').sum.billedPct === 39, '[engProjectGet] D1：財看到同一組數字');
  const d2 = mkProj({ store_name: '示範中壢店', use_tpl: false, budget: 2600000 });
  mkChange(d2, 66000, 'done'); mkChange(d2, 58000, 'done'); bill(d2, 2180000);
  const g2 = get(d2);
  ok(g2.sum.est === 2724000 && g2.sum.line.text === '超出原預算 124,000' && g2.sum.billedPct === 80, '[engProjectGet] D2：中壢店 est 2,724,000、超出 124,000、80%', g2.sum);
  const d3 = mkProj({ store_name: '示範南屯店', use_tpl: false, budget: 3200000 });
  bill(d3, 320000);
  const g3 = get(d3);
  ok(g3.sum.delta === 0 && g3.sum.countedN === 0 && g3.sum.est === 3200000 && g3.sum.line.text === '在原預算內' && g3.sum.billedPct === 10, '[engProjectGet] D3：南屯店在原預算內、10%', g3.sum);
  const d4 = mkProj({ store_name: '示範永康店', use_tpl: false, budget: 2400000, plans: ['2026-10-01', '2026-10-10', '2026-10-20', '2026-11-01', '2026-11-15', '2026-11-25', '2026-12-05', '2026-12-15'] });
  mkChange(d4, -30000, 'done'); bill(d4, 2370000);
  const g4 = get(d4);
  ok(g4.sum.est === 2370000 && g4.sum.line.text === '比原預算少 30,000' && g4.sum.unbilled === 0 && g4.sum.billedPct === 100, '[engProjectGet] D4：永康店比原預算少 30,000、已請款 100%', g4.sum);
  // 永康開幕：做完點交、八站全完成
  let hv = P('engHvStart', { project_id: d4, ver: g4.ver, items: [{ area: '吧台', name: '檯面' }] });
  const it = hv.data.project.handover.items[0];
  const ck = P('engHvItemCheck', { id: it.id, ver: it.ver, result: 'ok', photos: [w.upload('eng1')] });
  let cur = ck.data.project;
  for (let i = 1; i <= 8; i++) { const r = P('engStationDone', { project_id: d4, idx: i, done: cur.stations[i - 1].plan, ver: cur.ver }); if (!r.ok) throw new Error(JSON.stringify(r)); cur = r.data.project; }
  ok(cur.opened === true && P('engProjectList', { filter: 'done' }).data.rows.some((x) => x.id === d4), '[engProjectList] 八站全完成＝已開幕，出現在 filter done');
  // D10：財看清單 KPI（只算進行中；永康已開幕不算）
  const kf = P('engProjectList', {}, 'fin').data.kpis;
  ok(kf.overBudgetN === 2 && kf.overBudgetSum === 210000 && kf.waitN === 1 && kf.waitAmt === 38000 && kf.billedTotal === 3620000, '[engProjectList] D10：財的 KPI：超出原預算 2 家合計 210,000、等簽回 1 張 38,000、已請款 3,620,000（永康已開幕不算）', kf);
  ok(kf.live === undefined && kf.firstOpen === undefined, '[engProjectList] 財的 kpis 沒有 live、firstOpen（修正單 9）');
  const f04 = w.upload('eng1', 'doc');
  const c04row = gd1.changes.find((x) => x.id === c04);
  const sg4 = P('engChangeSign', { id: c04, ver: c04row.ver, signed_on: '2026-12-24', files: [f04] });
  ok(sg4.ok && sg4.data.project.sum.delta === 124000 && sg4.data.project.sum.est === 2924000 && sg4.data.project.sum.waitN === 0, '[engChangeSign] D5：04 簽回後 delta +124,000（4 張）、est 2,924,000、等簽回 0', sg4.data && sg4.data.project.sum);
  // D6、D7、D8
  const d6 = mkProj({ store_name: '示範竹北店', use_tpl: false, budget: 1000000 });
  mkChange(d6, 20000, 'signed'); mkChange(d6, -20000, 'work'); const v6 = mkChange(d6, 5000, 'wait'); P('engChangeVoid', { id: v6, ver: 1, reason: '不做了' });
  const g6 = get(d6);
  ok(g6.sum.delta === 0 && g6.sum.countedN === 2 && g6.sum.line.text === '在原預算內', '[engChangeVoid] D6：+20,000 signed、−20,000 work、+5,000 作廢 → delta 0、2 張、在原預算內', g6.sum);
  const d7 = mkProj({ store_name: '示範竹北店', use_tpl: false, budget: 1000000 });
  const b1 = bill(d7, 300000), b2 = bill(d7, 200000);
  ok(get(d7).billed === 500000, '[engBillAdd] D7：請款 +300,000、+200,000 → 500,000');
  const bv0 = P('engBillVoid', { id: b1, ver: 1, reason: '' });
  ok(bv0.error === 'reason_required', '[engBillVoid] 沒寫原因 → reason_required');
  const bv = P('engBillVoid', { id: b1, ver: 1, reason: '登錄錯誤' });
  ok(bv.ok && bv.data.project.billed === 200000 && bv.data.project.bills.length === 1, '[engBillVoid] D7：作廢第一筆後 billed 200,000', bv);
  ok(P('engBillVoid', { id: b1, ver: 2, reason: '再作廢' }).error === 'not_found', '[engBillVoid] 作廢的再作廢 → not_found');
  const d8 = mkProj({ store_name: '示範竹北店', use_tpl: false, budget: 0 });
  const g8 = get(d8);
  ok(g8.sum.est === 0 && g8.sum.billedPct === null, '[engProjectGet] D8：預算 0、沒有變更 → est 0、billedPct null', g8.sum);
  // 修正單 14：簽回後預估總額會是負的 → bad_amount；已請款可大於預估總額
  const d9 = mkProj({ store_name: '示範竹北店', use_tpl: false, budget: 10000 });
  const neg = nid('EC');
  P('engChangeCreate', { id: neg, project_id: d9, title: '大幅追減', amount: -30000 });
  const negSign = P('engChangeSign', { id: neg, ver: 1, signed_on: '2026-12-24', files: [w.upload('eng1', 'doc')] });
  ok(negSign.error === 'bad_amount', '[engChangeSign] 簽回後預估總額會是負的 → bad_amount（修正單 14）', negSign);
  bill(d9, 50000);
  const g9 = get(d9);
  ok(g9.sum.unbilled === -40000 && g9.sum.line.text === '已請款超過預估總額 40,000' && g9.sum.billedPct === 500, '[engBillAdd] 已請款可大於預估總額：unbilled 為負、line 提示、billedPct 照實（修正單 14）', g9.sum);
  ok(P('engProjectSave', { id: d9, ver: g9.ver, budget: 0, reason: '先歸零' }).ok, '[engProjectSave] （前置）預算改 0');
  const d10 = mkProj({ store_name: '示範竹北店', use_tpl: false, budget: 20000 });
  const ncid = nid('EC');
  P('engChangeCreate', { id: ncid, project_id: d10, title: '追減', amount: -15000 });
  P('engChangeSign', { id: ncid, ver: 1, signed_on: '2026-12-24', files: [w.upload('eng1', 'doc')] });
  ok(P('engProjectSave', { id: d10, ver: get(d10).ver, budget: 10000, reason: '縮小' }).error === 'bad_amount', '[engProjectSave] 改小預算讓預估總額變負 → bad_amount');
  // 請款
  ok(['38,000', 1.5, 0, -5, null].every((a) => P('engBillAdd', { id: nid('EB'), project_id: d7, billed_on: '2026-12-10', amount: a }).error === 'amount_invalid'), '[engBillAdd] 金額字串、小數、0、負數、null → amount_invalid');
  ok(P('engBillAdd', { id: nid('EB'), project_id: d7, billed_on: '2026-12-25', amount: 100 }).error === 'bad_date' && P('engBillAdd', { id: nid('EB'), project_id: d7, billed_on: 'x', amount: 100 }).error === 'bad_date', '[engBillAdd] 請款日晚於今天或壞 → bad_date');
  ok(P('engBillAdd', { id: nid('EB'), project_id: d7, billed_on: '2026-12-10', amount: 100, note: '示範加盟主甲代付' }).error === 'fin_text_leak', '[engBillAdd] 備註含加盟主姓名 → fin_text_leak');
  const bid = nid('EB');
  const ba = P('engBillAdd', { id: bid, project_id: d7, billed_on: '2026-12-10', amount: 100, note: '第二期' });
  const baDup = P('engBillAdd', { id: bid, project_id: d7, billed_on: '2026-12-10', amount: 100, note: '第二期' });
  ok(ba.ok && baDup.ok && baDup.data.dup === true && get(d7).bills.length === 2, '[engBillAdd] 同編號重送＝原本那筆，不重複登錄', baDup);
  ok(P('engBillAdd', { id: nid('EB'), project_id: d7, billed_on: '2026-12-10', amount: 100 }, 'fin').error === 'forbidden' && P('engChangeCreate', { id: nid('EC'), project_id: d7, title: 'x', amount: 5 }, 'ops').error === 'forbidden', '[engBillAdd] 財、營不能寫 → forbidden');
}

// ════════════════════════════════════════════════════════════════════
// 7. 施工日誌、點交項目、文件圖面、操作紀錄、首頁提醒
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const pid = mkProj({ use_tpl: false });
  const did = nid('ED');
  const ph1 = w.upload('eng1');
  const ds = P('engDiarySave', { id: did, project_id: pid, date: '2026-12-23', trades: ['空調', '木作', '空調'], note: '天花板骨架完成約七成', issue: '', photos: [ph1] });
  ok(ds.ok && ds.data.project.diary.length === 1 && eq(ds.data.project.diary[0].trades, ['空調', '木作']) && ds.data.project.diary[0].photos[0] === ph1, '[engDiarySave] 寫日誌：工種去重、照片檔號記下', ds);
  ok(w.fileRow(ph1).state === 'bound' && w.fileRow(ph1).bound_type === 'diary', '[engDiarySave] 照片在鎖內綁成 diary');
  const dd = P('engDiarySave', { id: did, project_id: pid, date: '2026-12-23', trades: ['空調'], note: 'x', photos: [ph1] });
  ok(dd.ok && dd.data.dup === true && dd.data.ver === 1 && get(pid).diary[0].text === '天花板骨架完成約七成', '[engDiarySave] 新增重送（同人、同編號、沒帶 ver）→ 回原列＋dup:true，內容不被覆蓋');
  const ddOther = P('engDiarySave', { id: did, project_id: pid, date: '2026-12-23', trades: ['空調'], note: '別人要改', photos: [] }, 'eng2');
  ok(ddOther.error === 'conflict' && get(pid).diary[0].text === '天花板骨架完成約七成', '[engDiarySave] 不同人、同編號、沒帶 ver → conflict（改既有列 ver 必填，修正單 3）');
  ok(P('engDiarySave', { id: did, project_id: pid, date: '2026-12-23', trades: ['空調'], note: '帶錯 ver', photos: [], ver: 9 }).error === 'conflict', '[engDiarySave] 改既有列帶錯 ver → conflict');
  const another = P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-23', trades: ['水電'], note: '又寫一次', photos: [] });
  ok(another.error === 'conflict' && get(pid).diary.length === 1, '[engDiarySave] 同一天已有日誌，用新編號、沒帶 ver 再寫 → conflict，不會悄悄多一筆或覆蓋');
  const second = P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-23', trades: ['水電'], note: '補寫', photos: [ph1], ver: 1 });
  ok(second.ok && second.data.id === did && get(pid).diary.length === 1 && get(pid).diary[0].text === '補寫', '[engDiarySave] 同一天第二次（帶該筆 ver）＝改那一筆，回該筆編號', second);
  ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-25', trades: [], note: 'x' }).error === 'bad_date', '[engDiarySave] 日期晚於今天 → bad_date');
  ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-22', trades: ['不存在的工種'], note: 'x' }).error === 'bad_request', '[engDiarySave] 工種不在清單 → bad_request');
  const noTr = P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-22', trades: [], note: 'x' });
  ok(noTr.ok === false && noTr.error === 'bad_request' && noTr.field === 'trades' && /工種/.test(noTr.message), '[engDiarySave] 工種是空陣列 → bad_request＋field trades（規格 M 節：工種必填；補驗建議 3）', noTr);
  ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-22', note: 'x' }).field === 'trades' && P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-22', trades: ['', ' '], note: 'x' }).field === 'trades', '[engDiarySave] 沒給工種、或全是空白 → 一樣擋（field trades）');
  const many = Array.from({ length: 13 }, (_, i) => 'EMJ3K' + String(100 + i).padStart(8, '0'));
  ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-22', trades: ['空調'], note: 'x', photos: many }).error === 'bad_request', '[engDiarySave] 照片超過 12 張 → bad_request');
  ok(P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-22', trades: ['空調'], note: 'x', photos: [w.upload('eng2')] }).error === 'file_invalid', '[engDiarySave] 照片是別人上傳的 → file_invalid');
  const dv = P('engDiaryVoid', { id: did, ver: 99 });
  ok(dv.error === 'conflict', '[engDiaryVoid] ver 不符 → conflict');
  const dvok = P('engDiaryVoid', { id: did, ver: second.data.ver });
  ok(dvok.ok && dvok.data.project.diary.length === 0 && rowsOf('eng_diary').length === 1, '[engDiaryVoid] 作廢：畫面沒有、列還在', dvok);
  const again = P('engDiarySave', { id: nid('ED'), project_id: pid, date: '2026-12-23', trades: ['空調'], note: '作廢後重寫' });
  ok(again.ok && get(pid).diary.length === 1, '[engDiarySave] 作廢後同一天可以再寫新的');

  // 點交項目
  const hs = P('engHvStart', { project_id: pid, ver: get(pid).ver, req_id: 'hv-r1' });
  ok(hs.ok && hs.data.project.handover.items.length === 12 && hs.data.project.handover.state === 'doing', '[engHvStart] 沒給 items＝用預設清單 12 項', hs);
  const n1 = rowsOf('eng_hv_items').length;
  const hsDup = P('engHvStart', { project_id: pid, ver: 1, req_id: 'hv-r1' });
  ok(hsDup.ok && hsDup.data.dup === true && rowsOf('eng_hv_items').length === n1, '[engHvStart] 帶 req_id 重送：不重複建項目（修正單 17）', hsDup);
  ok(P('engHvStart', { project_id: pid, ver: get(pid).ver, req_id: 'hv-r2' }).error === 'bad_state', '[engHvStart] 已經開始再開始（不同 req_id）→ bad_state');
  ok(P('engHvStart', { project_id: mkProj({ use_tpl: false }), ver: 1, items: [{ area: '', name: 'x' }] }).error === 'bad_request', '[engHvStart] items 區域空 → bad_request');
  const items = hs.data.project.handover.items;
  const hid = nid('EH');
  const hi = P('engHvItemSave', { id: hid, project_id: pid, area: '倉庫', name: '冷凍庫門封條' });
  ok(hi.ok && hi.data.project.handover.items.length === 13, '[engHvItemSave] 加點交項目', hi);
  const hiDup = P('engHvItemSave', { id: hid, project_id: pid, area: '倉庫', name: '冷凍庫門封條' });
  ok(hiDup.ok && hiDup.data.dup === true && hiDup.data.project.handover.items.length === 13, '[engHvItemSave] 新增重送（同人、同編號、沒帶 ver）→ 回原列＋dup:true，不重複');
  ok(P('engHvItemSave', { id: hid, project_id: pid, area: '倉庫', name: '改名' }, 'eng2').error === 'conflict' && P('engHvItemSave', { id: hid, project_id: pid, area: '倉庫', name: '改名', ver: 9 }).error === 'conflict', '[engHvItemSave] 不同人沒帶 ver、或帶錯 ver → conflict（修正單 3）');
  const hi2 = P('engHvItemSave', { id: hid, project_id: pid, area: '倉庫', name: '冷凍庫門封條（改）', ver: 1 });
  ok(hi2.ok && hi2.data.project.handover.items.find((x) => x.id === hid).name === '冷凍庫門封條（改）', '[engHvItemSave] 改項目名稱（帶 ver）', hi2);
  ok(P('engHvItemSave', { id: nid('EH'), project_id: mkProj({ use_tpl: false }), area: 'a', name: 'b' }).error === 'bad_state', '[engHvItemSave] 還沒開始點交就加項目 → bad_state');
  // check 擋點
  const it0 = items[0];
  ok(P('engHvItemCheck', { id: it0.id, ver: it0.ver, result: 'ok', photos: [] }).error === 'bad_request', '[engHvItemCheck] 通過沒附照片 → bad_request');
  ok(P('engHvItemCheck', { id: it0.id, ver: it0.ver, result: 'bad', photos: [w.upload('eng1')] }).error === 'bad_request', '[engHvItemCheck] 不合格沒寫缺失說明 → bad_request');
  ok(P('engHvItemCheck', { id: it0.id, ver: it0.ver, result: 'maybe', photos: [w.upload('eng1')] }).error === 'bad_request', '[engHvItemCheck] result 不是 ok／bad → bad_request');
  const okc = P('engHvItemCheck', { id: it0.id, ver: it0.ver, result: 'ok', photos: [w.upload('eng1')] });
  ok(okc.ok && okc.data.project.handover.items.find((x) => x.id === it0.id).result === 'ok', '[engHvItemCheck] 通過＋照片：成功', okc);
  const it1 = items[1];
  const badc = P('engHvItemCheck', { id: it1.id, ver: it1.ver, result: 'bad', photos: [w.upload('eng1')], defect: { text: '玻璃有裂縫', vendor: '示範玻璃行', due: '2026-12-30' } });
  const defect = badc.data.project.handover.defects[0];
  ok(badc.ok && defect.state === 'open' && rowsOf('eng_defects').length === 1, '[engHvItemCheck] 不合格＋缺失：開一筆 open 缺失', badc);
  // 有未複查缺失的項目不能作廢（修正單 6）
  const vi = P('engHvItemVoid', { id: it1.id, ver: badc.data.project.handover.items.find((x) => x.id === it1.id).ver });
  ok(vi.error === 'has_open_defect', '[engHvItemVoid] 還有 open／fixed 缺失的項目不能作廢 → has_open_defect（修正單 6）', vi);
  const fxd = P('engDefectFix', { id: defect.id, ver: defect.ver, fixed_on: '2026-12-24' });
  const vi2 = P('engHvItemVoid', { id: it1.id, ver: fxd.data.project.handover.items.find((x) => x.id === it1.id).ver });
  ok(vi2.error === 'has_open_defect', '[engHvItemVoid] 缺失只是 fixed（等複查）也不能作廢（沒有靠「修好」繞過）');
  ok(P('engDefectFix', { id: defect.id, ver: fxd.data.project.handover.defects[0].ver, fixed_on: '2026-12-25' }).error === 'bad_state', '[engDefectFix] fixed 再修好 → bad_state');
  ok(P('engDefectFix', { id: nid('EX'), ver: 1, fixed_on: '2026-12-24' }).error === 'not_found', '[engDefectFix] 缺失不存在 → not_found');
  const vi3 = P('engHvItemVoid', { id: items[2].id, ver: items[2].ver });
  ok(vi3.ok && !vi3.data.project.handover.items.some((x) => x.id === items[2].id), '[engHvItemVoid] 沒有缺失的項目可以作廢', vi3);
  ok(P('engDefectFix', { id: defect.id, ver: 99, fixed_on: '2026-12-24' }).error === 'conflict', '[engDefectFix] ver 不符 → conflict');

  // 文件圖面
  const folder = 'P:' + pid;
  const dfs = P('engDocFolders', {});
  ok(dfs.ok && dfs.data.folders[0].folder === folder && dfs.data.folders.some((f) => /^U:/.test(f.folder) && f.note === '營業中') && dfs.data.folders[0].brand === '小辛辣', '[engDocFolders] 新店專案資料夾＋營業中門市資料夾', dfs.data.folders.slice(0, 2));
  const f1 = w.upload('eng1', 'doc');
  const docId = nid('EV');
  const da = P('engDocAdd', { id: docId, folder, cat: 'plan', title: '平面配置圖', file_id: f1, note: '第一版' });
  ok(da.ok && da.data.project && w.fileRow(f1).state === 'bound' && w.fileRow(f1).bound_type === 'doc', '[engDocAdd] 新增圖面：綁檔、回專案', da);
  const dl = P('engDocList', { folder });
  ok(dl.ok && dl.data.name === '示範竹北店' && dl.data.cats[0].cat === 'plan' && dl.data.cats[0].docs.length === 1 && dl.data.cats[0].docs[0].current.ver === 1 && dl.data.cats[0].docs[0].current.type === 'PDF', '[engDocList] 資料夾內依分類列出、current 版本號與檔案類型', dl.data && dl.data.cats[0]);
  const group = dl.data.cats[0].docs[0].group;
  const f2 = w.upload('eng1', 'doc');
  const dv2 = P('engDocAdd', { id: nid('EV'), folder, cat: 'plan', title: '平面配置圖', file_id: f2, note: '吧台改到入口右側', group_id: group });
  const dl2 = P('engDocList', { folder });
  ok(dv2.ok && dl2.data.cats[0].docs[0].current.ver === 2 && dl2.data.cats[0].docs[0].olds.length === 1 && dl2.data.cats[0].docs[0].olds[0].fileId === f1, '[engDocAdd] 傳新版（同 group）：版本 2、舊版保留在 olds、舊檔不動', dl2.data.cats[0].docs[0]);
  ok(P('engDocAdd', { id: nid('EV'), folder, cat: 'plan', title: 'x', file_id: w.upload('eng1', 'photo') }).error === 'file_invalid', '[engDocAdd] 檔案 kind 是 photo（圖面要 doc）→ file_invalid');
  ok(P('engDocAdd', { id: nid('EV'), folder, cat: 'plan', title: 'x', file_id: w.upload('eng2', 'doc') }).error === 'file_invalid', '[engDocAdd] 檔案是別人上傳的 → file_invalid');
  ok(P('engDocAdd', { id: nid('EV'), folder: 'P:EP-NOPE00-0000', cat: 'plan', title: 'x', file_id: w.upload('eng1', 'doc') }).error === 'not_found' && P('engDocAdd', { id: nid('EV'), folder: 'U:nope', cat: 'plan', title: 'x', file_id: 'E1' }).error === 'not_found', '[engDocAdd] 資料夾不存在 → not_found');
  ok(P('engDocAdd', { id: nid('EV'), folder, cat: 'zzz', title: 'x', file_id: 'E1' }).error === 'bad_request' && P('engDocAdd', { id: nid('EV'), folder, cat: 'plan', title: 'x', file_id: 'E1', group_id: 'EG-ZZZZZZ-0000' }).error === 'not_found', '[engDocAdd] 分類壞 → bad_request；group 不存在 → not_found');
  const uf = w.upload('eng1', 'doc');
  const ud = P('engDocAdd', { id: nid('EV'), folder: 'U:mala-gf', cat: 'fire', title: '消防安檢報告', file_id: uf });
  ok(ud.ok && ud.data.project === undefined && ud.data.id, '[engDocAdd] 加到營業中門市資料夾（U:）：回 {id, ver}，不帶 project（修正單 11）', ud);
  const dsave = P('engDocSave', { id: dv2.data.id, ver: dv2.data.ver, title: '平面配置圖（定稿）', cat: 'mep' });
  const dl3 = P('engDocList', { folder });
  ok(dsave.ok && dl3.data.cats.find((c) => c.cat === 'mep').docs[0].current.title === '平面配置圖（定稿）' && dl3.data.cats.find((c) => c.cat === 'mep').docs[0].olds.length === 1, '[engDocSave] 改名與分類：整個 group 一起換分類，舊版仍在', dl3.data.cats);
  ok(P('engDocSave', { id: dv2.data.id, ver: 1, title: 'x' }).error === 'conflict', '[engDocSave] ver 不符 → conflict');
  const dvoid = P('engDocVoid', { id: dv2.data.id, ver: dsave.data.ver, reason: '放錯資料夾' });
  const dl4 = P('engDocList', { folder });
  ok(dvoid.ok && dl4.data.cats.find((c) => c.cat === 'mep').docs[0].current.ver === 1 && w.fileRow(f2).state === 'bound', '[engDocVoid] 作廢最新版：current 退回前一版；檔案不刪（仍 bound）', dl4.data.cats.find((c) => c.cat === 'mep'));
  ok(P('engDocVoid', { id: nid('EV'), ver: 1, reason: 'x' }).error === 'not_found' && P('engDocVoid', { id: dv2.data.id, ver: 9, reason: '' }).error === 'reason_required', '[engDocVoid] 不存在 → not_found；沒原因 → reason_required');
  ok(P('engDocList', { folder: 'U:mala-gf' }).data.cats.find((c) => c.cat === 'fire').docs.length === 1 && P('engDocList', { folder: 'zzz' }).error === 'not_found', '[engDocList] 門市資料夾可列；亂給 folder → not_found');
  // 專案對應門市：U: 資料夾併進專案資料夾
  const pu = mkProj({ use_tpl: false, store_name: '示範光復店', unit: 'mala-gf' });
  ok(P('engDocList', { folder: 'P:' + pu }).data.cats.find((c) => c.cat === 'fire').docs.length === 1 && !P('engDocFolders', {}).data.folders.some((f) => f.folder === 'U:mala-gf'), '[engDocFolders] 專案對應到門市後，該門市資料夾併入專案資料夾（圖面不丟、專案連得到）');

  // 歷史
  const hist = P('engHistory', { project_id: pid, limit: 200 });
  ok(hist.ok && hist.data.items.length > 3 && hist.data.items.every((x) => x.at && x.by && x.action), '[engHistory] 專案操作紀錄：誰、何時、做了什麼', hist.data && hist.data.items.slice(0, 2));
  ok(hist.data.items.some((x) => x.by === '示範工程師甲') && P('engHistory', { project_id: 'EP-NOPE00-0000' }).error === 'not_found' && P('engHistory', { project_id: pid }, 'ops').error === 'forbidden', '[engHistory] 名字換成人名；不存在 → not_found；營 → forbidden');
  const lim = P('engHistory', { project_id: pid, limit: 2 });
  ok(lim.data.items.length === 2, '[engHistory] limit 生效');
  // 首頁提醒
  const al = P('engAlerts', {});
  ok(al.ok && Array.isArray(al.data.items) && typeof al.data.badge === 'number' && al.data.items.every((x) => x.level && x.text && x.sub !== undefined), '[engAlerts] 工：提醒清單與 badge', al.data && al.data.badge);
  ok(P('engAlerts', {}, 'plain').error === 'forbidden', '[engAlerts] 沒權限 → forbidden');
}

// ════════════════════════════════════════════════════════════════════
// 8. 清測試資料與上線（engPurgeTest／engGoLive）：互相把關、不覆寫 state、可救回
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const A = w.admin;
  const p1 = mkProj(), p2 = mkProj({ id: nid('EP'), store_name: '示範中壢店' });
  const cid = nid('EC');
  P('engChangeCreate', { id: cid, project_id: p1, title: '加裝', amount: 10000 });
  const doc = w.upload('eng1', 'doc');
  P('engChangeSign', { id: cid, ver: 1, signed_on: '2026-12-24', files: [doc] });
  const free = w.upload('eng1', 'photo');   // 沒綁的檔不動
  ok(P('engGoLive', { confirm: '開始正式使用' }, 'eng1').error === 'forbidden' && P('engPurgeTest', { confirm: '清除測試資料' }, 'eng1').error === 'forbidden', '[engGoLive] 只有管：有 eng-edit 的人打 engGoLive／engPurgeTest → forbidden');
  ok(w.post('engGoLive', { confirm: '隨便' }, A).error === 'bad_request' && w.post('engPurgeTest', {}, A).error === 'bad_request' && w.post('engPurgeTest', { confirm: '隨便' }, A).error === 'bad_request', '[engGoLive] 沒打對確認字 → bad_request；engPurgeTest 同');
  const gl0 = w.post('engGoLive', { confirm: '開始正式使用' }, A);
  ok(gl0.error === 'test_rows_left' && gl0.tables.eng_projects === 2 && gl0.tables.eng_todos === 28 && gl0.tables.eng_changes === 1, '[engGoLive] 還有測試資料沒清 → test_rows_left，回各表筆數（修正單 5）', gl0);
  const stateBefore = rowsOf('eng_projects').map((r) => r[w.sb.ENG_H.eng_projects.indexOf('state')]);
  const pg = w.post('engPurgeTest', { confirm: '清除測試資料' }, A);
  ok(pg.ok && /^PB-/.test(pg.data.batch) && pg.data.purged.eng_projects === 2 && pg.data.purged.eng_todos === 28 && pg.data.purged.eng_changes === 1 && pg.data.purged.eng_files === 1, '[engPurgeTest] 清測試資料：各表筆數、batch 編號、綁到的檔也一起', pg);
  const stateAfter = rowsOf('eng_projects').map((r) => r[w.sb.ENG_H.eng_projects.indexOf('state')]);
  ok(eq(stateBefore, stateAfter) && rowsOf('eng_projects').every((r) => String(r[w.sb.ENG_H.eng_projects.indexOf('purged')]).indexOf(pg.data.batch) !== -1), '[engPurgeTest] 不覆寫 state：只填 purged 欄存 batch（修正單 4）', stateAfter);
  ok(P('engProjectGet', { id: p1 }).error === 'not_found' && P('engProjectList', {}).data.rows.length === 0 && P('engTodoList', {}).data.items.length === 0, '[engPurgeTest] 清掉後讀取一律濾掉（Get、List、TodoList）');
  ok(P('engProjectGet', { id: p1 }, 'ops').error === 'not_found' && P('engProjectGet', { id: p1 }, 'fin').error === 'not_found', '[engPurgeTest] 營、財也讀不到被清掉的');
  ok(P('engChangeNotify', { id: cid, ver: 2 }).error === 'not_found' && P('engProjectSave', { id: p1, ver: 1, store_name: 'x' }).error === 'not_found', '[engPurgeTest] 清掉的專案與子項目不能再寫 → not_found');
  ok(w.fileRow(doc).purged !== '' && w.fileRow(free).purged === '' && w.fileRow(free).state === 'uploaded', '[engPurgeTest] 綁到的檔 purged 有 batch、沒綁的檔不動');
  ok(P('engDocFolders', {}).data.folders.every((f) => f.folder.indexOf('P:') !== 0), '[engPurgeTest] 資料夾清單也沒有被清掉的專案');
  // 沒有 test 欄的子表跟著父專案隱藏：直接看它們沒有被讀出來
  ok(P('engHistory', { project_id: p1 }).error === 'not_found', '[engPurgeTest] 子表（eng_owners／eng_stations／eng_delays）跟著父專案隱藏：歷史也看不到');
  const und = w.post('engPurgeTest', { undo_batch: pg.data.batch }, A);
  ok(und.ok && und.data.restored.eng_projects === 2 && und.data.restored.eng_files === 1, '[engPurgeTest] undo_batch：整批救回（含檔）', und);
  ok(P('engProjectGet', { id: p1 }).ok && P('engProjectList', {}).data.rows.length === 2 && w.fileRow(doc).purged === '', '[engPurgeTest] 救回後資料與檔案都回來了');
  ok(w.post('engPurgeTest', { undo_batch: pg.data.batch }, A).data.already === true, '[engPurgeTest] 同一批再救回＝已救回，不重複');
  ok(w.post('engPurgeTest', { undo_batch: 'PB-NOPE00-0000' }, A).error === 'not_found' && w.post('engPurgeTest', { undo_batch: 'zz' }, A).error === 'bad_request', '[engPurgeTest] 找不到的批次 → not_found；格式壞 → bad_request');
  const pg2 = w.post('engPurgeTest', { confirm: '清除測試資料' }, A);
  ok(pg2.ok && pg2.data.batch !== pg.data.batch, '[engPurgeTest] 救回後可以再清一次（新的 batch）');
  const gl = w.post('engGoLive', { confirm: '開始正式使用' }, A);
  ok(gl.ok && gl.data.live === true && P('engMe', {}).data.live === true, '[engGoLive] 測試資料清完才能上線：live＝TRUE', gl);
  ok(w.post('engGoLive', { confirm: '開始正式使用' }, A).data.already === true, '[engGoLive] 重按＝已上線');
  ok(w.post('engPurgeTest', { confirm: '清除測試資料' }, A).error === 'already_live' && w.post('engPurgeTest', { undo_batch: pg2.data.batch }, A).error === 'already_live', '[engPurgeTest] live 之後清除與救回一律拒絕 → already_live（修正單 5）');
  const real = mkProj({ id: nid('EP'), store_name: '示範新竹店' });
  ok(String(rowsOf('eng_projects').slice(-1)[0][w.sb.ENG_H.eng_projects.indexOf('test')]) === '' && get(real).test === false, '[engGoLive] 上線後新建的列 test＝FALSE（purge 碰不到）');
  ok(P('engProjectGet', { id: p1 }).error === 'not_found', '[engGoLive] 上線前清掉的資料仍是清掉的');
}

// ════════════════════════════════════════════════════════════════════
// 9. 鎖、資料不遺失、檔案可讀規則
// ════════════════════════════════════════════════════════════════════
{
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const id = mkProj({ use_tpl: false });
  const g = get(id);
  w.app.counters.lockBusy = true;
  const s0 = snap();
  const busy = P('engTodoSave', { id: nid('ET'), project_id: id, text: '甲', dept: 'eng', due: '2027-01-02' });
  ok(busy.error === 'busy' && snap() === s0, '[鎖] 拿不到鎖 → busy，什麼都沒寫');
  w.app.counters.lockBusy = false;
  const src = fs.readFileSync(new URL('../apps-script/platform/Eng.gs', import.meta.url), 'utf8');
  const handlers = Array.from(src.matchAll(/^function (handleEng(?!Me_|ProjectList_|ProjectGet_|TodoList_|TplGet_|HvTplGet_|DocFolders_|DocList_|Alerts_|History_)\w+)_\(token(?:, p(?:ayload)?)?\) \{[\s\S]*?\n\}\n/gm));
  ok(handlers.length >= 30 && handlers.every((m) => /engWithLock_|engStationOp_/.test(m[0])), '[鎖] 33 支寫入 handler 都經 engWithLock_（含 engStationOp_ 共用體）', handlers.filter((m) => !/engWithLock_|engStationOp_/.test(m[0])).map((m) => m[1]));
  // 寫入中途失敗：不會留下半套
  const s1 = snap();
  w.app.counters.failNextWrite = true;
  const failed1 = P('engTodoSave', { id: nid('ET'), project_id: id, text: '失敗的一筆', dept: 'eng', due: '2027-01-02' });
  ok(failed1.ok === false && snap() === s1, '[資料不遺失] 寫表失敗時回錯、沒有留下半筆資料', failed1);
  ok(P('engTodoSave', { id: nid('ET'), project_id: id, text: '失敗後的下一筆', dept: 'eng', due: '2027-01-02' }).ok, '[資料不遺失] 失敗後系統照常可用（鎖有釋放）');
  // 重按冪等：所有「新增類」同編號重送都只有一筆
  const nT = rowsOf('eng_todos').length;
  const tid = nid('ET');
  P('engTodoSave', { id: tid, project_id: id, text: '重複送', dept: 'eng', due: '2027-01-02' });
  const t2 = P('engTodoSave', { id: tid, project_id: id, text: '重複送', dept: 'eng', due: '2027-01-02' });
  ok(t2.error === 'conflict' || t2.data.dup, '[資料不遺失] 待辦同編號第二次送（沒帶 ver）不會變兩筆');
  ok(rowsOf('eng_todos').length === nT + 1, '[資料不遺失] 待辦只多一筆');
  // engFileReadable_（給 EngFiles.gs 的介面）
  const sb = w.sb;
  const ctxOf = (who) => ({ perms: who === 'admin' ? ['*'] : w.sb.getRolePerms_ ? [] : [], isAdmin: who === 'admin', me: who === 'admin' ? null : { emp: w.people[who].emp }, user: { id: who } });
  const permsOf = (who) => { const r = w.post('myPerms', {}, w.T(who)); return r.ok ? (r.data.items || []).map((x) => x.perm) : []; };
  const cx = (who) => (who === 'admin' ? { perms: ['*'], isAdmin: true, me: null, user: { id: 'u001' } } : { perms: permsOf(who), isAdmin: false, me: { emp: w.people[who].emp }, user: { id: who } });
  const cid = nid('EC');
  P('engChangeCreate', { id: cid, project_id: id, title: '加裝', amount: 1000 });
  const sd = w.upload('eng1', 'doc');
  P('engChangeSign', { id: cid, ver: 1, signed_on: '2026-12-24', files: [sd] });
  const row = w.fileRow(sd);
  ok(sb.engFileReadable_(cx('eng1'), row) === true && sb.engFileReadable_(cx('fin'), row) === true, '[engFileReadable_] 工、財都讀得到已綁定的簽回檔');
  ok(sb.engFileReadable_(cx('ops'), row) === false && sb.engFileReadable_(cx('plain'), row) === false && sb.engFileReadable_(cx('other'), row) === false, '[engFileReadable_] 營、沒碼的人一律 false');
  ok(sb.engFileReadable_(cx('admin'), row) === true, '[engFileReadable_] 管理者 true');
  const diaryPhoto = w.upload('eng1');
  P('engDiarySave', { id: nid('ED'), project_id: id, date: '2026-12-23', trades: ['空調'], note: 'x', photos: [diaryPhoto] });
  ok(sb.engFileReadable_(cx('eng1'), w.fileRow(diaryPhoto)) === true && sb.engFileReadable_(cx('fin'), w.fileRow(diaryPhoto)) === false, '[engFileReadable_] 財只讀得到簽回報價單（change_signed），日誌照片 false');
  const up = w.upload('eng1');
  ok(sb.engFileReadable_(cx('eng1'), w.fileRow(up)) === true && sb.engFileReadable_(cx('eng2'), w.fileRow(up)) === false, '[engFileReadable_] uploaded 只有上傳者本人讀得到（工的別人不行）');
  const quote = w.upload('eng1', 'doc');
  P('engChangeCreate', { id: nid('EC'), project_id: id, title: '另一張', amount: 2000, quote_files: [quote] });
  ok(w.fileRow(quote).bound_type === 'change_quote' && sb.engFileReadable_(cx('fin'), w.fileRow(quote)) === false && sb.engFileReadable_(cx('eng2'), w.fileRow(quote)) === true, '[engChangeCreate] 廠商報價單綁成 change_quote：財讀不到、工讀得到');
  const voidedC = nid('EC');
  P('engChangeCreate', { id: voidedC, project_id: id, title: '要作廢的', amount: 3000 });
  const noRow = Object.assign({}, row, { bound_id: voidedC });
  P('engChangeVoid', { id: voidedC, ver: 1, reason: '不做了' });
  ok(sb.engFileReadable_(cx('fin'), noRow) === false, '[engFileReadable_] 變更單已作廢：財讀不到它的簽回檔');
  ok(sb.engFileReadable_(cx('eng1'), Object.assign({}, row, { purged: 'PB-X' })) === false && sb.engFileReadable_(null, row) === false, '[engFileReadable_] 被清掉（purged）的檔、沒有脈絡 → false');
  // 沒登入、亂 action
  ok(w.post('engProjectGet', { id }, '').error === 'unauthorized' && w.post('engNoSuch', {}, w.admin).error === '不支援的操作', '[登記] 沒登入 → unauthorized；沒登記的 action → 不支援的操作');
  // batchRead 內只有 engAlerts 能用
  const br = w.post('batchRead', { items: [{ action: 'engAlerts', payload: {} }, { action: 'engProjectList', payload: {} }, { action: 'engTodoSave', payload: {} }] }, w.T('eng1'));
  ok(br.ok && br.data.results[0].ok === true && br.data.results[1].error === '不支援的操作' && br.data.results[2].error === '不支援的操作', '[engAlerts] batchRead：engAlerts 可併讀；其他 eng 讀取與所有寫入都不行', br);
}

// ════════════════════════════════════════════════════════════════════
// 10. 驗收後補強（2026-12-25）：回錯誤不寫、載入順序、req_id 同人、缺失廠商防漏、電話與中文數字
// ════════════════════════════════════════════════════════════════════
{
  // 10-1 engProjectSave：有延後紀錄時改原訂日回 bad_state，同一次送的加盟主資料也不能寫進去
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const id = mkProj({ id: nid('EP'), store_name: '示範中壢店' });
  ok(P('engStationPlan', { project_id: id, idx: 6, plan: '2027-01-22', reason: '場地交期', ver: 1 }).ok, '[engProjectSave] （前置）先有一筆延後紀錄');
  const before = snap();
  const g0 = get(id);
  const r = P('engProjectSave', { id, ver: g0.ver, origs: DEMO_PLANS.slice(), owner: { name: '示範加盟主丙', phone: '0900-000-009' }, store_name: '示範中壢二店' });
  ok(r.error === 'bad_state' && snap() === before && get(id).owner.name === '示範加盟主甲' && get(id).store === '示範中壢店', '[engProjectSave] 原訂日不能改（bad_state）時，同一次送的加盟主與店名一個字都沒寫進去', r);
  const neg = nid('EC');
  ok(P('engChangeCreate', { id: neg, project_id: id, title: '追減', amount: -2790000 }).ok && P('engChangeSign', { id: neg, ver: 1, signed_on: '2026-12-24', files: [w.upload('eng1', 'doc')] }).ok, '[engProjectSave] （前置）簽回一張大額追減');
  const before2 = snap();
  const g1 = get(id);
  const r2 = P('engProjectSave', { id, ver: g1.ver, budget: 1000000, reason: '縮小', owner: { name: '示範加盟主丁', phone: '0900-000-010' } });
  ok(r2.error === 'bad_amount' && snap() === before2 && get(id).owner.name === '示範加盟主甲', '[engProjectSave] 預估總額會變負（bad_amount）時，預算與同次送的加盟主都沒寫');

  // 10-3 req_id：同一人重送才算重送；不同人用同一個 req_id 不行
  const idr = mkProj({ id: nid('EP'), store_name: '示範南屯店' });
  const gr = get(idr);
  const s1 = P('engProjectSave', { id: idr, ver: gr.ver, req_id: 'rq-shared', note: '甲改' }, 'eng1');
  ok(s1.ok && s1.data.ver === gr.ver + 1, '[engProjectSave] （前置）甲用 req_id 改一次');
  ok(P('engProjectSave', { id: idr, ver: gr.ver, req_id: 'rq-shared', note: '乙借用同一個 req_id' }, 'eng2').error === 'conflict', '[engProjectSave] 不同人拿同一個 req_id、舊 ver → conflict（不是重送）');
  const rep = P('engProjectSave', { id: idr, ver: gr.ver, req_id: 'rq-shared', note: '甲改' }, 'eng1');
  ok(rep.ok && rep.data.dup === true, '[engProjectSave] 甲自己同 req_id 重送 → 視為已成功（dup）');
  const hid = mkProj({ id: nid('EP'), store_name: '示範永康店' });
  const hs = P('engHvStart', { project_id: hid, ver: 1, items: [{ area: '吧台', name: '檯面' }], req_id: 'hv-shared' }, 'eng1');
  ok(hs.ok && P('engHvStart', { project_id: hid, ver: 1, items: [{ area: '吧台', name: '檯面' }], req_id: 'hv-shared' }, 'eng1').data.dup === true && P('engHvStart', { project_id: hid, ver: 1, items: [{ area: '吧台', name: '檯面' }], req_id: 'hv-shared' }, 'eng2').error === 'conflict', '[engHvStart] 同人同 req_id＝重送；不同人同 req_id → conflict（沒帶新的 ver）');

  // 10-5、10-6 電話與中文數字（經由真的 action）
  const tdo = (text, who) => P('engTodoSave', { id: nid('ET'), project_id: id, text, dept: 'eng', due: '2027-01-10' }, who);
  ok(['0900.123.987', '0900/123/987', '(03)5551234', '(03) 555-1234'].every((t) => tdo('聯絡 ' + t).error === 'ops_text_leak'), '[engTodoSave] 待辦名稱含 0900.123.987／0900/123/987／(03)5551234／(03) 555-1234 → ops_text_leak');
  ok(['2027/01/17 點交', '2027-01-17 點交', '12/29 進場', '03 04 05 06 號櫃位'].every((t) => tdo(t).ok), '[engTodoSave] 日期（2027/01/17、2027-01-17、12/29）與櫃位號不被當電話擋');
  ok(['拾萬元', '壹拾萬', '伍仟元'].every((t) => tdo('追加 ' + t).error === 'ops_text_leak') && tdo('拾起地上的釘子').ok && tdo('萬一缺料先備料').ok, '[engTodoSave] 中文大寫金額（拾萬元、壹拾萬、伍仟元）擋；「拾起」「萬一」不擋');
  ok(P('engChangeCreate', { id: nid('EC'), project_id: id, title: '聯絡 0900.123.987', amount: 100 }).error === 'fin_text_leak' && P('engChangeCreate', { id: nid('EC'), project_id: id, title: '電話 (03) 555-1234', amount: 100 }).error === 'fin_text_leak', '[engChangeCreate] 變更單標題含新樣式電話 → fin_text_leak');
  ok(P('engChangeCreate', { id: nid('EC'), project_id: id, title: '2027/01/17 進場', amount: 100 }).ok, '[engChangeCreate] 財看得到的標題寫日期不被擋');
}
{
  // 10-7 缺失的廠商也算「廠商名」：正向（營運部看得到的文字不能寫）與反向（寫缺失廠商前先掃營運部可見文字）
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const pid = mkProj({ use_tpl: false });
  ok(P('engHvStart', { project_id: pid, ver: 1, items: [{ area: '吧台', name: '檯面' }, { area: '倉庫', name: '門' }] }).ok, '[engHvItemCheck] （前置）開始點交');
  let h = get(pid).handover.items;
  const ck = P('engHvItemCheck', { id: h[0].id, ver: h[0].ver, result: 'bad', photos: [w.upload('eng1')], defect: { text: '檯面刮痕', vendor: '示範石材行', due: '2026-12-30' } });
  ok(ck.ok, '[engHvItemCheck] 缺失廠商＝示範石材行', ck);
  const tdo = (text) => P('engTodoSave', { id: nid('ET'), project_id: pid, text, dept: 'eng', due: '2027-01-10' });
  ok(tdo('催示範石材行來補').error === 'ops_text_leak', '[engTodoSave] 正向：待辦名稱含缺失廠商名 → ops_text_leak');
  ok(P('engStationPlan', { project_id: pid, idx: 7, plan: '2027-01-27', reason: '等示範石材行補件', ver: get(pid).ver }).error === 'ops_text_leak', '[engStationPlan] 正向：延後原因含缺失廠商名 → ops_text_leak');
  ok(tdo('等示範玻璃行來量').ok, '[engTodoSave] （前置）待辦先寫了「示範玻璃行」');
  const ph2 = w.upload('eng1');
  const s0 = snap();
  const ck2 = P('engHvItemCheck', { id: h[1].id, ver: h[1].ver, result: 'bad', photos: [ph2], defect: { text: '門關不緊', vendor: '示範玻璃行', due: '2026-12-30' } });
  ok(ck2.error === 'ops_text_leak' && snap() === s0, '[engHvItemCheck] 反向：缺失廠商名已出現在營運部看得到的待辦 → ops_text_leak，沒寫（照片也沒綁走）', ck2);
  const ck3 = P('engHvItemCheck', { id: h[1].id, ver: h[1].ver, result: 'bad', photos: [ph2], defect: { text: '門關不緊', vendor: '示範五金行', due: '2026-12-30' } });
  ok(ck3.ok, '[engHvItemCheck] 沒出現過的廠商名可以寫');
}
{
  // 10-2 載入順序不靠運氣：三個檔不論先後都能 engSetup、讀取、寫入
  const orders = [['Eng.gs', 'EngCalc.gs', 'EngFiles.gs'], ['EngFiles.gs', 'EngCalc.gs', 'Eng.gs'], ['EngCalc.gs', 'Eng.gs', 'EngFiles.gs']];
  for (const order of orders) {
    let msg = order.join('→');
    try {
      const w = buildWorld({ engOrder: order });
      const su = w.post('engSetup', {}, w.admin);
      const pid = nid('EP');
      const cr = w.post('engProjectCreate', { id: pid, store_name: '示範竹北店', brand: 'mala', kind: '直營店', budget: 1000, plans: DEMO_PLANS.slice(), use_tpl: false }, w.T('eng1'));
      const rd = w.post('engProjectList', {}, w.T('ops'));
      const hdr = JSON.stringify(w.app.sheets.eng_files._rows()[0]) === JSON.stringify(w.sb.ENG_FILES_H);
      ok(su.ok && cr.ok && rd.ok && rd.data.rows.length === 1 && hdr, '[載入順序] ' + msg + '：engSetup、建專案、營運部讀清單都能跑，eng_files 表頭＝ENG_FILES_H', { su, cr: cr.error, rd: rd.error });
    } catch (e) { ok(false, '[載入順序] ' + msg + ' 載入或執行丟錯：' + e.message); }
  }
  const src = fs.readFileSync(new URL('../apps-script/platform/Eng.gs', import.meta.url), 'utf8');
  const top = src.split('\n').filter((l) => /^(var|const|let) /.test(l)).join('\n');
  ok(!/ENG_FILES_H|ENG_FILES_/.test(top), '[載入順序] Eng.gs 頂層（載入當下就執行的 var）沒有引用 EngFiles.gs 的名稱');
}

// ════════════════════════════════════════════════════════════════════
// 12. 本輪補強（2026-12-25）：點交完成後擋新增缺失、晚幾天不重複累加、負責工程師名單、正式使用日期、防漏指出哪一格
// ════════════════════════════════════════════════════════════════════
{
  // NOTE 1：第 5 站（點交）已標完成 → 不能新增點交項目、不能把項目判有問題；取消完成後可以
  const { w, P, setup, mkProj, get, rowsOf, snap } = fresh();
  setup();
  const pid = mkProj({ use_tpl: false });
  let g = get(pid);
  const hs = P('engHvStart', { project_id: pid, ver: g.ver, items: [{ area: '吧台', name: '檯面' }, { area: '倉庫', name: '門' }] });
  ok(hs.ok, '[engHvStart] （前置）開始點交兩項', hs);
  let items = hs.data.project.handover.items;
  for (const it of items) {
    const c = P('engHvItemCheck', { id: it.id, ver: it.ver, result: 'ok', photos: [w.upload('eng1')] });
    ok(c.ok, '[engHvItemCheck] （前置）項目通過', c);
  }
  g = get(pid);
  for (let i = 1; i <= 4; i++) { const r = P('engStationDone', { project_id: pid, idx: i, done: g.stations[i - 1].plan, ver: g.ver }); ok(r.ok, '[engStationDone] （前置）第 ' + i + ' 站完成', r); g = r.data.project; }
  const d5 = P('engStationDone', { project_id: pid, idx: 5, done: '2026-12-24', ver: g.ver });
  ok(d5.ok && d5.data.project.stations[4].done === '2026-12-24', '[engStationDone] （前置）點交全過、第 5 站標完成', d5);
  items = get(pid).handover.items;
  const ph = w.upload('eng1'), ph2 = w.upload('eng1');
  const s0 = snap();
  const addId = nid('EH');
  const add1 = P('engHvItemSave', { id: addId, project_id: pid, area: '倉庫', name: '新增的一項' });
  ok(add1.error === 'station_done' && add1.message === '點交這一站已經標完成，要先取消完成才能再加' && snap() === s0, '[engHvItemSave] 第 5 站已完成：新增點交項目 → station_done（白話 message），資料不變', add1);
  const bad1 = P('engHvItemCheck', { id: items[0].id, ver: items[0].ver, result: 'bad', photos: [ph], defect: { text: '又發現刮痕' } });
  ok(bad1.error === 'station_done' && snap() === s0 && rowsOf('eng_defects').length === 0, '[engHvItemCheck] 第 5 站已完成：判「有問題」→ station_done，沒有新缺失、第 5 站與項目都不變', bad1);
  ok(get(pid).stations[4].done === '2026-12-24' && get(pid).handover.state === 'done', '[engHvItemCheck] 被擋之後：第 5 站仍完成、點交仍 done');
  const same = P('engHvItemCheck', { id: items[0].id, ver: items[0].ver, result: 'ok', photos: [ph2] });
  ok(same.ok, '[engHvItemCheck] 第 5 站已完成：重新判「沒問題」不擋（不會產生缺失）', same);
  // 2026-12-27 改規則：第 5 站已完成，改既有項目也擋（要先到「進度」取消完成）
  const s1 = snap();
  const rn = P('engHvItemSave', { id: items[1].id, project_id: pid, area: '倉庫', name: '門（改名）', ver: items[1].ver });
  ok(rn.error === 'station_done' && snap() === s1, '[engHvItemSave] 第 5 站已完成：改既有項目名稱 → station_done，資料不變', rn);
  const un = P('engStationDone', { project_id: pid, idx: 5, done: '', ver: get(pid).ver });
  ok(un.ok && un.data.project.stations[4].done === '', '[engStationDone] 取消第 5 站完成', un);
  const add2 = P('engHvItemSave', { id: addId, project_id: pid, area: '倉庫', name: '新增的一項' });
  ok(add2.ok, '[engHvItemSave] 取消完成後可以新增點交項目', add2);
  const bad2 = P('engHvItemCheck', { id: items[0].id, ver: get(pid).handover.items.find((x) => x.id === items[0].id).ver, result: 'bad', photos: [w.upload('eng1')], defect: { text: '又發現刮痕' } });
  ok(bad2.ok && rowsOf('eng_defects').length === 1, '[engHvItemCheck] 取消完成後可以判「有問題」並開缺失', bad2);
}
{
  // NOTE 3：站點「晚幾天」取消完成再標完成不重複累加
  const { P, setup, mkProj, get, rowsOf } = fresh();
  setup();
  const pid = mkProj({ use_tpl: false });
  let g = get(pid);
  for (let i = 1; i <= 3; i++) { const r = P('engStationDone', { project_id: pid, idx: i, done: g.stations[i - 1].plan, ver: g.ver }); g = r.data.project; }
  const plan4 = g.stations[3].plan;   // 2026-12-21，今天 2026-12-24
  const d1 = P('engStationDone', { project_id: pid, idx: 4, done: '2026-12-24', reason: '材料延遲到貨', ver: g.ver });
  ok(d1.ok && d1.data.project.stations[3].late === 3 && d1.data.project.stations[3].plan === plan4, '[engStationDone] 第 4 站晚 3 天完成：late 3', d1);
  const c1 = P('engStationDone', { project_id: pid, idx: 4, done: '', ver: d1.data.project.ver });
  ok(c1.ok && c1.data.project.stations[3].late === 0 && c1.data.project.stations[3].done === '', '[engStationDone] 取消完成：晚的 3 天扣回來（late 0）', c1);
  const d2 = P('engStationDone', { project_id: pid, idx: 4, done: '2026-12-24', reason: '材料延遲到貨', ver: c1.data.project.ver });
  ok(d2.ok && d2.data.project.stations[3].late === 3, '[engStationDone] 再標完成：late 仍是 3，不是 6（審查 NOTE 3）', d2.data && d2.data.project.stations[3]);
  const c2 = P('engStationDone', { project_id: pid, idx: 4, done: '', ver: d2.data.project.ver });
  const d3 = P('engStationDone', { project_id: pid, idx: 4, done: '2026-12-22', reason: '改成 12/22 才完成', ver: c2.data.project.ver });
  ok(d3.ok && d3.data.project.stations[3].late === 1, '[engStationDone] 取消後改標另一天（晚 1 天）：late 1', d3.data && d3.data.project.stations[3]);
  // 之前延後預計日累積的 late 不會被取消完成扣掉
  const pid2 = mkProj({ use_tpl: false });
  let g2 = get(pid2);
  const pl = P('engStationPlan', { project_id: pid2, idx: 1, plan: '2026-11-05', reason: '加盟主晚簽', ver: g2.ver });
  ok(pl.ok && pl.data.project.stations[0].late === 2, '[engStationPlan] （前置）第 1 站預計日晚 2 天', pl);
  const e1 = P('engStationDone', { project_id: pid2, idx: 1, done: '2026-11-05', ver: pl.data.project.ver });
  const e2 = P('engStationDone', { project_id: pid2, idx: 1, done: '', ver: e1.data.project.ver });
  ok(e1.ok && e2.ok && e2.data.project.stations[0].late === 2, '[engStationDone] 準時完成再取消：之前累積的 late 2 不動', e2.data && e2.data.project.stations[0]);
  // 第四輪（審查 NOTE 3 重現）：準時完成沒有延後紀錄，這時 engProjectSave 的 origs 還能改原訂日；之後取消完成，late 不能被扣成負數
  const pid3 = mkProj({ use_tpl: false });
  let g3 = get(pid3);
  const f1 = P('engStationDone', { project_id: pid3, idx: 1, done: '2026-11-03', ver: g3.ver });
  ok(f1.ok && f1.data.project.stations[0].late === 0, '[engStationDone] （前置）第 1 站準時完成（沒有延後紀錄、late 0）', f1);
  const earlier = DEMO_PLANS.slice(); earlier[0] = '2026-10-29';
  const so3 = P('engProjectSave', { id: pid3, ver: f1.data.project.ver, origs: earlier });
  const s3a = so3.data && so3.data.project.stations;
  ok(so3.ok && s3a[0].orig === '2026-10-29' && s3a[0].done === '2026-11-03' && s3a[0].plan === '2026-11-03' && s3a[1].plan === DEMO_PLANS[1], '[engProjectSave] 改原訂日：已完成的站只改原訂日、預計日留著（標完成當時對照的日子）；沒完成的站原訂與預計一起改', so3);
  const cc = P('engStationDone', { project_id: pid3, idx: 1, done: '', ver: so3.data.project.ver });
  ok(cc.ok && cc.data.project.stations[0].late === 0 && cc.data.project.stations[0].done === '', '[engStationDone] 準時完成→改原訂日→取消完成：late 還是 0，不會變負數（審查 NOTE 3）', cc.data && cc.data.project.stations[0]);
  // 提早完成也一樣；專案開幕晚幾天只看第 8 站與原訂，不受影響
  const pid4 = mkProj({ use_tpl: false });
  const g4 = get(pid4);
  const f4 = P('engStationDone', { project_id: pid4, idx: 1, done: '2026-11-01', ver: g4.ver });
  const so4 = P('engProjectSave', { id: pid4, ver: f4.data.project.ver, origs: earlier });
  const cc4 = P('engStationDone', { project_id: pid4, idx: 1, done: '', ver: so4.data.project.ver });
  ok(f4.ok && so4.ok && cc4.ok && cc4.data.project.stations[0].late === 0 && cc4.data.project.late === 0, '[engStationDone] 提早完成→改原訂日→取消完成：站 late 0、專案 late 不變', cc4.data && cc4.data.project);
}
{
  // 乙 5：engMe.staff（工程部同仁名單）只給工程部
  const { w, P } = fresh();
  w.post('engSetup', {}, w.admin);
  const names = (r) => (r.data.staff || []).map((x) => x.name).sort();
  const eng = P('engMe', {}, 'eng1');
  ok(eng.ok && JSON.stringify(names(eng)) === JSON.stringify(['示範工程己', '示範工程師乙', '示範工程師甲']) && eng.data.staff.every((x) => typeof x.emp === 'string' && x.emp && Object.keys(x).sort().join() === 'emp,name'), '[engMe] 工程部：staff＝工程部在職同仁 {emp, name}（含沒被開權限的工程部同仁，不含營運、財務、行銷）', eng.data && eng.data.staff);
  const adm = w.post('engMe', {}, w.admin);
  ok(adm.ok && Array.isArray(adm.data.staff) && adm.data.staff.length === 3, '[engMe] 系統管理者也有 staff', adm.data && adm.data.staff);
  for (const who of ['ops', 'fin', 'both']) {
    const r = P('engMe', {}, who);
    const j = JSON.stringify(r);
    ok(r.ok && !('staff' in r.data) && !/示範工程|示範營運丙|示範財務丁|示範營財戊|示範行銷庚/.test(j), '[engMe] ' + who + '：沒有 staff 鍵、整包回應沒有任何同仁姓名', Object.keys(r.data));
  }
  // 篩選規則：在職、部門 eng 或兼任 eng；emp 是純數字也轉成字串
  const sb = w.sb;
  const people = [
    { emp: 12345, name: '示範甲', status: 'active', dept: 'eng', extra: [] },
    { emp: 'D2', name: '示範乙', status: 'active', dept: 'marketing', extra: ['eng'] },
    { emp: 'D3', name: '示範丙', status: 'disabled', dept: 'eng', extra: [] },
    { emp: 'D4', name: '示範丁', status: 'pending', dept: 'eng', extra: [] },
    { emp: 'D5', name: '示範戊', status: 'active', dept: 'ops', extra: ['fin'] },
    { emp: 'D6', name: '', status: 'active', dept: 'eng', extra: [] }
  ];
  const lst = sb.engStaffList_({ people });
  ok(JSON.stringify(lst) === JSON.stringify([{ emp: '12345', name: '示範甲' }, { emp: 'D2', name: '示範乙' }]), '[engMe] staff 篩選：在職＋（部門 eng 或兼任 eng）；停用、待審、其他部門、沒名字的不列；emp 一律字串', lst);
  // 用名單裡的人當負責工程師可存
  const pm = eng.data.staff.find((x) => x.name === '示範工程師乙');
  const pid = P('engProjectCreate', { id: nid('EP'), store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 1000, plans: DEMO_PLANS.slice(), pm_emp: pm.emp }, 'eng1');
  ok(pid.ok && pid.data.project.pm === '示範工程師乙' && pid.data.project.pmEmp === pm.emp, '[engProjectCreate] 用 staff 的 emp 當負責工程師：存成功，專案回 pm 姓名與 pmEmp（只有工程部看得到 pmEmp）', pid.data && pid.data.project);
  const opsView = P('engProjectGet', { id: pid.data.id }, 'ops');
  ok(opsView.ok && !('pmEmp' in opsView.data) && !JSON.stringify(opsView).includes(pm.emp), '[engProjectGet] 營運部：沒有 pmEmp（員工編號）', opsView.data && Object.keys(opsView.data));
}
{
  // 乙 6：開始正式使用的日期
  const { w, P, setup } = fresh();
  setup();
  const before = P('engMe', {}, 'eng1');
  ok(before.data.live === false && before.data.liveAt === '', '[engMe] 還沒正式使用：liveAt 空字串', before.data);
  w.setToday('2026-12-30');
  const gl = w.post('engGoLive', { confirm: '開始正式使用' }, w.admin);
  ok(gl.ok && gl.data.live === true, '[engGoLive] 沒有測試資料可直接開始', gl);
  w.setToday('2027-01-05');
  for (const who of ['eng1', 'ops', 'fin']) { const r = P('engMe', {}, who); ok(r.data.live === true && r.data.liveAt === '2026-12-30', '[engMe] ' + who + '：liveAt＝按下「開始正式使用」那天（之後不會變）', r.data); }
  ok(w.post('engGoLive', { confirm: '開始正式使用' }, w.admin).data.already === true && P('engMe', {}, 'eng1').data.liveAt === '2026-12-30', '[engGoLive] 再按一次：already，日期不變');
  // 舊資料沒有 live_at：用 live 那一列的更新時間（台北日期）
  const rows = w.app.sheets.eng_settings._rows();
  const li = rows.findIndex((r) => String(r[0]).includes('live_at'));
  ok(li > 0, '[engGoLive] 設定表有 live_at 一列');
  w.app.sheets.eng_settings._data[li][0] = '"live_at_old"';
  const me2 = P('engMe', {}, 'eng1');
  ok(/^\d{4}-\d\d-\d\d$/.test(me2.data.liveAt) && me2.data.liveAt === '2026-12-30', '[engMe] 沒有 live_at 的舊資料：用 live 那一列的更新日當日期', me2.data);
}
{
  // 乙 7：防漏被擋時指出是哪一格（field）＋白話 message；不回被擋的字
  const { w, P, setup, mkProj, get } = fresh();
  setup();
  const SECRET = ['38,000', '示範加盟主甲', '0900-000-001', '示範水電行'];
  const noEcho = (r) => !SECRET.some((x) => JSON.stringify(r).includes(x));
  const F = (r, error, field) => r.ok === false && r.error === error && r.field === field && typeof r.message === 'string' && r.message.length > 6 && noEcho(r);
  const base = { id: nid('EP'), store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 1000, owner: { name: '示範加盟主甲', phone: '0900-000-001' }, plans: DEMO_PLANS.slice() };
  const c1 = P('engProjectCreate', Object.assign({}, base, { store_name: '示範竹北店 NT$38,000' }));
  ok(F(c1, 'ops_text_leak', 'store_name') && c1.message === '『店名』裡不能寫金額（營運部看得到這一格）', '[engProjectCreate] 店名含金額 → field store_name＋白話 message（不回金額）', c1);
  const c2 = P('engProjectCreate', Object.assign({}, base, { id: nid('EP'), store_name: '示範加盟主甲的店' }));
  ok(F(c2, 'ops_text_leak', 'store_name') && /加盟主的名字/.test(c2.message), '[engProjectCreate] 店名含加盟主姓名 → field store_name', c2);
  const pid = mkProj({ use_tpl: false });
  let g = get(pid);
  const w1 = P('engStationPlan', { project_id: pid, idx: 5, plan: '2027-01-25', reason: '追加 38,000 元', ver: g.ver });
  ok(F(w1, 'ops_text_leak', 'why') && w1.message === '『延後原因』裡不能寫金額（營運部看得到這一格）', '[engStationPlan] 延後原因含金額 → field why', w1);
  const w2 = P('engStationDone', { project_id: pid, idx: 1, done: '2026-11-10', reason: '示範加盟主甲晚簽', ver: g.ver });
  ok(F(w2, 'ops_text_leak', 'why'), '[engStationDone] 晚完成原因含加盟主姓名 → field why', w2);
  const t1 = P('engTodoSave', { id: nid('ET'), project_id: pid, text: '付 38,000 元', dept: 'eng', due: '2027-01-10' });
  ok(F(t1, 'ops_text_leak', 'todo.text') && /待辦名稱/.test(t1.message), '[engTodoSave] 待辦名稱含金額 → field todo.text', t1);
  const tp = P('engTplSave', { items: [{ text: '正常項目', dept: 'eng', anchorIdx: 1, offset: 0 }, { text: '付 38,000 元訂金', dept: 'fin', anchorIdx: 1, offset: 0 }], expected_ver: 'tpl-v1' });
  ok(F(tp, 'ops_text_leak', 'todo.text') && tp.row === 2, '[engTplSave] 範本第 2 項含金額 → field todo.text、row 2', tp);
  const ch1 = P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '示範加盟主甲指定', amount: 100, vendor: '' });
  ok(F(ch1, 'fin_text_leak', 'change.title') && /財務部/.test(ch1.message) && /標題/.test(ch1.message), '[engChangeCreate] 標題含加盟主姓名 → fin_text_leak field change.title', ch1);
  const ch2 = P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '加裝', amount: 100, vendor: '0900-000-001' });
  ok(F(ch2, 'fin_text_leak', 'vendor') && /電話/.test(ch2.message), '[engChangeCreate] 廠商欄填電話 → fin_text_leak field vendor', ch2);
  const okc = P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '加裝', amount: 100, vendor: '示範水電行' });
  ok(okc.ok, '[engChangeCreate] （前置）變更單廠商＝示範水電行', okc);
  const ch3 = P('engChangeSave', { id: okc.data.id, ver: okc.data.ver, title: '示範加盟主甲指定' });
  ok(F(ch3, 'fin_text_leak', 'change.title'), '[engChangeSave] 改標題含加盟主姓名 → field change.title', ch3);
  const ch4 = P('engChangeSave', { id: okc.data.id, ver: okc.data.ver, vendor: '0900-000-001' });
  ok(F(ch4, 'fin_text_leak', 'vendor'), '[engChangeSave] 改廠商填電話 → field vendor', ch4);
  const b1 = P('engBillAdd', { id: nid('EB'), project_id: pid, billed_on: '2026-12-10', amount: 100, note: '示範加盟主甲代付' });
  ok(F(b1, 'fin_text_leak', 'bill.note') && /請款備註/.test(b1.message), '[engBillAdd] 備註含加盟主姓名 → field bill.note', b1);
  // 反向：新名字已出現在對方看得到的文字 → field 是「正在填的那一格」，hits 說明命中哪一段
  const td = P('engTodoSave', { id: nid('ET'), project_id: pid, text: '聯絡示範新廠商', dept: 'eng', due: '2027-01-10' });
  ok(td.ok, '[engTodoSave] （前置）待辦寫了「示範新廠商」');
  const v1 = P('engChangeCreate', { id: nid('EC'), project_id: pid, title: '再加', amount: 100, vendor: '示範新廠商' });
  ok(v1.ok === false && v1.error === 'ops_text_leak' && v1.field === 'vendor' && Array.isArray(v1.hits) && v1.hits[0].kind === 'todo', '[engChangeCreate] 反向：廠商名已出現在待辦 → field vendor、hits 指出是待辦', v1);
  const og = get(pid);
  const o1 = P('engProjectSave', { id: pid, ver: og.ver, owner: { name: '示範新廠商', phone: '0900-000-009' } });
  ok(o1.ok === false && o1.error === 'ops_text_leak' && o1.field === 'owner.name' && o1.hits && o1.hits.length >= 1, '[engProjectSave] 反向：新加盟主姓名已出現在待辦 → field owner.name', o1);
  // 缺失廠商
  const hs = P('engHvStart', { project_id: pid, ver: get(pid).ver, items: [{ area: '吧台', name: '檯面' }] });
  const it = hs.data.project.handover.items[0];
  const d1 = P('engHvItemCheck', { id: it.id, ver: it.ver, result: 'bad', photos: [w.upload('eng1')], defect: { text: '刮痕', vendor: '示範新廠商' } });
  ok(d1.ok === false && d1.error === 'ops_text_leak' && d1.field === 'defect.vendor', '[engHvItemCheck] 反向：缺失廠商名已出現在待辦 → field defect.vendor', d1);
  // 範本項目含加盟主姓名 → 要改的是姓名那一格
  const tpl = P('engTplSave', { items: [{ text: '聯絡示範加盟主乙', dept: 'eng', anchorIdx: 1, offset: 0 }], expected_ver: 'tpl-v1' });
  ok(tpl.ok, '[engTplSave] （前置）範本一項含人名', tpl);
  const c3 = P('engProjectCreate', Object.assign({}, base, { id: nid('EP'), owner: { name: '示範加盟主乙', phone: '0900-000-002' }, use_tpl: true }));
  ok(c3.ok === false && c3.error === 'ops_text_leak' && c3.field === 'owner.name', '[engProjectCreate] 範本項目含加盟主姓名 → field owner.name', c3);
}

{
  // 丙：負責工程師名單可由主管自己增減（規格 O 節）：pm_extra／pm_hidden、有效名單、engPmSave、建立與修改專案的驗證
  const { w, P, setup, mkProj, get, rowsOf } = fresh();
  setup();
  const emp = (who) => w.people[who].emp;
  const names = (r) => (r.data.staff || []).map((x) => x.name).sort();
  const ENG3 = ['示範工程己', '示範工程師乙', '示範工程師甲'];
  const base = (extra) => Object.assign({ id: nid('EP'), store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 1000, plans: DEMO_PLANS.slice() }, extra || {});
  ok(JSON.stringify(names(P('engMe', {}, 'eng1'))) === JSON.stringify(ENG3), '[engPmSave] 起點：有效名單＝工程部三位在職同仁');

  // 加入別部門同仁
  const a1 = P('engPmSave', { op: 'add', emp: emp('other') }, 'eng1');
  ok(a1.ok && a1.data.staff.some((x) => x.emp === emp('other')) && a1.data.extra.join() === emp('other') && a1.data.hidden.length === 0, '[engPmSave] add 別部門在職同仁：進有效名單、extra 記一筆', a1);
  const a2 = P('engPmSave', { op: 'add', emp: emp('other') }, 'eng1');
  const logN = () => rowsOf('eng_log').filter((r) => String(r[2]).indexOf('engPmSave') !== -1).length;
  const n1 = logN();
  ok(a2.ok && a2.data.extra.join() === emp('other') && a2.data.staff.length === 4, '[engPmSave] 重複 add 冪等：extra 沒有重複項、名單還是 4 人', a2);
  ok(logN() === n1, '[engPmSave] 重複 add 沒變動就不再寫 eng_log');
  const lg = rowsOf('eng_log').filter((r) => String(r[2]).indexOf('engPmSave') !== -1);
  ok(lg.length === 1 && String(lg[0][5]).indexOf('負責工程師名單加入') !== -1 && String(lg[0][5]).indexOf('示範行銷庚') !== -1, '[engPmSave] eng_log 一筆：負責工程師名單加入 示範行銷庚', lg);
  ok(JSON.stringify(names(P('engMe', {}, 'eng1'))) === JSON.stringify(ENG3.concat(['示範行銷庚']).sort()), '[engMe] staff 帶出手動加入的同仁');

  // 移除工程部同仁
  const r1 = P('engPmSave', { op: 'remove', emp: emp('plain') }, 'eng1');
  ok(r1.ok && !r1.data.staff.some((x) => x.emp === emp('plain')) && r1.data.hidden.join() === emp('plain'), '[engPmSave] remove 工程部同仁：離開有效名單、hidden 記一筆', r1);
  const r2 = P('engPmSave', { op: 'remove', emp: emp('plain') }, 'eng1');
  ok(r2.ok && r2.data.hidden.join() === emp('plain'), '[engPmSave] 重複 remove 冪等：hidden 沒有重複項', r2);
  // 移除手動加入的人：extra 拿掉；他本來不屬工程部，不進 hidden
  const r3 = P('engPmSave', { op: 'remove', emp: emp('other') }, 'eng1');
  ok(r3.ok && r3.data.extra.length === 0 && r3.data.hidden.join() === emp('plain') && r3.data.staff.length === 2, '[engPmSave] remove 手動加入的人：extra 清掉，不會進 hidden', r3);
  // 被移除的工程部同仁加回：hidden 拿掉，不進 extra
  const b1 = P('engPmSave', { op: 'add', emp: emp('plain') }, 'eng1');
  ok(b1.ok && b1.data.hidden.length === 0 && b1.data.extra.length === 0 && b1.data.staff.length === 3, '[engPmSave] 被移除的工程部同仁 add 回來：hidden 拿掉、不進 extra', b1);

  // 擋點：不存在的人、空的、op 錯
  const e1 = P('engPmSave', { op: 'add', emp: 'ZZ9999' }, 'eng1');
  ok(e1.ok === false && e1.error === 'bad_request' && e1.field === 'emp', '[engPmSave] add 不存在的員工編號 → bad_request field emp', e1);
  ok(P('engPmSave', { op: 'add', emp: '' }, 'eng1').error === 'bad_request' && P('engPmSave', { op: 'zap', emp: emp('other') }, 'eng1').field === 'op', '[engPmSave] 空 emp、op 不對 → bad_request');
  // 非在職：停用後不能加；已在名單裡的人離職後自動不出現
  const e2 = P('engPmSave', { op: 'add', emp: emp('other') }, 'eng1');
  ok(e2.ok, '[engPmSave] （前置）加入 示範行銷庚');
  ok(w.post('staffSetActive', { emp_no: emp('other'), active: false }, w.admin).ok, '[engPmSave] （前置）示範行銷庚離職（停用）');
  ok(JSON.stringify(names(P('engMe', {}, 'eng1'))) === JSON.stringify(ENG3), '[engMe] 有效名單：手動加入的人離職後不出現（公式要求在職）');
  const e3 = P('engPmSave', { op: 'add', emp: emp('other') }, 'eng1');
  ok(e3.ok === false && e3.error === 'bad_request' && e3.field === 'emp', '[engPmSave] 非在職同仁不能 add → bad_request field emp', e3);
  ok(P('engPmSave', { op: 'remove', emp: emp('other') }, 'eng1').ok && P('engPmSave', { op: 'remove', emp: emp('other') }, 'eng1').data.extra.length === 0, '[engPmSave] 離職者還能 remove（把殘留的 extra 清掉）');
  // 權限
  ok(['ops', 'fin', 'both', 'plain'].every((x) => P('engPmSave', { op: 'add', emp: emp('eng1') }, x).error === 'forbidden'), '[engPmSave] 營、財、聯集、沒碼的人 → forbidden');
  ok(w.post('engPmSave', { op: 'remove', emp: emp('eng2') }, w.admin).ok, '[engPmSave] 系統管理者可以（算 edit）');
  ok(P('engPmSave', { op: 'add', emp: emp('eng2') }, 'eng1').ok, '[engPmSave] （收尾）把乙加回來');

  // engMe pmAdmin
  const pa = P('engMe', { pmAdmin: 1 }, 'eng1').data.pmAdmin;
  const stopped = Object.keys(pa.candidates[0]).sort().join();
  ok(pa && Array.isArray(pa.candidates) && pa.candidates.length === 6 && stopped === 'dept,emp,inEng,name', '[engMe] pmAdmin:1：candidates＝全公司在職同仁 6 位（行銷庚已離職不列），每筆只有 emp、name、dept、inEng', pa && pa.candidates.length);
  ok(pa.candidates.every((c) => !('phone' in c) && !('status' in c) && !('title' in c)) && pa.candidates.filter((c) => c.inEng).length === 3, '[engMe] candidates 沒有電話、身分、職稱；inEng 標出三位工程部同仁', pa.candidates);
  ok(!('pmAdmin' in P('engMe', {}, 'eng1').data) && !('pmAdmin' in P('engMe', { pmAdmin: 0 }, 'eng1').data), '[engMe] 不帶 pmAdmin（或 0）：沒有 pmAdmin 鍵');
  ok(['ops', 'fin', 'both'].every((x) => !('pmAdmin' in P('engMe', { pmAdmin: 1 }, x).data)), '[engMe] 營、財帶 pmAdmin:1 也沒有 pmAdmin 鍵');
}
{
  // 丙：建立與修改專案的負責人驗證
  const { w, P, setup, mkProj, get } = fresh();
  setup();
  const emp = (who) => w.people[who].emp;
  const base = (extra) => Object.assign({ id: nid('EP'), store_name: '示範竹北店', brand: 'mala', kind: '加盟店', budget: 1000, plans: DEMO_PLANS.slice() }, extra || {});
  const c0 = P('engProjectCreate', base({ pm_emp: emp('ops') }), 'eng1');
  ok(c0.ok === false && c0.error === 'bad_request' && c0.field === 'pm_emp' && c0.message === '找不到負責工程師', '[engProjectCreate] 負責人是不在名單的同仁（營運丙）→ bad_request「找不到負責工程師」field pm_emp', c0);
  ok(P('engProjectCreate', base({ pm_emp: 'ZZ9999' }), 'eng1').field === 'pm_emp', '[engProjectCreate] 負責人不存在 → field pm_emp');
  ok(P('engPmSave', { op: 'add', emp: emp('ops') }, 'eng1').ok, '[engPmSave] （前置）把營運丙加進名單');
  const c1 = P('engProjectCreate', base({ pm_emp: emp('ops') }), 'eng1');
  ok(c1.ok && c1.data.project.pm === '示範營運丙', '[engProjectCreate] 手動加入的別部門同仁可以當負責人', c1);
  // 舊專案：原負責人被移除後，其他欄位照樣存；改成另一個不在名單的人被擋
  const pidE = mkProj({ pm_emp: emp('eng2') });
  ok(P('engPmSave', { op: 'remove', emp: emp('eng2') }, 'eng1').ok, '[engPmSave] （前置）把原負責人乙從名單移除');
  const before = get(pidE);
  ok(before.pm === '示範工程師乙' && before.pmEmp === emp('eng2'), '[engPmSave] 移除後舊專案的負責人與 pm 姓名一格沒變', { pm: before.pm, pmEmp: before.pmEmp });
  const s1 = P('engProjectSave', { id: pidE, ver: before.ver, store_name: '示範竹北二店', pm_emp: emp('eng2') }, 'eng1');
  ok(s1.ok && s1.data.project.store === '示範竹北二店' && s1.data.project.pm === '示範工程師乙', '[engProjectSave] 原負責人已被移除：不改負責人時照樣能存其他欄位', s1);
  const s2 = P('engProjectSave', { id: pidE, ver: s1.data.ver, pm_emp: emp('fin') }, 'eng1');
  ok(s2.ok === false && s2.error === 'bad_request' && s2.field === 'pm_emp' && s2.message === '找不到負責工程師', '[engProjectSave] 改成另一個不在名單的人 → 擋 field pm_emp', s2);
  const s3 = P('engProjectSave', { id: pidE, ver: s1.data.ver, pm_emp: emp('ops') }, 'eng1');
  ok(s3.ok && s3.data.project.pm === '示範營運丙', '[engProjectSave] 改成手動加入的人可以', s3);
  const s4 = P('engProjectSave', { id: pidE, ver: s3.data.ver, pm_emp: '' }, 'eng1');
  ok(s4.ok && s4.data.project.pm === '', '[engProjectSave] 清空負責人（先不選）可以', s4);
  // 從名單移除不改任何專案資料
  const pid2 = mkProj({ pm_emp: emp('eng1') });
  const snapProj = JSON.stringify(w.app.sheets.eng_projects._rows());
  ok(P('engPmSave', { op: 'remove', emp: emp('eng1') }, 'eng1').ok && JSON.stringify(w.app.sheets.eng_projects._rows()) === snapProj, '[engPmSave] 移除負責人之後，eng_projects 整張表一格沒變（pm_emp、pm_name 照舊）');
  ok(get(pid2).pm === '示範工程師甲', '[engProjectGet] 被移除的人在舊專案上仍顯示 pm 姓名');
}

// ── 通用斷言收尾：全部回錯誤的寫入呼叫，前後快照都相同；33 支寫入每支至少一個錯誤案例被檢查 ──
{
  const WRITE_ACTIONS = ALL_ACTIONS.filter((a) => READS.indexOf(a) === -1);
  ok(errBad.length === 0, '[回錯誤不寫] 全部測試中所有「回錯誤」的寫入呼叫（共 ' + Object.values(errChecked).reduce((a, b) => a + b, 0) + ' 次），前後 eng_* 全表快照完全相同', errBad);
  const missing = WRITE_ACTIONS.filter((a) => !errChecked[a]);
  ok(missing.length === 0, '[回錯誤不寫] 33 支寫入 action 每支至少有一個錯誤案例被檢查', missing);
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
