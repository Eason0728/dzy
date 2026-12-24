// node test/apv-fx1223.mock.test.mjs —— 表單簽核四件（2026-12-24 fx1223 APV；來源：全系統驗證 P1／P2／P3／Q1）
//   1. 日期欄不可離今天前後超過一年（後端；前端的對應測試在 apv-fx1223-front.test.mjs）
//   2. 同一個 client_id 改了內容再送：不悄悄回舊單，回 dup_changed；原樣重送仍回原單；不建第二張
//   3. 附件去重：同一個人、同種類、同內容雜湊的照片同一張單只掛一次
//   4. 上傳額度只算「今天掛在單上」的照片；沒掛上的另有同時 120 張的上限
// 同一支測試要在修正前（origin/main 的 .gs）失敗、修正後通過：APV_GS_DIR=<修正前 .gs 資料夾> node test/apv-fx1223.mock.test.mjs
// ⚠ 姓名、編號全是假資料（測試甲、DZY9xx）；dzy 是 public repo。
'use strict';
import crypto from 'node:crypto';
import { freshApp, counter, post, upload, advBody, rowsOf, formRow, decide, tp, J, travelBody } from './fixtures/apv-adv-harness.mjs';

const c = counter();
const ok = c.ok;
const DIR = process.env.APV_GS_DIR || undefined;
const mk = (o) => freshApp(Object.assign({ on: '1', v2: '1', dir: DIR }, o || {}));
const EMP = 'DZY922';   // 假門市計時同仁（光復店）
const sha = (s) => crypto.createHash('sha256').update('fx1223-' + s).digest('hex');
const send = (app, emp, cid, body, files, type) => post(app, emp, 'apvSubmit', { client_id: cid, type: type || 'advance', body, files });
const formsOf = (app) => rowsOf(app, 'apv_forms');
const rejectNow = (app, id, note) => {   // 讓現在輪到的第一位候選人退回
  const g = post(app, 'admin', 'apvGet', { id }).data.form;
  const who = g.route.steps[g.step].candidates[0].emp;
  return decide(app, who, id, 'reject', note);
};
const boundOf = (app, formId) => rowsOf(app, 'apv_files').filter((f) => f.form_id === formId && f.state === 'bound');

