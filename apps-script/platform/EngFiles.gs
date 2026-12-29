/**
 * 工程部門「工程檔案庫」的 Apps Script 端（索引表 eng_files＋給 mini jobs 用的八支函式＋給 Eng.gs 的兩個介面）。
 * 規格：docs/eng/spec.md H 節（檔案存法）、I 節（上鎖）、J 節（A↔B 介面）；規格修正單 1 第 7、12 條。
 * 實體檔在 mini 磁碟（<dataDir>/eng-files/YYYY/MM/<檔號>.<jpg|png|pdf>），這裡只管索引與權限；真正的檔案收發在 dzy-minikit apps/dzy-platform/eng-files.js。
 *
 * 紅線
 * - 本檔的 jobs 專用函式（結尾底線）絕不進 Code.gs 分派表（同 apvFileAuthorize_）。
 * - 寫入（register／commit／abort／sweep）一律在 ScriptLock 內讀—檢查—寫；engFilesCheck_／engFilesBind_ 由 Eng.gs 在它自己的鎖內呼叫，所以本身不再拿鎖。
 * - 讀回權限在 engFileCanRead_，每一段都會被 mini 呼叫一次：營運部與其他人一律 forbidden；沒權限與檔不存在回同一個 forbidden（不讓人探測檔號）；只有 token 壞才是 unauthorized。
 * - 檔案 owner 一致（修正單 7）：綁定一律只有上傳者本人能綁（管理者上傳記 U:<帳號id>）。
 *
 * 與 Eng.gs（A 包）的介面
 * - 本檔提供：engFilesCheck_(ids, actor, kinds)、engFilesBind_(items, boundType, boundId, projectId, folder)，另有讀取用 engFilesGet_(id)、engFilesRows_()（回已解碼的列）。
 *   actor＝上傳者的 owner 字串（Eng.gs 的 c.actor：有同仁列＝員工編號，沒有＝帳號 id；管理者上傳時 owner 是 'U:'＋帳號 id，所以 Eng.gs 傳進來的 actor 若沒有 'U:' 開頭、
 *   而呼叫者是沒有同仁列的帳號，要傳 'U:'＋帳號 id——本檔提供 engFilesActorOf_(c) 直接算好）。
 * - 本檔呼叫（Eng.gs 提供）：engFileReadable_(c, fileRow) → boolean。fileRow 是 engFilesRows_ 的一列（已解碼：id、kind、state、owner、bound_type、bound_id、project_id…）。
 *   規則（spec C 表最後一列＋修正單 4）：財＝只有 change_signed 且變更單未作廢、專案未清；任何身分遇到專案被清測試資料（purged）一律 false。函式不存在＝一律拒絕（不放行）。
 * - eng_files 的欄位順序以本檔 ENG_FILES_H 為準（spec A 節十六欄＋修正單 4 的 purged），Eng.gs 的 engSetup 建表請直接用 ENG_FILES_H。
 */

var ENG_FILES_SHEET = 'eng_files';
var ENG_FILES_H = ['id', 'seq', 'kind', 'mime', 'ext', 'bytes', 'sha256', 'path', 'state', 'owner', 'name', 'created_at', 'bound_type', 'bound_id', 'project_id', 'bound_at', 'purged'];
// 文字欄一律 JSON.stringify 後存（同 MktPlan.gs：假試算表會把像數字的字串變成數字）；seq、bytes 存整數；時間存 ISO 字串
var ENG_FILES_TEXT = ['id', 'kind', 'mime', 'ext', 'sha256', 'path', 'state', 'owner', 'name', 'bound_type', 'bound_id', 'project_id', 'purged'];
var ENG_FILE_ID_RE = /^E[0-9A-Z]{10,24}$/;
var ENG_FILE_OWNER_RE = /^(U:)?[A-Za-z0-9_-]{1,40}$/;
var ENG_FILE_LIMIT_PHOTO = 180 * 1024;          // photo：只收 JPEG，前端縮圖後 ≤180KB
var ENG_FILE_LIMIT_PDF = 20 * 1024 * 1024;      // doc：PDF ≤20MB
var ENG_FILE_LIMIT_DOCIMG = 8 * 1024 * 1024;    // doc：JPEG／PNG ≤8MB
var ENG_FILE_BOUND_TYPES = ['change_signed', 'change_quote', 'diary', 'hv_item', 'defect', 'defect_fix', 'doc',
  'repair', 'repair_note', 'vendor_quote', 'fee_quote', 'fee_signed', 'equip', 'maint'];   // 後七個是第二～四批（spec-batch2.md 2.3）；讀取規則在 EngExt.gs engExtFileReadable_
