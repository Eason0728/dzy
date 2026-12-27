// test/eng-hv-items.mock.test.mjs —— 點交清單：單店加／改／刪、預設點交清單（engHvTplGet／engHvTplSave）。對「真的 Eng.gs」（test/eng-world.mjs 載進 vm）。
// 驗：重送、兩人同時改、沒權限、未結案缺失不能刪、點交這一站已完成不能加／改／刪、改預設清單只影響之後才開始點交的店、操作紀錄與備份。
// 每個「回錯誤」的呼叫都比對全部 eng_* 表，一格都不能寫。
// ⚠ dzy 是公開 repo：全部假資料。
'use strict';

import { buildWorld, DEMO_PLANS } from './eng-world.mjs';

let passed = 0;
let failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 1500) : '')); }
}
const J = JSON.stringify;

let seq = 0;
const nid = (p) => { seq++; return p + '-MJ3K' + String(seq).padStart(2, '0') + '-' + String(seq).padStart(4, '0'); };

const DEFAULT12 = ['外觀|招牌與外牆', '外觀|大門與玻璃', '用餐區|地坪與牆面', '用餐區|桌椅與燈光', '吧台|檯面與水槽', '吧台|設備電源與插座',
  '廚房|排煙與瓦斯管線', '廚房|給排水與地排', '廁所|衛浴設備', '倉庫|置物架與門鎖', '消防|滅火器與逃生指示', '空調|冷氣與送風'];
const keys = (list) => list.map((x) => x.area + '|' + x.name);

function fresh() {
  const w = buildWorld();
  const snap = () => J(Object.keys(w.app.sheets).filter((k) => /^eng_/.test(k)).sort().map((k) => [k, w.app.sheets[k]._rows()]));
  const P = (a, p, who = 'eng1') => w.post(a, p, who === 'admin' ? w.admin : who === '' ? '' : w.T(who));
  /** 應該被擋：回指定錯誤碼，而且什麼都沒寫 */
  const rej = (label, a, p, code, who) => {
    const before = snap();
    const r = P(a, p, who);
    ok(r.ok === false && r.error === code && snap() === before, label + ' → ' + code + '，沒寫任何一格', r);
    return r;
  };
  const s = w.post('engSetup', {}, w.admin);
  if (!s.ok) throw new Error('engSetup 失敗 ' + J(s));
  const get = (pid) => P('engProjectGet', { id: pid }).data;
  const mkProj = () => {
    const id = nid('EP');
    const r = P('engProjectCreate', { id, store_name: '示範一店', brand: 'mala', kind: '加盟店', budget: 1000000, plans: DEMO_PLANS.slice(), use_tpl: false });
    if (!r.ok) throw new Error('建專案失敗 ' + J(r));
    return id;
  };
  const start = (pid) => {
    const r = P('engHvStart', { project_id: pid, ver: get(pid).ver, req_id: 'R-start-' + pid });
    if (!r.ok) throw new Error('開始點交失敗 ' + J(r));
    return r.data.project.handover.items;
  };
  const items = (pid) => get(pid).handover.items;
  const item = (pid, id) => items(pid).find((x) => x.id === id);
  const logs = (action) => w.app.sheets.eng_log._rows().slice(1).filter((r) => String(r[2]).indexOf(action) !== -1);
  const tpl = () => P('engHvTplGet', {}).data;
  return { w, P, rej, snap, get, mkProj, start, items, item, logs, tpl };
}

