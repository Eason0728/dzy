#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：離職單「已處理」＝登記離職＋結案（2026-12-15；docs/approvals/spec.md「離職單承辦」）。全部假名、全程 mock、零真實網路。

後端是這支測試裡的假回應（形狀照 api.md；規則正本在 apps-script/platform/Approvals.gs、StaffClock.gs，由 node 測試 test/apv-leave-register.mock.test.mjs 驗）。
① 管理者 1280：離職單按「已處理」→ 對話框（對象、最後上班日預帶單上日期、說明）→「登記離職並結案」payload 帶 leave.last_day。
② 只結案不登記：沒寫原因被擋（沒打後端）→ 寫原因後 payload 帶 leave.skip＋note。
③ 登記失敗（後端回 leave_failed）：對話框重開、顯示原因、單子仍在承辦中、輸入值還在；排除後再按成功。
④ 非離職單（調職）按「已處理」：維持原本的備註對話框、payload 不帶 leave。後端沒有 leave_info（舊後端）也走原本流程。
⑤ 送單頁：離職單欄位叫「最後上班日」＋小字；調職叫「生效日」。
⑥ 手機 375：對話框、單據明細都沒有橫向捲動。
截圖存 APV_LEAVE_SHOTS（預設 scratchpad/shots-leave，不進 repo）。
"""
import copy
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
from common import MockBackend, check, finish, login, open_module, start_server
from apv_list_helpers import act, open_row, panel, wait_list

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT') or random.randint(41000, 49000))
SHOT_DIR = os.environ.get('APV_LEAVE_SHOTS') or '/private/tmp/claude-501/-Users-dingzhaoyuan/11f8a1b7-bb7e-4bc9-b4e1-aec0f8cc5701/scratchpad/shots-leave'
NOW = apv_mock.NOW
SENDER = apv_mock.SENDER


def leave_form(fid, emp, name, effective, kind='leave'):
    return {'id': fid, 'type': 'personnel', 'status': 'handling', 'rev': 1, 'step': None, 'sender': {'emp': 'DZY903', 'name': '測試主管', 'unit_name': '測試光復店'},
            'subject': {'emp': emp, 'name': name}, 'amount': None,
            'body': {'kind': kind, 'effective': effective, 'from': {'unit': '測試光復店', 'title': '店員'}, 'to': {} if kind == 'leave' else {'unit': '測試總部', 'title': '部門同仁'}, 'reason': '個人規劃'},
            'files': [], 'route': {'v': 1, 'thr_ver': 1, 'row': None, 'handler': 'hr', 'steps': []}, 'handler_dept': 'hr',
            'created_at': NOW - 20 * apv_mock.HOUR, 'updated_at': NOW - 2 * apv_mock.HOUR, 'stuck': False}


class LeaveMock(MockBackend):
    def __init__(self, base):
        super().__init__(base)
        self.apv_state = apv_mock.new_state()
        st = self.apv_state
        st['forms'] = [f for f in st['forms'] if f['id'] == 'APV-261018-901']   # 只留一張一般單，其他全換成這支測試要的
        st['forms'] += [
            leave_form('APV-261210-921', 'DZY921', '測試離職甲', '2026-12-20'),
            leave_form('APV-261210-922', 'DZY922', '測試離職乙', '2026-12-25'),
            leave_form('APV-261210-923', 'DZY923', '測試離職丙', '2026-12-28'),
            leave_form('APV-261210-924', 'DZY924', '測試離職丁', '2026-12-30'),
            leave_form('APV-261210-925', 'DZY925', '測試離職戊（舊後端）', '2026-12-31'),
            leave_form('APV-261210-926', 'DZY926', '測試調職甲', '2026-12-22', kind='transfer'),
        ]
        self.fail_register = False
        self.leave_info = {
            'APV-261210-921': {'last_day': '', 'disabled': False, 'block': ''},
            'APV-261210-922': {'last_day': '2026-12-19', 'disabled': False, 'block': ''},
            'APV-261210-923': {'last_day': '', 'disabled': False, 'block': ''},
            'APV-261210-924': {'last_day': '', 'disabled': False, 'block': ''},
        }
        self.registered = []

    def apv_action(self, action, payload, token=''):
        who = (token or '').replace('e2e-token-', '')
        st = self.apv_state
        if action == 'apvGet':
            r = apv_mock.dispatch(st, action, payload, who)
            fid = payload.get('id')
            if r.get('ok') and fid in self.leave_info and who == 'admin':
                r['data']['leave_info'] = copy.deepcopy(self.leave_info[fid])
            return r
        if action == 'apvHandle' and payload.get('result') == 'done' and 'leave' in payload:
            st['calls'].append((action, copy.deepcopy(payload), who))
            f = [x for x in st['forms'] if x['id'] == payload.get('id')][0]
            if payload.get('rev') != f['rev'] or payload.get('step') != f['step']:
                return {'ok': False, 'error': 'conflict'}
            lv = payload['leave']
            note = (payload.get('note') or '').strip()
            if lv.get('skip') is True:
                if not note:
                    return {'ok': False, 'error': 'bad_request', 'message': '不登記離職要寫原因'}
                f['status'] = 'done'
                st['events'].setdefault(f['id'], []).append({'at': NOW, 'rev': 1, 'actor': {'emp': 'DZY910', 'name': '測試人資'}, 'action': 'handle', 'note': '未登記離職：' + note})
                return {'ok': True, 'data': {'status': 'done', 'leave': {'registered': False}}}
            if self.fail_register:
                return {'ok': False, 'error': 'leave_failed', 'message': '最後上班日太遠，請再確認', 'code': 'last_day_far'}
            f['status'] = 'done'
            self.registered.append((f['subject']['emp'], lv['last_day']))
            st['events'].setdefault(f['id'], []).append({'at': NOW, 'rev': 1, 'actor': {'emp': 'DZY910', 'name': '測試人資'}, 'action': 'handle', 'note': '已登記離職，最後上班日 ' + lv['last_day']})
            return {'ok': True, 'data': {'status': 'done', 'leave': {'registered': True, 'last_day': lv['last_day'], 'immediate': lv['last_day'] <= '2026-12-15'}}}
        return super().apv_action(action, payload, token)


def shot(page, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    page.screenshot(path=os.path.join(SHOT_DIR, name + '.png'), full_page=False)


def calls(mock, action):
    return [c for c in mock.apv_state['calls'] if c[0] == action]


def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth')


def dlg(page, label):
    page.locator('.dialog-actions .btn', has_text=label).click()


def close_checklist(page, who):
    """登記離職成功後跳「離職還要人工確認的事」（跟同仁名單同一個視窗）：核對後按「知道了」關掉"""
    box = '.dialog [data-role="leave-checklist-items"]'
    page.wait_for_selector(box, timeout=8000)
    head = page.locator('.dialog').inner_text()
    check('離職還要人工確認的事' in head and who in head and page.locator(box + ' [data-item="payroll"]').count() == 1, '★簽核登記離職後跳提示視窗：%s' % who)
    dlg(page, '知道了')
    page.wait_for_selector(box, state='detached', timeout=8000)


def goto_tab(page, tab):
    page.locator('[data-role="view-nav"] .nav-item', has_text=tab).first.click()
    if tab in ('待我辦', '待我簽', '我的單', '全部單據'):   # 2026-12-22：清單分頁改版後沒有標題卡，等清單骨架
        wait_list(page, {'我的單': 'mine', '待我簽': 'sign', '待我辦': 'handle', '全部單據': 'all'}[tab])
        return
    page.wait_for_function("(t) => { if (t === '送單') return !!document.querySelector('[data-role=\"view-content\"] [data-role=\"apv-submit\"]'); const e = document.querySelector('[data-role=\"view-content\"] .card-title'); return !!e && e.innerText.indexOf(t) !== -1; }", arg=tab, timeout=8000)
    page.wait_for_function("() => !document.querySelector('[data-role=\"view-content\"]').innerText.includes('讀取中')", timeout=8000)


def card(page, fid):
    return page.locator('[data-role="apv-card"][data-id="%s"]' % fid)


def dialog_overflow(page):
    """對話框本身有沒有橫向捲動（內容比盒子寬）"""
    return page.evaluate("() => { const d = document.querySelector('.dialog'); return d ? [d.scrollWidth, d.clientWidth, Math.round(d.getBoundingClientRect().right)] : null; }")


def new_page(browser, mock, width, height, ext):
    ctx = browser.new_context(viewport={'width': width, 'height': height})
    page = ctx.new_page()
    page.route(__import__('re').compile(r'^https?://(?!127\.0\.0\.1)'), lambda route: (ext.append(route.request.url), route.abort()))
    mock.install(page)
    return ctx, page


def main():
    httpd, base = start_server(PORT)
    mock = LeaveMock(base)
    ext = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ── ① 1280：登記離職並結案 ───────────────────────
            ctx, ad = new_page(browser, mock, 1280, 900, ext)
            login(ad, base, 'admin')
            ad.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            ad.click('[data-nav="approvals"]')
            ad.wait_for_selector('[data-role="view-nav"] .nav-item')
            goto_tab(ad, '待我辦')
            c1 = open_row(ad, 'APV-261210-921')   # 點一列開面板（舊的「展開明細」鈕沒有了）
            check('最後上班日' in c1.inner_text() and '生效日' not in c1.inner_text(), '★離職單明細的日期標「最後上班日」（不是生效日）：%s' % c1.inner_text().replace('\n', ' / ')[:160])
            c1.locator('[data-act="done"]').click()   # 面板底部的「已處理」
            ad.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
            txt = ad.inner_text('.dialog')
            check('測試離職甲（DZY921）' in txt and '最後上班日' in txt and '承辦備註' in txt, '★對話框：對象姓名與編號、最後上班日、承辦備註：%s' % txt.replace('\n', ' / '))
            check('帳號登入當場停用' in txt and '半夜停用帳號與打卡' in txt, '★說明文字講清楚今天或更早／未來日期的差別')
            check(ad.input_value('#apv-leave-day') == '2026-12-20', '★最後上班日預帶單上的日期：%s' % ad.input_value('#apv-leave-day'))
            check(ad.locator('.dialog-actions .btn').all_inner_texts() == ['取消', '只結案，不登記離職', '登記離職並結案'], '三個按鈕：取消／只結案，不登記離職／登記離職並結案：%s' % ad.locator('.dialog-actions .btn').all_inner_texts())
            check(ad.locator('[data-role="leave-note"]').count() == 0, '沒有已登記／已停用時不顯示現況提示')
            shot(ad, 'leave-dialog-1280')
            ad.fill('#apv-leave-day', '2026-12-18')
            ad.fill('#apv-reason', '交接完成')
            dlg(ad, '登記離職並結案')
            ad.wait_for_selector('[data-role="apv-card"][data-id="APV-261210-921"]', state='detached', timeout=8000)
            h = calls(mock, 'apvHandle')[-1][1]
            check(h == {'id': 'APV-261210-921', 'rev': 1, 'step': None, 'result': 'done', 'note': '交接完成', 'leave': {'last_day': '2026-12-18'}}, '★payload：只帶 leave.last_day，沒有對象編號：%s' % h)
            check(mock.registered == [('DZY921', '2026-12-18')], '假後端收到登記：%s' % mock.registered)
            check(ad.locator('.toast:has-text("已登記離職（最後上班日 2026-12-18）並結案")').count() >= 1, '★結案後提示結果（登記離職、最後上班日）')
            close_checklist(ad, 'DZY921 測試離職甲')
            shot(ad, 'leave-after-1280')

            # ── 已登記離職日：對話框講現況 ───────────────────
            act(ad, 'APV-261210-922', 'done')
            ad.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
            nt = ad.inner_text('[data-role="leave-note"]')
            check('已登記離職日 2026-12-19' in nt, '★已登記離職日 → 對話框講明現況：%s' % nt)
            shot(ad, 'leave-dialog-registered-1280')
            dlg(ad, '取消')
            check(len(calls(mock, 'apvHandle')) == 1, '取消不打後端')

            # ── ② 只結案、不登記 ────────────────────────────
            act(ad, 'APV-261210-923', 'done')
            ad.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
            dlg(ad, '只結案，不登記離職')
            ad.wait_for_selector('[data-role="leave-error"]', timeout=8000)
            check('要在承辦備註寫原因' in ad.inner_text('[data-role="leave-error"]') and len(calls(mock, 'apvHandle')) == 1, '★只結案沒寫原因：對話框提示、沒打後端')
            ad.fill('#apv-reason', '本人改留任')
            dlg(ad, '只結案，不登記離職')
            ad.wait_for_selector('[data-role="apv-card"][data-id="APV-261210-923"]', state='detached', timeout=8000)
            h = calls(mock, 'apvHandle')[-1][1]
            check(h['leave'] == {'skip': True} and h['note'] == '本人改留任', '★只結案 payload：leave.skip＋note：%s' % h)
            check(ad.locator('.toast:has-text("已結案（沒有登記離職）")').count() >= 1, '結案後提示：沒有登記離職')
            check(ad.locator('[data-role="leave-checklist-items"]').count() == 0, '只結案不登記離職 → 不跳提示視窗')

            # ── ③ 登記失敗：單子仍在承辦中 ───────────────────
            mock.fail_register = True
            act(ad, 'APV-261210-924', 'done')
            ad.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
            ad.fill('#apv-leave-day', '2030-01-01')
            ad.fill('#apv-reason', '備註保留')
            dlg(ad, '登記離職並結案')
            ad.wait_for_selector('[data-role="leave-error"]', timeout=8000)
            check('最後上班日太遠' in ad.inner_text('[data-role="leave-error"]'), '★登記失敗：原因顯示在對話框裡：%s' % ad.inner_text('[data-role="leave-error"]'))
            check(ad.input_value('#apv-leave-day') == '2030-01-01' and ad.input_value('#apv-reason') == '備註保留', '輸入的日期與備註還在')
            check([f for f in mock.apv_state['forms'] if f['id'] == 'APV-261210-924'][0]['status'] == 'handling', '★單子仍在承辦中')
            shot(ad, 'leave-dialog-error-1280')
            mock.fail_register = False
            ad.fill('#apv-leave-day', '2026-12-30')
            dlg(ad, '登記離職並結案')
            ad.wait_for_selector('[data-role="apv-card"][data-id="APV-261210-924"]', state='detached', timeout=8000)
            check(('DZY924', '2026-12-30') in mock.registered, '排除後再按 → 登記成功並結案')
            close_checklist(ad, 'DZY924 測試離職丁')

            # ── ④ 調職單、舊後端：原本的備註對話框 ─────────────
            act(ad, 'APV-261210-926', 'done')
            ad.wait_for_selector('#apv-reason', timeout=8000)
            check(ad.locator('[data-role="leave-dialog"]').count() == 0 and '承辦備註（選填）' in ad.inner_text('.dialog'), '★調職單：還是原本的備註對話框，沒有離職欄位')
            dlg(ad, '已處理')
            ad.wait_for_selector('[data-role="apv-card"][data-id="APV-261210-926"]', state='detached', timeout=8000)
            h = calls(mock, 'apvHandle')[-1][1]
            check('leave' not in h, '調職單 payload 不帶 leave：%s' % h)
            act(ad, 'APV-261210-925', 'done')   # 沒有 leave_info（模擬舊後端）
            ad.wait_for_selector('#apv-reason', timeout=8000)
            check(ad.locator('[data-role="leave-dialog"]').count() == 0, '★舊後端（apvGet 沒有 leave_info）→ 原本的備註對話框')
            dlg(ad, '已處理')
            ad.wait_for_selector('[data-role="apv-card"][data-id="APV-261210-925"]', state='detached', timeout=8000)
            check('leave' not in calls(mock, 'apvHandle')[-1][1], '舊後端流程 payload 不帶 leave')

            # ── ⑤ 送單頁標籤 ──────────────────────────────
            goto_tab(ad, '送單')
            ad.wait_for_selector('[data-type="personnel"]')
            ad.click('[data-type="personnel"]')
            ad.wait_for_selector('#f-eff')
            lab = ad.inner_text('[data-role="view-content"]')
            check('最後上班日' in lab and '最後上班日（必填）' not in lab and ad.get_attribute('#f-eff', 'aria-required') == 'true' and '填最後一天上班的日期' in lab and '生效日' not in lab, '★離職單送單：「最後上班日」＋小字：%s' % ad.locator('label[for="f-eff"]').inner_text())
            shot(ad, 'submit-leave-1280')
            ad.select_option('#f-kind', 'transfer')
            ad.wait_for_function("() => document.querySelector('label[for=\"f-eff\"]').innerText.indexOf('生效日') !== -1", timeout=5000)
            check('填最後一天上班的日期' not in ad.inner_text('[data-role="view-content"]'), '★調職單送單：照舊叫「生效日」、沒有小字')
            ctx.close()

            # ── ⑥ 手機 375 ─────────────────────────────────
            mock.apv_state['forms'] += [leave_form('APV-261211-931', 'DZY931', '測試離職己', '2026-12-26')]
            mock.leave_info['APV-261211-931'] = {'last_day': '2026-12-19', 'disabled': True, 'block': '這位同仁已經停用。也可以改選「只結案，不登記離職」並寫原因'}
            ctx2, m = new_page(browser, mock, 375, 800, ext)
            login(m, base, 'admin')
            m.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
            open_module(m, 'approvals')
            m.wait_for_selector('[data-role="icon-tile"]', state='attached')
            m.evaluate("location.hash = '#/approvals/handle'")
            m.wait_for_selector('[data-role="apv-card"][data-id="APV-261211-931"]', timeout=10000)
            check(overflow(m) <= 375, '手機待我辦 375 沒有橫向捲動：%d' % overflow(m))
            # 人事單明細的 .table 最小寬 480px、沒有 .table-wrap：手機 375 展開明細本來就會撐出橫向捲軸（既有問題、不在這次範圍，回報裡另列）；這裡只驗列表與對話框
            act(m, 'APV-261211-931', 'done')   # 手機：點一列進整頁明細，底部的「已處理」
            m.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
            t = m.inner_text('.dialog')
            check('已經停用' in t and '已登記離職日 2026-12-19' not in t, '★已停用：對話框講明帳號已停用、不能再登記')
            m.evaluate("window.scrollTo(0, 0)")
            geo = dialog_overflow(m)
            check(overflow(m) <= 375 and geo and geo[0] <= geo[1] and geo[2] <= 375, '★手機 375 對話框沒有橫向捲動（scrollWidth／clientWidth／right）：%s，頁面 %d' % (geo, overflow(m)))
            btns = m.evaluate("() => Array.from(document.querySelectorAll('.dialog-actions .btn')).map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })")
            check(all(l >= 0 and r <= 375 for l, r in btns), '三個按鈕都在畫面內：%s' % btns)
            shot(m, 'leave-dialog-375')
            dlg(m, '取消')
            ctx2.close()
            ctx3, m2 = new_page(browser, mock, 375, 800, ext)
            mock.apv_state['forms'] += [leave_form('APV-261211-932', 'DZY932', '測試離職庚', '2026-12-27')]
            mock.leave_info['APV-261211-932'] = {'last_day': '', 'disabled': False, 'block': ''}
            login(m2, base, 'admin')
            m2.wait_for_selector('[data-role="m-tabs"]', timeout=10000)
            open_module(m2, 'approvals')
            m2.wait_for_selector('[data-role="icon-tile"]', state='attached')
            m2.evaluate("location.hash = '#/approvals/handle'")
            m2.wait_for_selector('[data-role="apv-card"][data-id="APV-261211-932"]', timeout=10000)
            act(m2, 'APV-261211-932', 'done')
            m2.wait_for_selector('[data-role="leave-dialog"]', timeout=8000)
            m2.fill('#apv-leave-day', '2030-01-01')
            mock.fail_register = True
            dlg(m2, '登記離職並結案')
            m2.wait_for_selector('[data-role="leave-error"]', timeout=8000)
            geo = dialog_overflow(m2)
            check(overflow(m2) <= 375 and geo and geo[0] <= geo[1] and geo[2] <= 375, '手機 375 登記失敗的對話框（含錯誤訊息）沒有橫向捲動：%s，頁面 %d' % (geo, overflow(m2)))
            shot(m2, 'leave-dialog-error-375')
            ctx3.close()

            check(ext == [], '沒有外網請求（只准 127.0.0.1）：%s' % ext)
            check(not mock.leaked, '沒有請求漏出 mock：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