var ENG_FILE_MAX_IDS = 60;
var ENG_FILE_UPLOADED_TTL_MS = 24 * 60 * 60 * 1000;   // uploaded 超過 24 小時沒綁 → 清除
var ENG_FILE_PUTTING_TTL_MS = 60 * 60 * 1000;         // putting 超過 1 小時 → 清除
var ENG_FILE_DELETING_TTL_MS = 60 * 60 * 1000;        // deleting 超過 1 小時沒回報 → 重列（刪檔對 ENOENT 視為成功，重列無害）

function engFilesFail_(error, message) { return { ok: false, error: error, message: message || '' }; }
function engFilesStr_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }
function engFilesNowIso_() { return new Date().toISOString(); }

function engFilesWithLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return engFilesFail_('busy', '系統忙碌中，請稍後再試');
  try { return fn(); } finally { lock.releaseLock(); }
}
function engFilesReady_() { return !!stfSheet_(ENG_FILES_SHEET); }

/** 文字欄編碼／解碼：JSON 字串一定以 " 開頭；讀到沒包過的舊值（別的程式寫的純文字、數字）照原樣當字串 */
function engFilesEnc_(v) { return JSON.stringify(v === undefined || v === null ? '' : String(v)); }
function engFilesDec_(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'string' && v.charAt(0) === '"') { try { var p = JSON.parse(v); if (typeof p === 'string') return p; } catch (e) { /* 當純文字 */ } }
  return String(v);
}

/** 讀全部列（已解碼）：回 [{row: 試算表列號, o: {id, seq, kind, …}}] */
function engFilesReadAll_() {
  if (!engFilesReady_()) return [];
  return stfReadRows_(ENG_FILES_SHEET, ENG_FILES_H.length).map(function (v, i) {
    var o = {};
    ENG_FILES_H.forEach(function (h, j) { o[h] = ENG_FILES_TEXT.indexOf(h) !== -1 ? engFilesDec_(v[j]) : v[j]; });
    o.seq = Number(o.seq) || 0;
    o.bytes = Number(o.bytes) || 0;
    o.created_at = engFilesStr_(o.created_at);
    o.bound_at = engFilesStr_(o.bound_at);
    return { row: i + 2, o: o };
  }).filter(function (r) { return r.o.id !== ''; });
}
function engFilesEncodeRow_(o) {
  return ENG_FILES_H.map(function (h) {
    var v = o[h];
    if (ENG_FILES_TEXT.indexOf(h) !== -1) return engFilesEnc_(v);
    return (v === undefined || v === null) ? '' : v;
  });
}
function engFilesSave_(fr) { stfWriteRow_(ENG_FILES_SHEET, fr.row, engFilesEncodeRow_(fr.o), ENG_FILES_H.length); }
function engFilesAppend_(o) { stfAppendRow_(ENG_FILES_SHEET, engFilesEncodeRow_(o), ENG_FILES_H.length); }

/** 給 Eng.gs 讀：回已解碼的列物件（沒有回 null） */
function engFilesGet_(id) {
  var hit = null;
  engFilesReadAll_().forEach(function (r) { if (r.o.id === engFilesStr_(id)) hit = r.o; });
  return hit;
}
function engFilesRows_() { return engFilesReadAll_().map(function (r) { return r.o; }); }

/** 這個人上傳的檔 owner 要記什麼：有同仁列＝員工編號；沒有（管理者）＝'U:'＋帳號 id */
function engFilesActorOf_(c) {
  return c && c.me && c.me.emp ? String(c.me.emp) : 'U:' + String(c.user.id);
}
function engFilesRoles_(c) {
  var edit = !!c.isAdmin || hasPerm_(c.perms, 'platform.eng-edit');
  var fin = !!c.isAdmin || hasPerm_(c.perms, 'platform.eng-fin');
  return { edit: edit, fin: fin };
}

