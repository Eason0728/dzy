// node test/eng-fee-unit-change.mock.test.mjs —— 工程部門 B1：新店專案改對應門市後，已列入對帳單的費用要跟著歸到正確的店（docs/eng/spec-batch2.md 4.2「專案改對應門市」）
// 全部走公開動作（doPost）：專案、費用、簽回、產生、改專案、確認。每個被拒的情境都比對 eng_* 全部分頁前後相同。
// 另含 R3：試用期留下的「這個月做過了」記號，開始正式使用後不能害正式的第一份上月對帳單漏產生。
// ⚠ dzy 是公開 repo：全部假資料、假價格；斷言只印代號（甲、乙店）不印店名。
'use strict';

import crypto from 'node:crypto';
import { buildWorld } from './eng-world.mjs';

let passed = 0, failed = 0;
const J = (x) => JSON.stringify(x);
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + J(extra).slice(0, 1500) : '')); }
}
const eq = (got, want, label) => ok(J(got) === J(want), label, { got, want });
const line = (price) => ({ name: '示範工資', unit: '式', qty: 1, price });
const PLANS = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29'];

/** 跑一個情境：中途丟例外算失敗、其他情境照跑（在修改前的主線上跑也看得到全貌） */
function scene(fn) { try { fn(); } catch (e) { ok(false, '情境中斷：' + (e && e.message)); } }

/** 每個情境一個全新的世界（今天 2026-12-24）；noFee＝不初始化加盟店費用 */
function mk(tag, opt) {
  const w = buildWorld(), sb = w.sb;
  const P = (a, p, who) => w.post(a, p || {}, who ? w.T(who) : w.admin);
  const row = (t, id) => sb.engStore_().all(t).find((o) => o.id === id);
  const snap = () => J(Object.keys(w.app.sheets).filter((n) => /^eng_/.test(n)).sort().map((n) => [n, w.app.sheets[n]._rows()]));
  let n = 0, fs = 0;
  const ID = (pre) => { n++; return pre + '-MJB1' + String(n).padStart(2, '0') + '-' + String(n).padStart(4, '0'); };
  const must = (r) => { if (!r.ok) throw new Error(tag + ' ' + J(r)); return r; };
  const up = () => {
    fs++;
    const hex = crypto.createHash('sha256').update('b1' + tag + fs).digest('hex'), actor = sb.engEnter_(w.admin, 'edit').actor;
    const r = must(sb.engFileRegister_(actor, { kind: 'doc', mime: 'application/pdf', bytes: 4000 + fs, sha256: hex, name: 'x' }));
    must(sb.engFileCommit_(r.id, { bytes: 4000 + fs, sha256: hex }));
    return r.id;
  };
  must(P('engSetup'));
  if (!(opt && opt.noFee)) must(P('engExtSetup', { feature: 'fee' }));
  const [A, B, C] = P('engExtMe').data.sites.filter((s) => s.kind === 'store').map((s) => s.site);
  w.setToday('2026-12-24');
  /** 建專案（unit＝'U:代號' 或空）；回 site 鍵 'P:…' */
  const proj = (unit) => {
    const id = ID('EP');
    must(P('engProjectCreate', { id, store_name: '示範新店', brand: 'mzt', kind: '加盟店', budget: 1000000, unit: unit ? unit.slice(2) : '', owner: { name: '示範加盟主', phone: '0900-000-009' }, plans: PLANS, use_tpl: false }));
    return 'P:' + id;
  };
  /** 開一筆費用並簽回；回費用編號 */
  const fee = (site, price, on) => {
    const id = ID('EF');
    must(P('engFeeSave', { id, site, title: '示範費用', fee_on: on || '2026-11-07', lines: [line(price)] }));
    must(P('engFeeSign', { id, ver: 1, req_id: 'rs-' + id, signed_on: '2026-12-01', files: [up()] }));
    return id;
  };
  const gen = (month, site) => { w.clock.ms += 60000; return must(P('engStmtGenerate', Object.assign({ month }, site ? { site_key: site } : {}))).data; };
  const pver = (site) => row('eng_projects', site.slice(2)).ver;
  const bind = (site, unit, extra, who) => { w.clock.ms += 60000; return P('engProjectSave', Object.assign({ id: site.slice(2), ver: pver(site), req_id: 'rq-bind-' + (++n), unit: unit ? unit.slice(2) : '' }, extra || {}), who); };
  const confirm = (sid) => P('engStmtConfirm', { id: sid, ver: row('eng_stmts', sid).ver, req_id: 'rq-c-' + (++n) });
  /** 有效對帳單 [[店, 月份, 狀態, 合計, 費用編號]] */
  const live = () => { const st = sb.engStore_(); return st.vis('eng_stmts').filter((s) => s.state !== 'void').map((s) => [sb.engExtSiteKey_(st, s.site_key), s.month, s.state, s.total, s.fee_ids]).sort((a, b) => (J(a) < J(b) ? -1 : 1)); };
  /** 全域不變量：每張有效單的每筆費用都指著它、歸戶鍵一致、合計＝費用相加、一筆費用只在一張、同店同月一張；作廢的單沒有費用指著 */
  const inv = (label) => {
    const st = sb.engStore_(), bad = [], per = {}, seen = {}, stmts = st.vis('eng_stmts'), fees = st.vis('eng_fees');
    stmts.filter((s) => s.state !== 'void').forEach((s) => {
      const k = sb.engExtSiteKey_(st, s.site_key); per[k + '|' + s.month] = (per[k + '|' + s.month] || 0) + 1;
      let sum = 0;
      s.fee_ids.forEach((fid) => {
        const f = fees.find((x) => x.id === fid);
        if (seen[fid]) bad.push('費用在兩張單 ' + fid); seen[fid] = 1;
        if (!f || f.stmt_id !== s.id) { bad.push('費用沒指回 ' + fid); return; }
        if (sb.engExtSiteKey_(st, f.site) !== k) bad.push('費用歸戶與單不同 ' + fid);
        sum += f.total;
      });
      if (sum !== s.total) bad.push('合計不符 ' + s.id);
    });
    Object.keys(per).forEach((k) => { if (per[k] > 1) bad.push('同店同月 ' + per[k] + ' 張'); });
    fees.forEach((f) => { if (f.stmt_id && !seen[f.id]) bad.push('費用指著無效的單 ' + f.id); });
    ok(bad.length === 0, label + '：帳目不變量（歸戶一致、合計相符、同店同月一張）', bad);
  };
  /** 被拒：錯誤碼要對、eng_* 全部分頁前後相同 */
  const rej = (label, fn, error) => {
    const s0 = snap(), r = fn();
    ok(r && r.ok === false && r.error === error, label + ' → ' + error, r);
    ok(snap() === s0, label + '：全表快照前後相同（一格都沒寫）');
    return r;
  };
  return { w, sb, P, row, snap, ID, up, must, proj, fee, gen, bind, confirm, live, inv, rej, A, B, C, pver };
}