// ═══ 1. 日期欄 ═══════════════════════════════════════════════
console.log('\n── 1. 日期欄（測試時間 2026-12-15；可填 2025-12-15 ～ 2027-12-15） ──');
{
  const app = mk();
  let n = 0;
  const adv = (d) => send(app, EMP, 'date-adv-' + (++n) + '-x', advBody(300, { spend_date: d }), [upload(app, EMP)]);
  const uni = (d) => send(app, EMP, 'date-uni-' + (++n) + '-x', { pay_date: d, category: 'supplies', amount: 300, desc: '測試用品', vendor_name: '測試廠商' }, [upload(app, EMP)], 'unitpay');
  for (const [d, good] of [['2026-12-10', true], ['2026-12-15', true], ['2025-12-15', true], ['2027-12-15', true], ['2025-12-14', false], ['2027-12-16', false], ['2099-12-31', false], ['2020-01-01', false], ['2027-12-10', true]]) {
    const a = adv(d), u = uni(d);
    ok(a.ok === good, `個人代墊 支出日 ${d} → ${good ? '通過' : '擋下'}`, a);
    ok(u.ok === good, `單位請款 希望付款日 ${d} → ${good ? '通過' : '擋下'}`, u);
    if (!good) ok(a.error === 'bad_request' && /超過一年/.test(a.message) && /2025-12-15/.test(a.message) && /2027-12-15/.test(a.message), '擋下的訊息寫明原因與可填範圍：' + a.message);
  }
  ok(formsOf(app).length === 5 * 2, '被擋的都沒有建單（只有 5 個日期 × 2 種通過）', formsOf(app).length);
  // 退回再送也要擋：先送一張好的、退回、改成很久以前再送
  const good = send(app, EMP, 'date-resub-x1', advBody(300), [upload(app, EMP)]);
  ok(good.ok, '先送一張正常的', good);
  const rj = rejectNow(app, good.data.id, '測試退回');
  ok(rj.ok && formRow(app, good.data.id).status === 'rejected', '被退回', rj);
  const f = formRow(app, good.data.id);
  const rs = (d) => post(app, EMP, 'apvResubmit', { id: good.data.id, rev: Number(f.rev), step: null, body: advBody(300, { spend_date: d }), files: [upload(app, EMP)] });
  ok(rs('2020-01-01').error === 'bad_request', '改完再送：支出日改成 2020-01-01 → 擋下');
  ok(rs('2026-12-12').ok, '改完再送：支出日改成近期 → 通過');
  // 人事異動 effective、請購 need_date、費用請款 spend_date（這三種現行送單入口不收或不走 advance，直接走 apvNormalize_）
  const cc = app.sb.apvEnter_(app.tok[EMP]);
  const norm = (type, body) => app.sb.apvNormalize_(cc, type, body, [upload(app, EMP)], '', formsOf(app).map((r) => ({ f: r })), null);
  ok(norm('purchase', { items: [{ name: '測試品', qty: 1, unit: '個', price: 10 }], purpose: '測試', need_date: '2099-01-01' }).error === 'bad_request', '請購 需求日 2099 → 擋下');
  ok(norm('purchase', { items: [{ name: '測試品', qty: 1, unit: '個', price: 10 }], purpose: '測試', need_date: '2026-12-20' }).ok === true, '請購 需求日近期 → 通過');
  ok(norm('expense', { spend_date: '2020-01-01', category: 'supplies', amount: 100, desc: '測試', payee: 'self' }).error === 'bad_request', '費用請款 支出日 2020 → 擋下');
  const pers = (eff) => app.sb.apvNormalize_(app.sb.apvEnter_(app.tok.DZY902), 'personnel', { kind: 'raise', effective: eff, from: {}, to: { pay: 40000 }, reason: '測試' }, [], 'DZY901', [], null);
  ok(pers('2026-12-20').ok === true, '人事異動 生效日近期 → 通過', pers('2026-12-20'));
  ok(pers('2030-01-01').error === 'bad_request' && /生效日/.test(pers('2030-01-01').message), '人事異動 生效日 2030 → 擋下');
  ok(pers('2024-01-01').error === 'bad_request', '人事異動 生效日 2024-01-01 → 擋下');
}
{
  // 年底跨年與閏日：今天 2028-02-29 → 一年前 2027-03-01 之後（日曆年份往前推：2027-02-29 不存在，滾成 2027-03-01）
  const app = mk({ now: tp('2028-02-29 10:00') });
  const adv = (d, i) => send(app, EMP, 'leap-' + i + '-x', advBody(300, { spend_date: d }), [upload(app, EMP)]);
  ok(adv('2027-03-01', 1).ok, '今天 2028-02-29：2027-03-01 通過（一年前）');
  ok(adv('2027-02-28', 2).ok === false, '今天 2028-02-29：2027-02-28 擋下');
  ok(adv('2029-03-01', 3).ok, '今天 2028-02-29：2029-03-01 通過（一年後）');
  ok(adv('2029-03-02', 4).ok === false, '今天 2028-02-29：2029-03-02 擋下');
}

