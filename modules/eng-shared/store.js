/**
 * modules/eng-shared/store.js — 資料從哪來，全部集中在這一檔。
 *
 * 所有畫面只透過這裡的 async 函式拿資料、送出動作；畫面檔不准 import data.js。
 * 現階段內部是記憶體裡的假資料（data.js），重新整理就回到原樣。之後接後端：只換這一檔，畫面不用改。
 *
 * ★ 正式版由後端依權限裁欄位、算金額、擋流程。這裡的裁法與算法只為了原型：
 *   - 裁：viewerOf(ctx) 依權限碼分三種身分（工程部 eng-edit／營運部 eng-ops／財務部 eng-fin），同時有兩種＝兩者相加（R-6）。
 *     營運部的回應沒有任何金額、廠商、加盟主、日誌、點交、圖面；財務部的回應沒有加盟主、待辦、時間線、日誌、點交、圖面。
 *   - 算：專案上的 c 欄位（c.stations／c.todo／c.changes／c.diary／c.handover）是算好的數字，畫面直接讀，不自己算。
 *   - 擋：沒有簽回檔案不能「通知廠商」；延後一站一定要寫原因；改不了的事回 { ok:false, error:'一句人話' }。
 *
 * 回傳約定：讀取回資料（拿不到或沒權限回 null／空陣列）；動作回 { ok:true, ... } 或 { ok:false, error }。
 * 上傳：uploadFile(file) 是假的，只記檔名。原型的假失敗規則：檔名含「fail」的檔第一次傳會失敗，重傳才成功。
 */
'use strict';

import { PROJECTS, DOC_STORES, DOC_FILES, TEMPLATE } from './data.js';
import { STATIONS, DEPTS, TODAY, TODAY_TEXT, MAX_UPLOAD_MB } from './consts.js';
import * as C from './calc.js';

const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const ok = (extra) => Object.assign({ ok: true }, extra || {});
const no = (error) => ({ ok: false, error });
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

/* ───────────────────────── 身分 ───────────────────────── */

/** 權限碼 → 這個人能看、能改什麼。同時有兩種＝兩者相加 */
export function viewerOf(ctx) {
  const can = (code) => !!(ctx && typeof ctx.can === 'function' && ctx.can(code));
  const eng = can('platform.eng-edit');
  const ops = can('platform.eng-ops');
  const fin = can('platform.eng-fin');
  return {
    eng, ops, fin,
    edit: eng,                       // 能改
    money: eng || fin,               // 看得到金額
    owner: eng,                      // 看得到加盟主姓名與電話
    progress: eng || ops,            // 進度與時間線
    todo: eng || ops,                // 待辦
    changes: eng || fin,             // 預算與變更單
    diary: eng, handover: eng, docs: eng, tpl: eng
  };
}
let V = viewerOf(null);
/** 每次畫面開始畫之前呼叫：記下目前是誰（對應後端「每一次呼叫都帶身分」） */
export function setViewer(ctx) { V = viewerOf(ctx); return V; }
export const viewer = () => V;
const needEdit = () => (V.edit ? null : no('只有工程部可以改'));

/* ───────────────────────── 假資料庫（記憶體） ───────────────────────── */

let DB = null;
function seedDocs() {
  const extra = [
    { cat: '其他', name: '設備規格書', ver: 1, date: '11/20', by: '示範工程師乙', type: 'PDF', why: '' },
    { cat: '消防安檢', name: '消防安檢合格證明', ver: 1, date: '12/01', by: '示範工程師乙', type: 'PDF', why: '' }
  ];
  const out = {};
  DOC_STORES.forEach((s) => {
    let list;
    if (!s.files) list = [];
    else if (s.id === 'P1') list = clone(DOC_FILES);
    else {
      list = clone(DOC_FILES.concat(extra).slice(0, s.files));
      const cap = C.dateNum(s.updated);
      list.forEach((f) => { if (C.dateNum(f.date) > cap) f.date = s.updated; });
      if (list.length && !list.some((f) => C.dateNum(f.date) === cap)) list[0].date = s.updated;
    }
    // 舊版保留：每份檔案帶一串版本，最新的在最前面
    list.forEach((f) => {
      f.versions = [];
      for (let v = f.ver; v >= 1; v -= 1) {
        const back = (f.ver - v) * 12;
        f.versions.push({ ver: v, date: back ? C.addDays(f.date, -back) : f.date, by: f.by, why: v === f.ver ? f.why : (v === 1 ? '' : '調整配置'), file: `${f.name}_v${v}` });
      }
    });
    out[s.id] = list;
  });
  return out;
}
function db() {
  if (DB) return DB;
  DB = {
    projects: clone(PROJECTS),
    docStores: clone(DOC_STORES),
    docs: seedDocs(),
    template: clone(TEMPLATE),
    uploads: {},            // id → { name, size }
    failedOnce: {}          // 假失敗：傳過一次失敗的檔
  };
  DB.projects.forEach((p) => {
    p.changes.forEach((c) => { c.files = c.state === 'wait' ? [] : [`報價單_${c.no}.pdf`]; });
  });
  return DB;
}
/** 測試用：回到最初的假資料 */
export function reset() { DB = null; }