// ════════════════════════════════════════════════════════════════════
// 1. 重現（Codex B1）：專案對應甲店 → 費用掛專案、簽回 → 產生草稿 → 專案改成乙店 → 甲店那張不能再收這筆錢
// ════════════════════════════════════════════════════════════════════
scene(() => {
  const x = mk('repro'), p = x.proj(x.A);
  const f1 = x.fee(p, 100);
  const s1 = x.gen('2026-11').created[0].id;
  eq(x.live(), [[x.A, '2026-11', 'draft', 100, [f1]]], '[B1 重現] 前置：甲店 11 月草稿 100 元');
  ok(x.bind(p, x.B).ok, '[B1 重現] 專案改成乙店（還是草稿，可以改）');
  const f2 = x.fee(x.B, 200);
  x.gen('2026-11');
  const c = x.confirm(s1);
  ok(c.ok === false, '[B1 重現] 甲店那張原草稿不能再確認', { ok: c.ok, state: c.data && c.data.stmt && c.data.stmt.state, total: c.data && c.data.stmt && c.data.stmt.total });
  const by = {}; x.live().forEach((s) => { by[s[0]] = (by[s[0]] || 0) + s[3]; });
  eq([by[x.A] || 0, by[x.B] || 0], [0, 300], '[B1 重現] 甲店應列 0、乙店應列 300');
  eq(x.live(), [[x.B, '2026-11', 'draft', 300, [f1, f2]]], '[B1 重現] 只有一張有效單：乙店 300 元、兩筆');
  x.inv('[B1 重現]');
});