// ═══ 2. 同一個 client_id 改了內容再送 ═══════════════════════════
console.log('\n── 2. 同一個 client_id ──');
{
  const app = mk();
  const f1 = upload(app, EMP);
  const r1 = send(app, EMP, 'same-cid-0001', advBody(300), [f1]);
  ok(r1.ok, '第一次送 300 元', r1);
  const id = r1.data.id;
  const r2 = send(app, EMP, 'same-cid-0001', advBody(300), [f1]);
  ok(r2.ok && r2.data.id === id, '原樣重送（連按兩次、回應遺失）→ 回原單', r2);
  // 回應遺失後原樣重送，但照片是重新上傳的同一份（新檔號、同內容雜湊）→ 仍算同一份
  const sameSha = rowsOf(app, 'apv_files').find((x) => x.id === f1).sha256;
  const r2b = send(app, EMP, 'same-cid-0001', advBody(300), [upload(app, EMP, sameSha)]);
  ok(r2b.ok && r2b.data.id === id, '照片重傳（新檔號、同內容雜湊）→ 仍回原單', r2b);
  ok(formsOf(app).length === 1, '到這裡只有一張單', formsOf(app).length);
  const r3 = send(app, EMP, 'same-cid-0001', advBody(9999), [upload(app, EMP)]);
  ok(r3.ok === false && r3.error === 'dup_changed', '改成 9999 元再送 → dup_changed', r3);
  ok(/這張單已經送出過了（單號 APV-/.test(r3.message) && /不一樣/.test(r3.message) && /沒有再建新單/.test(r3.message), '訊息寫明已送出過、內容不同、沒建新單：' + r3.message);
  ok(formRow(app, id).amount === 300 && formsOf(app).length === 1, '原單金額仍是 300、沒有第二張單', formRow(app, id));
  ok(send(app, EMP, 'same-cid-0001', advBody(300, { desc: '改了說明' }), [f1]).error === 'dup_changed', '只改說明 → dup_changed');
  ok(send(app, EMP, 'same-cid-0001', advBody(300, { spend_date: '2026-12-09' }), [f1]).error === 'dup_changed', '只改日期 → dup_changed');
  ok(send(app, EMP, 'same-cid-0001', advBody(300, { category: 'transport' }), [f1]).error === 'dup_changed', '只改類別 → dup_changed');
  ok(send(app, EMP, 'same-cid-0001', advBody(300), [f1, upload(app, EMP)]).error === 'dup_changed', '多附一張不同的照片 → dup_changed');
  ok(send(app, EMP, 'same-cid-0001', advBody(300), [upload(app, EMP)]).error === 'dup_changed', '換成另一張不同的照片 → dup_changed');
  ok(send(app, EMP, 'same-cid-0001', { pay_date: '2026-12-10', category: 'supplies', amount: 300, desc: '測試文具', vendor_name: '測試廠商' }, [f1], 'unitpay').error === 'dup_changed', '單種改成單位請款 → dup_changed');
  ok(send(app, EMP, 'same-cid-0001', advBody(300, { spend_date: '2020-01-01' }), [f1]).error === 'dup_changed', '新內容本身不合法（日期過遠）→ dup_changed（不回舊單）');
  ok(formsOf(app).length === 1, '被擋的這些都沒有建新單', formsOf(app).length);
  // 別人用同一個 client_id 不受影響（比對的是「同一個人＋同一個 client_id」）
  const other = send(app, 'DZY901', 'same-cid-0001', advBody(500), [upload(app, 'DZY901')]);
  ok(other.ok && other.data.id !== id, '另一位同仁用同一個 client_id → 照常建自己的單', other);
  // 退回、改完再送（第 2 版內容不同）之後，原樣重送第 1 版 → 仍視為同一份（比的是第 1 版）
  const rj = rejectNow(app, id, '測試退回');
  ok(rj.ok, '退回', rj);
  const fr = formRow(app, id);
  const rs = post(app, EMP, 'apvResubmit', { id, rev: Number(fr.rev), step: null, body: advBody(800), files: [upload(app, EMP)] });
  ok(rs.ok && formRow(app, id).amount === 800, '改完再送成 800 元（第 2 版）', rs);
  const r4 = send(app, EMP, 'same-cid-0001', advBody(300), [f1]);
  ok(r4.ok && r4.data.id === id, '第 2 版之後，原樣重送第 1 版內容 → 仍回原單（不是 dup_changed）', r4);
  ok(send(app, EMP, 'same-cid-0001', advBody(800), [upload(app, EMP)]).error === 'dup_changed', '拿第 2 版內容當第一次送的 → dup_changed（跟第 1 版不同）');
}
{
  // 人事異動：同 client_id 對象不同或內容不同
  const app = mk();
  const pb = (o) => Object.assign({ kind: 'raise', effective: '2026-12-20', from: {}, to: { pay: 40000 }, reason: '測試調薪' }, o || {});
  const p1 = post(app, 'DZY902', 'apvSubmit', { client_id: 'pers-cid-0001', type: 'personnel', subject: 'DZY901', body: pb(), files: [] });
  ok(p1.ok, '人事異動第一次送', p1);
  const p2 = post(app, 'DZY902', 'apvSubmit', { client_id: 'pers-cid-0001', type: 'personnel', subject: 'DZY901', body: pb(), files: [] });
  ok(p2.ok && p2.data.id === p1.data.id, '人事異動原樣重送 → 回原單', p2);
  ok(post(app, 'DZY902', 'apvSubmit', { client_id: 'pers-cid-0001', type: 'personnel', subject: 'DZY901', body: pb({ to: { pay: 45000 } }), files: [] }).error === 'dup_changed', '人事異動改薪資 → dup_changed');
  ok(post(app, 'DZY902', 'apvSubmit', { client_id: 'pers-cid-0001', type: 'personnel', subject: 'DZY922', body: pb(), files: [] }).error === 'dup_changed', '人事異動換對象 → dup_changed');
  ok(formsOf(app).length === 1, '只有一張人事單', formsOf(app).length);
}
{
  // 差旅餐費：原樣重送回原單、改金額 dup_changed
  const app = mk({ travel: '1' });
  const body = travelBody(app, EMP, 80);
  const t1 = post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body });
  ok(t1.ok, '差旅單第一次送', t1);
  const t2 = post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body });
  ok(t2.ok && t2.data.id === t1.data.id, '差旅單原樣重送 → 回原單', t2);
  const body2 = JSON.parse(J(body)); body2.items[0].paid = 120;
  const t3 = post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body: body2 });
  ok(t3.error === 'dup_changed', '差旅單改金額再送 → dup_changed', t3);
  ok(formsOf(app).length === 1, '只有一張差旅單', formsOf(app).length);
  // 之後又送了另一張同一天的差旅單（試算會多出「同一天重複」提醒）：原單的原樣重送仍回原單（差旅單只比使用者填的部分，不比試算結果）
  const other = post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0002', type: 'travel', body: travelBody(app, EMP, 90) });
  ok(other.ok && other.data.id !== t1.data.id, '同一天再送另一張差旅單（不同 client_id）→ 另開一張', other);
  const t4 = post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body });
  ok(t4.ok && t4.data.id === t1.data.id, '另一張同日差旅單出現後，原單原樣重送 → 仍回原單', t4);
  // 出差單快照過了 2 小時（試算要重讀、整理不過）：改拿原始欄位比——原樣重送仍回原單；改了金額／備註／事由／日期仍 dup_changed
  app.now += 3 * 3600 * 1000;
  const t5 = post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body });
  ok(t5.ok && t5.data.id === t1.data.id, '快照過期（試算算不出來）時，原樣重送 → 仍回原單', t5);
  const body5 = JSON.parse(J(body)); body5.items[0].paid = 81;
  ok(post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body: body5 }).error === 'dup_changed', '快照過期時改金額 → dup_changed');
  const body6 = JSON.parse(J(body)); body6.items[0].note = '改了備註';
  ok(post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body: body6 }).error === 'dup_changed', '快照過期時改備註 → dup_changed');
  const body7 = JSON.parse(J(body)); body7.desc = '改了事由';
  ok(post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body: body7 }).error === 'dup_changed', '快照過期時改事由 → dup_changed');
  app.now -= 3 * 3600 * 1000;
  const body3 = JSON.parse(J(body)); body3.items[0].note = '改了備註';
  ok(post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body: body3 }).error === 'dup_changed', '差旅單只改明細備註 → dup_changed');
  const body4 = JSON.parse(J(body)); body4.desc = '改了事由';
  ok(post(app, EMP, 'apvSubmit', { client_id: 'trav-cid-0001', type: 'travel', body: body4 }).error === 'dup_changed', '差旅單只改事由 → dup_changed');
}

