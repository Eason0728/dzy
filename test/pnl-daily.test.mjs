/**
 * 損益試算「當日損益（估）」卡片的純函式（modules/pnl/views/daily-lib.js）與白名單（2026-12-25，P6）
 * 夾具＝test/e2e/pnl_mock.py 裡 DAILY-FIXTURE 那一份：設計書核心（dailyPnlCore）在 8 月測試夾具上算出的真實輸出形狀。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fmtNum, fmtSigned, weekdayOf, mdText, dayLabel, pctText, taipeiHM, taipeiMD, intradayText, cardState, summary, tableRows, asofLine, warnBoxes, howGroups, revDiffText, manualText, unavailableText } from '../modules/pnl/views/daily-lib.js';
import { PNL_ACTIONS } from '../modules/pnl/bridge.js';
import { READ_ACTIONS, WRITE_ACTIONS } from '../platform/dryrun.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

const py = fs.readFileSync(new URL('./e2e/pnl_mock.py', import.meta.url), 'utf8');
const FIX = JSON.parse(py.split('# DAILY-FIXTURE-BEGIN')[1].split('# DAILY-FIXTURE-END')[0].match(/r'''([\s\S]*?)'''/)[1]);
const r2 = (x) => Math.round(x * 100) / 100;
const BLOCKS = ['營收', '食材', '包材', '人事', '可控', '不可控', '營業稅', '營業外收入'];

/** 夾具切成「算到第 D 天」：日期換成 month、本月至今＝這 D 天加總（與核心「每天加總＝本月至今」同一個不變式） */
function build(month, D, extra) {
  const days = JSON.parse(JSON.stringify(FIX.days.slice(0, D)));
  days.forEach((x, i) => { x.date = month + '-' + String(i + 1).padStart(2, '0'); });
  const blocks = {};
  BLOCKS.forEach((k) => { blocks[k] = r2(days.reduce((s, x) => s + x.blocks[k], 0)); });
  const d = {
    enabled: true, store_id: 'S01', month, status: '草稿', n: 31, finalized: false, available: true, through: days[D - 1].date, d: D,
    mtd: { blocks, operating_profit: r2(days.reduce((s, x) => s + x.operating_profit, 0)), net_profit: r2(days.reduce((s, x) => s + x.net_profit, 0)) },
    food_ratio: FIX.food_ratio, days, items: JSON.parse(JSON.stringify(FIX.items)), labor_basis: null, opening_basis: null, notes: [], engine_errors: [], asof: {}
  };
  return Object.assign(d, extra || {});
}
const NAMES = { A065: '水費', A066: '電費', A085: '總公司管理費', A087: '總公司POS費', A038: '會計費用', A031: '薪資-正職', A020: '食材-上月庫存', A021: '食材-本月庫存', A050: '支援MDSSL收入', A051: '支援DZY收入', A002: 'UE 營收' };
const nameOf = (id) => NAMES[id] || id;

t('夾具是核心的真實輸出：欄位齊全、每天加總＝本月至今', () => {
  ['store_id', 'month', 'status', 'n', 'finalized', 'available', 'through', 'd', 'mtd', 'food_ratio', 'days', 'items', 'notes'].forEach((k) => assert.ok(k in FIX, k));
  assert.equal(FIX.days.length, 31);
  BLOCKS.forEach((k) => assert.ok(Math.abs(FIX.days.reduce((s, x) => s + x.blocks[k], 0) - FIX.mtd.blocks[k]) < 0.5, k));
  assert.ok(FIX.days.some((x) => x.net_profit < 0), '夾具裡有虧損的一天（測負數紅字）');
});

t('數字格式：千分位、負數用減號、帶正負號、無資料用破折號', () => {
  assert.equal(fmtNum(865951), '865,951');
  assert.equal(fmtNum(-1234.4), '−1,234');
  assert.equal(fmtNum(0.4), '0');
  assert.equal(fmtNum(null), '—');
  assert.equal(fmtNum(NaN), '—');
  assert.equal(fmtNum('12'), '—');
  assert.equal(fmtSigned(2347.6), '＋2,348');
  assert.equal(fmtSigned(-1200), '－1,200');
  assert.equal(fmtSigned(0.2), '0');
  assert.equal(fmtSigned(undefined), '—');
});

t('星期用日期實際算（不照設計書範例）：2026-12-23 是星期三，不是一', () => {
  assert.equal(weekdayOf('2026-12-23'), '三');
  assert.equal(weekdayOf('2026-12-27'), '日');
  assert.equal(weekdayOf('2026-12-28'), '一');
  assert.equal(weekdayOf('2027-01-01'), '五');
  assert.equal(weekdayOf('2028-02-29'), '二');
  assert.equal(weekdayOf('2026-02-30'), '', '不存在的日子');
  assert.equal(weekdayOf('12/23'), '');
  assert.equal(weekdayOf(null), '');
  assert.equal(mdText('2026-01-05'), '1/5');
  assert.equal(dayLabel('2026-12-23'), '12/23（三）');
  assert.equal(dayLabel('abc'), '');
});