// ════════════════════════════════════════════════════════════════════
// 2. 手算對照（規格 4.2 表 M1～M7）：草稿當場搬到正確的店；總和不變
// ════════════════════════════════════════════════════════════════════
scene(() => { // M1：甲店草稿只有專案的 100 → 改乙店 → 甲草稿自動作廢、乙開新草稿 100
  const x = mk('m1'), p = x.proj(x.A), f1 = x.fee(p, 100), s1 = x.gen('2026-11').created[0].id;
  const r = x.bind(p, x.B);
  const nid = x.row('eng_fees', f1).stmt_id;
  ok(r.ok && J(r.data.feeMoves) === J([{ month: '2026-11', feeN: 1, total: 100, from: s1, to: nid }]) && nid && nid !== s1, '[M1] 改門市當下就搬（回傳寫明從哪張到哪張）', r.data && r.data.feeMoves);
  eq(x.live(), [[x.B, '2026-11', 'draft', 100, [f1]]], '[M1] 甲 0、乙 100');
  const v = x.row('eng_stmts', s1);
  ok(v.state === 'void' && /^專案改對應門市，費用改歸到「.+」$/.test(v.void_reason) && J(v.fee_ids) === J([f1]) && v.snap.length === 0, '[M1] 甲店那張自動作廢、原因寫清楚、清單留著當歷史', v);
  ok(x.confirm(s1).error === 'bad_state' && x.confirm(nid).ok, '[M1] 作廢的那張不能確認；乙店那張可以');
  x.inv('[M1]');
});
scene(() => { // M2：甲店草稿＝專案 100＋甲店自己 50
  const x = mk('m2'), p = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(x.A, 50, '2026-11-08'), s1 = x.gen('2026-11').created[0].id;
  eq(x.live(), [[x.A, '2026-11', 'draft', 150, [f1, f2]]], '[M2] 前置：甲店草稿 150');
  x.must(x.bind(p, x.B));
  eq(x.live(), [[x.B, '2026-11', 'draft', 100, [f1]], [x.A, '2026-11', 'draft', 50, [f2]]].sort((a, b) => (J(a) < J(b) ? -1 : 1)), '[M2] 甲 50、乙 100（總和 150 不變）');
  ok(x.row('eng_stmts', s1).state === 'draft' && x.confirm(s1).ok && x.row('eng_stmts', s1).total === 50, '[M2] 甲店原草稿留著、照 50 元確認');
  x.inv('[M2]');
});
scene(() => { // M3：乙店已有草稿 200 → 補進同一張；乙店另一筆還沒列入的費用不會被順便收進去
  const x = mk('m3'), p = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(x.B, 200, '2026-11-08');
  const sb1 = x.gen('2026-11').created.find((s) => s.siteKey === x.B).id;
  const later = x.fee(x.B, 999, '2026-11-09');
  x.must(x.bind(p, x.B));
  eq(x.live(), [[x.B, '2026-11', 'draft', 300, [f2, f1]]], '[M3] 甲 0、乙 300（同一張草稿）');
  ok(x.row('eng_fees', f1).stmt_id === sb1 && x.row('eng_fees', later).stmt_id === '', '[M3] 補進乙店原本那張；只搬專案的費用，乙店別的費用沒被順便收進去');
  x.inv('[M3]');
});
scene(() => { // M4：乙店同月已確認 → 乙店那張不動；費用先留著，下個月列入
  const x = mk('m4'), p = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(x.A, 50, '2026-11-08'); x.fee(x.B, 200, '2026-11-08');
  const sbb = x.gen('2026-11').created.find((s) => s.siteKey === x.B).id;
  x.must(x.confirm(sbb));
  const before = J(x.row('eng_stmts', sbb)), r = x.bind(p, x.B);
  ok(r.ok && r.data.feeMoves.length === 1 && r.data.feeMoves[0].to === '' && x.row('eng_fees', f1).stmt_id === '' && x.row('eng_fees', f1).state === 'signed', '[M4] 費用離開甲店草稿、先留著（回傳 to 空）', r.data && r.data.feeMoves);
  ok(J(x.row('eng_stmts', sbb)) === before, '[M4] 乙店已確認那張逐欄不變');
  eq(x.live().map((s) => [s[0], s[3]]).sort(), [[x.A, 50], [x.B, 200]].sort(), '[M4] 11 月：甲 50、乙 200');
  x.w.setToday('2027-01-05'); x.gen('2026-12');
  eq(x.live().filter((s) => s[1] === '2026-12'), [[x.B, '2026-12', 'draft', 100, [f1]]], '[M4] 產生 12 月 → 這 100 元列進乙店 12 月');
  void f2; x.inv('[M4]');
});
scene(() => { // M5：已確認／已付款 → 擋下、一格都不寫（同次送的店名也不存）；照訊息處理完就能改
  const x = mk('m5'), p = x.proj(x.A), f1 = x.fee(p, 100), s1 = x.gen('2026-11').created[0].id;
  x.must(x.confirm(s1));
  const r = x.rej('[M5] 已確認 → 改乙店', () => x.bind(p, x.B, { store_name: '示範改名店' }), 'stmt_locked');
  ok(r.message.indexOf(s1) !== -1 && /2026 年 11 月第 1 版（已確認/.test(r.message) && r.message.indexOf(x.row('eng_stmts', s1).site_name) !== -1 && /作廢這張對帳單|把這張對帳單作廢/.test(r.message) && !/撤回付款/.test(r.message) && r.field === 'unit' && r.hits.length === 1 && r.hits[0].id === s1, '[M5] 訊息寫清楚：哪家店、哪個月、第幾版、單號、要先作廢', r);
  x.rej('[M5] 已確認 → 清空門市', () => x.bind(p, ''), 'stmt_locked');
  ok(x.P('engProjectSave', { id: p.slice(2), ver: x.pver(p), store_name: '示範改名店' }).ok && x.bind(p, x.A).ok, '[M5] 不改門市（或送一樣的門市）照常能存');
  x.must(x.P('engStmtPay', { id: s1, ver: x.row('eng_stmts', s1).ver, req_id: 'rq-pay', paid: true, paid_on: '2026-12-24' }));
  const r2 = x.rej('[M5] 已付款 → 改乙店', () => x.bind(p, x.B), 'stmt_locked');
  ok(/（已付/.test(r2.message) && /撤回付款、再作廢/.test(r2.message), '[M5] 已付款：訊息寫先撤回付款再作廢', r2.message);
  x.must(x.P('engStmtPay', { id: s1, ver: x.row('eng_stmts', s1).ver, req_id: 'rq-unpay', paid: false, reason: '示範：門市對錯' }));
  x.must(x.P('engStmtVoid', { id: s1, ver: x.row('eng_stmts', s1).ver, req_id: 'rq-void', reason: '示範：門市對錯' }));
  ok(x.bind(p, x.B).ok, '[M5] 照訊息處理完 → 可以改');
  x.gen('2026-11');
  eq(x.live(), [[x.B, '2026-11', 'draft', 100, [f1]]], '[M5] 再產生 → 甲 0、乙 100');
  x.inv('[M5]');
});
scene(() => { // M6：兩個月的草稿一起搬；其中一個月已確認 → 整個擋下，另一個月的草稿也不動
  const x = mk('m6'), p = x.proj(x.A), f1 = x.fee(p, 30, '2026-10-05');
  x.gen('2026-10'); const f2 = x.fee(p, 100); x.gen('2026-11');
  eq(x.live(), [[x.A, '2026-10', 'draft', 30, [f1]], [x.A, '2026-11', 'draft', 100, [f2]]], '[M6] 前置：甲 10 月 30、11 月 100');
  const r = x.bind(p, x.B);
  ok(r.ok && r.data.feeMoves.length === 2, '[M6] 兩張都搬', r.data && r.data.feeMoves);
  eq(x.live(), [[x.B, '2026-10', 'draft', 30, [f1]], [x.B, '2026-11', 'draft', 100, [f2]]], '[M6] 乙 10 月 30、11 月 100；各留在原本的月份');
  x.inv('[M6]');
  x.must(x.confirm(x.row('eng_fees', f1).stmt_id));
  x.rej('[M6] 一張已確認、一張草稿 → 改丙店', () => x.bind(p, x.C), 'stmt_locked');
});
scene(() => { // M7：第一次對應門市（原本沒對應）：草稿整張換店；同店同月已有草稿 → 併成一張（留最早建立的）
  const x = mk('m7'), p = x.proj(''), f0 = x.fee(x.A, 40, '2026-11-03'), sa = x.gen('2026-11', x.A).created[0].id, f1 = x.fee(p, 100), sp = x.gen('2026-11', p).created[0].id;
  eq(x.live().map((s) => [s[0], s[3]]).sort(), [[p, 100], [x.A, 40]].sort(), '[M7] 前置：專案草稿 100、甲店草稿 40');
  x.must(x.bind(p, x.A));
  eq(x.live(), [[x.A, '2026-11', 'draft', 140, [f0, f1]]], '[M7] 併成甲店那張 140');
  ok(x.row('eng_stmts', sp).state === 'void' && x.row('eng_stmts', sp).void_reason === '已併入 ' + sa, '[M7] 專案那張作廢、原因「已併入 主單」（既有規則）');
  x.inv('[M7]');
  const y = mk('m7b'), q = y.proj(''), g1 = y.fee(q, 100), sq = y.gen('2026-11').created[0].id;
  y.must(y.bind(q, y.A));
  eq([y.live(), y.row('eng_stmts', sq).site_key, y.row('eng_stmts', sq).site_name === y.P('engExtMe').data.sites.find((s) => s.site === y.A).name], [[[y.A, '2026-11', 'draft', 100, [g1]]], y.A, true], '[M7] 沒有別的草稿：同一張換店（編號不變、店名更新）');
  y.must(y.bind(q, ''));   // 對錯了改回「還沒對應」
  eq(y.live(), [[q, '2026-11', 'draft', 100, [g1]]], '[M7] 清空門市 → 回到專案名下 100');
  y.inv('[M7] 清空後');
});

