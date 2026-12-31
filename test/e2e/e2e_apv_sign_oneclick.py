#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：待我簽「一鍵核定」（2026-12-30）。全部假名、全程 mock、零真實網路。

① 1280：按鈕 → 確認清單（預設全勾、合計、要親簽的另一行）→ 取消不送 → 取消勾選、全不勾停用 → 確認：逐張送、一張回 conflict 其餘照送
   → 送出中顯示第幾張（按 Esc 關不掉）→ 摘要 → 清單重讀。
② 斷線：第二張送出時網路中斷 → 立刻停、第三張不送、不重送。
③ 全部成功後沒有可核的單 → 按鈕不顯示。
④ 手機 375：同一流程；沒有橫向捲動、清單可捲、勾選框與按鈕點得到。
⑤ ?dryrun=1：沒有任何 apvDecide 送到後端。
⑥ 有搜尋／種類篩選：只列、只送清單上看得到的單，親簽張數也只算篩出來的；篩出來沒有可核的 → 按鈕不顯示。
⑦ 鍵盤：Tab／Shift+Tab 走得到每個勾選框，空白鍵能勾、取消。
⑧ 確認框開著時離開待我簽（切分頁、切功能）→ 框關掉、不送。
截圖存 APV_OC_SHOTS（預設系統暫存資料夾的 shots-apv-oneclick，不進 repo）。
"""
import json
import os
import random
import re
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, check, finish, login, open_module, start_server
from apv_list_helpers import wait_list

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_OC_SHOTS') or os.path.join(tempfile.gettempdir(), 'shots-apv-oneclick')
NOW = apv_mock.NOW
BTN = '[data-role="apv-oneclick"]'
ROWS = '.dialog [data-role="apv-oc-row"]'
TOTAL = '.dialog [data-role="apv-oc-total"]'
PROGRESS = '.dialog [data-role="apv-oc-progress"]'
RESULT = '.dialog [data-role="apv-oc-result"]'


def sign_form(fid, type_, amount, **more):
    f = {'id': fid, 'type': type_, 'status': 'signing', 'rev': 1, 'step': 0, 'sender': {'emp': 'DZY903', 'name': '測試主管', 'unit_name': '測試光復店'},
         'amount': amount, 'body': {'desc': '測試事由', 'amount': amount, 'category': 'misc'}, 'files': [], 'route': apv_mock._route('head', '測試店長'),
         'handler_dept': 'fin', 'created_at': NOW - 3 * apv_mock.HOUR, 'updated_at': NOW - 3 * apv_mock.HOUR, 'stuck': False}
    f.update(more)
    return f


class OneClickMock(MockBackend):
    """待我簽：一張要親簽（self_sign 那張改成 can.sign）＋幾張可核准的單"""

    def __init__(self, base, extra):
        super().__init__(base)
        st = apv_mock.new_state()
        keep = [f for f in st['forms'] if f['id'] in ('APV-261018-901', 'APV-261012-904')]
        st['forms'] = keep + [f for f in extra]
        self.apv_state = st
        self.conflict = set()

    def apv_action(self, action, payload, token=''):
        if action == 'apvDecide' and payload.get('id') in self.conflict:
            self.apv_state['calls'].append((action, dict(payload), 'admin'))
            return {'ok': False, 'error': 'conflict', 'message': '這張單剛被別人處理過，請重新整理'}
        r = super().apv_action(action, payload, token)
        if action == 'apvTodo' and r.get('ok'):
            for f in r['data']['sign']:
                if f['id'] == 'APV-261012-904':
                    f['can'].update(decide=False, sign=True)
        return r


def calls(mock, action):
    return [c for c in mock.apv_state['calls'] if c[0] == action]


def decided(mock):
    return [c[1] for c in calls(mock, 'apvDecide')]


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=False)


def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth')


def dlg(page, label):
    page.locator('.dialog-actions .btn', has_text=label).click()


def new_page(browser, mock, width, height, ext):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    page.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), lambda route: (ext.append(route.request.url), route.abort()))
    mock.install(page)
    return ctx, page


def open_sign(page, base, query=''):
    login(page, base, 'admin', query)
    if page.viewport_size['width'] <= 860:
        page.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
        open_module(page, 'approvals')
        page.wait_for_selector('[data-role="icon-tile"]', state='attached')
    else:
        page.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
        page.click('[data-nav="approvals"]')
        page.wait_for_selector('[data-role="view-nav"] .nav-item')
    page.evaluate("location.hash = '#/approvals/sign'")
    wait_list(page, 'sign')
    page.wait_for_selector(BTN + ':visible', timeout=10000)


def hold_first_decide(page, held):
    """第一筆 apvDecide 先扣住不回，好看進度畫面"""
    def handler(route):
        if not held and '"apvDecide"' in (route.request.post_data or ''):
            held.append(route)
            return
        route.fallback()
    page.route(re.compile(r'/platform/api$'), handler)


def four():
    return [sign_form('APV-261230-911', 'advance', 1200), sign_form('APV-261230-912', 'unitpay', 25000),
            sign_form('APV-261230-913', 'personnel', None, subject={'emp': 'DZY901', 'name': '測試店員甲'}, body={'kind': 'transfer'})]


def main():
    httpd, base = start_server(PORT)
    ext = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 1280 ─────────────────────────────────────
            mock = OneClickMock(base, four())
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            held = []
            hold_first_decide(page, held)
            open_sign(page, base)
            check(page.inner_text(BTN) == '一鍵核定', '待我簽清單上方有「一鍵核定」')
            shot(page, 'button-1280')
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            ids = page.locator(ROWS).evaluate_all('els => els.map(e => e.dataset.id)')
            check(ids == ['APV-261018-901', 'APV-261230-911', 'APV-261230-912', 'APV-261230-913'], '★確認清單＝可核准的單（要親簽的 904 不在內）：%s' % ids)
            check(page.locator(ROWS + ' input:checked').count() == 4, '★預設全勾')
            txt = page.inner_text('.dialog')
            check('另有 1 張需要親自簽名，請個別處理' in txt, '★要親簽的張數另寫一行')
            check('NT$ 8,600' in txt and '單位請款' in txt and '測試主管・測試光復店' in txt and '對象：測試店員甲' in txt, '每張列出單號、單種、申請人、金額')
            check(page.inner_text(TOTAL) == '已選 4 張・金額合計 NT$ 34,800', '★張數與合計：%s' % page.inner_text(TOTAL))
            check(page.evaluate('document.activeElement.textContent') == '取消', '焦點在「取消」，按 Enter 不會誤核')
            shot(page, 'confirm-1280')
            dlg(page, '取消')
            page.wait_for_selector('.dialog', state='detached')
            check(decided(mock) == [] and not held, '★取消＝什麼都不送')

            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            for fid in ids:
                page.click('%s[data-id="%s"]' % (ROWS, fid))
            ok_btn = page.locator('.dialog-actions .btn-primary')
            check(ok_btn.is_disabled() and ok_btn.inner_text() == '確認核定 0 張' and page.inner_text(TOTAL) == '已選 0 張', '★一張都沒勾：確認鈕停用')
            for fid in ids[:3]:
                page.click('%s[data-id="%s"]' % (ROWS, fid))
            check(ok_btn.is_enabled() and ok_btn.inner_text() == '確認核定 3 張' and page.inner_text(TOTAL) == '已選 3 張・金額合計 NT$ 34,800', '★勾回三張：%s／%s' % (ok_btn.inner_text(), page.inner_text(TOTAL)))
            mock.conflict.add('APV-261230-911')
            todo_before = len(calls(mock, 'apvTodo'))
            ok_btn.click()
            page.wait_for_selector(PROGRESS, timeout=8000)
            page.wait_for_function("() => document.querySelector('[data-role=\"apv-oc-progress\"]').textContent === '第 1 張／共 3 張'", timeout=5000)
            check(page.locator('.dialog-actions .btn').count() == 0 and page.locator(BTN).is_disabled(), '★送出中：進度框沒有按鈕、「一鍵核定」鎖住')
            page.keyboard.press('Escape')
            page.wait_for_selector(PROGRESS, timeout=3000)
            check(page.locator('.dialog-overlay').count() == 1, '按 Esc 關掉後進度框會再出現')
            shot(page, 'progress-1280')
            held[0].fallback()
            page.wait_for_selector(RESULT, timeout=10000)
            want = [{'id': i, 'rev': 1, 'step': 0, 'decision': 'approve'} for i in ids[:3]]
            check(decided(mock) == want, '★逐張送 {id,rev,step,approve}、只送勾選的、各一次：%s' % decided(mock))
            res = page.inner_text(RESULT)
            check('核定成功 2 張' in res and '沒核成 1 張' in res and 'APV-261230-911：這張單剛被別人處理過' in res, '★摘要：成功 2、沒核成逐張列原因：%s' % res.replace('\n', ' / '))
            shot(page, 'result-1280')
            dlg(page, '知道了')
            page.wait_for_selector('.dialog', state='detached')
            wait_list(page, 'sign')
            page.wait_for_selector('[data-role="apv-card"][data-id="APV-261018-901"]', state='detached', timeout=8000)
            left = page.locator('[data-role="apv-card"]').evaluate_all('els => els.map(e => e.dataset.id)')
            check(len(calls(mock, 'apvTodo')) > todo_before and left == ['APV-261012-904', 'APV-261230-911', 'APV-261230-913'], '★清單重讀：剩沒核成、沒勾的、要親簽的：%s' % left)
            check(page.locator(BTN).is_visible() and page.locator(BTN).is_enabled(), '還有可核的單 → 按鈕仍可用')

            # ── ③ 全部核掉（沒有衝突）→ 按鈕不顯示；開著的面板一起關掉 ──
            mock.conflict.clear()
            page.set_viewport_size({'width': 1440, 'height': 900})   # 面板跟清單並排（861～1339 時面板蓋在右邊，要先關才點得到按鈕）
            page.click('[data-role="apv-card"][data-id="APV-261230-911"]')
            page.wait_for_selector('[data-role="apv-panel"][data-open="1"]')
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            dlg(page, '確認核定 2 張')
            page.wait_for_selector(RESULT, timeout=10000)
            check('核定成功 2 張' in page.inner_text(RESULT), '全部成功')
            dlg(page, '知道了')
            page.wait_for_selector('[data-role="apv-card"][data-id="APV-261230-911"]', state='detached', timeout=8000)
            page.wait_for_selector(BTN, state='hidden', timeout=8000)
            check(page.locator(BTN).is_hidden(), '★只剩要親簽的單 → 不顯示「一鍵核定」')
            check(page.locator('[data-role="apv-panel"][data-open="1"]').count() == 0, '原本開著的面板（已核掉的單）關掉了')
            ctx.close()

            # ── ② 斷線 ─────────────────────────────────────
            mock = OneClickMock(base, four())
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            sent = []

            def cut(route):
                data = route.request.post_data or ''
                if '"apvDecide"' in data:
                    sent.append(json.loads(data)['payload']['id'])
                    if len(sent) == 2:
                        route.abort()
                        return
                route.fallback()
            page.route(re.compile(r'/platform/api$'), cut)
            page.route(re.compile(r'/__gw/ping'), lambda r: r.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*'}, body='ok'))
            open_sign(page, base)
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            dlg(page, '確認核定 4 張')
            page.wait_for_selector(RESULT, timeout=15000)
            res = page.inner_text(RESULT)
            check('第 2 張（APV-261230-911）結果不明、後面 2 張未送出，請重新整理後確認' in res and '核定成功 1 張' in res, '★斷線：停下並寫明：%s' % res.replace('\n', ' / '))
            page.wait_for_timeout(1500)
            check(sent == ['APV-261018-901', 'APV-261230-911'], '★後面的不送、結果不明的不重送：%s' % sent)
            shot(page, 'result-unknown-1280')
            dlg(page, '知道了')
            ctx.close()

            # ── ⑥ 搜尋／種類篩選 ───────────────────────────
            mock = OneClickMock(base, four())
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            open_sign(page, base)
            page.select_option('#apl-type', 'personnel')
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            ids = page.locator(ROWS).evaluate_all('els => els.map(e => e.dataset.id)')
            txt = page.inner_text('.dialog')
            check(ids == ['APV-261230-913'] and '只列目前篩選出的 1 張' in txt and '另有 1 張需要親自簽名' in txt, '★種類篩選：只列看得到的可核單、親簽只算篩出來的：%s' % ids)
            dlg(page, '取消')
            page.wait_for_selector('.dialog', state='detached')
            page.select_option('#apl-type', '')
            page.fill('#apl-q', '25000')
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            ids = page.locator(ROWS).evaluate_all('els => els.map(e => e.dataset.id)')
            txt = page.inner_text('.dialog')
            check(ids == ['APV-261230-912'] and '只列目前篩選出的 1 張' in txt and '親自簽名' not in txt, '★有搜尋字：確認清單只列符合的單：%s' % ids)
            shot(page, 'confirm-filtered-1280')
            dlg(page, '確認核定 1 張')
            page.wait_for_selector(RESULT, timeout=10000)
            check([d['id'] for d in decided(mock)] == ['APV-261230-912'], '★有搜尋字：只送符合的單：%s' % decided(mock))
            dlg(page, '知道了')
            page.wait_for_selector('.dialog', state='detached')
            wait_list(page, 'sign')
            page.fill('#apl-q', '261012-904')
            page.wait_for_selector(BTN, state='hidden', timeout=5000)
            check(page.locator(BTN).is_hidden(), '★篩出來的單沒有可核定的 → 按鈕不顯示')
            page.fill('#apl-q', '')
            page.wait_for_selector(BTN, state='visible', timeout=5000)

            # ── ⑦ 鍵盤 ─────────────────────────────────────
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            focused = lambda: page.evaluate("() => { const a = document.activeElement; return a.type === 'checkbox' ? a.value : a.textContent; }")
            seq = [focused()]
            for _ in range(5):
                page.keyboard.press('Tab')
                seq.append(focused())
            check(seq == ['取消', '確認核定 3 張', 'APV-261018-901', 'APV-261230-911', 'APV-261230-913', '取消'], '★Tab 走得到每個勾選框、在框內繞：%s' % seq)
            page.keyboard.press('Shift+Tab')
            check(focused() == 'APV-261230-913', 'Shift+Tab 往回走到最後一個勾選框：%s' % focused())
            page.keyboard.press('Space')
            off = page.locator(ROWS + ' input:checked').count()
            check(off == 2 and page.locator('.dialog-actions .btn-primary').inner_text() == '確認核定 2 張', '★空白鍵取消勾選、張數跟著變')
            page.keyboard.press('Space')
            check(page.locator(ROWS + ' input:checked').count() == 3, '★再按一次空白鍵勾回來')
            page.keyboard.press('Escape')
            page.wait_for_selector('.dialog', state='detached')
            check(len(decided(mock)) == 1, 'Esc 取消不送')
            ctx.close()

            # ── ⑧ 確認框開著時離開待我簽 → 框關掉、什麼都不送 ──
            mock = OneClickMock(base, four())
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            open_sign(page, base)
            for hash_, label in (('#/approvals/mine', '切到我的單'), ('#/me', '切到別的功能')):
                page.evaluate("location.hash = '#/approvals/sign'")
                wait_list(page, 'sign')
                page.wait_for_selector(BTN + ':visible', timeout=10000)
                page.click(BTN)
                page.wait_for_selector(ROWS, timeout=8000)
                page.evaluate('(h) => { location.hash = h }', hash_)
                page.wait_for_selector('.dialog', state='detached', timeout=5000)
                check(decided(mock) == [], '★%s：確認框關掉、沒有送出' % label)
            ctx.close()

            # ── ④ 手機 375 ─────────────────────────────────
            many = [sign_form('APV-261230-%d' % (920 + i), 'advance', 100 + i) for i in range(10)]
            mock = OneClickMock(base, many)
            ctx, m = new_page(browser, mock, 375, 700, ext)
            open_sign(m, base)
            b = m.locator(BTN).bounding_box()
            check(overflow(m) <= 375 and b['x'] >= 0 and b['x'] + b['width'] <= 375 and b['height'] >= 44, '★手機：按鈕在畫面內、夠高、沒有橫向捲動：%s' % b)
            shot(m, 'button-375')
            m.fill('#apl-q', '-92')
            m.click(BTN)
            m.wait_for_selector(ROWS, timeout=8000)
            check(m.locator(ROWS).count() == 10 and '只列目前篩選出的 10 張' in m.inner_text('.dialog'), '★手機：有搜尋字只列符合的 10 張')
            check(overflow(m) <= 375, '手機：篩選中的確認框沒有橫向捲動')
            shot(m, 'confirm-filtered-375')
            dlg(m, '取消')
            m.wait_for_selector('.dialog', state='detached')
            m.fill('#apl-q', '')
            m.wait_for_timeout(500)   # 同上：手機防連按
            m.click(BTN)
            m.wait_for_selector(ROWS, timeout=8000)
            geo = m.evaluate("() => { const b = document.querySelector('.dialog-body'); const d = document.querySelector('.dialog'); return { sh: b.scrollHeight, ch: b.clientHeight, sw: b.scrollWidth, cw: b.clientWidth, top: d.getBoundingClientRect().top, bottom: d.getBoundingClientRect().bottom }; }")
            check(geo['sh'] > geo['ch'] and geo['sw'] <= geo['cw'] and geo['top'] >= 0 and geo['bottom'] <= 700, '★手機：確認清單可捲、不橫向溢出、整個框在畫面內：%s' % geo)
            t = m.locator(TOTAL).bounding_box()
            body_box = m.locator('.dialog-body').bounding_box()
            check(t['y'] >= body_box['y'] and t['y'] + t['height'] <= body_box['y'] + body_box['height'] + 1, '張數與合計固定在清單底部看得到')
            shot(m, 'confirm-375')
            m.locator(ROWS + ' input').first.click()
            last = m.locator(ROWS).last
            last.scroll_into_view_if_needed()
            last.locator('input').click()
            check(m.locator('.dialog-actions .btn-primary').inner_text() == '確認核定 9 張', '★手機：第一張與最後一張的勾選框點得到：%s' % m.locator('.dialog-actions .btn-primary').inner_text())
            dlg(m, '確認核定 9 張')
            m.wait_for_selector(RESULT, timeout=15000)
            check('核定成功 9 張' in m.inner_text(RESULT) and len(decided(mock)) == 9 and len(set(d['id'] for d in decided(mock))) == 9, '★手機：9 張各送一次')
            check(overflow(m) <= 375, '摘要沒有橫向捲動')
            shot(m, 'result-375')
            m.wait_for_timeout(500)   # 手機防連按：按掉上一個框的 400ms 內、同一個位置的點擊會被吃掉（platform/ui.js armGhostGuard）
            dlg(m, '知道了')
            m.wait_for_selector('.dialog', state='detached')
            wait_list(m, 'sign')
            m.wait_for_selector('[data-role="apv-card"][data-id="APV-261230-920"]', state='detached', timeout=8000)
            left = m.locator('[data-role="apv-card"]').evaluate_all('els => els.map(e => e.dataset.id)')
            check(left == ['APV-261018-901', 'APV-261012-904', 'APV-261230-929'], '★手機：清單重讀，剩沒勾的兩張＋要親簽的一張：%s' % left)
            ctx.close()

            # ── ⑤ 試跑模式 ─────────────────────────────────
            mock = OneClickMock(base, four())
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            wire = []
            page.on('request', lambda r: wire.append(r.post_data or '') if r.method == 'POST' else None)
            open_sign(page, base, '?dryrun=1')
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            dlg(page, '確認核定 4 張')
            page.wait_for_selector('.toast:has-text("試跑模式，未真的送出")', timeout=8000)
            page.wait_for_timeout(800)
            check(decided(mock) == [] and not any('apvDecide' in w for w in wire), '★試跑模式：沒有任何 apvDecide 送出')
            check(page.locator('.dialog').count() == 0, '試跑模式不顯示「核定成功」摘要')
            ctx.close()

            # ── ⑨ 1024：明細面板開著，按鈕不被蓋住；確認框列出事由 ──
            mock = OneClickMock(base, four())
            ctx, page = new_page(browser, mock, 1024, 800, ext)
            open_sign(page, base)
            page.click('[data-role="apv-card"][data-id="APV-261230-911"]')
            page.wait_for_selector('[data-role="apv-panel"][data-open="1"]')
            hit = page.evaluate("""() => { const b = document.querySelector('[data-role="apv-oneclick"]'); const r = b.getBoundingClientRect();
                return [0.1, 0.5, 0.9].map((k) => document.elementFromPoint(r.left + r.width * k, r.top + r.height / 2) === b); }""")
            check(page.locator(BTN).is_visible() and hit == [True, True, True], '★1024 面板開著：「一鍵核定」看得到、沒被蓋住：%s' % hit)
            shot(page, 'panel-open-1024')
            page.click(BTN, timeout=5000)
            page.wait_for_selector(ROWS, timeout=8000)
            page.wait_for_function("() => Array.from(document.querySelectorAll('[data-role=\"apv-oc-why\"]')).every((e) => e.textContent !== '讀取中…')", timeout=8000)
            why = page.locator('.dialog [data-role="apv-oc-why"]').all_inner_texts()
            check(len(why) == 4 and '測試事由' in why, '★確認框每張列出事由：%s' % why)
            shot(page, 'confirm-reason-1024')
            dlg(page, '取消')
            page.wait_for_selector('.dialog', state='detached')
            check(decided(mock) == [], '★取消不送')
            # 1280 原本整顆被面板蓋住（1024 按鈕剛好折到第二列左邊）：兩個寬度都驗
            page.set_viewport_size({'width': 1280, 'height': 800})
            page.click(BTN, timeout=5000)
            page.wait_for_selector(ROWS, timeout=8000)
            check(page.locator('[data-role="apv-panel"][data-open="1"]').count() == 1, '★1280 面板開著：按鈕點得到')
            dlg(page, '取消')
            page.wait_for_selector('.dialog', state='detached')
            ctx.close()

            # ── ⑩ 手機 320＋特大字：長事由一行截斷、不撐寬確認框 ──
            mock = OneClickMock(base, [sign_form('APV-261230-931', 'unitpay', 25000, body={'desc': '很長的測試事由' * 12, 'amount': 25000, 'category': 'misc'})])
            ctx, m = new_page(browser, mock, 320, 700, ext)
            open_sign(m, base)
            m.evaluate("() => document.documentElement.setAttribute('data-fz', '3')")
            m.click(BTN)
            m.wait_for_selector(ROWS, timeout=8000)
            m.wait_for_function("() => Array.from(document.querySelectorAll('[data-role=\"apv-oc-why\"]')).every((e) => e.textContent !== '讀取中…')", timeout=8000)
            g = m.evaluate("""() => { const b = document.querySelector('.dialog-body'); const rows = Array.from(document.querySelectorAll('.apv-oc-why'));
                return { sw: b.scrollWidth, cw: b.clientWidth, cut: rows.some((e) => e.scrollWidth > e.clientWidth), lines: rows.map((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).fontSize))) }; }""")
            check(g['sw'] <= g['cw'] and g['cut'] and all(n <= 2 for n in g['lines']) and overflow(m) <= 320, '★320 特大字：長事由一行截斷、沒有橫向溢出：%s' % g)
            shot(m, 'confirm-reason-320-xl')
            ctx.close()

            # ── ⑪ 人還在待我簽，側欄待簽數字就跟著變（一鍵核定、單張核准） ──
            class BadgeMock(OneClickMock):
                """數字只看待簽：假後端會把核准過的單也列進管理者的待我辦，拿掉"""
                def apv_action(self, action, payload, token=''):
                    r = super().apv_action(action, payload, token)
                    if action == 'apvTodo' and r.get('ok'):
                        r['data']['handle'] = []
                    return r

            mock = BadgeMock(base, four())
            mock.conflict.add('APV-261230-911')
            ctx, page = new_page(browser, mock, 1280, 900, ext)
            open_sign(page, base)

            def badge_is(n):
                try:
                    page.wait_for_function("(n) => { const b = document.querySelector('[data-nav=\"approvals\"] .badge'); return !!b && b.textContent === n; }", arg=str(n), timeout=8000)
                    return True
                except Exception:
                    return False

            check(badge_is(5), '側欄一開始是 5（待簽 5 張）')
            page.click(BTN)
            page.wait_for_selector(ROWS, timeout=8000)
            dlg(page, '確認核定 4 張')
            page.wait_for_selector(RESULT, timeout=10000)
            left = page.locator('[data-role="apv-card"]')
            check(badge_is(2) and left.count() == 2, '★一鍵核定（3 張成功、1 張沒核成）後側欄＝剩下 2 張')
            shot(page, 'badge-after-batch-1280')
            dlg(page, '知道了')
            page.wait_for_selector('.dialog', state='detached')
            mock.conflict.clear()
            page.click('[data-role="apv-card"][data-id="APV-261230-911"]')
            page.click('[data-role="apv-panel"] [data-act="approve"]')
            page.wait_for_selector('.dialog', timeout=5000)
            page.locator('.dialog-actions .btn-primary').click()
            page.wait_for_selector('[data-role="apv-card"][data-id="APV-261230-911"]', state='detached', timeout=8000)
            check(badge_is(1), '★單張核准後側欄＝剩下 1 張')
            check(page.evaluate('location.hash') == '#/approvals/sign', '全程沒離開待我簽')
            ctx.close()

            check(ext == [], '沒有外網請求（只准 127.0.0.1）：%s' % ext)
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