// ════════ 1. 單店：加、改、刪、重送 ════════
{
  const t = fresh();
  const { P, rej, items, item, logs } = t;
  const pid = t.mkProj();
  const first = t.start(pid);
  ok(J(keys(first)) === J(DEFAULT12), '[開始點交] 沒改過預設清單＝原本 12 項、順序不變', keys(first));

  const id = nid('EH');
  const add = P('engHvItemSave', { id, project_id: pid, area: ' 示範包廂 ', name: ' 示範拉門 ', req_id: 'R-add' });
  ok(add.ok && items(pid).length === 13 && item(pid, id).area === '示範包廂' && item(pid, id).name === '示範拉門', '[加] 加一項（自己打的區域、頭尾空白去掉）', add);
  const addDup = P('engHvItemSave', { id, project_id: pid, area: '示範包廂', name: '示範拉門', req_id: 'R-add' });
  ok(addDup.ok && addDup.data.dup === true && items(pid).length === 13, '[加] 重送同一筆：不重複', addDup);
  rej('[加] 重送但改了名稱（第一次的回應遺失、使用者改了字再按）', 'engHvItemSave', { id, project_id: pid, area: '示範包廂', name: '示範滑門', req_id: 'R-add' }, 'conflict');
  const addOther = rej('[加] 重送但改了區域', 'engHvItemSave', { id, project_id: pid, area: '吧台', name: '示範拉門', req_id: 'R-add' }, 'conflict');
  ok(addOther.current && addOther.current.handover.items.some((x) => x.id === id && x.name === '示範拉門'), '[加] 回現況，看得到第一次存進去的那一項', addOther);
  rej('[加] 名稱超過 40 字', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: '長'.repeat(41) }, 'bad_request');
  rej('[加] 區域超過 20 字', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '長'.repeat(21), name: '示範' }, 'bad_request');
  rej('[加] 名稱只有空白', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: '   ' }, 'bad_request');

  const v1 = item(pid, id).ver;
  const ed = P('engHvItemSave', { id, project_id: pid, area: '廚房', name: '示範拉門（改）', ver: v1, req_id: 'R-edit' });
  ok(ed.ok && item(pid, id).area === '廚房' && item(pid, id).name === '示範拉門（改）' && items(pid).length === 13, '[改] 改區域與名稱', ed);
  const edDup = P('engHvItemSave', { id, project_id: pid, area: '廚房', name: '示範拉門（改）', ver: v1, req_id: 'R-edit' });
  ok(edDup.ok && edDup.data.dup === true && item(pid, id).ver === ed.data.ver, '[改] 重送（同人、同 req_id、同內容）：回成功、版本不再加', edDup);
  rej('[改] 同 req_id 但改了字再按（舊版本）', 'engHvItemSave', { id, project_id: pid, area: '廚房', name: '另一個名字', ver: v1, req_id: 'R-edit' }, 'conflict');
  const two = rej('[兩人同時改] 第二個人拿舊版本存', 'engHvItemSave', { id, project_id: pid, area: '吧台', name: '蓋掉別人', ver: v1, req_id: 'R-eng2' }, 'conflict', 'eng2');
  ok(two.current && two.current.handover.items.find((x) => x.id === id).name === '示範拉門（改）', '[兩人同時改] 回現況，前一個人的修改還在', two);
  rej('[兩人同時改] 拿舊版本刪', 'engHvItemVoid', { id, ver: v1, req_id: 'R-eng2-del' }, 'conflict', 'eng2');
  rej('[刪] 上次做的是修改、同一個 req_id 拿來刪（舊版本）不能回成功', 'engHvItemVoid', { id, ver: v1, req_id: 'R-edit' }, 'conflict');

  const v2 = item(pid, id).ver;
  const del = P('engHvItemVoid', { id, ver: v2, req_id: 'R-del' });
  ok(del.ok && !item(pid, id) && items(pid).length === 12, '[刪] 刪掉一項', del);
  const delDup = P('engHvItemVoid', { id, ver: v2, req_id: 'R-del' });
  ok(delDup.ok && delDup.data.dup === true && items(pid).length === 12, '[刪] 重送：回成功、不再動', delDup);
  rej('[刪] 別人拿同一個 req_id 再刪', 'engHvItemVoid', { id, ver: v2, req_id: 'R-del' }, 'not_found', 'eng2');
  rej('[改] 已刪掉的項目', 'engHvItemSave', { id, project_id: pid, area: '吧台', name: '復活', ver: v2 + 1 }, 'not_found');
  ok(logs('engHvItemSave').length === 2 && logs('engHvItemVoid').length === 1, '[紀錄] 加、改、刪各一筆操作紀錄（重送與被擋的不記）', [logs('engHvItemSave').length, logs('engHvItemVoid').length]);

  // 已拍照確認過的可以刪（畫面另有確認文字）
  const a = items(pid)[0];
  P('engHvItemCheck', { id: a.id, ver: a.ver, result: 'ok', photos: [t.w.upload('eng1')] });
  const delOk = P('engHvItemVoid', { id: a.id, ver: item(pid, a.id).ver, req_id: 'R-del-ok' });
  ok(delOk.ok && items(pid).length === 11, '[刪] 已拍照確認的項目可以刪', delOk);
}

