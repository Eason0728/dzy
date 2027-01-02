// node test/apv-unitpay-cost-front.test.mjs —— 單位請款比照個人代墊的前端（docs/approvals/unitpay-cost-unit.md 第 4 節）
// 真前端（submit.js 的 mountSubmit，跑在迷你 DOM 上）＋真後端（.gs 進 vm＋假試算表）。
// 「舊後端／舊前端」＝ git BASE（c4bd0247）的 .gs 與 modules，取不到就失敗，不略過。
// 舊分頁那一組的行為在 apv-unitpay-old-group.test.mjs。
// 只跑某幾節：node test/apv-unitpay-cost-front.test.mjs 1 5
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import {
  mem, OLD_GS, NEW_FRONT, OLD_FRONT, cardHtml, bodyHtml, bodyFields, panelHtml, rowHtml, tableRowHtml, toCsv, costText, remit, esc, fmt, ok, done, section, sleep, tick, routeWait, TIMEOUT, UID, ADD, MANAGER, world, open, F, fill, fillRow, ser, norm, dlg, sentOk, KEY1, KEY2, draft, ids, J1, freshApp, peopleWith, J, eq, post, send, decide
} from './fixtures/apv-unitpay-front-harness.mjs';

// ===== 1 =====
await section(1, '沒有能力旗標（舊後端）：畫面與送出內容跟 c4bd0247 逐字相同', async () => {
  const run = async (front) => {
    const w = world({ dir: OLD_GS, front });
    const s = await open(w, 'unitpay');
    const blank = ser(s.q('[data-role="form"]'));
    await fill(s);
    await routeWait();
    const filled = ser(s.q('[data-role="form"]'));
    const route = s.route();
    await s.send();
    return { w, blank, filled, route };
  };
  const was = await run(OLD_FRONT.mountSubmit);
  const now = await run(NEW_FRONT.mountSubmit);
  ok(now.blank === was.blank, '空白表單的結構與舊前端相同');
  ok(now.filled === was.filled, '填完後的表單結構相同（沒有歸屬單位、再加一筆、自訂類別）');
  ok(now.route === was.route, '路線預告文字相同', [was.route, now.route]);
  ok(was.w.sent.length === 1 && now.w.sent.length === 1 && norm(now.w.sent) === norm(was.w.sent), 'apvSubmit 內容逐字相同（鍵與順序）', [norm(was.w.sent), norm(now.w.sent)]);
  ok(J(Object.keys(now.w.sent[0].body)) === J(['category', 'amount', 'desc', 'pay_date', 'vendor_name', 'spend_date']) && !('batch' in now.w.sent[0]), 'body 沒有新欄位、沒有 batch');
  ok(eq(now.w.previews, was.w.previews), '預告請求相同', [was.w.previews, now.w.previews]);
  ok(norm(now.w.dialogs.map((d) => d.text)) === norm(was.w.dialogs.map((d) => d.text)) && sentOk(now.w).length === 1, '確認框相同、照常送出');
});

// ===== 2 =====
await section(2, '有旗標但沒資格：只有自訂類別，沒有歸屬單位與再加一筆', async () => {
  const w = world({ who: 'DZY902' });
  const s = await open(w, 'unitpay');
  ok(!s.q('[data-role="cost-unit"]') && !s.q('[data-act="add-entry"]'), '沒有歸屬單位欄、沒有再加一筆');
  ok(s.options(F.cat).includes('＋ 新增自訂類別'), '有「＋ 新增自訂類別」');
  s.set(F.cat, '__new');
  ok(!s.q('[data-role="cat-new"]').hidden, '選了自訂類別就出現名稱欄');
  await fill(s, { cat: '__new', note: '' });
  await s.send();
  ok(w.sent.length === 0 && /請填自訂類別名稱/.test(s.msg()), '沒填名稱擋下', s.msg());
  s.set(F.note, '招牌清洗');
  await s.send();
  ok(w.sent[0].body.category === 'other' && w.sent[0].body.category_note === '招牌清洗' && w.sent[0].body.cost_unit === 'mala-gf', '送 other＋category_note；沒有欄位可選也講明算自己單位', w.sent[0].body);
  ok(w.forms().length === 1 && w.body(w.forms()[0].id).category_note === '招牌清洗' && sentOk(w).length === 1, '後端收到自訂名稱');
});

// ===== 3 =====
await section(3, '選別的單位：預告寫出第 2 關是哪個單位的會計；送出帶 cost_unit', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  ok(eq(s.options(F.cost).map((t) => t.replace(/（我的單位）$/, '')).length, 3), '下拉＝自己單位＋金山＋六張犁', s.options(F.cost));
  await fill(s);
  await routeWait();
  ok(!/金山 單位會計/.test(s.route()) && /單位會計/.test(s.route()), '選自己單位：第 2 關照舊只寫單位會計', s.route());
  s.set(F.cost, 'mzt-js');
  await routeWait();
  ok(/金山 單位會計/.test(s.route()) && /測試尾/.test(s.route()), '選金山：預告寫「金山 單位會計」與會計姓名', s.route());
  ok(w.previews[w.previews.length - 1].cost_unit === 'mzt-js', '預告帶 cost_unit');
  await s.send();
  ok(/費用歸屬單位：墨竹亭.*金山/.test(dlg(w).text) && /金山 單位會計/.test(dlg(w).text), '確認框寫歸屬單位與第 2 關', dlg(w).text);
  ok(w.sent[0].body.cost_unit === 'mzt-js' && !('batch' in w.sent[0]), '單張：帶 cost_unit、不帶 batch', w.sent[0]);
  ok(w.got[0].data.cost_unit === 'mzt-js' && sentOk(w).length === 1 && !w.dialogs.some((d) => d.title === '要請你處理'), '回應相符：顯示已送出');
});

