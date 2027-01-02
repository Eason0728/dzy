// node test/apv-unitpay-old-group.test.mjs —— 單位請款新舊兩組草稿：新畫面完全不接手舊組，只讀來提醒（docs/approvals/unitpay-cost-unit.md 4.7）
// 假環境同 apv-unitpay-cost-front.test.mjs（真前端＋真後端）。只跑某幾節：node test/apv-unitpay-old-group.test.mjs 1 3
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import {
  mem, OLD_GS, NEW_FRONT, OLD_FRONT, ok, done, section, sleep, tick, UID, world, open, F, fill, fillRow, ser, norm, dlg, sentOk,
  KEY1, KEY2, ids, MARK1, MARK2, J1, empty, vendors, sendShown, J, frontAt
} from './fixtures/apv-unitpay-front-harness.mjs';

const { purgeLogoutDrafts } = await import('../platform/auth.js');
const SEEN = `dzy.u.${UID}.apv_seen_old_unitpay`;
const TEXT = {
  unsure: '另有一筆請款不確定有沒有送出，請先到『我的單』確認，避免同一筆送兩次。',
  draft: '換新版前有一份沒送完的請款，沒有帶過來。請先到『我的單』確認沒有送過，再重新填寫。'
};
const BUSY = { ok: false, error: 'busy' };
const oldGroup = () => J([mem.get(KEY1), mem.get(MARK1)]);   // 原本那組：草稿（含鎖定快照）與記號
const oldMark = () => mem.set(MARK1, J({ cid: 'old-1', fp: 'x', at: Date.now() }));
const banner = (s) => s.q('[data-role="old-unsure"]');
// 迷你 DOM 的 textContent 把子元素排在後面：連結與其餘文字分開比
const plain = (t) => t.replace('『我的單』', '');
const says = (s, kind) => { const b = banner(s); return !!b && plain(b.querySelector('p').textContent) === plain(TEXT[kind]) && b.querySelector('[data-act="see-mine"]').textContent === '『我的單』'; };
const confirms = (w, kind) => dlg(w).text.includes(TEXT[kind]);
const look = async (w, s) => { w.answers = [null]; await s.send(); };   // 按送出、看確認框、按「再檢查」
const oldTab = async (w) => { w.mount = OLD_FRONT.mountSubmit; const s = await open(w, 'unitpay'); w.mount = NEW_FRONT.mountSubmit; return s; };
/** 舊分頁逾時（沒到後端）：留下鎖定快照與記號 */
async function oldTimeout(w, vendor = '乙廠商') { const b = await oldTab(w); await fill(b, { vendor }); w.plan.push('drop'); await b.send(); b.stop(); }
/** 舊分頁只打字、沒按送出 */
async function oldTyped(w, vendor = '乙廠商') { const b = await oldTab(w); await fill(b, { vendor, photo: false }); await sleep(420); b.stop(); }

// ===== 1 第 3 輪外部審查 BLOCKER =====
for (const dup of ['', 'unitpay']) {
  await section(1, `舊分頁送出中、開新版、之後舊分頁才收到 busy（重送比對${dup ? '開' : '關'}）：照畫面走只有一張單`, async () => {
    const w = world({ dup });
    const old = await oldTab(w);
    await fill(old, { vendor: '範例冷凍行' });
    let release;
    w.plan.push(() => new Promise((res) => { release = res; }));
    await old.send();
    let n = await open(w, 'unitpay');
    const wasEmpty = empty(n);
    ok(wasEmpty && says(n, 'unsure'), '舊分頁還在送：新版是空表單、提醒先核對', [n.note(), banner(n) && banner(n).textContent]);
    release(BUSY);
    await tick(); await tick();
    old.stop();   // 舊分頁把內容寫回舊鍵後關掉
    // 照畫面走：畫面上帶回什麼就送什麼；空的就照提醒（查過我的單沒有）重新填一次
    if (empty(n)) { await fill(n, { vendor: '範例冷凍行' }); await n.send(); } else { await sendShown(n); if (!w.forms().length) await sendShown(n); }   // 鎖住的那張：第一次只確認有沒有收到
    n.stop();
    ok(w.forms().length === 1, '第一次：一張單', vendors(w));
    const before = oldGroup();
    n = await open(w, 'unitpay');
    const again = empty(n);
    ok(again && says(n, 'draft'), '第二次進新版：表單是空的、提醒舊內容沒有帶過來', [n.note(), banner(n) && banner(n).textContent]);
    if (!again) await sendShown(n);   // 舊作法在這裡會照畫面再送出第二張
    ok(w.forms().length === 1 && oldGroup() === before, '仍然只有一張單、舊組原封不動', vendors(w));
    n.stop();
  });
}