t('淨利率：一位小數；營業額 0 或負數不顯示', () => {
  assert.equal(pctText(83591, 865951), '9.7%');
  assert.equal(pctText(-1000, 100000), '\u22121.0%');
  assert.ok(!pctText(-1000, 100000).includes('-'), '負的淨利率不含半形負號');
  assert.equal(pctText(-84300, 100000), '\u221284.3%');
  assert.equal(pctText(0, 100000), '0.0%');
  assert.equal(pctText(-1, 1000000), '0.0%');
  assert.equal(pctText(100, 0), '');
  assert.equal(pctText(null, 100), '');
});

t('時間：ISO → 台北時間 HH:MM（跨日也對）', () => {
  assert.equal(taipeiHM('2026-12-23T06:10:00.000Z'), '14:10');
  assert.equal(taipeiHM('2026-12-23T17:05:00Z'), '01:05');
  assert.equal(taipeiMD('2026-12-01T22:12:00Z'), '12/2', '日期也用台北時間');
  assert.equal(taipeiMD('壞掉'), '');
  assert.equal(taipeiHM('壞掉'), '');
  assert.equal(taipeiHM(null), '');
});

t('什麼時候畫：只有 ok 且 enabled:true；其他一律 hide（不報錯）', () => {
  const good = { ok: true, data: build('2026-12', 23) };
  assert.equal(cardState(good, '2026-12'), 'show');
  assert.equal(cardState({ ok: true, data: { enabled: false } }, '2026-12'), 'hide');
  assert.equal(cardState({ ok: true, data: Object.assign(build('2026-12', 23), { enabled: 'true' }) }, '2026-12'), 'hide', 'enabled 必須剛好是 true');
  assert.equal(cardState({ ok: true, data: Object.assign(build('2026-12', 23), { enabled: undefined }) }, '2026-12'), 'hide');
  assert.equal(cardState({ ok: false, error: 'FORBIDDEN', message: '沒有權限' }, '2026-12'), 'hide');
  assert.equal(cardState({ ok: false, error: 'BAD_INPUT', message: '不支援的動作' }, '2026-12'), 'hide');
  assert.equal(cardState({ ok: false, error: 'BUSY', message: '網路連線失敗' }, '2026-12'), 'hide');
  assert.equal(cardState({ ok: false, error: 'AUTH' }, '2026-12'), 'hide');
  assert.equal(cardState({ ok: true, data: null }, '2026-12'), 'hide');
  assert.equal(cardState(null, '2026-12'), 'hide');
  assert.equal(cardState(undefined, '2026-12'), 'hide');
  assert.equal(cardState({ ok: true, data: { enabled: true, available: true, days: [], mtd: {}, through: '2026-12-01' } }, '2026-12'), 'hide', '格式不對不畫');
  assert.equal(cardState({ ok: true, data: Object.assign(build('2026-12', 23), { through: 'x' }) }, '2026-12'), 'hide');
});

t('亂日期防呆：days 裡只要有一筆不是合法日期，整張不畫，也不會產生 NaN 字樣', () => {
  const bads = ['2026-12-xx', '2026-13-01', '2026-02-30', '2026-12-5', '12/23', '', null, undefined, 20261223, '2026-12-23T00:00:00Z'];
  bads.forEach((bad) => {
    [0, 10, 22].forEach((i) => {
      const d = build('2026-12', 23);
      d.days[i].date = bad;
      assert.equal(cardState({ ok: true, data: d }, '2026-12'), 'hide', String(bad) + ' @' + i);
    });
  });
  const d2 = build('2026-12', 23); d2.days[3] = null;
  assert.equal(cardState({ ok: true, data: d2 }, '2026-12'), 'hide', '某一天不是物件');
  const d3 = build('2026-12', 23); d3.days[3] = 'x';
  assert.equal(cardState({ ok: true, data: d3 }, '2026-12'), 'hide');
  // 全部合法時照畫；而且畫出來的所有文字都沒有 NaN／undefined／null
  const ok = build('2026-12', 23);
  assert.equal(cardState({ ok: true, data: ok }, '2026-12'), 'show');
  const text = JSON.stringify([summary(ok), tableRows(ok), asofLine(ok), howGroups(ok, nameOf), warnBoxes(ok, nameOf)]);
  assert.ok(!/NaN|undefined|Invalid/.test(text), text.match(/.{20}(NaN|undefined|Invalid).{20}/));
  assert.equal(dayLabel('2026-02-30'), '');
  assert.equal(mdText('2026-13-01'), '');
});

