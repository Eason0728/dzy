#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""字體大小設定（2026-12-04）：改前改後截圖＋整頁左右捲量測。全程 mock 後端（假帳號假資料），外部網址一律擋掉，零真實資料。

用法：
  python3 fz_shots.py --root <要測的工作樹> --out <輸出資料夾> [--fz 1|2|3] [--widths 1280,390] [--mask-new] [--only home,me]
                      [--pick 390/me-clock,1280/shell-home] [--repeat 5]
    --root       服務哪一份程式（改前＝origin/main 的工作樹、改後＝feat/font-size 的工作樹）；測試工具永遠用本檔旁邊這份
    --fz         先把這個帳號的字體大小設成 2／3 再截圖（改前的程式不認得，等於沒設；不帶＝不設）
    --mask-new   截圖前把新增的字體設定元件（標了 data-fz-ui 的：設定頁那張卡、左下「字體」鈕、手機「我」那一列）整個拿掉，
                 其餘畫面應與改前逐像素相同（標準段比對用）
    --pick       只拍這些畫面（寬/名稱）；--repeat N 每個畫面用全新瀏覽器拍 N 次，存出現最多次的那張
                 （Chrome 偶爾在圓角、邊線差 1～2 個色階，同一份程式連拍也會；取多數才是這個畫面的樣子，不是放寬標準）
  每個畫面存 <out>/<寬>/<名稱>.png，並把每頁的 scrollWidth／視窗寬與「右緣超出視窗的元素」寫進 <out>/metrics.json。
