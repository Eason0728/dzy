/**
 * platform/home-today.js — 新外觀首頁「今天要處理的事」的純資料函式（2026-12-15 首頁改版，Eason 看過原型）。
 *
 * 只放不碰 DOM 的部分，node 測試可以直接 import（test/home-today.test.mjs）：
 *   - 提醒項目選填的 sub（副標）與 tags（小標籤）清洗
 *   - 一個功能的提醒結果 → 這張卡片的狀態（讀取中／讀不到／有待辦／都處理好了）與要畫的行
 *   - 篩選（全部／已逾期／今天／這週）的件數與哪些行要顯示
 *   - 依側邊欄部門順序分段、首頁日期字串
 * 畫面（卡片、右欄、篩選鈕）在 platform/shell.js，樣式在 platform/css/ui-new.css。
 */
'use strict';

/** 一張卡片內、也是「全部」清單內的行順序 */
export const ROW_GROUP_ORDER = ['overdue', 'today', 'week', 'info'];

/** 篩選鈕：全部／已逾期／今天／這週。「提醒」（info）只出現在「全部」 */
export const HOME_SEGS = [
  { id: 'all', name: '全部' },
  { id: 'overdue', name: '已逾期', hot: true },
  { id: 'today', name: '今天' },
  { id: 'week', name: '這週' }
];

export const SUB_MAX = 60;
export const TAGS_MAX = 12;
export const TAG_MAX_CHARS = 10;

/** alerts() 項目的 sub：非空字串才收，前後空白去掉，過長截斷加「…」；其他（含非字串）當沒給 */
export function cleanSub(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s) return '';
  return s.length > SUB_MAX ? `${s.slice(0, SUB_MAX - 1)}…` : s;
}

/** alerts() 項目的 tags：字串陣列，每個去前後空白、空的丟掉、過長截斷加「…」，最多 TAGS_MAX 個；不是陣列回 [] */
export function cleanTags(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const t of v) {
    if (typeof t !== 'string') continue;
    const s = t.trim();
    if (!s) continue;
    out.push(s.length > TAG_MAX_CHARS ? `${s.slice(0, TAG_MAX_CHARS - 1)}…` : s);
    if (out.length >= TAGS_MAX) break;
  }
  return out;
}

/** 殼要放進 cleanAlerts 結果的選填欄位：沒給（或清洗後是空的）就不帶，跟以前的形狀完全一樣 */
export function cleanSubTags(it) {
  const out = {};
  const sub = cleanSub(it && it.sub);
  if (sub) out.sub = sub;
  const tags = cleanTags(it && it.tags);
  if (tags.length) out.tags = tags;
  return out;
}

/**
 * 殼寫進 alertCache 的一筆（loadHomeGroup 讀完一個功能後）。failed 是舊外觀與「待處理」頁一直在用的欄位（意義不變：alerts() 逾時、拋錯＝讀不到），
 * badgeFailed 另外記一種：這個功能沒有（或這次沒回）alerts()、只靠 badge()，而 badge() 逾時或拋錯——這時不知道有沒有待辦，
 * 不能放進「都處理好了」，要進「暫時讀不到」（2026-12-16）。舊外觀只在空清單那句看 badgeFailed（不寫「沒有事」，2026-12-24），其他畫面維持原樣。
 * badge() 正常回 null／0＝真的沒有待辦，不是失敗。
 * @param {{hasAlerts:boolean, cleaned:(object[]|undefined|null), badgeFailed:boolean, value:(number|null)}} r
 *   cleaned：cleanAlerts 結果（undefined＝alerts() 回的不是陣列＝讀不到；null＝沒有跑 alerts）
 */
export function cacheEntry(r) {
  const alertsBad = !!r.hasAlerts && r.cleaned === undefined;
  return {
    items: r.cleaned === undefined ? null : r.cleaned,
    badge: r.value,
    failed: alertsBad,
    badgeFailed: !r.hasAlerts && !!r.badgeFailed
  };
}

