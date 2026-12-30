// test/dd/dd1230_lib.mjs —— 三支金額類資料帶入測試（apv_travel_money／pnl_month_random／eng_fee_random）的共用小工具。
// 只有亂數、比對計數、原始碼載入（含「記憶體動手腳」）。這支本身不是測試，直接執行不做任何事。
//
// E2E_SEED=<n>    重現同一組資料
// E2E_MUTATE=<名> 只在記憶體裡改壞受測程式（磁碟不動），用來證明測試抓得到錯；各測試檔頭列得出名稱。

import fs from 'node:fs';

export function seeded() {
  const SEED = process.env.E2E_SEED ? Number(process.env.E2E_SEED) : Math.floor(Math.random() * 1e9) + 1;
  let st = SEED >>> 0;
  const rnd = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const chance = (p) => rnd() < p;
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = ri(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  return { SEED, rnd, ri, pick, chance, shuffle };
}

/** 比對計數：失敗只印前 12 個（附案例），最後一行固定印統計與種子 */
export function checker(seed, file) {
  const s = { passed: 0, failed: 0, known: 0, shown: 0 };
  const fail = (label, extra) => {
    s.failed++;
    if (s.shown++ < 12) console.error('FAIL: ' + label + (extra !== undefined ? '\n  ' + JSON.stringify(extra).slice(0, 2500) : ''));
  };
  return {
    s,
    ok(cond, label, extra) { if (cond) s.passed++; else fail(label, extra); },
    eq(got, want, label, extra) {
      if (stable(got) === stable(want)) s.passed++;
      else fail(label, { got, want, ctx: extra });
    },
    /** 已知差異：斷言「系統目前的行為」，系統改了就會紅，提醒回來改這裡 */
    known(cond, label, reason) {
      if (cond) { s.known++; console.log('KNOWN-DIFF: ' + label + '\n  原因：' + reason); } else fail('已知差異的行為變了（請回頭更新測試）：' + label);
    },
    done() {
      console.log('\n' + file + '：共 ' + (s.passed + s.failed + s.known) + ' 項檢查，通過 ' + s.passed + '，已知差異 ' + s.known + '，失敗 ' + s.failed + '　E2E_SEED=' + seed);
      if (s.failed) { console.log('重現：E2E_SEED=' + seed + ' node ' + file); process.exitCode = 1; }
    }
  };
}

/** 鍵排序後的 JSON（物件欄位順序不影響比對；陣列順序照舊） */
export function stable(x) {
  return JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
}

/**
 * 讀受測原始碼；E2E_MUTATE 指到的那一條替換套在記憶體裡的字串上（磁碟檔不動）。
 * mutations＝{名稱: {file, from, to}}；指定的名稱不存在、或 from 在原始碼裡找不到＝直接丟錯（不可讓「沒改到」看起來像測試沒抓到）。
 */
export function sourceReader(mutations) {
  const name = process.env.E2E_MUTATE || '';
  if (name && !mutations[name]) throw new Error('E2E_MUTATE 不認得：' + name + '（可用：' + Object.keys(mutations).join('、') + '）');
  if (name) console.log('*** E2E_MUTATE=' + name + '：受測程式已在記憶體裡改壞（磁碟檔沒動），預期本次會紅 ***');
  return (absPath) => {
    let code = fs.readFileSync(absPath, 'utf8');
    const m = name ? mutations[name] : null;
    if (m && absPath.endsWith('/' + m.file)) {
      if (!code.includes(m.from)) throw new Error('E2E_MUTATE=' + name + '：原始碼裡找不到要改的那一段');
      code = code.replace(m.from, m.to);
    }
    return code;
  };
}
