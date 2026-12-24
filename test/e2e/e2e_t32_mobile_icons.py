#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉜：手機版 A 版（2026-12-23）圖示選單與固定返回順序。規則：docs/mobile-v2/spec.md「A 版」一節。

全程 mock：營運系統網址由假頁面取代（照真的行為：先送一次「沒有分頁」＝正在連線、換分頁用 location.hash 疊歷史、再送新選單），不碰任何真後端。
驗：三項以上先出現圖示頁、一兩項直接進（兩項有上方切換）、從待處理直達後的返回順序、瀏覽器返回（手勢）與左上角返回到同一個地方、
    來回多次不卡、嵌入頁只載入一次、要選門市／逾時會露出嵌入頁、換店後項目變少會更新、字體特大 320 寬不橫捲不切字、電腦寬度不受影響。
截圖：環境變數 T32_SHOTS=<資料夾> 時另存（預設 test/e2e/shots/）。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SHOTS, USERS, MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8832
STORE = 'https://dzy-bulletin.github.io'
OUT = os.environ.get('T32_SHOTS') or SHOTS

FAKE_STORE = """<!doctype html><meta charset="utf-8"><title>fake store</title>
<style>body{font-family:sans-serif;color:#556;padding:16px;background:#fff}</style><body><div id="b">假的營運系統</div>
<script>
var MODE = '__MODE__';
var P = (location.pathname.includes('purchase') || location.port === '8795') ? 'dzy-purchase-' : 'dzy-store-';
var only = P === 'dzy-purchase-' ? 'bills' : new URLSearchParams(location.search).get('only') || 'home';
var SETS = {
  duty: [['overview','各店總覽'],['approve','核定工時',3],['request','申請審核',2],['summary','申請單總表'],['auditlog','核定紀錄'],['qr','打卡 QR'],['device','裝置核准'],['roster','員工名冊'],['notice','公告']],
  bills: [['review','待核對',4],['confirmed','已確認'],['failed','辨識失敗'],['price','價格趨勢']],
  schedule: [['board','排班表'],['needs','需求與休假'],['staff','人員'],['shifts','班別'],['locklog','鎖定紀錄']],
  home: [['home','首頁'],['purchase','貨單辨識'],['cashbook','收支登記',1],['inventory','庫存盤點',42],['transfer','門市調撥'],['loss','耗損登記'],['checklist','開收班巡檢',10],['staffperm','本店同仁權限'],['brandnew','新功能']]
};
var ITEMS = (SETS[only] || SETS.home).map(function (x) { return { id: x[0], label: x[1], badge: x[2] || 0 }; });
var cur = ITEMS[0].id;
function post(items) { parent.postMessage({ type: P + 'nav', v: 1, cur: items.length ? cur : '', items: items }, '*'); }
function show() { document.getElementById('b').textContent = '假的營運系統：' + cur; }
window.goTab = function (id) { location.hash = '#/' + id; };
window.setItems = function (ids) { ITEMS = ITEMS.filter(function (x) { return ids.includes(x.id); }); if (!ids.includes(cur)) cur = ids[0]; show(); post(ITEMS); };
window.pickStore = function () { MODE = 'ok'; post(ITEMS); };
window.addEventListener('hashchange', function () { cur = location.hash.slice(2) || cur; show(); post(ITEMS); });
window.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type === P + 'sso') {
    if (MODE === 'pick') { document.getElementById('b').textContent = '請先選門市'; post([]); return; }
    location.hash = '#/' + cur; show(); setTimeout(function () { post(ITEMS); }, 60);
  }
  if (d.type === P + 'go' && d.id !== cur) window.goTab(d.id);
});
if (MODE !== 'dead') { post([]); parent.postMessage({ type: P + 'ready', v: 1 }, '*'); }
</script></body>"""