/* ───────────────────────── 算好、裁好再給畫面 ───────────────────────── */

/** 一個專案 → 畫面用的樣子：先用完整資料算好 c，再依身分把看不到的欄位拿掉 */
function shape(raw) {
  const p = clone(raw);
  const stations = C.stationInfo(p);
  const dates = C.openDates(p);
  p.open = dates.open; p.origOpen = dates.origOpen; p.late = dates.late;
  p.live = !stations.opened;
  p.c = {
    stations,
    todo: C.todoStats(p, ''),
    changes: C.changeStats(p),
    diary: C.diaryInfo(p),
    handover: C.handoverStats(p)
  };
  // 依身分裁
  if (!V.progress) { delete p.stations; delete p.open; delete p.origOpen; delete p.late; delete p.pm; delete p.c.stations; }
  if (!V.todo) { delete p.todos; delete p.c.todo; }
  if (!V.money) { delete p.budget; delete p.billed; }
  if (!V.changes) { delete p.changes; delete p.c.changes; }
  else if (!V.money) { delete p.c.changes; delete p.changes; }
  if (!V.owner) delete p.owner;
  if (!V.diary) { delete p.diary; delete p.c.diary; }
  if (!V.handover) { delete p.handover; delete p.c.handover; }
  return p;
}
const findRaw = (id) => db().projects.find((p) => p.id === id) || null;
const anyVisible = () => V.progress || V.changes;

/** 全部專案（進行中與已開幕） */
export async function listProjects() {
  if (!anyVisible()) return [];
  return db().projects.map(shape);
}
export async function getProject(id) {
  if (!anyVisible()) return null;
  const raw = findRaw(id);
  return raw ? shape(raw) : null;
}
/** 全部待辦（跨專案，只算進行中的專案）。dept 空＝全部部門 */
export async function listTodos(dept) {
  if (!V.todo) return { overdue: [], soon: [], later: [], doneList: [] };
  return C.mergeTodoStats(db().projects.map(shape), dept || '');
}
/** 檢核表範本 */
export async function getTemplate() {
  if (!V.tpl) return [];
  return db().template.map((t, i) => Object.assign({ i, rule: `${t.st} ${t.dir} ${t.days} 天` }, t));
}

/* ───────────────────────── 專案 ───────────────────────── */

const FRAC = [0, 0.12, 0.22, 0.55, 0.75, 0.85, 0.92, 1];
function templateTodos(stations) {
  return db().template.map((t) => {
    const at = stations[STATIONS.indexOf(t.st)];
    return { dept: t.dept, text: t.text, due: C.addDays(at.plan, t.dir === '前' ? -t.days : t.days), done: '' };
  });
}
function checkProject(v, editing) {
  if (!String(v.store || '').trim()) return '還沒寫店名';
  if (!(Number(v.budget) > 0)) return '原預算要大於 0';
  if (!editing) {
    if (!C.fromIso(v.openDate)) return '還沒選預計開幕日';
    const sign = C.fromIso(v.signDate) || TODAY;
    if (C.daysBetween(sign, C.fromIso(v.openDate)) < 14) return '開幕日離簽約日太近（至少 14 天）';
  }
  return '';
}
export async function createProject(v) {
  const e = needEdit(); if (e) return e;
  const bad = checkProject(v, false); if (bad) return no(bad);
  const d0 = db();
  const sign = C.fromIso(v.signDate) || TODAY;
  const open = C.fromIso(v.openDate);
  const span = C.daysBetween(sign, open);
  const stations = FRAC.map((f, i) => {
    const plan = i === 7 ? open : C.addDays(sign, Math.round(span * f));
    return { orig: plan, plan, done: i === 0 && sign === TODAY ? sign : '', late: 0, why: '' };
  });
  const id = `P${d0.projects.length + 1}`;
  d0.projects.push({
    id, store: String(v.store).trim(), brand: v.brand, kind: v.kind, pm: v.pm,
    owner: String(v.ownerName || '').trim() ? { name: String(v.ownerName).trim(), phone: String(v.ownerPhone || '').trim() } : null,
    budget: Number(v.budget), billed: 0, stations, todos: templateTodos(stations),
    changes: [], diary: [], handover: { state: 'todo', date: C.addDays(stations[4].plan, 0), items: [], defects: [] }
  });
  d0.docStores.push({ id, store: String(v.store).trim(), brand: v.brand, note: '新店・剛建立', files: 0, updated: '' });
  d0.docs[id] = [];
  return ok({ id });
}
export async function updateProject(id, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(id); if (!p) return no('找不到這個專案');
  const bad = checkProject(v, true); if (bad) return no(bad);
  p.store = String(v.store).trim(); p.brand = v.brand; p.kind = v.kind; p.pm = v.pm; p.budget = Number(v.budget);
  p.owner = String(v.ownerName || '').trim() ? { name: String(v.ownerName).trim(), phone: String(v.ownerPhone || '').trim() } : null;
  const ds = db().docStores.find((s) => s.id === id);
  if (ds) { ds.store = p.store; ds.brand = p.brand; }
  return ok();
}