// ===== 3b =====
await section(3, '沒設單位會計的別單位不能選；後端以此拒絕時原文顯示、內容保留、可改選', async () => {
  const LZL = /台北六張犁還沒設單位會計，不能把費用算在這個單位/;
  const opt = (s, v) => s.q(F.cost).querySelectorAll('option').find((o) => o.getAttribute('value') === v);
  {
    const w = world({ noLzl: true, noOwn: true });
    const s = await open(w, 'unitpay');
    ok(opt(s, 'mzt-lzl').hasAttribute('disabled') && /還沒設單位會計/.test(opt(s, 'mzt-lzl').textContent), '六張犁列出但不能選、旁邊寫原因');
    ok(!opt(s, 'mzt-js').hasAttribute('disabled') && !opt(s, 'mzt-hq').hasAttribute('disabled'), '有會計的、自己單位照常可選');
    await fill(s);
    await routeWait();
    ok(/沒有設定單位會計，直接到財務部主管/.test(s.route()) && !/費用歸屬單位沒有/.test(s.route()), '自己單位沒會計：照舊提示略過', s.route());
    s.stop();
    await s.tab('advance');
    const a = await open(w, 'advance');
    await tick();
    ok(a.q('[data-field="cost_unit"]') && !a.q('[data-field="cost_unit"]').querySelectorAll('option').some((o) => o.hasAttribute('disabled')), '個人代墊的選單不受影響');
    a.stop();
  }
  {   // 畫面開著時會計被拿掉：預告、送出都原文顯示，內容保留，改選可送
    const w = world();
    const s = await open(w, 'unitpay');
    await fill(s);
    w.setAcct('mzt-lzl', []);
    s.set(F.cost, 'mzt-lzl');
    await routeWait();
    ok(LZL.test(s.route()), '預告被拒：路線卡顯示後端原文', s.route());
    await s.send();
    ok(LZL.test(s.msg()) && w.sent.length === 0 && s.q(F.vendor).value === '範例冷凍行' && s.q(F.amount).value === '1200', '按送出：原文顯示、內容保留、沒送單', s.msg());
    s.set(F.cost, 'mzt-js');
    await s.send();
    ok(w.forms().length === 1 && w.body(w.forms()[0].id).cost_unit === 'mzt-js' && sentOk(w).length === 1, '改選後送出成功');
    s.stop();
  }
  {   // 預告過了、送出才被拒
    const w = world();
    const s = await open(w, 'unitpay');
    await fill(s, { cost: 'mzt-lzl' });
    w.plan.push((real) => { w.setAcct('mzt-lzl', []); return real(); });
    await s.send();
    ok(w.got[0].error === 'bad_request' && LZL.test(s.msg()) && !!s.q(F.amount) && s.q(F.amount).value === '1200' && w.forms().length === 0, '送出被拒：原文顯示、表單仍可改（不鎖住）', [w.got[0], s.msg()]);
    s.set(F.cost, 'mzt-js');
    await s.send();
    ok(w.forms().length === 1 && sentOk(w).length === 1, '改選後送出成功');
    s.stop();
  }
  {   // 多張：其中一張被拒，其他照送
    const w = world();
    const s = await open(w, 'unitpay');
    await s.add(); await s.add();
    await fillRow(s, 0, { cost_unit: 'mzt-js' }); await fillRow(s, 1, { cost_unit: 'mzt-lzl' }); await fillRow(s, 2);
    w.plan.push('ok', (real) => { w.setAcct('mzt-lzl', []); return real(); });
    await s.send();
    ok(w.forms().length === 2 && s.rows()[1].getAttribute('data-status') === 'failed' && LZL.test(s.rows()[1].textContent) && !!s.rows()[1].querySelector('[data-bf="cost_unit"]'), '只有第 2 張沒送出、原文顯示、可改', s.rows()[1].textContent);
    s.set(s.rows()[1].querySelector('[data-bf="cost_unit"]'), 'mzt-js');
    await s.send();
    ok(w.forms().length === 3 && eq(w.sent[w.sent.length - 1].batch, { n: 3, i: 2 }), '改選後只補第 2 張', w.forms().length);
    s.stop();
  }
  {   // 送出前預告就被拒（會計在確認前被拿掉）：指出第幾張、一張都不送
    const w = world();
    const s = await open(w, 'unitpay');
    await s.add();
    await fillRow(s, 0, { cost_unit: 'mzt-js' }); await fillRow(s, 1, { cost_unit: 'mzt-lzl' });
    w.setAcct('mzt-lzl', []);
    await s.send();
    ok(w.sent.length === 0 && /^第 2 筆：/.test(s.msg()) && LZL.test(s.msg()) && s.rows()[1].querySelector('[data-bf="amount"]').value === '1001', '指出第 2 筆、內容保留', s.msg());
    s.stop();
  }
});