// ===== 2 整組分開、完全不接手 =====
await section(2, '有旗標只讀寫新版那組；舊組不寫、不刪、不帶入', async () => {
  for (const [name, o] of [['自己單位', {}], ['歸金山', { cost: 'mzt-js' }], ['自訂類別', { cat: '__new', note: '招牌清洗' }]]) {
    const w = world();
    const s = await open(w, 'unitpay');
    await fill(s, Object.assign({ photo: false }, o));
    await sleep(420);
    ok(mem.has(KEY2) && !mem.has(KEY1), `${name}：只在新版那組`, [mem.get(KEY1), mem.get(KEY2)]);
    s.stop();
    const b = await oldTab(w);
    ok(empty(b), `${name}：舊分頁看不到新版那組`);
    b.stop();
  }
  {
    const w = world();
    await oldTyped(w);
    const before = oldGroup();
    const same = (label) => ok(oldGroup() === before, `舊組逐位元不變：${label}`, [before, oldGroup()]);
    let s = await open(w, 'unitpay');
    ok(empty(s) && says(s, 'draft') && !mem.has(KEY2), '舊組只有草稿：不帶入', s.note());
    same('進畫面');
    await fill(s, { vendor: '甲廠商', photo: false }); await sleep(420);
    same('新版存草稿');
    await s.click('[data-act="clear-draft"]');
    ok(empty(s), '清除草稿後仍是空的');
    same('清除草稿');
    s.stop();
    s = await open(w, 'unitpay');
    ok(empty(s), '再進來仍不帶入');
    await fill(s, { vendor: '甲廠商' });
    await s.send();
    ok(w.forms().length === 1 && J(vendors(w)) === J(['甲廠商']), '新版照常送');
    same('新版送出成功');
    s.stop();
    await s.tab('advance');
    purgeLogoutDrafts(localStorage, UID);
    ok(!mem.has(KEY1) && !mem.has(KEY2), '登出：兩組草稿照舊一起清');
  }
  {   // 新版那筆逾時：草稿與記號都在新版那組、編號一致
    const w = world();
    const s = await open(w, 'unitpay');
    await fill(s, { cost: 'mzt-js' });
    w.plan.push('drop');
    await s.send();
    ok(!mem.has(KEY1) && !mem.has(MARK1) && J1(KEY2).batch[0].client_id === J1(MARK2).cid, '草稿與記號都在新版那組', [mem.get(KEY2), mem.get(MARK2)]);
    s.stop();
  }
  const lib = await import('../modules/approvals/lib.js');
  ok(!('adoptUnitpayDraft' in lib), '沒有搬移的函式了');
});

// ===== 3 升級當天 =====
await section(3, '升級當天：改版前留下的記號與快照不接手、只提醒', async () => {
  const w = world();
  await oldTimeout(w);
  const before = oldGroup();
  const n = await open(w, 'unitpay');
  ok(empty(n) && says(n, 'unsure'), '空表單＋提醒', n.note());
  await fill(n, { vendor: '甲廠商' });
  await look(w, n);
  ok(confirms(w, 'unsure') && oldGroup() === before && !w.forms().length, '確認框同一句、舊組不動', dlg(w).text);
  n.stop();
  mem.delete(KEY1); mem.delete(KEY2);   // 登出過：草稿清掉、只剩記號
  const m = await open(w, 'unitpay');
  ok(empty(m) && says(m, 'unsure'), '只剩記號也提醒');
  await fill(m, { vendor: '甲廠商' });
  await look(w, m);
  ok(confirms(w, 'unsure'), '確認框也有');
  m.stop();
});