t('這個月還沒有營業額：本月顯示等待文字，過去的月份不畫', () => {
  const nodata = (m) => ({ ok: true, data: { enabled: true, store_id: 'S01', month: m, available: false, reason: 'NO_DAILY_REVENUE' } });
  assert.equal(cardState(nodata('2026-12'), '2026-12'), 'wait');
  assert.equal(cardState(nodata('2026-11'), '2026-12'), 'hide');
});

t('卡片上半：最新一天、本月至今、淨利率（損益＝稅後 net_profit）', () => {
  const d = build('2026-12', 23);
  const s = summary(d);
  assert.equal(s.title, '當日損益（估）');
  assert.equal(s.through, '12/23');
  assert.equal(s.latest.label, '12/23（三）');
  assert.equal(s.latest.rev, d.days[22].blocks['營收']);
  assert.equal(s.latest.net, d.days[22].net_profit);
  assert.equal(s.mtd.range, '1–23');
  assert.equal(s.mtd.rev, d.mtd.blocks['營收']);
  assert.equal(s.mtd.net, d.mtd.net_profit);
  assert.equal(s.mtd.pct, pctText(d.mtd.net_profit, d.mtd.blocks['營收']));
  assert.equal(s.netLabel, '當日損益（估）');
  assert.equal(s.mtdLabel, '損益（估）');
  assert.equal(s.latest.missing, false);
});

t('已定稿：標題改「當月逐日損益（已定稿，成本為實際）」，不再寫估、欄位不標估', () => {
  const d = build('2026-11', 30, { status: '定稿', finalized: true, n: 30 });
  const s = summary(d);
  assert.equal(s.title, '當月逐日損益（已定稿，成本為實際）');
  assert.equal(s.netLabel, '當日損益');
  assert.equal(s.mtdLabel, '損益');
  assert.ok(tableRows(d).cols.every((c) => !c.est));
  const g = howGroups(d, nameOf);
  assert.ok(g.some((x) => x.key === 'final'));
});

t('每天一列：欄位、營業額實際（不標估）其餘整欄標估、最後一列本月至今', () => {
  const d = build('2026-12', 23);
  d.days[5].pos = 'missing';
  d.mtd.blocks['營收'] = r2(d.mtd.blocks['營收'] - d.days[5].blocks['營收']);
  d.days[5].blocks['營收'] = 0;
  const tb = tableRows(d);
  assert.deepEqual(tb.cols.map((c) => c.name), ['日期', '營業額', '食材包材', '人事', '可控', '不可控', '稅＋營業外', '當日損益']);
  assert.deepEqual(tb.cols.map((c) => c.est), [false, false, true, true, true, true, true, true]);
  assert.equal(tb.rows.length, 23);
  assert.equal(tb.rows[0].label, '12/1（二）');
  assert.equal(tb.rows[22].label, '12/23（三）');
  assert.equal(tb.rows[5].missing, true);
  assert.equal(tb.rows[0].missing, false);
  const x = d.days[0];
  assert.equal(tb.rows[0].cells.food, x.blocks['食材'] + x.blocks['包材']);
  assert.equal(tb.rows[0].cells.tax, x.blocks['營業外收入'] - x.blocks['營業稅']);
  assert.equal(tb.rows[0].cells.net, x.net_profit);
  assert.equal(tb.total.label, '本月至今');
  assert.equal(tb.total.kind, 'total');
  assert.equal(tb.total.cells.rev, d.mtd.blocks['營收']);
  assert.equal(tb.total.cells.net, d.mtd.net_profit);
  // 每一欄：每天加總 ≈ 本月至今（夾具建立時就是加總；這裡鎖住 tableRows 沒有算錯欄）
  ['rev', 'food', 'labor', 'ctrl', 'fixed', 'tax', 'net'].forEach((k) => {
    assert.ok(Math.abs(tb.rows.reduce((s, r) => s + r.cells[k], 0) - tb.total.cells[k]) < 0.5, k);
  });
});

t('每天一列：當日損益＝營業額 − 食材包材 − 人事 − 可控 − 不可控 ＋ 稅與營業外', () => {
  const tb = tableRows(build('2026-12', 23));
  tb.rows.forEach((r) => {
    const c = r.cells;
    assert.ok(Math.abs(c.rev - c.food - c.labor - c.ctrl - c.fixed + c.tax - c.net) < 0.05, r.label);
  });
});