// ===== 3c =====
await section(3, '逾時（沒到後端）後重送才被拒：解鎖、內容保留、可改選', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { cost: 'mzt-lzl', cat: '__new', note: '招牌清洗' });
  w.plan.push('drop');
  await s.send();
  ok(!s.q(F.amount) && s.rows()[0].getAttribute('data-status') === 'unsure', '結果不明：鎖住');
  w.setAcct('mzt-lzl', []);
  await s.send();
  ok(w.got[0].error === 'bad_request' && w.got[0].data.reason === 'unit_no_acct' && w.forms().length === 0, '後端明確拒絕、沒有留單', w.got[0]);
  ok(!!s.q(F.amount) && s.q(F.amount).value === '1200' && s.q(F.note).value === '招牌清洗' && /還沒設單位會計/.test(s.msg()), '回一般表單、內容保留、原文顯示', s.msg());
  s.set(F.cost, 'mzt-js');
  await s.photo();
  await s.send();
  ok(w.forms().length === 1 && w.body(w.forms()[0].id).cost_unit === 'mzt-js', '改選後送出一張', w.forms().length);
  s.stop();
});

// ===== 4 =====
await section(4, '回應的 cost_unit 跟選的不一樣：明確警告附單號，不顯示已送出', async () => {
  for (const [name, patch] of [['沒回', (d) => { delete d.cost_unit; }], ['回別的單位', (d) => { d.cost_unit = 'mzt-lzl'; }]]) {
    const w = world();
    const s = await open(w, 'unitpay');
    await fill(s, { cost: 'mzt-js' });
    w.plan.push((real) => { const r = JSON.parse(J(real())); patch(r.data); return r; });
    await s.send();
    const d = w.dialogs.find((x) => x.title === '要請你處理');
    ok(!!d && d.text.includes(w.got[0].data.id) && /撤回重送/.test(d.text), `${name}：警告框附單號`, d);
    ok(sentOk(w).length === 0, `${name}：沒有「已送出」`, w.toasts);
  }
  // 畫面開著、後端中途退版
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { cost: 'mzt-js' });
  const oldApp = freshApp({ v2: '1', dir: OLD_GS, people: peopleWith({}, ADD), now: w.app.now });
  oldApp.props.APV_UNITPAY_V2_ON = '1';
  w.plan.push((_real, p) => {
    const f = oldApp.sb.apvFileRegister_(MANAGER, { kind: 'receipt', bytes: 1000, sha256: 'b'.repeat(64) }).id;
    oldApp.sb.apvFileCommit_(f);
    const r = w.shape(post(oldApp, MANAGER, 'apvSubmit', Object.assign({}, p, { files: [f] })));
    w.got.push(r);
    return r;
  });
  await s.send();
  const d = w.dialogs.find((x) => x.title === '要請你處理');
  ok(w.got[0].ok === true && !!d && d.text.includes(w.got[0].data.id) && sentOk(w).length === 0, '畫面開著、後端退版默默忽略 cost_unit：警告', [w.got[0], d]);
});

// ===== 4b =====
await section(4, '時序：能力旗標晚到；送出中切走單種，回應不符也要講', async () => {
  {
    const w = world();
    const api = w.api;
    let release;
    w.api = async (m, a, p) => { if (a === 'apvCostUnits') await new Promise((r) => { release = r; }); return api(m, a, p); };
    const s = await open(w, 'unitpay');
    ok(!!s.q('[data-role="cap-wait"]') && !s.q(F.amount) && s.q('[data-act="send"]').hasAttribute('disabled'), '旗標還沒到：只寫讀取中、沒有欄位、不能送');
    release();
    await tick();
    ok(!s.q('[data-role="cap-wait"]') && s.q(F.amount) && s.q(F.cost) && s.q('[data-act="add-entry"]') && s.options(F.cat).includes('＋ 新增自訂類別') && !s.q('[data-act="send"]').hasAttribute('disabled'), '旗標到了：整張表單（含歸屬單位、再加一筆、自訂類別）');
    s.stop();
  }
  for (const many of [false, true]) {
    const w = world();
    const s = await open(w, 'unitpay');
    if (many) { await s.add(); await fillRow(s, 0, { cost_unit: 'mzt-js' }); await fillRow(s, 1); }
    else await fill(s, { cost: 'mzt-js' });
    let release;
    w.plan.push((real) => new Promise((resolve) => { release = () => { const r = JSON.parse(J(real())); delete r.data.cost_unit; resolve(r); }; }));
    await s.send();
    if (!many) {
      await s.tab('advance');
      release();
      await tick(); await tick();
      const id = w.got[0].data.id;
      ok(w.toasts.some((t) => t.includes(id) && /撤回重送/.test(t)) && sentOk(w).length === 0, '單張切走後回應不符：警告附單號、不顯示已送出', w.toasts);
    } else {
      s.stop();   // 整個送單畫面離開
      release();
      await tick(); await tick();
      const id = w.got[0].data.id;
      ok(w.toasts.some((t) => t.includes(id) && /撤回重送/.test(t)) && sentOk(w).length === 0 && w.sent.length === 1, '多張離開畫面後回應不符：警告附單號、不再往下送', w.toasts);
    }
    s.stop();
  }
});

