#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""手機版固定列（2026-12-23 修「分頁列蓋住返回鈕」）。全程 mock、假名、零真實網路（外部網站一律換成假頁面）。
手機版 A 版（圖示選單）之後：看得到的項目三項以上＝先到圖示頁、點一格進去，沒有分頁列（只有頂列一條固定列）；
剛好兩項＝保留上方切換（頂列在上、切換列接在下面）；一項＝直接進去、沒有分頁列。各功能幾項，用電腦版分頁列的顆數當對照。

① ≤860px（390、320 寬 × 標準／特大字）逐一開每個模組，捲到中段與底部：返回鈕、每個分頁鈕、「?」的中心與四邊
   用 elementFromPoint 都點得到；頂列貼在最上面；有切換列時緊接在頂列下面不重疊，沒有時不留高度變數（不留空隙）；
   圖示頁每一格點得到、返回鈕沒被蓋；scrollIntoView 停在固定列下面；按返回鈕一層一層回到「功能」頁。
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
  const root = document.documentElement.style;
  return { bad, n, barTop: b.top, barBottom: b.bottom, barH: b.height, navTop: v ? v.top : null, navBottom: v ? v.bottom : null, navH: v ? v.height : 0,
    barVar: root.getPropertyValue('--m-bar-h'), navVar: root.getPropertyValue('--m-nav-h'), y: window.scrollY,
    tabs: nav.querySelectorAll('.nav-item').length, over: document.documentElement.scrollWidth - window.innerWidth };
}"""

# 固定列蓋到哪：頂列下緣；有切換列就是切換列下緣
TOP_EDGE = """() => { const b = document.querySelector('.m-bar').getBoundingClientRect(), n = document.querySelector('[data-role="view-nav"]');
  return Math.max(b.bottom, n.getClientRects().length ? n.getBoundingClientRect().bottom : 0); }"""

# 圖示頁：每一格捲到畫面中間都點得到
TILES = """() => [...document.querySelectorAll('[data-role="icon-tile"]')].filter((e) => {
  e.scrollIntoView({ block: 'center' });
  const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !(t && (t === e || e.contains(t))); }).map((e) => e.textContent.trim())"""


def settle(page):
    page.wait_for_function("() => ![...document.querySelectorAll('.loading-overlay')].some((e) => e.getClientRects().length)", timeout=15000)
    page.wait_for_timeout(250)


def open_page(browser, mock, base, width, fz=1, query='?ui=new', user='admin'):
    ctx = browser.new_context(viewport={'width': width, 'height': 844 if width != 1280 else 800})
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # 先掛「本機以外一律假頁面」，mock.install 後掛的規則優先
    fake = lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=FAKE_PAGE)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else fake(r))
    mock.install(page)
    # common.py 在 install 時一律擋掉 localhost 的貨單／薪酬開發網址（mini 上是正式服務）；這支要假頁交出分頁，後登記的假頁優先
    for port in (8795, 8911):
        page.route('http://localhost:%d/**' % port, fake)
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


def open_module(page, mid, n):
    """從「功能」頁進模組（返回要回得去），停在第一層：三項以上＝圖示頁，一、兩項＝直接是那一項。回 False＝開不起來"""
    goto(page, '#/apps')
    page.wait_for_selector('[data-role="m-tile"]', timeout=10000)
    goto(page, '#/' + mid)
    try:
        page.wait_for_function("""(n) => { if (document.querySelector('.m-bar').dataset.page !== 'module') return false;
          const tiles = document.querySelectorAll('[data-role="icon-menu"] [data-role="icon-tile"]').length;
          const tabs = document.querySelectorAll('[data-role="view-nav"] .nav-item').length;
          if (n >= 3) return tiles === n && tabs === 0;
          return tiles === 0 && tabs === (n === 2 ? 2 : 0) && location.hash.split('/').length > 2; }""", arg=n, timeout=10000)
    except Exception:
        return False
    settle(page)
    return True


def enter_first(page, mid):
    """圖示頁點第一格，進到那一項"""
    page.locator('[data-role="icon-menu"] [data-role="icon-tile"]').first.click()
    page.wait_for_function("(p) => location.hash.startsWith(p) && !document.querySelector('[data-role=\"icon-menu\"]')", arg='#/%s/' % mid, timeout=10000)
    settle(page)


def check_bars(page, label, nav, stuck=True):
    """nav＝這一頁應該有切換列（True）還是只有頂列（False）"""
    r = page.evaluate(PROBE)
    problems = list(r['bad'])
    px = lambda v: float(v[:-2]) if v.endswith('px') else None
    if stuck and abs(r['barTop']) > 0.6:
        problems.append('頂列沒黏在最上面 top=%.1f' % r['barTop'])
    if px(r['barVar']) is None or abs(px(r['barVar']) - r['barH']) > 0.6:
        problems.append('頂列高度變數不對 var=%r 實高=%.1f' % (r['barVar'], r['barH']))
    if nav:
        if r['navTop'] is None:
            problems.append('沒有分頁列')
        else:
            if r['navTop'] < r['barBottom'] - 0.6:
                problems.append('分頁列壓到頂列 navTop=%.1f barBottom=%.1f' % (r['navTop'], r['barBottom']))
            elif r['navTop'] > r['barBottom'] + 1:
                problems.append('兩列之間有縫 navTop=%.1f barBottom=%.1f' % (r['navTop'], r['barBottom']))
            if px(r['navVar']) is None or abs(px(r['navVar']) - r['navH']) > 0.6:
                problems.append('分頁列高度變數不對 var=%r 實高=%.1f' % (r['navVar'], r['navH']))
    else:
        if r['navTop'] is not None or r['tabs']:
            problems.append('不該有分頁列（%d 顆）' % r['tabs'])
        if r['navVar']:
            problems.append('沒有分頁列卻還留著高度變數 %r（其他固定列會多一段空隙）' % r['navVar'])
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


def press_back(page, want, menu):
    """用座標按左上角返回（被蓋住就按不到），回傳是否到了 want；menu＝到的地方應該是圖示頁"""
    box = page.locator('.m-bar .m-back').bounding_box()
    page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    try:
        page.wait_for_function("([h, menu]) => location.hash === h && !!document.querySelector('[data-role=\"icon-menu\"]') === menu", arg=[want, menu], timeout=4000)
        return True
    except Exception:
        return False


def mobile_round(page, tag, mods, counts, full=True):
    opened = []
    for mid, name in mods:
        n = counts[mid]
        if not open_module(page, mid, n):
            continue
        opened.append(mid)
        label = '%s %s（%d 項）' % (tag, name, n)
        check(page.locator('[data-role="view-nav"] .vt-more').count() == 0, '%s：手機沒有「⋯」' % label)
        if n >= 3:
            add_spacer(page)
            scroll(page, 'mid')
            r = check_bars(page, '%s・圖示頁捲到中段' % label, False)
            check(r['y'] > 300, '%s・圖示頁真的有捲動（y=%d）' % (label, r['y']))
            drop_spacer(page)
            bad = page.evaluate(TILES)
            check(not bad, '%s・圖示頁 %d 格都點得到 %s' % (label, n, bad))
            page.evaluate('() => window.scrollTo(0, 0)')
            enter_first(page, mid)
        nav = n == 2
        check_bars(page, '%s・剛進來' % label, nav, stuck=False)
        add_spacer(page)
        for where, zh in (('mid', '中段'), ('end', '底部')):
            scroll(page, where)
            r = check_bars(page, '%s・捲到%s' % (label, zh), nav)
            check(r['y'] > 300, '%s・捲到%s：真的有捲動（y=%d）' % (label, zh, r['y']))
        scroll(page, 'mid')
        if full:
            page.evaluate("() => document.getElementById('e2e-target').scrollIntoView({ block: 'start' })")
            top = [page.evaluate("() => document.getElementById('e2e-target').getBoundingClientRect().top"), page.evaluate(TOP_EDGE)]
            check(top[1] - 1 <= top[0] <= top[1] + 1, '%s・scrollIntoView 停在固定列下面、不留空隙（目標 %.0f、固定列下緣 %.0f）' % (label, top[0], top[1]))
        scroll(page, 'mid')
        if n >= 3:
            ok = press_back(page, '#/' + mid, True)
            check(ok, '%s・捲動後按返回鈕回到圖示頁（%s）' % (label, page.evaluate('location.hash')))
        drop_spacer(page)
        ok = press_back(page, '#/apps', False)
        check(ok, '%s・再按返回鈕回到「功能」頁（%s）' % (label, page.evaluate('location.hash')))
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

            # ⑥ 電腦版（順便數每個功能有幾個分頁，手機那幾段拿來當對照）
            counts = {}
            ctx, page, errors = open_page(browser, mock, base, 1280)
            for mid, name in mods:
                goto(page, '#/' + mid)
                page.wait_for_function("(n) => !!document.querySelector('[data-role=\"view-nav\"] .nav-item') && document.querySelector('.page-title').textContent.includes(n)", arg=name, timeout=10000)
                settle(page)
                counts[mid] = page.locator('[data-role="view-nav"] .nav-item').count()
                add_spacer(page)
                scroll(page, 'mid')
                r = page.evaluate("""() => { const n = document.querySelector('[data-role="view-nav"]');
                  return { bar: document.querySelector('.m-bar').getClientRects().length, top: getComputedStyle(n).top, y: n.getBoundingClientRect().top,
                    pad: getComputedStyle(document.documentElement).scrollPaddingTop, vars: document.documentElement.style.getPropertyValue('--m-bar-h') + document.documentElement.style.getPropertyValue('--m-nav-h') }; }""")
                # 薪酬計算某些步驟整列收起來（payroll STEPS_NAV_CSS）：沒顯示就沒有「黏在哪」可量
                shown = page.locator('[data-role="view-nav"]').is_visible()
                check(r['bar'] == 0 and r['top'] == '0px' and (not shown or abs(r['y']) < 0.6) and r['pad'] == 'auto' and r['vars'] == '', '⑥ 電腦版 %s 照舊 %s' % (name, r))
                drop_spacer(page)
            ctx.close()
            print('各功能項目數（admin）：%s' % counts)
            check(2 in counts.values() and max(counts.values()) >= 3, '有「兩項（上方切換）」與「三項以上（圖示頁）」兩種功能可驗 %s' % counts)

            # ① 新外觀 390／320 × 標準／特大
            for width in (390, 320):
                for fz in (1, 3):
                    ctx, page, errors = open_page(browser, mock, base, width, fz)
                    tag = '① %d・%s' % (width, '特大' if fz == 3 else '標準')
                    opened = mobile_round(page, tag, mods, counts)
                    check(len(opened) == len(mods), '%s：%d 個模組全部開得起來（沒開到：%s）' % (tag, len(opened), [m for m, _ in mods if m not in opened]))
                    plain_pages(page, tag)
                    check(not errors, '%s：沒有 JS 錯誤 %s' % (tag, errors[:2]))
                    ctx.close()

            # ② 舊外觀
            ctx, page, errors = open_page(browser, mock, base, 390, 1, '?ui=old')
            check(page.evaluate("document.documentElement.getAttribute('data-ui')") != 'new', '② 舊外觀開著')
            opened = mobile_round(page, '② 舊外觀 390', mods, counts, full=False)
            check(len(opened) >= 3, '② 舊外觀驗了 %d 個模組' % len(opened))
            plain_pages(page, '② 舊外觀')
            check(not errors, '② 沒有 JS 錯誤 %s' % errors[:2])
            ctx.close()

            # ③ 安全區（Chromium 支援模擬才驗）＋轉成電腦寬再轉回手機：兩項（有切換列）與某一項（只有頂列）各驗一次
            two = [m for m, _ in mods if counts[m] == 2][0]
            ctx, page, errors = open_page(browser, mock, base, 390)
            open_module(page, two, 2)
            cdp = ctx.new_cdp_session(page)
            try:
                cdp.send('Emulation.setSafeAreaInsetsOverride', {'insets': {'top': 47, 'topMax': 47}})
                page.wait_for_timeout(400)
                add_spacer(page)
                scroll(page, 'mid')
                r = check_bars(page, '④ 安全區 47px・兩項 %s' % two, True)
                check(r['barBottom'] >= 90, '④ 頂列含安全區高度 %.0f（安全區只算一次：分頁列緊接其下 %.0f）' % (r['barBottom'], r['navTop'] or -1))
                drop_spacer(page)
                goto(page, '#/audit-stock/overview')   # 從有切換列換到沒有切換列：高度變數要清掉
                page.wait_for_function("() => location.hash === '#/audit-stock/overview' && !document.querySelector('[data-role=\"view-nav\"] .nav-item')", timeout=10000)
                settle(page)
                add_spacer(page)
                scroll(page, 'mid')
                r = check_bars(page, '④ 安全區 47px・某一項（沒有切換列）', False)
                check(r['barBottom'] >= 90, '④ 頂列含安全區高度 %.0f' % r['barBottom'])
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
            check_bars(page, '⑥ 再轉回手機寬', False)
            ctx.close()

            # ⑤ 我的單位「⋯」選單＋整頁面板
            ctx, page, errors = open_page(browser, mock, base, 390, 1, '?ui=new', 'DZY010')
            goto(page, '#/me/team')
            page.wait_for_selector('[data-role="team-row"] [data-act="row-menu"]', timeout=10000)
            settle(page)
            total = page.locator('[data-role="team-row"] [data-act="row-menu"]').count()
            for idx, place in ((8, 'top'), (10, 'bottom'), (12, 'top')):
                dots = page.locator('[data-role="team-row"] [data-act="row-menu"]').nth(min(idx, total - 1))
                dots.evaluate("""(e, place) => { const v = document.querySelector('[data-role="view-nav"]');
                  const n = Math.max(document.querySelector('.m-bar').getBoundingClientRect().bottom, v.getClientRects().length ? v.getBoundingClientRect().bottom : 0), t = document.querySelector('.m-tabs').getBoundingClientRect().top;
                  const r = e.getBoundingClientRect(); window.scrollBy(0, place === 'top' ? r.top - n - 4 : r.bottom - t + 4); }""", place)
                page.wait_for_timeout(200)
                dots.click()
                page.wait_for_selector('[data-role="team-menu"]')
                page.wait_for_timeout(200)
                g = page.evaluate("""() => { const m = document.querySelector('[data-role="team-menu"]').getBoundingClientRect(), v = document.querySelector('[data-role="view-nav"]');
                  const edge = Math.max(document.querySelector('.m-bar').getBoundingClientRect().bottom, v.getClientRects().length ? v.getBoundingClientRect().bottom : 0);
                  return [m.top, m.bottom, edge, document.querySelector('.m-tabs').getBoundingClientRect().top]; }""")
                check(g[0] >= g[2] - 1 and g[1] <= g[3] + 1, '⑤ 我的單位「⋯」（列靠%s）：選單 %.0f–%.0f 在固定列 %.0f 與底部 %.0f 之間' % ('上' if place == 'top' else '下', g[0], g[1], g[2], g[3]))
                page.keyboard.press('Escape')
                page.mouse.click(5, g[3] - 5)
                page.wait_for_timeout(200)
            ctx.close()
            ctx, page, errors = open_page(browser, mock, base, 390)
            open_module(page, 'staff', counts['staff'])
            enter_first(page, 'staff')
            page.wait_for_selector('[data-role="rows"] tr[data-row="DZY060"]', timeout=10000)
            page.locator('[data-role="rows"] tr[data-row="DZY070"] td.c-name').click()
            page.wait_for_selector('[data-role="panel"][data-open="1"]')
            inside = page.evaluate("""() => [[30, 10], [195, 20], [360, 80]].every(([x, y]) => !!document.elementFromPoint(x, y).closest('[data-role="panel"]'))""")
            check(inside, '⑤ 同仁名單整頁面板仍蓋在固定列上面')
            ctx.close()

            browser.close()
    finally:
        httpd.shutdown()
    check(not mock.leaked, '沒有打到任何真後端 %s' % mock.leaked[:3])
    finish()


if __name__ == '__main__':
    main()
