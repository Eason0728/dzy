#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""小幫手管理（待回答、知識庫、用量）改外觀：假資料預覽＋截圖＋橫向捲動量測＋「⋯」可點性檢查（2026-12-23，第 5 批）。
全程 mock（假後端是瀏覽器這端攔截的）、只綁 127.0.0.1、page.route 擋掉所有外網；題目、答案、提問者都是虛構的示範內容，沒有真名、沒有真實金額。
會呼叫 AI 的 action 只有兩個（platform/helper/client.js）：svc op「draft」（管理頁「AI 擬答」）與「ask」（右下角小幫手提問）。
假後端把這兩個的呼叫次數記起來，腳本結束時斷言：draft 次數＝腳本明確點「AI 擬答」的次數、ask 次數＝0（畫面載入、切換題目、開面板都不能呼叫）。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_aihelp_ui.py --serve <埠> [--headless] [--scene normal|empty|paused]
      → 開瀏覽器、已用假管理者登入，印出網址；關掉視窗就結束。縮到 860px 以下看手機版。時間固定在 2026-12-23。
        （假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。）
  截圖＋量橫捲：
    python3 test/e2e/shots_aihelp_ui.py <輸出資料夾> [埠] [--pages 名稱關鍵字,…] [--old <改版前程式樹>]
      → 每個情境 × 每個頁面 × 寬度 1384、390、375、320 各拍一張，量 scrollWidth <= innerWidth，
        結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過就印 FAIL、結束碼 1。
      --old <目錄>：改拍改版前的畫面（目錄＝git archive 出來的 origin/main 樹），待回答、知識庫、用量各拍一組當對照。
  「⋯」與固定按鈕列可點性自動檢查：
    python3 test/e2e/shots_aihelp_ui.py --menucheck <埠>
      → 寬度 1384、390、375、360、320 × 字體標準與特大（照 platform/font-size.js 的 choose() 真正設定，並驗 --fz 真的變了），
        對狀態列的「⋯」、知識庫第一列與最後一列的「⋯」，打開後對每個項目 document.elementFromPoint(項目中心) 必須命中該項目本身
        （且整個選單在可視範圍內）；待回答右面板底部的「略過／AI 擬答／上架」（手機是固定在底部的列，桌機捲到頁底）同樣逐顆檢查，
        不能被右下角小幫手浮動鈕或手機底部分頁列蓋住。任一不是 → FAIL、結束碼 1。