// ════════ 2. 有未結案缺失不能刪 ════════
{
  const t = fresh();
  const { P, rej, item } = t;
  const pid = t.mkProj();
  const it = t.start(pid)[1];
  const bad = P('engHvItemCheck', { id: it.id, ver: it.ver, result: 'bad', photos: [t.w.upload('eng1')], defect: { text: '示範刮痕', vendor: '示範玻璃行', due: '2027-01-08' } });
  const df = bad.data.project.handover.defects[0];
  const r1 = rej('[缺失待修] 不能刪', 'engHvItemVoid', { id: it.id, ver: item(pid, it.id).ver }, 'has_open_defect');
  ok(r1.message === '這一項還有缺失沒處理完，要先把缺失複查通過，才能刪掉。', '[缺失待修] 白話訊息', r1.message);
  const fx = P('engDefectFix', { id: df.id, ver: df.ver, fixed_on: '2026-12-24' });
  rej('[缺失等複查] 不能刪', 'engHvItemVoid', { id: it.id, ver: item(pid, it.id).ver }, 'has_open_defect');
  P('engDefectRecheck', { id: df.id, ver: fx.data.project.handover.defects[0].ver, pass: true });
  const del = P('engHvItemVoid', { id: it.id, ver: item(pid, it.id).ver });
  ok(del.ok && !item(pid, it.id), '[缺失複查通過] 可以刪', del);
}

