/**
 * modules/eng-shared/forms.js — 所有「要填的東西」都是整頁表單：開變更單、寫日誌、新增專案、改基本資料、改日期、改待辦、
 * 上傳簽回的報價單、登記請款、點交缺失、上傳圖面、範本。沒有彈出框、沒有點外面就關的東西。
 *
 * 一頁表單＝返回列＋標題＋欄位（卡片）＋固定在底部的「存檔」列（左邊一句還缺什麼）。網址是 ?form=名稱&…，
 * 所以瀏覽器／手機的上一頁就是返回。打過的字每次輸入都存進草稿（draft.js：sessionStorage），按返回、切到別頁、
 * 重新整理再回來都還在；只有「存檔成功」或按「放棄，不存了」才清掉。
 * 上傳框（拍照或選檔）選好就上傳、一個檔一列，沒傳上去的那一個可以單獨重傳（uploader.js）。
 * 所有資料動作都走 store.js。
 */
'use strict';

import * as U from './ui.js';
import * as C from './calc.js';
import * as Store from './store.js';
import * as Draft from './draft.js';
import * as Up from './uploader.js';
import { STATIONS, DEPTS, TRADES, DOC_CATS, BRANDS, KINDS, VENDORS, ENGINEERS, TODAY, TODAY_TEXT } from './consts.js';

const E = U.esc;
const money = (s) => Number(String(s == null ? '' : s).replace(/[^\d.]/g, '')) || 0;
const num = (name, ph) => U.input(name, { inputmode: 'numeric', placeholder: ph });
const opt = (txt) => ` <span class="eng-muted">${txt}</span>`;
const goParams = (b) => Object.assign({}, b.params, b.view ? { _view: b.view } : {});

/* ───────────────────────── 各張表單 ───────────────────────── */

const projFields = (withDates) => [
  U.card(
    U.field('店名', U.input('store', { placeholder: '例：示範竹北店' }), '新店還不在門市名單也沒關係，先照招牌寫') +
    U.field('品牌', U.chips(BRANDS, { name: 'brand' })) +
    U.field('類型', U.chips(KINDS, { name: 'kind' })) +
    U.field('負責工程師', U.chips(ENGINEERS, { name: 'pm' })), 'eng-form'),
  U.card(
    U.field('原預算（元）', num('budget', '例：2800000'), withDates ? '簽約時的金額' : '改原預算，預估總額會跟著變') +
    (withDates
      ? U.field('簽約日', U.input('signDate', { type: 'date' }), '還沒簽就留今天') + U.field('預計開幕日', U.input('openDate', { type: 'date' }), '八站的預計日會照這天自動排，之後可以一站一站改')
      : ''), 'eng-form'),
  U.card(
    U.field(`加盟主姓名${opt('可不填')}`, U.input('ownerName', { placeholder: '只有工程部看得到' })) +
    U.field(`加盟主電話${opt('可不填')}`, U.input('ownerPhone', { type: 'tel', inputmode: 'tel', placeholder: '例：0900-000-000' })), 'eng-form')
].join('');

const projMissing = (v, withDates) => (!v.store ? '還沒寫店名' : !money(v.budget) ? '還沒填原預算' : withDates && !v.openDate ? '還沒選預計開幕日' : '');

const chgFields = () => U.card(
  U.field('改什麼', U.input('title', { placeholder: '例：加一組插座' })) +
  U.field('加錢還是減錢', U.seg([{ v: 'plus', text: '加錢' }, { v: 'minus', text: '減錢' }], 'plus', 'dir')) +
  U.field('金額（元）', num('amt', '例：38000')) +
  U.field('哪個廠商', U.chips(VENDORS, { name: 'vendor' })) +
  U.field('影響工期', U.chips([{ v: '0', text: '不影響' }, { v: '1', text: '1 天' }, { v: '2', text: '2 天' }, { v: '3', text: '3 天' }, { v: '5', text: '5 天' }, { v: '7', text: '7 天' }], { name: 'days' }), '會讓開幕晚幾天就選幾天'), 'eng-form');

