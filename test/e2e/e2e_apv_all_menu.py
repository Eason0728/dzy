#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""表單簽核「全部單據」每列「⋯」選單的位置檢查（2026-12-23：字體特大時最後一列選單最下面一項被切掉）。全程 mock、假名、擋外網。

跑法：python3 test/e2e/e2e_apv_all_menu.py [埠] [--shots <輸出資料夾>]
  視窗 1384x900／1024x600／390x844／375x667／320x568 × 字體標準／特大 × 資料量 1 列／剛好一頁滿／很多列要捲動
  逐列展開選單，對選單每個項目驗：整個都在可視範圍內（左右在視窗內、下緣不超過視窗底與手機底部分頁列）、
  中心點與四個邊上的點用 elementFromPoint 都點得到該項目（不被容器切、不被別的東西蓋）。
  手機寬度（<= 860px）清單不顯示「⋯」（動作在整頁明細底部），這裡改驗：每列沒有可見的「⋯」，開最後一列後底部的改派／作廢鈕完整可點。
  「剛好一頁滿」＝先量出視窗放得下的最多列數 k（最後一列下緣剛好在視窗內），測 k 與 k+1 兩種。
  --shots：另外在特大字體、最後一列展開選單時拍圖（1384 與 390）。
輸出最後一行「檢查 N 項、FAIL M」；M>0 結束碼 1。
"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shots_apv_ui as S
from common import start_server
from playwright.sync_api import sync_playwright

SIZES = [(1384, 900), (1024, 600), (390, 844), (375, 667), (320, 568)]
FZS = [1, 3]
TOTAL_ROWS = 40


class ManyM(S.M):
    """全部單據：N 筆都是「簽核中、admin 能改派能作廢」的假單"""

    def __init__(self, base, n):
        super().__init__(base)
        st = self.apv_state
        tpl = [f for f in st['forms'] if f['id'] == 'APV-261220-102'][0]
        forms, ev = [], {}
        for i in range(n):
            f = copy.deepcopy(tpl)
            f['id'] = 'APV-261201-%03d' % (i + 1)
            f['body']['desc'] = '示範單據第 %d 筆' % (i + 1)
            f['created_at'] = tpl['created_at'] - i * 60000
            f['updated_at'] = f['created_at']
            f['files'] = []
            forms.append(f)
            ev[f['id']] = [{'at': f['created_at'], 'rev': 1, 'actor': {'emp': f['sender']['emp'], 'name': f['sender']['name']}, 'action': 'submit', 'note': ''}]
        st['forms'], st['events'] = forms, ev


JS_CHECK = r'''([menuSel, useTabs]) => {
  const m = document.querySelector(menuSel);
  if (!m) return {err: 'no-menu'};
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  let bottom = vh;
  const tabs = useTabs ? document.querySelector('.m-tabs') : null;   // 手機整頁明細蓋在分頁列上面，不用扣
  if (tabs) { const cs = getComputedStyle(tabs); const r = tabs.getBoundingClientRect(); if (cs.display !== 'none' && cs.position === 'fixed' && r.height > 0 && r.top > vh / 3) bottom = Math.min(bottom, r.top); }
  const out = [];
  m.querySelectorAll('button').forEach((b) => {
    const r = b.getBoundingClientRect();
    const label = b.textContent.trim();
    const bad = [];
    if (r.width < 20 || r.height < 20) bad.push('size ' + Math.round(r.width) + 'x' + Math.round(r.height));
    if (r.left < -0.5 || r.right > vw + 0.5) bad.push('x-out ' + Math.round(r.left) + '..' + Math.round(r.right) + ' vw=' + vw);
    if (r.top < -0.5) bad.push('top-out ' + Math.round(r.top));
    if (r.bottom > bottom + 0.5) bad.push('bottom-out ' + Math.round(r.bottom) + ' usable=' + Math.round(bottom));
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;   // 避開圓角：中心、上下邊中點、左右邊中點（各往內 2px）
    const pts = [[cx, cy], [cx, r.top + 2], [cx, r.bottom - 2], [r.left + 2, cy], [r.right - 2, cy], [r.left + 12, r.bottom - 2]];
    pts.forEach(([x, y], i) => {
      const e = document.elementFromPoint(x, y);
      if (!e || !(e === b || b.contains(e))) bad.push('hit' + i + '=' + (e ? (e.tagName + '.' + (e.className || '').toString().slice(0, 24)) : 'null'));
    });
    out.push({label, bad, bottom: Math.round(r.bottom), act: b.getAttribute('data-act')});
  });
  return {items: out};
}'''

COUNT = {'n': 0, 'fail': 0}


def rec(ok, label):
    COUNT['n'] += 1
    if not ok:
        COUNT['fail'] += 1
        print('FAIL  ' + label)
    return ok