// ===== 5 =====
await section(5, '一次送多張：batch:{n,i}、第 11 張擋、中途逾時重送不多開單', async () => {
  {
    const w = world();
    const s = await open(w, 'unitpay');
    for (let i = 0; i < 9; i++) await s.add();
    ok(s.rows().length === 10, '最多加到 10 張', s.rows().length);
    ok(!s.q('[data-act="add-entry"]'), '第 11 張沒有按鈕可加');
    ok(s.rows()[1].querySelector('[data-bf="vendor_name"]') && s.rows()[1].querySelector('[data-bf="pay_date"]') && s.rows()[1].querySelector('[data-bf="spend_date"]') && s.rows()[1].querySelector('[data-bf="cost_unit"]') && /單據照片/.test(s.rows()[1].textContent), '每張各有廠商、付款日、費用日期、歸屬單位、照片');
    s.stop();   // 不停掉的話，它晚到的存草稿計時器會蓋掉下一段
  }
  {
    const w = world();
    const s = await open(w, 'unitpay');
    await s.add(); await s.add();
    await fillRow(s, 0, { cost_unit: 'mzt-js' });
    await fillRow(s, 1, { category: '__new', category_note: '招牌清洗' });
    await fillRow(s, 2, { cost_unit: 'mzt-lzl' });
    w.plan.push('ok', 'lost', 'lost');
    await s.send();
    ok(/第 1 筆｜.*金山｜範例廠商1｜NT\$ 1,000/.test(dlg(w).text) && /金山 單位會計/.test(dlg(w).text) && /六張犁 單位會計（測試箕）/.test(dlg(w).text), '確認清單逐筆列歸屬單位、廠商、第 2 關', dlg(w).text);
    ok(eq(w.sent.map((x) => x.batch), [{ n: 3, i: 1 }, { n: 3, i: 2 }, { n: 3, i: 2 }]), '每張帶 batch；逾時自動用同一 client_id 再問一次', w.sent.map((x) => x.batch));
    ok(ids(w)[1] === ids(w)[2] && w.forms().length === 2, '停在第 2 張；後端收了 2 張', w.forms().length);
    ok(s.rows()[1].getAttribute('data-status') === 'unsure' && !s.rows()[1].querySelector('[data-bf="amount"]') && /招牌清洗/.test(s.rows()[1].textContent), '不確定那張鎖住、顯示自訂類別名稱');
    const before = ids(w).slice(0, 2);
    const s2 = await s.reload('unitpay');
    ok(s2.rows().length === 3 && s2.rows()[1].getAttribute('data-status') === 'unsure', '重新整理後帶回 3 張', s2.rows().length);
    await s2.photo(s2.rows()[2]);
    await s2.send();
    const again = w.sent.slice(3);
    ok(again.length === 2 && again[0].client_id === before[1] && eq(again.map((x) => x.batch), [{ n: 3, i: 2 }, { n: 3, i: 3 }]), '重送：原 client_id、只送沒成功的、位置不變', again.map((x) => [x.client_id, x.batch]));
    ok(w.forms().length === 3 && new Set(w.forms().map((f) => f.client_id)).size === 3, '總共 3 張，沒有多開', w.forms().length);
    ok(eq(w.forms().map((f) => JSON.parse(f.body_json).cost_unit || ''), ['mzt-js', '', 'mzt-lzl']), '歸屬單位逐張正確');
    ok(w.navs.includes('mine') && draft() === null, '全部成功：清草稿、到我的單');
    s2.stop();
  }
  {
    const w = world();
    const s = await open(w, 'unitpay');
    await s.add();
    await fillRow(s, 0); await fillRow(s, 1, { cost_unit: 'mzt-js' });
    w.plan.push('drop', 'drop');
    await s.send();
    ok(w.forms().length === 0, '請求沒到後端');
    await s.send();
    ok(w.forms().length === 2 && new Set(ids(w)).size === 2, '重送後剛好 2 張', w.forms().length);
  }
  {   // 單張逾時照舊鎖住；鎖住的那張重送不多開
    const w = world({ dup: 'unitpay' });
    const s = await open(w, 'unitpay');
    await fill(s, { cost: 'mzt-js' });
    w.plan.push('lost');
    await s.send();
    ok(!s.q(F.amount) && s.rows().length === 1 && /金山/.test(s.rows()[0].textContent), '單張逾時：表單鎖住（dup_check 開著也不放寬）');
    await s.send();
    ok(w.forms().length === 1 && w.sent.length === 2 && ids(w)[0] === ids(w)[1] && !('batch' in w.sent[1]) && w.sent[1].body.cost_unit === 'mzt-js', '重送：同 client_id、不帶 batch、帶同一歸屬單位', w.sent[1]);
    ok(sentOk(w).length === 1, '顯示已送出');
  }
  {   // 多張中某一張回應沒記到歸屬單位
    const w = world();
    const s = await open(w, 'unitpay');
    await s.add();
    await fillRow(s, 0, { cost_unit: 'mzt-js' }); await fillRow(s, 1);
    w.plan.push((real) => { const r = JSON.parse(J(real())); delete r.data.cost_unit; return r; });
    await s.send();
    ok(w.sent.length === 1 && s.rows()[0].getAttribute('data-status') === 'warn' && s.msg().includes(w.got[0].data.id), '停下並在那一張寫單號警告', s.msg());
  }
});