/** kind＋mime → {ext, max}；不合法回 null（photo 只收 JPEG；doc 收 PDF／JPEG／PNG） */
function engFilesRule_(kind, mime) {
  if (kind === 'photo') return mime === 'image/jpeg' ? { ext: 'jpg', max: ENG_FILE_LIMIT_PHOTO } : null;
  if (kind === 'doc') {
    if (mime === 'application/pdf') return { ext: 'pdf', max: ENG_FILE_LIMIT_PDF };
    if (mime === 'image/jpeg') return { ext: 'jpg', max: ENG_FILE_LIMIT_DOCIMG };
    if (mime === 'image/png') return { ext: 'png', max: ENG_FILE_LIMIT_DOCIMG };
  }
  // 第二批 M5：報修影片（mp4／mov，≤20MB）。kit eng-files.js 要同步認得才收得進來（2D 包）；這裡先把後端的規則備好
  if (kind === 'video') {
    if (mime === 'video/mp4') return { ext: 'mp4', max: (20 * 1024 * 1024) };
    if (mime === 'video/quicktime') return { ext: 'mov', max: (20 * 1024 * 1024) };
  }
  return null;
}
function engFilesMimeOfExt_(ext) { return ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'mp4' ? 'video/mp4' : ext === 'mov' ? 'video/quicktime' : 'image/jpeg'; }

function engFilesNewId_(existing) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (var tries = 0; tries < 20; tries++) {
    var s = 'E' + Date.now().toString(36).toUpperCase();
    for (var i = 0; i < 6; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    if (!existing[s]) return s;
  }
  return '';
}
/** 台北日期 {y, m} */
function engFilesTaipei_(ms) {
  var iso = new Date(ms + 8 * 3600 * 1000).toISOString();
  return { y: iso.slice(0, 4), m: iso.slice(5, 7) };
}

// ============================================================
// jobs 專用全域函式（mini eng-files.js 經 runGas 呼叫；絕不進 Code.gs 分派表）
// ============================================================

/** token → {ok:true, owner}；token 壞 → unauthorized；沒有工程部權限（platform.eng-edit，管理者本來就有）→ forbidden。管理者可以上傳（owner 記 U:帳號id） */
function engFileAuthorize_(token) {
  var c = apvEnter_(token);
  if (!c.ok) return { ok: false, error: 'unauthorized' };
  if (!engFilesRoles_(c).edit) return { ok: false, error: 'forbidden' };
  return { ok: true, owner: engFilesActorOf_(c) };
}

/**
 * 登記一個要上傳的檔（begin／one）：meta {kind, mime, bytes（宣告的原始大小）, sha256（原始檔）, name}。
 * 回 {ok:true, id, path（相對 eng-files，例 2026/12/E….pdf）}。額度（每人每天 300 檔、400MB）在 mini 端擋，這裡只驗格式與大小上限。
 */
function engFileRegister_(owner, meta) {
  return engFilesWithLock_(function () {
    if (!engFilesReady_()) return engFilesFail_('not_inited', '工程部門還沒初始化');
    var o = engFilesStr_(owner);
    if (!ENG_FILE_OWNER_RE.test(o)) return engFilesFail_('bad_request', 'owner 格式錯誤');
    if (!meta || typeof meta !== 'object') return engFilesFail_('file_invalid', 'meta 不合法');
    var rule = engFilesRule_(meta.kind, meta.mime);
    if (!rule) return engFilesFail_('file_invalid', 'kind／mime 不合法');
    if (typeof meta.bytes !== 'number' || !isFinite(meta.bytes) || meta.bytes < 1 || Math.floor(meta.bytes) !== meta.bytes) return engFilesFail_('file_invalid', 'bytes 不合法');
    if (meta.bytes > rule.max) return engFilesFail_('file_too_large', '檔案太大');
    if (typeof meta.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(meta.sha256)) return engFilesFail_('file_invalid', 'sha256 不合法');
    var name = engFilesStr_(meta.name).replace(/[\u0000-\u001f\u007f\/\\]/g, '_').slice(0, 80);
    var rows = engFilesReadAll_(), ids = {}, maxSeq = 0;
    rows.forEach(function (r) { ids[r.o.id] = 1; if (r.o.seq > maxSeq) maxSeq = r.o.seq; });
    var id = engFilesNewId_(ids);
    if (!id) return engFilesFail_('busy', '請再試一次');
    var t = engFilesTaipei_(Date.now());
    var path = t.y + '/' + t.m + '/' + id + '.' + rule.ext;
    engFilesAppend_({ id: id, seq: maxSeq + 1, kind: meta.kind, mime: meta.mime, ext: rule.ext, bytes: meta.bytes, sha256: meta.sha256, path: path, state: 'putting',
      owner: o, name: name, created_at: engFilesNowIso_(), bound_type: '', bound_id: '', project_id: '', bound_at: '', purged: '' });
    return { ok: true, id: id, path: path };
  });
}