// ===== 4 第 2 輪外部審查的兩個反例 =====
for (const dup of ['', 'unitpay']) {
  const tag = `重送比對${dup ? '開' : '關'}`;
  await section(4, `反例一（${tag}）：新版草稿 A＋舊分頁逾時的 B，A 用自己的編號`, async () => {
    const w = world({ dup });
    const a = await open(w, 'unitpay');
    await fill(a, { vendor: '甲廠商', cat: '__new', note: '清洗', photo: false });
    await sleep(420);
    a.stop();
    await oldTimeout(w);
    const before = oldGroup();
    const a2 = await open(w, 'unitpay');
    ok(a2.q(F.vendor).value === '甲廠商' && says(a2, 'unsure'), '帶出甲、提醒乙');
    await a2.photo();
    await a2.send();
    a2.stop();
    ok(J(vendors(w)) === J(['甲廠商']) && sentOk(w).length === 1 && ids(w)[1] !== ids(w)[0], '甲用自己的編號送出', [vendors(w), ids(w)]);
    const b2 = await open(w, 'unitpay');
    ok(empty(b2) && says(b2, 'unsure') && oldGroup() === before, '之後：空表單、仍提醒、舊組不動');
    b2.stop();
  });
  await section(4, `反例二（${tag}）：新版跨單位草稿改回自己單位，不蓋舊分頁那份`, async () => {
    const w = world({ dup });
    const a = await open(w, 'unitpay');
    await fill(a, { vendor: '甲廠商', cost: 'mzt-js', photo: false });
    await sleep(420);
    await oldTyped(w);
    a.set(F.cost, 'mzt-hq');
    await sleep(420);
    ok(J1(KEY1).vendor_name === '乙廠商' && J1(KEY2).vendor_name === '甲廠商', '兩份都還在', [mem.get(KEY1), mem.get(KEY2)]);
    await a.photo();
    await a.send();
    a.stop();
    const n = await open(w, 'unitpay');
    ok(empty(n) && says(n, 'draft') && J1(KEY1).vendor_name === '乙廠商', '甲送出後：不帶乙、舊組還在');
    n.stop();
  });
}

// ===== 5 兩種提醒、知道了 =====
await section(5, '兩種提醒、進畫面與按送出前各重讀；個人代墊、舊後端不出現', async () => {
  {
    const w = world();
    const s = await open(w, 'unitpay');
    ok(!banner(s), '舊組沒東西：不提醒');
    await fill(s, { vendor: '甲廠商' });
    await oldTyped(w);
    await look(w, s);
    ok(says(s, 'draft') && confirms(w, 'draft'), '畫面開著時舊分頁才存草稿：按送出前重讀就出現', dlg(w).text);
    oldMark();
    await look(w, s);
    ok(says(s, 'unsure') && confirms(w, 'unsure') && !dlg(w).text.includes(TEXT.draft), '兩種都有：只出「不確定」那一種');
    await s.click('[data-act="see-mine"]');
    ok(w.navs[w.navs.length - 1] === 'mine', '『我的單』可點');
    mem.delete(KEY1); mem.delete(MARK1);
    await look(w, s);
    ok(!banner(s) && !confirms(w, 'unsure') && !confirms(w, 'draft'), '舊組清掉：提醒與確認框那句都消失');
    oldMark();
    await s.tab('advance');
    ok(!banner(s), '個人代墊不出現');
    s.stop();
  }
  for (const status of ['unsure', 'sent', 'conflict']) {   // 沒有記號（過期）但有鎖定快照
    const w = world();
    mem.set(KEY1, J({ batch: [{ client_id: 'c-1', status, amount: '100', vendor_name: '乙' }] }));
    const s = await open(w, 'unitpay');
    ok(says(s, 'unsure'), `舊組快照 ${status}：用「不確定」那一句`);
    s.stop();
  }
  for (const status of ['new', 'failed']) {
    const w = world();
    mem.set(KEY1, J({ batch: [{ client_id: 'c-1', status, amount: '100', vendor_name: '乙' }] }));
    const s = await open(w, 'unitpay');
    ok(says(s, 'draft'), `舊組快照 ${status}（沒送出／明確被拒）：用「沒帶過來」那一句`);
    s.stop();
  }
  {
    const w = world();
    const s = await open(w, 'unitpay');
    await s.add(); await fillRow(s, 0); await fillRow(s, 1);
    await oldTyped(w);
    await look(w, s);
    ok(says(s, 'draft') && confirms(w, 'draft'), '一次多張的確認框也有');
    s.stop();
  }
  {   // 舊後端
    const w = world({ dir: OLD_GS });
    oldMark();
    const s = await open(w, 'unitpay');
    await fill(s);
    await look(w, s);
    ok(!banner(s) && !confirms(w, 'unsure'), '舊後端：不提醒');
    s.stop();
  }
});