畫面＝首頁／功能／待處理／我（手機）＋每個模組的每個分頁（admin 看得到的全部）。內嵌的子系統（營運系統、佈告欄、貨單、薪酬、調撥）
是另一個網域的頁面，這裡只有空的 iframe 框（外部網址一律擋）；它們的字級由各自的系統驗。
每個畫面都用「全新的瀏覽器程序＋登入狀態」載入，不讓前一個畫面的殘留影響截圖。
"""
import argparse
import datetime
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402
from common import MockBackend, login  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

# 所有模組與分頁（registry 順序）；正本是各 manifest.js
VIEWS = [["users", ["list"]], ["perms", ["map", "ex", "stores", "audit"]], ["audit-stock", ["overview", "fill", "report", "analysis", "my", "stores"]],
         ["audit-ops", ["overview", "fill", "report", "my"]], ["dorm", ["list", "create", "handover"]], ["staff", ["list", "import", "clockmap", "regions"]],
         ["me", ["profile", "unit", "review", "team", "clock", "settings"]], ["bulletin", ["board", "hist", "manage", "new"]],
         ["approvals", ["submit", "mine", "sign", "handle", "all", "thr"]], ["storeops", ["main"]], ["inspection", ["list", "fill", "bank"]],
         ["attendance", ["main"]], ["schedule", ["main"]],
         ["payroll", ["dash", "group", "emp", "cfg", "punch", "att", "bonus", "run", "slip", "export", "attexp", "oplog", "guide"]],
         ["eval", ["fill", "self", "mine", "newbie", "results", "settings"]], ["purchase", ["main"]], ["ai-help", ["pending", "kb", "usage"]],
         ["cashbook", ["rows", "lock", "export", "subjects"]], ["transfer-fin", ["report", "memory", "overview", "cats"]],
         ["pnl", ["dashboard", "pending", "food", "labor", "controllable", "uncontrollable", "revenue", "import", "settings"]],
         ["remit", ["list", "vendors", "accts"]]]

SHELL_DESKTOP = [('home', '#/home')]
SHELL_MOBILE = [('home', '#/home'), ('apps', '#/apps'), ('todo', '#/todo'), ('account', '#/account')]

OVERFLOW_JS = """() => {
  const w = window.innerWidth, out = [];
  const clipped = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o !== 'visible') return true; } return false; };
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '') + (e.dataset && e.dataset.role ? '[' + e.dataset.role + ']' : '');
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.right > w + 1 && !clipped(e) && getComputedStyle(e).position !== 'fixed') out.push(name(e) + '@' + Math.round(r.right));
  }
  return { scrollWidth: document.documentElement.scrollWidth, inner: w, over: out.slice(0, 6), fz: document.documentElement.getAttribute('data-fz') };
}"""

STABILIZE_CSS = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'
BADGE_WAIT = "() => document.querySelector('[data-role=nav-desktop] [data-nav=approvals] .badge') || document.querySelector('[data-role=m-todo-badge]:not([hidden])')"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--fz', default='')
    ap.add_argument('--widths', default='1280,390')
    ap.add_argument('--mask-new', action='store_true')
    ap.add_argument('--only', default='', help='只跑這些模組 id（逗號分隔；shell 頁用 shell）')
    ap.add_argument('--port', type=int, default=9317)
    ap.add_argument('--pick', default='')
    ap.add_argument('--repeat', type=int, default=1)
    args = ap.parse_args()

    common.ROOT = os.path.abspath(os.path.expanduser(args.root))
    httpd, base = common.start_server(args.port)
    only = set(x for x in args.only.split(',') if x)
    pick = set(x for x in args.pick.split(',') if x)
    widths = [int(x) for x in args.widths.split(',') if x]
    os.makedirs(args.out, exist_ok=True)
    metrics = {}
    mock = MockBackend(base)
    errors = []
    if args.fz in ('2', '3'):
        # 字體大小「跟著帳號」：後端回的值為準，所以 mock 也要有這個帳號的設定，光設本機快取會被後端的「沒設過」蓋回標準
        mock.prefs = {'e2e-token-admin': {'alerts_off': [], 'font_size': int(args.fz), 'updated_at': '2026-12-04 10:00:00'}}

    def open_page(browser, vp, state=None):
        ctx = browser.new_context(viewport=vp, device_scale_factor=1, locale='zh-TW', timezone_id='Asia/Taipei', storage_state=state)
        pg = ctx.new_page()
        # 外部網址（嵌入的子系統、字型等）一律擋；mock 的路由後註冊、優先
        pg.route(lambda u: not (u.startswith(base) or u.startswith('data:')), lambda r: r.abort())
        mock.install(pg)
        pg.clock.set_fixed_time(datetime.datetime(2026, 12, 4, 10, 0, 0))
        if args.fz in ('2', '3'):
            pg.add_init_script("try{localStorage.setItem('dzy.fz','%s');localStorage.setItem('dzy.u.u-admin.fz','%s')}catch(e){}" % (args.fz, args.fz))
        pg.add_init_script("document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent=%s;document.head.appendChild(s)})" % json.dumps(STABILIZE_CSS))
        pg.on('pageerror', lambda e: errors.append(str(e)))
        return ctx, pg

    def capture(p, vp, state, h, key):
        """開全新的瀏覽器載入一個畫面，回 PNG 位元組；量測寫進 metrics[key]"""
        browser = p.chromium.launch()
        try:
            ctx, page = open_page(browser, vp, state)
            page.goto(base + '/index.html' + h)
            try:
                page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
            except Exception:
                pass
            # 側邊欄／手機底部的待辦數字是背景算出來的：等它出現再拍（admin 的假資料一定有）
            try:
                page.wait_for_function(BADGE_WAIT, timeout=8000)
            except Exception:
                pass
            page.wait_for_timeout(1500)
            # 圖片懶載入（loading=lazy）的、還沒解碼完的圖：全部改成馬上載、等載完再拍（不然長頁面下半部的圖示會時有時無）
            page.evaluate("() => document.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; })")
            try:
                page.wait_for_function("() => [...document.images].every((i) => i.complete)", timeout=6000)
            except Exception:
                pass
            try:
                page.wait_for_load_state('networkidle', timeout=4000)
            except Exception:
                pass
            if args.mask_new:
                page.evaluate("() => document.querySelectorAll('[data-fz-ui]').forEach((n) => n.remove())")
                page.wait_for_timeout(100)
            metrics[key] = page.evaluate(OVERFLOW_JS)
            # 連拍兩張內容一樣才算畫面穩了；最多再等 8 次
            prev = None
            for _ in range(9):
                cur = page.screenshot(full_page=True, animations='disabled', caret='hide')
                if cur == prev:
                    break
                prev = cur
                page.wait_for_timeout(500)
            if cur != prev:
                metrics[key]['unstable'] = True
            return cur
        finally:
            browser.close()

    with sync_playwright() as p:
        for w in widths:
            outdir = os.path.join(args.out, str(w))
            os.makedirs(outdir, exist_ok=True)
            vp = {'width': w, 'height': 1500 if w >= 800 else 2400}
            # 先登入一次，把登入狀態（token）存下來；之後每個畫面都開全新的瀏覽器程序帶著登入狀態載入
            browser = p.chromium.launch()
            ctx, page = open_page(browser, vp)
            login(page, base, 'admin')
            page.wait_for_timeout(1500)
            state = ctx.storage_state()
            browser.close()
            pages = [('shell-' + n, h) for n, h in (SHELL_MOBILE if w <= 860 else SHELL_DESKTOP)]
            if only and 'shell' not in only:
                pages = []
            for mid, views in VIEWS:
                if only and mid not in only:
                    continue
                for v in views:
                    pages.append(('%s-%s' % (mid, v), '#/%s/%s' % (mid, v)))
            if pick:
                pages = [(n, h) for n, h in pages if '%d/%s' % (w, n) in pick]
            for name, h in pages:
                key = '%d/%s' % (w, name)
                shots = [capture(p, vp, state, h, key) for _ in range(max(1, args.repeat))]
                modal = max(set(shots), key=lambda x: (shots.count(x), -shots.index(x)))
                open(os.path.join(outdir, name + '.png'), 'wb').write(modal)
                if args.repeat > 1:
                    metrics[key]['distinct_captures'] = len(set(shots))
            metrics['%d/_pageerrors' % w] = errors[:10]
            metrics['%d/_leaked' % w] = mock.leaked[:10]
    json.dump(metrics, open(os.path.join(args.out, 'metrics.json'), 'w'), ensure_ascii=False, indent=1)
    bad = [(k, v['scrollWidth'], v['inner'], v['over']) for k, v in metrics.items() if isinstance(v, dict) and 'scrollWidth' in v and v['scrollWidth'] > v['inner']]
    print('完成：%d 張；整頁左右捲（scrollWidth > 視窗寬）%d 張' % (sum(1 for k in metrics if isinstance(metrics[k], dict) and 'scrollWidth' in metrics[k]), len(bad)))
    for b in bad:
        print('  橫向捲動：', b)
    httpd.shutdown()


if __name__ == '__main__':
    main()
