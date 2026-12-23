#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""手機版兩條固定列（2026-12-23 修「分頁列蓋住返回鈕」）。全程 mock、假名、零真實網路（外部網站一律換成假頁面）。

① ≤860px（390、320 寬 × 標準／特大字）逐一開每個模組，捲到中段與底部：返回鈕、每個分頁鈕、「⋯」、「?」的中心與四邊
   用 elementFromPoint 都點得到；頂列貼在最上面、分頁列緊接在頂列下面不重疊；「⋯」展開的每一項點得到、沒蓋住返回鈕；
   scrollIntoView 停在兩條固定列下面；按返回鈕回到上一層（功能頁）。
② 舊外觀（?ui=old）390 寬全部模組同樣檢查。
③ 沒有分頁列的頁（首頁、功能、待處理、我）：頂列照舊黏在最上面。
④ iPhone 上方安全區（瀏覽器支援模擬才驗）：安全區只算一次。
⑤ 我的單位「⋯」選單不會跑到固定列底下；同仁名單手機整頁面板仍蓋在兩條固定列上面。
⑥ 電腦版 1280：頂列不顯示、分頁列照舊黏在 top:0、沒有寫任何高度變數與 scroll-padding。
用法：python3 test/e2e/e2e_mobile_bars.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, check, finish, registry_modules, start_server
from e2e_t9_staff_master import Mock9

from playwright.sync_api import sync_playwright

PORT = 8884
TICKET = 'c0ffee' + '0' * 58
FAKE_PAGE = """<!doctype html><meta charset="utf-8"><title>fake</title><body style="background:#fafafa">示範：嵌入頁（假資料）
<script>
var ITEMS=[{id:'home',label:'首頁',badge:0},{id:'purchase',label:'貨單辨識',badge:0},{id:'cashbook',label:'收支登記',badge:1},
 {id:'inventory',label:'庫存盤點',badge:42},{id:'transfer',label:'門市調撥',badge:0},{id:'checklist',label:'開收班巡檢',badge:10,err:true},{id:'staffperm',label:'本店同仁權限',badge:0}];
function nav(c){parent.postMessage({type:'dzy-store-nav',v:1,cur:c,items:ITEMS},'*');parent.postMessage({type:'dzy-purchase-nav',v:1,cur:c,items:ITEMS},'*');}
window.addEventListener('message',function(e){var d=e.data||{};if(d.type==='dzy-store-go'||d.type==='dzy-purchase-go')nav(d.id);});
parent.postMessage({type:'dzy-store-ready',v:1},'*');parent.postMessage({type:'dzy-purchase-ready',v:1},'*');setTimeout(function(){nav('home');},100);
</script></body>"""


class M(Mock9):
    def platform_action(self, action, body):
        if action == 'ssoTicket':
            return {'ok': True, 'data': {'ticket': TICKET, 'expires_in': 60}}
        return super().platform_action(action, body)


# 目標（返回、?、看得到的分頁鈕、⋯）的中心與四邊中點都要點到自己
PROBE = """() => {
  const bar = document.querySelector('.m-bar'), nav = document.querySelector('[data-role="view-nav"]');
  const list = [['返回', bar.querySelector('.m-back')], ['?', bar.querySelector('.m-help')]];
  nav.querySelectorAll('.nav-item, .vt-more').forEach((b) => list.push([b.textContent.trim() || '⋯', b]));
  const bad = []; let n = 0;
  for (const [name, el] of list) {
    if (!el || !el.getClientRects().length) { if (name === '返回' || name === '?') bad.push(name + ' 不見了'); continue; }
    n++;
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const pts = [[cx, cy], [cx, r.top + 2], [cx, r.bottom - 2], [r.left + 2, cy], [r.right - 2, cy]];
    const miss = pts.filter(([x, y]) => { const t = document.elementFromPoint(x, y); return !(t && (t === el || el.contains(t))); });
    if (miss.length) bad.push(name + '（' + miss.length + '/5 點被蓋）');
  }
  const b = bar.getBoundingClientRect(), v = nav.offsetHeight ? nav.getBoundingClientRect() : null;
  return { bad, n, barTop: b.top, barBottom: b.bottom, navTop: v ? v.top : null, navBottom: v ? v.bottom : null, y: window.scrollY,
    tabs: nav.querySelectorAll('.nav-item').length, over: document.documentElement.scrollWidth - window.innerWidth };
}"""


def settle(page):
    page.wait_for_function("() => ![...document.querySelectorAll('.loading-overlay')].some((e) => e.getClientRects().length)", timeout=15000)
    page.wait_for_timeout(250)