t('資料算到哪一天：營業額、現金帳調撥、人事', () => {
  const d = build('2026-12', 23, { asof: { pos_through: '2026-12-23', labor_as_of: '2026-12-23', intraday: { at: '2026-12-23T06:10:00.000Z', status: 'done' } } });
  assert.equal(asofLine(d), '營業額到 12/23（每天早上 5 點多更新）；現金帳、調撥 14:10 更新；人事依打卡算到 12/23');
  d.asof.intraday = null; d.asof.labor_as_of = null;
  assert.equal(asofLine(d), '營業額到 12/23（每天早上 5 點多更新）');
  assert.equal(asofLine(Object.assign(build('2026-12', 23), { asof: undefined })), '營業額到 12/23（每天早上 5 點多更新）');
});

// 後端定版的 asof.intraday：null，或 {date, at(ISO UTC), status, last:{slot,status,at,codes}, last_ok:{slot,at}|null}；最外層 at／status＝最後一個有紀錄的時段
const IT = (status, at, lastOk) => ({ date: '2026-12-23', at, status, last: { slot: '14', status, at, codes: [] }, last_ok: lastOk === undefined ? null : lastOk });
const line = (it) => intradayText(it);

t('白天更新 done：現金帳、調撥 14:10 更新（台北時間）', () => {
  assert.equal(line(IT('done', '2026-12-23T06:10:00.000Z')), '現金帳、調撥 14:10 更新');
  const d = build('2026-12', 23, { asof: { pos_through: '2026-12-23', labor_as_of: '2026-12-23', intraday: IT('done', '2026-12-23T06:10:00.000Z') } });
  assert.equal(asofLine(d), '營業額到 12/23（每天早上 5 點多更新）；現金帳、調撥 14:10 更新；人事依打卡算到 12/23');
});
t('白天更新 partial：加「（有一部分沒拉到）」', () => {
  assert.equal(line(IT('partial', '2026-12-23T06:10:00Z')), '現金帳、調撥 14:10 更新（有一部分沒拉到）');
});
t('白天更新 fail：有 last_ok 寫停在哪一點；沒有就寫「今天早上」', () => {
  assert.equal(line(IT('fail', '2026-12-23T06:10:00.000Z', { slot: '13', at: '2026-12-23T05:10:00.000Z' })), '14:10 現金帳、調撥沒拉到，數字停在13:10');
  assert.equal(line(IT('fail', '2026-12-23T06:10:00.000Z', null)), '14:10 現金帳、調撥沒拉到，數字停在今天早上');
  assert.equal(line(IT('fail', '2026-12-23T06:10:00.000Z')), '14:10 現金帳、調撥沒拉到，數字停在今天早上');
  assert.equal(line(IT('fail', '2026-12-23T06:10:00.000Z', { slot: '13', at: '壞掉' })), '14:10 現金帳、調撥沒拉到，數字停在今天早上', 'last_ok 的時間解不出來也不寫壞字');
  assert.equal(line(IT('fail', '2026-12-23T06:10:00.000Z', {})), '14:10 現金帳、調撥沒拉到，數字停在今天早上');
});
t('白天更新 skipped／不認得的狀態／at 解不出：這一段不顯示；null 也不顯示、整行不丟例外', () => {
  assert.equal(line(IT('skipped', '2026-12-23T06:10:00Z')), '');
  assert.equal(line(IT('running', '2026-12-23T06:10:00Z')), '');
  assert.equal(line(IT('', '2026-12-23T06:10:00Z')), '');
  assert.equal(line(IT('done', '壞掉')), '');
  assert.equal(line(IT('done', '')), '');
  assert.equal(line(IT('done', undefined)), '');
  assert.equal(line(IT('done', '2026-12-23T14:10:00')), '', '沒帶時區的時間不猜（換時區的電腦會差幾小時）');
  assert.equal(line(IT('done', 1766470200000)), '');
  assert.equal(line(null), '');
  assert.equal(line(undefined), '');
  assert.equal(line('done'), '');
  const base = '營業額到 12/23（每天早上 5 點多更新）';
  ['skipped', 'running'].forEach((s) => {
    assert.equal(asofLine(build('2026-12', 23, { asof: { pos_through: '2026-12-23', intraday: IT(s, '2026-12-23T06:10:00Z') } })), base);
  });
  assert.equal(asofLine(build('2026-12', 23, { asof: { pos_through: '2026-12-23', intraday: null } })), base);
  assert.equal(asofLine(build('2026-12', 23, { asof: { pos_through: '2026-12-23', intraday: 5 } })), base);
});
t('白天更新時間換成台北時間：跨日也對，與執行這台電腦的時區無關', () => {
  assert.equal(line(IT('done', '2026-12-23T16:30:00Z')), '現金帳、調撥 00:30 更新');
  assert.equal(line(IT('done', '2026-12-23T01:10:00+00:00')), '現金帳、調撥 09:10 更新');
  assert.equal(line(IT('done', '2026-12-23T14:10:00+08:00')), '現金帳、調撥 14:10 更新');
  assert.equal(taipeiHM('2026-12-23T06:10:00Z'), '14:10', 'TZ=' + (process.env.TZ || '(系統)'));
});