/**
 * 檔案已落地：putting → uploaded。fin {bytes, sha256}＝清過 EXIF 之後實際存的大小與雜湊（JPEG 會變），一併更新；已是 uploaded 回 ok（重送無害）。
 * 其他狀態（deleting／deleted…）失敗。
 */
function engFileCommit_(id, fin) {
  return engFilesWithLock_(function () {
    if (!engFilesReady_()) return engFilesFail_('not_inited', '工程部門還沒初始化');
    var fid = engFilesStr_(id);
    if (!ENG_FILE_ID_RE.test(fid)) return engFilesFail_('file_invalid', '檔號格式錯誤');
    var hit = null;
    engFilesReadAll_().forEach(function (r) { if (r.o.id === fid) hit = r; });
    if (!hit) return engFilesFail_('not_found', '找不到檔案');
    if (hit.o.state === 'uploaded' || hit.o.state === 'bound') return { ok: true, id: fid };
    if (hit.o.state !== 'putting') return engFilesFail_('conflict', '檔案已失效');
    if (fin && typeof fin === 'object') {
      var rule = engFilesRule_(hit.o.kind, hit.o.mime);
      if (typeof fin.bytes !== 'number' || !isFinite(fin.bytes) || fin.bytes < 1 || Math.floor(fin.bytes) !== fin.bytes || (rule && fin.bytes > rule.max)) return engFilesFail_('file_invalid', 'bytes 不合法');
      if (typeof fin.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(fin.sha256)) return engFilesFail_('file_invalid', 'sha256 不合法');
      hit.o.bytes = fin.bytes; hit.o.sha256 = fin.sha256;
    }
    hit.o.state = 'uploaded';
    engFilesSave_(hit);
    return { ok: true, id: fid };
  });
}

/** 檔案沒能落地：putting → deleted。只動 putting 的；已綁定的檔永遠不會被它動到 */
function engFileAbort_(id) {
  return engFilesWithLock_(function () {
    if (!engFilesReady_()) return engFilesFail_('not_inited', '工程部門還沒初始化');
    var fid = engFilesStr_(id);
    if (!ENG_FILE_ID_RE.test(fid)) return engFilesFail_('file_invalid', '檔號格式錯誤');
    var hit = null;
    engFilesReadAll_().forEach(function (r) { if (r.o.id === fid) hit = r; });
    if (!hit) return engFilesFail_('not_found', '找不到檔案');
    if (hit.o.state === 'deleted') return { ok: true, id: fid };
    if (hit.o.state !== 'putting') return engFilesFail_('conflict', '檔案已落地或已使用，不能作廢');
    hit.o.state = 'deleted';
    engFilesSave_(hit);
    return { ok: true, id: fid };
  });
}

/**
 * 讀回授權（mini 每一段都呼叫一次）。回 {ok:true, path, mime, bytes, sha256, ext} 或 {ok:false, error}：
 * - token 壞 → unauthorized；
 * - 其餘一切拒絕（沒有工程／財務權限、營運部、檔不存在、狀態不對、被清掉、不該看）→ 一律 forbidden（不讓人探測檔號）。
 * 規則：工程部＝所有 bound（但要過 engFileReadable_）與「自己的」uploaded；財務部＝只有 bound_type＝change_signed 且 engFileReadable_ 為真；其他人＝forbidden。
 */
