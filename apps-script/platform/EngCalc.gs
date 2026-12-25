/**
 * EngCalc.gs — 工程部門（新店工程）：金額、延後連動、流程擋點、首頁提醒、三身分欄位裁切、自由文字防漏。
 * 規格 docs/eng/spec.md 的 C、D、E、F、G 節；測試 test/eng-calc.test.mjs。
 * 純函式：不碰任何分頁、不讀時鐘（今天一律由呼叫端傳 'YYYY-MM-DD'）、不讀 session。
 * 讀表、寫表、上鎖、ver 遞增、寫 eng_delays／eng_log 都在 Eng.gs；這裡只回「要改哪些列的哪些值」。
 *
 * ════════════════════════════ 介面（Eng.gs 照這裡呼叫；簽名定稿，要改請寫在下方「介面變更紀錄」） ════════════════════════════
 *
 * 【本檔擁有的全域名稱】Eng.gs 不要重複宣告：ENG_FIELDS、ENG_STATION_NAMES、ENG_DEPTS、ENG_BRANDS、ENG_LIMITS，
 *   以及下列所有 eng…_ 函式。（Eng.gs 自己的 engRoles_(c) 用 hasPerm_；本檔的身分正規化叫 engRolesOf_，不撞名。）
 *
 * 【共通形狀】
 *   roles   ＝ {edit:bool, ops:bool, fin:bool, admin?:bool} 或 perms 陣列（['platform.eng-ops', …] 或含 '*'）。
 *             admin:true 或 perms 含 '*' → 視同三種都有。三種都沒有 → 各 engView*_ 回 null（呼叫端回 forbidden）。
 *   today   ＝ 'YYYY-MM-DD'（台北日期）。
 *   raw     ＝ 一個專案的原始列（Eng.gs 讀表、JSON 解開後組好；營／財讀不到的表就不要放，見 engNeeds_）：
 *     { project:{id, store_name, unit, brand, kind, pm_emp, pm_name, budget, hv_started_at, note, void_reason, state, ver, test},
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
 *     state 為 'purged' 的列一律不算；'void' 的列不算進任何數字，只有 opts.includeVoid 且有工時才出現在清單。
 *   錯誤    ＝ {ok:false, error:'<錯誤碼>', message:'<中文>'}；通過 ＝ {ok:true, …}。
 *
 * 【D 數字】
 *   engAmountCheck_(kind, v) → {ok:true} | 錯誤 amount_invalid
 *       kind 'budget'（0～999,999,999）／'change'（≠0、|v|≤99,999,999）／'bill'（1～99,999,999）；只收 number 型別整數。
 *   engBilled_(bills) → 整數：有效請款加總。
 *   engSum_(budget, changes, bills) → {delta, est, over, countedN, waitN, waitAmt, unbilled, billedPct, line:{text, kind}}
 *       kind：'bad' 超出／'ok' 比原預算少／'' 在原預算內。billedPct＝est>0 ? round(billed×100/est) : null。
 *   engMoney_(n) → '86,000'（負數 '-14,000'）。
 *   engProjectDates_(stations) → {open, origOpen, late, opened}   // 第 8 站：open＝done||plan、late＝open−orig、opened＝done 非空
 *   engIsLive_(raw) → bool                                          // 未作廢、第 8 站未完成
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
 *       錯誤碼：bad_request、station_done、station_order、reason_required、handover_open、ops_text_leak。
 *   engTodoAnchor_(stations, due) → {anchor_idx, offset_days}        // 新增待辦補錨站：當時下一個未完成站；全完成＝第 8 站
 *   engVerCheck_(row, ver, reqId) → {ok:true} | {ok:true, replay:true} | 錯誤 conflict   // 樂觀鎖＋重送判斷（I 節）
 *
 * 【E 流程擋點】（只看資料本身；檔案是否本人上傳、未綁等由 EngFiles.gs engFilesCheck_ 另驗）
 *   engChangeGate_(action, change, input, today) → {ok:true} | 錯誤
 *       action 'save'  input {title?, amount?, days?, vendor?}  → state≠wait＝bad_state；amount 不合＝amount_invalid
 *              'void'  input {reason}                           → state≠wait＝bad_state；reason 空＝reason_required
 *              'sign'  input {signed_on, files:[檔號]}          → state≠wait＝bad_state；files 空＝need_signed_file；
 *                                                                  signed_on 不是日期、>today 或 <opened_on＝bad_request
 *              'notify' input {notified_on?, files:{檔號:{state}}} → wait＝not_signed；其他非 signed＝bad_state；
 *                                                                  signed_files 沒有一張 state＝bound＝need_signed_file
 *              'done'  input {finished_on}                      → state≠work 或 finished_on<notified_on＝bad_state
 *   engHandoverState_(startedAt, items, defects) → 'todo'|'doing'|'done'   // done＝已開始、項目≥1、全 ok、沒有 open／fixed 缺失
 *   engHvItemGate_(item, input) → {ok:true} | 錯誤 bad_request     // input {result:'ok'|'bad', photos[], defect?{text}}
 *   engDefectGate_(action, defect, input, today) → {ok:true, state:'<新狀態>'} | 錯誤
 *       action 'fix'（open→fixed）／'recheck'（fixed→closed；input.pass=false → open，note 必填＝reason_required）
 *   engHvItemAuto_(item, defects) → 'ok'|null                       // 該項有缺失且全部 closed → 'ok'（Eng.gs 照寫）
 *
 * 【G 首頁提醒】
 *   engAlerts_(roles, views, today) → {badge, items:[{level, when, text, sub, view, params}]} | null
 *       views＝同一位使用者的 engViewProject_ 結果陣列（已裁切）。只算進行中；各類聯集、同一句去重；badge＝error＋warn 則數。
 *
 * 【C 欄位裁切】（輸出一律從空物件開始，只複製 ENG_FIELDS 清單上的鍵；聯集＝各身分清單合併）
 *   ENG_FIELDS ＝ {project, listRow, kpis, station, todo, todoItem, change, bill, diary, hvItem, defect} × {edit, ops, fin} 的鍵陣列
 *   engRolesOf_(roles) → {edit, ops, fin} | null                   // 正規化；admin／'*'＝三種都有；都沒有＝null
 *   engNeeds_(roles) → {owner, stations, todos, changes, bills, diary, hv, docs} 的 bool   // Eng.gs 只讀為真的表
 *   engPick_(src, keys) → 新物件（只含 keys 中 src 有的鍵）
 *   engViewProject_(roles, raw, today, opts?) → 專案物件 | null      // engProjectGet、寫入回傳的 project、conflict 的 current
 *       opts {includeVoid?:bool}
 *   engViewList_(roles, raws, today, opts?) → {kpis, rows[]} | null // opts {filter:'live'|'done'}，預設 live
 *   engViewTodoList_(roles, raws, today, opts?) → {items[]} | null  // engTodoList；只有財＝null。opts {dept?:代號, include_done?}
 *   engViewTodo_(roles, todo, today, ctx?) → 物件 | null             // 只有財＝null；ctx {projectId, store} 給 todoItem 用
 *   engViewChange_(roles, change, today, files?) → 物件 | null       // 只有營＝null
 *   engViewBill_(roles, bill) → 物件 | null                          // 只有營＝null
 *   engViewStation_(roles, station, today) → 物件 | null            // 只有財＝null
 *
 * 【自由文字防漏】
 *   engTextLeak_(text, ctx) → {ok:true} | 錯誤 ops_text_leak
 *       ctx {owners:[加盟主姓名], vendors:[本專案變更單廠商名]}；營看得到的欄位（待辦名稱、延後原因、店名）寫入前呼叫。
 *
 * 【介面變更紀錄】
 *   （尚無）
 * ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 */

