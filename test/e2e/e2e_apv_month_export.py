#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：表單簽核「我的單」「全部單據」的月份分段小計、匯出 CSV／PDF（2026-12-30）。全程 mock 後端、全部假資料、擋外網。
桌機 1280 與手機 375 各走一遍。規則：作廢、退回、撤回不計入張數與金額，清單照常顯示並加註張數。
匯出 PDF 用列印版面＋window.print()：這裡把 window.print 換成計數，再用列印媒體截圖、page.pdf 存一份。
截圖、PDF、CSV 存 APV_SHOTS（預設系統暫存資料夾 apv-month-shots，不進 repo）。
"""
import datetime as dt
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shots_apv_ui as S
from common import check, finish, login, start_server
from playwright.sync_api import sync_playwright

PORT = 8847
SHOT_DIR = os.environ.get('APV_SHOTS') or os.path.join(tempfile.gettempdir(), 'apv-month-shots')
CU = {'unit': 'demo-js', 'unit_name': '示範金山店', 'brand_name': '示範品牌'}
MINE = '.apl-root[data-scope="mine"]'
ALLR = '.apl-root[data-scope="all"]'
NO_REASON = 'APV-261005-012'   # 清單最後一張
NOTE = '（另有作廢／退回／撤回 %d 張不計入）'


def utc(mo, d, h=4, mi=0):
    return int(dt.datetime(2026, mo, d, h, mi, tzinfo=dt.timezone.utc).timestamp() * 1000)


def mk(fid, status, amount, created, own='admin', cost=None, ftype='advance'):
    snd = S.ME if own == 'admin' else S.SND1
    body = {'spend_date': '2026-12-01', 'category': 'supplies', 'amount': amount, 'desc': '示範事由 ' + fid, 'payee': 'self'}
    if ftype == 'personnel':
        body = {'kind': 'leave', 'effective': '2027-01-10', 'from': {'unit': '示範總部', 'title': '店員'}, 'to': {}, 'reason': '示範'}
    f = S.mk_form(fid, ftype, status, snd, amount, body, 5)
    f['created_at'] = f['updated_at'] = created
    f['own'] = own
    f['files'] = []
    if cost:
        f['cost_unit'] = cost
    return f


FORMS = [
    mk('APV-261220-001', 'done', 1000, utc(12, 20)),
    mk('APV-261219-002', 'signing', 200, utc(12, 19), cost=CU),
    mk('APV-261218-003', 'signing', None, utc(12, 18), ftype='personnel'),
    mk('APV-261217-004', 'done', 40, utc(12, 17), own='lead'),
    mk('APV-261215-005', 'voided', 5000, utc(12, 15)),
    mk('APV-261214-006', 'rejected', 600, utc(12, 14), cost=CU),
    mk('APV-261213-007', 'withdrawn', 70, utc(12, 13)),
    mk('APV-261201-008', 'done', 30, utc(11, 30, 16, 30)),   # UTC 11/30 16:30＝台北 12/1
    mk('APV-261130-009', 'done', 2, utc(11, 30, 15, 59)),    # 台北 11/30 23:59
    mk('APV-261115-010', 'done', 111, utc(11, 15)),
    mk('APV-261110-011', 'voided', 9, utc(11, 10)),
    mk('APV-261005-012', 'voided', 8, utc(10, 5)),           # 整個月都是排除狀態
]


def month_of(f):
    return dt.datetime.fromtimestamp((f['created_at'] / 1000) + 8 * 3600, dt.timezone.utc).strftime('%Y-%m')


class M(S.M):
    def __init__(self, base):
        super().__init__(base, empty=True)
        self.apv_state['forms'] = sorted(FORMS, key=lambda f: -f['created_at'])
        self.apv_state['events'] = {f['id']: [] for f in FORMS}

    def apv_action(self, action, payload, token=''):
        who = (token or '').replace('e2e-token-', '')
        if action in ('apvMine', 'apvList'):
            self.apv_state['calls'].append((action, dict(payload), who))
            lst = [f for f in self.apv_state['forms']
                   if (action == 'apvList' or f['own'] == who)
                   and (not payload.get('status') or f['status'] == payload['status'])
                   and (not payload.get('type') or f['type'] == payload['type'])
                   and (not payload.get('month') or month_of(f) == payload['month'])]
            return {'ok': True, 'data': {'forms': [self.out(f, who, note=True) for f in lst]}}
        if action == 'apvGet' and payload.get('id') == NO_REASON:   # 這一張的事由永遠讀不到
            self.apv_state['calls'].append((action, dict(payload), who))
            return {'ok': False, 'error': 'not_found'}
        return super().apv_action(action, payload, token)


def heads(page, root):
    """月份標題（只取第一行文字，各單位小計另外讀）"""
    return page.locator('%s [data-role="apv-month-sec"]' % root).evaluate_all(
        'els => els.map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(""))')


def units(page):
    return page.locator('%s [data-role="apv-month-unit"]' % MINE).all_inner_texts()


def summary(page):
    return page.inner_text('%s [data-role="apv-summary"]' % MINE)


def wait_reasons(page, root):
    for i in range(page.locator('%s [data-role="apv-card"]' % root).count()):
        page.locator('%s [data-role="apv-card"]' % root).nth(i).scroll_into_view_if_needed()
    page.wait_for_function("(r) => !document.querySelector(r + ' [data-role=\"apv-reason\"].is-wait')", arg=root, timeout=15000)
    page.evaluate('window.scrollTo(0, 0)')


def no_overflow(page, label):
    over = page.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
    check(over <= 0, '%s：沒有橫向溢出（多 %s px）' % (label, over))


def narrow(page, label, width):
    """320px（小手機）標準與特大字級都不可橫向溢出；量完切回原本寬度。只在手機那一輪做"""
    if width > 860:
        return
    page.set_viewport_size({'width': 320, 'height': 700})
    for fz in (1, 3):
        page.evaluate("v => document.documentElement.setAttribute('data-fz', String(v))", fz)
        page.wait_for_timeout(200)
        over = page.evaluate("""() => {
          const w = document.documentElement.clientWidth, extra = document.documentElement.scrollWidth - w;
          const who = extra > 0 ? [...document.querySelectorAll('.apl-root *')].filter((e) => !e.closest('.apl-tagrow') && e.getBoundingClientRect().right > w + 0.5)
            .slice(0, 4).map((e) => `${e.tagName}.${e.className}=${Math.round(e.getBoundingClientRect().right)}`) : [];
          return {extra, who};
        }""")
        check(over['extra'] <= 0, '320 寬%s %s：沒有橫向溢出（多 %s px %s）' % ('（特大字）' if fz == 3 else '', label, over['extra'], over['who']))
    page.screenshot(path=os.path.join(SHOT_DIR, '320-%s.png' % label), full_page=True)
    page.evaluate("() => document.documentElement.setAttribute('data-fz', '1')")
    page.set_viewport_size({'width': width, 'height': 900})


def tappable(page, sel, label, width):
    b = page.locator(sel).bounding_box()
    tall = 34 if width <= 860 else 1   # 手指點的大小只在手機要求；桌機的文字連結本來就矮
    check(b is not None and b['x'] >= 0 and b['x'] + b['width'] <= width and b['height'] >= tall, '%s：%s 看得到、點得到 %s' % (width, label, b))


def pdf_of(page, button, name, width):
    """按匯出 PDF → 檢查叫出列印 → 列印媒體截圖＋存 PDF；回列印版面的文字"""
    n = page.evaluate('window.__printed')
    page.click(button)
    page.wait_for_function('(n) => window.__printed > n', arg=n, timeout=15000)   # 全部單據會先補讀事由
    check(page.evaluate('window.__printed') == n + 1, '%s：按匯出 PDF 叫出 window.print' % name)
    page.emulate_media(media='print')
    page.set_viewport_size({'width': 690, 'height': 980})   # A4 扣掉邊界的寬度
    hidden = page.evaluate("() => [...document.body.children].filter(e => e.id !== 'apv-list-print' && getComputedStyle(e).display !== 'none').map(e => e.tagName + '#' + e.id)")
    check(hidden == [], '%s：列印時導覽、按鈕、清單都藏起來 %s' % (name, hidden))
    text = page.inner_text('#apv-list-print')
    # 每列的（單號, 第三欄）要在存 PDF 之前讀：page.pdf 之後 afterprint 就把列印節點清掉了
    cells = page.evaluate("() => [...document.querySelectorAll('#apv-list-print tr[data-role=\"print-item\"]')].map((r) => [r.cells[0].textContent, r.cells[2].textContent])")
    page.screenshot(path=os.path.join(SHOT_DIR, '%s-print.png' % name), full_page=True)
    layout = page.evaluate("""() => {
      const root = document.getElementById('apv-list-print');
      const tables = [...root.querySelectorAll('table')];
      const widths = tables.map((t) => [...t.tHead.rows[1].cells].map((c) => Math.round(c.getBoundingClientRect().width)).join());
      // 放大成最長的金額與狀態再量：不可斷行的格子不能超出欄寬
      const amounts = [...root.querySelectorAll('td.r, th.r')];
      const keep = amounts.map((c) => c.textContent);
      amounts.forEach((c) => { c.textContent = '1,234,567'; });
      const over = [...root.querySelectorAll('.r, .n')].filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.textContent);
      amounts.forEach((c, i) => { c.textContent = keep[i]; });
      return {tables: tables.length, widths: [...new Set(widths)], over, page: document.documentElement.scrollWidth, vw: window.innerWidth};
    }""")
    check(layout['tables'] > 1 and len(layout['widths']) == 1, '%s：各月表格欄寬一致 %s' % (name, layout['widths']))
    check(layout['over'] == [] and layout['page'] <= layout['vw'], '%s：單號、金額、日期不超出欄寬，整頁不超寬 %s' % (name, layout))
    path = os.path.join(SHOT_DIR, '%s.pdf' % name)
    page.pdf(path=path, prefer_css_page_size=True)
    check(os.path.getsize(path) > 3000, '%s：PDF 存檔 %s' % (name, path))
    page.emulate_media(media='screen')
    page.set_viewport_size({'width': width, 'height': 900})
    return text, cells


def run(browser, base, width):
    ext = []
    ctx = browser.new_context(viewport={'width': width, 'height': 900}, accept_downloads=True, timezone_id='America/Los_Angeles')   # 瀏覽器時區故意不是台北
    ctx.add_init_script('window.__printed = 0; window.print = () => { window.__printed += 1; };')
    page = ctx.new_page()
    page.route(S.EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
    mock = M(base)
    mock.install(page)
    login(page, base, 'admin', '?ui=new')

    # ── 我的單 ──
    page.goto(base + '/index.html?ui=new#/approvals/mine')
    page.wait_for_selector('%s [data-role="apv-month-sec"]' % MINE, timeout=15000)
    wait_reasons(page, MINE)
    check(heads(page, MINE) == ['2026-12・4 張・小計 1,230 元' + NOTE % 3, '2026-11・2 張・小計 113 元' + NOTE % 1, '2026-10・0 張・小計 0 元' + NOTE % 1],
          '%s 我的單：月份分段（台北時間換月、排除三種狀態）%s' % (width, heads(page, MINE)))
    check(summary(page) == '6 張・共 1,343 元' + NOTE % 5, '%s 我的單：上方總計＝月小計相加 %s' % (width, summary(page)))
    check(sorted(units(page)) == sorted(['示範總部 3 張 1,030 元', '示範品牌・示範金山店 1 張 200 元']), '%s 我的單：各單位小計 %s' % (width, units(page)))
    check(page.locator('%s [data-role="apv-card"]' % MINE).count() == 11, '%s 我的單：被排除的單仍在清單（11 張）' % width)
    no_overflow(page, '%s 我的單' % width)
    for sel, label in (('#apl-month', '月份下拉'), ('#apl-unit', '單位下拉'), ('[data-role="apv-mine-csv"]', '匯出 CSV'), ('[data-role="apv-mine-pdf"]', '匯出 PDF')):
        tappable(page, sel, label, width)
    if width > 860:
        box = lambda s: page.locator('%s %s' % (MINE, s)).bounding_box()
        sm, btn, expw, bar = box('[data-role="apv-summary"]'), box('[data-role="apv-mine-csv"]'), box('[data-role="apv-mine-export"]'), box('[data-role="apv-toolbar"]')
        same_row = abs(sm['y'] - expw['y']) < 30
        check(not same_row or abs((sm['y'] + sm['height'] / 2) - (btn['y'] + btn['height'] / 2)) <= 1.5, '%s：總計句與匯出按鈕中線對齊 %s %s' % (width, sm, btn))
        check(abs((expw['x'] + expw['width']) - (bar['x'] + bar['width'])) <= 1, '%s：匯出那組靠右對齊工具列 %s %s' % (width, expw, bar))
    page.screenshot(path=os.path.join(SHOT_DIR, 'mine-%d.png' % width), full_page=True)
    narrow(page, '我的單', width)

    page.select_option('#apl-month', '2026-12')
    check(len(heads(page, MINE)) == 1 and summary(page) == '4 張・共 1,230 元' + NOTE % 3, '%s 選月份：只剩 12 月 %s' % (width, summary(page)))
    page.select_option('#apl-unit', '示範品牌・示範金山店')
    check(heads(page, MINE) == ['2026-12・1 張・小計 200 元' + NOTE % 1], '%s 選單位（費用歸屬）%s' % (width, heads(page, MINE)))

    with page.expect_download() as d:
        page.click('[data-role="apv-mine-csv"]')
    check(d.value.suggested_filename == '我的單-2026-12.csv', 'CSV 檔名 %s' % d.value.suggested_filename)
    csv_path = os.path.join(SHOT_DIR, 'mine-%d.csv' % width)
    d.value.save_as(csv_path)
    raw = open(csv_path, 'rb').read()
    check(raw[:3] == b'\xef\xbb\xbf', 'CSV 開頭是 UTF-8 BOM')
    rows = [r.split(',') for r in raw.decode('utf-8-sig').split('\r\n')]
    check(rows[0] == ['月份', '單位', '單號', '種類', '狀態', '金額', '計入小計', '送單日期', '送件人', '不計入張數'], 'CSV 欄位 %s' % rows[0])
    check(rows[1:] == [['2026年12月', '示範品牌・示範金山店', 'APV-261219-002', '個人代墊', '簽核中', '200', '是', '2026-12-19', '示範管理員', ''],
                       ['2026年12月', '示範品牌・示範金山店', 'APV-261214-006', '個人代墊', '已退回', '600', '否', '2026-12-14', '示範管理員', ''],
                       ['2026年12月 小計', '', '', '', '', '200', '', '', '', '1'], ['合計', '', '', '', '', '200', '', '', '', '1']], 'CSV 內容 %s' % rows[1:])

    page.select_option('#apl-unit', '')
    page.select_option('#apl-month', '')
    t, _ = pdf_of(page, '[data-role="apv-mine-pdf"]', 'mine-%d' % width, width)
    check('我的單' in t and '月份：全部月份' in t and '2026-12 小計' + NOTE % 3 in t and '合計 6 張・共 1,343 元' + NOTE % 5 in t and '2026-12-01' in t, '%s 我的單列印版面：標題、條件、小計、合計、台北日期' % width)

    page.click('[data-role="apv-mine-pdf"]')   # 這裡的 window.print 是假的、不會發 afterprint：列印節點會留著
    check(page.locator('#apv-list-print').count() == 1, '%s 匯出後列印節點在' % width)
    page.select_option('#apl-month', '2026-12')
    check(page.locator('#apv-list-print').count() == 0, '%s 換篩選後舊的列印節點清掉' % width)
    page.select_option('#apl-month', '')

    page.click('%s [data-s="voided"]' % MINE)
    page.wait_for_function("() => document.querySelectorAll('.apl-root[data-scope=\"mine\"] [data-role=\"apv-card\"]').length === 3")
    check(summary(page) == '0 張・共 0 元' + NOTE % 3, '%s 點「作廢」：小計 0＋加註 %s' % (width, summary(page)))
    check(page.locator('%s [data-role="apv-status-tags"]' % MINE).is_visible() and page.locator('#apl-month').is_visible(), '%s 點「作廢」：標籤與工具列還在' % width)
    page.click('%s [data-s="handling"]' % MINE)
    page.wait_for_selector('%s [data-role="apv-nomatch"]' % MINE)
    check(page.inner_text('%s [data-role="apv-nomatch"]' % MINE) == '這個條件下沒有單' and page.locator('%s [data-role="apv-status-tags"]' % MINE).is_visible(), '%s 篩到 0 張：空訊息、標籤留著' % width)
    page.screenshot(path=os.path.join(SHOT_DIR, 'mine-%d-empty-filter.png' % width), full_page=True)
    narrow(page, '我的單篩到0張', width)

    # ── 全部單據 ──
    page.goto(base + '/index.html?ui=new#/approvals/all')
    page.wait_for_selector('%s #apv-all-month' % ALLR, timeout=15000)
    page.fill('#apv-all-month', '2026-12')
    page.wait_for_function("() => document.querySelectorAll('.apl-root[data-scope=\"all\"] [data-role=\"apv-card\"]').length === 8")
    check(heads(page, ALLR) == ['2026-12・5 張・小計 1,270 元' + NOTE % 3], '%s 全部單據選月份：一行小計 %s' % (width, heads(page, ALLR)))
    check(page.locator('%s [data-role="apv-month-total"]' % ALLR).count() == 0, '%s 全部單據選了月份：不放合計列' % width)
    page.fill('#apv-all-month', '')
    page.wait_for_function("() => document.querySelectorAll('.apl-root[data-scope=\"all\"] [data-role=\"apv-card\"]').length === 12")
    check(heads(page, ALLR)[:3] == ['2026-12・5 張・小計 1,270 元' + NOTE % 3, '2026-11・2 張・小計 113 元' + NOTE % 1, '2026-10・0 張・小計 0 元' + NOTE % 1], '%s 清空月份：分段 %s' % (width, heads(page, ALLR)))
    total = page.inner_text('%s [data-role="apv-month-total"]' % ALLR)
    check(total == '合計 7 張・共 1,383 元' + NOTE % 5, '%s 清空月份：合計 %s' % (width, total))
    page.fill('#apl-q', 'APV-261217-004')
    check(page.inner_text('%s [data-role="apv-month-total"]' % ALLR) == '合計 1 張・共 40 元', '%s 搜尋後小計跟著變' % width)
    page.fill('#apl-q', '')
    no_overflow(page, '%s 全部單據' % width)
    for sel, label in (('[data-role="apv-all-pdf"]', '匯出 PDF'), ('[data-role="apv-export"]', '匯出 CSV'), ('[data-role="apv-unitsum"]', '單位當月總表')):
        tappable(page, sel, label, width)
    check(page.evaluate("() => document.querySelector('#apv-all-pdf-note span').getClientRects().length") == 1, '%s 全部單據：「儲存為 PDF」那句不拆行' % width)
    if width > 860:   # 表格版的事由是列捲進畫面才讀
        for i in range(page.locator('%s [data-role="apv-card"]' % ALLR).count()):
            page.locator('%s [data-role="apv-card"]' % ALLR).nth(i).scroll_into_view_if_needed()
    page.wait_for_timeout(1500)
    page.evaluate('window.scrollTo(0, 0)')
    page.screenshot(path=os.path.join(SHOT_DIR, 'all-%d.png' % width), full_page=True)
    narrow(page, '全部單據', width)
    before = len(mock.apv_state['calls'])
    t, cells = pdf_of(page, '[data-role="apv-all-pdf"]', 'all-%d' % width, width)
    new = [c[0] for c in mock.apv_state['calls'][before:]]
    check('apvExport' not in [c[0] for c in mock.apv_state['calls']], '%s 全部單據匯出 PDF：沒有送出 apvExport' % width)
    check(set(new) <= {'apvGet'}, '%s 全部單據匯出 PDF：只補讀 apvGet，沒有重讀清單 %s' % (width, new))
    dash = [c[0] for c in cells if c[1] == '—']
    check(len(cells) == 12 and dash == [NO_REASON], '%s 全部單據 PDF：事由全部補齊，只有讀不到的那張印「—」 %s' % (width, dash))
    check('有 1 張的事由讀不到' in t, '%s 全部單據 PDF：有讀不到的註記' % width)
    check(page.inner_text('[data-role="apv-all-pdf"]') == '匯出 PDF' and page.locator('[data-role="apv-all-pdf"]').is_enabled(), '%s 匯出後按鈕恢復' % width)
    check('全部單據' in t and '依送件月份' in t and '列印人：' in t and '現在在誰那裡' in t and '合計 7 張・共 1,383 元' + NOTE % 5 in t, '%s 全部單據列印版面' % width)

    # ── 待我簽（跟「一鍵核定」共用清單骨架）：不分段、沒有月份下拉與匯出；確認清單只列篩選後看得到的單 ──
    extra = [mk('APV-261221-101', 'signing', 300, utc(12, 21), own='lead'), mk('APV-261121-102', 'signing', 40, utc(11, 21), own='lead')]
    extra[1]['sender'] = S.ME
    mock.apv_state['forms'] = extra + mock.apv_state['forms']
    mock.apv_state['events'].update({f['id']: [] for f in extra})
    SIGN = '.apl-root[data-scope="sign"]'
    page.goto(base + '/index.html?ui=new#/approvals/sign')
    page.wait_for_selector('%s [data-role="apv-oneclick"]' % SIGN, state='visible', timeout=15000)
    # 自己的清單仍是剛好兩張；管理員另有「所有人待簽的單」（只能看），兩區分開數、不可重複
    page.wait_for_selector('%s [data-role="apv-peek"] [data-role="apv-card"]' % SIGN, timeout=10000)
    mine = page.locator('%s [data-role="apv-list"] [data-role="apv-card"]' % SIGN).evaluate_all('els => els.map(e => e.dataset.id)')
    peek = page.locator('%s [data-role="apv-peek"] [data-role="apv-card"]' % SIGN).evaluate_all('els => els.map(e => e.dataset.id)')
    check(sorted(mine) == ['APV-261121-102', 'APV-261221-101'], '%s 待我簽：兩張待簽、一鍵核定按鈕出現 %s' % (width, mine))
    want = sorted(f['id'] for f in mock.apv_state['forms'] if f['status'] == 'signing' and f['id'] not in mine)
    check(sorted(peek) == want, '%s 所有人待簽的單：剛好是別人待簽的那幾張 %s' % (width, peek))
    stray = page.locator('#apl-month, [data-role="apv-month-sec"], [data-role="apv-month-total"], [data-role="apv-mine-csv"], [data-role="apv-mine-pdf"], [data-role="apv-all-pdf"]').count()
    check(stray == 0, '%s 待我簽：沒有月份下拉、月份分段、匯出按鈕（多出 %s 個）' % (width, stray))
    check(page.inner_text('%s [data-role="apv-summary"]' % SIGN) == '2 張等你簽・共 340 元', '%s 待我簽：上方摘要照舊' % width)
    narrow(page, '待我簽', width)
    if width > 860:   # 單位下拉只在桌機有
        page.select_option('#apl-unit', S.ME['unit_name'])
    else:
        page.fill('#apl-q', 'APV-261121-102')
    page.click('[data-role="apv-oneclick"]')
    page.wait_for_selector('.dialog [data-role="apv-oc-row"]', timeout=8000)
    ids = page.locator('.dialog [data-role="apv-oc-row"]').evaluate_all('els => els.map(e => e.dataset.id)')
    check(ids == ['APV-261121-102'] and '只列目前篩選出的 1 張' in page.inner_text('.dialog'), '%s 待我簽篩選後：確認清單只列看得到的單 %s' % (width, ids))
    page.locator('.dialog-actions .btn', has_text='取消').click()
    page.wait_for_selector('.dialog', state='detached')
    check(not [c for c in mock.apv_state['calls'] if c[0] == 'apvDecide'], '%s 取消後沒有送出任何核定' % width)

    check(ext == [], '%s：沒有外網請求 %s' % (width, ext))
    check(mock.leaked == [], '%s：沒有打到真後端 %s' % (width, mock.leaked))
    ctx.close()


def run_search(browser, base, width):
    """清單很長、不捲動就用事由搜尋：畫面外的單要自己補讀回來，小計才完整（2026-12-31）"""
    def word(fid, status, amount, created, desc):
        f = mk(fid, status, amount, created)
        f['body']['desc'] = desc
        return f
    forms = [word('APV-261225-%03d' % (100 + i), 'done', 10, utc(12, 25, 0, 59 - i), '示範雜項') for i in range(30)]
    forms += [word('APV-261203-201', 'done', 500, utc(12, 3), '示範紙杯'), word('APV-261202-202', 'signing', 60, utc(12, 2), '示範紙杯'),
              word('APV-261202-203', 'voided', 9000, utc(12, 2, 3), '示範紙杯'), mk(NO_REASON, 'done', 8, utc(10, 5))]
    ctx = browser.new_context(viewport={'width': width, 'height': 900})
    page = ctx.new_page()
    ext = []
    page.route(S.EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
    mock = M(base)
    mock.apv_state['forms'] = forms
    mock.apv_state['events'] = {f['id']: [] for f in forms}
    mock.install(page)
    login(page, base, 'admin', '?ui=new')
    page.goto(base + '/index.html?ui=new#/approvals/mine')
    page.wait_for_selector('%s [data-role="apv-month-sec"]' % MINE, timeout=15000)
    check(page.locator('%s [data-id="APV-261203-201"] [data-role="apv-reason"].is-wait' % MINE).count() == 1, '%s 搜尋前：畫面外那張的事由還沒讀' % width)

    page.fill('#apl-q', '示範紙杯')
    note = '%s [data-role="apv-q-note"]' % MINE
    page.wait_for_function("(s) => (document.querySelector(s) || {textContent: ''}).textContent.startsWith('部分單據')", arg=note, timeout=20000)
    check(page.inner_text(note) == '部分單據的事由還沒讀到（1 張），搜尋結果與小計可能不完整', '%s 有一張讀不到：提示帶張數 %s' % (width, page.inner_text(note)))
    want = ['2026-12・2 張・小計 560 元' + NOTE % 1]
    check(heads(page, MINE) == want and page.locator('%s [data-role="apv-card"]' % MINE).count() == 3, '%s 不捲動直接搜事由：三張都出現 %s' % (width, heads(page, MINE)))
    narrow(page, '搜尋提示', width)

    page.select_option('#apl-month', '2026-12')   # 讀不到的那張在 10 月
    page.wait_for_selector(note, state='detached', timeout=15000)
    check(heads(page, MINE) == want and summary(page) == '2 張・共 560 元' + NOTE % 1, '%s 提示消失後：張數與小計 %s %s' % (width, heads(page, MINE), summary(page)))
    page.fill('#apl-q', '示範雜項')
    page.fill('#apl-q', '示範紙杯')
    ids = [c[1]['id'] for c in mock.apv_state['calls'] if c[0] == 'apvGet']
    check(len(ids) == 34 and len(set(ids)) == 34, '%s 每張單只讀一次（%s 次／%s 張）' % (width, len(ids), len(set(ids))))
    check(ext == [] and mock.leaked == [], '%s 搜尋：沒有外網請求、沒打到真後端 %s %s' % (width, ext, mock.leaked))
    ctx.close()


def main():
    os.makedirs(SHOT_DIR, exist_ok=True)
    httpd, base = start_server(PORT)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in (1280, 375):
            run(browser, base, width)
        for width in (1280, 375):
            run_search(browser, base, width)
        browser.close()
    httpd.shutdown()
    print('截圖／PDF／CSV：' + SHOT_DIR)
    finish()


if __name__ == '__main__':
    main()
