/**
 * EngCalc.gs — 工程部門（新店工程）：金額、延後連動、流程擋點、首頁提醒、三身分欄位裁切、自由文字防漏。
 * 規格 docs/eng/spec.md 的 C、D、E、F、G 節（含修正單 1）；測試 test/eng-calc.test.mjs。
 * 純函式：不碰任何分頁、不讀時鐘（今天一律由呼叫端傳 'YYYY-MM-DD'）、不讀 session。
 * 讀表、寫表、上鎖、ver 遞增、寫 eng_delays／eng_log 都在 Eng.gs；這裡只回「要改哪些列的哪些值」。
 *
 * ════════════════════════════ 介面（Eng.gs 照這裡呼叫；要改請寫在下方「介面變更紀錄」） ════════════════════════════
 *
 * 【本檔擁有的全域名稱】Eng.gs 不要重複宣告：ENG_FIELDS、ENG_STATION_NAMES、ENG_DEPTS、ENG_BRANDS、ENG_LIMITS，
 *   以及下列所有 eng…_ 函式。（Eng.gs 自己的 engRoles_(c) 用 hasPerm_；本檔的身分正規化叫 engRolesOf_，不撞名。）
 *
 * 【共通形狀】
 *   roles   ＝ {edit:bool, ops:bool, fin:bool, admin?:bool} 或 perms 陣列（['platform.eng-ops', …] 或含 '*'）。
 *             admin:true 或 perms 含 '*' → 視同三種都有。三種都沒有 → 各 engView*_／engAlerts_ 回 null（呼叫端回 forbidden）。
 *   today   ＝ 'YYYY-MM-DD'（台北日期）。
 *   raw     ＝ 一個專案的原始列（Eng.gs 讀表、JSON 解開後組好；營／財讀不到的表就不要放，見 engNeeds_）：
 *     { project:{id, store_name, unit, brand, kind, pm_emp, pm_name, budget, hv_started_at, note, void_reason, state, ver, test, last_req},
 *       owner:{name, phone}|null,                                     // eng_owners；只有 engNeeds_(roles).owner 為真才讀
 *       stations:[{idx 1–8, orig, plan, done, late, why}],             // eng_stations（8 列）
 *       todos:[{id, seq, dept, text, due, anchor_idx, offset_days, done_at, done_by, checker, tpl_id, state, ver}],
 *       changes:[{id, no, title, amount, days, vendor, opened_on, signed_on, signed_files[], quote_files[], notified_on,
 *                 finished_on, void_reason, state, ver}],
 *       bills:[{id, billed_on, amount, note, void_reason, state, ver}],
 *       diary:[{id, date, by, trades[], note, issue, photos[], state, ver}],      // by＝寫的人的名字（Eng.gs 換好）
 *       hvItems:[{id, seq, area, name, result, photos[], checked_by, checked_at, state, ver}],
 *       defects:[{id, item_id, text, vendor, due, photos[], fixed_on, fixed_photos[], closed_on, closed_by, recheck_note, state, ver}],
 *       docs:{files:n, updated:'YYYY-MM-DD'|''},                      // 這家店 P:<id> 資料夾的有效圖面數與最後更新日
 *       files:{ <檔號>:{mime, bytes, state} } }                       // signed_files／quote_files 用到的 eng_files 列（可省）
 *     列的 purged 欄非空（或舊寫法 state='purged'）一律當不存在；state='void' 不算進任何數字，
 *     只有 opts.includeVoid 且有工時才出現在清單。
 *   錯誤    ＝ {ok:false, error:'<錯誤碼>', message:'<中文>'}；通過 ＝ {ok:true, …}。
 *
 * 【D 數字】
 *   engAmountCheck_(kind, v) → {ok:true} | 錯誤 amount_invalid
 *       kind 'budget'（0～999,999,999）／'change'（≠0、|v|≤99,999,999）／'bill'（1～99,999,999）；只收 number 型別整數。
 *   engBilled_(bills) → 整數：有效請款加總。
 *   engSum_(budget, changes, bills) → {delta, est, over, countedN, waitN, waitAmt, unbilled, billedPct, line:{text, kind}}
 *       line 優先序：已請款>預估總額「已請款超過預估總額 N」bad → over>0「超出原預算 N」bad → over<0「比原預算少 N」ok
 *       → 「在原預算內」''。billedPct＝est>0 ? round(billed×100/est) : null（可 >100）；unbilled 可為負。
 *   engMoney_(n) → '86,000'（負數 '-14,000'）。
 *   engProjectDates_(stations) → {open, origOpen, late, opened, lateLine:{text, kind}}
 *       第 8 站：open＝done||plan、late＝open−orig（可為負）、opened＝done 非空；
 *       lateLine：late>0「比原訂晚 N 天」bad、late<0「比原訂早 N 天」ok、0「照原訂日期」''。
 *   engIsLive_(raw) → bool                                          // 未作廢、未清、第 8 站未完成
 *   engKpis_(raws, today) → {live, firstOpen:{id,store,open}|null, late:[{id,store,late}], overdueN, soonN,
 *                            waitN, waitAmt, overBudgetN, overBudgetSum, billedTotal}   // 只算進行中；未裁切，經 engViewList_ 才給前端
 *
 * 【F 延後連動】
 *   engShift_(stations, todos, op, today) → 錯誤 | {ok:true, noop:bool, delta,
 *        stations:[{idx, set:{plan?, done?, late?, why?}}],          // 只列有變的站
 *        todos:[{id, set:{due}}],                                     // 被推的待辦（各自 ver+1 由 Eng.gs 做）
 *        delay:{idx, kind:'plan'|'done', before, after, days, reason, moved:{stations:[{idx,before,after}], todos:[{id,before,after}]}}|null,
 *        next:[…8 站套用後的完整複本…] }
 *       op ＝ {kind:'plan'|'done', idx:1–8, value:'YYYY-MM-DD'|''（done 空＝取消完成）, reason, handoverState?:'todo'|'doing'|'done',
 *              leak?:{owners:[名字], vendors:[廠商名]}}               // reason 會過 engTextLeak_
 *       只有 kind 'plan' 會推後面的站與待辦；kind 'done' 不論早晚都不推（晚完成只記該站 late 與原因）。
 *       錯誤碼：bad_request、bad_date、station_done、station_order、reason_required、handover_open、earlier_open（第 8 站標完成時前面還有站沒完成）、ops_text_leak。
 *   engLastStationGate_(stations) → null | earlier_open 錯誤        // 第 8 站標完成的前置檢查（engShift_ 內部呼叫；只擋最後一站）
 *   engTodoAnchor_(stations, due, anchorIdx?) → {anchor_idx, offset_days}
 *       沒給 anchorIdx＝新增：錨站＝當時下一個未完成站（全完成＝第 8 站）；給了＝手動改 due：錨站不變、重算 offset。
 *   engVerCheck_(row, ver, reqId[, actor]) → {ok:true} | {ok:true, replay:true} | 錯誤 conflict   // ver 沒帶也算不符（修正單 3）
 *
 * 【E 流程擋點】（只看資料本身；檔案是否本人上傳、未綁等由 EngFiles.gs engFilesCheck_ 另驗）
 *   engChangeGate_(action, change, input, today) → {ok:true} | 錯誤
 *       'save'   input {amount?}                 → state≠wait＝bad_state；amount 不合＝amount_invalid
 *       'void'   input {reason}                  → state≠wait＝bad_state；reason 空＝reason_required
 *       'sign'   input {signed_on, files:[檔號], est}   est＝簽回前的預估總額（engSum_().est）
 *                → state≠wait＝bad_state；files 空＝need_signed_file；signed_on 非日期／>today／<opened_on＝bad_date；
 *                  est＋amount<0＝bad_amount
 *       'notify' input {notified_on?, files:{檔號:{state}}}
 *                → wait＝not_signed；其他非 signed＝bad_state；signed_files 沒有一張 state＝bound＝need_signed_file；
 *                  notified_on 有給：非日期／<signed_on／>today＝bad_date
 *       'done'   input {finished_on}             → state≠work＝bad_state；非日期／<notified_on／>today＝bad_date
 *   engBillGate_(input, today) → {ok:true} | 錯誤                   // input {amount, billed_on}：amount_invalid、bad_date
 *   engBudgetGate_(oldBudget, newBudget, reason) → {ok:true, changed} | 錯誤 amount_invalid、need_reason
 *   engTodoGate_(input, ctx) → {ok:true} | 錯誤                     // input {text, dept, due}；ctx 同 engTextLeak_
 *       text 空＝bad_request；dept 不在 ENG_DEPTS＝bad_dept；due 非日期＝bad_date；text 夾帶＝ops_text_leak
 *   engHandoverState_(startedAt, items, defects) → 'todo'|'doing'|'done'   // done＝已開始、項目≥1、全 ok、沒有 open／fixed 缺失
 *   engHvStartGate_(project, reqId[, actor]) → {ok:true} | {ok:true, replay:true} | 錯誤 bad_state   // 已開始＋同 req_id＝重送
 *   engHvItemGate_(action, item, input, defects, hvDone?) → {ok:true} | 錯誤        // action add／edit／check／void；hvDone＝第 5 站（點交）已標完成（Eng.gs 讀站點傳進來；沒傳＝不擋）
 *       'add'   → hvDone＝station_done（點交這一站已經標完成，要先取消完成才能再加）
 *       'check' input {result:'ok'|'bad', photos[], defect?{text}} → 少照片／bad 沒寫缺失＝bad_request；result 'bad' 且 hvDone＝station_done（判沒問題不擋）
 *       'void'  → 該項還有 open／fixed 缺失＝has_open_defect
 *   engDefectGate_(action, defect, input, today) → {ok:true, state:'<新狀態>'} | 錯誤
 *       'fix'（open→fixed；input.fixed_on 非日期／>today＝bad_date）／'recheck'（fixed→closed；input.pass=false → open，
 *       input.note 空＝reason_required）；狀態不對＝bad_state
 *   engHvItemAuto_(item, defects) → 'ok'|null                       // 該項有缺失且全部 closed → 'ok'（Eng.gs 照寫）
 *
 * 【G 首頁提醒】
 *   engAlerts_(roles, views, today) → {badge, items:[{level, when, text, sub, view, params}]} | null
 *       views＝同一位使用者的 engViewProject_ 結果陣列（已裁切）。只算進行中；各類聯集、同一句去重；badge＝error＋warn 則數。
 *
 * 【C 欄位裁切】（輸出一律從空物件開始，只複製 ENG_FIELDS 清單上的鍵；聯集＝各身分清單合併）
 *   ENG_FIELDS ＝ {project, listRow, kpis, station, todo, todoItem, change, bill, diary, hvItem, defect, me} × {edit, ops, fin}
 *   engRolesOf_(roles) → {edit, ops, fin} | null                   // 正規化；admin／'*'＝三種都有；都沒有＝null
 *   engNeeds_(roles) → {owner, stations, todos, changes, bills, diary, hv, docs, files} 的 bool | null   // Eng.gs 只讀為真的表
 *   engPick_(src, keys) → 新物件（只含 keys 中 src 有的鍵）
 *   engViewProject_(roles, raw, today, opts?) → 專案物件 | null      // engProjectGet、寫入回傳的 project、conflict 的 current
 *       opts {includeVoid?:bool}（只有工有效）
 *   engViewList_(roles, raws, today, opts?) → {kpis, rows[]} | null // opts {filter:'live'|'done'}，預設 live
 *   engViewTodoList_(roles, raws, today, opts?) → {items[]} | null  // engTodoList；只有財＝null。opts {dept?:代號, include_done?}
 *   engViewTodo_(roles, todo, today, ctx?) → 物件 | null             // 只有財＝null；給 ctx {projectId, store}＝todoItem 形狀
 *   engViewChange_(roles, change, today, files?) → 物件 | null       // 只有營＝null
 *   engViewBill_(roles, bill) → 物件 | null                          // 只有營＝null
 *   engViewStation_(roles, station, today) → 物件 | null            // 只有財＝null
 *   engViewMe_(roles, info) → engMe 的 data | null                  // info＝Eng.gs 組好的完整 engMe；營、財不給 trades／docCats／limits／staff；liveAt（開始正式使用的日期）三種都給
 *
 * 【自由文字防漏】（盡力而為；真正的保證是營、財的讀取路徑拿不到那些欄位）
 *   engTextLeak_(text, ctx) → {ok:true} | 錯誤 ops_text_leak（多帶 hit:'amount'|'phone'|'owner'|'vendor'）
 *       營看得到的字（待辦名稱、延後原因、店名）寫入前呼叫。ctx {owners:[加盟主姓名], vendors:[本專案變更單廠商名]}。
 *   engFinTextLeak_(text, ctx) → {ok:true} | 錯誤 fin_text_leak（hit:'phone'|'owner'）
 *       財看得到的字（變更單 title、vendor、已請款 note、店名）寫入前呼叫；金額不擋。ctx {owners}。
 *   engOpsTexts_(raw) → [{kind:'store'|'todo'|'why', id, label, text}]          // 本專案營看得到的字
 *   engFinTexts_(raw) → [{kind:'store'|'change_title'|'change_vendor'|'bill_note', id, label, text}]
 *   engReverseLeak_(name, items, code) → {ok:true} | {ok:false, error:code, message, hits:[{kind,id,label}]}
 *       反向檢查：寫入廠商名或加盟主姓名時，掃上面兩個清單，回命中哪幾段。
 *
 * 【寫入時 Eng.gs 該呼叫哪些】
 *   engProjectCreate／Save：engAmountCheck_('budget')；Save 改 budget 再加 engBudgetGate_；store_name → engTextLeak_＋engFinTextLeak_；
 *       owner.name 有變 → engReverseLeak_(name, engOpsTexts_(raw), 'ops_text_leak') 與 (…engFinTexts_(raw), 'fin_text_leak')
 *   engStationPlan／Done：engVerCheck_ → engShift_（Done 第 5 站先算 engHandoverState_ 放進 op.handoverState）
 *   engTodoSave：engVerCheck_（改既有列）→ engTodoGate_ → engTodoAnchor_
 *   engTplSave／Import：每項 text → engTextLeak_（ctx 空，只擋樣式）
 *   engChangeCreate：engAmountCheck_('change')、title／vendor → engFinTextLeak_、vendor → engReverseLeak_(vendor, engOpsTexts_(raw), 'ops_text_leak')
 *   engChangeSave／Void／Sign／Notify／Done：engVerCheck_ → engChangeGate_（Save 改 title／vendor 同 Create 的文字檢查）
 *   engBillAdd：engBillGate_、note → engFinTextLeak_
 *   engHvStart：engHvStartGate_；engHvItemCheck／Void：engHvItemGate_；engDefectFix／Recheck：engDefectGate_ → engHvItemAuto_
 *
 * 【介面變更紀錄】
 *   2026-12-25 審查建議與畫面缺口（fix2）：
 *     - engHvItemGate_ 多第 5 參數 hvDone、多 'add'：第 5 站（點交）已完成時，新增點交項目與判「有問題」擋 station_done。
 *     - engShift_ kind 'done' 取消完成：標完成時晚了幾天（plan→done 的差，>0）就把該站 late 扣回來（set 多 late），再標完成不重複累加。
 *     - ENG_FIELDS.me 多 liveAt（三種身分）、staff（只有工）；ENG_FIELDS.project.edit 多 pmEmp（負責工程師的員工編號，營、財沒有）。
 *     - 防漏錯誤（ops_text_leak／fin_text_leak）的 field／row 由 Eng.gs 補（engLeakAt_），本檔的函式仍只回 hit／hits。
 *   2026-12-25 A 包驗收後：engVerCheck_、engHvStartGate_ 多選用第 4／3 參數 actor：req_id 相同視為重送時，還要 row.updated_by＝actor（不同人用同一個 req_id → conflict）；不給 actor 維持舊行為。
 *   2026-12-25 修正單 1 後（commit「EngCalc 介面定稿」之後的第一次改）：
 *     - 日期不合一律回 bad_date（原寫 bad_request）：engShift_、engChangeGate_ sign／notify／done。
 *     - engChangeGate_ 'done' 的 finished_on<notified_on 由 bad_state 改 bad_date；'sign' 的 input 多 est（擋 bad_amount）。
 *     - engShift_ kind 'done' 不再推後面的站與待辦（修正單 16）。
 *     - engTodoAnchor_ 多第 3 參數 anchorIdx（手動改 due 重算 offset）。
 *     - engHvItemGate_ 改成 (action, item, input, defects)，多 'void'（has_open_defect）。
 *     - engProjectDates_ 多回 lateLine。
 *     - 新增 engBillGate_、engBudgetGate_、engTodoGate_、engHvStartGate_、engViewMe_、engFinTextLeak_、
 *       engOpsTexts_、engFinTexts_、engReverseLeak_；ENG_FIELDS 多 me。
 *     - 財的 kpis 不給 live、firstOpen；營、財 can.edit=false；todo／bill／hvItem／defect 的 ver 只給工。
 * ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 */