// ════════ 3. 點交這一站已標完成：不能加、改、刪 ════════
{
  const t = fresh();
  const { P, rej, items, item, get } = t;
  const pid = t.mkProj();
  t.start(pid).forEach((x) => {
    const r = P('engHvItemCheck', { id: x.id, ver: x.ver, result: 'ok', photos: [t.w.upload('eng1')] });
    if (!r.ok) throw new Error(J(r));
  });
  // 全部確認完、還沒標完成：仍可以加
  const idX = nid('EH');
  ok(P('engHvItemSave', { id: idX, project_id: pid, area: '吧台', name: '示範插座' }).ok && get(pid).handover.state === 'doing', '[全部確認完未標完成] 可以加一項（點交回到進行中）');
  P('engHvItemCheck', { id: idX, ver: item(pid, idX).ver, result: 'ok', photos: [t.w.upload('eng1')] });
  const done = P('engStationDone', { project_id: pid, idx: 5, done: '2026-12-24', reason: '', ver: get(pid).ver });
  ok(done.ok, '[前置] 點交這一站標完成', done);
  const one = items(pid)[0];
  const a = rej('[已完成] 不能加', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: '示範' }, 'station_done');
  const e = rej('[已完成] 不能改', 'engHvItemSave', { id: one.id, project_id: pid, area: '吧台', name: '示範', ver: one.ver, req_id: 'R-locked' }, 'station_done');
  const d = rej('[已完成] 不能刪', 'engHvItemVoid', { id: one.id, ver: one.ver }, 'station_done');
  ok(/取消完成/.test(a.message) && e.message === '點交這一站已經標完成，要先到「進度」取消完成才能改' && d.message === e.message, '[已完成] 白話訊息', [a.message, e.message, d.message]);
  const undo = P('engStationDone', { project_id: pid, idx: 5, done: '', ver: get(pid).ver });
  ok(undo.ok && P('engHvItemVoid', { id: one.id, ver: one.ver }).ok, '[取消完成後] 又可以刪', undo);
  // 刪到 0 項還能加回來
  items(pid).forEach((x) => { const r = P('engHvItemVoid', { id: x.id, ver: x.ver }); if (!r.ok) throw new Error(J(r)); });
  ok(items(pid).length === 0 && get(pid).handover.state === 'doing', '[刪到 0 項] 點交狀態是進行中（不會自己變成完成）', get(pid).handover.state);
  ok(P('engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: '示範' }).ok && items(pid).length === 1, '[刪到 0 項] 還能加一項');
}

// ════════ 4. 預設點交清單 ════════
{
  const t = fresh();
  const { P, rej, tpl, logs } = t;
  const g0 = P('engHvTplGet', {});
  ok(g0.ok && g0.data.ver === 'hv-v1' && J(keys(g0.data.items)) === J(DEFAULT12), '[預設] 沒存過＝原本 12 項、順序不變、版本 hv-v1', g0);
  ok(J(keys(P('engMe', {}).data.hvList)) === J(DEFAULT12), '[預設] engMe.hvList 一樣');

  const before = t.mkProj();
  t.start(before);

  const list0 = g0.data.items;
  const added = list0.concat([{ area: ' 示範包廂 ', name: ' 示範拉門 ' }]);
  const s1 = P('engHvTplSave', { items: added, expected_ver: 'hv-v1', req_id: 'R-t1' });
  ok(s1.ok && s1.data.ver === 'hv-v2' && tpl().items.length === 13 && keys(tpl().items)[12] === '示範包廂|示範拉門', '[加] 加一項', s1);
  const edited = tpl().items.map((x, i) => (i === 0 ? { area: '外觀', name: '示範招牌（改）' } : x));
  ok(P('engHvTplSave', { items: edited, expected_ver: 'hv-v2', req_id: 'R-t2' }).ok && keys(tpl().items)[0] === '外觀|示範招牌（改）', '[改] 改第一項');
  const moved = tpl().items.slice();
  const tmp = moved[0]; moved[0] = moved[1]; moved[1] = tmp;
  ok(P('engHvTplSave', { items: moved, expected_ver: 'hv-v3', req_id: 'R-t3' }).ok && keys(tpl().items)[0] === '外觀|大門與玻璃' && keys(tpl().items)[1] === '外觀|示範招牌（改）', '[調順序] 第一、二項對調');
  const removed = tpl().items.filter((x) => x.name !== '冷氣與送風');
  const s4 = P('engHvTplSave', { items: removed, expected_ver: 'hv-v4', req_id: 'R-t4' });
  ok(s4.ok && s4.data.ver === 'hv-v5' && tpl().items.length === 12 && !keys(tpl().items).includes('空調|冷氣與送風'), '[刪] 刪一項', s4);
  ok(logs('engHvTplSave').length === 4, '[紀錄] 每次存檔一筆操作紀錄', logs('engHvTplSave').length);
  ok(/12 項/.test(String(logs('engHvTplSave')[3][5])) && /hv-v5/.test(String(logs('engHvTplSave')[3][5])), '[紀錄] 寫項數與版本', logs('engHvTplSave')[3]);

  // 重送、兩人同時改
  const dup = P('engHvTplSave', { items: removed, expected_ver: 'hv-v4', req_id: 'R-t4' });
  ok(dup.ok && dup.data.dup === true && dup.data.ver === 'hv-v5' && logs('engHvTplSave').length === 4, '[重送] 同人同 req_id 同內容：回現況、不重寫', dup);
  const c1 = rej('[兩人同時改] 第二個人拿舊版本存', 'engHvTplSave', { items: [{ area: '吧台', name: '蓋掉別人' }], expected_ver: 'hv-v4', req_id: 'R-eng2' }, 'conflict', 'eng2');
  ok(c1.message === '清單剛被別人改過，已更新成最新的' && c1.current.ver === 'hv-v5' && c1.current.items.length === 12 && tpl().items.length === 12, '[兩人同時改] 回現況，別人的修改沒被蓋掉', c1);
  rej('[重送] 別人拿同一個 req_id', 'engHvTplSave', { items: removed, expected_ver: 'hv-v4', req_id: 'R-t4' }, 'conflict', 'eng2');
  rej('[重送] 同 req_id 但內容不同', 'engHvTplSave', { items: added, expected_ver: 'hv-v4', req_id: 'R-t4' }, 'conflict');
  rej('[版本] 沒帶 expected_ver', 'engHvTplSave', { items: removed }, 'conflict');

  // 數量與長度
  const one = { area: '吧台', name: '示範' };
  rej('[0 項]', 'engHvTplSave', { items: [], expected_ver: 'hv-v5' }, 'bad_request');
  rej('[沒帶 items]（不可當成還原預設）', 'engHvTplSave', { expected_ver: 'hv-v5' }, 'bad_request');
  rej('[101 項]', 'engHvTplSave', { items: Array.from({ length: 101 }, () => one), expected_ver: 'hv-v5' }, 'bad_request');
  rej('[區域 21 字]', 'engHvTplSave', { items: [{ area: '長'.repeat(21), name: '示範' }], expected_ver: 'hv-v5' }, 'bad_request');
  rej('[名稱 41 字]', 'engHvTplSave', { items: [{ area: '吧台', name: '長'.repeat(41) }], expected_ver: 'hv-v5' }, 'bad_request');
  rej('[區域空白]', 'engHvTplSave', { items: [{ area: '  ', name: '示範' }], expected_ver: 'hv-v5' }, 'bad_request');
  rej('[名稱空]', 'engHvTplSave', { items: [{ area: '吧台' }], expected_ver: 'hv-v5' }, 'bad_request');
  rej('[項目不是物件]', 'engHvTplSave', { items: [null], expected_ver: 'hv-v5' }, 'bad_request');

  // 既有的店不變、新開始的店用新清單
  ok(t.items(before).length === 12 && J(keys(t.items(before))) === J(DEFAULT12), '[已開始的店] 項目數與內容都不變', keys(t.items(before)));
  ok(J(keys(P('engMe', {}).data.hvList)) === J(keys(tpl().items)), '[先看點交清單] engMe.hvList＝目前的預設清單');
  const after = t.mkProj();
  ok(J(keys(t.start(after))) === J(keys(tpl().items)), '[新開始點交的店] 用新清單、順序一樣', keys(t.items(after)));

  // 邊界：100 項、20／40 字、數字字串、1 項
  const max = Array.from({ length: 100 }, (_, i) => ({ area: '長'.repeat(20), name: '名'.repeat(37) + String(100 + i) }));
  const s100 = P('engHvTplSave', { items: max, expected_ver: 'hv-v5', req_id: 'R-t5' });
  ok(s100.ok && tpl().items.length === 100 && J(tpl().items) === J(max), '[100 項、20／40 字] 可以存、讀回一樣', s100);
  ok(P('engHvTplSave', { items: [{ area: '"引號"\\斜線', name: '0900' }], expected_ver: 'hv-v6', req_id: 'R-t6' }).ok && J(tpl().items) === J([{ area: '"引號"\\斜線', name: '0900' }]), '[1 項、引號、全數字] 存進去讀回一字不差', tpl());
  ok(t.w.app.sheets.eng_settings._rows().filter((r) => /hv_tpl/.test(String(r[0]))).length === 1, '[存法] 整份放在 eng_settings 一列（不另開分頁）');
  ok(Array.from(t.w.sb.ENG_SHEET_ORDER).includes('eng_settings') && !Object.keys(t.w.app.sheets).some((k) => /hv_tpl/.test(k)), '[備份] 在原本就有備份的 eng_settings；沒有新分頁（部署後不用重新初始化）');
  const again = t.w.post('engSetup', {}, t.w.admin);
  ok(again.ok && tpl().items.length === 1, '[engSetup 重按] 不覆蓋改過的預設清單', again);
}

// ════════ 5. 沒有權限：營運部、財務部、營＋財、沒開權限的同仁、別部門、沒登入 ════════
{
  const t = fresh();
  const { rej, P } = t;
  const pid = t.mkProj();
  const it = t.start(pid)[0];
  const calls = [
    ['engHvTplGet', {}], ['engHvTplSave', { items: [{ area: '吧台', name: '示範' }], expected_ver: 'hv-v1' }],
    ['engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: '示範' }],
    ['engHvItemSave', { id: it.id, project_id: pid, area: '吧台', name: '示範', ver: it.ver }],
    ['engHvItemVoid', { id: it.id, ver: it.ver }],
    ['engHvItemCheck', { id: it.id, ver: it.ver, result: 'ok', photos: ['x'] }],
    ['engHvStart', { project_id: pid, ver: 1 }]
  ];
  for (const who of ['ops', 'fin', 'both', 'plain', 'other']) {
    for (const [a, p] of calls) rej('[權限] ' + who + ' 直接呼叫 ' + a, a, p, 'forbidden', who);
  }
  for (const [a, p] of calls) rej('[權限] 沒登入呼叫 ' + a, a, p, 'unauthorized', '');
  ok(P('engHvTplGet', {}, 'admin').ok && P('engHvTplGet', {}, 'eng2').ok, '[權限] 工程部與系統管理者可以讀');
}

// ════════ 6. 單店點交項目最多 100 項 ════════
{
  const t = fresh();
  const { P, rej, items, item, get } = t;
  const pid = t.mkProj();
  const st99 = P('engHvStart', { project_id: pid, ver: get(pid).ver, items: Array.from({ length: 99 }, (_, i) => ({ area: '示範區', name: '示範項' + (i + 1) })) });
  ok(st99.ok && items(pid).length === 99, '[前置] 開始點交 99 項', st99);
  const id100 = nid('EH');
  ok(P('engHvItemSave', { id: id100, project_id: pid, area: '示範區', name: '示範第一百項' }).ok && items(pid).length === 100, '[上限] 第 100 項可以加');
  const full = rej('[上限] 第 101 項被拒', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '示範區', name: '示範第一百零一項' }, 'bad_request');
  ok(full.message === '點交項目最多 100 項，要先刪掉不用的才能再加', '[上限] 白話訊息', full.message);
  const dup = P('engHvItemSave', { id: id100, project_id: pid, area: '示範區', name: '示範第一百項' });
  ok(dup.ok && dup.data.dup === true && items(pid).length === 100, '[上限] 滿了之後，第 100 項的斷線重送仍回成功', dup);
  const ed = P('engHvItemSave', { id: id100, project_id: pid, area: '示範區', name: '示範改名', ver: item(pid, id100).ver });
  ok(ed.ok && item(pid, id100).name === '示範改名', '[上限] 滿了還是可以改', ed);
  ok(P('engHvItemVoid', { id: id100, ver: item(pid, id100).ver }).ok && P('engHvItemSave', { id: nid('EH'), project_id: pid, area: '示範區', name: '示範補一項' }).ok && items(pid).length === 100, '[上限] 刪掉一項（作廢的不算）就能再加');
}

// ════════ 7. 區域／名稱：看不見的字、不是字串 ════════
{
  const t = fresh();
  const { P, rej, items, item, tpl } = t;
  const pid = t.mkProj();
  t.start(pid);
  const BLANKS = [['零寬空白 U+200B', '\u200b'], ['零寬不連字 U+200C', '\u200c'], ['零寬連字 U+200D', '\u200d'], ['BOM U+FEFF', '\ufeff'], ['全形空白', '\u3000'], ['字詞連接 U+2060', '\u2060']];
  for (const [label, ch] of BLANKS) {
    rej('[' + label + '] 單店名稱只有它', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: ch + ' ' + ch }, 'bad_request');
    rej('[' + label + '] 單店區域只有它', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: ch, name: '示範' }, 'bad_request');
    rej('[' + label + '] 預設清單名稱只有它', 'engHvTplSave', { items: [{ area: '吧台', name: ch }], expected_ver: 'hv-v1' }, 'bad_request');
    rej('[' + label + '] 預設清單區域只有它', 'engHvTplSave', { items: [{ area: ch, name: '示範' }], expected_ver: 'hv-v1' }, 'bad_request');
  }
  const BAD = [['物件', { a: 1 }], ['陣列', ['示範']], ['數字', 12], ['布林', true], ['null', null]];
  for (const [label, v] of BAD) {
    rej('[名稱是' + label + '] 單店', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: '吧台', name: v }, 'bad_request');
    rej('[區域是' + label + '] 單店', 'engHvItemSave', { id: nid('EH'), project_id: pid, area: v, name: '示範' }, 'bad_request');
    rej('[名稱是' + label + '] 預設清單', 'engHvTplSave', { items: [{ area: '吧台', name: v }], expected_ver: 'hv-v1' }, 'bad_request');
    rej('[區域是' + label + '] 預設清單', 'engHvTplSave', { items: [{ area: v, name: '示範' }], expected_ver: 'hv-v1' }, 'bad_request');
  }
  const other = t.mkProj();
  rej('[開始點交帶 items] 名稱是物件', 'engHvStart', { project_id: other, ver: t.get(other).ver, items: [{ area: '吧台', name: {} }] }, 'bad_request');
  const id = nid('EH');
  const add = P('engHvItemSave', { id, project_id: pid, area: '\u200b\u3000示範區\ufeff', name: '\u200d 示範\u200d拉門 \u200b' });
  ok(add.ok && item(pid, id).area === '示範區' && item(pid, id).name === '示範\u200d拉門', '[頭尾的看不見字] 去掉後才存，中間的留著', item(pid, id));
  ok(P('engHvTplSave', { items: [{ area: '\ufeff吧台\u200b', name: '\u3000示範\u200c' }], expected_ver: 'hv-v1' }).ok && J(tpl().items) === J([{ area: '吧台', name: '示範' }]), '[預設清單] 一樣去掉頭尾', tpl());
  ok(items(pid).length === 13, '[被擋的都沒有多加]', items(pid).length);
}