/**
 * 一個功能的提醒結果（殼的 alertCache 一筆；沒有＝還在讀取）→ 這張卡片要怎麼畫。
 *   state：'loading' 讀取中｜'failed' 讀不到｜'rows' 有待辦（rows 有行）｜'done' 都處理好了
 *   rows：[{ level, group, text, sub, tags, item }]，依已逾期→今天→這週→提醒排（同段維持模組給的順序）；
 *         item＝模組 alerts() 那一項（算連結用），沒實作 alerts() 只有 badge 數字時是 null。
 * 規則同殼的 collectTodos（件數一定對得起來）：有 items 就用 items；沒有 items 但 badge>0 算一行「N 件待處理」。
 * @param {object|undefined} c alertCache 的一筆 { items, badge, failed, muted }
 * @param {(item:object)=>string} groupOf 提醒項目 → 段 id（platform/todo.js groupOf，含今天的日期）
 */
export function cardState(c, groupOf) {
  if (!c) return { state: 'loading', rows: [], muted: false };
  if (c.failed || c.badgeFailed) return { state: 'failed', rows: [], muted: false };
  let rows = [];
  if (Array.isArray(c.items)) {
    rows = c.items.map((it) => ({
      level: it.level,
      group: groupOf(it),
      text: it.text,
      sub: typeof it.sub === 'string' ? it.sub : '',
      tags: Array.isArray(it.tags) ? it.tags : [],
      item: it
    }));
  } else if (typeof c.badge === 'number' && c.badge > 0) {
    rows = [{ level: 'warn', group: 'week', text: `${c.badge} 件待處理`, sub: '', tags: [], item: null }];
  }
  rows = rows
    .map((r, i) => ({ r, i, k: ROW_GROUP_ORDER.indexOf(r.group) }))
    .sort((a, b) => (a.k - b.k) || (a.i - b.i))
    .map((x) => x.r);
  return { state: rows.length ? 'rows' : 'done', rows, muted: !!c.muted };
}

/**
 * 手機「都處理好了 N 個功能」那一行的字：N 不算提醒已關閉的功能（它們不是「處理好了」，是不看）；展開後它們照樣列出、標「提醒已關閉」。
 * 全部都是關掉提醒的就改寫「提醒已關閉 M 個功能」，不寫「0 個功能」。
 * @param {{state:string, muted:boolean}[]} doneStates 右欄「都處理好了」那一塊的各功能（state 都是 done）
 */
export function doneBarText(doneStates) {
  const muted = doneStates.filter((x) => x.muted).length;
  const n = doneStates.length - muted;
  return n > 0 || !muted ? `都處理好了 ${n} 個功能` : `提醒已關閉 ${muted} 個功能`;
}

const EMPTY_TEXTS = {   // [全部讀得到, 有功能讀不到]
  all: ['目前沒有你要處理的事', '有功能暫時讀不到，其他沒有你要處理的事'],
  segment: ['這一段沒有要處理的事', '有功能暫時讀不到，這一段其他沒有要處理的事'],
  today: ['今天沒有要緊的事', '有功能暫時讀不到，今天其他沒有要緊的事']
};

/**
 * 清單上一行待辦都沒有時要寫的那句話（首頁與「待處理」共用，2026-12-24）：有功能讀不到就不能照樣寫「沒有事」、
 * 更不能是綠色，否則跟下面的失敗卡矛盾。loading 為真＝照舊「讀取中…」。
 * @param {{loading:boolean, failed:boolean, scope:('all'|'segment'|'today')}} r
 *   scope：all 整份清單｜segment 首頁篩選的某一段（本來就不是綠色）｜today 這週還有、今天沒有
 * @returns {{text:string, ok:boolean}} ok＝套綠色樣式
 */
export function emptyState(r) {
  if (r.loading) return { text: '讀取中…', ok: false };
  const [normal, unread] = EMPTY_TEXTS[r.scope];
  return { text: r.failed ? unread : normal, ok: !r.failed && r.scope !== 'segment' };
}

/** 各段件數（件數＝清單上的行數）；all 含「提醒」，已逾期／今天／這週各自只數那一段 */
export function segCounts(rows) {
  const n = { all: 0, overdue: 0, today: 0, week: 0 };
  for (const r of rows) {
    n.all++;
    if (Object.prototype.hasOwnProperty.call(n, r.group)) n[r.group]++;
  }
  return n;
}