預覽埠只用 9366–9369。
"""
import copy
import json
import os
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import MockBackend, login, start_server  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

WIDTHS = [1384, 390, 375, 320]
PIN = '2026-12-23T10:00:00+08:00'   # 預覽與截圖固定的「現在」：今天＝2026-12-23
TODAY = '2026-12-23'
AI_OPS = ('ask', 'draft')
TALLY = {'draft_calls': 0, 'ask_calls': 0, 'draft_clicks': 0}   # 假後端收到的 AI 呼叫次數 vs 腳本明確點「AI 擬答」的次數
SCOPE = '[data-role="ai-root"]'
SCENES = ['normal', 'empty', 'paused']


def lcg(seed):
    s = [seed]

    def rnd():
        s[0] = (s[0] * 1664525 + 1013904223) % 4294967296
        return s[0] / 4294967296
    return rnd


# ---- 假資料（全部虛構） ----
PENDING = [
    # (id, 問題, m, v, 原因, 出現次數, 時間 UTC)
    ('aip_01', '忘記打卡要怎麼補？', 'me', 'profile', 'unknown', 3, '2026-12-23T02:12:00.000Z'),
    ('aip_02', '宿舍冷氣壞了找誰？', 'users', 'list', 'unknown', 2, '2026-12-22T08:30:00.000Z'),
    ('aip_03', '特休可以跨年嗎？', '', '', 'thumbs_down', 1, '2026-12-19T03:05:00.000Z'),
    ('aip_04', '示範長問題：同仁在月底前要把這個月所有的代墊款項整理成清單、附上每一張收據的照片、再請主管逐筆確認簽名，之後才能送出請款，那如果中間有一張收據遺失了，或是店長剛好請假沒辦法簽，這種情況要怎麼處理才不會耽誤到月底的匯款時間呢？', 'approvals', 'mine', 'unknown', 1, '2026-12-18T05:40:00.000Z'),
    ('aip_05', '新人第一天要帶什麼？', '', '', 'unknown', 1, '2026-12-17T01:20:00.000Z'),
]
KB = [
    # (id, 問題, 答案, 找誰, 狀態, 有效到, 更新日, m, v)
    ('kb001', '怎麼請特休？', '打開 LINE 打卡，選「加班請假」，填日期與假別後送出，由店長審核。', '店長', 'live', '2027-05-30', '2026-12-18', '', ''),
    ('kb002', '薪資單在哪裡看？', '到「我的資料」按「薪資單」，每月 10 日後可看上個月的。', '人資', 'live', '2027-06-20', '2026-12-20', 'me', 'profile'),
    ('kb003', '制服多久換一次？', '每年可換兩套，舊的要拿回店裡，由店長登記。', '店長', 'live', '2026-12-31', '2026-11-30', '', ''),
    ('kb004', '貨單拍不清楚怎麼辦？', '請重拍一張，光線充足、四邊都在畫面內，再重新送出。', '財務', 'live', '2027-05-22', '2026-11-22', '', ''),
    ('kb005', '加班要找誰核？', '先請店長核，再由區域負責人核。', '', 'live', '2026-12-28', '2026-12-10', '', ''),
    ('kb006', '請假單送出後在哪裡看？', '到「表單簽核」的「我的單」，可看到目前簽到哪一關。', '', 'live', '2027-04-15', '2026-12-01', 'approvals', 'mine'),
    ('kb007', '忘記密碼怎麼辦？', '在登入頁按「忘記密碼」，用 LINE 重設；若沒綁 LINE，請找資訊部。', '資訊部', 'live', '2027-03-01', '2026-11-05', '', ''),
    ('kb008', '盤點抽查怎麼填？', '到「盤點抽查」選店、選日期，逐項填完按送出；漏填的項目會標紅。', '督導', 'live', '2027-02-11', '2026-11-12', '', ''),
    ('kb009', '特休可以跨年嗎？', '當年度特休請在該年度內休完，未休完的依規定折算。', '人資', 'live', '2026-12-20', '2026-06-20', '', ''),
    ('kb010', '發票載具怎麼設定？', '示範長答案：先到財政部電子發票平台申請手機條碼，再把條碼輸入店內的收銀系統設定頁，完成後請店長試刷一張測試發票，確認載具歸戶成功，之後每一張發票都會自動歸戶，月底可以在平台上對獎。如果歸戶失敗，請聯絡財務確認條碼是否有輸入錯誤，並重新試一次。', '財務', 'live', '2027-06-01', '2026-12-15', '', ''),
    ('kb011', '宿舍冷氣壞了找誰？', '先拍照，到「宿舍合約」回報，由總務安排維修。', '總務', 'draft', '2027-06-20', '2026-12-21', '', ''),
    ('kb012', '新人報到要帶什麼？', '身分證、存摺影本、兩吋照片兩張。', '人資', 'draft', '2027-06-20', '2026-12-19', '', ''),
    ('kb013', '舊的排班規則', '已經改版，這題停用。', '', 'off', '2026-10-01', '2026-10-05', '', ''),
    ('kb014', '舊的打卡方式', '已經改用 LINE 打卡，這題停用。', '店長', 'off', '2026-09-10', '2026-09-12', '', ''),
]
LOG_QS = ['怎麼改密碼', '加班要找誰核', '年終獎金怎麼算', '請假單送出後在哪裡看', '盤點抽查怎麼填', '忘記打卡要怎麼補']
LOG_PAGES = [('me', 'profile'), ('approvals', 'mine'), ('', ''), ('ai-help', 'usage'), ('approvals', 'submit'), ('users', 'list')]


class M(MockBackend):
    """小幫手管理假後端：aih* 管理 action（platform）＋ svc ai-help 的 status／draft／usage／ask。
    calls_aih＝[action, payload]（寫入類與讀取類全記）；svc 的每個 op 記在 svc_ops，draft／ask 另累加到 TALLY。"""

    def __init__(self, base, scene='normal'):
        super().__init__(base)
        self.scene = scene
        self.paused = scene == 'paused'
        self.calls_aih = []
        self.svc_ops = []
        self.n = 0
        self.pending = []
        self.kb = []
        self.hist = []
        if scene != 'empty':
            for pid, q, m, v, reason, cnt, ts in PENDING:
                self.pending.append({'id': pid, 'log_id': 'aih_' + pid, 'ts': ts, 'q': q, 'm': m, 'v': v, 'reason': reason, 'status': 'open', 'kb_id': '', 'count': cnt})
            for kid, q, a, who, st, exp, upd, m, v in KB:
                self.kb.append({'id': kid, 'm': m, 'v': v, 'question': q, 'answer': a, 'who': who, 'go_m': '', 'go_v': '', 'status': st, 'source': '示範規定',
                                'verified_at': '2026-12-01', 'expires_at': exp, 'updated_at': upd + 'T03:00:00.000Z', 'updated_by': 'admin'})
            for k in self.kb:
                self.hist.append({'hist_id': 'h_' + k['id'] + '_1', 'kb_id': k['id'], 'action': 'create', 'snapshot': dict(k, answer='舊版：' + k['answer'][:12]), 'by': 'admin', 'at': '2026-11-01T02:00:00.000Z'})
                self.hist.append({'hist_id': 'h_' + k['id'] + '_2', 'kb_id': k['id'], 'action': 'update', 'snapshot': dict(k), 'by': 'admin', 'at': k['updated_at']})
        self._logs = None

    # ---- svc /platform/svc/ai-help ----
    def aih_dispatch(self, body):
        op = body.get('op')
        self.svc_ops.append(op)
        if op == 'draft':
            TALLY['draft_calls'] += 1
        if op == 'ask':
            TALLY['ask_calls'] += 1
        if op == 'status':
            return {'ok': True, 'data': {'on': True, 'reason': '', 'left_today': 20}}
        if op == 'usage':
            if self.scene == 'empty':
                return {'ok': True, 'data': {'month': '2026-12', 'usd': 0, 'cap_usd': 28}}
            return {'ok': True, 'data': {'month': '2026-12', 'usd': 4.21, 'cap_usd': 28}}
        if op == 'draft':
            p = next((x for x in self.pending if x['id'] == body.get('pending_id')), None)
            if not p:
                return {'ok': False, 'code': 'bad_input', 'error': 'x'}
            return {'ok': True, 'data': {'question': p['q'], 'answer': 'AI 擬答（示範）：請先到「我的資料」確認，再找店長處理；若還是不行請聯絡人資。', 'who': '店長', 'm': p['m'], 'v': p['v']}}
        if op == 'ask':
            return {'ok': True, 'data': {'id': 'aih_demo', 'kind': 'unknown', 'answer': '這題我還不會', 'who': '', 'go': []}}
        return {'ok': False, 'code': 'bad_input', 'error': 'x'}

    # ---- 問答紀錄 ----
    def logs(self):
        if self._logs is None:
            out = []
            if self.scene != 'empty':
                for i in range(60):
                    day, minute = 23 - (i // 25), 59 - (i % 25)
                    m, v = LOG_PAGES[i % len(LOG_PAGES)]
                    kind = 'unknown' if i % 5 == 2 else 'answered'
                    ans = '這題我還不會' if kind == 'unknown' else '到「我的資料」按「修改密碼」。' + ('先輸入舊密碼，再輸入兩次新密碼，最後按儲存；忘記舊密碼請用 LINE 重設。' * (3 if i == 0 else 1))
                    out.append({'id': 'aih_202612%02d09%02d00_%04x' % (day, minute, i), 'ts': '2026-12-%02dT02:%02d:00.000Z' % (day, minute), 'm': m, 'v': v,
                                'q': LOG_QS[i % len(LOG_QS)] + ('' if i < 6 else '（第 %d 題）' % (i + 1)), 'kind': kind, 'answer': ans, 'kb_ids': '',
                                'feedback': 'down' if i in (1, 7) else ('up' if i == 4 else ''), 'asker': '' if i == 1 else '示範同仁%s（DZY90%d）' % ('甲乙丙'[i % 3], i % 3)})
            self._logs = out
        return self._logs

    def log_list(self, p):
        rows = [x for x in self.logs() if x['ts'][:7] == (p.get('month') or '2026-12')]
        rows.sort(key=lambda x: (x['ts'], x['id']), reverse=True)
        total = len(rows)
        lim = int(p.get('limit') or 50)
        start = 0
        if p.get('before'):
            ids = [x['id'] for x in rows]
            bid = p['before'].partition(':')[2]
            start = ids.index(bid) + 1 if bid in ids else 0
        page = rows[start:start + lim]
        nxt = ('%d:%s' % (0, page[-1]['id'])) if start + lim < total else ''
        return {'ok': True, 'data': {'month': p.get('month'), 'total': total, 'names_ok': True, 'items': page, 'next': nxt}}

    def usage(self, month):
        if self.scene == 'empty':
            return {'ok': True, 'data': {'month': month, 'count': 0, 'answered_ratio': 0, 'down_ratio': 0, 'by_day': [], 'paused': self.paused}}
        rnd = lcg(int(month.replace('-', '')))
        last = 23 if month == '2026-12' else 30
        by_day, total = [], 0
        for d in range(1, last + 1):
            if d % 7 == 6:
                continue
            c = 12 + int(rnd() * 40)
            if d == last:
                c = 41
            by_day.append({'day': '%s-%02d' % (month, d), 'count': c})
            total += c
        return {'ok': True, 'data': {'month': month, 'count': total, 'answered_ratio': 0.91, 'down_ratio': 0.03, 'by_day': by_day, 'paused': self.paused,
                                     'unanswered_count': int(round(total * 0.09)), 'down_count': int(round(total * 0.03))}}   # 2026-12-24 後端新鍵（實際題數）

    # ---- 平台 aih* action ----
    def platform_action(self, action, body):
        if not action.startswith('aih'):
            return super().platform_action(action, body)
        p = body.get('payload') or {}
        self.calls_aih.append([action, copy.deepcopy(p)])
        if action == 'aihSetup':
            return {'ok': True, 'data': {'created': [], 'existed': []}}
        if action == 'aihUsage':
            return self.usage(p.get('month') or '2026-12')
        if action == 'aihLogList':
            return self.log_list(p)
        if action == 'aihPauseSet':
            self.paused = bool(p.get('paused'))
            return {'ok': True, 'data': {'paused': self.paused, 'changed': True}}
        if action == 'aihPendingList':
            items = [dict(x) for x in self.pending if not p.get('status') or x['status'] == p['status']]
            return {'ok': True, 'data': {'items': items, 'open_count': len([x for x in self.pending if x['status'] == 'open'])}}
        if action == 'aihPendingSet':
            x = next((y for y in self.pending if y['id'] == p.get('id')), None)
            if not x:
                return {'ok': False, 'error': 'not_found', 'message': '找不到這一筆待回答'}
            x['status'] = p['status']
            x['kb_id'] = p.get('kb_id', '') if p['status'] == 'done' else ''
            return {'ok': True, 'data': {'id': x['id'], 'status': x['status'], 'kb_id': x['kb_id']}}
        if action == 'aihKbList':
            q = (p.get('q') or '').lower()
            items = [k for k in self.kb if (not p.get('status') or k['status'] == p['status']) and (not q or q in (k['question'] + k['answer'] + k['who']).lower())]
            return {'ok': True, 'data': {'items': copy.deepcopy(items), 'paused': self.paused}}
        if action == 'aihKbHist':
            return {'ok': True, 'data': {'items': list(reversed([x for x in self.hist if x['kb_id'] == p.get('kb_id')]))}}
        if action == 'aihKbSave':
            k = next((y for y in self.kb if y['id'] == p.get('id')), None) if p.get('id') else None
            if p.get('id') and not k:
                return {'ok': False, 'error': 'not_found', 'message': '找不到這一題'}
            self.n += 1
            new = dict(k) if k else {'id': 'kb9%02d' % self.n, 'm': '', 'v': '', 'who': '', 'go_m': '', 'go_v': '', 'source': '', 'status': 'draft', 'verified_at': TODAY, 'expires_at': '2027-06-20'}
            for f in ('m', 'v', 'question', 'answer', 'who', 'go_m', 'go_v', 'status', 'source', 'verified_at', 'expires_at'):
                if f in p:
                    new[f] = p[f]
            new['updated_at'] = '2026-12-23T02:%02d:00.000Z' % (self.n % 60)
            new['updated_by'] = 'admin'
            if k:
                self.kb[self.kb.index(k)] = new
            else:
                self.kb.append(new)
            return {'ok': True, 'data': {'id': new['id'], 'updated_at': new['updated_at'], 'changed': True}}
        if action == 'aihKbImport':
            return {'ok': True, 'data': {'added': 3, 'skipped': 1}}
        return {'ok': False, 'error': 'bad_request', 'message': 'mock 沒有這個 action：' + action}


# ---- 要拍的頁面 ----
def _dots_menu(scope_sel):
    def fn(page, w, scope):
        page.locator(scope_sel + ' [data-role=dots]').first.click()
        page.wait_for_selector(scope_sel + ' .aim-menu:not([hidden])')
        return [('狀態列更多選單', '「⋯」打開', 'viewport')]
    return fn


def _pend_second(page, w, scope):
    page.locator(scope + ' [data-role=pending-item]').nth(1).click()
    page.wait_for_selector(scope + ' [data-role=pending-panel][data-id="aip_02"]')
    page.wait_for_timeout(250)
    return [('選第二題', '點左邊第二題', 'viewport')]


def _pend_typing(page, w, scope):
    """第二題打到一半 → 切去第三題（要是空的、不能帶到別題）→ 切回第二題（打的字還在）；這段順便做斷言，不符就 FAIL"""
    problems = []
    ta = page.locator(scope + ' [data-role=ed-a]')
    ta.fill('先打到一半的答案（示範）…')
    page.locator(scope + ' [data-role=ed-who]').fill('店長')
    page.wait_for_timeout(150)
    shots = [('打到一半', '第二題打到一半', 'viewport')]
    # 切去第三題
    if w <= 860:
        page.locator(scope + ' [data-act=back]').click()
    page.locator(scope + ' [data-role=pending-item]').nth(2).click()
    page.wait_for_selector(scope + ' [data-role=pending-panel][data-id="aip_03"]')
    if page.locator(scope + ' [data-role=ed-a]').input_value() != '':
        problems.append('切到第三題後答案欄不是空的（把第二題的字帶過來了）')
    if page.locator(scope + ' [data-role=ed-q]').input_value() != '特休可以跨年嗎？':
        problems.append('切到第三題後問題欄不是第三題的問題')
    # 切回第二題
    if w <= 860:
        page.locator(scope + ' [data-act=back]').click()
    page.locator(scope + ' [data-role=pending-item]').nth(1).click()
    page.wait_for_selector(scope + ' [data-role=pending-panel][data-id="aip_02"]')
    if page.locator(scope + ' [data-role=ed-a]').input_value() != '先打到一半的答案（示範）…' or page.locator(scope + ' [data-role=ed-who]').input_value() != '店長':
        problems.append('切回第二題後打到一半的內容不見了')
    page.wait_for_timeout(150)
    for p in problems:
        FAILS.append('切換題目：' + p)
    return shots


def _pend_ai(page, w, scope):
    n0 = TALLY['draft_calls']
    TALLY['draft_clicks'] += 1
    page.locator(scope + ' [data-act=draft]').click()
    page.wait_for_function("() => (document.querySelector('[data-role=ed-a]') || {}).value && document.querySelector('[data-role=ed-a]').value.indexOf('AI 擬答') === 0", timeout=8000)
    page.wait_for_timeout(250)
    if TALLY['draft_calls'] != n0 + 1:
        FAILS.append('按一次「AI 擬答」，後端 draft 被呼叫 %d 次' % (TALLY['draft_calls'] - n0))
    return [('AI擬答後', '按「AI 擬答」之後', 'viewport')]


def _seg(key, suffix):
    def fn(page, w, scope):
        page.locator(scope + ' [data-role=kb-status] [data-s=%s]' % key).click()
        page.wait_for_timeout(250)
        return [(suffix, '切到' + suffix, None)]
    return fn


def _kb_row_menu(page, w, scope):
    page.locator(scope + ' [data-role=kb-status] [data-s=all]').click()
    page.wait_for_timeout(200)
    page.locator(scope + ' [data-role=kb-item]').nth(2).locator('[data-role=dots]').click()
    page.wait_for_selector(scope + ' [data-role=kb-item] .aim-menu:not([hidden])')
    return [('列的更多選單', '「⋯」打開', 'viewport')]


def _kb_edit(page, w, scope):
    page.locator(scope + ' [data-role=kb-item] .aim-menu:not([hidden]) [data-act=edit]').click()
    page.wait_for_selector(scope + ' [data-role=kb-item] [data-role=ed-a]')
    page.wait_for_timeout(200)
    return [('編輯', '編輯', None)]


def _kb_hist(page, w, scope):
    page.locator(scope + ' [data-role=kb-item] [data-act=cancel]').click()
    page.locator(scope + ' [data-role=kb-item]').nth(2).locator('[data-role=dots]').click()
    page.locator(scope + ' [data-role=kb-item] .aim-menu:not([hidden]) [data-act=hist]').click()
    page.wait_for_selector(scope + ' [data-role=kb-hist-row]')
    page.wait_for_timeout(200)
    return [('歷史', '看歷史', None)]


def _kb_new(page, w, scope):
    page.locator(scope + ' [data-act=kb-new]').click()
    page.wait_for_selector(scope + ' [data-role=kb-new-host] [data-role=ed-q]')
    page.wait_for_timeout(200)
    return [('新增一題', '新增一題', None)]


def _kb_search_none(page, w, scope):
    page.fill(scope + ' [data-role=kb-search]', '示範查無此題')
    page.wait_for_function("() => document.querySelector('[data-role=kb-count]') && document.querySelector('[data-role=kb-count]').textContent === '共 0 題'", timeout=8000)
    page.wait_for_timeout(200)
    return [('搜尋無結果', '搜尋沒有結果', None)]


def _usage_open(page, w, scope):
    page.locator(scope + ' [data-role=log-item]').first.locator('.aim-lhead').click()
    page.wait_for_timeout(250)
    page.locator(scope + ' [data-role=log-card]').scroll_into_view_if_needed()
    return [('點開對話', '點開第一題看完整對話', 'viewport')]


PAGES = [
    {'name': '待回答', 'hash': '#/ai-help/pending', 'wait': '[data-role=pending-item]', 'scenes': ['normal'],
     'extra': [_dots_menu('[data-role=ai-top]'), _pend_second, _pend_typing, _pend_ai]},
    {'name': '待回答_空狀態', 'hash': '#/ai-help/pending', 'wait': '[data-role=pending-empty]', 'scenes': ['empty']},
    {'name': '待回答_暫停中', 'hash': '#/ai-help/pending', 'wait': '[data-role=pending-item]', 'scenes': ['paused'], 'extra': [_dots_menu('[data-role=ai-top]')]},
    {'name': '知識庫', 'hash': '#/ai-help/kb', 'wait': '[data-role=kb-item]', 'scenes': ['normal'],
     'extra': [_seg('draft', '草稿'), _seg('off', '已下架'), _seg('soon', '快到期'), _kb_row_menu, _kb_edit, _kb_hist, _kb_new, _kb_search_none]},
    {'name': '知識庫_空狀態', 'hash': '#/ai-help/kb', 'wait': '[data-role=kb-count]', 'scenes': ['empty']},
    {'name': '用量', 'hash': '#/ai-help/usage', 'wait': '[data-role=log-item]', 'scenes': ['normal'], 'extra': [_usage_open]},
    {'name': '用量_沒資料', 'hash': '#/ai-help/usage', 'wait': '[data-role=log-count]', 'scenes': ['empty']},
]
# 改版前的對照（--old）：選擇器是舊畫面的
OLD_PAGES = [
    {'name': '待回答', 'hash': '#/ai-help/pending', 'wait': '[data-role=pending-item]', 'scenes': ['normal']},
    {'name': '知識庫', 'hash': '#/ai-help/kb', 'wait': '[data-role=kb-item]', 'scenes': ['normal']},
    {'name': '用量', 'hash': '#/ai-help/usage', 'wait': '[data-role=log-item]', 'scenes': ['normal']},
]
FAILS = []


def pin_time_js():
    return """(() => {
      const Real = Date; const off = new Real(%r).getTime() - Real.now();
      class FakeDate extends Real {
        constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
        static now() { return Real.now() + off; }
      }
      window.Date = FakeDate;
      let seed = 20261223;
      Math.random = () => { seed = (seed * 1664525 + 1013904223) %% 4294967296; return seed / 4294967296; };
    })();""" % PIN


def prepare(context, page, mock):
    """擋外網（只放行本機）、裝假後端、固定時間。Playwright 後註冊的 route 先比對，所以擋外網的先裝。"""
    blocked = []

    def gate(route):
        u = route.request.url
        if u.startswith('http://127.0.0.1') or u.startswith('data:') or u.startswith('blob:'):
            route.continue_()
        else:
            blocked.append(u)
            route.abort()
    page.route('**/*', gate)
    mock.install(page)
    context.add_init_script(pin_time_js())
    return blocked


def free_port(preferred):
    """只在 9366–9369 裡找沒人用的埠（只用能不能 bind 判斷）"""
    want = [preferred] + [p for p in range(9366, 9370) if p != preferred]
    for p in want:
        if not 9366 <= p <= 9369:
            continue
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(('127.0.0.1', p))
            return p
        except OSError:
            pass
        finally:
            s.close()
    raise SystemExit('9366–9369 全都被佔用，請稍後再試')


def open_page(page, base, pg, w):
    page.goto('about:blank')   # 只換 # 不會重載頁面，模組會留著上一頁的狀態；先清掉
    page.goto(base + '/index.html?ui=new' + pg['hash'])
    page.wait_for_selector(pg['wait'], timeout=15000)
    page.wait_for_timeout(500)


def to_top(page):
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(150)


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def ai_summary():
    ok = TALLY['draft_calls'] == TALLY['draft_clicks'] and TALLY['ask_calls'] == 0
    return ok, 'AI 呼叫：svc draft %d 次（腳本明確點「AI 擬答」%d 次）、ask %d 次（應為 0）' % (TALLY['draft_calls'], TALLY['draft_clicks'], TALLY['ask_calls'])


def serve(port, scene, headless):
    httpd, base = start_server(port)
    mock = M(base, scene)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, 'admin', '?ui=new')
        page.goto(base + '/index.html?ui=new#/ai-help/pending')
        print('預覽網址（只有這個瀏覽器視窗連得上假資料）：%s/index.html?ui=new#/ai-help/pending' % base)
        print('知識庫：%s/index.html?ui=new#/ai-help/kb' % base)
        print('用量：%s/index.html?ui=new#/ai-help/usage' % base)
        print('情境 %s；假資料、時間固定在 %s；「AI 擬答」按了才會呼叫（假的，不花錢）；縮到 860px 以下看手機版；關掉視窗就結束。' % (scene, TODAY))
        sys.stdout.flush()
        if headless:
            page.wait_for_timeout(1500)
        else:
            page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def shoot(out, port, only=(), old_tree=None):
    os.makedirs(out, exist_ok=True)
    if old_tree:
        common.ROOT = os.path.abspath(old_tree)
    httpd, base = start_server(port)
    pages_all = OLD_PAGES if old_tree else PAGES
    lines, bad = [], 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scene in SCENES:
            pages = [pg for pg in pages_all if scene in pg['scenes'] and (not only or any(k in pg['name'] for k in only))]
            if not pages:
                continue
            mock = M(base, scene)
            for w in WIDTHS:
                context = browser.new_context(viewport={'width': w, 'height': 900})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)   # 等「登入成功」的提示自己消失
                for pg in pages:
                    open_page(page, base, pg, w)
                    shots = [(pg['name'], measure(page))]
                    to_top(page)
                    page.screenshot(path=os.path.join(out, '%s_%d.png' % (pg['name'], w)), full_page=True)
                    for fn in pg.get('extra', []):
                        for suffix, _label, *opt in fn(page, w, SCOPE):
                            page.wait_for_timeout(200)
                            vp = bool(opt and opt[0] == 'viewport')
                            if not vp:
                                to_top(page)
                            page.screenshot(path=os.path.join(out, '%s_%s_%d.png' % (pg['name'], suffix, w)), full_page=not vp)
                            shots.append((pg['name'] + '·' + suffix, measure(page)))
                    for name, (sw, iw) in shots:
                        ok = sw <= iw
                        if not ok:
                            bad += 1
                        lines.append('%s｜%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (scene, name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
                if blocked or mock.leaked:
                    bad += 1
                    lines.append('FAIL 有外網請求被擋或流出：%s %s' % (blocked[:3], mock.leaked[:3]))
                context.close()
        browser.close()
    httpd.shutdown()
    for f in FAILS:
        bad += 1
        lines.append('FAIL ' + f)
    if not old_tree:
        ok, msg = ai_summary()
        lines.append(('' if ok else 'FAIL ') + msg)
        if not ok:
            bad += 1
    open(os.path.join(out, '橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    print('結果：%s' % ('全部沒有橫向捲動' if not bad else 'FAIL %d 項' % bad))
    sys.exit(1 if bad else 0)


MENU_WIDTHS = [1384, 390, 375, 360, 320]
MENU_JS = r"""(menu) => {
  const out = { n: 0, bad: [], inView: true };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const r = menu.getBoundingClientRect();
  out.inView = r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
  out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
  menu.querySelectorAll('.aim-mi').forEach((it) => {
    const b = it.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    out.n += 1;
    if (hit !== it) out.bad.push({ text: it.textContent, x: Math.round(x), y: Math.round(y), hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null });
  });
  return out;
}"""
FOOT_JS = r"""(foot, toBottom) => {
  // toBottom：先把頁面所有可捲的祖先捲到底（桌機在頁底檢查）；否則維持剛打開的捲動位置（右下角小幫手浮動鈕此時最可能蓋到按鈕）
  if (toBottom) {
    for (let p = foot.parentElement; p; p = p.parentElement) { if (p.scrollHeight > p.clientHeight) p.scrollTop = p.scrollHeight; }
    window.scrollTo(0, document.documentElement.scrollHeight);
  }
  const out = { n: 0, bad: [], inView: true };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  foot.querySelectorAll('.btn').forEach((it) => {
    const b = it.getBoundingClientRect();
    const inside = b.left >= 0 && b.top >= 0 && b.right <= vw && b.bottom <= vh;
    if (!inside) { out.inView = false; if (!toBottom) return; }   // 沒捲動的狀態：在視窗外的按鈕之後捲到底再檢查
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    out.n += 1;
    if (!(hit === it || (hit && it.contains(hit)))) out.bad.push({ text: it.textContent, x: Math.round(x), y: Math.round(y), hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null });
  });
  return out;
}"""


def set_fz(page, code):
    """字體大小：照 platform/font-size.js 的 choose()（同一個模組實例），不是只改 data-fz 屬性；並驗 --fz 真的變了"""
    page.evaluate("(c) => import('/platform/font-size.js').then((m) => m.choose(c))", code)
    page.wait_for_timeout(200)
    got = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--fz').trim()")
    want = {1: '1', 2: '1.15', 3: '1.3'}[code]
    return got == want, got


def menucheck(port):
    httpd, base = start_server(port)
    st = {'menus': 0, 'items': 0, 'foots': 0, 'fail': 0}
    lines = []

    def check_menu(page, dots, label):
        dots.scroll_into_view_if_needed()
        dots.click()
        menu = dots.locator('xpath=following-sibling::div[contains(@class,"aim-menu")]')
        menu.wait_for(state='visible', timeout=5000)
        res = menu.evaluate(MENU_JS)
        st['menus'] += 1
        st['items'] += res['n']
        probs = []
        if res['n'] == 0:
            probs.append('選單沒有項目')
        if not res['inView']:
            probs.append('選單超出可視範圍 %s' % res['rect'])
        if res['bad']:
            probs.append('點不到的項目 %s' % res['bad'])
        if probs:
            st['fail'] += 1
            lines.append('FAIL %s｜%s' % (label, '；'.join(probs)))
        page.keyboard.press('Escape')
        page.wait_for_timeout(60)

    def check_foot(page, label):
        foot = page.locator(SCOPE + ' [data-role=pending-foot]')
        foot.wait_for(state='visible', timeout=5000)
        probs = []
        for to_bottom, where in ((False, '剛打開（沒捲動）'), (True, '捲到頁底')):
            res = foot.evaluate(FOOT_JS, to_bottom)
            st['foots'] += 1
            if to_bottom and res['n'] != 3:
                probs.append('%s：按鈕列不是三顆（%d）' % (where, res['n']))
            if to_bottom and not res['inView']:
                probs.append('%s：按鈕列超出可視範圍' % where)
            if res['bad']:
                probs.append('%s：被蓋住或點不到 %s' % (where, res['bad']))
        if probs:
            st['fail'] += 1
            lines.append('FAIL %s｜%s' % (label, '；'.join(probs)))

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in MENU_WIDTHS:
            for fz in (1, 3):
                mock = M(base, 'normal')
                context = browser.new_context(viewport={'width': w, 'height': 800 if w > 500 else 740})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)
                tag0 = '寬%d 字體%s' % (w, '標準' if fz == 1 else '特大')
                # 待回答：狀態列「⋯」＋右面板底部按鈕列
                page.goto('about:blank')
                page.goto(base + '/index.html?ui=new#/ai-help/pending')
                page.wait_for_selector(SCOPE + ' [data-role=pending-item]', timeout=15000)
                ok, got = set_fz(page, fz)
                if not ok:
                    st['fail'] += 1
                    lines.append('FAIL %s｜字體沒有真的套用：--fz=%s' % (tag0, got))
                page.wait_for_timeout(300)
                check_menu(page, page.locator(SCOPE + ' [data-role=ai-top] [data-role=dots]'), '%s｜狀態列「⋯」' % tag0)
                if w <= 860:
                    page.locator(SCOPE + ' [data-role=pending-item]').first.click()
                page.wait_for_selector(SCOPE + ' [data-role=pending-foot]', timeout=5000)
                check_foot(page, '%s｜待回答按鈕列（略過／AI 擬答／上架）' % tag0)
                # 知識庫：第一列與最後一列的「⋯」（全部）
                page.goto('about:blank')
                page.goto(base + '/index.html?ui=new#/ai-help/kb')
                page.wait_for_selector(SCOPE + ' [data-role=kb-item]', timeout=15000)
                set_fz(page, fz)
                page.wait_for_timeout(300)
                page.locator(SCOPE + ' [data-role=kb-status] [data-s=all]').click()
                page.wait_for_timeout(200)
                items = page.locator(SCOPE + ' [data-role=kb-item]')
                n = items.count()
                for lbl, idx in (('第一列', 0), ('最後一列', n - 1)):
                    check_menu(page, items.nth(idx).locator('[data-role=dots]'), '%s｜知識庫%s' % (tag0, lbl))
                if blocked or mock.leaked:
                    st['fail'] += 1
                    lines.append('FAIL %s｜有外網請求被擋或流出' % tag0)
                context.close()
        browser.close()
    httpd.shutdown()
    ok, msg = ai_summary()
    lines.append(('' if ok else 'FAIL ') + msg)
    if not ok:
        st['fail'] += 1
    print('\n'.join(lines))
    print('選單可點性檢查：檢查 %d 個選單、%d 個項目、%d 組固定按鈕列、FAIL %d' % (st['menus'], st['items'], st['foots'], st['fail']))
    sys.exit(1 if st['fail'] else 0)


def main():
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    only = args[args.index('--pages') + 1].split(',') if '--pages' in args else []
    old = args[args.index('--old') + 1] if '--old' in args else None
    skip = set()
    for flag in ('--pages', '--old', '--scene'):
        if flag in args:
            skip.add(args[args.index(flag) + 1])
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, free_port(int(nums[0]) if nums else 9366), only, old)


if __name__ == '__main__':
    if '--menucheck' in sys.argv:
        _nums = [a for a in sys.argv[1:] if a.isdigit()]
        menucheck(free_port(int(_nums[0]) if _nums else 9366))
    elif '--serve' in sys.argv:
        _args = sys.argv[1:]
        _nums = [a for a in _args if a.isdigit()]
        _scene = _args[_args.index('--scene') + 1] if '--scene' in _args else 'normal'
        if _scene not in SCENES:
            raise SystemExit('--scene 只能是 %s' % '、'.join(SCENES))
        serve(free_port(int(_nums[0]) if _nums else 9366), _scene, '--headless' in _args)
    else:
        main()
