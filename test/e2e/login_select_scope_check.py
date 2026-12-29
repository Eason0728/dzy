#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""登入前下拉選單改樣式的「範圍」檢查（2026-12-25）：登入後畫面的 select 計算樣式不能變。

登入前卡片的下拉選單（.login-card select.input）改成自己畫箭頭、自己撐高之後，要確認沒有波及登入後的畫面。
這支腳本用假資料（全是虛構姓名、假帳號、全程 mock、只綁 127.0.0.1）開兩個登入後畫面，各抓一個 select 的計算樣式：
  ① 同仁名單（#/staff/list）篩選的 #stf-other
  ② 表單簽核「送單」頁（個人代墊）的類別下拉 #f-cat（class=input，吃的是全域 select.input 規則，最容易被波及）

用法：
  python3 test/e2e/login_select_scope_check.py run <程式樹目錄> <埠> <輸出json>
      → 用「該目錄」的程式開畫面，抓計算樣式寫成 json（引擎看 E2E_ENGINE，預設 chromium，可設 webkit）
  python3 test/e2e/login_select_scope_check.py cmp <修改前json> <修改後json>
      → 逐欄比對，相同才通過；有差異就印出來、結束碼 1
修改前＝沒改下拉的程式樹（主線＋登入頁最矮橫拿那一包，git worktree），修改後＝這一包的工作資料夾。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import check, finish, login, start_server  # noqa: E402

PROPS = ['height', 'minHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontSize', 'lineHeight',
         'appearance', 'webkitAppearance', 'backgroundImage', 'backgroundColor', 'backgroundRepeat', 'backgroundSize',
         'backgroundPosition', 'borderTopWidth', 'borderTopColor', 'borderTopLeftRadius', 'width']

JS = """(sel) => {
  const e = document.querySelector(sel);
  if (!e) return null;
  const s = getComputedStyle(e);
  const o = { tag: e.tagName, cls: e.className };
  const get = {
    height: () => e.getBoundingClientRect().height.toFixed(2) + 'px', width: () => e.getBoundingClientRect().width.toFixed(2) + 'px',
    webkitAppearance: () => s.webkitAppearance,
  };
  %s.forEach((p) => { o[p] = get[p] ? get[p]() : s[p]; });
  return o;
}""" % json.dumps(PROPS)

ENGINE = os.environ.get('E2E_ENGINE', 'chromium').strip().lower() or 'chromium'
if ENGINE not in ('chromium', 'webkit'):
    raise SystemExit('E2E_ENGINE 只能是 chromium 或 webkit（目前：%s）' % ENGINE)


def run(tree, port, out_json):
    from playwright.sync_api import sync_playwright
    common.ROOT = os.path.abspath(tree)   # 用指定目錄的程式（start_server 會 chdir 過去）
    from e2e_apv_adv import AdvMock
    from e2e_t9_staff_master import Mock9
    httpd, base = start_server(port)
    res = {}
    try:
        with sync_playwright() as pw:
            browser = getattr(pw, ENGINE).launch()
            for width in (1384, 390):
                # ① 同仁名單篩選
                mock = Mock9(base)
                ctx = browser.new_context(viewport={'width': width, 'height': 900})
                pg = ctx.new_page()
                mock.install(pg)
                login(pg, base, 'admin')
                pg.wait_for_selector('[data-role="module-card"]', state='attached', timeout=10000)
                pg.goto(base + '/index.html#/staff/list')
                pg.wait_for_selector('#stf-other', state='attached', timeout=10000)
                r = pg.evaluate(JS, '#stf-other')
                check(r is not None, '①%d 寬抓得到 #stf-other' % width)
                res['staff-list-other@%d' % width] = r
                ctx.close()
                # ② 送單頁類別下拉
                mock = AdvMock(base)
                ctx = browser.new_context(viewport={'width': width, 'height': 900})
                pg = ctx.new_page()
                mock.install(pg)
                login(pg, base, 'admin')
                pg.wait_for_selector('[data-role="module-card"][data-module="approvals"], [data-role="m-tabs"]', state='attached', timeout=10000)
                pg.goto(base + '/index.html#/approvals/submit')
                pg.wait_for_selector('[data-role="apv-submit"] [data-type="advance"], [data-type="advance"]', timeout=10000)
                pg.click('[data-type="advance"]')
                pg.wait_for_selector('#f-cat', state='attached', timeout=10000)
                r = pg.evaluate(JS, '#f-cat')
                check(r is not None, '②%d 寬抓得到 #f-cat' % width)
                res['apv-submit-cat@%d' % width] = r
                ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
    with open(out_json, 'w', encoding='utf-8') as f:
        json.dump({'engine': ENGINE, 'styles': res}, f, ensure_ascii=False, indent=1, sort_keys=True)
    print('已寫 %s（引擎 %s，%d 組）' % (out_json, ENGINE, len(res)))
    finish()


def cmp(a_path, b_path):
    a = json.load(open(a_path, encoding='utf-8'))
    b = json.load(open(b_path, encoding='utf-8'))
    check(a['engine'] == b['engine'], '兩邊引擎相同（%s／%s）' % (a['engine'], b['engine']))
    check(set(a['styles']) == set(b['styles']) and len(a['styles']) >= 4, '兩邊抓到同一批 select（%d 組）' % len(a['styles']))
    for k in sorted(a['styles']):
        sa, sb = a['styles'][k], b['styles'].get(k)
        check(sa is not None and sb is not None, '%s 兩邊都有抓到' % k)
        if sa is None or sb is None:
            continue
        diff = ['%s：%s → %s' % (p, sa.get(p), sb.get(p)) for p in PROPS if sa.get(p) != sb.get(p)]
        check(not diff, '%s 計算樣式（height、padding、font-size、appearance、background-image 等共 %d 項）修改前後相同%s' % (k, len(PROPS), '' if not diff else '；差異：' + '；'.join(diff)))
    finish()


if __name__ == '__main__':
    if len(sys.argv) == 5 and sys.argv[1] == 'run':
        run(sys.argv[2], int(sys.argv[3]), sys.argv[4])
    elif len(sys.argv) == 4 and sys.argv[1] == 'cmp':
        cmp(sys.argv[2], sys.argv[3])
    else:
        print(__doc__)
        sys.exit(2)