// ═══ 3. 附件去重 ═════════════════════════════════════════════
console.log('\n── 3. 附件去重 ──');
{
  const app = mk();
  const a1 = upload(app, EMP, sha('A')), a2 = upload(app, EMP, sha('A')), b1 = upload(app, EMP, sha('B'));
  const r = send(app, EMP, 'dedup-0001-x', advBody(300), [a1, a2, b1]);
  ok(r.ok, '同一份照片上傳兩次（兩個檔號）＋另一份不同的 → 送出成功', r);
  const bound = boundOf(app, r.data.id).map((x) => x.id).sort();
  ok(J(bound) === J([a1, b1].sort()), '只掛第一張 A 與 B；重複的 A 沒掛上', bound);
  ok(rowsOf(app, 'apv_files').find((x) => x.id === a2).state === 'uploaded', '重複的那張維持「已上傳、沒綁單」（之後由孤兒清除處理）');
  const g = post(app, EMP, 'apvGet', { id: r.data.id });
  ok(g.ok && g.data.form.files.length === 2, 'apvGet 的附件只有 2 張', g.data && g.data.form && g.data.form.files);
  const r2 = send(app, EMP, 'dedup-0002-x', advBody(300), [b1]);
  ok(r2.ok === false, '已綁到別張單的照片仍不能重用（既有規則不變）', r2);
  const f = upload(app, EMP, sha('C'));
  const r3 = send(app, EMP, 'dedup-0003-x', advBody(300), [f, f, f]);
  ok(r3.ok && boundOf(app, r3.data.id).length === 1, '同一個檔號列三次 → 掛一張', r3);
  // 全部都是同一份 → 留 1 張（不會變成 0 張而被擋）
  const d = [upload(app, EMP, sha('D')), upload(app, EMP, sha('D')), upload(app, EMP, sha('D'))];
  const r4 = send(app, EMP, 'dedup-0004-x', advBody(300), d);
  ok(r4.ok && boundOf(app, r4.data.id).length === 1 && boundOf(app, r4.data.id)[0].id === d[0], '三張都是同一份 → 留第一張', r4);
  // 不同的照片不會被誤去重
  const e = [upload(app, EMP), upload(app, EMP), upload(app, EMP), upload(app, EMP), upload(app, EMP)];
  const r5 = send(app, EMP, 'dedup-0005-x', advBody(300), e);
  ok(r5.ok && boundOf(app, r5.data.id).length === 5, '5 張都不同 → 5 張都掛', r5);
  // 超過 5 張（含重複）仍照原規則擋
  const six = [upload(app, EMP, sha('F')), upload(app, EMP, sha('F')), upload(app, EMP, sha('F')), upload(app, EMP, sha('F')), upload(app, EMP, sha('F')), upload(app, EMP, sha('F'))];
  ok(send(app, EMP, 'dedup-0006-x', advBody(300), six).error === 'file_invalid', '清單超過 5 筆（即使內容相同）→ 照原規則 file_invalid');
  // 別人的照片（同 sha）不影響本人的去重判斷
  const other = upload(app, 'DZY901', sha('G'));
  const mine = upload(app, EMP, sha('G'));
  ok(send(app, EMP, 'dedup-0007-x', advBody(300), [other]).error === 'file_invalid', '別人上傳的照片 → file_invalid（既有規則不變）');
  ok(send(app, EMP, 'dedup-0008-x', advBody(300), [mine]).ok, '本人同雜湊的照片 → 正常');
  // 退回再送同樣去重
  const x1 = upload(app, EMP, sha('H')), x2 = upload(app, EMP, sha('H'));
  const rr = send(app, EMP, 'dedup-0009-x', advBody(300), [upload(app, EMP)]);
  rejectNow(app, rr.data.id, '測試退回');
  const fr = formRow(app, rr.data.id);
  const rs = post(app, EMP, 'apvResubmit', { id: rr.data.id, rev: Number(fr.rev), step: null, body: advBody(300), files: [x1, x2] });
  ok(rs.ok && boundOf(app, rr.data.id).filter((x) => Number(x.rev) === 2).length === 1, '改完再送：同一份照片列兩次 → 第 2 版只掛一張', rs);
}
{
  // 離職單紙本簽名照（對象沒開通帳號）：去重後 body.paper_files 與實際綁的檔一致
  const app = mk();
  const p1 = upload(app, 'DZY902', sha('P')), p2 = upload(app, 'DZY902', sha('P'));
  const lb = { kind: 'leave', effective: '2026-12-20', from: {}, to: {}, reason: '測試離職', paper_files: [p1, p2] };
  const lv = post(app, 'DZY902', 'apvSubmit', { client_id: 'leave-dd-0001', type: 'personnel', subject: 'DZY927', body: lb, files: [] });
  ok(lv.ok, '店長替沒開通的同仁送離職單（紙本簽名照兩個檔號、同一份）→ 送出成功', lv);
  const lrow = lv.ok ? formRow(app, lv.data.id) : null;
  ok(lrow && J(JSON.parse(lrow.body_json).paper_files) === J([p1]) && J(boundOf(app, lv.data.id).map((x) => x.id)) === J([p1]), '單上的 paper_files 與綁的檔都只剩第一張', lrow && lrow.body_json);
  const lv2 = post(app, 'DZY902', 'apvSubmit', { client_id: 'leave-dd-0001', type: 'personnel', subject: 'DZY927', body: lb, files: [] });
  ok(lv2.ok && lv2.data.id === lv.data.id, '同 client_id 原樣重送離職單（清單仍是兩個檔號）→ 回原單', lv2);
}