// ════════ 8. req_id 與整格長度的保護 ════════
{
  const t = fresh();
  const { P, rej, tpl } = t;
  const list = [{ area: '吧台', name: '示範' }];
  const long = rej('[req_id 81 字] 被拒', 'engHvTplSave', { items: list, expected_ver: 'hv-v1', req_id: 'R'.repeat(81) }, 'bad_request');
  ok(/重新整理/.test(long.message), '[req_id 過長] 白話訊息', long.message);
  rej('[req_id 十萬字] 被拒', 'engHvTplSave', { items: list, expected_ver: 'hv-v1', req_id: 'R'.repeat(100000) }, 'bad_request');
  ok(P('engHvTplSave', { items: list, expected_ver: 'hv-v1', req_id: 'R'.repeat(80) }).ok && tpl().ver === 'hv-v2', '[req_id 80 字] 可以存');
  // 正常輸入碰不到 40000 字，把上限調小驗這道保護
  const keep = t.w.sb.ENG_SETTING_CHUNK;
  ok(keep === 40000, '[整格上限] 40000', keep);
  t.w.sb.ENG_SETTING_CHUNK = 50;
  const big = rej('[序列化超過上限] 不存', 'engHvTplSave', { items: list, expected_ver: 'hv-v2', req_id: 'R-big' }, 'bad_request');
  ok(/太長/.test(big.message), '[整格上限] 白話訊息', big.message);
  t.w.sb.ENG_SETTING_CHUNK = keep;
}