def open_page(browser, mock, base, width, fz=1, query='?ui=new', user='admin'):
    ctx = browser.new_context(viewport={'width': width, 'height': 844 if width != 1280 else 800})
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # 先掛「本機以外一律假頁面」，mock.install 後掛的規則優先
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.fulfill(status=200, content_type='text/html; charset=utf-8', body=FAKE_PAGE))
    mock.install(page)
    page.add_init_script('try { localStorage.setItem("dzy.fz", "%d"); } catch (e) {}' % fz)
    page.goto(base + '/index.html' + query)
    page.fill('#login-username', user)
    page.fill('#login-password', USERS[user]['password'])
    page.click('[data-role="submit"]')
    page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=10000)
    page.wait_for_timeout(600)
    return ctx, page, errors


def goto(page, hashpath):
    page.evaluate('(h) => { location.hash = h; }', hashpath)


def open_module(page, mid):
    """從「功能」頁進模組（返回要回得去）；回 False＝沒有權限被擋回首頁"""
    goto(page, '#/apps')
    page.wait_for_selector('[data-role="m-tile"]', timeout=10000)
    goto(page, '#/' + mid)
    try:
        page.wait_for_function("() => document.querySelector('.m-bar').dataset.page === 'module' && !!document.querySelector('[data-role=\"view-nav\"] .nav-item')", timeout=10000)
    except Exception:
        return False
    settle(page)
    return True


def check_bars(page, label, stuck=True):
    r = page.evaluate(PROBE)
    problems = list(r['bad'])
    if stuck and abs(r['barTop']) > 0.6:
        problems.append('頂列沒黏在最上面 top=%.1f' % r['barTop'])
    if r['navTop'] is None:
        problems.append('沒有分頁列')
    elif r['navTop'] < r['barBottom'] - 0.6:
        problems.append('分頁列壓到頂列 navTop=%.1f barBottom=%.1f' % (r['navTop'], r['barBottom']))
    elif r['navTop'] > r['barBottom'] + 1:
        problems.append('兩列之間有縫 navTop=%.1f barBottom=%.1f' % (r['navTop'], r['barBottom']))
    check(not problems, '%s（%d 顆鈕）%s' % (label, r['n'], '' if not problems else '：' + '、'.join(problems)))
    return r


def add_spacer(page):
    page.evaluate("""() => { const p = document.querySelector('.app-main .page');
      const s = document.createElement('div'); s.id = 'e2e-spacer'; s.style.cssText = 'height:2600px;flex:none;position:relative';
      s.innerHTML = '<div id="e2e-target" style="position:absolute;top:1300px;height:20px;width:100%"></div>'; p.appendChild(s); }""")


def drop_spacer(page):
    page.evaluate("() => { const s = document.getElementById('e2e-spacer'); if (s) s.remove(); window.scrollTo(0, 0); }")


def scroll(page, where):
    page.evaluate('(w) => window.scrollTo(0, w === "mid" ? Math.round((document.documentElement.scrollHeight - innerHeight) / 2) : document.documentElement.scrollHeight)', where)
    page.wait_for_timeout(120)


def mobile_round(page, tag, mods, full=True):
    opened = []
    for mid, name in mods:
        if not open_module(page, mid):
            continue
        opened.append(mid)
        label = '%s %s' % (tag, name)
        check_bars(page, label + '・剛進來', stuck=False)
        add_spacer(page)
        for where, zh in (('mid', '中段'), ('end', '底部')):
            scroll(page, where)
            r = check_bars(page, '%s・捲到%s' % (label, zh))
            check(r['y'] > 300, '%s・捲到%s：真的有捲動（y=%d）' % (label, zh, r['y']))
        scroll(page, 'mid')
        if full:
            more = page.locator('[data-role="view-nav"] .vt-more')
            if more.count() and more.is_visible():
                more.click()
                page.wait_for_selector('[data-role="view-menu"]')
                m = page.evaluate("""() => { const items = [...document.querySelectorAll('.vt-menu-item')];
                  const hit = (el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === el || el.contains(t)); };
                  return { n: items.length, bad: items.filter((e) => !hit(e)).map((e) => e.textContent.trim()), back: hit(document.querySelector('.m-bar .m-back')) }; }""")
                check(m['n'] > 0 and not m['bad'] and m['back'], '%s・「⋯」選單 %d 項都點得到、返回鈕沒被蓋 %s' % (label, m['n'], m['bad']))
                page.keyboard.press('Escape')
            top = page.evaluate("""() => { document.getElementById('e2e-target').scrollIntoView({ block: 'start' });
              return [document.getElementById('e2e-target').getBoundingClientRect().top, document.querySelector('[data-role="view-nav"]').getBoundingClientRect().bottom]; }""")
            check(top[0] >= top[1] - 1, '%s・scrollIntoView 停在固定列下面（目標 %.0f、分頁列下緣 %.0f）' % (label, top[0], top[1]))
        scroll(page, 'mid')
        box = page.locator('.m-bar .m-back').bounding_box()
        page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        try:
            page.wait_for_function("() => location.hash === '#/apps'", timeout=4000)
            ok = True
        except Exception:
            ok = False
        check(ok, '%s・捲動後按返回鈕回到「功能」頁（%s）' % (label, page.evaluate('location.hash')))
        drop_spacer(page)
    return opened


