// node test/eng-ext-cache.test.mjs —— 開放前修正 F4：功能狀態（engExtMe）的快取，在初始化／清除測試資料／復原／開始正式使用成功後要作廢並重讀。
// 用假 ctx（不接後端）：api.call 回我們指定的 engExtMe；全部假資料。純 node、不開瀏覽器。
import * as Api from '../modules/eng-shared/ext-api.js';
import * as Launch from '../modules/eng-shared/ext-launch.js';
import * as RepairForms from '../modules/eng-repair/forms.js';

let passed = 0, failed = 0;
function ok(cond, label, extra) {
  if (cond) { passed++; console.log('PASS: ' + label); } else { failed++; console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 800) : '')); }
}

/** 假後端：features 可以隨時改；每次 engExtMe 回傳當下的快照。hold＝讓下一次 engExtMe 先卡住，等 release 才回（模擬讀到一半狀態變了） */
function fake() {
  const st = { features: { repair: { inited: true, live: false, open: true }, equip: { inited: true, live: false, open: true }, fee: { inited: false, live: false, open: false } }, calls: [], hold: null };
  const snapshot = () => ({ isAdmin: true, today: '2026-12-26', sites: [], skills: [], settings: {}, features: JSON.parse(JSON.stringify(st.features)) });
  const ctx = {
    api: {
      call: async (_mod, action, p) => {
        st.calls.push(action);
        if (action === 'engExtMe') {
          const data = snapshot();
          if (st.hold) { const h = st.hold; st.hold = null; await h.promise; }
          return { ok: true, data };
        }
        if (action === 'engExtGoLive') { st.features[p.feature].live = true; return { ok: true, data: { live: true } }; }
        if (action === 'engExtPurge') return { ok: true, data: { batch: 'B1', purged: {}, restored: {} } };
        if (action === 'engExtSetup') { st.features[p.feature].inited = true; return { ok: true, data: {} }; }
        return { ok: true, data: {} };
      }
    }
  };
  return { st, ctx };
}
const equipChipShown = (b) => RepairForms.equipOpen(b.v);

// ── 1. 開始正式使用成功後：不用強制重讀，下一次 boot 就看到新狀態（報修正式、設備還在試用 → 報修表單不出現「連到設備」）──
{
  const { st, ctx } = fake();
  Api.forget();
  const b0 = await Api.boot(ctx, 'repair');
  ok(b0.ok && equipChipShown(b0) === true, '[F4] 前置：報修、設備都在試用 → 報修表單有「連到設備」');
  const b0b = await Api.boot(ctx, 'repair');
  ok(st.calls.filter((c) => c === 'engExtMe').length === 1 && b0b.ok, '[F4] 前置：20 秒內第二次 boot 用快取（只讀 1 次 engExtMe）', st.calls);
  const r = await Api.goLive('repair', Launch.LIVE_WORD);
  ok(r.ok, '[F4] 報修按「開始正式使用」成功');
  const b1 = await Api.boot(ctx, 'repair');   // 沒有 force：下一頁畫面
  ok(b1.ok && b1.v.me.features.repair.live === true && st.calls.filter((c) => c === 'engExtMe').length === 2, '[F4] 之後不用重新整理：下一次 boot 重讀到「報修已正式」', st.calls);
  ok(equipChipShown(b1) === false, '[F4] 報修正式、設備還在試用 → 報修表單不再畫「連到設備」');
  const b2 = await Api.boot(ctx, 'equip');
  ok(b2.ok && b2.v.live === false && b2.v.me.features.repair.live === true, '[F4] 設備模組讀到的也是新狀態（報修 live、設備仍試用）');
}

// ── 2. 清除測試資料、復原、初始化成功後也作廢快取 ──
{
  const { st, ctx } = fake();
  Api.forget();
  await Api.boot(ctx, 'equip');
  const n = () => st.calls.filter((c) => c === 'engExtMe').length;
  await Api.boot(ctx, 'equip'); ok(n() === 1, '[F4] 前置：快取有效');
  ok((await Api.purge('equip', Launch.PURGE_WORD)).ok, '[F4] 清除測試資料成功');
  await Api.boot(ctx, 'equip'); ok(n() === 2, '[F4] 清除之後下一次 boot 重讀', st.calls);
  await Api.boot(ctx, 'equip'); ok(n() === 2, '[F4] 重讀之後又用快取（不是每次都讀）');
  ok((await Api.undoPurge('equip', 'B1')).ok, '[F4] 復原清除成功');
  await Api.boot(ctx, 'equip'); ok(n() === 3, '[F4] 復原之後下一次 boot 重讀', st.calls);
  ok((await Api.setup('fee')).ok, '[F4] 初始化成功');
  await Api.boot(ctx, 'equip'); ok(n() === 4, '[F4] 初始化之後下一次 boot 重讀', st.calls);
}

// ── 3. 失敗的動作不作廢快取（沒變就不必重讀）──
{
  const { st, ctx } = fake();
  ctx.api.call = ((orig) => async (m, a, p) => (a === 'engExtGoLive' ? { ok: false, error: 'test_rows_left', data: { message: '還有測試資料', tables: { eng_vendors: 1 } } } : orig(m, a, p)))(ctx.api.call);
  Api.forget();
  await Api.boot(ctx, 'repair');
  const r = await Api.goLive('repair', Launch.LIVE_WORD);
  ok(!r.ok, '[F4] 前置：開始正式使用被擋（還有測試資料）');
  await Api.boot(ctx, 'repair');
  ok(st.calls.filter((c) => c === 'engExtMe').length === 1, '[F4] 被擋的動作不作廢快取', st.calls);
}

// ── 4. 讀到一半狀態變了：舊資料不能一直留在快取裡 ──
{
  const { st, ctx } = fake();
  Api.forget();
  let release; const gate = new Promise((res) => { release = res; });
  st.hold = { promise: gate };
  const slow = Api.boot(ctx, 'repair');            // 讀 engExtMe（卡住；已經拍下「報修還沒正式」的快照）
  await new Promise((res) => setTimeout(res, 5));
  const r = await Api.goLive('repair', Launch.LIVE_WORD);   // 這時按了「開始正式使用」
  ok(r.ok, '[F4] 前置：讀到一半，報修開始正式使用');
  release();
  const b = await slow;
  ok(b.ok && b.v.me.features.repair.live === false, '[F4] 那次慢的讀取回來的是舊資料（這次畫面照用）');
  const b2 = await Api.boot(ctx, 'repair');
  ok(b2.ok && b2.v.me.features.repair.live === true, '[F4] 但舊資料沒被記進快取：下一次 boot 馬上讀到「已正式」', b2.v && b2.v.me.features.repair);
}

console.log('\n通過 ' + passed + ' / 失敗 ' + failed + '（共 ' + (passed + failed) + '）');
process.exit(failed ? 1 : 0);