/** 「提醒」只算在「全部」裡 → 三段加起來不等於全部時，鈕旁寫明差的是什麼；沒差回空字串 */
export function segNote(counts) {
  const n = counts.all - counts.overdue - counts.today - counts.week;
  return n > 0 ? `「全部」另含提醒 ${n} 件` : '';
}

/** 這一行在目前的篩選下要不要顯示 */
export function rowShown(group, seg) {
  return seg === 'all' || !seg || group === seg;
}

/**
 * 依側邊欄的順序分段：先是沒掛部門的功能（側邊欄「首頁」下面那幾個），再是 DEPARTMENTS 的順序；
 * 掛了不認得的部門代號的功能放最後一段「其他」。沒有功能的段不出現。功能的順序照 mods 原本的順序（＝側邊欄順序）。
 * @returns {{id:string,name:string,mods:object[]}[]}
 */
export function homeSections(mods, departments, sharedName) {
  const out = [];
  const shared = mods.filter((m) => !m.dept);
  if (shared.length) out.push({ id: '_shared', name: sharedName || '共用功能', mods: shared });
  const known = new Set();
  for (const d of departments) {
    known.add(d.id);
    const ms = mods.filter((m) => m.dept === d.id);
    if (ms.length) out.push({ id: d.id, name: d.name, mods: ms });
  }
  const other = mods.filter((m) => m.dept && !known.has(m.dept));
  if (other.length) out.push({ id: '_other', name: '其他', mods: other });
  return out;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 台北時間的「12/15（一）」 */
export function homeDateText(now) {
  const t = (now instanceof Date ? now.getTime() : Date.now()) + 8 * 3600 * 1000;
  const d = new Date(t);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）`;
}

/**
 * 「姓名・職稱」：兩邊先去頭尾空白；沒有的略過；名字和角色名稱一樣（例：系統管理者・系統管理者）只留一個。
 * 殼頁首副標與首頁頁首共用（DZY-1222）。
 */
export function nameRoleText(name, role) {
  const n = String(name == null ? '' : name).trim();
  const r = String(role == null ? '' : role).trim();
  if (n && r && n === r) return n;
  return [n, r].filter(Boolean).join('・');
}

/** 標題下面那一行：「姓名・職稱　12/15（一）」；沒有姓名／職稱就略過那一段 */
export function homeWhoText(name, role, now) {
  const who = nameRoleText(name, role);
  return [who, homeDateText(now)].filter(Boolean).join('　');
}

/** 手機首頁最上面那一行：「12 月 23 日 星期三」（台北） */
export function homeDateLong(now) {
  const d = new Date((now instanceof Date ? now.getTime() : Date.now()) + 8 * 3600 * 1000);
  return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日 星期${WEEKDAYS[d.getUTCDay()]}`;
}

/**
 * 手機首頁第一句與下面小字（2026-12-23 手機版 A 版）。讀取中、讀不到都照實說，不可以當成 0 件。
 * @param {{total:number, overdue:number, today:number, loading:number, failed:number}} c
 *   total＝合併後的行數（不含「提醒」）；loading／failed＝還沒回來／讀不到的功能數
 * @returns {{title:string, sub:string}}
 */
export function homeHeadline(c) {
  const wait = c.loading ? `還有 ${c.loading} 個功能讀取中` : '';
  const bad = c.failed ? `${c.failed} 個功能暫時讀不到` : '';
  if (!c.total) {
    // 這句跟電腦版首頁、「待處理」頁同一份判斷與文字（emptyState）：還在讀或有功能讀不到就不能寫「沒有事」
    const { text: title } = emptyState({ loading: !!c.loading, failed: !!c.failed, scope: 'all' });
    if (c.loading) return { title, sub: '正在看有沒有你要處理的事' };
    // 上面那句已經講了讀不到，小字不再重複
    if (c.failed) return { title, sub: `${c.failed} 個功能沒列進來，下面可以再讀一次` };
    return { title, sub: '有新的事會列在這裡' };
  }
  const parts = [c.overdue ? `${c.overdue} 件已逾期` : '', c.today ? `${c.today} 件今天要完成` : ''].filter(Boolean);
  return { title: `還有 ${c.total} 件事要處理`, sub: [parts.length ? parts.join('，') : '沒有逾期，這週內完成就好', wait, bad].filter(Boolean).join('；') };
}