// ════════════════════════════════════════════════════════════════════
// 3. 其他路徑
// ════════════════════════════════════════════════════════════════════
scene(() => { // 第一次對應門市：專案名義開的單已確認 → 照既有規則不擋、那張逐欄不動；之後再換店就擋
  const x = mk('first'), p = x.proj(''), f1 = x.fee(p, 100), s1 = x.gen('2026-11').created[0].id;
  x.must(x.confirm(s1));
  const before = J([x.row('eng_stmts', s1), x.row('eng_fees', f1)]);
  ok(x.bind(p, x.A).ok && J([x.row('eng_stmts', s1), x.row('eng_fees', f1)]) === before, '[第一次對應] 專案名義的單已確認 → 可以對應甲店，單與費用逐欄不變');
  x.rej('[第一次對應] 之後再改成乙店', () => x.bind(p, x.B), 'stmt_locked');
});
scene(() => { // 第一次對應：甲店同月已確認 → 專案草稿拿出來等下個月，不會同店同月兩張
  const x = mk('firstlock'), p = x.proj(''); x.fee(x.A, 40, '2026-11-03'); const f1 = x.fee(p, 100);
  const c = x.gen('2026-11').created; x.must(x.confirm(c.find((s) => s.siteKey === x.A).id));
  x.must(x.bind(p, x.A));
  eq([x.live().map((s) => [s[0], s[2], s[3]]), x.row('eng_fees', f1).stmt_id], [[[x.A, 'confirmed', 40]], ''], '[第一次對應] 甲店 11 月已確認 → 甲店仍只有一張 40；100 等下個月');
  x.inv('[第一次對應] 甲店已確認');
});
scene(() => { // 兩個專案都對應甲店、同一張草稿：只搬改的那個專案
  const x = mk('two'), p = x.proj(x.A), q = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(q, 7); x.gen('2026-11');
  x.must(x.bind(p, x.B));
  eq(x.live().map((s) => [s[0], s[3], s[4]]).sort(), [[x.A, 7, [f2]], [x.B, 100, [f1]]].sort(), '[兩個專案] 只搬改門市的那個專案（甲 7、乙 100）');
  x.inv('[兩個專案]');
});
scene(() => { // 確認時的核對（第二道）：資料被別的方式改過（直接改表）→ site_changed；作廢再產生就對了
  const x = mk('guard'), p = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(x.A, 50, '2026-11-08'), s1 = x.gen('2026-11').created[0].id;
  const st = x.sb.engStore_(), pr = st.find('eng_projects', p.slice(2)); pr.unit = x.B.slice(2); st.save('eng_projects', pr);
  const r = x.rej('[確認核對] 草稿裡有一筆已經歸到乙店', () => x.confirm(s1), 'site_changed');
  ok(r.hits.length === 1 && r.hits[0].id === f1 && r.hits[0].store === x.P('engExtMe').data.sites.find((s) => s.site === x.B).name && /作廢這張對帳單/.test(r.message), '[確認核對] 指出是哪一筆、現在歸哪家店、怎麼處理', r);
  x.must(x.P('engStmtVoid', { id: s1, ver: x.row('eng_stmts', s1).ver, req_id: 'rq-gv', reason: '示範' })); x.gen('2026-11');
  eq(x.live().map((s) => [s[0], s[3], s[4]]).sort(), [[x.A, 50, [f2]], [x.B, 100, [f1]]].sort(), '[確認核對] 照訊息作廢再產生 → 甲 50、乙 100');
  x.inv('[確認核對]');
});
scene(() => { // 作廢專案：費用還在有效對帳單裡（草稿、已確認、已付）→ 擋下、一格不寫；照訊息處理完才能作廢
  const x = mk('pvoid'), p = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(x.A, 50, '2026-11-08'), s1 = x.gen('2026-11').created[0].id;
  const kill = () => x.P('engProjectVoid', { id: p.slice(2), ver: x.pver(p), req_id: 'rq-pv', reason: '示範' });
  const ver = () => x.row('eng_stmts', s1).ver, name = x.row('eng_stmts', s1).site_name;
  const said = (r, st) => !!r.message && r.message.indexOf('「' + name + '」2026 年 11 月第 1 版（' + st + '，' + s1 + '）') !== -1 && !/ 元|0900|150/.test(r.message) && r.hits.length === 1 && J(Object.keys(r.hits[0])) === J(['id', 'store', 'month', 'rev', 'state']);
  const r1 = x.rej('[作廢專案] 費用在草稿', kill, 'stmt_active');
  ok(said(r1, '草稿') && /把這個專案的費用作廢/.test(r1.message) && !/撤回付款/.test(r1.message), '[作廢專案] 草稿：點名店、月份、版次、單號；不帶金額、電話', r1);
  x.must(x.confirm(s1));
  const r2 = x.rej('[作廢專案] 費用在已確認的單', kill, 'stmt_active');
  ok(said(r2, '已確認') && /確認過的對帳單要先作廢/.test(r2.message), '[作廢專案] 已確認：說先作廢對帳單', r2);
  x.must(x.P('engStmtPay', { id: s1, ver: ver(), req_id: 'rq-pay', paid: true, paid_on: '2026-12-24' }));
  const r3 = x.rej('[作廢專案] 費用在已付的單', kill, 'stmt_active');
  ok(said(r3, '已付') && /已付的先撤回付款/.test(r3.message), '[作廢專案] 已付：說先撤回付款', r3);
  // 照訊息做：撤回付款 → 作廢單 → 作廢這個專案的費用 → 作廢專案；再產生只有甲店自己的 50
  x.must(x.P('engStmtPay', { id: s1, ver: ver(), req_id: 'rq-unpay', paid: false, reason: '示範' }));
  x.must(x.P('engStmtVoid', { id: s1, ver: ver(), req_id: 'rq-sv', reason: '示範' }));
  x.must(x.P('engFeeVoid', { id: f1, ver: x.row('eng_fees', f1).ver, req_id: 'rq-fv', reason: '示範' }));
  ok(kill().ok && !x.row('eng_projects', p.slice(2)).purged && x.row('eng_projects', p.slice(2)).state === 'void', '[作廢專案] 照訊息處理完 → 可以作廢');
  x.gen('2026-11');
  eq(x.live(), [[x.A, '2026-11', 'draft', 50, [f2]]], '[作廢專案] 再產生：只有甲店自己的 50，沒有「已作廢的專案」的單');
  x.inv('[作廢專案]');
});
scene(() => { // 草稿：只作廢專案那筆費用，甲店自己的費用留在原草稿、照常確認
  const x = mk('pvoid2'), p = x.proj(x.A), f1 = x.fee(p, 100), f2 = x.fee(x.A, 50, '2026-11-08'), s1 = x.gen('2026-11').created[0].id;
  x.must(x.P('engFeeVoid', { id: f1, ver: x.row('eng_fees', f1).ver, req_id: 'rq-fv', reason: '示範' }));
  ok(x.P('engProjectVoid', { id: p.slice(2), ver: x.pver(p), reason: '示範' }).ok && x.confirm(s1).ok, '[作廢專案] 草稿：作廢專案那筆費用 → 專案可作廢、甲店草稿照常確認');
  eq(x.live(), [[x.A, '2026-11', 'confirmed', 50, [f2]]], '[作廢專案] 甲店 50 元沒有被卡住');
});
scene(() => { // 已簽回、還沒列入有效對帳單的費用也擋（fee_open）；費用作廢後才能作廢專案，開不出「（已作廢的專案）」的單
  const x = mk('pvoid3'), kill = (s) => x.P('engProjectVoid', { id: s.slice(2), ver: x.pver(s), reason: '示範' });
  const drop = (id) => x.must(x.P('engFeeVoid', { id, ver: x.row('eng_fees', id).ver, req_id: 'rq-fv' + id, reason: '示範' }));
  const p = x.proj(x.A), f1 = x.fee(p, 100), s1 = x.gen('2026-11').created[0].id;
  const f2 = x.fee(p, 7, '2026-11-09');
  const both = x.rej('[作廢專案] 一筆在草稿、一筆還沒列入', () => kill(p), 'stmt_active');
  ok(/另外還有 1 筆已簽回、還沒收款的費用/.test(both.message), '[作廢專案] 兩種都有：訊息一次講完', both.message);
  x.must(x.P('engStmtVoid', { id: s1, ver: x.row('eng_stmts', s1).ver, req_id: 'rq-sv', reason: '示範' }));
  const r = x.rej('[作廢專案] 只作廢對帳單、沒作廢費用', () => kill(p), 'fee_open');
  ok(/還有 2 筆已簽回、還沒收款的費用/.test(r.message) && r.feeN === 2 && !/ 元|0900|107/.test(r.message), '[作廢專案] 訊息寫幾筆、要先作廢費用；不帶金額', r);
  drop(f1); drop(f2);
  ok(kill(p).ok, '[作廢專案] 費用也作廢後 → 可以作廢');
  x.gen('2026-11');
  eq(x.live(), [], '[作廢專案] 再產生 → 沒有「（已作廢的專案）」的單');
  // 不擋的：沒掛費用、只有等簽回的費用、還沒初始化加盟店費用
  ok(kill(x.proj(x.A)).ok, '[作廢專案] 沒掛費用 → 照舊可以作廢');
  const u = x.proj(x.A);
  x.must(x.P('engFeeSave', { id: x.ID('EF'), site: u, title: '示範費用', fee_on: '2026-11-07', lines: [line(5)] }));
  ok(kill(u).ok, '[作廢專案] 只有等簽回的費用 → 照舊可以作廢');
  const y = mk('pvoid4', { noFee: true }), z = y.proj(y.A);
  ok(y.P('engProjectVoid', { id: z.slice(2), ver: y.pver(z), reason: '示範' }).ok, '[作廢專案] 還沒初始化加盟店費用 → 照舊可以作廢');
});
scene(() => { // 等簽回 → 作廢專案 → 簽回被擋（project_void）；新增、改掛到已作廢的專案也擋；專案沒作廢的簽回照舊
  const x = mk('psign'), p = x.proj(x.A), p2 = x.proj(''), q = x.proj(x.A), base = { title: '示範費用', fee_on: '2026-11-07', lines: [line(5)] };
  const draft = (site) => { const id = x.ID('EF'); x.must(x.P('engFeeSave', Object.assign({ id, site }, base))); return id; };
  const sign = (id, files) => x.P('engFeeSign', { id, ver: x.row('eng_fees', id).ver, req_id: 'rq-sg-' + id, signed_on: '2026-12-01', files });
  const f1 = draft(p), f2 = draft(p2), f3 = draft(q), f4 = draft(x.A), up1 = [x.up()], up2 = [x.up()];
  [p, p2].forEach((s) => x.must(x.P('engProjectVoid', { id: s.slice(2), ver: x.pver(s), reason: '示範' })));
  const r = x.rej('[作廢專案後簽回] 專案原本有對應門市', () => sign(f1, up1), 'project_void');
  ok(/專案已作廢，不能簽回，要先把這筆費用作廢/.test(r.message) && !/ 元|0900/.test(r.message), '[作廢專案後簽回] 訊息說要先作廢費用；不帶金額與電話', r);
  x.rej('[作廢專案後簽回] 專案沒對應門市', () => sign(f2, up2), 'project_void');
  x.rej('[作廢專案後] 在已作廢的專案新增費用', () => x.P('engFeeSave', Object.assign({ id: x.ID('EF'), site: p }, base)), 'bad_request');
  x.rej('[作廢專案後] 把別的費用改掛到已作廢的專案', () => x.P('engFeeSave', Object.assign({ id: f4, site: p, ver: x.row('eng_fees', f4).ver, req_id: 'rq-mv' }, base)), 'bad_request');
  x.gen('2026-11');
  eq(x.live(), [], '[作廢專案後簽回] 再產生 → 沒有「（已作廢的專案）」的單');
  ok(x.P('engFeeVoid', { id: f1, ver: x.row('eng_fees', f1).ver, req_id: 'rq-fv', reason: '示範' }).ok, '[作廢專案後簽回] 照訊息作廢那筆費用 → 可以');
  ok(sign(f4, [x.up()]).ok && x.row('eng_fees', f4).state === 'signed', '[簽回照舊] 門市名下的費用 → 照常簽回');
  const g = x.proj(''), f5 = draft(g);
  ok(sign(f5, [x.up()]).ok && x.row('eng_fees', f5).state === 'signed' && x.P('engFeeVoid', { id: f5, ver: x.row('eng_fees', f5).ver, req_id: 'rq-f5', reason: '示範' }).ok, '[簽回照舊] 專案沒作廢 → 照常簽回');
  ok(sign(f3, up1).ok, '[簽回照舊] 被擋那次上傳的檔案沒有被用掉，還能拿來簽別筆');
  x.gen('2026-11');
  eq(x.live(), [[x.A, '2026-11', 'draft', 10, [f3, f4]]], '[簽回照舊] 甲店一張 5＋5＝10 元');
});
scene(() => { // 第二道：專案被別的方式（直接改表）作廢 → 甲店草稿不能直接確認
  const x = mk('void'), p = x.proj(x.A); x.fee(p, 100); const s1 = x.gen('2026-11').created[0].id;
  const st = x.sb.engStore_(), pr = st.find('eng_projects', p.slice(2)); pr.state = 'void'; st.save('eng_projects', pr);
  x.rej('[專案作廢] 甲店草稿確認', () => x.confirm(s1), 'site_changed');
});
scene(() => { // 重送、沒對帳單的費用、沒初始化
  const x = mk('misc'), p = x.proj(x.A), f1 = x.fee(p, 100); x.gen('2026-11');
  const pay = { id: p.slice(2), ver: x.pver(p), req_id: 'rq-same', unit: x.B.slice(2) };
  x.must(x.P('engProjectSave', pay)); const s0 = x.snap(), again = x.P('engProjectSave', pay);
  ok(again.ok && again.data.dup === true && x.snap() === s0, '[重送] 同 req_id 再送一次 → dup、不會搬第二次');
  const f2 = x.fee(p, 5, '2026-11-09'); x.must(x.bind(p, x.C));
  ok(x.row('eng_fees', f2).stmt_id === '' && x.row('eng_fees', f1).stmt_id !== '', '[沒列入的費用] 不會因為改門市被提早列入');
  x.inv('[重送與沒列入的費用]');
  const y = mk('nofee', { noFee: true }), q = y.proj(y.A), r = y.bind(q, y.B);
  ok(r.ok && r.data.feeMoves === undefined && y.row('eng_projects', q.slice(2)).unit === y.B.slice(2), '[還沒初始化加盟店費用] 改門市照舊可以', r);
});
scene(() => { // 試用期：工程部同仁（不是管理者）被測試單擋到時，訊息請系統管理者處理
  const x = mk('trial'), p = x.proj(x.A); x.fee(p, 100); x.must(x.confirm(x.gen('2026-11').created[0].id));
  const r = x.rej('[試用期] 工程部同仁改門市、費用在已確認的測試單', () => x.bind(p, x.B, null, 'eng1'), 'stmt_locked');
  ok(/還在試用，請系統管理者先處理/.test(r.message), '[試用期] 訊息：請系統管理者先處理', r.message);
});

