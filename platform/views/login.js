/**
 * platform/views/login.js — 登入頁
 *
 * 正本規格：docs/spec.md §4.10（ctx.ui 簽章）、§6.1（開機流程 step 2：
 * auth.restore() 失敗就顯示這頁）、任務指示第 4 點（帳密欄、送出鈕、錯誤訊息區；
 * 前端節流是體驗，不是安全——真正的安全鎖在後端，5 次鎖 15 分鐘）。
 *
 * 匯出 render(el, app)：
 * - el：要畫進去的容器 DOM 節點（由呼叫方，預期是 shell.js，決定放在哪）。
 * - app：選填。登入成功時，若 app.onSuccess 是函式就呼叫一次（不帶參數；
 *   最新身分請呼叫方自己用 auth.getUser() 拿），讓呼叫方接手 spec §6.1
 *   step 3 起的開機流程（載入模組清單、畫首頁）。本檔不強求呼叫方一定要
 *   提供這個欄位——沒有就只是把畫面留在「登入成功」的狀態，不硬接手。
 * - 回傳一個 unmount 函式，清掉節流用的計時器（呼叫方可選擇要不要用）。
 *
 * 安全規則（任務指示第 4 點，逐條對應）：
 * - 密碼欄一律 type="password"、autocomplete="current-password"。
 * - 密碼只活在 submit handler 的區域變數：讀出 input.value → 直接交給
 *   auth.login() → 函式結束就沒有任何地方留著它的副本。絕不 console.log、
 *   絕不放進網址查詢字串（送出一律走 auth.js 內的 POST body）、絕不寫進
 *   localStorage／sessionStorage。
 * - 失敗時清空密碼欄，不讓密碼留在畫面上等下一次意外送出。
 *
 * 樣式一律用 platform/css/components.css 既有 class，不內嵌樣式、不新增色碼
 * ——錯誤訊息區借用既有的 .toast.toast-danger 樣式（危險色的輕量卡片），
 * 不是走 toast 的浮動堆疊機制，只是重用同一組既有 class。
 *
 * ui.js 是另一個任務同時在做的檔案，這裡照 spec §4.10 的簽章直接 import 使用
 * （loading／toast 兩個函式），不因為它可能還沒完成就自己刻一份 loading/toast。
 */

import { login, getUser } from '../auth.js';
import { loading, toast } from '../ui.js';
import { esc } from '../fmt.js';
import { renderClaim } from './claim.js';
import { renderForgot } from './forgot.js';
import { renderApply } from './apply.js';
import { renderApplyStatus } from './apply-status.js';
import { lineLoginLinks } from './line-auth.js';

/** 連續失敗幾次後，前端先擋一段冷卻時間才讓使用者再送出（純體驗節流，見檔頭說明） */
// Eason 2026-08-14 指定：連續輸入錯誤三次之後才擋。與後端 Auth.gs 的
// AUTH_LOGIN_FAIL_LIMIT 必須一致，兩邊不同會出現「畫面還讓你按、後端已經鎖了」的錯亂。
const THROTTLE_AFTER_FAILURES = 3;
const THROTTLE_COOLDOWN_SEC = 30;

/**
 * 三個品牌的照片，每次載入隨機挑一個（Eason 2026-08-14 指定「三種背景隨機使用」）。
 * 背景（模糊）與卡片左半（清晰）用同一張——隨機才有意義，不是兩張不相干的圖並置。
 */
const HERO_BRANDS = [
  { key: 'mala', name: '麻的小辛辣', sub: '麻辣干鍋' },
  { key: 'mzt', name: '墨竹亭燃麵本家', sub: '燃麵・茶飲' },
  { key: 'yakiniku', name: '一悟燒肉', sub: 'YIWU YAKINIKU' }
];

function pickHero() {
  return HERO_BRANDS[Math.floor(Math.random() * HERO_BRANDS.length)];
}

/**
 * 登入前畫面（登入／第一次使用／忘記密碼／新進同仁申請／查申請進度）共用同一個背景版型，由網址 hash 決定顯示哪一個
 * （#/claim、#/forgot、#/apply、#/apply-status；docs/personnel/spec.md §7.1、docs/self-apply）。重新整理會停在原畫面。
 * shell.js 的 hashchange 監聽在未登入時一律不處理，所以這裡自己聽 hashchange。
 */
let hashListener = null;
export function render(el, app) {
  if (hashListener) window.removeEventListener('hashchange', hashListener);
  hashListener = () => {
    if (getUser()) return; // 已經登入：交給 shell
    renderMode(el, app);
  };
  window.addEventListener('hashchange', hashListener);
  return renderMode(el, app);
}

function currentMode() {
  const h = String(window.location.hash || '');
  if (h.startsWith('#/claim')) return 'claim';
  if (h.startsWith('#/forgot')) return 'forgot';
  // 新進同仁自行申請（2026-11-06，docs/self-apply）：先比 apply-status 再比 apply
  if (h.startsWith('#/apply-status')) return 'apply-status';
  if (h.startsWith('#/apply')) return 'apply';
  return 'login';
}