t('黃框：POS_LEDGER_DIFF、DAY_SUM_MISMATCH 才有，其他備註不進黃框', () => {
  const d = build('2026-12', 23, { notes: [{ code: 'POS_MANUAL', acc_ids: ['A002'] }, { code: 'MISSING', acc_ids: ['A050'] },
    { code: 'POS_LEDGER_DIFF', diffs: [{ acc_id: 'A002', daily: 150000, ledger: 151200 }] }, { code: 'DAY_SUM_MISMATCH', blocks: ['食材'] }] });
  const w = warnBoxes(d, nameOf);
  assert.equal(w.length, 2);
  assert.ok(w[0].includes('UE 營收（逐日 150,000、月損益 151,200）'));
  assert.ok(w[1].includes('每天加起來和「本月至今」對不起來（食材）'));
  assert.deepEqual(warnBoxes(build('2026-12', 23), nameOf), []);
});

t('怎麼估的：按天攤、估算（依哪個月）、人事、庫存沒調整、還缺', () => {
  const d = build('2026-12', 23);
  const it = d.items;
  it.A065 = { kind: 'prorate', value: 689, basis: { factor: 0.742, days: 23, month_days: 31 } };
  it.A085 = { kind: 'prorate', value: 4452, basis: { factor: 0.742, days: 23, month_days: 31 } };
  it.A087 = { kind: 'mixed', value: 1320, basis: {} };
  it.A066 = { kind: 'estimate', value: 32935.26, basis: { source: 'recent_month', month: '2026-08', month_raw: 44391, month_days: 31, days: 23 } };
  it.A038 = { kind: 'estimate', value: 5194, basis: { source: 'recent_month', month: '2026-08', month_raw: 7000, month_days: 31, days: 23, fixed_to: '2026-10' } };
  it.A031 = { kind: 'estimate', value: 61000, basis: { source: 'labor', label: '依打卡工時推估（至 12/23）', as_of: '2026-12-23', scale: 1 } };
  it.A020 = { kind: 'excluded', value: 0, basis: { reason: 'NO_OPENING' } };
  it.A021 = { kind: 'excluded', value: 0, basis: { reason: 'NO_OPENING' } };
  d.notes = [{ code: 'MISSING', acc_ids: ['A050', 'A051'] }, { code: 'POS_MANUAL', acc_ids: ['A002'] }];
  const g = howGroups(d, nameOf);
  const by = Object.fromEntries(g.map((x) => [x.key, x]));
  assert.equal(by.prorate.title, '按天攤（月額 × 23/31）');
  assert.deepEqual(by.prorate.lines, ['水費、總公司管理費、總公司POS費']);
  assert.equal(by.estimate.title, '估算');
  assert.ok(by.estimate.lines.includes('電費 32,935（依 8 月 44,391 ÷ 31 × 23）'), by.estimate.lines.join('|'));
  assert.ok(by.estimate.lines.includes('會計費用 5,194（依 8 月 7,000 ÷ 31 × 23；原本設定的金額只到 10 月）'));
  assert.equal(by.estimate.lines.length, 2);
  assert.deepEqual(by.labor.lines, ['依打卡工時推估（至 12/23）：薪資-正職']);
  assert.deepEqual(by.excluded.lines, ['本月期初沒有數字，上月盤點也還沒抓到：食材-上月庫存、食材-本月庫存']);
  assert.equal(by.excluded.title, '庫存沒調整');
  assert.deepEqual(by.missing.lines, ['支援MDSSL收入、支援DZY收入']);
  assert.ok(!by.other, 'POS_MANUAL 已移到卡片上半（manualText），不在「怎麼估的」');
  assert.ok(!by.final, '草稿月份沒有「已定稿」那一組');
});