/* ───────────────────────── 進度 ───────────────────────── */

/**
 * 改一站的日子。還沒完成的站＝改預計日：晚了一定要寫原因；後面還沒完成的站與期限在這一站原預計日之後的未完成待辦，都跟著推同樣的天數。
 * 已完成的站＝改實際完成日（只改那一站，不連動）。
 */
export async function moveStation(pid, i, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const s = p && p.stations[i]; if (!s) return no('找不到這一站');
  const date = C.fromIso(v.date); if (!date) return no('還沒選日期');
  const reason = String(v.reason || '').trim();
  if (s.done) { s.done = date; return ok(); }
  const delta = C.daysBetween(s.plan, date);
  if (delta === 0) return ok({ moved: 0 });
  if (delta > 0 && !reason) return no('晚了要寫原因，後面的日子才推得有道理');
  const oldPlan = s.plan;
  s.plan = date;
  s.late = Math.max(0, s.late + delta);
  if (reason) s.why = reason;
  for (let k = i + 1; k < p.stations.length; k += 1) if (!p.stations[k].done) p.stations[k].plan = C.addDays(p.stations[k].plan, delta);
  p.todos.forEach((t) => { if (!t.done && C.daysBetween(oldPlan, t.due) >= 0) t.due = C.addDays(t.due, delta); });
  return ok({ moved: delta });
}
/** 「某站完成了」：只能是下一站 */
export async function finishStation(pid, i) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const s = p && p.stations[i]; if (!s) return no('找不到這一站');
  const next = p.stations.findIndex((x) => !x.done);
  if (next !== i) return no('要照順序，前面的站還沒完成');
  s.done = TODAY;
  return ok();
}

/* ───────────────────────── 待辦 ───────────────────────── */

export async function toggleTodo(pid, i) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const t = p && p.todos[i]; if (!t) return no('找不到這項待辦');
  t.done = t.done ? '' : TODAY;
  return ok({ done: !!t.done });
}
export async function saveTodo(pid, i, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); if (!p) return no('找不到這個專案');
  const text = String(v.text || '').trim(); const due = C.fromIso(v.due);
  if (!text) return no('還沒寫待辦的名稱');
  if (!due) return no('還沒選期限');
  if (!DEPTS.includes(v.dept)) return no('還沒選負責部門');
  if (i == null || i === '') p.todos.push({ dept: v.dept, text, due, done: '' });
  else { const t = p.todos[Number(i)]; if (!t) return no('找不到這項待辦'); t.dept = v.dept; t.text = text; t.due = due; }
  return ok();
}
export async function removeTodo(pid, i) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); if (!p || !p.todos[i]) return no('找不到這項待辦');
  p.todos.splice(i, 1);
  return ok();
}

/* ───────────────────────── 變更單與預算 ───────────────────────── */