function renderMode(el, app) {
  const mode = currentMode();
  if (mode === 'login') return renderLoginForm(el, app);
  const hero = pickHero();
  el.innerHTML = `
    <div class="login-bg" data-hero="${esc(hero.key)}">
      <div class="login-blur" aria-hidden="true"></div>
      <div class="login-card"><div class="login-card-form"><div class="card" data-role="pre-login"></div></div></div>
    </div>`;
  const card = el.querySelector('[data-role="pre-login"]');
  const done = () => {
    // 清掉 #/claim 再交給 shell（replaceState 不會觸發 hashchange，避免 shell 把 claim 當模組找）
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { /* ignore */ }
    if (app && typeof app.onSuccess === 'function') app.onSuccess();
  };
  const back = (empNo) => {
    window.location.hash = '';
    if (empNo) setTimeout(() => { const u = el.querySelector('#login-username'); if (u) u.value = empNo; }, 0);
  };
  if (mode === 'claim') renderClaim(card, { onSuccess: done, onBack: back });
  else if (mode === 'apply') renderApply(card, { onBack: back });
  else if (mode === 'apply-status') renderApplyStatus(card, { onBack: back });
  else renderForgot(card, { onDone: back, onBack: back });
  return function unmount() {};
}

/** 「用 LINE 重設密碼」連結（platform/config.js 的 LINE_LIFF_ID 空＝不顯示；網址只含公開的 LIFF ID） */
function lineLinksHtml() {
  const links = lineLoginLinks();
  if (!links.length) return '';
  return `<span data-role="line-links">${links.map((l) =>
    `<a href="${esc(l.href)}" data-role="line-${esc(l.mode)}">${esc(l.label)}</a>`).join('')}</span>`;
}

function renderLoginForm(el, app) {
  const hero = pickHero();
  el.innerHTML = `
    <div class="login-bg" data-hero="${esc(hero.key)}">
      <div class="login-blur" aria-hidden="true"></div>
      <!-- 單一登入框（Eason 2026-08-17 三改：透明毛玻璃、避開照片中間食材、
           配色跟著背景照片走——見 components.css 的 [data-hero] 主題）。
           標題字樣是 Eason 指定的「鼎兆元餐飲集團｜管理系統」（2026-10-26 由「鼎兆元集團」改），**刻意不用 APP_NAME**
           （那是「鼎兆元餐飲集團｜管理系統」，登入框上要短一點的版本），
           所以這裡是字面字串，不是打錯。 -->
      <div class="login-card">
        <div class="login-card-form">
      <div class="card">
        <h1 class="card-title"><span class="nowrap">鼎兆元餐飲集團<span class="sep">｜</span></span><span class="nowrap">管理系統</span></h1>
        <div class="toast toast-danger" data-role="error" hidden></div>
        <form data-role="form" class="stack" novalidate>
          <div class="field">
            <label class="field-label" for="login-username">帳號</label>
            <input class="input" id="login-username" name="username" type="text"
                   placeholder="DZY 編號"
                   autocomplete="username" autocapitalize="off" autocorrect="off" required>
          </div>
          <div class="field">
            <label class="field-label" for="login-password">密碼</label>
            <input class="input" id="login-password" name="password" type="password"
                   autocomplete="current-password" required>
          </div>
          <button class="btn btn-primary btn-block" type="submit" data-role="submit">登入</button>
          <p class="field-hint" data-role="hint"></p>
        </form>
        <div class="login-links">
          <a href="#/claim" data-role="to-claim">第一次使用</a>
          ${lineLinksHtml()}
        </div>
      </div>
        </div>
      </div>
    </div>
  `;

  const form = el.querySelector('[data-role="form"]');
  const usernameInput = el.querySelector('#login-username');
  const passwordInput = el.querySelector('#login-password');
  const errorBox = el.querySelector('[data-role="error"]');
  const submitBtn = el.querySelector('[data-role="submit"]');
  const hint = el.querySelector('[data-role="hint"]');

  let failureCount = 0;
  let cooldownTimer = null;

  function showError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  function setBusy(busy) {
    submitBtn.disabled = busy;
    usernameInput.disabled = busy;
    passwordInput.disabled = busy;
    // 登入天生要等好幾秒（後端跑一萬次雜湊，見 auth.js 的說明）。按鈕不改字的話，
    // 使用者會以為沒反應而重複按——Eason 在手機上就是先遇到「像當掉」才看到逾時。
    submitBtn.textContent = busy ? '登入中，請稍候…' : '登入';
  }

  /** 純體驗節流：擋使用者手殘連點，不是安全機制（安全機制在後端） */
  function startCooldown(seconds) {
    let remain = seconds;
    submitBtn.disabled = true;
    const tick = () => {
      if (remain <= 0) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
        submitBtn.disabled = false;
        hint.textContent = '';
        failureCount = 0;
        return;
      }
      hint.textContent = `嘗試次數過多，請等 ${remain} 秒再試一次`;
      remain -= 1;
    };
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (cooldownTimer) return; // 冷卻中不受理送出

    const username = usernameInput.value.trim();
    const password = passwordInput.value; // 只在這個區域變數活一下，交給 auth.login() 後就沒了

    showError('');

    if (!username || !password) {
      showError('請輸入帳號與密碼');
      return;
    }

    setBusy(true);
    loading(true);
    let res;
    try {
      res = await login(username, password);
    } finally {
      loading(false);
      setBusy(false);
    }

    if (!res || res.ok !== true) {
      failureCount += 1;
      showError((res && res.error) || '登入失敗，請再試一次');
      passwordInput.value = ''; // 失敗就清掉密碼欄，不留在畫面上
      passwordInput.focus();

      if (failureCount >= THROTTLE_AFTER_FAILURES) {
        startCooldown(THROTTLE_COOLDOWN_SEC);
      }
      return;
    }

    failureCount = 0;
    showError('');
    passwordInput.value = '';
    toast('登入成功', 'ok');

    if (app && typeof app.onSuccess === 'function') {
      app.onSuccess();
    }
  });

  return function unmount() {
    if (cooldownTimer) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
  };
}