// ═══ 4. 上傳額度 ═════════════════════════════════════════════
console.log('\n── 4. 上傳額度 ──');
{
  // 4a 上傳後沒用到的不算每日額度
  const app = mk();
  let n = 0, last = null;
  for (let i = 0; i < 100; i++) { last = app.sb.apvFileRegister_(EMP, { kind: 'receipt', bytes: 1000, sha256: sha('q-' + i) }); if (!last.ok) break; n++; }
  ok(n === 100, '同一天上傳 100 張、都沒用在任何單上 → 都登記成功（修正前第 61 張被擋）', { n, last });
  // 4b 沒掛上的有同時上限 120
  for (let i = 100; i < 125; i++) { last = app.sb.apvFileRegister_(EMP, { kind: 'receipt', bytes: 1000, sha256: sha('q-' + i) }); if (!last.ok) break; n++; }
  ok(n === 120 && last.error === 'quota' && /還沒送出的照片太多/.test(last.message), '沒掛上的累積到 120 張 → 第 121 張 quota，訊息講明原因', { n, last });
  ok(app.sb.apvFileRegister_('DZY901', { kind: 'receipt', bytes: 1000, sha256: sha('other') }).ok, '別人不受影響');
  // 4c 作廢（rename 失敗）的不算
  const app2 = mk();
  for (let i = 0; i < 130; i++) { const r = app2.sb.apvFileRegister_(EMP, { kind: 'receipt', bytes: 1000, sha256: sha('w-' + i) }); if (!r.ok) throw new Error('登記失敗 ' + J(r)); app2.sb.apvFileAbort_(r.id); }
  ok(app2.sb.apvFileRegister_(EMP, { kind: 'receipt', bytes: 1000, sha256: sha('w-last') }).ok, '登記後作廢的 130 張不占名額');
}
{
  // 4d 每日 60 張只算掛在單上的：12 張單 × 5 張 = 60 → 第 61 張被擋
  const app = mk();
  for (let i = 0; i < 12; i++) {
    const fs = [0, 1, 2, 3, 4].map(() => upload(app, EMP));
    const r = send(app, EMP, 'quota-form-' + String(i).padStart(2, '0') + '-x', advBody(100 + i), fs);
    if (!r.ok) throw new Error('送單失敗 ' + J(r));
  }
  const blocked = app.sb.apvFileRegister_(EMP, { kind: 'receipt', bytes: 1000, sha256: sha('over') });
  ok(blocked.ok === false && blocked.error === 'quota' && /掛在單上/.test(blocked.message), '今天已有 60 張掛在單上 → 第 61 張 quota', blocked);
  ok(app.sb.apvFileRegister_('DZY901', { kind: 'receipt', bytes: 1000, sha256: sha('o2') }).ok, '別人不受影響');
  // 隔天歸零（以建立日算）
  app.now += 24 * 3600 * 1000;
  ok(app.sb.apvFileRegister_(EMP, { kind: 'receipt', bytes: 1000, sha256: sha('o3') }).ok, '隔天歸零');
}
{
  // 4e 送單失敗（金額不合法等）重傳照片，不吃每日額度：連續 70 次「上傳→送單失敗」，之後還能正常送單
  const app = mk();
  let allFail = true, upErr = '';
  const up = () => { try { return upload(app, EMP); } catch (e) { upErr = e.message; return null; } };
  for (let i = 0; i < 70; i++) {
    const fid = up();
    if (!fid) break;
    const r = send(app, EMP, 'quota-fail-' + String(i).padStart(2, '0') + '-x', advBody(0), [fid]);
    if (r.ok) allFail = false;
  }
  ok(allFail && !upErr, '70 次「上傳→送單失敗（金額 0）」：上傳都成功、都沒有建單', upErr);
  const gid = up();
  const good = gid ? send(app, EMP, 'quota-fail-good-x', advBody(300), [gid]) : { ok: false, error: upErr };
  ok(good.ok, '失敗重傳 70 次之後，還能附照片正常送單（修正前上傳會被擋）', good);
}

c.done();