function checkChange(v) {
  if (!String(v.title || '').trim()) return '還沒寫改什麼';
  if (!(Number(v.amt) > 0)) return '還沒填金額（填數字，加或減用上面的選項）';
  if (!String(v.vendor || '').trim()) return '還沒選廠商';
  return '';
}
const signedAmt = (v) => (v.dir === 'minus' ? -1 : 1) * Math.abs(Number(v.amt));
/** 開單；no 有給＝修改（只有「等加盟主簽回」的單改得動，簽回之後金額是加盟主簽過的，要改請另開一張） */
export async function saveChange(pid, noStr, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); if (!p) return no('找不到這個專案');
  const bad = checkChange(v); if (bad) return no(bad);
  const days = Math.max(0, Number(v.days) || 0);
  if (noStr) {
    const c = p.changes.find((x) => x.no === noStr);
    if (!c) return no('找不到這張變更單');
    if (c.state !== 'wait') return no('簽回之後不能改，請另開一張變更單');
    Object.assign(c, { title: String(v.title).trim(), amt: signedAmt(v), vendor: v.vendor, days });
    return ok({ no: noStr });
  }
  const n = String(p.changes.reduce((m, c) => Math.max(m, Number(c.no)), 0) + 1).padStart(2, '0');
  p.changes.unshift({ no: n, title: String(v.title).trim(), amt: signedAmt(v), days, state: 'wait', opened: TODAY, waitDays: 1, vendor: v.vendor, files: [] });
  return ok({ no: n });
}
export async function voidChange(pid, noStr) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const i = p ? p.changes.findIndex((x) => x.no === noStr) : -1;
  if (i < 0) return no('找不到這張變更單');
  if (p.changes[i].state !== 'wait') return no('簽回之後不能作廢');
  p.changes.splice(i, 1);
  return ok();
}
/** 上傳加盟主簽回的報價單：一定要有檔案（fileIds 是 uploadFile 回的代號） */
export async function signChange(pid, noStr, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const c = p && p.changes.find((x) => x.no === noStr);
  if (!c) return no('找不到這張變更單');
  const names = (v.fileIds || []).map((id) => db().uploads[id]).filter(Boolean).map((u) => u.name);
  if (!names.length) return no('還沒上傳簽回的報價單');
  c.files = c.files.concat(names);
  if (c.state === 'wait') { c.state = 'signed'; c.signed = C.fromIso(v.date) || TODAY; }
  return ok();
}
/** 通知廠商：沒有簽回檔案就擋（正式版由後端擋，不能只靠畫面） */
export async function notifyVendor(pid, noStr) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const c = p && p.changes.find((x) => x.no === noStr);
  if (!c) return no('找不到這張變更單');
  if (c.state !== 'signed' || !(c.files || []).length) return no('還沒有加盟主簽回的報價單，不能通知廠商');
  c.state = 'work'; c.notified = TODAY;
  return ok();
}
export async function finishChange(pid, noStr) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const c = p && p.changes.find((x) => x.no === noStr);
  if (!c) return no('找不到這張變更單');
  if (c.state !== 'work') return no('要先通知廠商');
  c.state = 'done'; c.finished = TODAY;
  return ok();
}
/** 一張變更單與它簽回的報價單（財務部也看得到簽回的報價單） */
export async function getChange(pid, noStr) {
  if (!V.changes) return null;
  const p = findRaw(pid); const c = p && p.changes.find((x) => x.no === noStr);
  if (!c) return null;
  return { store: p.store, change: clone(c) };
}
export async function registerBill(pid, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); if (!p) return no('找不到這個專案');
  const amt = Number(v.amt);
  if (!(amt > 0)) return no('還沒填這次請款的金額');
  const est = C.changeStats(p).est;
  if (p.billed + amt > est) return no(`加起來會超過預估總額（還能請 ${Math.max(0, est - p.billed).toLocaleString('en-US')}）`);
  p.billed += amt;
  return ok({ billed: p.billed });
}

/* ───────────────────────── 日誌 ───────────────────────── */

/** idx 有給＝改那一篇（只改字，工種與日期不動；照片不能少） */
export async function saveDiary(pid, idx, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); if (!p) return no('找不到這個專案');
  if (!(v.trades || []).length) return no('還沒點今天做了哪些工種');
  const issue = v.issue === 'yes' ? String(v.issueText || '').trim() : '';
  if (v.issue === 'yes' && !issue) return no('選了「有狀況」，請寫一句是什麼狀況');
  if (idx != null && idx !== '') {
    const x = p.diary[Number(idx)]; if (!x) return no('找不到這一篇');
    x.text = String(v.text || '').trim(); x.issue = issue; x.trades = v.trades.slice();
    return ok();
  }
  if (!(Number(v.photos) > 0)) return no('還沒拍照');
  p.diary.unshift({ date: TODAY_TEXT, by: V.eng ? '示範工程師甲' : '', trades: v.trades.slice(), text: String(v.text || '').trim(), photos: Number(v.photos), issue });
  return ok();
}