var ENG_STATION_NAMES = ['簽約', '圖面定稿', '進場施工', '設備進場', '點交', '教育訓練', '試營運', '開幕'];
var ENG_DEPTS = [
  { code: 'eng', name: '工程部' }, { code: 'ops', name: '營運部' }, { code: 'purchase', name: '採購部' },
  { code: 'fin', name: '財務部' }, { code: 'marketing', name: '行銷部' }
];
var ENG_BRANDS = { mala: '小辛辣', mzt: '墨竹亭', yiwu: '一悟' };
var ENG_LIMITS = { budgetMax: 999999999, changeMax: 99999999, billMax: 99999999, reasonMax: 200 };

function engAmountCheck_(kind, v) { throw new Error('TODO'); }
function engBilled_(bills) { throw new Error('TODO'); }
function engSum_(budget, changes, bills) { throw new Error('TODO'); }
function engMoney_(n) { throw new Error('TODO'); }
function engProjectDates_(stations) { throw new Error('TODO'); }
function engIsLive_(raw) { throw new Error('TODO'); }
function engKpis_(raws, today) { throw new Error('TODO'); }
function engShift_(stations, todos, op, today) { throw new Error('TODO'); }
function engTodoAnchor_(stations, due) { throw new Error('TODO'); }
function engVerCheck_(row, ver, reqId) { throw new Error('TODO'); }
function engChangeGate_(action, change, input, today) { throw new Error('TODO'); }
function engHandoverState_(startedAt, items, defects) { throw new Error('TODO'); }
function engHvItemGate_(item, input) { throw new Error('TODO'); }
function engDefectGate_(action, defect, input, today) { throw new Error('TODO'); }
function engHvItemAuto_(item, defects) { throw new Error('TODO'); }
function engAlerts_(roles, views, today) { throw new Error('TODO'); }
var ENG_FIELDS = {};
function engRolesOf_(roles) { throw new Error('TODO'); }
function engNeeds_(roles) { throw new Error('TODO'); }
function engPick_(src, keys) { throw new Error('TODO'); }
function engViewProject_(roles, raw, today, opts) { throw new Error('TODO'); }
function engViewList_(roles, raws, today, opts) { throw new Error('TODO'); }
function engViewTodoList_(roles, raws, today, opts) { throw new Error('TODO'); }
function engViewTodo_(roles, todo, today, ctx) { throw new Error('TODO'); }
function engViewChange_(roles, change, today, files) { throw new Error('TODO'); }
function engViewBill_(roles, bill) { throw new Error('TODO'); }
function engViewStation_(roles, station, today) { throw new Error('TODO'); }
function engTextLeak_(text, ctx) { throw new Error('TODO'); }