// ===== 6 =====
await section(6, '自訂類別與費用歸屬：各畫面顯示一致', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { cat: '__new', note: '招牌清洗', cost: 'mzt-js' });
  await s.send();
  const id = w.got[0].data.id;
  const get = (who) => post(w.app, who, 'apvGet', { id }).data;
  const f = get(MANAGER).form;
  ok(bodyHtml(f, esc).includes('招牌清洗'), '明細（bodyHtml）');
  ok(bodyFields(f, esc).rows.some(([k, v]) => k === '類別' && v === '招牌清洗'), '清單右側面板（我的單、待我簽、全部單據）');
  const panel = panelHtml(f, get(MANAGER), 'mine', esc, fmt, {});
  ok(panel.includes('招牌清洗') && /費用歸屬<\/dt><dd>墨竹亭[^<]*金山<\/dd>/.test(panel) && !panel.includes('代墊'), '面板寫費用歸屬單位、不寫代墊');
  ok(costText(f.cost_unit, 'unitpay').startsWith('費用歸屬 ') && costText(f.cost_unit).endsWith(' 代墊'), 'costText 依單種換說法');
  for (const [name, html] of [['卡片', cardHtml(f, 'mine', esc, fmt)], ['列表', rowHtml(f, 'mine', esc, fmt, {})], ['全部單據列', tableRowHtml(f, esc, fmt, {})]]) ok(/費用歸屬 墨竹亭/.test(html) && !html.includes('代墊'), `${name}看得出費用歸屬單位`);
  decide(w.app, 'DZY924', id, 'approve');
  ok(get('DZY928').form.can.decide === true, '第 2 關輪到金山的會計');
  const sign = panelHtml(get('DZY928').form, get('DZY928'), 'sign', esc, fmt, {});
  ok(sign.includes('招牌清洗') && sign.includes('金山'), '待我簽（歸屬單位會計）看得到名稱與單位');
  decide(w.app, 'DZY928', id, 'approve');
  decide(w.app, 'DZY912', id, 'approve');
  const rows = post(w.app, 'DZY928', 'apvRemitList', { state: 'all' }).data.rows;
  const row = rows.find((r) => r.id === id);
  ok(!!row && row.unit === 'mzt-js' && row.category === '招牌清洗', '匯款清單列在歸屬單位、科目＝自訂名稱', row);
  ok(/（費用歸屬 墨竹亭[^）]*金山）/.test(remit.senderUnitText(row)) && !remit.senderUnitText(row).includes('代墊'), '匯款清單寫費用歸屬、不寫代墊', remit.senderUnitText(row));
  ok(remit.senderUnitText(Object.assign({}, row, { type: 'advance' })).includes('代墊'), '個人代墊那一列照舊寫代墊');
  ok(remit.toCsv([row]).includes('招牌清洗') && remit.toCsv([row]).includes('送件人單位'), '匯款清單 CSV');
  post(w.app, 'DZY928', 'apvRemitMark', { id, rev: 1, paid_date: '2026-12-15' });
  const exp = post(w.app, 'DZY912', 'apvExport', { month: '2026-12' }).data.rows;
  const csv = toCsv(exp);
  ok(csv.includes('招牌清洗') && /金山/.test(csv.split('\r\n')[1]), '全部單據 CSV', csv);
});

// ===== 7 =====
await section(7, '退回再送：歸屬單位四種情況、欄位填回', async () => {
  const make = async (cost, extra) => {
    const w = world();
    const s = await open(w, 'unitpay');
    await fill(s, Object.assign({ spend: '2026-11-20', cat: '__new', note: '招牌清洗' }, cost ? { cost } : {}));
    await s.send();
    s.stop();
    const id = w.got[0].data.id;
    const r = decide(w.app, 'DZY924', id, 'reject', '測試退回');
    if (!r.ok) throw new Error(J(r));
    if (extra) extra(w);
    w.sent.length = 0; w.dialogs.length = 0; w.toasts.length = 0;
    return { w, id, s: await open(w, 'unitpay', { resubmit: id }) };
  };
  const cases = [
    ['原本自己單位、不改', '', null, 'mzt-hq', ''],
    ['原本金山、不改', 'mzt-js', null, 'mzt-js', 'mzt-js'],
    ['金山改回自己', 'mzt-js', 'mzt-hq', 'mzt-hq', ''],
    ['金山改六張犁', 'mzt-js', 'mzt-lzl', 'mzt-lzl', 'mzt-lzl']
  ];
  for (const [name, prior, pick, want, stored] of cases) {
    const { w, id, s } = await make(prior);
    ok(s.q(F.cost).value === (prior || 'mzt-hq') && s.q(F.spend).value === '2026-11-20' && s.q(F.note).value === '招牌清洗' && s.q(F.cat).value !== 'repair' && !s.q('[data-act="add-entry"]'), `${name}：原單的歸屬、自訂類別、費用日期填回`, [s.q(F.cost).value, s.q(F.cat).value]);
    if (pick) s.set(F.cost, pick);
    await s.send();
    const p = w.sent[0];
    ok(!!p && p.body.cost_unit === want && !('batch' in p), `${name}：送出明帶 cost_unit＝${want}`, p && p.body);
    ok((w.body(id).cost_unit || '') === stored && w.body(id).category_note === '招牌清洗' && sentOk(w).length === 1 && !w.dialogs.some((d) => d.title === '要請你處理'), `${name}：後端存 ${stored || '自己單位'}、沒有誤警告`, w.body(id));
  }
  {   // 歸屬單位開關關掉：沿用原單的仍可再送
    const { w, id, s } = await make('mzt-js', (x) => { x.app.props.APV_ADV_COST_UNIT_ON = '0'; });
    ok(s.q(F.cost) && s.q(F.cost).value === 'mzt-js' && eq(s.q(F.cost).querySelectorAll('option').map((o) => o.getAttribute('value')), ['mzt-hq', 'mzt-js']), '開關關：只列自己單位與原單的');
    await s.send();
    ok(w.sent.length === 1 && w.sent[0].body.cost_unit === 'mzt-js' && w.body(id).cost_unit === 'mzt-js' && sentOk(w).length === 1, '沒改就明帶原單的、後端照收', w.sent);
  }
  {   // 固定三關關掉：後端拒絕，畫面顯示原因；改回自己單位可以送
    const { w, id, s } = await make('mzt-js', (x) => { x.app.props.APV_UNITPAY_V2_ON = '0'; });
    await s.send();
    ok(sentOk(w).length === 0 && /費用歸屬單位改成自己的單位/.test(s.msg()), '固定三關關：顯示後端的原因', s.msg());
    s.set(F.cost, 'mzt-hq');
    await s.send();
    ok(w.sent[w.sent.length - 1].body.cost_unit === 'mzt-hq' && !w.body(id).cost_unit && sentOk(w).length === 1, '改回自己單位送出成功');
  }
});

