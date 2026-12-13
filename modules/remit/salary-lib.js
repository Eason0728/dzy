/**
 * modules/remit/salary-lib.js — 匯款清單「薪資」分頁的純函式（2026-12-09，docs/remit-salary/progress.md；test/remit-salary.mock.test.mjs 測）
 * 名單與金額來自薪資後端 payroll_net_list（只回已鎖定的店月）；已匯款標記來自平台 apvSalaryPaidList。
 * 這裡只做合併、比對與匯出，不算任何薪資。
 */
'use strict';

import { csvCell } from './lib.js';

/** 預設月份＝台北今天的上個月（薪資通常月初發上個月的） */
export function prevMonth(today) {
  const m = /^(\d{4})-(\d{2})/.exec(String(today || ''));
  if (!m) return '';
  let y = Number(m[1]), mo = Number(m[2]) - 1;
  if (mo === 0) { y--; mo = 12; }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

export const STORE_STATUS_TEXT = {
  draft: '還沒鎖定，鎖定後才會出現在這裡',
  mixed: '這個月部分同仁已鎖定、部分還沒（可能剛解鎖重算），全部鎖定後才會出現',
  none: '這個月還沒有薪資資料'
};

/** 遮好的帳戶一行字（後端只給 acct_mask，不會有全碼） */
export function bankLine(b) {
  if (!b) return '';
  return [b.bank_code, b.bank_name, b.branch, b.acct_mask].filter(Boolean).join(' ') + (b.acct_name ? `（戶名 ${b.acct_name}）` : '');
}

/**
 * 合併名單與標記 → 依門市分組。
 * net：payroll_net_list 的 data（{stores, rows}）；marks：apvSalaryPaidList 的 rows。
 * 每列多：mark（那筆標記或 null）、state：'paid'｜'pending'｜'neg'（實付負數，不能標）｜'bad'（實付讀不到）、changed（已標記、但現在實付跟標記時不同）。
 * 已鎖定的店，標記過、但現在不在名單上的人（解鎖重算後實付變 0 或被移除）也列出來：gone＝true、changed＝true。
 * 沒鎖定（draft／mixed／none）的店不列人，只回 status 與這個月在那家店已有幾筆標記（marked）。
 */
export function mergeSalary(net, marks) {
  const stores = (net && Array.isArray(net.stores)) ? net.stores : [];
  const rows = (net && Array.isArray(net.rows)) ? net.rows : [];
  const markBy = {};
  (Array.isArray(marks) ? marks : []).forEach((m) => { markBy[`${m.store}|${m.emp_id}`] = m; });
  return stores.map((s) => {
    const paidHere = (Array.isArray(marks) ? marks : []).filter((m) => m.store === s.store && m.state === 'paid');
    const g = { store: s.store, name: s.name || s.store, dzy_node: s.dzy_node || '', status: s.status, marked: paidHere.length, rows: [] };
    if (s.status !== 'final') return g;
    const seen = {};
    rows.filter((r) => r.store === s.store).forEach((r) => {
      const k = `${r.store}|${r.emp_id}`;
      seen[k] = true;
      const mk = markBy[k] && markBy[k].state === 'paid' ? markBy[k] : null;
      let state;
      if (r.net === null || r.net === undefined || r.net_bad) state = 'bad';
      else if (mk) state = 'paid';
      else if (r.net < 0) state = 'neg';
      else state = 'pending';
      g.rows.push(Object.assign({}, r, { mark: mk, state, changed: !!mk && mk.amount !== r.net }));
    });
    paidHere.forEach((m) => {
      const k = `${m.store}|${m.emp_id}`;
      if (seen[k]) return;
      g.rows.push({ store: m.store, emp_id: m.emp_id, name: m.name, net: 0, bonus: 0, bonus_items: [], bank: null, left: false, is_full_time: false,
        mark: m, state: 'paid', changed: true, gone: true });
    });
    g.people = g.rows.filter((r) => !r.gone).length;
    g.total = g.rows.reduce((t, r) => t + (r.gone || r.state === 'bad' ? 0 : r.net), 0);
    g.pending = g.rows.filter((r) => r.state === 'pending').length;
    g.pending_total = g.rows.filter((r) => r.state === 'pending').reduce((t, r) => t + r.net, 0);
    g.changed = g.rows.filter((r) => r.changed).length;
    return g;
  });
}

/** 可以標記的列：待匯款、實付是正整數 */
export function markable(r) {
  return !!r && r.state === 'pending' && typeof r.net === 'number' && r.net > 0 && Math.floor(r.net) === r.net;
}

/** 送去 apvSalaryPaidMark 的 items（金額＝畫面上這一刻的實付） */
export function markItems(rows) {
  return (rows || []).filter(markable).map((r) => ({ store: r.store, emp_id: r.emp_id, name: r.name, amount: r.net }));
}

export const SALARY_CSV_COLUMNS = [
  ['store_name', '門市'], ['emp_id', '員工編號'], ['name', '姓名'], ['kind', '身分'], ['net', '實付'], ['bonus', '其中獎金'],
  ['bank_code', '銀行代碼'], ['bank_name', '銀行'], ['branch', '分行'], ['acct_name', '戶名'], ['acct_mask', '帳號（遮中段）'],
  ['status', '狀態'], ['paid_date', '匯款日'], ['mark_amount', '標記時金額'], ['note', '備註']
];

export function stateText(r) {
  if (r.gone) return '已標記，但這個月已不在名單（金額已變動）';
  if (r.state === 'paid') return r.changed ? '已匯款（金額已變動）' : '已匯款';
  if (r.state === 'neg') return '實付為負數，不能標記';
  if (r.state === 'bad') return '實付讀不到';
  return r.bank ? '待匯款' : '待匯款（還沒設定帳戶）';
}

/**
 * 匯出 CSV（Excel 可開）。帳號只放遮中段的（後端給的 acct_mask），全碼一律不進檔案——
 * 就算畫面上按過「看全碼」，這裡也只讀 bank.acct_mask。
 */
export function salaryCsv(groups) {
  const head = SALARY_CSV_COLUMNS.map((c) => csvCell(c[1])).join(',');
  const lines = [];
  (groups || []).forEach((g) => (g.rows || []).forEach((r) => {
    const b = r.bank || {};
    const f = { store_name: g.name, emp_id: r.emp_id, name: r.name, kind: (r.is_full_time ? '正職' : '計時') + (r.left ? '・本月離職' : ''),
      net: r.gone ? '' : r.net, bonus: r.gone ? '' : r.bonus, bank_code: b.bank_code ? '\u200b' + b.bank_code : '',   // 零寬空白：Excel 不吃掉開頭的 0（同 lib.js flatRow）
      bank_name: b.bank_name || '', branch: b.branch || '',
      acct_name: b.acct_name || '', acct_mask: b.acct_mask ? '\u200b' + b.acct_mask : '', status: stateText(r), paid_date: r.mark ? r.mark.paid_date : '',
      mark_amount: r.mark ? r.mark.amount : '', note: r.mark ? r.mark.note : '' };
    lines.push(SALARY_CSV_COLUMNS.map(([k]) => csvCell(f[k])).join(','));
  }));
  return '﻿' + [head].concat(lines).join('\r\n');
}

/** 薪資後端／平台的錯誤 → 中文 */
export function salaryErrText(res) {
  const code = res && res.error;
  const msg = res && res.data && res.data.message;
  if (res && res.status === 403) return '沒有權限：匯款清單的薪資分頁要同時有「匯款清單」與「薪資門市」兩個權限';
  switch (code) {
    case 'forbidden': return msg || '沒有權限：匯款清單的薪資分頁要同時有「匯款清單」與「薪資門市」兩個權限';
    case 'scope_forbidden': return '這家門市不在你負責的薪資門市';
    case 'not_final': return msg || '這家店這個月還沒鎖定';
    case 'conflict': return msg || '剛被別人改過，請重新整理';
    case 'unauthorized': return '登入已過期，請重新登入';
    case 'busy': return '系統忙碌中，請稍後再試';
    default: return msg || (typeof code === 'string' && code ? code : '讀取失敗，請稍後再試');
  }
}