def make(browser, base, w, h, fz, n):
    ext = []
    ctx = browser.new_context(viewport={'width': w, 'height': h})
    page = ctx.new_page()
    page.route(S.EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
    mock = ManyM(base, n)
    mock.install(page)
    S.login(page, base, 'admin', '?ui=new')
    page.goto(base + '/index.html?ui=new#/approvals/all')
    page.wait_for_selector(S.ready('all'), timeout=15000)
    S.wait_rows(page, 'all', min(n, 1))
    page.evaluate("v => document.documentElement.setAttribute('data-fz', String(v))", fz)
    page.wait_for_timeout(300)
    S.hide_toasts(page)
    return ctx, page, mock, ext


def hide_after(page, k):
    """只留前 k 列（其餘 display:none）：用來量出「剛好一頁滿」的列數與模擬資料量"""
    page.evaluate("k => document.querySelectorAll('.apl-root [data-role=\"apv-card\"]').forEach((r, i) => { r.style.display = i < k ? '' : 'none'; })", k)
    page.wait_for_timeout(80)


def fit_count(page):
    """視窗放得下的最多列數：最後一列下緣仍在視窗內（可用下緣已扣手機底部分頁列）"""
    total = page.locator('.apl-root [data-role="apv-card"]').count()
    best = 1
    for k in range(1, total + 1):
        hide_after(page, k)
        page.evaluate('window.scrollTo(0, 0)')
        b = page.evaluate("() => { const rs = [...document.querySelectorAll('.apl-root [data-role=\"apv-card\"]')].filter((r) => r.style.display !== 'none'); return rs[rs.length - 1].getBoundingClientRect().bottom; }")
        if b <= page.evaluate('window.innerHeight') - 8:
            best = k
        else:
            break
    return best


def check_rows(page, tag, shot=None):
    """逐列展開選單並驗每個項目。回傳這個情境檢查了幾列"""
    vis = page.locator('.apl-root [data-role="apv-card"]:visible')
    n = vis.count()
    for i in range(n):
        row = vis.nth(i)
        row.scroll_into_view_if_needed()
        page.evaluate('window.scrollBy(0, 0)')
        btn = row.locator('[data-act="menu"]')
        btn.click()
        page.wait_for_selector('[data-role="apv-menu"]', timeout=3000)
        page.wait_for_timeout(60)
        r = page.evaluate(JS_CHECK, ['[data-role="apv-menu"]', True])
        if r.get('err') or not r['items']:
            rec(False, '%s 第 %d 列：沒有選單項目 %s' % (tag, i + 1, r))
        else:
            acts = [x['act'] for x in r['items']]
            rec('void' in acts and 'reassign' in acts, '%s 第 %d 列：選單要有 reassign 與 void，實際 %s' % (tag, i + 1, acts))
            for it in r['items']:
                rec(not it['bad'], '%s 第 %d 列「%s」：%s' % (tag, i + 1, it['label'], '; '.join(it['bad'])))
        if shot and i == n - 1:
            shot()
        page.keyboard.press('Escape')
        page.wait_for_timeout(40)
    return n


def check_mobile(page, tag, shot=None):
    """手機寬度：清單不顯示「⋯」；開最後一列後底部動作列（改派／作廢）完整可點"""
    rec(page.locator('.apl-root [data-role="apv-card"] [data-act="menu"]:visible').count() == 0, '%s 手機清單不該有可見的「⋯」' % tag)
    last = page.locator('.apl-root [data-role="apv-card"]:visible').last
    last.scroll_into_view_if_needed()
    last.click()
    page.wait_for_selector('[data-role="apv-panel"][data-open="1"] [data-role="detail-body"]', timeout=8000)
    page.wait_for_timeout(250)
    r = page.evaluate(JS_CHECK.replace('m.querySelectorAll(\'button\')', 'm.querySelectorAll(\'button:not([hidden])\')'), ['[data-role="apv-panel"][data-open="1"] [data-role="apv-foot"]', False])
    if r.get('err'):
        rec(False, '%s 手機整頁明細找不到底部動作列' % tag)
    else:
        seen = [it for it in r['items'] if it['act'] in ('reassign', 'void')]
        rec(len(seen) == 2, '%s 手機底部動作列要有改派與作廢，實際 %s' % (tag, [i['act'] for i in r['items']]))
        for it in seen:
            rec(not it['bad'], '%s 手機底部「%s」：%s' % (tag, it['label'], '; '.join(it['bad'])))
    if shot:
        shot()
    S.close_panel(page)
    return 1


def main():
    args = [a for a in sys.argv[1:]]
    out = None
    if '--shots' in args:
        i = args.index('--shots')
        out = args[i + 1]
        del args[i:i + 2]
        os.makedirs(out, exist_ok=True)
    port = int(args[0]) if args else 9341
    httpd, base = start_server(port)
    ext_all = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for (w, h) in SIZES:
            for fz in FZS:
                ctx, page, mock, ext = make(browser, base, w, h, fz, TOTAL_ROWS)
                mobile = w <= 860
                k = fit_count(page)
                scen = [('1列', 1), ('剛好一頁滿(%d列)' % k, k), ('一頁多一列(%d列)' % (k + 1), k + 1), ('很多列(%d列)' % TOTAL_ROWS, TOTAL_ROWS)]
                for name, cnt in scen:
                    tag = '%dx%d fz%d %s' % (w, h, fz, name)
                    hide_after(page, cnt)
                    page.evaluate('window.scrollTo(0, 0)')
                    shot = None
                    if out and fz == 3 and w in (1384, 390) and cnt == TOTAL_ROWS:
                        def shot(w=w):
                            page.wait_for_timeout(150)
                            page.screenshot(path=os.path.join(out, '%s_特大_最後一列選單_%d.png' % (os.environ.get('SHOT_PREFIX', '修正後'), w)))
                    if mobile:
                        check_mobile(page, tag, shot)
                    else:
                        check_rows(page, tag, shot)
                    print('done  ' + tag)
                    sys.stdout.flush()
                ext_all += ext
                ctx.close()
        browser.close()
    httpd.shutdown()
    rec(not ext_all, '有外網請求：%s' % ext_all)
    print('檢查 %d 項、FAIL %d' % (COUNT['n'], COUNT['fail']))
    sys.exit(1 if COUNT['fail'] else 0)


if __name__ == '__main__':
    main()