// ===== 7b =====
await section(7, '退回再送：原歸屬單位已經沒會計，能改選或改回自己', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { cost: 'mzt-lzl' });
  await s.send();
  s.stop();
  const id = w.got[0].data.id;
  ok(decide(w.app, 'DZY924', id, 'reject', '測試退回').ok, '退回');
  w.setAcct('mzt-lzl', []);
  w.sent.length = 0; w.toasts.length = 0; w.dialogs.length = 0;
  const r = await open(w, 'unitpay', { resubmit: id });
  await routeWait();
  const cur = r.q(F.cost).querySelectorAll('option').find((o) => o.getAttribute('value') === 'mzt-lzl');
  ok(r.q(F.cost).value === 'mzt-lzl' && cur.hasAttribute('disabled') && /還沒設單位會計/.test(cur.textContent), '原單的單位填回並標明', cur.textContent);
  await r.send();
  ok(/台北六張犁」還沒設單位會計/.test(r.msg()) && w.sent.length === 0 && sentOk(w).length === 0 && r.q(F.amount).value === '1200', '沒改就送：講明原因、內容保留', r.msg());
  r.set(F.cost, 'mzt-hq');
  await r.send();
  ok(w.sent.length === 1 && w.sent[0].body.cost_unit === 'mzt-hq' && !w.body(id).cost_unit && sentOk(w).length === 1, '改回自己單位送出', w.sent[0]);
});

// ===== 7c =====
await section(7, '退回再送：換裝置（本機沒記過自訂類別）也把原單的名稱帶回並送出', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { cat: '__new', note: '招牌清洗' });
  await s.send();
  s.stop();
  const id = w.got[0].data.id;
  ok(decide(w.app, 'DZY924', id, 'reject', '測試退回').ok, '退回');
  mem.clear();
  w.sent.length = 0; w.toasts.length = 0;
  const r = await open(w, 'unitpay', { resubmit: id });
  ok(r.q(F.cat).value === '__new' && r.q(F.note).value === '招牌清洗' && !r.q('[data-role="cat-new"]').hidden, '表單帶回自訂名稱', [r.q(F.cat).value]);
  r.set(F.amount, '1300');
  await r.send();
  ok(w.sent[0].body.category === 'other' && w.sent[0].body.category_note === '招牌清洗' && w.body(id).category_note === '招牌清洗' && sentOk(w).length === 1, '送出帶 category_note、後端沒洗掉', w.sent[0] && w.sent[0].body);
});

// ===== 8 =====
await section(8, '草稿、登出入：自訂類別與歸屬單位不弄丟；資格沒了要講', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { cat: '__new', note: '招牌清洗', cost: 'mzt-js', photo: false });
  const s2 = await s.reload('unitpay');
  ok(s2.q(F.cost).value === 'mzt-js' && s2.q(F.note).value === '招牌清洗' && !s2.q('[data-role="cat-new"]').hidden, '重新整理後填回', [s2.q(F.cost).value, s2.q(F.cat).value]);
  await sleep(450);
  s2.stop();
  w.app.props.APV_ADV_COST_UNIT_ON = '0';
  const s3 = await open(w, 'unitpay');
  ok(!s3.q(F.cost) && /只能算在自己的單位/.test(s3.note()), '資格沒了：頁尾講明算自己單位', s3.note());
  await s3.photo();
  await s3.send();
  ok(/只能算在自己的單位/.test(dlg(w).text) && w.sent[0].body.cost_unit === 'mzt-hq', '確認框也講、送出講明算自己單位', dlg(w).text);
});