t('怎麼估的：上月盤點當期初、本月還沒盤點、公式含估算；按天攤金額是 0 的不列', () => {
  const d = build('2026-12', 23);
  d.items.A020 = { kind: 'estimate', value: 50000, basis: { source: 'last_inventory', month: '2026-11', finish_at: '2026-12-01T22:12:00Z', amount: 50000 } };
  d.items.A021 = { kind: 'excluded', value: 0, basis: { reason: 'NO_CURRENT_INVENTORY' } };
  d.items.A065 = { kind: 'prorate', value: 0, basis: {} };
  d.items.A024 = { kind: 'formula_estimate', value: 100, basis: {} };
  d.items.A064 = { kind: 'formula_prorate', value: 100, basis: {} };
  const by = Object.fromEntries(howGroups(d, nameOf).map((x) => [x.key, x]));
  assert.ok(by.inventory.lines[0].includes('11 月最後一次完成的盤點（12/2 06:12）代替：食材-上月庫存'), by.inventory.lines[0]);
  assert.deepEqual(by.excluded.lines, ['本月還沒有盤點：食材-本月庫存']);
  assert.ok(!by.prorate, '值是 0 的按天攤不列');
  assert.deepEqual(by.formula_estimate.lines, ['A024']);
  assert.deepEqual(by.formula_prorate.lines, ['A064']);
});

t('怎麼估的：全是實際數字時沒有任何組（畫面寫「沒有估算」）；亂格式不當掉', () => {
  const d = build('2026-12', 23);
  assert.deepEqual(howGroups(d, nameOf), []);
  assert.deepEqual(howGroups({ days: [], items: null, notes: null }, nameOf), []);
  assert.deepEqual(howGroups({}, undefined), []);
});

// ---------- 2026-12-25 後端定版後（外部審查）：已定稿月份、asof.rev_diff、POS_MANUAL、提示碼全部有白話 ----------
// 已定稿月份的真實形狀（真後端算出來的）：mtd＝帳上定稿的數字；days＝每天用每天的營業額估；asof.rev_diff＝{daily, ledger}，所以每天加總 ≠ mtd 是規格。
const finalDiff = (extra) => {
  const d = build('2026-11', 29, { status: '定稿', finalized: true, n: 30 });
  const sum = d.days.reduce((s, x) => s + x.blocks['營收'], 0);
  d.mtd.blocks['營收'] = r2(sum + 12345);          // 帳上的營業額比每天加總多 12,345
  d.mtd.net_profit = r2(d.mtd.net_profit + 12345);
  d.asof = { pos_through: '2026-11-29', labor_as_of: null, intraday: null, generated_at: '2026-12-25T12:00:00+08:00', rev_diff: { daily: r2(sum), ledger: r2(sum + 12345) } };
  d.notes = [{ code: 'FINAL_FULL_MONTH_COSTS' }];
  return Object.assign(d, extra || {});
};
const allText = (d) => JSON.stringify([asofLine(d), warnBoxes(d, nameOf), howGroups(d, nameOf), revDiffText(d), manualText(d, nameOf)]);

t('已定稿＋有 rev_diff：上半多一行白話說明（金額千分位、差額），意思照規格', () => {
  const d = finalDiff();
  const dd = d.asof.rev_diff.daily, ll = d.asof.rev_diff.ledger;
  assert.equal(revDiffText(d), '每天的營業額加起來是 ' + fmtNum(dd) + ' 元，帳上的營業額是 ' + fmtNum(ll) + ' 元，相差 12,345 元。每天的數字是照每天的營業額估的，加起來不一定等於本月合計。');
  assert.ok(/\d{1,3}(,\d{3})+ 元/.test(revDiffText(d)), '千分位');
  assert.ok(!/rev_diff|daily|ledger|mtd|finalized/.test(revDiffText(d)), '不用術語');
  // 帳上比每天少時，差額也是正數
  const d2 = finalDiff(); d2.asof.rev_diff = { daily: 1004388, ledger: 1000000.4 };
  assert.ok(revDiffText(d2).includes('相差 4,388 元'), revDiffText(d2));
});

t('已定稿＋有 rev_diff：本月合計用 mtd（帳上定稿），不拿每天加總；每天加總 ≠ 本月合計畫面不自己比對報錯', () => {
  const d = finalDiff();
  const s = summary(d);
  assert.equal(s.finalized, true);
  assert.equal(s.mtd.rev, d.mtd.blocks['營收']);
  assert.equal(s.mtd.net, d.mtd.net_profit);
  const sumDays = d.days.reduce((a, x) => a + x.blocks['營收'], 0);
  assert.notEqual(Math.round(sumDays), Math.round(s.mtd.rev), '前提：每天加總和本月合計真的不同');
  const tr = tableRows(d);
  assert.equal(tr.total.cells.rev, d.mtd.blocks['營收'], '最下面一列＝mtd');
  assert.equal(tr.total.cells.net, d.mtd.net_profit);
  assert.equal(tr.rows.length, d.days.length, '每天仍是每天自己的數字');
  assert.equal(tr.rows[0].cells.rev, d.days[0].blocks['營收']);
  assert.deepEqual(warnBoxes(d, nameOf), [], '畫面不可以自己再比對報錯（沒有黃框）');
  assert.ok(!/對不起來/.test(allText(d)));
  const g = Object.fromEntries(howGroups(d, nameOf).map((x) => [x.key, x]));
  assert.ok(g.final && /整月/.test(g.final.lines.join('')), '已定稿那一組說成本是整月');
  assert.ok(g.final.lines.join('').includes('11/29'), 'FINAL_FULL_MONTH_COSTS：營業額只到 11/29，成本仍是整月');
});

