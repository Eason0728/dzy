/**
 * modules/ai-help/editor.js — 知識庫題目編輯框（待回答「上架」與知識庫「編輯／新增」共用）
 * 欄位：問題、答案、找誰、有效到（選填，2026-12-23 新增）、依據文件、所在頁面、「帶我去」頁面；全部純文字。
 * 「有效到」不填就不送 expires_at（後端照舊：上架日起 180 天；編輯時不填＝不改）；依據文件、所在頁面、「帶我去」收在「更多設定」裡。
 * 回傳 {el, fill(obj), get()}：fill 把一份題目（草稿、AI 擬答、歷史快照）帶進欄位；get 取目前欄位值。
 */
'use strict';

import { h, taipeiDay } from './lib.js';

const FIELD = (label, input, hint) => h('div', { class: 'field' }, [
  h('label', { class: 'field-label' }, label),
  input,
  hint ? h('p', { class: 'field-hint' }, hint) : null
]);

function pageSelect(pages, value, opts) {
  const sel = h('select', { class: 'input', 'data-role': opts.role });
  sel.appendChild(h('option', { value: '' }, opts.noneLabel));
  const list = opts.needView ? pages.filter((p) => p.v) : pages;
  list.forEach((p) => sel.appendChild(h('option', { value: p.m + '|' + p.v }, p.label)));
  sel.value = value;
  if (sel.value !== value) {   // 目前的值不在地圖上（模組被拿掉）：也留一個選項，免得存檔時悄悄改掉
    sel.appendChild(h('option', { value }, value.replace('|', '/') + '（頁面地圖上已找不到）'));
    sel.value = value;
  }
  return sel;
}

/**
 * @param {{pages:Array, isEdit?:boolean}} o
 */
export function createEditor(o) {
  const pages = o.pages || [];
  const question = h('input', { class: 'input', type: 'text', maxlength: '200', 'data-role': 'ed-q' });
  const answer = h('textarea', { class: 'input', rows: '5', maxlength: '1500', 'data-role': 'ed-a' });
  const who = h('input', { class: 'input', type: 'text', maxlength: '100', 'data-role': 'ed-who', placeholder: '例：人資 王小姐、你的店長' });
  const source = h('input', { class: 'input', type: 'text', maxlength: '200', 'data-role': 'ed-source', placeholder: '依據哪份文件或規定' });
  const page = pageSelect(pages, '', { role: 'ed-page', noneLabel: '通用（不限頁面）' });
  const go = pageSelect(pages, '', { role: 'ed-go', noneLabel: '不帶我去', needView: true });
  // 有效到不能選過去的日子（2026-12-23）：min＝台北今天；存檔前 expError() 再檢查一次（手打也擋）
  const exp = h('input', { class: 'input', type: 'date', 'data-role': 'ed-exp', min: taipeiDay() });
  let origExp = '';   // 這題原本的有效到（fill 帶進來的）：已經過期的舊題目，日期沒動就照舊能存
  const expHint = h('p', { class: 'field-hint' }, '不填＝上架日起 180 天');
  const verify = h('input', { type: 'checkbox', 'data-role': 'ed-verify' });
  verify.checked = !!o.isEdit;
  const verifyRow = o.isEdit
    ? h('label', { class: 'field-hint', style: 'display:flex;gap:6px;align-items:center' }, [verify, '我已確認內容仍正確（確認日期改成今天，有效期從今天起 180 天）'])
    : null;

  const more = h('details', { class: 'aim-more', 'data-role': 'ed-more' }, [
    h('summary', null, '更多設定（依據文件、這題屬於哪一頁、帶我去）'),
    FIELD('依據文件', source),
    FIELD('這題屬於哪一頁', page, '選了才會只給看得到那一頁的人用；通用＝人人都能用。'),
    FIELD('答案下面的「帶我去」按鈕', go)
  ]);
  const expField = h('div', { class: 'field' }, [h('label', { class: 'field-label' }, '有效到（可不填）'), exp, expHint]);
  const el = h('div', { class: 'aim-edit', 'data-role': 'ed' }, [
    FIELD('問題（≤200 字）', question),
    FIELD('答案（≤1500 字）', answer),
    h('div', { class: 'aim-row2' }, [FIELD('找誰（沒有可留白）', who), expField]),
    more,
    verifyRow
  ]);

  function setSel(sel, list, m, v, needView) {
    const val = m ? m + '|' + v : '';
    sel.value = val;
    if (sel.value !== val && val) {
      sel.appendChild(h('option', { value: val }, m + (v ? '/' + v : '') + '（頁面地圖上已找不到）'));
      sel.value = val;
    }
  }

  return {
    el,
    fill(d) {
      const x = d || {};
      question.value = x.question || '';
      answer.value = x.answer || '';
      who.value = x.who || '';
      source.value = x.source || '';
      setSel(page, pages, x.m || '', x.v || '');
      setSel(go, pages, x.go_m || '', x.go_v || '', true);
      origExp = x.expires_at || '';
      expHint.textContent = o.isEdit && x.expires_at ? '目前有效到 ' + x.expires_at + '；不填＝不改' : (o.isEdit ? '不填＝不改' : '不填＝上架日起 180 天');
      more.open = more.open || !!(x.source || x.go_m);
    },
    get() {
      const [m, v] = String(page.value || '').split('|');
      const [gm, gv] = String(go.value || '').split('|');
      const out = {
        question: question.value.trim(), answer: answer.value.trim(), who: who.value.trim(), source: source.value.trim(),
        m: m || '', v: v || '', go_m: gm || '', go_v: gv || ''
      };
      if (exp.value) out.expires_at = exp.value;
      if (o.isEdit && verify.checked) out.verified_at = taipeiDay();
      return out;
    },
    /** 存檔前檢查「有效到」：選了過去的日期（而且不是這題原本就有的那個日期）回白話錯誤，沒問題回 ''。空白＝不設期限，照舊 */
    expError() {
      const v = exp.value;
      if (!v || v >= taipeiDay() || v === origExp) return '';
      return '「有效到」不能選過去的日期，請改成今天或之後；不想設期限就把日期清空。';
    },
    focus() { try { question.focus(); } catch (e) { /* ignore */ } }
  };
}