// ===== 9 外部審查（2027-01-02）的反例 =====
const move = (w, unit) => { w.app.sheets.staff._data.find((x) => x[w.app.sb.STF_COL.emp_no] === w.who)[w.app.sb.STF_COL.unit] = unit; };
const warned = (w) => w.dialogs.find((d) => d.title === '要請你處理');
async function returned(cost, front) {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, cost ? { cost } : {});
  await s.send();
  s.stop();
  const id = w.got[0].data.id;
  if (!decide(w.app, 'DZY924', id, 'reject', '測試退回').ok) throw new Error('退回失敗');
  w.sent.length = 0; w.dialogs.length = 0; w.toasts.length = 0; w.previews.length = 0;
  if (front) w.mount = front;
  return { w, id, rev: () => Number(w.forms().find((f) => f.id === id).rev) };
}
await section(9, '畫面開著時調職：實存一定等於畫面所選，不然就不送', async () => {
  {
    const { w, id, rev } = await returned('');
    const s = await open(w, 'unitpay', { resubmit: id });
    ok(s.q(F.cost).value === 'mzt-hq', '再送畫面選的是自己單位（品牌辦公室）');
    move(w, 'mzt-js');
    await s.send();
    ok(rev() === 1 && sentOk(w).length === 0 && /不在你負責的範圍/.test(s.msg()) && /重新整理/.test(s.msg()), '調到金山後按送出：不送、講原因並請他重新整理，不會記到金山', [s.msg(), w.body(id)]);
    s.stop();
    const s2 = await open(w, 'unitpay', { resubmit: id });
    await s2.send();
    ok(rev() === 2 && w.sent[w.sent.length - 1].body.cost_unit === 'mzt-js' && sentOk(w).length === 1, '重新整理後畫面是新單位，照送');
    s2.stop();
  }
  {   // 預告之後、送出當下才調職
    const { w, id, rev } = await returned('');
    const api = w.api;
    w.api = async (m, a, p) => { if (a === 'apvResubmit') move(w, 'mzt-js'); return api(m, a, p); };
    const s = await open(w, 'unitpay', { resubmit: id });
    await s.send();
    ok(w.sent[0].body.cost_unit === 'mzt-hq' && rev() === 1 && sentOk(w).length === 0, '確認後才調職：後端照畫面所選驗，拒絕', [s.msg(), w.body(id)]);
    s.stop();
  }
  {   // 新送：同一件事；一般同仁沒有欄位也一樣
    for (const who of [MANAGER, 'DZY902']) {
      const w = world({ who });
      const s = await open(w, 'unitpay');
      await fill(s);
      move(w, 'mzt-js');
      await s.send();
      ok(w.forms().length === 0 && sentOk(w).length === 0 && /重新整理/.test(s.msg()), `${who} 新送時調職：不送、請他重新整理`, s.msg());
      s.stop();
    }
  }
  {   // 有資格的人（指定名單）：照畫面所選存
    const w = world();
    w.app.props.APV_COST_ALL_UNIT_EMPS = MANAGER;
    const s = await open(w, 'unitpay');
    await fill(s);
    move(w, 'mala-hq');
    await s.send();
    ok(w.forms().length === 1 && w.body(w.forms()[0].id).cost_unit === 'mzt-hq' && /單位會計（測試壬）/.test(dlg(w).text) && sentOk(w).length === 1, '可選全部單位的人調職：存畫面上的原單位，預告的會計也是那個單位的', [s.msg(), w.dialogs]);
    s.stop();
  }
  {   // 後端實存跟所選不同（不管怎麼發生）：警告附單號
    for (const many of [false, true]) {
      const w = world();
      const s = await open(w, 'unitpay');
      if (many) { await s.add(); await fillRow(s, 0); await fillRow(s, 1); } else await fill(s);
      w.plan.push((real) => { const r = JSON.parse(J(real())); r.data.charge_unit = { unit: 'mzt-js', unit_name: '新竹金山', brand_name: '墨竹亭' }; return r; });
      await s.send();
      const id = w.got[0].data.id;
      ok(sentOk(w).length === 0 && (many ? s.msg().includes(id) && w.sent.length === 1 : warned(w) && warned(w).text.includes(id)), `${many ? '多張' : '單張'}選自己單位、回應說記在金山：警告附單號`, [s.msg(), w.toasts]);
      s.stop();
    }
  }
});

await section(10, '舊畫面再送歸別單位的退回單：拒絕並請他重新整理；自己單位的不受影響', async () => {
  {
    const { w, id, rev } = await returned('mzt-js', OLD_FRONT.mountSubmit);
    const s = await open(w, 'unitpay', { resubmit: id });
    await s.send();
    ok(w.sent.length === 1 && !('cost_unit' in w.sent[0].body), '舊畫面送出不帶歸屬單位');
    ok(rev() === 1 && sentOk(w).length === 0 && /請重新整理畫面後再送/.test(s.msg()), '後端拒絕、舊畫面顯示原因、沒有「已送出」', s.msg());
    s.stop();
    w.mount = NEW_FRONT.mountSubmit;
    const n = await open(w, 'unitpay', { resubmit: id });
    await n.send();
    ok(rev() === 2 && w.body(id).cost_unit === 'mzt-js' && /金山 單位會計/.test(dlg(w).text) && sentOk(w).length === 1, '重新整理成新畫面：預告與實存都是金山');
    n.stop();
  }
  {
    const { w, id, rev } = await returned('', OLD_FRONT.mountSubmit);
    const s = await open(w, 'unitpay', { resubmit: id });
    await s.send();
    ok(rev() === 2 && !w.body(id).cost_unit && sentOk(w).length === 1 && !warned(w), '自己單位的退回單：舊畫面照常再送、沒有警告');
    s.stop();
  }
  {   // 舊畫面新送、逾時後鎖住再問：回應多了 charge_unit 也不會誤警告
    const w = world({ front: OLD_FRONT.mountSubmit });
    const s = await open(w, 'unitpay');
    await fill(s);
    w.plan.push('lost');
    await s.send();
    await s.send();
    ok(w.forms().length === 1 && sentOk(w).length === 1 && !warned(w), '舊畫面逾時後再問：一張單、沒有誤警告', w.toasts);
    s.stop();
  }
});

await section(13, '別的單位都沒有會計：沒有「再加一筆」', async () => {
  const w = world();
  ['mzt-js', 'mzt-lzl'].forEach((u) => w.setAcct(u, []));
  const s = await open(w, 'unitpay');
  ok(s.q(F.cost) && s.q(F.cost).querySelectorAll('option').filter((o) => o.hasAttribute('disabled')).length === 2 && !s.q('[data-act="add-entry"]'), '單位列出但都不能選、不能一次多張');
  await fill(s);
  await s.send();
  ok(w.forms().length === 1 && sentOk(w).length === 1, '自己單位單張照常');
  s.stop();
});