def plain_pages(page, tag):
    for pid in ('home', 'apps', 'todo', 'account'):
        goto(page, '#/' + pid)
        page.wait_for_function("(p) => document.querySelector('.m-bar').dataset.page === p", arg=pid, timeout=10000)
        settle(page)
        add_spacer(page)
        scroll(page, 'mid')
        r = page.evaluate("""() => { const b = document.querySelector('.m-bar'), n = document.querySelector('[data-role="view-nav"]'), h = b.querySelector('.m-help').getBoundingClientRect();
          const t = document.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2);
          return { top: b.getBoundingClientRect().top, nav: n.getClientRects().length, help: !!(t && t.classList.contains('m-help')), y: scrollY }; }""")
        check(abs(r['top']) < 0.6 and r['nav'] == 0 and r['help'] and r['y'] > 300, '%s %s 頁：沒有分頁列、頂列照舊黏在最上面 %s' % (tag, pid, r))
        drop_spacer(page)


def main():
    httpd, base = start_server(PORT)
    mock = M(base)
    for i in range(20):   # 我的單位／同仁名單要夠長才捲得動
        mock.staff.append({'emp_no': 'DZY%03d' % (60 + i), 'name': '假同仁%02d' % i, 'status': 'active', 'unit': 'mzt-gf', 'brand': 'mzt', 'title': 'pt',
                           'hire_date': '2026-01-05', 'last_day': '', 'phone': '0912000%03d' % (60 + i)})
    mods = registry_modules()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ① 新外觀 390／320 × 標準／特大
            for width in (390, 320):
                for fz in (1, 3):
                    ctx, page, errors = open_page(browser, mock, base, width, fz)
                    tag = '① %d・%s' % (width, '特大' if fz == 3 else '標準')
                    opened = mobile_round(page, tag, mods)
                    check(len(opened) == len(mods), '%s：%d 個模組全部開得起來（沒開到：%s）' % (tag, len(opened), [m for m, _ in mods if m not in opened]))
                    plain_pages(page, tag)
                    check(not errors, '%s：沒有 JS 錯誤 %s' % (tag, errors[:2]))
                    ctx.close()

            # ② 舊外觀
            ctx, page, errors = open_page(browser, mock, base, 390, 1, '?ui=old')
            check(page.evaluate("document.documentElement.getAttribute('data-ui')") != 'new', '② 舊外觀開著')
            opened = mobile_round(page, '② 舊外觀 390', mods, full=False)
            check(len(opened) >= 3, '② 舊外觀驗了 %d 個模組' % len(opened))
            plain_pages(page, '② 舊外觀')
            check(not errors, '② 沒有 JS 錯誤 %s' % errors[:2])
            ctx.close()

            # ③ 安全區（Chromium 支援模擬才驗）＋轉成電腦寬再轉回手機
            ctx, page, errors = open_page(browser, mock, base, 390)
            open_module(page, 'approvals')
            cdp = ctx.new_cdp_session(page)
            try:
                cdp.send('Emulation.setSafeAreaInsetsOverride', {'insets': {'top': 47, 'topMax': 47}})
                page.wait_for_timeout(400)
                add_spacer(page)
                scroll(page, 'mid')
                r = check_bars(page, '④ 安全區 47px')
                check(r['barBottom'] >= 90, '④ 頂列含安全區高度 %.0f（安全區只算一次：分頁列緊接其下 %.0f）' % (r['barBottom'], r['navTop']))
                drop_spacer(page)
                cdp.send('Emulation.setSafeAreaInsetsOverride', {'insets': {}})
            except Exception as e:
                print('略過 ④：這版瀏覽器不能模擬安全區（%s）' % str(e).split('\n')[0])
            page.set_viewport_size({'width': 1280, 'height': 800})
            page.wait_for_timeout(300)
            check(page.evaluate("getComputedStyle(document.querySelector('[data-role=\"view-nav\"]')).top") == '0px'
                  and page.evaluate("document.documentElement.style.getPropertyValue('--m-bar-h') + document.documentElement.style.getPropertyValue('--m-nav-h')") == '',
                  '⑥ 手機轉電腦寬：分頁列回到 top:0、變數清掉')
            page.set_viewport_size({'width': 390, 'height': 844})
            page.wait_for_timeout(300)
            add_spacer(page)
            scroll(page, 'mid')
            check_bars(page, '⑥ 再轉回手機寬')
            ctx.close()

            # ⑤ 我的單位「⋯」選單＋整頁面板
            ctx, page, errors = open_page(browser, mock, base, 390, 1, '?ui=new', 'DZY010')
            goto(page, '#/me/team')
            page.wait_for_selector('[data-role="team-row"] [data-act="row-menu"]', timeout=10000)
            settle(page)
            total = page.locator('[data-role="team-row"] [data-act="row-menu"]').count()
            for idx, place in ((8, 'top'), (10, 'bottom'), (12, 'top')):
                dots = page.locator('[data-role="team-row"] [data-act="row-menu"]').nth(min(idx, total - 1))
                dots.evaluate("""(e, place) => { const n = document.querySelector('[data-role="view-nav"]').getBoundingClientRect().bottom, t = document.querySelector('.m-tabs').getBoundingClientRect().top;
                  const r = e.getBoundingClientRect(); window.scrollBy(0, place === 'top' ? r.top - n - 4 : r.bottom - t + 4); }""", place)
                page.wait_for_timeout(200)
                dots.click()
                page.wait_for_selector('[data-role="team-menu"]')
                page.wait_for_timeout(200)
                g = page.evaluate("""() => { const m = document.querySelector('[data-role="team-menu"]').getBoundingClientRect();
                  return [m.top, m.bottom, document.querySelector('[data-role="view-nav"]').getBoundingClientRect().bottom, document.querySelector('.m-tabs').getBoundingClientRect().top]; }""")
                check(g[0] >= g[2] - 1 and g[1] <= g[3] + 1, '⑤ 我的單位「⋯」（列靠%s）：選單 %.0f–%.0f 在固定列 %.0f 與底部 %.0f 之間' % ('上' if place == 'top' else '下', g[0], g[1], g[2], g[3]))
                page.keyboard.press('Escape')
                page.mouse.click(5, g[3] - 5)
                page.wait_for_timeout(200)
            ctx.close()
            ctx, page, errors = open_page(browser, mock, base, 390)
            open_module(page, 'staff')
            page.wait_for_selector('[data-role="rows"] tr[data-row="DZY060"]', timeout=10000)
            page.locator('[data-role="rows"] tr[data-row="DZY070"] td.c-name').click()
            page.wait_for_selector('[data-role="panel"][data-open="1"]')
            inside = page.evaluate("""() => [[30, 10], [195, 20], [360, 80]].every(([x, y]) => !!document.elementFromPoint(x, y).closest('[data-role="panel"]'))""")
            check(inside, '⑤ 同仁名單整頁面板仍蓋在頂列與分頁列上面')
            ctx.close()

            # ⑥ 電腦版
            ctx, page, errors = open_page(browser, mock, base, 1280)
            for mid, name in mods:
                goto(page, '#/' + mid)
                page.wait_for_function("(n) => !!document.querySelector('[data-role=\"view-nav\"] .nav-item') && document.querySelector('.page-title').textContent.includes(n)", arg=name, timeout=10000)
                settle(page)
                add_spacer(page)
                scroll(page, 'mid')
                r = page.evaluate("""() => { const n = document.querySelector('[data-role="view-nav"]');
                  return { bar: document.querySelector('.m-bar').getClientRects().length, top: getComputedStyle(n).top, y: n.getBoundingClientRect().top,
                    pad: getComputedStyle(document.documentElement).scrollPaddingTop, vars: document.documentElement.style.getPropertyValue('--m-bar-h') + document.documentElement.style.getPropertyValue('--m-nav-h') }; }""")
                check(r['bar'] == 0 and r['top'] == '0px' and abs(r['y']) < 0.6 and r['pad'] == 'auto' and r['vars'] == '', '⑥ 電腦版 %s 照舊 %s' % (name, r))
                drop_spacer(page)
            ctx.close()
            browser.close()
    finally:
        httpd.shutdown()
    check(not mock.leaked, '沒有打到任何真後端 %s' % mock.leaked[:3])
    finish()


if __name__ == '__main__':
    main()