/* ───────────────────────── 點交 ───────────────────────── */

const HANDOVER_ITEMS = [
  ['廚房設備', ['排煙機', '爐台', '冷藏工作台', '製冰機', '洗碗機']],
  ['水電消防', ['濾水設備', '滅火器與偵煙器', '緊急照明']],
  ['裝修', ['吧台檯面', '招牌燈箱']]
];
/** 開始點交：帶出預設的清單，狀態變成點交中 */
export async function startHandover(pid) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); if (!p) return no('找不到這個專案');
  if (p.handover.state !== 'todo') return no('點交已經開始了');
  p.handover.state = 'doing';
  p.handover.items = [];
  HANDOVER_ITEMS.forEach(([area, names]) => names.forEach((name) => p.handover.items.push({ area, name, ok: false })));
  return ok();
}
export async function confirmItem(pid, name, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const it = p && p.handover.items.find((x) => x.name === name);
  if (!it) return no('找不到這一項');
  if (!(v && (v.fileIds || []).length)) return no('還沒拍照');
  it.ok = true; it.bad = false;
  return ok();
}
export async function reportDefect(pid, v) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const h = p && p.handover; if (!h) return no('找不到這個專案');
  if (!String(v.text || '').trim()) return no('還沒寫哪裡有問題');
  if (!v.vendor) return no('還沒選哪個廠商要修');
  const due = C.fromIso(v.due); if (!due) return no('還沒選哪天以前修好');
  const it = v.item ? h.items.find((x) => x.name === v.item) : null;
  if (it) { it.bad = true; it.ok = false; }
  h.defects.unshift({ item: v.item || '', text: String(v.text).trim(), vendor: v.vendor, due, state: 'open' });
  return ok();
}
export async function defectFixed(pid, i) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const x = p && p.handover.defects[i];
  if (!x || x.state !== 'open') return no('這一項不是「待修」');
  x.state = 'fixed'; x.fixed = TODAY;
  return ok();
}
/** 複查通過：缺失關掉；對應的項目如果沒有別的缺失，就算確認 */
export async function defectPass(pid, i) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const h = p && p.handover; const x = h && h.defects[i];
  if (!x || x.state !== 'fixed') return no('這一項還沒修好，不能複查');
  x.state = 'closed'; x.passed = TODAY;
  const it = x.item ? h.items.find((y) => y.name === x.item) : null;
  if (it && !h.defects.some((y) => y.item === x.item && y.state !== 'closed')) { it.bad = false; it.ok = true; }
  return ok();
}
export async function finishHandover(pid) {
  const e = needEdit(); if (e) return e;
  const p = findRaw(pid); const h = p && p.handover; if (!h) return no('找不到這個專案');
  if (h.items.some((x) => !x.ok)) return no('還有項目沒確認');
  if (h.defects.some((x) => x.state !== 'closed')) return no('還有缺失沒複查通過');
  h.state = 'done'; h.date = TODAY;
  return ok();
}

/* ───────────────────────── 文件圖面 ───────────────────────── */

const docInfo = (files) => { const x = C.docsInfo(files); return { n: x.n, latest: x.latest ? { name: x.latest.name, date: x.latest.date } : null }; };
export async function listDocStores() {
  if (!V.docs) return [];
  return db().docStores.map((s) => Object.assign({}, s, docInfo(db().docs[s.id] || [])));
}
export async function getDocStore(id) {
  if (!V.docs) return null;
  const s = db().docStores.find((x) => x.id === id); if (!s) return null;
  const files = clone(db().docs[id] || []);
  return Object.assign({}, s, { files, info: docInfo(files) });
}
/** 上傳新圖面或新版：同分類同名稱就是新版（舊版保留）；沒有檔案不給過 */
export async function uploadDoc(storeId, v) {
  const e = needEdit(); if (e) return e;
  const list = db().docs[storeId]; if (!list) return no('找不到這家店');
  const name = String(v.name || '').trim();
  if (!name) return no('還沒寫圖面的名稱');
  if (!v.cat) return no('還沒選分類');
  const files = (v.fileIds || []).map((id) => db().uploads[id]).filter(Boolean);
  if (!files.length) return no('還沒選檔案');
  const cur = list.find((f) => f.name === name && f.cat === v.cat);
  const entry = { ver: cur ? cur.ver + 1 : 1, date: TODAY, by: '示範工程師甲', why: String(v.why || '').trim(), file: files[0].name };
  if (cur) {
    if (!entry.why) return no('上傳新版請寫一句改了什麼');
    cur.versions.unshift(entry); cur.ver = entry.ver; cur.date = TODAY; cur.why = entry.why; cur.by = entry.by;
  } else {
    list.push({ cat: v.cat, name, ver: 1, date: TODAY, by: entry.by, type: /\.pdf$/i.test(files[0].name) ? 'PDF' : '照片', why: entry.why, versions: [entry] });
  }
  const s = db().docStores.find((x) => x.id === storeId);
  if (s) { s.files = list.length; s.updated = TODAY; }
  return ok({ ver: entry.ver });
}
export async function renameDoc(storeId, oldName, v) {
  const e = needEdit(); if (e) return e;
  const list = db().docs[storeId]; const f = list && list.find((x) => x.name === oldName);
  if (!f) return no('找不到這份圖面');
  const name = String(v.name || '').trim(); if (!name) return no('名稱不能空白');
  if (list.some((x) => x !== f && x.cat === f.cat && x.name === name)) return no('這個分類裡已經有同名的圖面');
  f.name = name;
  return ok({ name });
}