const dayOpts = (p) => p.c.stations.list.map((s) => ({ v: String(s.i), text: `${s.name}（${s.done ? '已完成 ' + C.d(s.done) : '預計 ' + C.d(s.plan)}）` }));
const dateOf = (s) => (s.done || s.plan);

/** 往下層找到網址上的專案 */
const projectOf = (env) => Store.getProject(env.params.id);
const projBack = (env, tab) => ({ params: Object.assign({ id: env.params.id }, tab ? { tab } : {}) });
const todoBack = (env) => (env.params.from === 'all' ? { params: {}, view: 'todo' } : projBack(env, 'todo'));
const docBase = (env) => (x) => Object.assign({ id: env.params.id }, env.params.tab ? { tab: 'docs' } : {}, x);

export const FORMS = {
  'proj-new': {
    title: () => '新增專案', okLabel: '建立專案',
    load: async () => ({}),
    back: () => ({ params: {} }), backText: () => '全部專案',
    html: () => projFields(true),
    initial: () => ({ brand: BRANDS[0], kind: KINDS[0], pm: ENGINEERS[0], signDate: C.toIso(TODAY) }),
    missing: (v) => projMissing(v, true),
    submit: (v) => Store.createProject({ store: v.store, brand: v.brand, kind: v.kind, pm: v.pm, budget: money(v.budget), signDate: v.signDate, openDate: v.openDate, ownerName: v.ownerName, ownerPhone: v.ownerPhone }),
    done: (res) => ({ toast: '專案建好了，檢核表已經帶進來', params: { id: res.id } })
  },
  'proj-edit': {
    title: () => '改基本資料', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env), backText: (env, p) => p.store,
    html: () => projFields(false),
    initial: (env, p) => ({ store: p.store, brand: p.brand, kind: p.kind, pm: p.pm, budget: String(p.budget), ownerName: p.owner ? p.owner.name : '', ownerPhone: p.owner ? p.owner.phone : '' }),
    missing: (v) => projMissing(v, false),
    submit: (v, env) => Store.updateProject(env.params.id, { store: v.store, brand: v.brand, kind: v.kind, pm: v.pm, budget: money(v.budget), ownerName: v.ownerName, ownerPhone: v.ownerPhone }),
    done: (res, env) => ({ toast: '改好了', params: { id: env.params.id } })
  },
  'chg-new': {
    title: () => '開變更單', okLabel: '存檔，開單',
    load: projectOf,
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: () => chgFields(),
    initial: () => ({ dir: 'plus', days: '0' }),
    missing: (v) => (!v.title ? '還沒寫改什麼' : !money(v.amt) ? '還沒填金額' : !v.vendor ? '還沒選廠商' : ''),
    hint: '存檔後要請加盟主簽回報價單，簽回才算進預估總額',
    submit: (v, env) => Store.saveChange(env.params.id, null, { title: v.title, dir: v.dir, amt: money(v.amt), vendor: v.vendor, days: Number(v.days) || 0 }),
    done: (res) => ({ toast: `變更單 ${res.no} 開好了，等加盟主簽回` })
  },
  'chg-edit': {
    title: (env) => `改變更單 ${env.params.no}`, okLabel: '存檔',
    load: async (env) => { const p = await projectOf(env); const c = p && p.changes && p.changes.find((x) => x.no === env.params.no); return c && c.state === 'wait' ? { p, c } : null; },
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: () => chgFields(),
    initial: (env, d) => ({ title: d.c.title, dir: d.c.amt < 0 ? 'minus' : 'plus', amt: String(Math.abs(d.c.amt)), vendor: d.c.vendor, days: String(d.c.days || 0) }),
    missing: (v) => (!v.title ? '還沒寫改什麼' : !money(v.amt) ? '還沒填金額' : !v.vendor ? '還沒選廠商' : ''),
    hint: '只有還沒簽回的單改得動',
    submit: (v, env) => Store.saveChange(env.params.id, env.params.no, { title: v.title, dir: v.dir, amt: money(v.amt), vendor: v.vendor, days: Number(v.days) || 0 }),
    done: () => ({ toast: '改好了' })
  },
  'chg-signed': {
    title: () => '上傳簽回的報價單', okLabel: '存檔，已簽回',
    load: async (env) => { const p = await projectOf(env); const c = p && p.changes && p.changes.find((x) => x.no === env.params.no); return c ? { p, c } : null; },
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, d) => U.lead(`變更單 ${E(d.c.no)}　${E(d.c.title)}`, `${U.signed(d.c.amt)} 元 · ${E(d.c.vendor)}`)
      + U.card(U.field('簽好的報價單', U.uploadBox('拍簽好的報價單，或選檔案', '照片或 PDF 都可以，一次可以多張', 'files', { camera: false })) + U.field('簽回日期', U.input('date', { type: 'date' })), 'eng-form'),
    initial: () => ({ date: C.toIso(TODAY) }),
    missing: (v, d, up) => (up.ok < 1 ? '還沒上傳簽回的報價單' : !v.date ? '還沒選簽回日期' : ''),
    hint: '傳好之後，這張單才能通知廠商',
    submit: (v, env, d, up) => Store.signChange(env.params.id, env.params.no, { fileIds: up.ids, date: v.date }),
    done: () => ({ toast: '簽回記下了，可以通知廠商' })
  },
  'chg-bill': {
    title: () => '登記請款', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'changes'), backText: () => '變更單',
    html: (env, p) => {
      const s = p.c.changes;
      return U.lead(`已請款 ${U.money(p.billed)}`, `預估總額 ${U.money(s.est)} · 還能請 ${U.money(Math.max(0, s.est - p.billed))}`)
        + U.card(U.field('這次請款金額（元）', num('amt', '例：500000'), '填這一次請的，不是累計'), 'eng-form');
    },
    initial: () => ({}),
    missing: (v) => (!money(v.amt) ? '還沒填這次請款的金額' : ''),
    submit: (v, env) => Store.registerBill(env.params.id, { amt: money(v.amt) }),
    done: (res) => ({ toast: `記下了，已請款合計 ${U.money(res.billed)}` })
  },
  'diary-new': {
    title: () => '寫今天的日誌', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'diary'), backText: () => '施工日誌',
    html: (env, p) => U.lead(E(p.store), `今天 ${TODAY_TEXT}`)
      + U.card(
        U.field('今天做了哪些工種', U.chips(TRADES, { name: 'trades', multi: true })) +
        U.field('現場照片', U.uploadBox('拍照或選照片', '一次可以多張，沒傳上去的可以重傳', 'photos', { accept: 'image/*' })) +
        U.field(`補充一句${opt('可不寫')}`, U.textarea('text', { rows: 3, placeholder: '例：天花板骨架完成約七成' })) +
        U.field('有沒有狀況', U.seg([{ v: 'no', text: '沒有' }, { v: 'yes', text: '有狀況' }], 'no', 'issue')) +
        U.field('什麼狀況', U.textarea('issueText', { rows: 3, placeholder: '例：原管線跟樑衝突' }), '會顯示在日誌上，也提醒大家注意', { when: 'issue=yes' }), 'eng-form'),
    initial: () => ({ issue: 'no' }),
    missing: (v, d, up) => ((v.trades || []).length < 1 ? '還沒點今天做了哪些工種' : up.ok < 1 ? '還沒拍照' : v.issue === 'yes' && !v.issueText ? '選了「有狀況」，請寫一句是什麼狀況' : ''),
    submit: (v, env, d, up) => Store.saveDiary(env.params.id, null, { trades: v.trades, text: v.text, issue: v.issue, issueText: v.issueText, photos: up.ok }),
    done: () => ({ toast: '日誌存好了' })
  },
  'diary-edit': {
    title: () => '改這篇日誌', okLabel: '存檔',
    load: async (env) => { const p = await projectOf(env); const e = p && p.diary && p.diary[Number(env.params.i)]; return e ? { p, e } : null; },
    back: (env) => projBack(env, 'diary'), backText: () => '施工日誌',
    html: (env, d) => U.lead(E(d.e.date), `${E(d.e.by)} · 照片 ${d.e.photos} 張（照片不能改）`)
      + U.card(
        U.field('做了哪些工種', U.chips(TRADES, { name: 'trades', multi: true })) +
        U.field(`補充一句${opt('可不寫')}`, U.textarea('text', { rows: 3 })) +
        U.field('有沒有狀況', U.seg([{ v: 'no', text: '沒有' }, { v: 'yes', text: '有狀況' }], 'no', 'issue')) +
        U.field('什麼狀況', U.textarea('issueText', { rows: 3 }), '', { when: 'issue=yes' }), 'eng-form'),
    initial: (env, d) => ({ trades: d.e.trades, text: d.e.text, issue: d.e.issue ? 'yes' : 'no', issueText: d.e.issue }),
    missing: (v) => ((v.trades || []).length < 1 ? '還沒點工種' : v.issue === 'yes' && !v.issueText ? '請寫一句是什麼狀況' : ''),
    submit: (v, env) => Store.saveDiary(env.params.id, env.params.i, { trades: v.trades, text: v.text, issue: v.issue, issueText: v.issueText }),
    done: () => ({ toast: '改好了' })
  },
  'prog-edit': {
    title: () => '改日期', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'progress'), backText: () => '進度',
    html: (env, p) => U.lead(E(p.store), '還沒完成的站改的是預計日，已完成的站改的是實際完成日')
      + U.card(
        U.field('哪一站', U.select('station', dayOpts(p), '')) +
        U.field('日期', U.input('date', { type: 'date' }), '') +
        `<p class="eng-note eng-prog-pre" hidden></p>` +
        U.field('為什麼改', U.textarea('reason', { rows: 3, placeholder: '例：材料沒到、加盟主要求改設計' }), '晚了一定要寫原因，會顯示在那一站下面'), 'eng-form'),
    initial: (env, p) => {
      const s = p.c.stations;
      const i = env.params.i !== undefined && env.params.i !== '' ? Number(env.params.i) : (s.next ? s.next.i : 0);
      return { station: String(i), date: C.toIso(dateOf(s.list[i])) };
    },
    change: (box, env, p, first) => {
      const sel = box.querySelector('[name=station]');
      const st = p.c.stations.list[Number(sel.value)];
      const dateEl = box.querySelector('[name=date]');
      if (box._lastStation !== sel.value) {
        if (!first || !dateEl.value) dateEl.value = C.toIso(dateOf(st));
        box._lastStation = sel.value;
      }
      const hint = dateEl.closest('.eng-field').querySelector('.eng-field-h');
      if (hint) hint.textContent = st.done ? '已完成的站：只改實際完成日，後面不連動' : '後面還沒完成的站與待辦的期限，會跟著推同樣的天數';
      const pre = box.querySelector('.eng-prog-pre');
      const delta = st.done || !dateEl.value ? 0 : C.daysBetween(st.plan, C.fromIso(dateEl.value));
      pre.hidden = !delta;
      pre.textContent = delta > 0 ? `晚 ${delta} 天：後面的站與還沒完成的待辦都會往後推 ${delta} 天` : delta < 0 ? `提早 ${-delta} 天：後面的站與待辦會往前提 ${-delta} 天` : '';
    },
    missing: (v, p) => {
      const st = p.c.stations.list[Number(v.station)];
      if (!v.date) return '還沒選日期';
      const delta = st.done ? C.daysBetween(st.done, C.fromIso(v.date)) : C.daysBetween(st.plan, C.fromIso(v.date));
      if (delta === 0) return '日期還是原來的，沒有要改';
      if (!st.done && delta > 0 && !v.reason) return '晚了要寫原因（一句就好）';
      return '';
    },
    submit: (v, env) => Store.moveStation(env.params.id, Number(v.station), { date: v.date, reason: v.reason }),
    done: (res) => ({ toast: res.moved ? `改好了，後面的站與待辦推了 ${res.moved} 天` : '改好了' })
  },
  'todo-add': {
    title: () => '加一項待辦', okLabel: '存檔',
    load: projectOf,
    back: (env) => projBack(env, 'todo'), backText: () => '待辦',
    html: (env, p) => U.lead(E(p.store)) + todoFields(),
    initial: () => ({ dept: DEPTS[0] }),
    missing: todoMissing,
    submit: (v, env) => Store.saveTodo(env.params.id, null, { text: v.text, dept: v.dept, due: v.due }),
    done: () => ({ toast: '加好了' })
  },
  'todo-edit': {
    title: () => '改待辦', okLabel: '存檔',
    load: async (env) => { const p = await projectOf(env); const t = p && p.todos && p.todos[Number(env.params.i)]; return t ? { p, t } : null; },
    back: todoBack, backText: (env, d) => (env.params.from === 'all' ? '全部待辦' : d.p.store),
    html: (env, d) => U.lead(E(d.p.store)) + todoFields(),
    initial: (env, d) => ({ text: d.t.text, dept: d.t.dept, due: C.toIso(d.t.due) }),
    missing: todoMissing,
    remove: { label: '刪掉這項待辦', ask: '刪掉這項待辦嗎？不能復原。', run: (env) => Store.removeTodo(env.params.id, Number(env.params.i)), toast: '刪掉了' },
    submit: (v, env) => Store.saveTodo(env.params.id, env.params.i, { text: v.text, dept: v.dept, due: v.due }),
    done: () => ({ toast: '改好了' })
  },
  'ho-defect': {
    title: () => '記一個點交缺失', okLabel: '存檔，記缺失',
    load: async (env) => { const p = await projectOf(env); return p && p.handover ? p : null; },
    back: (env) => projBack(env, 'handover'), backText: () => '點交',
    html: (env, p) => U.lead(E(p.store))
      + U.card(
        U.field('哪一項', U.select('item', [{ v: '', text: '（不是清單裡的項目）' }].concat(p.handover.items.map((x) => ({ v: x.name, text: x.name }))), '')) +
        U.field('哪裡有問題', U.textarea('text', { rows: 3, placeholder: '例：右側有刮痕' })) +
        U.field('哪個廠商要修', U.chips(VENDORS, { name: 'vendor' })) +
        U.field('哪天以前修好', U.input('due', { type: 'date' })) +
        U.field(`拍下來${opt('可不拍')}`, U.uploadBox('拍照或選照片', '', 'photos', { accept: 'image/*' })), 'eng-form'),
    initial: (env) => ({ item: env.params.item || '', due: C.toIso(C.addDays(TODAY, 5)) }),
    missing: (v) => (!v.text ? '還沒寫哪裡有問題' : !v.vendor ? '還沒選哪個廠商要修' : !v.due ? '還沒選哪天以前修好' : ''),
    submit: (v, env) => Store.reportDefect(env.params.id, { item: v.item, text: v.text, vendor: v.vendor, due: v.due }),
    done: () => ({ toast: '缺失記下了，修好之後再來複查' })
  },
  'doc-upload': {
    title: (env) => (env.params.name ? '上傳新版' : '上傳圖面'), okLabel: '存檔，上傳',
    load: async (env) => Store.getDocStore(env.params.id),
    back: (env) => ({ params: docBase(env)(env.params.name ? { doc: env.params.name } : {}) }), backText: (env) => (env.params.name ? env.params.name : '圖面'),
    html: (env, ds) => {
      const cur = env.params.name ? ds.files.find((f) => f.name === env.params.name && f.cat === env.params.cat) : null;
      return U.lead(E(ds.store), cur ? `「${E(cur.name)}」現在是第 ${cur.ver} 版，這次會變成第 ${cur.ver + 1} 版，舊版會保留` : '新的一份圖面；同分類同名稱再傳一次，就是新版，舊版會保留')
        + U.card(
          U.field('分類', U.chips(DOC_CATS, { name: 'cat' })) +
          U.field('圖面名稱', U.input('name', { placeholder: '例：平面配置圖' })) +
          U.field('檔案', U.uploadBox('選圖面檔案或拍照', 'PDF 或照片，單檔 20 MB 以內', 'files', { multi: false })) +
          U.field(cur ? '這一版改了什麼' : `這份圖面的說明${opt('可不寫')}`, U.textarea('why', { rows: 2, placeholder: '例：吧台改到入口右側' })), 'eng-form');
    },
    initial: (env) => ({ cat: env.params.cat || DOC_CATS[0], name: env.params.name || '' }),
    missing: (v, ds, up) => {
      if (!v.name) return '還沒寫圖面的名稱';
      if (up.ok < 1) return '還沒選檔案';
      if (ds.files.some((f) => f.name === v.name && f.cat === v.cat) && !v.why) return '上傳新版請寫一句改了什麼';
      return '';
    },
    submit: (v, env, ds, up) => Store.uploadDoc(env.params.id, { cat: v.cat, name: v.name, why: v.why, fileIds: up.ids }),
    done: (res) => ({ toast: res.ver > 1 ? `第 ${res.ver} 版上傳好了，舊版還在` : '上傳好了' })
  },
  'doc-rename': {
    title: () => '改檔名', okLabel: '存檔',
    load: async (env) => { const ds = await Store.getDocStore(env.params.id); return ds && ds.files.some((f) => f.name === env.params.name) ? ds : null; },
    back: (env) => ({ params: docBase(env)({ doc: env.params.name }) }), backText: (env) => env.params.name,
    html: () => U.card(U.field('新的名稱', U.input('name')), 'eng-form'),
    initial: (env) => ({ name: env.params.name }),
    missing: (v, ds, up, box, env) => (!v.name ? '名稱不能空白' : v.name === env.params.name ? '名稱沒有變' : ''),
    submit: (v, env) => Store.renameDoc(env.params.id, env.params.name, { name: v.name }),
    done: (res, env) => ({ toast: '改好了', params: docBase(env)({ doc: res.name }) })
  },
  'tpl-add': tplForm(false),
  'tpl-edit': tplForm(true),
  'tpl-import': {
    title: () => '貼上匯入範本', okLabel: '匯入',
    load: async () => ({}),
    back: () => ({ params: {}, view: 'tpl' }), backText: () => '檢核表範本',
    html: () => U.card(U.field('貼上內容', U.textarea('text', { rows: 10, placeholder: '招牌安裝,工程部,點交,前,7\n發票機申請,財務部,試營運,前,30' }), '一行一項，用逗號分開：項目、部門、哪一站、前或後、幾天。可以從試算表整欄貼過來'), 'eng-form'),
    initial: () => ({}),
    missing: (v) => (!v.text ? '還沒貼任何內容' : ''),
    submit: (v) => Store.importTemplate(v.text),
    done: (res) => ({ toast: `匯入了 ${res.n} 項`, params: {}, view: 'tpl' })
  }
};