var ENG_STATION_NAMES = ['簽約', '圖面定稿', '進場施工', '設備進場', '點交', '教育訓練', '試營運', '開幕'];
var ENG_DEPTS = [
  { code: 'eng', name: '工程部' }, { code: 'ops', name: '營運部' }, { code: 'purchase', name: '採購部' },
  { code: 'fin', name: '財務部' }, { code: 'marketing', name: '行銷部' }
];
var ENG_BRANDS = { mala: '小辛辣', mzt: '墨竹亭', yiwu: '一悟' };
var ENG_LIMITS = { budgetMax: 999999999, changeMax: 99999999, billMax: 99999999, reasonMax: 200, todoTextMax: 200, soonDays: 7 };

// ───────────────────────── 小工具 ─────────────────────────
function engErr_(code, message) { return { ok: false, error: code, message: message }; }
function engTrim_(s) { return String(s === null || s === undefined ? '' : s).replace(/^[\s　]+|[\s　]+$/g, ''); }
/** 列還在不在（purged 欄非空、或舊寫法 state='purged' ＝不存在） */
function engExists_(row) { return !!row && !row.purged && row.state !== 'purged'; }
/** 列算不算有效（存在且沒作廢） */
function engValid_(row) { return engExists_(row) && row.state !== 'void'; }
function engIsDate_(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  var t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
function engDayNum_(s) { return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000; }
/** b − a 的天數（任一不是日期＝null） */
function engDays_(a, b) { return (engIsDate_(a) && engIsDate_(b)) ? Math.round(engDayNum_(b) - engDayNum_(a)) : null; }
function engAddDays_(s, n) {
  var t = new Date((engDayNum_(s) + n) * 86400000);
  var p = function (x) { return (x < 10 ? '0' : '') + x; };
  return t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate());
}
/** '2027-02-06' → '2/6' */
function engMD_(s) { return engIsDate_(s) ? (+s.slice(5, 7)) + '/' + (+s.slice(8, 10)) : ''; }
function engDeptName_(code) {
  for (var i = 0; i < ENG_DEPTS.length; i++) if (ENG_DEPTS[i].code === code) return ENG_DEPTS[i].name;
  return '';
}
function engStation_(stations, idx) {
  var list = stations || [];
  for (var i = 0; i < list.length; i++) if (Number(list[i].idx) === idx) return list[i];
  return null;
}