await section(6, '「知道了」：同內容不再提醒、內容變了再出現；記號有效時確認框照樣提醒', async () => {
  {
    const w = world();
    await oldTyped(w);
    const before = oldGroup();
    let s = await open(w, 'unitpay');
    await s.click('[data-act="seen-old"]');
    ok(!banner(s) && mem.has(SEEN) && !mem.get(SEEN).includes('乙') && oldGroup() === before, '收掉、只記雜湊、舊組不動', mem.get(SEEN));
    await fill(s);
    await look(w, s);
    ok(!banner(s) && !confirms(w, 'draft'), '一般草稿：確認框也不再提');
    s.stop();
    s = await open(w, 'unitpay');
    ok(!banner(s), '重新進來同內容不再提醒');
    s.stop();
    await oldTyped(w, '丙廠商');   // 例如延遲 busy 又寫回
    s = await open(w, 'unitpay');
    ok(says(s, 'draft'), '舊組內容一變：再提醒');
    s.stop();
    purgeLogoutDrafts(localStorage, UID);
    ok(mem.has(SEEN), '登出不清「看過了」（只是雜湊）');
  }
  {
    const w = world();
    await oldTimeout(w);
    let s = await open(w, 'unitpay');
    await s.click('[data-act="seen-old"]');
    ok(!banner(s), '盒子收掉');
    await fill(s);
    await look(w, s);
    ok(confirms(w, 'unsure') && !banner(s), '記號還有效：確認框照樣提醒');
    const m = J1(MARK1); m.at = Date.now() - 25 * 3600 * 1000; mem.set(MARK1, J(m));
    s.stop();
    s = await open(w, 'unitpay');
    ok(says(s, 'unsure'), '記號過期（內容變了）：快照還在，仍提醒');
    await s.click('[data-act="seen-old"]');
    await fill(s);
    await look(w, s);
    ok(!banner(s) && !confirms(w, 'unsure'), '沒有有效記號、看過了：不再提');
    s.stop();
  }
  {   // 按下之前舊分頁又改了：記的是畫面上那一份
    const w = world();
    mem.set(KEY1, J({ vendor_name: '乙' }));
    const s = await open(w, 'unitpay');
    mem.set(KEY1, J({ vendor_name: '丙' }));
    await s.click('[data-act="seen-old"]');
    ok(says(s, 'draft'), '新內容沒看過：提醒還在');
    s.stop();
  }
  {   // 寫不進去
    const w = world();
    mem.set(KEY1, J({ vendor_name: '乙' }));
    const set = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceeded'); };
    const s = await open(w, 'unitpay');
    ok(says(s, 'draft'), '儲存空間寫不進去：提醒照常');
    await s.click('[data-act="seen-old"]');
    ok(!banner(s), '按「知道了」：這個畫面收掉、不壞');
    await fill(s);
    await s.send();
    localStorage.setItem = set;
    ok(w.forms().length === 1 && mem.get(KEY1) === J({ vendor_name: '乙' }), '照常送出、舊組不動');
    s.stop();
  }
});