function todoFields() {
  return U.card(
    U.field('待辦名稱', U.input('text', { placeholder: '例：消防安檢申請' })) +
    U.field('負責部門', U.chips(DEPTS, { name: 'dept' })) +
    U.field('期限', U.input('due', { type: 'date' })), 'eng-form');
}
function todoMissing(v) { return !v.text ? '還沒寫待辦名稱' : !v.dept ? '還沒選負責部門' : !v.due ? '還沒選期限' : ''; }

function tplForm(edit) {
  return {
    title: () => (edit ? '改範本項目' : '加一項範本'), okLabel: '存檔',
    load: async (env) => { const list = await Store.getTemplate(); if (!edit) return { list }; const t = list.find((x) => String(x.i) === String(env.params.i)); return t ? { list, t } : null; },
    back: () => ({ params: {}, view: 'tpl' }), backText: () => '檢核表範本',
    html: () => U.card(
      U.field('項目名稱', U.input('text', { placeholder: '例：招牌安裝' })) +
      U.field('負責部門', U.chips(DEPTS, { name: 'dept' })) +
      U.field('哪一站', U.chips(STATIONS, { name: 'st' })) +
      U.field('前還是後', U.seg([{ v: '前', text: '那一站之前' }, { v: '後', text: '那一站之後' }], '前', 'dir')) +
      U.field('幾天', num('days', '例：7'), '期限＝那一站的預計日往前（或往後）推這麼多天，新專案建立時自動算'), 'eng-form'),
    initial: (env, d) => (edit ? { text: d.t.text, dept: d.t.dept, st: d.t.st, dir: d.t.dir, days: String(d.t.days) } : { dept: DEPTS[0], st: STATIONS[1], dir: '前' }),
    missing: (v) => (!v.text ? '還沒寫項目名稱' : !v.dept ? '還沒選負責部門' : !v.st ? '還沒選哪一站' : v.days === '' || v.days == null ? '還沒填幾天' : ''),
    remove: edit ? { label: '刪掉這個範本項目', ask: '刪掉這個範本項目嗎？之後新建的專案不會再帶這一項（已建好的專案不受影響）。', run: (env) => Store.removeTemplateItem(env.params.i), toast: '刪掉了' } : null,
    submit: (v, env) => Store.saveTemplateItem(edit ? env.params.i : null, { text: v.text, dept: v.dept, st: v.st, dir: v.dir, days: money(v.days) }),
    done: () => ({ toast: '存好了', params: {}, view: 'tpl' })
  };
}