// ───────────────────────── D 數字 ─────────────────────────
function engAmountCheck_(kind, v) {
  var bad = engErr_('amount_invalid', '金額要填整數元（不能有小數、逗號或文字）');
  if (typeof v !== 'number' || !isFinite(v) || Math.floor(v) !== v) return bad;
  if (kind === 'budget') return (v >= 0 && v <= ENG_LIMITS.budgetMax) ? { ok: true } : bad;
  if (kind === 'change') return (v !== 0 && Math.abs(v) <= ENG_LIMITS.changeMax) ? { ok: true } : bad;
  if (kind === 'bill') return (v >= 1 && v <= ENG_LIMITS.billMax) ? { ok: true } : bad;
  return bad;
}

function engBilled_(bills) {
  var n = 0;
  (bills || []).forEach(function (b) { if (engValid_(b)) n += Number(b.amount) || 0; });
  return n;
}

function engMoney_(n) {
  n = Math.round(Number(n) || 0);
  return (n < 0 ? '-' : '') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function engSum_(budget, changes, bills) {
  var base = (typeof budget === 'number' && isFinite(budget)) ? budget : 0;
  var delta = 0, countedN = 0, waitN = 0, waitAmt = 0;
  (changes || []).forEach(function (c) {
    if (!engValid_(c)) return;
    var a = Number(c.amount) || 0;
    if (c.state === 'signed' || c.state === 'work' || c.state === 'done') { delta += a; countedN++; }
    else if (c.state === 'wait') { waitN++; waitAmt += a; }
  });
  var billed = engBilled_(bills);
  var est = base + delta;
  var over = est - base;
  var line;
  if (billed > est) line = { text: '已請款超過預估總額 ' + engMoney_(billed - est), kind: 'bad' };
  else if (over > 0) line = { text: '超出原預算 ' + engMoney_(over), kind: 'bad' };
  else if (over < 0) line = { text: '比原預算少 ' + engMoney_(-over), kind: 'ok' };
  else line = { text: '在原預算內', kind: '' };
  return {
    delta: delta, est: est, over: over, countedN: countedN, waitN: waitN, waitAmt: waitAmt,
    unbilled: est - billed, billedPct: est > 0 ? Math.round(billed * 100 / est) : null, line: line
  };
}

function engLateLine_(late) {
  if (late > 0) return { text: '比原訂晚 ' + late + ' 天', kind: 'bad' };
  if (late < 0) return { text: '比原訂早 ' + (-late) + ' 天', kind: 'ok' };
  return { text: '照原訂日期', kind: '' };
}

function engProjectDates_(stations) {
  var s8 = engStation_(stations, 8) || {};
  var open = s8.done || s8.plan || '';
  var late = engDays_(s8.orig, open);
  if (late === null) late = 0;
  return { open: open, origOpen: s8.orig || '', late: late, opened: !!s8.done, lateLine: engLateLine_(late) };
}

function engIsLive_(raw) {
  if (!raw || !raw.project || !engValid_(raw.project)) return false;
  return !engProjectDates_(raw.stations).opened;
}

function engTodoLeft_(t, today) { return engDays_(today, t.due); }

function engKpis_(raws, today) {
  var out = { live: 0, firstOpen: null, late: [], overdueN: 0, soonN: 0, waitN: 0, waitAmt: 0, overBudgetN: 0, overBudgetSum: 0, billedTotal: 0 };
  (raws || []).forEach(function (raw) {
    if (!engIsLive_(raw)) return;
    var p = raw.project;
    var dt = engProjectDates_(raw.stations);
    out.live++;
    if (dt.open && (!out.firstOpen || dt.open < out.firstOpen.open)) out.firstOpen = { id: p.id, store: p.store_name, open: dt.open };
    if (dt.late > 0) out.late.push({ id: p.id, store: p.store_name, late: dt.late });
    (raw.todos || []).forEach(function (t) {
      if (!engValid_(t) || t.done_at) return;
      var left = engTodoLeft_(t, today);
      if (left === null) return;
      if (left < 0) out.overdueN++;
      else if (left <= ENG_LIMITS.soonDays) out.soonN++;
    });
    var s = engSum_(p.budget, raw.changes, raw.bills);
    out.waitN += s.waitN;
    out.waitAmt += s.waitAmt;
    if (s.over > 0) { out.overBudgetN++; out.overBudgetSum += s.over; }
    out.billedTotal += engBilled_(raw.bills);
  });
  return out;
}

// ───────────────────────── F 延後連動 ─────────────────────────
function engCopyStations_(stations) {
  return (stations || []).map(function (s) {
    return { idx: Number(s.idx), orig: s.orig || '', plan: s.plan || '', done: s.done || '', late: Number(s.late) || 0, why: s.why || '' };
  }).sort(function (a, b) { return a.idx - b.idx; });
}

function engReasonCheck_(reason, leakCtx) {
  var r = engTrim_(reason);
  if (r.length < 1 || r.length > ENG_LIMITS.reasonMax) return engErr_('reason_required', '要寫原因（1～200 字）');
  var lk = engTextLeak_(r, leakCtx || {});
  if (!lk.ok) return lk;
  return { ok: true, reason: r };
}

/** 最後一站（第 8 站＝開幕）要前面 1～7 站都完成才能標完成（2026-12-25 工程部驗收，M 節替主管做的決定）。只管最後一站；其他站不要求順序。
 *  回 null＝可以；否則回 earlier_open 錯誤（白話、帶還沒完成的站名） */
function engLastStationGate_(stations) {
  var open = engCopyStations_(stations).filter(function (x) { return x.idx < 8 && !x.done; });
  if (!open.length) return null;
  return engErr_('earlier_open', '前面還有站沒完成，不能標開幕（還沒完成：' + open.map(function (x) { return ENG_STATION_NAMES[x.idx - 1]; }).join('、') + '）');
}

/** 開幕（第 8 站）已完成時，不能取消第 1～7 站的完成：不然專案仍算已開幕、卻有一站沒完成（2026-12-25 第四輪，M 節替主管做的決定）。
 *  取消第 8 站本身不受限（要改前面的站，先取消開幕）。回 null＝可以；否則回 opened_locked 錯誤。純函式，由 engShift_ 在任何寫入前呼叫 */
function engOpenedLockGate_(stations, idx) {
  if (!(idx >= 1 && idx < 8)) return null;
  var s8 = engStation_(engCopyStations_(stations), 8);
  if (!s8 || !s8.done) return null;
  return engErr_('opened_locked', '已經標開幕了，要先取消開幕才能改前面的站');
}

function engShift_(stations, todos, op, today) {
  op = op || {};
  var idx = Number(op.idx);
  if (!(idx >= 1 && idx <= 8 && Math.floor(idx) === idx)) return engErr_('bad_request', '站別不對');
  if (op.kind !== 'plan' && op.kind !== 'done') return engErr_('bad_request', '動作不對');
  var next = engCopyStations_(stations);
  var s = engStation_(next, idx);
  if (!s) return engErr_('bad_request', '找不到這一站');
  var prev = idx > 1 ? engStation_(next, idx - 1) : null;
  var value = op.value === null || op.value === undefined ? '' : String(op.value);
  var noop = { ok: true, noop: true, delta: 0, stations: [], todos: [], delay: null, next: next };

  if (op.kind === 'plan') {
    if (!engIsDate_(value)) return engErr_('bad_date', '日期格式不對');
    if (s.done) return engErr_('station_done', '這一站已經完成，不能改預計日');
    var prevDate = prev ? (prev.done || prev.plan) : '';
    if (prevDate && value < prevDate) return engErr_('station_order', '不能早於前一站（' + ENG_STATION_NAMES[idx - 2] + ' ' + engMD_(prevDate) + '）');
    var delta = engDays_(s.plan, value);
    if (delta === null) return engErr_('bad_date', '這一站原本的預計日不對');
    if (delta === 0) return noop;
    var rc = engReasonCheck_(op.reason, op.leak);
    if (!rc.ok) return rc;
    var out = { ok: true, noop: false, delta: delta, stations: [], todos: [], delay: null, next: next };
    var movedSt = [], movedTd = [];
    var before = s.plan;
    s.plan = value; s.late = s.late + delta; s.why = rc.reason;
    out.stations.push({ idx: idx, set: { plan: s.plan, late: s.late, why: s.why } });
    movedSt.push({ idx: idx, before: before, after: s.plan });
    next.forEach(function (x) {
      if (x.idx <= idx || x.done || !engIsDate_(x.plan)) return;
      var b = x.plan;
      x.plan = engAddDays_(x.plan, delta);
      out.stations.push({ idx: x.idx, set: { plan: x.plan } });
      movedSt.push({ idx: x.idx, before: b, after: x.plan });
    });
    (todos || []).forEach(function (t) {
      if (!engValid_(t) || t.done_at) return;
      var a = t.anchor_idx;
      if (a === '' || a === null || a === undefined || !(Number(a) >= idx)) return;
      if (!engIsDate_(t.due)) return;
      var nd = engAddDays_(t.due, delta);
      out.todos.push({ id: t.id, set: { due: nd } });
      movedTd.push({ id: t.id, before: t.due, after: nd });
    });
    out.delay = { idx: idx, kind: 'plan', before: before, after: value, days: delta, reason: rc.reason, moved: { stations: movedSt, todos: movedTd } };
    return out;
  }

  // kind 'done'：只改這一站，不推任何站與待辦（修正單 16）
  if (value === '') {
    if (!s.done) return noop;
    var lockGap = engOpenedLockGate_(next, idx);   // 開幕已完成：前面的站先不能取消（取消第 8 站本身可以）
    if (lockGap) return lockGap;
    // 標完成時晚了幾天就記了幾天的 late；取消完成要扣回來，否則再標一次會重複累加（2026-12-25 審查 NOTE 3）。
    // 已完成的站不能改預計日，所以 s.plan 與標完成當時相同，差幾天算得回來。
    var undo = engDays_(s.plan, s.done);
    s.done = '';
    var setCancel = { done: '' };
    if (undo !== null && undo > 0) { s.late = s.late - undo; setCancel.late = s.late; }
    return { ok: true, noop: false, delta: 0, stations: [{ idx: idx, set: setCancel }], todos: [], delay: null, next: next };
  }
  if (!engIsDate_(value)) return engErr_('bad_date', '日期格式不對');
  if (s.done === value) return noop;
  if (s.done) return engErr_('station_done', '這一站已經完成；要改完成日請先取消完成');
  if (value > today) return engErr_('bad_date', '完成日不能晚於今天');
  if (prev && prev.done && value < prev.done) return engErr_('station_order', '不能早於前一站完成日（' + engMD_(prev.done) + '）');
  if (idx === 5 && op.handoverState !== 'done') return engErr_('handover_open', '點交還沒完成（每項確認、缺失都複查通過）');
  if (idx === 8) { var gap = engLastStationGate_(next); if (gap) return gap; }   // 最後一站（開幕）：前面各站都完成才能標；其他站順序不限（工地會交錯）
  var diff = engDays_(s.plan, value);
  if (diff === null) diff = 0;
  // 規格待釐清（已記 spec N5）：修正單 16 只說標完成不推；晚完成仍要原因、記該站 late。
  if (diff > 0) {
    var rc2 = engReasonCheck_(op.reason, op.leak);
    if (!rc2.ok) return rc2;
    s.done = value; s.late = s.late + diff; s.why = rc2.reason;
    return {
      ok: true, noop: false, delta: 0, stations: [{ idx: idx, set: { done: value, late: s.late, why: s.why } }], todos: [],
      delay: { idx: idx, kind: 'done', before: s.plan, after: value, days: diff, reason: rc2.reason, moved: { stations: [], todos: [] } }, next: next
    };
  }
  s.done = value;
  return { ok: true, noop: false, delta: 0, stations: [{ idx: idx, set: { done: value } }], todos: [], delay: null, next: next };
}

function engTodoAnchor_(stations, due, anchorIdx) {
  var list = engCopyStations_(stations);
  var st = null;
  if (anchorIdx !== undefined && anchorIdx !== null && anchorIdx !== '') st = engStation_(list, Number(anchorIdx));
  if (!st) {
    for (var i = 0; i < list.length; i++) if (!list[i].done) { st = list[i]; break; }
    if (!st) st = engStation_(list, 8);
  }
  if (!st) return { anchor_idx: '', offset_days: '' };
  var off = engDays_(st.plan, due);
  return { anchor_idx: st.idx, offset_days: off === null ? '' : off };
}

function engVerCheck_(row, ver, reqId, actor) {
  if (row && ver !== undefined && ver !== null && ver !== '' && Number(ver) === Number(row.ver)) return { ok: true };
  // 同 req_id＝同一人斷線重送；有給 actor 時還要「上次改的人＝這次的人」，不同人拿到同一個 req_id 不算重送（2026-12-25）
  if (row && reqId && row.last_req && String(row.last_req) === String(reqId) && (actor === undefined || actor === null || String(row.updated_by) === String(actor))) return { ok: true, replay: true };
  return engErr_('conflict', '剛被別人改過，已更新成最新的');
}

// ───────────────────────── E 流程擋點 ─────────────────────────
function engChangeGate_(action, c, input, today) {
  c = c || {}; input = input || {};
  var st = c.state;
  if (action === 'save') {
    if (st !== 'wait') return engErr_('bad_state', '已簽回的變更單不能改；要調整請開一張負數變更單');
    if (input.amount !== undefined) { var ac = engAmountCheck_('change', input.amount); if (!ac.ok) return ac; }
    return { ok: true };
  }
  if (action === 'void') {
    if (st !== 'wait') return engErr_('bad_state', '已簽回的變更單不能作廢；要取消請開一張負數變更單');
    if (!engTrim_(input.reason)) return engErr_('reason_required', '要寫作廢原因');
    return { ok: true };
  }
  if (action === 'sign') {
    if (st !== 'wait') return engErr_('bad_state', '這張變更單不是等簽回');
    if (!Array.isArray(input.files) || input.files.length < 1) return engErr_('need_signed_file', '要先上傳加盟主簽回的報價單');
    var so = input.signed_on;
    if (!engIsDate_(so) || so > today || (engIsDate_(c.opened_on) && so < c.opened_on)) return engErr_('bad_date', '簽回日要在開單日與今天之間');
    if (typeof input.est === 'number' && input.est + (Number(c.amount) || 0) < 0) return engErr_('bad_amount', '簽回後預估總額會小於 0');
    return { ok: true };
  }
  if (action === 'notify') {
    if (st === 'wait') return engErr_('not_signed', '還沒簽回，不能通知廠商');
    if (st !== 'signed') return engErr_('bad_state', '這張變更單不是已簽回');
    var files = input.files || {};
    var okN = (c.signed_files || []).filter(function (id) { var f = files[id]; return f && f.state === 'bound' && !f.purged; }).length;
    if (okN < 1) return engErr_('need_signed_file', '簽回的報價單不見了，要重新上傳');
    if (input.notified_on !== undefined && input.notified_on !== '') {
      var no = input.notified_on;
      if (!engIsDate_(no) || no > today || (engIsDate_(c.signed_on) && no < c.signed_on)) return engErr_('bad_date', '通知日要在簽回日與今天之間');
    }
    return { ok: true };
  }
  if (action === 'done') {
    if (st !== 'work') return engErr_('bad_state', '這張變更單不是施工中');
    var fo = input.finished_on;
    if (!engIsDate_(fo) || fo > today || (engIsDate_(c.notified_on) && fo < c.notified_on)) return engErr_('bad_date', '完工日要在通知日與今天之間');
    return { ok: true };
  }
  return engErr_('bad_request', '動作不對');
}

function engBillGate_(input, today) {
  input = input || {};
  var ac = engAmountCheck_('bill', input.amount);
  if (!ac.ok) return ac;
  if (!engIsDate_(input.billed_on) || input.billed_on > today) return engErr_('bad_date', '請款日不能晚於今天');
  return { ok: true };
}

function engBudgetGate_(oldBudget, newBudget, reason) {
  var ac = engAmountCheck_('budget', newBudget);
  if (!ac.ok) return ac;
  var changed = newBudget !== oldBudget;
  if (changed && !engTrim_(reason)) return engErr_('need_reason', '改原預算要寫原因');
  return { ok: true, changed: changed };
}

function engTodoGate_(input, ctx) {
  input = input || {};
  var text = engTrim_(input.text);
  if (!text || text.length > ENG_LIMITS.todoTextMax) return engErr_('bad_request', '待辦名稱要 1～200 字');
  if (!engDeptName_(input.dept)) return engErr_('bad_dept', '負責部門不對');
  if (!engIsDate_(input.due)) return engErr_('bad_date', '期限日期不對');
  return engTextLeak_(text, ctx || {});
}

function engHandoverState_(startedAt, items, defects) {
  if (!startedAt) return 'todo';
  var its = (items || []).filter(engValid_);
  var open = (defects || []).filter(function (d) { return engValid_(d) && (d.state === 'open' || d.state === 'fixed'); });
  if (its.length >= 1 && its.every(function (x) { return x.result === 'ok'; }) && open.length === 0) return 'done';
  return 'doing';
}

function engHvStartGate_(project, reqId, actor) {
  project = project || {};
  if (!project.hv_started_at) return { ok: true };
  if (reqId && project.last_req && String(project.last_req) === String(reqId) && (actor === undefined || actor === null || String(project.updated_by) === String(actor))) return { ok: true, replay: true };
  return engErr_('bad_state', '點交已經開始了');
}

var ENG_HV_DONE_MSG = '點交這一站已經標完成，要先取消完成才能再加';
var ENG_HV_LOCKED_MSG = '點交這一站已經標完成，要先到「進度」取消完成才能改';
var ENG_HV_OPEN_DEFECT_MSG = '這一項還有缺失沒處理完，要先把缺失複查通過，才能刪掉。';
function engHvItemGate_(action, item, input, defects, hvDone) {
  item = item || {}; input = input || {};
  // 第 5 站（點交）已標完成：不能再新增點交項目、不能把項目判有問題（會冒出新缺失）；hvDone＝第 5 站已完成（Eng.gs 從站點讀出來傳進來）
  if (action === 'add') {
    if (hvDone) return engErr_('station_done', ENG_HV_DONE_MSG);
    return { ok: true };
  }
  // 改區域／名稱、刪掉一項：第 5 站已標完成也擋（2026-12-27）
  if (action === 'edit') {
    if (hvDone) return engErr_('station_done', ENG_HV_LOCKED_MSG);
    return { ok: true };
  }
  if (action === 'check') {
    var photos = Array.isArray(input.photos) ? input.photos : [];
    if (input.result !== 'ok' && input.result !== 'bad') return engErr_('bad_request', '結果要選沒問題或有問題');
    if (photos.length < 1) return engErr_('bad_request', '要拍至少一張照片');
    if (input.result === 'bad' && !(input.defect && engTrim_(input.defect.text))) return engErr_('bad_request', '有問題要寫缺失內容');
    if (input.result === 'bad' && hvDone) return engErr_('station_done', ENG_HV_DONE_MSG);
    return { ok: true };
  }
  if (action === 'void') {
    if (hvDone) return engErr_('station_done', ENG_HV_LOCKED_MSG);
    var open = (defects || []).some(function (d) { return engValid_(d) && d.item_id === item.id && (d.state === 'open' || d.state === 'fixed'); });
    if (open) return engErr_('has_open_defect', ENG_HV_OPEN_DEFECT_MSG);
    return { ok: true };
  }
  return engErr_('bad_request', '動作不對');
}

function engDefectGate_(action, d, input, today) {
  d = d || {}; input = input || {};
  if (action === 'fix') {
    if (d.state !== 'open') return engErr_('bad_state', '這筆缺失不是待修');
    if (!engIsDate_(input.fixed_on) || input.fixed_on > today) return engErr_('bad_date', '修好日不能晚於今天');
    return { ok: true, state: 'fixed' };
  }
  if (action === 'recheck') {
    if (d.state !== 'fixed') return engErr_('bad_state', '這筆缺失還沒修好，不能複查');
    if (input.pass === true) return { ok: true, state: 'closed' };
    if (!engTrim_(input.note)) return engErr_('reason_required', '複查不通過要寫哪裡還不行');
    return { ok: true, state: 'open' };
  }
  return engErr_('bad_request', '動作不對');
}

function engHvItemAuto_(item, defects) {
  var ds = (defects || []).filter(function (d) { return engValid_(d) && d.item_id === (item || {}).id; });
  if (ds.length && ds.every(function (d) { return d.state === 'closed'; })) return 'ok';
  return null;
}

// ───────────────────────── C 欄位裁切 ─────────────────────────
var ENG_FIELDS = (function () {
  var base = ['id', 'store', 'brand', 'brandCode', 'kind', 'pm', 'unit', 'open', 'origOpen', 'late', 'lateLine', 'opened'];
  var st = ['idx', 'name', 'orig', 'plan', 'done', 'late', 'why', 'left'];
  var todo = ['id', 'dept', 'deptCode', 'text', 'due', 'left', 'done', 'doneBy', 'checker', 'canCheck', 'anchor'];
  var todoItem = ['projectId', 'store', 'id', 'dept', 'deptCode', 'text', 'due', 'left', 'done', 'canCheck'];
  var chg = ['id', 'no', 'title', 'amt', 'days', 'vendor', 'state', 'opened', 'waitDays', 'signed', 'notified', 'finished', 'signedFiles'];
  var bill = ['id', 'on', 'amt', 'note'];
  var me = ['today', 'roles', 'isAdmin', 'canUpload', 'live', 'liveAt', 'stations', 'depts'];
  return {
    project: {
      edit: base.concat(['pmEmp', 'can', 'owner', 'stations', 'progress', 'todos', 'todoSum', 'budget', 'billed', 'sum', 'changes', 'bills', 'diary', 'handover', 'docs', 'ver', 'test']),
      ops: base.concat(['can', 'stations', 'progress', 'todos', 'todoSum']),
      fin: base.concat(['can', 'budget', 'billed', 'sum', 'changes', 'bills'])
    },
    listRow: {
      edit: base.concat(['progress', 'todos', 'todoSum', 'budget', 'billed', 'sum']),
      ops: base.concat(['progress', 'todos', 'todoSum']),
      fin: base.concat(['budget', 'billed', 'sum'])
    },
    kpis: {
      edit: ['live', 'firstOpen', 'late', 'overdueN', 'soonN', 'waitN', 'waitAmt', 'overBudgetN', 'overBudgetSum', 'billedTotal'],
      ops: ['live', 'firstOpen', 'late', 'overdueN', 'soonN'],
      fin: ['waitN', 'waitAmt', 'overBudgetN', 'overBudgetSum', 'billedTotal']
    },
    station: { edit: st, ops: st, fin: [] },
    todo: { edit: todo.concat(['ver']), ops: todo, fin: [] },
    todoItem: { edit: todoItem.concat(['ver']), ops: todoItem, fin: [] },
    change: { edit: chg.concat(['quoteFiles', 'ver', 'voidReason']), ops: [], fin: chg },
    bill: { edit: bill.concat(['state', 'ver', 'voidReason']), ops: [], fin: bill },
    diary: { edit: ['id', 'date', 'by', 'trades', 'text', 'photos', 'issue', 'ver'], ops: [], fin: [] },
    hvItem: { edit: ['id', 'seq', 'area', 'name', 'result', 'ok', 'bad', 'photos', 'checkedBy', 'checkedAt', 'ver'], ops: [], fin: [] },
    defect: { edit: ['id', 'itemId', 'text', 'vendor', 'due', 'photos', 'fixed', 'fixedPhotos', 'closed', 'closedBy', 'note', 'state', 'ver'], ops: [], fin: [] },
    me: { edit: me.concat(['trades', 'docCats', 'limits', 'staff', 'hvList']), ops: me, fin: me }
  };
})();

function engRolesOf_(roles) {
  var r = { edit: false, ops: false, fin: false };
  if (Array.isArray(roles)) {
    if (roles.indexOf('*') !== -1) return { edit: true, ops: true, fin: true };
    r.edit = roles.indexOf('platform.eng-edit') !== -1;
    r.ops = roles.indexOf('platform.eng-ops') !== -1;
    r.fin = roles.indexOf('platform.eng-fin') !== -1;
  } else if (roles && typeof roles === 'object') {
    if (roles.admin === true || roles.isAdmin === true) return { edit: true, ops: true, fin: true };
    r.edit = roles.edit === true; r.ops = roles.ops === true; r.fin = roles.fin === true;
  }
  return (r.edit || r.ops || r.fin) ? r : null;
}

function engNeeds_(roles) {
  var r = engRolesOf_(roles);
  if (!r) return null;
  return {
    owner: r.edit, stations: true, todos: r.edit || r.ops, changes: r.edit || r.fin, bills: r.edit || r.fin,
    diary: r.edit, hv: r.edit, docs: r.edit, files: r.edit || r.fin
  };
}

/** 某表某身分組合可見的鍵（聯集，保持 edit→ops→fin 的順序、不重複） */
function engKeys_(table, r) {
  var def = ENG_FIELDS[table], seen = {}, out = [];
  ['edit', 'ops', 'fin'].forEach(function (k) {
    if (!r[k]) return;
    def[k].forEach(function (key) { if (!seen[key]) { seen[key] = true; out.push(key); } });
  });
  return out;
}

function engPick_(src, keys) {
  var out = {};
  if (!src) return out;
  (keys || []).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k]; });
  return out;
}