mk = lambda name, role, perms: {'password': 'e2e-pw', 'perms': perms, 'user': {'id': 'u-' + role, 'name': name, 'role': role, 'node': 'sxl-gf'}}
USERS['ic-lead'] = mk('測試店長', 'storelead', ['platform.self', 'platform.att', 'platform.sched', 'platform.storeops', 'audit.read.own', 'staff.read'])
USERS['ic-staff'] = mk('測試同仁', 'staff', ['platform.self', 'platform.storeops'])
USERS['admin']['user']['name'] = '測試管理員'


class M(MockBackend):
    def __init__(self, base):
        super().__init__(base)
        self.att_alerts = {'ok': True, 'data': {'items': [{'kind': 'approve', 'count': 3}, {'kind': 'request', 'count': 2}], 'partial': False, 'asOf': '2026-12-23T00:00:00Z', 'pending': False}}

    def platform_action(self, action, body):
        if action == 'ssoTicket':
            return {'ok': True, 'data': {'ticket': 'c0ffee' + '0' * 58, 'expires_in': 60}}
        return super().platform_action(action, body)


MEASURE = """() => { const out = []; const W = document.documentElement;
  if (W.scrollWidth > innerWidth) out.push('整頁橫捲 ' + W.scrollWidth);
  for (const n of document.querySelectorAll('.ma-icon, .ma-icon .nm, .m-tile, .m-tile .nm, .m-row .m-t, .m-row small, .m-seg button, .ma-title, .ma-sub, .m-bar .m-title, .m-card .btn, .ma-link')) {
    if (!n.getClientRects().length || getComputedStyle(n).display === 'inline') continue;
    const r = n.getBoundingClientRect();
    if (n.scrollWidth > n.clientWidth + 1) out.push('切字 ' + n.className + ' ' + n.textContent.slice(0, 12));
    if (n.scrollHeight > n.clientHeight + 2) out.push('高度切字 ' + n.className + ' ' + n.textContent.slice(0, 12));
    if (r.right > innerWidth + 1) out.push('超出右邊 ' + n.className);
  }
  for (const n of document.querySelectorAll('.ma-icon')) if (n.getClientRects().length && n.getBoundingClientRect().height < 104) out.push('圖示格不到 104');
  for (const n of document.querySelectorAll('.m-list > .m-row')) if (n.getClientRects().length && n.getBoundingClientRect().height < 62) out.push('列不到 62');
  return [...new Set(out)]; }"""