await section(7, '第 3 輪 MAJOR：單張 failed 快照恢復成表單時也要有提醒', async () => {
  const w = world();
  const s = await open(w, 'unitpay');
  await fill(s, { vendor: '甲廠商' });
  let release;
  w.plan.push(() => new Promise((res) => { release = res; }));
  await s.send();
  s.stop();
  release(BUSY);
  await tick(); await tick();
  await oldTimeout(w);
  const n = await open(w, 'unitpay');
  ok(J1(KEY2).batch[0].status === 'failed' && !!n.q(F.vendor) && n.q(F.vendor).value === '甲廠商' && says(n, 'unsure'), '進畫面就有提醒', [mem.get(KEY2), banner(n) && banner(n).textContent]);
  n.stop();
});

// ===== 8 沒有旗標：鍵、payload、畫面跟這次改動前（34c26f84）相同 =====
await section(8, '沒有旗標：儲存鍵、payload、DOM 與 34c26f84 相同', async () => {
  const strip = (x) => x.replace(/\\*"(client_id|cid)\\*":\\*"[^"\\]+\\*"/g, 'CID').replace(/\d{13}/g, 'AT').replace(/(AF|F)[0-9A-Za-z-]{10,}/g, 'FILE').replace(/[0-9a-z]{8}-[0-9a-z-]{8,}/g, 'ID');
  const run = async (front) => {
    const w = world({ dir: OLD_GS, front });
    const s = await open(w, 'unitpay');
    const out = [ser(s.q('[data-role="form"]')), ser(s.q('.apv-foot'))];
    await fill(s, { photo: false });
    await sleep(420);
    out.push(strip(norm(Array.from(mem.entries()))));
    await s.photo();
    w.plan.push('drop');
    await s.send();
    await sleep(420);
    out.push(strip(norm(Array.from(mem.entries()))), norm(w.sent), dlg(w).text, strip(ser(s.q('[data-role="form"]'))));
    s.stop();
    return out;
  };
  const a = await run((await frontAt(process.env.APV_UNITPAY_PREV || '34c26f84')).mountSubmit), b = await run(NEW_FRONT.mountSubmit);
  ['表單', '頁尾', '草稿鍵與內容', '逾時後的鍵與內容', '送出內容', '確認框', '逾時後畫面'].forEach((name, i) => { let k = 0; while (k < a[i].length && a[i][k] === b[i][k]) k++; ok(a[i] === b[i], `相同：${name}`, [a[i].slice(Math.max(0, k - 120), k + 80), b[i].slice(Math.max(0, k - 120), k + 80)]); });
});