/** 依清單逐鍵呼叫建構函式：輸出從空物件開始，清單外的鍵連算都不算 */
function engBuild_(keys, builders) {
  var out = {};
  keys.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(builders, k)) out[k] = builders[k](); });
  return out;
}

function engFileMetas_(ids, files) {
  return (ids || []).filter(function (id) {
    var f = files && files[id];
    return !(f && (f.purged || f.state === 'purged' || f.state === 'deleted' || f.state === 'deleting'));
  }).map(function (id) {
    var f = (files && files[id]) || {};
    return { id: id, mime: f.mime || '', bytes: Number(f.bytes) || 0 };
  });
}

function engViewStation_(roles, s, today) {
  var r = engRolesOf_(roles);
  if (!r || !s) return null;
  var keys = engKeys_('station', r);
  if (!keys.length) return null;
  return engBuild_(keys, {
    idx: function () { return Number(s.idx); },
    name: function () { return ENG_STATION_NAMES[Number(s.idx) - 1] || ''; },
    orig: function () { return s.orig || ''; },
    plan: function () { return s.plan || ''; },
    done: function () { return s.done || ''; },
    late: function () { return Number(s.late) || 0; },
    why: function () { return s.why || ''; },
    left: function () { return s.done ? null : engDays_(today, s.plan); }
  });
}