/* ───────────────────────── 整頁表單的外殼 ───────────────────────── */

const keyOf = (env, def) => {
  const u = (env.ctx && env.ctx.user && (env.ctx.user.id || env.ctx.user.name)) || '';
  const p = env.params;
  return [p.form, u, p.id || '', p.i != null ? p.i : '', p.no || '', p.name || '', p.item || ''].join(':');
};
const upMessage = (up) => (up.busy ? '照片上傳中，等一下…' : up.fail ? `第 ${up.failIdx.join('、')} 個沒傳上去：點「重傳這張」，或移除它` : '');

/**
 * 畫一頁表單。回 { html, after(host, env) }；找不到的、沒權限的回一頁說明。
 * after 會把上傳框、草稿、底部存檔列接起來，回傳拆掉用的函式。
 */
export async function page(env) {
  const def = FORMS[env.params.form];
  const back = (b) => U.backRow(E(b.text), C.goAttr(goParams(b)));
  if (!def || !env.v.edit) {
    return { html: back({ text: '回上一頁', params: {} }) + U.empty(def ? '只有工程部可以填這張表' : '找不到這張表單', ''), after: () => () => {} };
  }
  const data = await def.load(env);
  if (data == null) {
    return { html: back({ text: '回上一頁', params: {} }) + U.empty('找不到要改的東西', '可能已經被改掉或作廢了，回上一頁看看'), after: () => () => {} };
  }
  const b = def.back(env, data);
  const html = back({ text: def.backText(env, data), params: b.params, view: b.view })
    + U.pageTitle(E(def.title(env)))
    + `<div class="eng-stack eng-fbody" data-form="${E(env.params.form)}">`
    + `<p class="eng-note eng-draft" hidden>上次沒填完的字幫你留著，接著填就好。</p>`
    + def.html(env, data)
    + (def.remove ? `<div class="eng-end">${U.link(def.remove.label, 'form-remove')}</div>` : '')
    + `<div class="eng-end">${U.link('放棄，不存了', 'form-discard')}</div>`
    + `</div>`
    + U.footerBar('', U.btn(E(def.okLabel), 'form-ok', { kind: 'primary' }));

  const after = (host) => {
    const box = host.querySelector('.eng-fbody');
    const note = host.querySelector('.eng-foot-n');
    const okBtn = host.querySelector('[data-act="form-ok"]');
    const key = keyOf(env, def);
    let busy = false;
    let closed = false;
    const vals = () => U.read(box);
    const miss = () => { const up = Up.status(box); return upMessage(up) || def.missing(vals(), data, up, box, env) || ''; };
    const refresh = () => {
      if (closed) return;
      const m = miss();
      note.classList.remove('is-bad');
      note.textContent = m || def.hint || '';
      okBtn.classList.toggle('btn-primary', !m);
      okBtn.classList.toggle('btn-secondary', !!m);
    };
    const onChange = () => {
      if (closed) return;
      if (def.change) def.change(box, env, data, false);
      Draft.save(key, { values: vals(), uploads: Up.snapshot(box) });
      refresh();
    };

    U.wireForm(box);
    box.querySelectorAll('.eng-up[data-name]').forEach((w) => Up.mount(w, onChange));
    const saved = Draft.load(key);
    if (saved && Draft.hasContent(saved)) {
      U.fill(box, saved.values);
      Up.restore(box, saved.uploads);
      box.querySelector('.eng-draft').hidden = false;
    } else {
      U.fill(box, def.initial(env, data));
    }
    if (def.change) def.change(box, env, data, true);
    refresh();
    box.addEventListener('input', onChange);
    box.addEventListener('change', onChange);
    box.addEventListener('click', (e) => { if (e.target.closest('.eng-chip, .eng-seg-b')) onChange(); });

    const leave = (to) => env.nav(to.params || {}, to.view);
    const onClick = async (e) => {
      const a = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!a || !host.contains(a)) return;
      const act = a.getAttribute('data-act');
      if (act === 'form-ok') {
        e.preventDefault();
        if (busy) return;
        const m = miss();
        if (m) { note.textContent = m; note.classList.add('is-bad'); return; }
        busy = true; okBtn.disabled = true;
        let res;
        try { res = await def.submit(vals(), env, data, Up.status(box)); } catch (_) { res = { ok: false, error: '存不進去，再試一次' }; }
        busy = false; okBtn.disabled = false;
        if (!res || !res.ok) { note.textContent = (res && res.error) || '存不進去，再試一次'; note.classList.add('is-bad'); return; }
        closed = true;
        Draft.clear(key);
        const to = def.done(res, env, data);
        env.toast(to.toast || '存好了', 'ok');
        leave(to.params || to.view ? to : b);
      } else if (act === 'form-discard') {
        e.preventDefault();
        if (!(await env.confirm('不存了嗎？剛填的會全部清掉。'))) return;
        closed = true;
        Draft.clear(key);
        leave(b);
      } else if (act === 'form-remove') {
        e.preventDefault();
        if (!(await env.confirm(def.remove.ask))) return;
        const res = await def.remove.run(env);
        if (!res || !res.ok) { note.textContent = (res && res.error) || '刪不掉，再試一次'; note.classList.add('is-bad'); return; }
        closed = true;
        Draft.clear(key);
        env.toast(def.remove.toast, 'ok');
        leave(b);
      }
    };
    host.addEventListener('click', onClick);
    return () => { closed = true; host.removeEventListener('click', onClick); };
  };
  return { html, after };
}