t('已定稿＋沒有 rev_diff：不顯示那一行（也不顯示空白行、不報錯）', () => {
  const d = build('2026-11', 30, { status: '定稿', finalized: true, n: 30, asof: { pos_through: '2026-11-30', labor_as_of: null, intraday: null } });
  assert.equal(revDiffText(d), '');
  assert.equal(revDiffText(Object.assign(d, { asof: undefined })), '');
  assert.equal(revDiffText({}), '');
  assert.equal(revDiffText(null), '');
  // 格式不對的 rev_diff 不顯示（不會出現 NaN）
  [null, {}, { daily: 1 }, { daily: 'x', ledger: 2 }, { daily: NaN, ledger: 2 }, 'abc', 5].forEach((bad) => {
    const e = build('2026-11', 30, { status: '定稿', finalized: true, asof: { rev_diff: bad } });
    assert.equal(revDiffText(e), '', JSON.stringify(bad));
  });
});

t('POS_MANUAL（帳上營業額有人工輸入）：上半有白話說明，未定稿與已定稿各一種說法；沒有這個碼就沒有這行', () => {
  const draft = build('2026-12', 23, { notes: [{ code: 'POS_MANUAL', acc_ids: ['A001', 'A002'] }] });
  const tx = manualText(draft, nameOf);
  assert.ok(tx.includes('帳上的營業額有人工輸入的數字') && tx.includes('「本月損益」和這裡的營業額可能不同'), tx);
  assert.ok(tx.includes('UE 營收'), '列出是哪些科目：' + tx);
  const fin = finalDiff(); fin.notes.push({ code: 'POS_MANUAL', acc_ids: ['A001'] });
  const tf = manualText(fin, nameOf);
  assert.ok(tf.includes('帳上的營業額有人工輸入的數字') && tf !== tx, tf);
  assert.ok(!tf.includes('「本月損益」和這裡的營業額可能不同'), '已定稿的說法不同：本月合計照帳上的');
  assert.equal(manualText(build('2026-12', 23, { notes: [] }), nameOf), '');
  assert.equal(manualText(build('2026-12', 23, { notes: [{ code: 'POS_MANUAL' }] }), nameOf).includes('undefined'), false, 'acc_ids 缺也不出 undefined');
  assert.equal(manualText({}, nameOf), '');
});

t('不認得的提示碼：不顯示、不丟例外（notes 裡的、備註格式亂的、不認得的 reason／item kind）', () => {
  const junk = [{ code: 'FUTURE_CODE_X', acc_ids: ['A001'] }, { code: null }, { code: 5 }, {}, null, 'POS_MANUAL', 7, [], { code: 'POS_LEDGER_DIFF_2' }];
  const d = build('2026-12', 23, { notes: junk });
  d.items.A065 = { kind: 'brand_new_kind', value: 100, basis: { source: 'from_the_future' } };
  assert.deepEqual(warnBoxes(d, nameOf), []);
  assert.deepEqual(howGroups(d, nameOf), []);
  assert.equal(manualText(d, nameOf), '');
  assert.equal(revDiffText(d), '');
  assert.ok(!/FUTURE|future|brand_new|undefined|NaN/.test(allText(d)), allText(d));
  // 不認得的 reason：不畫；本月也不寫「明天早上才會進來」
  const un = (reason, m) => ({ ok: true, data: { enabled: true, store_id: 'S01', month: m, available: false, reason, status: '草稿', n: 31, finalized: false } });
  assert.equal(cardState(un('SOMETHING_NEW', '2026-12'), '2026-12'), 'hide');
  assert.equal(cardState(un(undefined, '2026-12'), '2026-12'), 'hide');
  assert.equal(unavailableText('SOMETHING_NEW'), '');
  assert.equal(unavailableText(undefined), '');
});