function engFileCanRead_(token, id) {
  var c = apvEnter_(token);
  if (!c.ok) return { ok: false, error: 'unauthorized' };
  var deny = { ok: false, error: 'forbidden' };
  var roles = engFilesRoles_(c);
  if (!roles.edit && !roles.fin) return deny;
  if (!engFilesReady_()) return deny;
  var o = engFilesGet_(id);
  if (!o || o.purged !== '') return deny;
  var fileRow = null;
  if (o.state === 'uploaded') {
    if (!roles.edit || o.owner !== engFilesActorOf_(c)) return deny;       // uploaded 只有上傳者本人讀得到
  } else if (o.state === 'bound') {
    if (typeof engFileReadable_ !== 'function') return deny;                // A 包的規則不在＝不放行
    if (!roles.edit && !(roles.fin && o.bound_type === 'change_signed')) return deny;
    fileRow = o;
    var okRead = false;
    try { okRead = engFileReadable_(c, fileRow) === true; } catch (e) { okRead = false; }
    if (!okRead) return deny;
  } else {
    return deny;
  }
  return { ok: true, path: o.path, mime: engFilesMimeOfExt_(o.ext), bytes: o.bytes, sha256: o.sha256, ext: o.ext };
}

/**
 * 備份清單：只列 bound 的檔，bound_at ≥ afterBoundAt（含等於：同一毫秒綁的多個檔不會漏，mini 用 waterIds 去重），
 * 加上 pendingIds 指定的（上次缺檔／sha 不符、要重試的）。依 bound_at、seq 排序。
 * 水位用 bound_at 而不是 seq：seq 是登記順序，檔案可能登記得早、幾小時後才綁定，用 seq 會漏掉。
 */
function engFileBackupList_(afterBoundAt, pendingIds) {
  if (!engFilesReady_()) return engFilesFail_('not_inited', '工程部門還沒初始化');   // 不是空陣列：mini 端把「問到空清單」當成工程部門已在用，會提早亮 eng_offsite_off（審查 NOTE 4）
  var after = engFilesStr_(afterBoundAt);
  var pend = {};
  (Array.isArray(pendingIds) ? pendingIds : []).forEach(function (x) { pend[String(x)] = 1; });
  return engFilesReadAll_().filter(function (r) {
    return r.o.state === 'bound' && (after === '' || r.o.bound_at >= after || pend[r.o.id] === 1);
  }).map(function (r) { return r.o; }).sort(function (a, b) {
    return a.bound_at < b.bound_at ? -1 : a.bound_at > b.bound_at ? 1 : a.seq - b.seq;
  }).map(function (o) {
    return { seq: o.seq, id: o.id, path: o.path, ext: o.ext, kind: o.kind, mime: o.mime, bytes: o.bytes, sha256: o.sha256, bound_type: o.bound_type, bound_id: o.bound_id, project_id: o.project_id, bound_at: o.bound_at };
  });
}

/**
 * 清除第一步（04:50）：列 uploaded 超過 24 小時、putting 超過 1 小時、deleting 超過 1 小時沒回報的檔，
 * 在鎖內改成／維持 deleting（bound_at 欄在 deleting 時借來記「進入 deleting 的時間」）。bound 永遠不列。回 [{id, path}]
 */
function engFileSweepList_() {
  var r = engFilesWithLock_(function () {
    if (!engFilesReady_()) return { ok: true, list: [] };
    var now = Date.now(), list = [];
    engFilesReadAll_().forEach(function (x) {
      var age = now - Date.parse(x.o.created_at);
      var stamp = Date.parse(x.o.bound_at);
      if ((x.o.state === 'uploaded' && age > ENG_FILE_UPLOADED_TTL_MS) || (x.o.state === 'putting' && age > ENG_FILE_PUTTING_TTL_MS) ||
          (x.o.state === 'deleting' && !(now - stamp <= ENG_FILE_DELETING_TTL_MS))) {
        x.o.state = 'deleting';
        x.o.bound_at = engFilesNowIso_();
        engFilesSave_(x);
        list.push({ id: x.o.id, path: x.o.path });
      }
    });
    return { ok: true, list: list };
  });
  return r.ok ? r.list : [];
}

/** 清除第二步：mini 刪完檔後回報。只收 deleting 的 */
function engFileSweepDone_(ids) {
  return engFilesWithLock_(function () {
    if (!Array.isArray(ids) || !engFilesReady_()) return { ok: true, done: 0 };
    var done = 0;
    engFilesReadAll_().forEach(function (x) {
      if (x.o.state === 'deleting' && ids.indexOf(x.o.id) !== -1) { x.o.state = 'deleted'; engFilesSave_(x); done++; }
    });
    return { ok: true, done: done };
  });
}

