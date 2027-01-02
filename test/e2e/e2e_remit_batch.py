#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：匯款清單「勾選多筆一次標記已匯款」（2027-01-01）。全部假名、全程 mock、零真實網路。

1280 與 390 各跑一次：勾選欄（待填金額沒有）→ 全選與合計 → 換單位清空 → 確認框（筆數、金額、沒帳戶、不會轉帳）→ 未來日期被擋
→ 送出時一筆 conflict，其他照成功、結果列出、清單重讀。另跑：中途斷線（真的走 platform/api.js）停止且不重送、?dryrun=1 不送出也不顯示成功、
360／400／900 寬沒有橫向捲軸。截圖存 REMIT_BATCH_SHOTS（預設系統暫存資料夾的 remitbatch-shots，不進 repo）。
2027-01-02 加：防重複付款（1280 與 390）——標記成功但重讀還沒回來／失敗、結果不明，匯出都拿不到那一筆。
"""
import datetime
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, check, finish, login, start_server

from playwright.sync_api import sync_playwright

PORT = 8838
SHOT_DIR = os.environ.get('REMIT_BATCH_SHOTS') or os.path.join(tempfile.gettempdir(), 'remitbatch-shots')
LONG = '丙地區非常非常長的範例冷凍食品原物料供應股份有限公司測試分公司'
BANK = {'bank_code': '000', 'bank_name': '範例銀行', 'branch': '', 'acct_name': '範例', 'acct_no': '0001000200030004'}


def mk(id_, payee, date, amount, **over):
    r = {'id': id_, 'rev': 1, 'type': 'unitpay', 'type_name': '單位請款', 'unit': 'u-a', 'unit_name': '測試甲店', 'payee': payee, 'vendor_name': payee,
         'date': date, 'date_label': '希望付款日', 'desc': '假款項' + id_, 'category': '雜支', 'amount': amount, 'state': 'pending',
         'bank': BANK, 'self_pay': False, 'accountants': [], 'mine': False, 'own': False}
    r.update(over)
    return r


EXTRA = {'extra': True, 'date_label': '付款日'}


def rows():
    return [
        mk('A1', '王小明', '2026-12-20', 1000, type='advance', type_name='個人代墊', self_pay=True, bank=None, date_label='支出日'),
        mk('A2', LONG, '2026-12-25', 1234567, rev=4),
        mk('A3', '甲水電行', '2026-12-26', 3000, bank=None, type='manual', type_name='手動匯款', kind='manual', rev=2, **EXTRA),
        mk('RC0001@2026-12', '甲房東', '2026-12-28', 25000, rev=0, type='recur', type_name='例行款', kind='recur', virtual=True, **EXTRA),
        mk('A5', '待填電力公司', '2026-12-28', None, need_amount=True, can_manage=True, type='recur', type_name='例行款', kind='recur', **EXTRA),
        mk('P1', '甲水電行', '2026-12-01', 500, state='paid', paid={'date': '2026-12-22', 'by_name': '王會計'}),
        mk('B1', '乙店廠商', '2026-12-10', 9000, unit='u-b', unit_name='測試乙店'),
    ]


PICKABLE = {'A1', 'A2', 'A3', 'RC0001@2026-12'}


class BatchMock(MockBackend):
    def __init__(self, base, conflict=(), drop=(), hold=()):
        super().__init__(base)
        self.hold = set(hold)   # 這些單號的請求先扣著不回，測「送出中」
        self.held = []
        self.rows = rows()
        self.marks = []
        self.conflict = set(conflict)
        self.drop = set(drop)   # 這些單號的請求直接斷線（不回應）
        self.busy = set()       # 這些單號回 BUSY（結果不明）
        self.hold_list = False  # 清單重讀先扣著不回
        self.held_list = []
        self.fail_list = False  # 清單重讀回失敗

    def release_list(self):
        self.hold_list = False
        for route in self.held_list:
            super()._route(route)
        self.held_list = []

    def _route(self, route):
        body = route.request.post_data or ''
        if self.hold_list and '"apvRemitList"' in body:
            self.held_list.append(route)
            return
        if '"apvRemitMark"' in body:
            payload = json.loads(body).get('payload') or {}
            if payload.get('id') in self.drop:
                self.marks.append(payload)
                route.abort()
                return
            if payload.get('id') in self.hold:
                self.hold.discard(payload.get('id'))
                self.held.append(route)
                return
        super()._route(route)

    def release(self):
        for route in self.held:
            super()._route(route)
        self.held = []

    def apv_action(self, action, payload, token=''):
        if action == 'apvRemitList':
            if self.fail_list:
                return {'ok': False, 'error': '請求逾時，請稍後再試', 'data': None}
            n =sum(1 for r in self.rows if r['state'] == 'pending')
            return {'ok': True, 'data': {'rows': self.rows, 'summary': {'pending': n, 'paid': len(self.rows) - n}, 'can_add': True, 'today': '2026-12-23', 'month': '2026-12'}}
        if action == 'apvRemitMark':
            self.marks.append(payload)
            if payload['id'] in self.busy:
                return {'ok': False, 'error': 'BUSY', 'data': None}
            if payload['id'] in self.conflict:
                return {'ok': False, 'error': 'conflict', 'message': '', 'data': None}
            for r in self.rows:
                if r['id'] == payload['id']:
                    r['state'] = 'paid'
                    r['paid'] = {'date': payload['paid_date'], 'by_name': '王會計'}
            return {'ok': True, 'data': {'status': 'done', 'paid_date': payload['paid_date']}}
        return super().apv_action(action, payload, token)


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.wait_for_timeout(400)   # 等對話框動畫與提示
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=not page.locator('.dialog').count())


def no_hscroll(page, label):
    w = page.evaluate('[document.documentElement.scrollWidth, window.innerWidth]')
    check(w[0] <= w[1], '%s：沒有橫向捲軸（%d ≤ %d）' % (label, w[0], w[1]))
    d = page.evaluate("Array.from(document.querySelectorAll('.dialog, .dialog-body, .rmx-scroll')).filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className)")
    check(d == [], '%s：對話框與表格框內也沒有橫向溢出 %s' % (label, d))


def boxes(page):
    return set(page.locator('input[data-role="pick"]').evaluate_all('els => els.map(e => e.dataset.id)'))


def open_list(browser, base, mock, width, height, query=''):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    mock.install(page)
    login(page, base, 'admin', query)
    if width <= 860:
        page.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
    page.evaluate("location.hash = '#/remit/list'")
    page.wait_for_selector('[data-role="remit-row"]', timeout=10000)
    page.select_option('#remit-unit', 'u-a')
    return ctx, page


def pick_all(page):
    """全選＝電腦版表頭第一格的框；手機沒勾時是清單上方那一列「全選 N 筆」，勾了之後底部橫條也有（2027-01-02 重新設計）"""
    if page.locator('[data-role="pick-all"]').is_visible():
        page.check('[data-role="pick-all"]')
    else:
        page.check('[data-role="pick-all-top"]')


def group(page, key):
    """彙整方式是下拉；手機收在「篩選」裡"""
    if not page.is_visible('#remit-group'):
        page.click('[data-role="filter-toggle"]')
    page.select_option('#remit-group', key)


def open_confirm(page):
    page.click('[data-batch="go"]')
    page.wait_for_selector('#remit-batch-pd')


def confirm(page):
    page.click('.dialog-actions .btn-primary')


def run(browser, base, width, height):
    tag = str(width)
    mock = BatchMock(base, conflict={'A3'})
    ctx, page = open_list(browser, base, mock, width, height)
    check(boxes(page) == PICKABLE, '%s：只有可勾的列有勾選框（待填金額沒有）：%s' % (tag, sorted(boxes(page))))
    check(not page.locator('[data-batch="go"]').is_visible(), tag + '：還沒勾時看不到批次鈕')
    row_y = lambda: page.evaluate('document.querySelector(\'[data-role="remit-row"]\').getBoundingClientRect().top + window.scrollY')   # 相對整頁，不受捲動影響
    y0 = row_y()
    page.check('input[data-role="pick"][data-id="A1"]')
    check(row_y() == y0, '%s：勾第一筆清單不跳版（%s → %s）' % (tag, y0, row_y()))
    check(page.inner_text('[data-role="pick-sum"]') == '已勾 1 筆・1,000 元', tag + '：勾一筆的合計')
    check(page.locator('.dialog').count() == 0, tag + '：點勾選框不會打開那一列的面板')
    pick_all(page)
    check(page.inner_text('[data-role="pick-sum"]') == '已勾 4 筆・1,263,567 元', '%s：全選的合計：%s' % (tag, page.inner_text('[data-role="pick-sum"]')))
    page.click('[data-pick="none"]')
    check(page.locator('input[data-role="pick"]:checked').count() == 0 and not page.locator('[data-batch="go"]').is_visible(), tag + '：「取消勾選」全部清掉、橫條收起')
    check(row_y() == y0, '%s：取消後清單回到原位' % tag)
    top = page.locator('[data-role="all-row"]')
    if width <= 860:
        check(top.is_visible() and top.bounding_box()['height'] >= 44 and top.inner_text().strip() == '全選 4 筆', tag + '：手機沒勾時清單上方就有「全選 4 筆」，好按')
        page.check('[data-role="pick-all-top"]')
        check(page.locator('input[data-role="pick"]:checked').count() == 4 and page.is_checked('[data-role="pick-all"]') and page.is_checked('[data-role="pick-all-top"]'), tag + '：按上方全選 → 全勾，底部橫條的框同步')
        page.uncheck('[data-role="pick-all"]')
        check(page.locator('input[data-role="pick"]:checked').count() == 0 and not page.is_checked('[data-role="pick-all-top"]'), tag + '：從底部取消全選 → 上方的框同步')
    else:
        check(not top.is_visible(), tag + '：電腦版沒有另外那一列（用表頭第一格）')
    pick_all(page)
    page.select_option('#remit-unit', 'u-b')
    page.select_option('#remit-unit', 'u-a')
    check(page.locator('input[data-role="pick"]:checked').count() == 0, tag + '：換單位後勾選清空')
    for key in ('unit', 'payee', 'month', 'date'):
        group(page, key)
        check(boxes(page) == PICKABLE, '%s：彙整方式 %s 也能勾' % (tag, key))
        no_hscroll(page, '%s：%s' % (tag, key))
    pick_all(page)
    btn = page.locator('[data-batch="go"]')
    b = btn.bounding_box()
    check(b['height'] >= 44 and b['x'] >= 0 and b['x'] + b['width'] <= width, '%s：批次鈕夠大、沒超出畫面（%d×%d）' % (tag, b['width'], b['height']))
    page.wait_for_selector('.toast', state='detached', timeout=10000)   # 手機的提示訊息浮在底部、跟固定橫條同一帶，等它消失再量
    check(page.evaluate("(() => { const b = document.querySelector('[data-batch]'), r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; })()"), tag + '：批次鈕沒被蓋住')
    if width <= 860:
        h = page.locator('[data-role="remit-row"] .rml-pk').first.bounding_box()
        check(h['width'] >= 44 and h['height'] >= 44, '%s：手機勾選框好按（%d×%d）' % (tag, h['width'], h['height']))
        small = page.evaluate("Array.from(document.querySelectorAll('[data-role=\"pick-bar\"] button, [data-role=\"pick-bar\"] label')).map(e => e.getBoundingClientRect()).filter(r => r.height < 44).length")
        check(small == 0, tag + '：底部橫條的全選、取消、一鍵標記都至少 44px 高')
        # 橫條固定在底部分頁列上方，捲到底時不蓋住最後一筆
        page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        page.wait_for_timeout(300)
        gap = page.evaluate("(() => { const bar = document.querySelector('[data-role=\"remit-table\"] thead').getBoundingClientRect(), tabs = document.querySelector('[data-role=\"m-tabs\"]').getBoundingClientRect();"
                            " const rows = document.querySelectorAll('[data-role=\"remit-row\"]'), last = rows[rows.length - 1].getBoundingClientRect(); return [last.bottom, bar.top, bar.bottom, tabs.top]; })()")
        check(gap[0] <= gap[1] + 1 and gap[2] <= gap[3] + 1, '%s：捲到底最後一筆在橫條上面、橫條在分頁列上面 %s' % (tag, gap))
    no_hscroll(page, tag + '：勾選後')
    if width <= 860:
        # 手機只截一個畫面高：整頁截圖會把固定在底部的分頁列印在清單中間，看起來像蓋住內容
        page.evaluate("window.scrollTo(0, document.querySelector('[data-role=\"pick-bar\"]').getBoundingClientRect().top + window.scrollY - 90)")
        page.wait_for_timeout(400)
        os.makedirs(SHOT_DIR, exist_ok=True)
        page.screenshot(path=os.path.join(SHOT_DIR, tag + '-1-picked.png'))
    else:
        shot(page, tag + '-1-picked')

    open_confirm(page)
    text = page.inner_text('.dialog')
    check('共 4 筆，合計 NT$ 1,263,567' in text and '其中 1 筆沒有收款帳戶' in text and '請先在網銀完成匯款或預約匯款；這裡只做記錄，系統不會轉帳。' in text, tag + '：確認框內容')
    today = page.input_value('#remit-batch-pd')
    latest = (datetime.date.fromisoformat(today) + datetime.timedelta(days=90)).isoformat()
    check(page.get_attribute('#remit-batch-pd', 'max') == latest, tag + '：匯款日預設今天、上限第 90 天')
    no_hscroll(page, tag + '：確認框')
    shot(page, tag + '-2-confirm')
    page.fill('#remit-batch-pd', '2999-01-01')
    confirm(page)
    page.wait_for_timeout(500)
    check(mock.marks == [], tag + '：超過 90 天被擋、沒有送出')

    open_confirm(page)
    page.fill('#remit-batch-note', '假備註')
    confirm(page)
    page.wait_for_selector('[data-role="batch-result"]', timeout=10000)
    check(sorted(m['id'] for m in mock.marks) == sorted(PICKABLE), '%s：四筆各送一次：%s' % (tag, [m['id'] for m in mock.marks]))
    check({m['id']: m['rev'] for m in mock.marks} == {'A1': 1, 'A2': 4, 'A3': 2, 'RC0001@2026-12': 0} and all(m['note'] == '假備註' and m['paid_date'] == today for m in mock.marks), tag + '：各帶自己的 rev、同一個匯款日與備註')
    text = page.inner_text('[data-role="batch-result"]')
    check('成功 3 筆，合計 NT$ 1,260,567；失敗 1 筆' in text and '甲水電行' in text and '剛被別人改過' in text, '%s：部分失敗的結果：%s' % (tag, text))
    no_hscroll(page, tag + '：結果框')
    shot(page, tag + '-3-result')
    page.click('.dialog-actions .btn-primary')
    page.wait_for_selector('[data-role="remit-row"][data-id="A1"]', state='detached')
    check(page.locator('[data-role="remit-row"][data-id="A3"]').count() == 1 and page.locator('input[data-role="pick"]:checked').count() == 0 and page.locator('.dialog').count() == 0,
          tag + '：清單重讀：失敗那筆還在、勾選清空、沒有殘留對話框')
    check(mock.leaked == [], '%s：沒有請求流到真後端 %s' % (tag, mock.leaked))
    ctx.close()


BLOCKED = '有款項不確定有沒有標記成功，先不能匯出。請先按「重新載入清單」'


def export_csv(page):
    with page.expect_download(timeout=5000) as dl:
        page.click('[data-act="export"]')
    with open(dl.value.path(), encoding='utf-8-sig') as f:
        return f.read()


def mark_one(page, id_):
    page.check('input[data-role="pick"][data-id="%s"]' % id_)
    open_confirm(page)
    confirm(page)
    page.wait_for_selector('[data-role="batch-result"]', timeout=10000)
    page.wait_for_timeout(500)   # 手機寬度有防連點：剛按過「確定」的 400 毫秒內，同一位置的下一下會被吃掉
    page.click('.dialog-actions .btn-primary')
    page.wait_for_selector('.dialog', state='detached')


def view_shot(page, name, sel):
    """只截一個畫面高，先捲到要看的那一塊"""
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.locator(sel).first.scroll_into_view_if_needed()
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'))


def run_export_gap(browser, base, width, height):
    """防重複付款：標記之後、清單重讀確認之前，匯出拿不到那一筆"""
    # 一、標記成功，但重讀還沒回來、之後失敗
    tag = '%d：成功但重讀失敗' % width
    mock = BatchMock(base)
    ctx, page = open_list(browser, base, mock, width, height)
    check('假款項A1' in export_csv(page), tag + '：標記前匯出含 A1')
    mock.hold_list = True
    mark_one(page, 'A1')
    check(page.locator('[data-role="remit-row"][data-id="A1"]').count() == 0, tag + '：重讀還沒回來，A1 已移出待出帳')
    csv = export_csv(page)
    check('假款項A1' not in csv and '假款項A2' in csv, tag + '：重讀還沒回來，匯出不含 A1')
    view_shot(page, '%d-6-marked-reloading' % width, '[data-role="remit-table"]')
    mock.fail_list = True
    mock.release_list()
    page.wait_for_selector('[data-role="remit-error"] [data-act="reload"]', timeout=10000)
    check(page.locator('[data-act="export"]').count() == 0, tag + '：錯誤畫面沒有匯出鈕')
    no_hscroll(page, tag + '：錯誤畫面')
    view_shot(page, '%d-7-marked-reload-failed' % width, '[data-role="remit-error"]')
    mock.fail_list = False
    page.click('[data-act="reload"]')
    page.wait_for_selector('[data-role="remit-row"]', timeout=10000)
    check('假款項A1' not in export_csv(page), tag + '：重新載入成功後匯出仍不含 A1')
    check(mock.leaked == [], '%s：沒有請求流到真後端 %s' % (tag, mock.leaked))
    ctx.close()

    # 二、結果不明
    tag = '%d：結果不明' % width
    mock = BatchMock(base)
    mock.busy = {'A2'}
    ctx, page = open_list(browser, base, mock, width, height)
    downloads = []
    page.on('download', lambda d: downloads.append(d))
    mock.hold_list = True
    mark_one(page, 'A2')
    bar = page.locator('[data-role="unsure-bar"]')
    check(bar.is_visible() and bar.locator('[data-act="reload"]').is_visible(), tag + '：提示列與「重新載入清單」鈕出現')
    row = page.locator('[data-role="remit-row"][data-id="A2"]')
    check(row.locator('[data-role="unsure"]').is_visible() and page.locator('input[data-role="pick"][data-id="A2"]').count() == 0 and row.locator('[data-act="mark"]').count() == 0,
          tag + '：那列標結果不明、不能勾不能標')
    page.click('[data-act="export"]')
    page.wait_for_selector('text=' + BLOCKED, timeout=5000)
    page.wait_for_timeout(800)
    check(downloads == [], tag + '：匯出被擋、沒有下載任何檔案')
    no_hscroll(page, tag + '：提示列')
    view_shot(page, '%d-8-unsure' % width, '[data-role="unsure-bar"]')
    mock.fail_list = True
    mock.release_list()
    page.wait_for_selector('[data-role="remit-error"] [data-act="reload"]', timeout=10000)
    check(page.locator('[data-act="export"]').count() == 0, tag + '：重讀失敗後沒有匯出鈕、有重新載入鈕')
    view_shot(page, '%d-9-unsure-reload-failed' % width, '[data-role="remit-error"]')
    mock.fail_list = False
    page.click('[data-act="reload"]')
    page.wait_for_selector('input[data-role="pick"][data-id="A2"]', timeout=10000)
    check(page.locator('[data-role="unsure-bar"]').count() == 0 and '假款項A2' in export_csv(page), tag + '：重讀成功後以後端為準、可以匯出')
    check([m['id'] for m in mock.marks] == ['A2'], '%s：只送一次：%s' % (tag, [m['id'] for m in mock.marks]))
    check(mock.leaked == [], '%s：沒有請求流到真後端 %s' % (tag, mock.leaked))
    ctx.close()


def run_drop(browser, base):
    mock = BatchMock(base, drop={'A2'})
    ctx, page = open_list(browser, base, mock, 390, 844)
    pick_all(page)
    open_confirm(page)
    confirm(page)
    page.wait_for_selector('[data-role="batch-result"]', timeout=20000)
    page.wait_for_timeout(1500)
    sent = [m['id'] for m in mock.marks]
    check(sent == ['A1', 'A2'], '斷線：那筆只送一次、後面的不送：%s' % sent)
    text = page.inner_text('[data-role="batch-result"]')
    check('成功 1 筆' in text and '結果不明 1 筆、未送出 2 筆' in text and '結果不明，請看重新載入後的狀態' in text, '斷線的結果：%s' % text)
    shot(page, '390-4-dropped')
    # 斷線後 api.js 會去 ping 一次櫃台確認（route.js），假後端沒有這支：一樣被攔下中止、沒有真的送出
    other = [u for u in mock.leaked if not u.endswith('/__gw/ping')]
    check(other == [], '斷線：沒有請求流到真後端 %s' % other)
    ctx.close()


def run_sending(browser, base):
    mock = BatchMock(base, hold={'A1'})
    ctx, page = open_list(browser, base, mock, 390, 844)
    pick_all(page)
    open_confirm(page)
    confirm(page)
    page.wait_for_selector('[data-role="batch-progress"]', timeout=10000)
    check(page.inner_text('[data-role="batch-progress"]') == '送出中 1／4', '送出中：進度框顯示第幾筆')
    shot(page, '390-5-sending')
    page.keyboard.press('Escape')   # 把進度框關掉
    btn = page.locator('[data-batch="go"]')
    check(btn.is_disabled() and btn.inner_text() == '送出中 1／4', '送出中：進度框關掉後，清單上的按鈕仍鎖住並顯示進度')
    check(page.locator('input[data-role="pick"]:not([disabled])').count() == 0, '送出中：勾選框鎖住')
    btn.click(force=True)
    check(page.locator('.dialog').count() == 0 and mock.marks == [], '送出中：再按批次鈕不會開第二次')
    page.locator('[data-role="remit-row"][data-id="A2"] .c-msub').click()
    page.click('.dialog-actions .btn-primary')   # 手機面板上的「標記已匯款」
    page.wait_for_selector('text=正在批次標記，請等結果出來', timeout=5000)
    check(page.locator('#remit-pd').count() == 0, '送出中：不能另外開單筆標記')
    mock.release()
    page.wait_for_selector('[data-role="batch-result"]', timeout=10000)
    check(sorted(m['id'] for m in mock.marks) == sorted(PICKABLE), '送出中那些動作都沒有造成重送：%s' % [m['id'] for m in mock.marks])
    check(mock.leaked == [], '送出中：沒有請求流到真後端 %s' % mock.leaked)
    ctx.close()


def run_dryrun(browser, base):
    mock = BatchMock(base)
    ctx, page = open_list(browser, base, mock, 1280, 900, '?dryrun=1')
    pick_all(page)
    open_confirm(page)
    confirm(page)
    page.wait_for_selector('text=試跑模式，未真的寫入', timeout=10000)
    page.wait_for_timeout(500)
    check(mock.marks == [] and page.locator('[data-role="batch-result"]').count() == 0 and page.locator('.dialog').count() == 0,
          '試跑：沒有寫入請求、沒有「成功」結果框、沒有殘留對話框')
    check(mock.leaked == [], '試跑：沒有請求流到真後端 %s' % mock.leaked)
    ctx.close()


def run_widths(browser, base):
    for width in (360, 400, 900):
        mock = BatchMock(base)
        ctx, page = open_list(browser, base, mock, width, 800)
        pick_all(page)
        no_hscroll(page, '%d 寬勾選後' % width)
        open_confirm(page)
        no_hscroll(page, '%d 寬確認框' % width)
        ctx.close()


def main():
    httpd, base = start_server(PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for width, height in ((1280, 900), (390, 844)):
                run(browser, base, width, height)
                run_export_gap(browser, base, width, height)
            run_drop(browser, base)
            run_sending(browser, base)
            run_dryrun(browser, base)
            run_widths(browser, base)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