t('後端可能回的每一個提示碼都有白話文字（reason 與 notes 逐一）', () => {
  // 後端 gas/dailyPnlCore.js：reason＝NO_DAILY_REVENUE、ENGINE_ERROR；notes.code＝FORMULA_NOT_SCALED、NO_REVENUE_RATIO、DAY_SUM_MISMATCH、
  // POS_LEDGER_DIFF、POS_MANUAL、FINAL_FULL_MONTH_COSTS、MISSING、INVENTORY_NOT_ADJUSTED
  assert.ok(/明天早上才會進來/.test(unavailableText('NO_DAILY_REVENUE')));
  assert.ok(/算不出來/.test(unavailableText('ENGINE_ERROR')));
  const un = (reason, m) => ({ ok: true, data: { enabled: true, store_id: 'S01', month: m, available: false, reason, message: 'x', status: '草稿', n: 31, finalized: false } });
  assert.equal(cardState(un('NO_DAILY_REVENUE', '2026-12'), '2026-12'), 'wait');
  assert.equal(cardState(un('ENGINE_ERROR', '2026-12'), '2026-12'), 'wait');
  assert.equal(cardState(un('ENGINE_ERROR', '2026-11'), '2026-12'), 'hide', '過去月份不畫');
  const cases = {
    FORMULA_NOT_SCALED: [{ code: 'FORMULA_NOT_SCALED', acc_ids: ['A071'] }, false],
    NO_REVENUE_RATIO: [{ code: 'NO_REVENUE_RATIO' }, false],
    DAY_SUM_MISMATCH: [{ code: 'DAY_SUM_MISMATCH', blocks: ['食材'] }, false],
    POS_LEDGER_DIFF: [{ code: 'POS_LEDGER_DIFF', diffs: [{ acc_id: 'A002', daily: 100, ledger: 200 }] }, false],
    POS_MANUAL: [{ code: 'POS_MANUAL', acc_ids: ['A001'] }, false],
    MISSING: [{ code: 'MISSING', acc_ids: ['A050'] }, false],
    INVENTORY_NOT_ADJUSTED: [{ code: 'INVENTORY_NOT_ADJUSTED', acc_ids: ['A020'] }, true],
    FINAL_FULL_MONTH_COSTS: [{ code: 'FINAL_FULL_MONTH_COSTS' }, false]
  };
  Object.keys(cases).forEach((code) => {
    const fin = code === 'FINAL_FULL_MONTH_COSTS';
    const d = fin ? finalDiff({ notes: [cases[code][0]] }) : build('2026-12', 23, { notes: [cases[code][0]] });
    if (cases[code][1]) d.items.A020 = { kind: 'excluded', value: 0, basis: { reason: 'NO_OPENING' } };
    const lines = [].concat(warnBoxes(d, nameOf), howGroups(d, nameOf).map((g) => g.title + g.lines.join('')), manualText(d, nameOf));
    const text = lines.join('');
    assert.ok(text.length > 0, code + ' 沒有任何白話文字');
    assert.ok(!text.includes(code), code + ' 不可把碼原樣印給使用者：' + text);
    assert.ok(/[一-鿿]/.test(text), code);
  });
});

t('asof.rev_diff 與 mtd 同時存在時，asofLine 與標題不受影響', () => {
  const d = finalDiff();
  assert.equal(summary(d).title, '當月逐日損益（已定稿，成本為實際）');
  assert.equal(asofLine(d), '營業額到 11/29（每天早上 5 點多更新）');
});

t('白名單：getDailyPnl 只在「讀」清單，bridge／dryrun／Auth.gs 三處都有，寫清單沒有', () => {
  assert.ok(PNL_ACTIONS.includes('getDailyPnl'));
  assert.ok(READ_ACTIONS.pnl.includes('getDailyPnl'));
  assert.ok(!WRITE_ACTIONS.pnl.includes('getDailyPnl'));
  const gs = fs.readFileSync(new URL('../apps-script/platform/Auth.gs', import.meta.url), 'utf8');
  const read = gs.slice(gs.indexOf('var PROXY_READ_ACTIONS = {'), gs.indexOf('var PROXY_WRITE_ACTIONS = {'));
  const write = gs.slice(gs.indexOf('var PROXY_WRITE_ACTIONS = {'), gs.indexOf('var PROXY_WRITE_ACTIONS = {') + 6000);
  assert.ok(/\n  pnl: \[[^\]]*'getDailyPnl'/.test(read), '讀清單（pnl）');
  assert.ok(!write.includes('getDailyPnl'), '寫清單沒有');
  assert.equal(gs.split('getDailyPnl').length - 1, 1, 'Auth.gs 全檔只出現一次');
  assert.ok(!/PROXY_PNL_ADMIN_ACTIONS = \[[^\]]*getDailyPnl/.test(gs), '不是管級動作：能看 getMonth 的人就能看');
  assert.equal(PNL_ACTIONS.filter((x) => x === 'getDailyPnl').length, 1);
});

console.log(`pnl-daily：${n} 項全部通過`);