// ════════════════════════════════════════════════════════════════════
// 4. 中途寫入失敗（後端 doPost 會把例外吃掉、已寫的部分會留下）：斷在任何一格，都不能有「用錯的店確認得過」的單；作廢再產生都救得回來
// ════════════════════════════════════════════════════════════════════
/** 三種佈置：乙店已有草稿（補進去）、乙店沒有草稿（開新的）、第一次對應（兩張草稿併成一張）；own＝改成功後 [甲, 乙]、old＝沒改成功 */
const CUTS = {
  '乙店已有草稿': { set: (x) => { const p = x.proj(x.A); x.fee(p, 100); x.fee(x.A, 50, '2026-11-08'); x.fee(x.B, 200, '2026-11-08'); x.gen('2026-11'); return [p, x.B]; }, own: [50, 300], old: [150, 200], min: 6 },
  '乙店沒有草稿': { set: (x) => { const p = x.proj(x.A); x.fee(p, 100); x.fee(p, 7, '2026-11-09'); x.gen('2026-11'); return [p, x.B]; }, own: [0, 107], old: [107, 0], min: 6 },
  '第一次對應、併單': { set: (x) => { const p = x.proj(''); x.fee(x.A, 40, '2026-11-03'); x.gen('2026-11', x.A); x.fee(p, 100); x.fee(p, 7, '2026-11-09'); x.gen('2026-11', p); return [p, x.A]; }, own: [147, 0], old: [40, 0], min: 6 }
};
Object.keys(CUTS).forEach((name) => {
  const cfg = CUTS[name], bad = []; let cuts = 0, done = false;
  const err = console.error; console.error = () => {};
  for (let k = 1; k < 60 && !done; k++) {
    const x = mk('cut' + k), [p, to] = cfg.set(x);
    let left = k; const ctr = x.w.app.counters;
    Object.defineProperty(ctr, 'failNextWrite', { configurable: true, get: () => --left === 0, set: () => {} });
    const r = x.bind(p, to);
    Object.defineProperty(ctr, 'failNextWrite', { configurable: true, writable: true, value: false });
    if (r.ok) { done = true; if (left <= 0) bad.push(k + ' 寫入失敗卻回成功'); break; }
    cuts++;
    // 每一張草稿都試著確認：過得了的，合計與每筆歸戶都要對
    x.sb.engStore_().vis('eng_stmts').filter((s) => s.state === 'draft').map((s) => s.id).forEach((sid) => {
      if (!x.confirm(sid).ok) return;
      const st = x.sb.engStore_(), s = st.find('eng_stmts', sid), key = x.sb.engExtSiteKey_(st, s.site_key);
      let sum = 0; s.fee_ids.forEach((fid) => { const f = st.find('eng_fees', fid); sum += f.total; if (x.sb.engExtSiteKey_(st, f.site) !== key) bad.push(k + ' 錯的店確認得過'); });
      if (sum !== s.total) bad.push(k + ' 合計不符');
    });
    // 救回：把沒確認的草稿作廢，再產生 11、12 月 → 每家店的總額要等於手算
    x.sb.engStore_().vis('eng_stmts').filter((s) => s.state === 'draft').forEach((s) => x.must(x.P('engStmtVoid', { id: s.id, ver: s.ver, req_id: 'rv' + s.id, reason: '示範' })));
    x.gen('2026-11'); x.w.setToday('2027-01-05'); x.gen('2026-12');
    const own = {}; x.live().forEach((s) => { own[s[0]] = (own[s[0]] || 0) + s[3]; });
    const want = x.row('eng_projects', p.slice(2)).unit === to.slice(2) ? cfg.own : cfg.old;
    if (J([own[x.A] || 0, own[x.B] || 0]) !== J(want)) bad.push(k + ' 救回後金額不對 ' + J(own));
  }
  console.error = err;
  ok(done && cuts >= cfg.min && bad.length === 0, '[中途故障·' + name + '] 斷在 ' + cuts + ' 個寫入點的任何一個：沒有錯店確認得過；作廢再產生後各店金額都對', { cuts, bad });
});