def main():
    httpd, base = start_server(PORT)
    mock = M(base)
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        state = {'mode': 'ok', 'hits': []}

        def page_for(user, width=390, height=844, fz=1, mode='ok'):
            state['mode'] = mode
            state['hits'] = []
            ctx = br.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2)
            pg = ctx.new_page()
            pg.errs = []
            pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            # 本機以外一律擋下並記錄（後面登記的假後端、假營運系統優先）
            pg.route(lambda u: not u.startswith(base) and not u.startswith(('data:', 'blob:', 'about:')), lambda r: (mock.leaked.append(r.request.url), r.abort()))
            mock.install(pg)

            def store(route):
                if route.request.resource_type == 'document':
                    state['hits'].append(route.request.url)
                route.fulfill(status=200, content_type='text/html; charset=utf-8', body=FAKE_STORE.replace('__MODE__', state['mode']))
            pg.route(STORE + '/**', store)
            pg.route('http://localhost:8795/**', store)   # 測試頁在本機時貨單核對用的網址（mini 上是正式服務，一定要換成假的）
            pg.route('http://localhost:8794/**', lambda r: r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"review":4,"failed":0}'))
            pg.route('http://127.0.0.1:8787/**', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body='<!doctype html><meta charset="utf-8">假的調撥報表'))
            login(pg, base, user)
            pg.wait_for_selector('[data-role="m-tabs"]', state='attached')
            if width <= 860 and pg.evaluate("() => document.documentElement.getAttribute('data-fz')") != str(fz):   # 跟使用者一樣從「我」頁改字體大小（假後端會記住上一次的）
                pg.click('[data-m-tab="account"]')
                pg.click('[data-role="m-fs"] [data-fz-set="%d"]' % fz)
                pg.click('[data-m-tab="home"]')
            return pg

        hash_ = lambda pg: pg.evaluate('() => location.hash')
        title = lambda pg: pg.inner_text('.m-bar .m-title')
        menu = lambda pg: pg.locator('[data-role="icon-menu"]:visible')
        items = lambda pg: [x.get_attribute('data-view') for x in pg.locator('[data-role="icon-tile"]:visible').all()]
        tabs = lambda pg: pg.locator('[data-role="view-nav"] .nav-item:visible')

        def wait_hash(pg, want):
            try:
                pg.wait_for_function('(w) => location.hash === w', arg=want, timeout=6000)
            except Exception:
                pass
            return hash_(pg)

        def tile(pg, mid):
            pg.click('[data-m-tab="apps"]')
            pg.click('[data-role="m-grid"][data-kind="apps"] [data-role="m-tile"][data-module="%s"]' % mid)

        def back(pg, how):
            if how == 'arrow':
                pg.click('[data-m-act="back"]')
            else:
                pg.evaluate('() => history.back()')

        def frame(pg):
            return next((f for f in pg.frames if f.url.startswith(STORE)), None)

        def shot(pg, name):
            pg.wait_for_timeout(250)
            pg.wait_for_function("() => { const t = document.querySelector('.toast-stack'); return !t || !t.children.length; }", timeout=8000)
            pg.screenshot(path=os.path.join(OUT, 't32_%s.png' % name))

        # ① 三種身分把每個功能走一遍
        for user, who in (('admin', '管理員'), ('ic-lead', '店長'), ('ic-staff', '一般同仁')):
            pg = page_for(user)
            pg.click('[data-m-tab="apps"]')
            mods = [t.get_attribute('data-module') for t in pg.locator('[data-kind="apps"] [data-role="m-tile"]').all()]
            bad, counts = [], {'menu': 0, 'direct': 0}
            for mid in mods:
                tile(pg, mid)
                try:
                    pg.wait_for_function("""() => { const v = (s) => [...document.querySelectorAll(s)].some((n) => n.getClientRects().length);
                      return v('[data-role="icon-tile"]') || /^#\\/[^/]+\\/.+/.test(location.hash) || v('.bulletin-frame:not(.m-behind *)'); }""", timeout=6000)
                except Exception:
                    bad.append('%s 沒有畫面' % mid)
                pg.wait_for_timeout(120)
                n = len(items(pg))
                if n:
                    counts['menu'] += 1
                    if n < 3: bad.append('%s 只有 %d 項卻有圖示頁' % (mid, n))
                    if hash_(pg) != '#/' + mid: bad.append('%s 圖示頁網址 %s' % (mid, hash_(pg)))
                    if tabs(pg).count(): bad.append('%s 圖示頁上面還有分頁列' % mid)
                    pg.locator('[data-role="icon-tile"]:visible').last.click()
                    if tabs(pg).count(): bad.append('%s 進到某一項還有分頁列' % mid)
                    if not title(pg): bad.append('%s 沒有標題' % mid)
                    back(pg, 'arrow')
                    if wait_hash(pg, '#/' + mid) != '#/' + mid: bad.append('%s 返回沒到圖示頁：%s' % (mid, hash_(pg)))
                else:
                    counts['direct'] += 1
                    if tabs(pg).count() not in (0, 2): bad.append('%s 上方有 %d 個分頁' % (mid, tabs(pg).count()))
                back(pg, 'gesture')
                if wait_hash(pg, '#/apps') != '#/apps': bad.append('%s 返回沒到功能頁：%s' % (mid, hash_(pg)))
            check(not bad, '%s：%d 個功能逐一走過（圖示頁 %d、直接進 %d），返回順序都對 %s' % (who, len(mods), counts['menu'], counts['direct'], bad))
            check(not pg.errs, '%s：沒有程式錯誤 %s' % (who, pg.errs[:3]))
            pg.context.close()

        # ② 待處理直達 → 某一項 → 圖示頁 → 待處理；手勢與左上角一樣
        for how in ('arrow', 'gesture'):
            pg = page_for('ic-lead')
            pg.click('[data-m-tab="todo"]')
            row = pg.locator('[data-role="m-todo"] [data-target^="#/attendance/approve"]').first
            row.wait_for(timeout=8000)
            row.click()
            check(wait_hash(pg, '#/attendance/approve') == '#/attendance/approve', '%s：從待處理直接到那一項' % how)
            pg.wait_for_function("() => document.querySelector('.m-title').textContent === '核定工時'", timeout=8000)
            check(menu(pg).count() == 0, '%s：不先經過圖示頁，標題是那一項的名稱' % how)
            pg.wait_for_timeout(900)  # 嵌入頁登入後自己疊了歷史
            seq = []
            for want in ('#/attendance', '#/todo'):
                back(pg, how)
                seq.append(wait_hash(pg, want))
            check(seq == ['#/attendance', '#/todo'], '%s：返回順序 圖示頁 → 待處理：%s' % (how, seq))
            check(len(state['hits']) == 1, '%s：嵌入頁只載入一次：%d' % (how, len(state['hits'])))
            pg.context.close()

        # ③ 嵌入頁裡自己換好幾次分頁（每次都疊歷史），返回照樣一次到圖示頁；來回三輪不卡、嵌入頁不重載
        for how in ('arrow', 'gesture'):
            pg = page_for('ic-lead')
            ok, lens = [], []
            for k in range(3):
                tile(pg, 'attendance')
                pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=8000)
                pg.click('[data-role="icon-tile"][data-view="request"]')
                pg.wait_for_function("() => document.querySelector('.m-title').textContent === '申請審核'")
                pg.wait_for_timeout(300)
                for t in ('qr', 'roster'):
                    frame(pg).evaluate('(t) => window.goTab(t)', t)
                    pg.wait_for_function('(t) => location.hash.endsWith(t)', arg='/' + t, timeout=5000)
                ok.append(title(pg) == '員工名冊')
                pg.wait_for_timeout(200)
                lens.append(pg.evaluate('() => history.length'))
                back(pg, how); ok.append(wait_hash(pg, '#/attendance') == '#/attendance')
                pg.wait_for_selector('[data-role="icon-tile"]:visible')
                back(pg, how); ok.append(wait_hash(pg, '#/apps') == '#/apps')
            check(all(ok), '%s：嵌入頁裡換分頁後返回三輪都正確 %s' % (how, ok))
            check(lens[2] <= lens[1] + 4, '%s：歷史沒有越按越長：%s' % (how, lens))
            check(len(state['hits']) == 1, '%s：三輪嵌入頁只載入一次：%d' % (how, len(state['hits'])))
            pg.context.close()

        # ③b 用很久、歷史到瀏覽器上限（50 筆）之後，返回還是對的
        for how in ('arrow', 'gesture'):
            pg = page_for('ic-lead')
            for _ in range(26):
                pg.click('[data-m-tab="todo"]')
                pg.click('[data-m-tab="apps"]')
            tile(pg, 'attendance')
            pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=8000)
            pg.click('[data-role="icon-tile"][data-view="request"]')
            pg.wait_for_timeout(700)
            for t in ('qr', 'roster', 'device'):
                frame(pg).evaluate('(t) => window.goTab(t)', t)
                pg.wait_for_function('(t) => location.hash.endsWith(t)', arg='/' + t, timeout=5000)
            pg.wait_for_timeout(300)
            n = pg.evaluate('() => history.length')
            back(pg, how); a = wait_hash(pg, '#/attendance')
            pg.wait_for_timeout(300)
            back(pg, how); b = wait_hash(pg, '#/apps')
            check(n == 50 and (a, b) == ('#/attendance', '#/apps'), '%s：歷史滿 50 筆後返回照樣正確：%s' % (how, [n, a, b]))
            pg.context.close()

        # ④ 快速進出：圖示頁點某一項，看到的一定是那一項（不會被嵌入頁晚到的訊息拉走）
        pg = page_for('ic-lead')
        tile(pg, 'attendance')
        pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=8000)
        bad = []
        for v in ('qr', 'overview', 'device', 'approve', 'notice', 'qr'):
            pg.click('[data-role="icon-tile"][data-view="%s"]' % v)
            pg.wait_for_timeout(700)
            got = frame(pg).inner_text('#b')
            if hash_(pg) != '#/attendance/' + v or not got.endswith('：' + v):
                bad.append((v, hash_(pg), got))
            back(pg, 'gesture' if len(v) % 2 else 'arrow')
            wait_hash(pg, '#/attendance')
        check(not bad, '點哪一項就是哪一項 %s' % bad)
        pg.context.close()

        # ⑤ 要選門市 → 露出嵌入頁；選好後變回圖示頁；連不上（完全沒訊息）也會露出
        pg = page_for('ic-lead', mode='pick')
        tile(pg, 'storeops')
        check(pg.locator('[data-role="menu-wait"]:visible').count() == 1, '等嵌入頁時顯示載入中')
        pg.wait_for_selector('iframe', state='visible', timeout=3000)
        check(pg.locator('iframe').bounding_box()['height'] > 300 and pg.locator('[data-role="menu-wait"]:visible').count() == 1, '「載入中」還在的時候就看得到嵌入頁（選門市不用等）')
        pg.wait_for_selector('[data-role="menu-wait"]', state='hidden', timeout=8000)
        box = pg.locator('iframe').bounding_box()
        check(box and box['height'] > 300 and pg.locator('iframe').is_visible(), '要選門市：露出嵌入頁原本的畫面 %s' % box)
        check(pg.locator('[data-role="view-nav"] .vt-link:visible').count() == 1, '露出時「在新分頁開啟」仍看得到')
        frame(pg).evaluate('() => window.pickStore()')
        pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=5000)
        check(len(items(pg)) == 9 and not pg.locator('iframe').is_visible(), '選好門市 → 換成圖示頁')
        link = pg.locator('[data-role="icon-menu"] a[data-vt-link]')
        check(link.is_visible() and link.get_attribute('target') == '_blank', '「在新分頁開啟」在圖示頁下方')
        check(pg.locator('[data-role="icon-tile"][data-view="brandnew"] svg').count() == 1, '沒有登記的新功能也有預設圖示')
        # 換店：項目變少
        frame(pg).evaluate("() => window.setItems(['home','cashbook','inventory'])")
        pg.wait_for_function("() => document.querySelectorAll('[data-role=\"icon-tile\"]').length === 3")
        check(items(pg) == ['home', 'cashbook', 'inventory'], '換店後項目變少，圖示頁跟著更新')
        pg.click('[data-role="icon-tile"][data-view="inventory"]')
        wait_hash(pg, '#/storeops/inventory')
        pg.wait_for_timeout(400)
        frame(pg).evaluate("() => window.setItems(['home','cashbook'])")
        pg.wait_for_function("() => [...document.querySelectorAll('[data-role=\"view-nav\"] .nav-item')].length === 2", timeout=5000)
        check(tabs(pg).count() == 2 and wait_hash(pg, '#/storeops/home') == '#/storeops/home', '目前這一項沒了、只剩兩項 → 上方切換，停在嵌入頁現在的那一項：%s' % hash_(pg))
        back(pg, 'gesture')
        check(wait_hash(pg, '#/apps') == '#/apps', '沒有圖示頁了 → 返回直接到功能頁：%s' % hash_(pg))
        pg.context.close()
        pg = page_for('ic-lead', mode='dead')
        tile(pg, 'schedule')
        pg.wait_for_selector('[data-role="menu-wait"]', state='hidden', timeout=12000)
        check(pg.locator('iframe').is_visible(), '嵌入頁一直沒回應 → 露出嵌入頁，不卡在讀取中')
        back(pg, 'arrow')
        check(wait_hash(pg, '#/apps') == '#/apps', '沒回應時也能返回')
        pg.context.close()

        # ⑥ 直接打開網址、重新整理
        pg = page_for('ic-lead')
        pg.goto(base + '/index.html?x=1#/attendance/request')
        is_req = "() => document.querySelector('.m-title') && document.querySelector('.m-title').textContent === '申請審核'"
        pg.wait_for_function(is_req, timeout=10000)
        pg.wait_for_timeout(700)
        pg.reload()
        pg.wait_for_function(is_req, timeout=10000)
        pg.wait_for_timeout(700)
        back(pg, 'gesture'); a = wait_hash(pg, '#/attendance')
        back(pg, 'gesture'); b = wait_hash(pg, '#/home')
        check((a, b) == ('#/attendance', '#/home'), '從連結打開、重新整理後返回：圖示頁 → 首頁：%s' % [a, b])
        pg.context.close()

        # ⑦ 量版面：390／375／320 × 標準／特大
        for w in (390, 375, 320):
            for fz in (1, 3):
                pg = page_for('admin', width=w, fz=fz)
                bad = {}
                tag = '%d_%s' % (w, '標準' if fz == 1 else '特大')
                pg.wait_for_timeout(700)
                if pg.evaluate("() => document.documentElement.getAttribute('data-fz')") != str(fz): bad['字級沒套上'] = fz
                for name, act in (('首頁', None), ('功能', 'apps'), ('待處理', 'todo'), ('我', 'account')):
                    if act: pg.click('[data-m-tab="%s"]' % act)
                    pg.wait_for_timeout(500)
                    r = pg.evaluate(MEASURE)
                    if r: bad[name] = r
                    shot(pg, '%s_%s' % (name, tag))
                for mid, name in (('attendance', '考勤管理'), ('storeops', '營運工具'), ('payroll', '薪酬計算'), ('audit-stock', '盤點抽查')):
                    tile(pg, mid)
                    pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=8000)
                    r = pg.evaluate(MEASURE)
                    if r: bad[name] = r
                    shot(pg, '圖示頁_%s_%s' % (name, tag))
                if fz == 3 and pg.evaluate("() => parseFloat(getComputedStyle(document.querySelector('.ma-icon')).fontSize)") != 19.5: bad['圖示格字級'] = '不是 15×1.3'
                tile(pg, 'attendance')
                pg.click('[data-role="icon-tile"][data-view="summary"]')
                pg.wait_for_timeout(400)
                r = pg.evaluate(MEASURE)
                if r: bad['某一項'] = r
                shot(pg, '某一項_%s' % tag)
                check(not bad, '%d 寬、字體%s：不橫捲、字沒被切 %s' % (w, '標準' if fz == 1 else '特大', json.dumps(bad, ensure_ascii=False)))
                # 驗收回饋（2026-12-24）：「功能」頁紅色數字離卡片右緣 ≥12px；同仁名單的篩選鈕、下拉、搜尋框都 ≥44 高
                pg.click('[data-m-tab="apps"]')
                pg.wait_for_selector('[data-role="m-grid"][data-kind="apps"] .m-tile .badge:visible', timeout=8000)
                gaps = pg.evaluate("""() => [...document.querySelectorAll('.m-duo .m-tile .badge')].filter((b) => b.getClientRects().length)
                  .map((b) => Math.round((b.closest('.m-duo').getBoundingClientRect().right - b.getBoundingClientRect().right) * 10) / 10)""")
                check(gaps and min(gaps) >= 11.9, '%s：功能頁紅色數字離卡片右緣 ≥12px %s' % (tag, gaps))
                tile(pg, 'staff')
                pg.click('[data-role="icon-tile"][data-view="list"]')
                pg.wait_for_selector('.stf-search:visible', timeout=8000)
                hs = pg.evaluate("""() => [...document.querySelectorAll('.stf-tag, .stf-sel, .stf-search, .stf-priv')].filter((e) => e.getClientRects().length)
                  .map((e) => [e.className.split(' ')[0], Math.round(e.getBoundingClientRect().height * 10) / 10])""")
                check(len(hs) >= 4 and all(h >= 43.9 for _, h in hs), '%s：同仁名單篩選鈕、下拉、搜尋框高 ≥44 %s' % (tag, hs))
                pg.context.close()

        # ⑧ 電腦寬度：#/<功能> 照舊是第一個分頁、分頁列全在、沒有圖示頁；圖示頁跨成電腦寬度也接得上
        pg = page_for('admin', width=1280, height=800)
        pg.goto(base + '/index.html?x=1#/pnl')
        pg.wait_for_selector('[data-role="view-nav"] .nav-item.is-active')
        check(menu(pg).count() == 0 and tabs(pg).count() == 4, '電腦版沒有圖示頁、分頁列照舊')
        pg.context.close()
        pg = page_for('admin')
        tile(pg, 'pnl')
        pg.wait_for_selector('[data-role="icon-tile"]:visible')
        pg.set_viewport_size({'width': 1100, 'height': 800})
        pg.wait_for_selector('[data-role="view-nav"] .nav-item.is-active')
        check(menu(pg).count() == 0 and hash_(pg) == '#/pnl/month', '圖示頁轉成電腦寬度 → 打開那個功能的第一個分頁：%s' % hash_(pg))
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.wait_for_selector('[data-role="icon-tile"]:visible')
        check(wait_hash(pg, '#/pnl') == '#/pnl' and tabs(pg).count() == 0 and title(pg) == '損益試算', '圖示頁轉電腦寬再轉回手機 → 回到圖示頁：%s %s' % (hash_(pg), title(pg)))
        back(pg, 'arrow')
        check(wait_hash(pg, '#/apps') == '#/apps', '轉回手機寬度，返回一次就到功能頁：%s' % hash_(pg))
        pg.context.close()

        # ⑨ 跨 860px 來回：停在圖示頁的回圖示頁、停在某一項的仍在那一項，歷史都不多一筆
        length = lambda pg: pg.evaluate('() => history.length')

        def rotate(pg):
            pg.set_viewport_size({'width': 1100, 'height': 800})
            pg.wait_for_selector('.m-bar', state='hidden')
            pg.wait_for_timeout(400)
            pg.set_viewport_size({'width': 390, 'height': 844})
            pg.wait_for_selector('.m-bar:visible')
            pg.wait_for_timeout(700)

        pg = page_for('admin')
        for how in ('arrow', 'gesture'):
            # 圖示頁（還沒進過任何一項＝模組沒掛載）
            tile(pg, 'pnl')
            pg.wait_for_selector('[data-role="icon-tile"]:visible')
            n0 = length(pg)
            rotate(pg)
            a = (menu(pg).count(), hash_(pg), length(pg) - n0)
            rotate(pg)
            check(a == (1, '#/pnl', 0) and (menu(pg).count(), hash_(pg), length(pg) - n0) == (1, '#/pnl', 0),
                  '圖示頁來回轉兩次都停在圖示頁、歷史不變（%s）：%s' % (how, a))
            back(pg, how)
            check(wait_hash(pg, '#/apps') == '#/apps', '轉完返回（%s）一次到功能頁：%s' % (how, hash_(pg)))
            # 某一項；返回圖示頁（模組已掛載）後再轉
            tile(pg, 'pnl')
            pg.wait_for_selector('[data-role="icon-tile"]:visible')
            pg.click('[data-role="icon-tile"][data-view="dashboard"]')
            wait_hash(pg, '#/pnl/dashboard')
            pg.wait_for_timeout(500)
            n0, t0 = length(pg), title(pg)
            rotate(pg)
            a = (menu(pg).count(), hash_(pg), title(pg), tabs(pg).count(), length(pg) - n0)
            check(a == (0, '#/pnl/dashboard', t0, 0, 0), '某一項轉完仍在那一項、歷史不變（%s）：%s' % (how, a))
            back(pg, how)
            wait_hash(pg, '#/pnl')
            n0 = length(pg)
            rotate(pg)
            a = (menu(pg).count(), hash_(pg), length(pg) - n0)
            check(a == (1, '#/pnl', 0), '從某一項返回圖示頁後轉 → 還是圖示頁、歷史不變（%s）：%s' % (how, a))
            pg.click('[data-role="icon-tile"][data-view="month"]')
            check(wait_hash(pg, '#/pnl/month') == '#/pnl/month' and menu(pg).count() == 0, '轉完點圖示照樣進得去：%s' % hash_(pg))
            back(pg, how)
            b = wait_hash(pg, '#/pnl')
            back(pg, how)
            check((b, wait_hash(pg, '#/apps')) == ('#/pnl', '#/apps'), '返回順序：圖示頁 → 功能頁（%s）：%s' % (how, [b, hash_(pg)]))
        pg.context.close()
        # 分頁由嵌入頁傳來的功能：圖示頁來回轉也回圖示頁，嵌入頁不重新載入
        pg = page_for('ic-lead')
        tile(pg, 'attendance')
        pg.wait_for_selector('[data-role="icon-tile"]:visible', timeout=8000)
        pg.wait_for_timeout(500)
        n0, loads = length(pg), len(state['hits'])
        rotate(pg)
        a = (menu(pg).count(), hash_(pg), length(pg) - n0, len(state['hits']) - loads)
        check(a == (1, '#/attendance', 0, 0), '嵌入頁功能的圖示頁來回轉：仍是圖示頁、歷史不變、不重新載入：%s' % (a,))
        back(pg, 'gesture')
        check(wait_hash(pg, '#/apps') == '#/apps', '轉完返回一次到功能頁：%s' % hash_(pg))
        pg.context.close()

        # 還在「載入中」就返回：舊的等待計時器（8 秒）不可以把之後打開的圖示頁收掉（2026-12-24）
        pg = page_for('admin', mode='dead')
        tile(pg, 'attendance')
        pg.wait_for_selector('[data-role="menu-wait"]')
        pg.wait_for_timeout(600)
        back(pg, 'gesture')
        wait_hash(pg, '#/apps')
        tile(pg, 'pnl')
        pg.wait_for_selector('[data-role="icon-tile"]:visible')
        n0 = pg.locator('[data-role="icon-tile"]:visible').count()
        pg.wait_for_timeout(8500)
        n1 = pg.locator('[data-role="icon-tile"]:visible').count()
        check(n0 > 2 and n1 == n0, '載入中返回再開別的功能：過 8 秒圖示頁還在 %s → %s' % (n0, n1))
        pg.context.close()
        pg = page_for('admin', mode='dead')
        tile(pg, 'attendance')
        pg.wait_for_selector('[data-role="menu-wait"]')
        pg.wait_for_timeout(5000)
        back(pg, 'gesture')
        wait_hash(pg, '#/apps')
        tile(pg, 'attendance')
        pg.wait_for_timeout(4500)
        check(pg.locator('[data-role="menu-wait"]:visible').count() == 1, '載入中返回再開同一個功能：重新等，沒被舊的計時器提早收掉')
        pg.context.close()

        br.close()
    check(not mock.leaked, '沒有任何請求流到真後端 %s' % mock.leaked[:3])
    httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