// ════════ 9. 存的預設清單壞掉：退回內建 12 項，開始點交／存檔時記一筆 ════════
{
  const t = fresh();
  const { P, tpl, logs } = t;
  ok(P('engHvTplSave', { items: [{ area: '吧台', name: '示範' }], expected_ver: 'hv-v1' }).ok, '[前置] 存一次');
  const sh = t.w.app.sheets.eng_settings;
  const row = sh._data.find((r) => /hv_tpl/.test(String(r[0])));
  row[1] = '{"ver":"hv-v2","items":[{"area":"吧'; // 截斷的壞資料
  ok(J(keys(tpl().items)) === J(DEFAULT12) && J(keys(P('engMe', {}).data.hvList)) === J(DEFAULT12), '[壞資料] 讀到的是內建 12 項');
  ok(logs('engHvTplBad').length === 0, '[壞資料] 純讀取不寫紀錄', logs('engHvTplBad').length);
  const pid = t.mkProj();
  ok(J(keys(t.start(pid))) === J(DEFAULT12) && logs('engHvTplBad').length === 1, '[壞資料] 開始點交用內建 12 項，記一筆', logs('engHvTplBad'));
  ok(P('engHvTplSave', { items: [{ area: '吧台', name: '示範' }], expected_ver: 'hv-v1' }).ok && logs('engHvTplBad').length === 2, '[壞資料] 存檔蓋掉時記一筆', logs('engHvTplBad').length);
  const after = t.mkProj();
  ok(t.start(after).length === 1 && logs('engHvTplBad').length === 2, '[修好後] 不再記', logs('engHvTplBad').length);
}

// ════════ 10. 新增重送：內容相同才算重送（全是數字的內容也認得出來；編輯過的不能被重送蓋回去） ════════
{
  const t = fresh();
  const { P, rej, items, item } = t;
  const pid = t.mkProj();
  t.start(pid);
  const id = nid('EH');
  ok(P('engHvItemSave', { id, project_id: pid, area: '0900', name: '0012', req_id: 'R-num' }).ok, '[前置] 加一項全是數字的');
  const dup = P('engHvItemSave', { id, project_id: pid, area: ' 0900 ', name: '0012\u3000', req_id: 'R-num' });
  ok(dup.ok && dup.data.dup === true && items(pid).length === 13, '[加] 原樣重送（頭尾空白不算改）仍算重送', dup);
  ok(P('engHvItemSave', { id, project_id: pid, area: '吧台', name: '示範別人改的', ver: item(pid, id).ver, req_id: 'R-num-edit' }, 'eng2').ok, '[前置] 另一個人改了這一項');
  rej('[加] 別人改過之後，原本那次新增重送', 'engHvItemSave', { id, project_id: pid, area: '0900', name: '0012', req_id: 'R-num' }, 'conflict');
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