function engViewTodo_(roles, t, today, ctx) {
  var r = engRolesOf_(roles);
  if (!r || !t) return null;
  var keys = engKeys_(ctx ? 'todoItem' : 'todo', r);
  if (!keys.length) return null;
  return engBuild_(keys, {
    projectId: function () { return ctx.projectId; },
    store: function () { return ctx.store; },
    id: function () { return t.id; },
    dept: function () { return engDeptName_(t.dept); },
    deptCode: function () { return t.dept || ''; },
    text: function () { return t.text || ''; },
    due: function () { return t.due || ''; },
    left: function () { return engTodoLeft_(t, today); },
    done: function () { return t.done_at || ''; },
    doneBy: function () { return t.done_by || ''; },
    checker: function () { return t.checker || 'eng'; },
    canCheck: function () { return !!r.edit; },          // 第一批：一律工程部勾（checker＝eng）
    anchor: function () {
      var a = t.anchor_idx;
      return (a === '' || a === null || a === undefined) ? null : { idx: Number(a), offset: Number(t.offset_days) || 0 };
    },
    ver: function () { return Number(t.ver) || 0; }
  });
}

function engViewChange_(roles, c, today, files) {
  var r = engRolesOf_(roles);
  if (!r || !c) return null;
  var keys = engKeys_('change', r);
  if (!keys.length) return null;
  return engBuild_(keys, {
    id: function () { return c.id; },
    no: function () { return c.no || ''; },
    title: function () { return c.title || ''; },
    amt: function () { return Number(c.amount) || 0; },
    days: function () { return Number(c.days) || 0; },
    vendor: function () { return c.vendor || ''; },
    state: function () { return c.state || ''; },
    opened: function () { return c.opened_on || ''; },
    waitDays: function () { return c.state === 'wait' ? engDays_(c.opened_on, today) : null; },
    signed: function () { return c.signed_on || ''; },
    notified: function () { return c.notified_on || ''; },
    finished: function () { return c.finished_on || ''; },
    signedFiles: function () { return engFileMetas_(c.signed_files, files); },
    quoteFiles: function () { return engFileMetas_(c.quote_files, files); },
    ver: function () { return Number(c.ver) || 0; },
    voidReason: function () { return c.void_reason || ''; }
  });
}