// ===== 9 新舊分頁交錯矩陣 =====
// A＝新版、B＝舊分頁，兩個先都打開。其中一個送出逾時（T），另一個只打字（S）。最後一律用新分頁把帶回來的送掉。
await section(9, '交錯矩陣：不假成功、不多開單、新版不接手舊組', async () => {
  let runs = 0;
  const bad = [];
  for (const dup of ['', 'unitpay']) for (const T of ['A', 'B']) for (const first of ['T', 'S']) for (const mode of ['lost', 'drop']) for (const next of ['', 'T']) {
    const name = `${dup ? '比對開' : '比對關'} 逾時=${T} 先=${first} ${mode} next=${next || '-'}`;
    const w = world({ dup });
    const tabs = { A: await open(w, 'unitpay'), B: await oldTab(w) };
    const S = T === 'A' ? 'B' : 'A';
    const why = [];
    const press = async (s, vendor) => {
      const n = sentOk(w).length;
      await s.send();
      if (sentOk(w).length > n && !vendors(w).includes(vendor)) why.push(`假成功 ${vendor}`);
    };
    for (const who of first === 'T' ? [T, S] : [S, T]) {
      if (who === T) { await fill(tabs[T], { vendor: '逾時廠商' }); w.plan.push(mode); await press(tabs[T], '逾時廠商'); }
      else { await fill(tabs[S], { vendor: '草稿廠商', amount: '2300', photo: false }); tabs[S].stop(); delete tabs[S]; }
    }
    if (next === 'T') await press(tabs[T], '逾時廠商');
    Object.values(tabs).forEach((t) => t.stop());
    const before = oldGroup();
    for (let i = 0; i < 3; i++) {
      const s = await open(w, 'unitpay');
      if (empty(s)) { s.stop(); break; }
      const row = s.rows()[0];
      const v = row ? '逾時廠商' : s.q(F.vendor).value;
      if (v === (S === 'B' ? '草稿廠商' : '') || (T === 'B' && v === '逾時廠商')) why.push(`接手了舊分頁的 ${v}`);
      if (!row) await s.photo();
      await press(s, v);
      if (s.rows()[0] && s.rows()[0].getAttribute('data-status') === 'failed') { await s.photo(s.rows()[0]); await press(s, v); }
      s.stop();
    }
    if (oldGroup() !== before) why.push('舊組被改');
    const got = vendors(w);
    // 新版分頁打的一定建得成一張；舊分頁那份只看它自己有沒有送到（lost 或它自己又按了一次）
    const want = [];
    if (T === 'A' || mode === 'lost' || next === 'T') want.push('逾時廠商');
    if (S === 'A') want.push('草稿廠商');
    if (J(got) !== J(want.sort())) why.push(`單據 ${J(got)}，應為 ${J(want)}`);
    if (why.length) bad.push(`${name}：${why.join('；')}`);
    runs++;
  }
  ok(runs === 32 && !bad.length, `${runs} 種交錯都符合`, bad.slice(0, 6));
});

