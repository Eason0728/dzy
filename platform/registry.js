/**
 * 模組清單 —— 整個系統唯一「知道有哪些模組存在」的地方。
 *
 * ★ 加一支新系統進來，規定只能改這個檔（新增下面陣列裡的一列），
 *   platform/ 底下其他檔案一行都不該動。這條就是 docs/spec.md §6.1 的驗收標準。
 *   如果你發現「不改別的檔就加不進來」，那是分層破了，回頭修架構，不要在別處補洞。
 *
 * 每一列的格式：
 *   { id: '<模組 id>', load: () => import('<manifest.js 的相對路徑>') }
 *
 * id 要跟那份 manifest 的 id 一樣：manifest 載不到時，只剩這裡知道那一列是哪個功能。
 *
 * 順序＝首頁卡片與導覽列的顯示順序。
 * 這裡只載入 manifest（很輕）；模組本體要等使用者真的點進去，才由 manifest.entry() 載入。
 */

export const MODULES = [
  { id: 'users', load: () => import('../modules/users/manifest.js') },
  { id: 'perms', load: () => import('../modules/perms/manifest.js') },
  { id: 'audit-stock', load: () => import('../modules/audit-stock/manifest.js') },
  { id: 'audit-ops', load: () => import('../modules/audit-ops/manifest.js') },
  { id: 'dorm', load: () => import('../modules/dorm/manifest.js') },
  { id: 'staff', load: () => import('../modules/staff/manifest.js') },
  { id: 'me', load: () => import('../modules/me/manifest.js') },
  { id: 'bulletin', load: () => import('../modules/bulletin/manifest.js') },
  { id: 'approvals', load: () => import('../modules/approvals/manifest.js') },
  { id: 'storeops', load: () => import('../modules/storeops/manifest.js') },
  { id: 'inspection', load: () => import('../modules/inspection/manifest.js') },   // 營運部門：營運巡檢（排在營運工具後）
  { id: 'eng-newstore', load: () => import('../modules/eng-newstore/manifest.js') },   // 工程部門：新店工程（排在營運巡檢後）
  { id: 'eng-docs', load: () => import('../modules/eng-docs/manifest.js') },   // 工程部門：文件圖面（排在新店工程後）
  { id: 'eng-repair', load: () => import('../modules/eng-repair/manifest.js') },   // 工程部門：報修派工與廠商（第二批；試用期只有管理者，排在文件圖面後）
  { id: 'eng-fees', load: () => import('../modules/eng-fees/manifest.js') },   // 工程部門：加盟店費用與對帳單（第三批；試用期只有管理者，排在報修派工後）
  { id: 'eng-equip', load: () => import('../modules/eng-equip/manifest.js') },   // 工程部門：設備與保養（第四批；試用期只有管理者，排在加盟店費用後）
  { id: 'mktplan', load: () => import('../modules/mktplan/manifest.js') },   // 行銷部門：年度計畫（2026-12-22）
  { id: 'attendance', load: () => import('../modules/attendance/manifest.js') },
  { id: 'schedule', load: () => import('../modules/schedule/manifest.js') },
  { id: 'payroll', load: () => import('../modules/payroll/manifest.js') },
  { id: 'eval', load: () => import('../modules/eval/manifest.js') },   // 人資部門：績效評核（排在薪酬管理後）
  { id: 'purchase', load: () => import('../modules/purchase/manifest.js') },
  { id: 'ai-help', load: () => import('../modules/ai-help/manifest.js') },   // 資訊部門：小幫手管理（2026-11-02；排在收支管理之前）
  { id: 'cashbook', load: () => import('../modules/cashbook/manifest.js') },
  { id: 'transfer-fin', load: () => import('../modules/transfer-fin/manifest.js') },
  { id: 'pnl', load: () => import('../modules/pnl/manifest.js') },   // 財務部門：損益試算（排在貨單核對、收支管理、調撥管理之後）
  { id: 'remit', load: () => import('../modules/remit/manifest.js') },   // 財務部門：匯款清單（2026-11-18；排在損益試算後）
];

/**
 * 逐一載入所有 manifest，驗證後回傳合格的清單。
 * 單一模組載入失敗或驗證不過 → 只有那個模組不上架，其他照常
 *（一個模組寫壞不該讓整個系統開不起來）。
 * 回傳陣列上的 failed＝這次被略過的那幾列的 id（殼用它分辨「載入不了」與「沒有權限」）。
 */
export async function loadManifests(reportManifest) {
  const out = [];
  out.failed = [];
  for (const [i, entry] of MODULES.entries()) {
    let mod;
    try {
      mod = await entry.load();
    } catch (err) {
      console.error(`[registry] 第 ${i + 1} 個模組載入失敗，已略過：${err && err.message}`);
      out.failed.push(entry.id);
      continue;
    }
    const manifest = mod && mod.default;
    if (!reportManifest(manifest, `registry[${i}]`)) { out.failed.push(entry.id); continue; }
    out.push(manifest);
  }
  return out;
}