function engViewBill_(roles, b) {
  var r = engRolesOf_(roles);
  if (!r || !b) return null;
  var keys = engKeys_('bill', r);
  if (!keys.length) return null;
  return engBuild_(keys, {
    id: function () { return b.id; },
    on: function () { return b.billed_on || ''; },
    amt: function () { return Number(b.amount) || 0; },
    note: function () { return b.note || ''; },
    state: function () { return b.state || ''; },
    ver: function () { return Number(b.ver) || 0; },
    voidReason: function () { return b.void_reason || ''; }
  });
}

function engViewDiary_(r, d) {
  return engBuild_(engKeys_('diary', r), {
    id: function () { return d.id; },
    date: function () { return d.date || ''; },
    by: function () { return d.by || ''; },
    trades: function () { return (d.trades || []).slice(); },
    text: function () { return d.note || ''; },
    photos: function () { return (d.photos || []).slice(); },
    issue: function () { return d.issue || ''; },
    ver: function () { return Number(d.ver) || 0; }
  });
}

function engViewHandover_(r, raw) {
  var s5 = engStation_(raw.stations, 5) || {};
  var items = (raw.hvItems || []).filter(engValid_).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  var defects = (raw.defects || []).filter(engValid_);
  return {
    state: engHandoverState_(raw.project.hv_started_at, items, defects),
    date: s5.done || s5.plan || '',
    startedAt: raw.project.hv_started_at || '',
    items: items.map(function (x) {
      return engBuild_(engKeys_('hvItem', r), {
        id: function () { return x.id; }, seq: function () { return Number(x.seq) || 0; },
        area: function () { return x.area || ''; }, name: function () { return x.name || ''; },
        result: function () { return x.result || 'todo'; }, ok: function () { return x.result === 'ok'; },
        bad: function () { return x.result === 'bad'; }, photos: function () { return (x.photos || []).slice(); },
        checkedBy: function () { return x.checked_by || ''; }, checkedAt: function () { return x.checked_at || ''; },
        ver: function () { return Number(x.ver) || 0; }
      });
    }),
    defects: defects.map(function (x) {
      return engBuild_(engKeys_('defect', r), {
        id: function () { return x.id; }, itemId: function () { return x.item_id || ''; },
        text: function () { return x.text || ''; }, vendor: function () { return x.vendor || ''; },
        due: function () { return x.due || ''; }, photos: function () { return (x.photos || []).slice(); },
        fixed: function () { return x.fixed_on || ''; }, fixedPhotos: function () { return (x.fixed_photos || []).slice(); },
        closed: function () { return x.closed_on || ''; }, closedBy: function () { return x.closed_by || ''; },
        note: function () { return x.recheck_note || ''; }, state: function () { return x.state || ''; },
        ver: function () { return Number(x.ver) || 0; }
      });
    })
  };
}