// ===== 10 隨機交錯 =====
await section(10, '隨機交錯：新版只帶自己存的內容、舊組不被新版改、沒有假成功', async () => {
  const rand = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const raw = { set: localStorage.setItem, remove: localStorage.removeItem };
  const touched = [];   // 不是舊版畫面、也不是登出，卻寫到舊組
  const guard = (key) => { if (key === KEY1 || key === MARK1) { const st = new Error().stack; if (!st.includes('apv-upfront-old-') && !st.includes('purgeLogoutDrafts')) touched.push(st.split('\n').slice(2, 5).join(' | ')); } };
  localStorage.setItem = (k, v) => { guard(k); raw.set(k, v); };
  localStorage.removeItem = (k) => { guard(k); raw.remove(k); };
  const bad = [];
  const seen = { busy: 0, logout: 0, clear: 0, reload: 0, sent: 0, banner: 0 };
  try {
    for (let run = 1; run <= 40; run++) {
      const next = rand(run * 7919);
      const pick = (list) => list[Math.floor(next() * list.length)];
      const w = world({ dup: run % 2 ? 'unitpay' : '' });
      const t = { N: null, O: null };
      let release = null, k = 0;
      const log = [];
      const filled = (s) => !!s.q(F.amount);
      const openTab = async (who) => {
        if (t[who]) { t[who].stop(); seen.reload++; }
        t[who] = who === 'N' ? await open(w, 'unitpay') : await oldTab(w);
      };
      const type = async (who) => { const s = t[who]; if (s && filled(s)) await fill(s, { vendor: `${who}-${run}-${++k}`, photo: false }); };
      const press = async (who, mode) => {
        const s = t[who];
        if (!s || s.q('[data-act="send"]').hasAttribute('disabled')) return;
        const row = s.rows()[0];
        if (filled(s) && !s.q(F.vendor).value) await type(who);
        if (filled(s)) await s.photo(); else if (row && row.querySelector('[data-role="photo-file"]')) await s.photo(row);
        const vendor = filled(s) ? s.q(F.vendor).value : null;
        const had = sentOk(w).length, count = w.forms().length, navs = w.navs.length;
        if (mode === 'busy') { if (release) return; w.plan.push(() => new Promise((res) => { release = res; })); } else w.plan.push(mode);
        await s.send();
        w.plan.length = 0;
        if (w.navs.length > navs) { s.stop(); t[who] = null; }   // 送完畫面會跳到「我的單」
        if (sentOk(w).length > had) {
          seen.sent++;
          if (vendor ? !vendors(w).includes(vendor) : w.forms().length === 0 && count === 0) bad.push(`#${run} 假成功 ${vendor} ${log.join(',')}`);
        }
      };
      const acts = {
        nOpen: () => openTab('N'), oOpen: () => openTab('O'), nType: () => type('N'), oType: () => type('O'),
        nOk: () => press('N', 'ok'), nLost: () => press('N', 'lost'), nDrop: () => press('N', 'drop'),
        oOk: () => press('O', 'ok'), oLost: () => press('O', 'lost'), oDrop: () => press('O', 'drop'), oBusy: () => press('O', 'busy'),
        release: async () => { if (release) { seen.busy++; release(BUSY); release = null; await tick(); await tick(); } },
        nClear: async () => { if (t.N && t.N.q('[data-act="clear-draft"]')) { seen.clear++; await t.N.click('[data-act="clear-draft"]'); } },
        oClear: async () => { if (t.O && t.O.q('[data-act="clear-draft"]')) await t.O.click('[data-act="clear-draft"]'); },
        seen: async () => { if (t.N && t.N.q('[data-act="seen-old"]')) await t.N.click('[data-act="seen-old"]'); },
        wait: () => sleep(420),
        logout: async () => { seen.logout++; ['N', 'O'].forEach((x) => { if (t[x]) t[x].stop(); t[x] = null; }); purgeLogoutDrafts(localStorage, UID); }
      };
      const names = ['nOpen', 'nOpen', 'oOpen', 'oOpen', 'nType', 'nType', 'oType', 'oType', 'nOk', 'nLost', 'nDrop', 'oOk', 'oLost', 'oDrop', 'oBusy', 'oBusy', 'release', 'release', 'nClear', 'oClear', 'seen', 'wait', 'logout'];
      await openTab('O');
      for (let step = 0; step < 14; step++) {
        const a = pick(names);
        log.push(a);
        await acts[a]();
        if (t.N) {
          const shown = [t.N.q(F.vendor) ? t.N.q(F.vendor).value : '', t.N.q('[data-role="form"]').textContent, ...Array.from(t.N.rows()).map((r) => { const v = r.querySelector('[data-bf="vendor_name"]'); return v ? v.value : ''; })].join(' ');
          if (/O-\d/.test(shown)) { bad.push(`#${run} 新版帶入舊分頁的內容 ${log.join(',')}`); break; }
          if (banner(t.N)) seen.banner++;
        }
      }
      ['N', 'O'].forEach((x) => { if (t[x]) t[x].stop(); });
      if (release) release(BUSY);
      await tick();
      const got = vendors(w);
      if (new Set(got).size !== got.length) bad.push(`#${run} 重複建單 ${J(got)} ${log.join(',')}`);
    }
  } finally { localStorage.setItem = raw.set; localStorage.removeItem = raw.remove; }
  ok(!touched.length, '新版畫面從沒寫過或刪過舊組', touched.slice(0, 3));
  ok(!bad.length, '40 組各 14 步：沒有帶入舊內容、假成功、重複建單', bad.slice(0, 4));
  ok(Object.values(seen).every((v) => v > 0), '隨機有走到延遲 busy、登出、清除、重整、送出成功、提醒', seen);
});

done();