// ============================================================
// 給 Eng.gs 在它自己的鎖內呼叫（本身不拿鎖）
// ============================================================

/**
 * 綁定前檢查：ids 要是 1～60 個不重複的檔號；每個檔都要存在、state＝uploaded、owner＝actor（只有上傳者本人能綁，修正單 7）、kind 在 kinds 內（kinds 空＝不限）。
 * actor＝owner 字串（engFilesActorOf_(c)）。回 {ok:true, items} 或 {ok:false, error:'file_invalid', message}；不寫入。
 */
function engFilesCheck_(ids, actor, kinds) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > ENG_FILE_MAX_IDS) return engFilesFail_('file_invalid', '檔案數量不對');
  var who = typeof actor === 'object' && actor ? engFilesStr_(actor.key) : engFilesStr_(actor);
  if (who === '') return engFilesFail_('file_invalid', '缺少上傳者');
  var all = engFilesReadAll_(), items = [], seen = {};
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i];
    if (typeof id !== 'string' || !ENG_FILE_ID_RE.test(id) || seen[id]) return engFilesFail_('file_invalid', '檔號不合法或重複');
    seen[id] = 1;
    var hit = null;
    for (var j = 0; j < all.length; j++) if (all[j].o.id === id) { hit = all[j]; break; }
    if (!hit) return engFilesFail_('file_invalid', '找不到檔案');
    if (hit.o.owner !== who) return engFilesFail_('file_invalid', '檔案不是你上傳的');
    if (hit.o.purged !== '') return engFilesFail_('file_invalid', '檔案已失效');
    if (Array.isArray(kinds) && kinds.length && kinds.indexOf(hit.o.kind) === -1) return engFilesFail_('file_invalid', '檔案種類不符');
    if (hit.o.state !== 'uploaded') return engFilesFail_('file_invalid', '檔案已使用或已失效');
    items.push(hit);
  }
  return { ok: true, items: items };
}

/**
 * 綁定：items 是 engFilesCheck_ 回的；state→bound、記 bound_type／bound_id／project_id／bound_at（同一次呼叫的檔共用同一個時間）。
 * 寫入前再讀一次列確認還是 uploaded（防 sweep 剛好把它標成 deleting）；任何一個不行就整批不寫。folder（P:專案id／U:門市代號）只用於檢查格式，
 * eng_files 沒有 folder 欄（文件圖面的資料夾記在 eng_docs 列上）。回 {ok:true, ids} 或 {ok:false, error}。
 */
function engFilesBind_(items, boundType, boundId, projectId, folder) {
  if (!Array.isArray(items) || !items.length) return engFilesFail_('file_invalid', '沒有要綁的檔');
  if (ENG_FILE_BOUND_TYPES.indexOf(boundType) === -1) return engFilesFail_('bad_request', 'bound_type 不合法');
  var bid = engFilesStr_(boundId), pid = engFilesStr_(projectId);
  if (bid === '') return engFilesFail_('bad_request', '缺少 bound_id');
  if (folder !== undefined && folder !== null && folder !== '' && !/^[PU]:.{1,60}$/.test(String(folder))) return engFilesFail_('bad_request', 'folder 格式錯誤');
  var fresh = engFilesReadAll_(), rows = [];
  for (var i = 0; i < items.length; i++) {
    var id = items[i] && items[i].o && items[i].o.id;
    var hit = null;
    for (var j = 0; j < fresh.length; j++) if (fresh[j].o.id === id) { hit = fresh[j]; break; }
    if (!hit || hit.o.state !== 'uploaded' || hit.o.owner !== items[i].o.owner) return engFilesFail_('file_invalid', '檔案已使用或已失效');
    rows.push(hit);
  }
  var at = engFilesNowIso_();
  rows.forEach(function (r) {
    r.o.state = 'bound'; r.o.bound_type = boundType; r.o.bound_id = bid; r.o.project_id = pid; r.o.bound_at = at;
    engFilesSave_(r);
  });
  return { ok: true, ids: rows.map(function (r) { return r.o.id; }) };
}