/** 一個專案所有可輸出鍵的建構函式（呼叫才讀 raw 的那一塊；營、財的清單裡沒有的鍵永遠不會被呼叫） */
function engProjectBuilders_(r, raw, today, opts) {
  var p = raw.project;
  var inclVoid = !!(opts && opts.includeVoid && r.edit);
  var shown = function (row) { return engExists_(row) && (row.state !== 'void' || inclVoid); };
  var memo = {};
  var dates = function () { return memo.d || (memo.d = engProjectDates_(raw.stations)); };
  var sum = function () { return memo.s || (memo.s = engSum_(p.budget, raw.changes, raw.bills)); };
  var todos = function () {
    if (!memo.t) {
      memo.t = (raw.todos || []).filter(shown).slice().sort(function (a, b) {
        return (Number(a.seq) || 0) - (Number(b.seq) || 0) || String(a.due).localeCompare(String(b.due));
      });
    }
    return memo.t;
  };
  return {
    id: function () { return p.id; },
    store: function () { return p.store_name || ''; },
    brand: function () { return ENG_BRANDS[p.brand] || ''; },
    brandCode: function () { return p.brand || ''; },
    kind: function () { return p.kind || ''; },
    pm: function () { return p.pm_name || ''; },
    pmEmp: function () { return p.pm_emp || ''; },
    unit: function () { return p.unit || ''; },
    open: function () { return dates().open; },
    origOpen: function () { return dates().origOpen; },
    late: function () { return dates().late; },
    lateLine: function () { return dates().lateLine; },
    opened: function () { return dates().opened; },
    can: function () { return { edit: !!r.edit }; },
    owner: function () { return raw.owner ? { name: raw.owner.name || '', phone: raw.owner.phone || '' } : null; },
    stations: function () { return engCopyStations_(raw.stations).map(function (s) { return engViewStation_(r, s, today); }); },
    progress: function () {
      var list = engCopyStations_(raw.stations);
      var doneN = list.filter(function (s) { return !!s.done; }).length;
      var nx = null;
      for (var i = 0; i < list.length; i++) if (!list[i].done) { nx = list[i]; break; }
      return { doneN: doneN, total: list.length, nextIdx: nx ? nx.idx : null, nextName: nx ? ENG_STATION_NAMES[nx.idx - 1] : '', nextPlan: nx ? nx.plan : '' };
    },
    todos: function () { return todos().map(function (t) { return engViewTodo_(r, t, today); }); },
    todoSum: function () {
      var o = { doneN: 0, total: 0, overdueN: 0, soonN: 0 };
      todos().forEach(function (t) {
        if (!engValid_(t)) return;
        o.total++;
        if (t.done_at) { o.doneN++; return; }
        var left = engTodoLeft_(t, today);
        if (left === null) return;
        if (left < 0) o.overdueN++; else if (left <= ENG_LIMITS.soonDays) o.soonN++;
      });
      return o;
    },
    budget: function () { return Number(p.budget) || 0; },
    billed: function () { return engBilled_(raw.bills); },
    sum: function () { return sum(); },
    changes: function () {
      return (raw.changes || []).filter(shown).slice().sort(function (a, b) { return String(b.no).localeCompare(String(a.no)); })
        .map(function (c) { return engViewChange_(r, c, today, raw.files); });
    },
    bills: function () {
      return (raw.bills || []).filter(shown).slice().sort(function (a, b) { return String(b.billed_on).localeCompare(String(a.billed_on)); })
        .map(function (b) { return engViewBill_(r, b); });
    },
    diary: function () {
      return (raw.diary || []).filter(shown).slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
        .map(function (d) { return engViewDiary_(r, d); });
    },
    handover: function () { return engViewHandover_(r, raw); },
    docs: function () { var d = raw.docs || {}; return { folder: 'P:' + p.id, files: Number(d.files) || 0, updated: d.updated || '' }; },
    ver: function () { return Number(p.ver) || 0; },
    test: function () { return p.test === true || p.test === 'TRUE'; }
  };
}

function engViewProject_(roles, raw, today, opts) {
  var r = engRolesOf_(roles);
  if (!r || !raw || !raw.project || !engExists_(raw.project)) return null;
  return engBuild_(engKeys_('project', r), engProjectBuilders_(r, raw, today, opts));
}

function engViewList_(roles, raws, today, opts) {
  var r = engRolesOf_(roles);
  if (!r) return null;
  var filter = (opts && opts.filter) === 'done' ? 'done' : 'live';
  var keys = engKeys_('listRow', r);
  var rows = (raws || []).filter(function (raw) {
    if (!raw || !raw.project || !engValid_(raw.project)) return false;
    return filter === 'live' ? engIsLive_(raw) : engProjectDates_(raw.stations).opened;
  }).map(function (raw) { return engBuild_(keys, engProjectBuilders_(r, raw, today, {})); });
  rows.sort(function (a, b) { return String(a.open).localeCompare(String(b.open)); });
  // KPI 只用這個身分讀得到的那幾塊算（營不碰 changes／bills，財不碰 todos），算完再依白名單挑
  var nd = engNeeds_(r);
  var safe = (raws || []).map(function (raw) {
    if (!raw) return raw;
    return { project: raw.project, stations: raw.stations, todos: nd.todos ? raw.todos : [], changes: nd.changes ? raw.changes : [], bills: nd.bills ? raw.bills : [] };
  });
  var k = engKpis_(safe, today);
  return { kpis: engPick_(k, engKeys_('kpis', r)), rows: rows };
}

function engViewTodoList_(roles, raws, today, opts) {
  var r = engRolesOf_(roles);
  if (!r || !(r.edit || r.ops)) return null;
  opts = opts || {};
  var items = [];
  (raws || []).forEach(function (raw) {
    if (!engIsLive_(raw)) return;
    (raw.todos || []).forEach(function (t) {
      if (!engValid_(t)) return;
      if (opts.dept && t.dept !== opts.dept) return;
      if (t.done_at && !opts.include_done) return;
      items.push(engViewTodo_(r, t, today, { projectId: raw.project.id, store: raw.project.store_name || '' }));
    });
  });
  items.sort(function (a, b) {
    var x = a.done ? 1 : 0, y = b.done ? 1 : 0;
    if (x !== y) return x - y;
    return (a.left === null ? 1e9 : a.left) - (b.left === null ? 1e9 : b.left);
  });
  return { items: items };
}

function engViewMe_(roles, info) {
  var r = engRolesOf_(roles);
  if (!r) return null;
  info = info || {};
  var b = {};
  engKeys_('me', r).forEach(function (k) {
    b[k] = function () {
      if (k === 'roles') return { edit: r.edit, ops: r.ops, fin: r.fin };
      if (k === 'canUpload') return !!r.edit;
      return info[k];
    };
  });
  return engBuild_(engKeys_('me', r), b);
}

// ───────────────────────── G 首頁提醒 ─────────────────────────
function engAlerts_(roles, views, today) {
  var r = engRolesOf_(roles);
  if (!r) return null;
  var items = [], seen = {};
  var push = function (it) {
    var key = it.level + '|' + it.text + '|' + it.sub;
    if (seen[key]) return;
    seen[key] = true;
    items.push(it);
  };
  var live = (views || []).filter(function (v) { return v && !v.opened; });
  live.forEach(function (v) {
    if ((r.edit || r.ops) && v.todos) {
      v.todos.forEach(function (t) {
        if (t.done || t.left === null || t.left >= 0) return;
        push({ level: 'error', when: 'overdue', text: v.store + '：' + t.text + ' 逾期 ' + (-t.left) + ' 天',
          sub: t.dept + '・期限 ' + engMD_(t.due), view: 'projects', params: { id: v.id, tab: 'todo' } });
      });
    }
    if ((r.edit || r.fin) && v.changes) {
      v.changes.forEach(function (c) {
        if (c.state === 'wait') {
          push({ level: 'warn', when: 'today', text: v.store + '：變更單 ' + c.no + ' 等加盟主簽回，第 ' + Math.max(1, c.waitDays || 0) + ' 天',
            sub: c.title, view: 'projects', params: { id: v.id, tab: r.edit ? 'changes' : 'budget' } });
        } else if (c.state === 'signed' && r.edit) {
          push({ level: 'warn', when: 'today', text: v.store + '：變更單 ' + c.no + ' 已簽回，還沒通知廠商',
            sub: c.title, view: 'projects', params: { id: v.id, tab: 'changes' } });
        }
      });
    }
    if (r.edit && v.handover) {
      (v.handover.defects || []).forEach(function (d) {
        if (d.state === 'open') {
          push({ level: 'warn', when: 'today', text: v.store + '：點交缺失：' + d.text,
            sub: d.vendor + '・期限 ' + engMD_(d.due), view: 'projects', params: { id: v.id, tab: 'handover' } });
        } else if (d.state === 'fixed') {
          push({ level: 'warn', when: 'today', text: v.store + '：缺失修好了，等你複查：' + d.text,
            sub: d.vendor + '・' + engMD_(d.fixed) + ' 修好', view: 'projects', params: { id: v.id, tab: 'handover' } });
        }
      });
    }
    // 規格待釐清（已記 spec G）：M 節說工不收開幕延後／超支；管＝三種都有，照聯集規則仍會收到。
    if (r.ops && v.late > 0) {
      var parts = (v.stations || []).filter(function (s) { return s.late > 0; }).map(function (s) { return s.name + '晚 ' + s.late + ' 天'; }).join('、');
      push({ level: 'warn', when: 'today', text: v.store + '：預計 ' + engMD_(v.open) + ' 開幕，比原訂晚 ' + v.late + ' 天',
        sub: parts || ('原訂 ' + engMD_(v.origOpen) + ' 開幕'), view: 'projects', params: { id: v.id } });
    }
    if (r.fin && v.sum && v.sum.over > 0) {
      push({ level: 'warn', when: 'today', text: v.store + '：超出原預算 ' + engMoney_(v.sum.over),
        sub: '已請款 ' + (v.sum.billedPct === null ? '—' : v.sum.billedPct + '%'), view: 'projects', params: { id: v.id, tab: 'budget' } });
    }
  });
  var soonOf = function (dept) {
    var list = [];
    live.forEach(function (v) {
      (v.todos || []).forEach(function (t) {
        if (t.done || t.left === null || t.left < 0 || t.left > ENG_LIMITS.soonDays) return;
        if (dept && t.deptCode !== dept) return;
        list.push({ store: v.store, due: t.due, left: t.left });
      });
    });
    list.sort(function (a, b) { return a.left - b.left; });
    return list;
  };
  if (r.edit) {
    var s1 = soonOf('');
    if (s1.length) push({ level: 'info', when: 'week', text: '7 天內到期的待辦 ' + s1.length + ' 項', sub: '最近：' + s1[0].store + '・期限 ' + engMD_(s1[0].due), view: 'todo', params: {} });
  }
  if (r.ops) {
    var s2 = soonOf('ops');
    if (s2.length) push({ level: 'info', when: 'week', text: '營運部 7 天內到期的待辦 ' + s2.length + ' 項', sub: '最近：' + s2[0].store + '・期限 ' + engMD_(s2[0].due), view: 'todo', params: { dept: 'ops' } });
  }
  var rank = { error: 0, warn: 1, info: 2 };
  items = items.map(function (it, i) { return { it: it, i: i }; })
    .sort(function (a, b) { return (rank[a.it.level] - rank[b.it.level]) || (a.i - b.i); })
    .map(function (x) { return x.it; });
  var badge = items.filter(function (it) { return it.level === 'error' || it.level === 'warn'; }).length;
  return { badge: badge, items: items };
}