// ════════════════════════════════════════════════════════════════════
// 5. R3：試用期做過的月份，開始正式使用後不能被當成做過
// ════════════════════════════════════════════════════════════════════
scene(() => {
  const x = mk('r3'), LIVE = x.sb.ENG_LIVE_CONFIRM, PURGE = x.sb.ENG_PURGE_CONFIRM;
  x.fee(x.A, 77);
  const t = x.sb.engFeeMonthJob_('2026-12-24');
  ok(t.ok && t.data.created.length === 1 && x.sb.engFeeMonthJob_('2026-12-24').data.skipped === 'done', '[R3] 前置：試用期排程產生了 11 月測試草稿、記下「做過了」');
  x.must(x.P('engExtPurge', { feature: 'fee', confirm: PURGE }));
  x.must(x.P('engExtGoLive', { feature: 'fee', confirm: LIVE }));
  const f = x.fee(x.A, 500), r = x.sb.engFeeMonthJob_('2026-12-25');
  ok(r.ok && r.data.skipped !== 'done' && r.data.created.length === 1 && r.data.created[0].total === 500, '[R3] 正式使用後第一次排程 → 照常產生上月（11 月）草稿 500 元', r);
  eq(x.live(), [[x.A, '2026-11', 'draft', 500, [f]]], '[R3] 只有正式的那張（測試資料沒有混進來）');
  ok(x.row('eng_stmts', x.row('eng_fees', f).stmt_id).test === false, '[R3] 是正式資料，不是測試資料');
  ok(x.sb.engFeeMonthJob_('2026-12-26').data.skipped === 'done', '[R3] 正式做過一次之後，照舊不重做');
  const keys = x.sb.engStore_().all('eng_settings').map((s) => s.key).filter((k) => /fee_gen/.test(k)).sort();
  eq(keys, ['fee_gen:2026-11', 'trial_fee_gen:2026-11'], '[R3] 試用期的記號改名留紀錄');
  ok(x.P('engExtGoLive', { feature: 'fee', confirm: LIVE }).data.already === true && x.sb.engFeeMonthJob_('2026-12-26').data.skipped === 'done', '[R3] 再按一次「開始正式使用」不會把正式的記號也改掉');
  // 沒有任何測試資料、排程空跑過（只留下記號）→ 不必清也能開始正式使用，一樣要重設
  const y = mk('r3b'); y.sb.engFeeMonthJob_('2026-12-24');
  y.must(y.P('engExtGoLive', { feature: 'fee', confirm: LIVE })); y.fee(y.A, 60);
  ok(y.sb.engFeeMonthJob_('2026-12-25').data.created.length === 1, '[R3] 試用期空跑過、沒清過資料 → 正式使用後一樣會產生');
});

console.log('\n通過 ' + passed + '、失敗 ' + failed);
process.exit(failed ? 1 : 0);