/* ───────────────────────── 檢核表範本 ───────────────────────── */

function checkTpl(v) {
  if (!String(v.text || '').trim()) return '還沒寫項目名稱';
  if (!DEPTS.includes(v.dept)) return '還沒選負責部門';
  if (!STATIONS.includes(v.st)) return '還沒選哪一站';
  if (!(Number(v.days) >= 0)) return '天數要填 0 以上的數字';
  return '';
}
export async function saveTemplateItem(i, v) {
  const e = needEdit(); if (e) return e;
  const bad = checkTpl(v); if (bad) return no(bad);
  const row = { text: String(v.text).trim(), dept: v.dept, st: v.st, dir: v.dir === '後' ? '後' : '前', days: Number(v.days) };
  if (i == null || i === '') db().template.push(row);
  else { if (!db().template[Number(i)]) return no('找不到這一項'); db().template[Number(i)] = row; }
  return ok();
}
export async function removeTemplateItem(i) {
  const e = needEdit(); if (e) return e;
  if (!db().template[Number(i)]) return no('找不到這一項');
  db().template.splice(Number(i), 1);
  return ok();
}
/** 匯入：一行一項，用逗號或 Tab 分開：項目,部門,哪一站,前或後,天數（例：招牌安裝,工程部,點交,前,7）。有一行不對就整批不收，講第幾行 */
export async function importTemplate(text) {
  const e = needEdit(); if (e) return e;
  const lines = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return no('還沒貼任何內容');
  const rows = [];
  for (let k = 0; k < lines.length; k += 1) {
    const a = lines[k].split(/[,\t，]/).map((s) => s.trim());
    const row = { text: a[0], dept: a[1], st: a[2], dir: a[3] === '後' ? '後' : '前', days: Number(a[4]) };
    const bad = a.length < 5 ? '欄位不夠（要 5 欄）' : checkTpl(row);
    if (bad) return no(`第 ${k + 1} 行：${bad}`);
    rows.push(row);
  }
  rows.forEach((r) => db().template.push(r));
  return ok({ n: rows.length });
}

/* ───────────────────────── 上傳（假的） ───────────────────────── */

let upSeq = 0;
/**
 * 上傳一個檔案（照片或 PDF）。假的：只記檔名。檔名含「fail」第一次會傳不上去（原型用來示範失敗與重傳）。
 * file：{ name, size, type, retryOf? }；retryOf 是上次失敗時回的 id，重傳要帶回來。
 */
export async function uploadFile(file) {
  const f = file || {};
  await tick(150);
  const name = String(f.name || '').trim() || '照片.jpg';
  if (Number(f.size) > MAX_UPLOAD_MB * 1048576) return no(`檔案太大（單檔上限 ${MAX_UPLOAD_MB} MB）`);
  if (f.type && !/^(image\/|application\/pdf)/.test(f.type)) return no('只收照片與 PDF');
  const key = f.retryOf || `up${(upSeq += 1)}`;
  if (/fail/i.test(name) && !db().failedOnce[key]) { db().failedOnce[key] = true; return Object.assign(no('網路不穩，沒傳上去'), { retryOf: key }); }
  db().uploads[key] = { name, size: Number(f.size) || 0 };
  return ok({ id: key, name });
}