// ───────────────────────── 自由文字防漏 ─────────────────────────
/** 全形數字、符號換半形；全形空白換半形 */
function engNormText_(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFF10 + 48); })
    .replace(/[Ａ-Ｚａ-ｚ]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
    .replace(/＄/g, '$').replace(/，/g, ',').replace(/[－—–‐]/g, '-').replace(/＋/g, '+').replace(/　/g, ' ');
}
/** 比對名字用：去掉所有空白 */
function engSqueeze_(s) { return engNormText_(s).replace(/\s+/g, ''); }

/** 電話樣式：8 位以上數字（中間可夾空白或 -），且（0 或 +886 開頭、或中間有分隔），且至少一段 ≥3 位。年月日 20xx-mm-dd 不算 */
// 規格待釐清（已記 spec N2）：另要求一段 ≥3 位＋（0／+886 開頭或有分隔），免得誤擋櫃位編號與財的整數金額。
function engHasPhone_(t) {
  var s = t.replace(/20\d\d[-\/]\d{1,2}[-\/]\d{1,2}(?!\d)/g, ' 〔日〕 ');   // 日期 2027-01-17、2027/01/17 不是電話
  // 分隔符：空白、-、.、/、括號（0900.123.987、0900/123/987、(03)5551234、(03) 555-1234 都要擋；2026-12-25）
  var re = /\+?\(?\d(?:[ \-.\/()]{0,3}\d)*/g, m;
  while ((m = re.exec(s)) !== null) {
    var run = m[0];
    var digits = run.replace(/\D/g, '');
    if (digits.length < 8) continue;
    var groups = run.split(/[^\d]+/).filter(function (g) { return g.length; });
    var maxG = Math.max.apply(null, groups.map(function (g) { return g.length; }));
    if (maxG < 3) continue;
    if (run.charAt(0) === '+' || digits.charAt(0) === '0' || /[ \-]/.test(run)) return true;
  }
  return false;
}

/** 金額樣式（營運部可見欄位用；修正單 1c） */
function engHasAmount_(t) {
  if (/NT\s*\$/i.test(t) || /\$\s*\d/.test(t)) return true;
  if (/\d{1,3}(?:,\d{3})+/.test(t)) return true;
  // 「塊」不算金額單位（工地常寫「補 3 塊磁磚」「2 塊層板」，誤擋代價比漏擋大；2026-12-25 大腦定案）
  if (/\d\s*(?:[元萬千]|[Kk](?![A-Za-z]))/.test(t)) return true;
  if (/[一二兩三四五六七八九十百壹貳參叄肆伍陸柒捌玖拾佰仟][萬千仟]/.test(t)) return true;   // 含大寫：拾萬元、壹拾萬、伍仟；「拾起」「萬一」不擋
  var noYear = t.replace(/20\d\d(?=\s*年|[\/\-])/g, '〔年〕');
  if (/\d{4,}/.test(noYear)) return true;
  return false;
}

// 規格待釐清（已記 spec N1）：「長度 ≥2 的子字串比對」讀成「整個名字出現在句子裡」，不是名字的任兩個字。
function engNameIn_(text, names) {
  var t = engSqueeze_(text);
  var list = names || [];
  for (var i = 0; i < list.length; i++) {
    var n = engSqueeze_(list[i]);
    if (n.length >= 2 && t.indexOf(n) !== -1) return true;
  }
  return false;
}

function engTextLeak_(text, ctx) {
  ctx = ctx || {};
  var t = engNormText_(text);
  var msg = '這一句營運部看得到，不能寫金額、電話、加盟主姓名或廠商名';
  var hit = engHasPhone_(t) ? 'phone' : engHasAmount_(t) ? 'amount'
    : engNameIn_(t, ctx.owners) ? 'owner' : engNameIn_(t, ctx.vendors) ? 'vendor' : '';
  if (!hit) return { ok: true };
  var e = engErr_('ops_text_leak', msg);
  e.hit = hit;
  return e;
}

function engFinTextLeak_(text, ctx) {
  ctx = ctx || {};
  var t = engNormText_(text);
  var hit = engHasPhone_(t) ? 'phone' : engNameIn_(t, ctx.owners) ? 'owner' : '';
  if (!hit) return { ok: true };
  var e = engErr_('fin_text_leak', '這一句財務部看得到，不能寫加盟主姓名或電話');
  e.hit = hit;
  return e;
}

function engOpsTexts_(raw) {
  var out = [];
  if (!raw || !raw.project) return out;
  out.push({ kind: 'store', id: raw.project.id, label: '店名', text: raw.project.store_name || '' });
  (raw.todos || []).forEach(function (t) {
    if (engValid_(t)) out.push({ kind: 'todo', id: t.id, label: '待辦「' + (t.text || '') + '」', text: t.text || '' });
  });
  engCopyStations_(raw.stations).forEach(function (s) {
    if (s.why) out.push({ kind: 'why', id: String(s.idx), label: ENG_STATION_NAMES[s.idx - 1] + '的延後原因', text: s.why });
  });
  return out;
}

function engFinTexts_(raw) {
  var out = [];
  if (!raw || !raw.project) return out;
  out.push({ kind: 'store', id: raw.project.id, label: '店名', text: raw.project.store_name || '' });
  (raw.changes || []).forEach(function (c) {
    if (!engValid_(c)) return;
    out.push({ kind: 'change_title', id: c.id, label: '變更單 ' + c.no + ' 的標題', text: c.title || '' });
    out.push({ kind: 'change_vendor', id: c.id, label: '變更單 ' + c.no + ' 的廠商', text: c.vendor || '' });
  });
  (raw.bills || []).forEach(function (b) {
    if (engValid_(b) && b.note) out.push({ kind: 'bill_note', id: b.id, label: '已請款 ' + engMD_(b.billed_on) + ' 的備註', text: b.note });
  });
  return out;
}

function engReverseLeak_(name, items, code) {
  var n = engSqueeze_(name);
  if (n.length < 2) return { ok: true };
  var hits = (items || []).filter(function (x) { return engSqueeze_(x.text).indexOf(n) !== -1; })
    .map(function (x) { return { kind: x.kind, id: x.id, label: x.label }; });
  if (!hits.length) return { ok: true };
  var who = code === 'fin_text_leak' ? '財務部' : '營運部';
  return {
    ok: false, error: code,
    message: '這個名字出現在' + hits.map(function (h) { return h.label; }).join('、') + '，那段文字' + who + '看得到，請先把那段字改掉',
    hits: hits
  };
}