// ===== 16 能力還沒讀到、讀取失敗 =====
await section(16, '能力未知：不畫表單、不碰任何草稿；打到一半的字不丟', async () => {
  const seed = () => { mem.set(KEY1, J({ vendor_name: '舊組' })); mem.set(KEY2, J({ vendor_name: '新組' })); };
  const gate = (w, reply) => { const api = w.api; const g = { reply }; w.api = async (m, a, p) => (a === 'apvCostUnits' && g.reply ? g.reply : api(m, a, p)); return g; };
  {
    const w = world(), g = gate(w, TIMEOUT);
    seed();
    const before = J(Array.from(mem.entries()));
    const s = await open(w, 'unitpay');
    await tick();
    ok(!!s.q('[data-role="cap-fail"]') && !s.q(F.vendor) && s.q('[data-act="send"]').hasAttribute('disabled') && !s.q('[data-act="clear-draft"]'), '讀取失敗：只有重試，沒有欄位、不能送、不能清');
    await sleep(450);
    s.stop();
    ok(J(Array.from(mem.entries())) === before, '兩組草稿原封不動');
    const s2 = await open(w, 'unitpay');
    g.reply = null;
    await s2.click('[data-act="reload-cap"]');
    await tick();
    ok(s2.q(F.vendor) && s2.q(F.vendor).value === '新組' && mem.has(KEY1), '重試成功：帶出新版那組', s2.q(F.vendor) && s2.q(F.vendor).value);
    s2.stop();
  }
  {   // 回 ok 但內容不完整（沒有 own）：不能當成「沒有旗標」
    const w = world(); gate(w, { ok: true, data: {} }); seed();
    const s = await open(w, 'unitpay');
    await tick();
    ok(!!s.q('[data-role="cap-fail"]') && !s.q(F.vendor), '回應不完整：視為還不知道，不挑組');
    s.stop();
  }
  for (const reply of [{ ok: false, error: '不支援的操作' }, { ok: false, error: 'forbidden' }]) {
    const w = world(); gate(w, reply); seed();
    const s = await open(w, 'unitpay');
    ok(s.q(F.vendor) && s.q(F.vendor).value === '舊組' && !s.q(F.cost), `後端明確沒有這項（${reply.error}）：照舊畫面、用原本那組`);
    s.stop();
  }
  {   // 個人代墊打到一半就切過來（還在讀）
    const w = world();
    const api = w.api;
    let release;
    w.api = async (m, a, p) => { if (a === 'apvCostUnits') await new Promise((r) => { release = r; }); return api(m, a, p); };
    const s = await open(w, 'advance');
    s.set('[data-field="amount"]', '777');
    await s.tab('unitpay');
    const d = mem.get(`dzy.u.${UID}.apv_draft_advance`);
    ok(d && JSON.parse(d).amount === '777', '切到等待畫面前，上一頁剛打的字已存', d);
    await sleep(450);
    ok(!mem.has(KEY1) && !mem.has(KEY2), '等待中不寫任何單位請款草稿');
    await s.tab('advance');
    ok(s.q('[data-field="amount"]').value === '777', '切回個人代墊：字還在');
    release();
    await tick();
    s.stop();
  }
  {   // 改完再送成功：不清另一筆還沒送的新單草稿
    const { w, id } = await returned('mzt-js');
    mem.set(KEY2, J({ vendor_name: '還沒送的新單' }));
    const s = await open(w, 'unitpay', { resubmit: id });
    await s.send();
    ok(w.sent.length === 1 && sentOk(w).length === 1 && J1(KEY2) && J1(KEY2).vendor_name === '還沒送的新單', '再送成功後草稿還在', mem.get(KEY2));
    s.stop();
  }
});

await section(18, '能力讀超過 8 秒：改口並給重試；晚回的舊結果不算數', async () => {
  const realTimer = globalThis.setTimeout;
  let slow = 0;
  globalThis.setTimeout = (f, ms, ...a) => { if (ms === 8000) { slow++; return realTimer(f, 250, ...a); } return realTimer(f, ms, ...a); };
  try {
    for (const late of [{ ok: false, error: '請求逾時，請稍後再試' }, { ok: false, error: '不支援的操作' }]) {
      const w = world();
      const api = w.api;
      const held = [];
      w.api = (m, a, p) => (a === 'apvCostUnits' ? new Promise((res) => held.push(res)) : api(m, a, p));
      const real = () => api('approvals', 'apvCostUnits', {});
      const s = await open(w, 'unitpay');
      ok(s.q('[data-role="cap-wait"]') && !s.q('[data-act="reload-cap"]'), '8 秒內：讀取中');
      await sleep(300);
      const text = s.q('[data-role="cap-slow"]');
      ok(slow >= 1 && text && text.textContent === '讀取比較慢，請稍候，或按重試' && s.q('[data-act="reload-cap"]'), '超過 8 秒：改口＋重試鈕');
      if (text) {
        await s.click('[data-act="reload-cap"]');
        ok(held.length === 2 && s.q('[data-role="cap-wait"]'), '重試：再讀一次', held.length);
        held[0](late);
        await tick();
        ok(s.q('[data-role="cap-wait"]') && !s.q(F.vendor), '舊的先回：不算數');
        held[1](await real());
        await tick();
        ok(s.q(F.vendor) && s.q(F.cost), '新的回來：整張表單');
        s.stop();
        const s2 = await open(w, 'unitpay');
        await sleep(300);
        await s2.click('[data-act="reload-cap"]');
        held[held.length - 1](await real());
        await tick();
        held[held.length - 2](late);
        await tick();
        ok(s2.q(F.vendor) && s2.q(F.cost), `舊的晚回（${late.error}）：不蓋掉`);
        s2.stop();
      } else s.stop();
    }
  } finally { globalThis.setTimeout = realTimer; }
});

done();
