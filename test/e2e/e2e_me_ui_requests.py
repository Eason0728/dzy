#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""「我的資料」改外觀前後：每個動作送出的請求（action、payload）與對話框（標題、內文、按鈕）逐欄比對（2026-12-22）。
全程 mock（沿用 shots_me_ui.py 的假資料），人名電話地址全是虛構。

用法：
  python3 test/e2e/e2e_me_ui_requests.py record <輸出.json> [埠]
      → 在這份程式碼上逐一操作畫面（改版前的畫面與改版後的畫面都認得：有「⋯」就先點開、有「修改資料」就先展開），
        把每一步送出的請求與跳出的對話框記成 JSON。
  python3 test/e2e/e2e_me_ui_requests.py compare <改版前.json> <改版後.json>
      → 兩份逐步比對，全部相同印「全部相同」、有差異印 FAIL 與差在哪、結束碼 1。
改版前的程式碼取法：git archive 17fbd67 解到別的資料夾，把這支與 shots_me_ui.py 複製進去，在那邊跑 record。
登記離職填的是跑的當天（店長最多往回補 7 天，寫死日期過幾天就被擋）：要比對的兩份 record 請在同一天跑。
"""
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import start_server
from shots_me_ui import M, free_port, login, prepare

from playwright.sync_api import sync_playwright

# 這份程式有沒有「離職提醒」視窗（改版前的 17fbd67 沒有）
HAS_LEAVE_CHECKLIST = os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'modules', 'staff-shared', 'leave-checklist.js'))

# 對話框記錄器：每出現一個 .dialog 就記下標題、內文、按鈕
DLG_JS = """
window.__dlgs = [];
new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    const d = n.matches && n.matches('.dialog') ? n : (n.querySelector ? n.querySelector('.dialog') : null);
    if (!d) continue;
    setTimeout(() => {
      window.__dlgs.push({
        title: (d.querySelector('.dialog-title') || {}).innerText || '',
        body: ((d.querySelector('.dialog-body') || {}).innerText || '').replace(/\\s+/g, ' ').trim(),
        buttons: [...d.querySelectorAll('button')].map((b) => b.innerText.trim())
      });
    }, 60);
  }
}).observe(document, { childList: true, subtree: true });
"""
WRITE = {'saveMyProfile', 'changePassword', 'staffCreateByUnit', 'clockJobStatus', 'staffRename', 'staffLeave', 'staffLeaveCancel', 'clockLink',
         'staffReinstate', 'clockAddHome', 'unitApprove', 'unitReject', 'applyApprove', 'applyReject', 'clockMapDecide', 'clockSetHome', 'staffUnitList'}


def goto(page, base, hash_, wait):
    page.goto(base + '/index.html?ui=new#' + hash_)
    page.wait_for_selector(wait, state='attached', timeout=15000)
    page.wait_for_timeout(400)


def row_act(page, emp, act):
    """改版前每列直接有按鈕；改版後收在每列「⋯」選單：有「⋯」就先點開。已停用的人改版後在「已離職」標籤裡。"""
    row = '[data-role="team-row"][data-emp="%s"]' % emp
    if page.locator(row).count() == 0:   # 改版後名單分「在職／還沒開通／已離職」三個標籤：找不到就換標籤找
        for seg in ('work', 'left', 'unopened'):
            if page.locator('[data-seg="%s"]' % seg).count():
                page.click('[data-seg="%s"]' % seg)
                if page.locator(row).count():
                    break
        page.wait_for_selector(row)
    dots = page.locator(row + ' [data-act="row-menu"]')
    if dots.count():
        dots.click()
    page.click(row + ' [data-act="%s"]' % act)


def dialog_click(page, label_sel):
    page.click('.dialog ' + label_sel)
    page.wait_for_timeout(250)


class Rec:
    def __init__(self, page, mock):
        self.page, self.mock, self.steps = page, mock, []
        self.n = 0
        self.d = 0

    def step(self, name, fn):
        self.n = len(self.mock.me_calls)
        self.d = self.page.evaluate('() => (window.__dlgs || []).length')
        fn()
        self.page.wait_for_timeout(500)
        calls = [{'who': w, 'action': a, 'payload': p} for (w, a, p) in self.mock.me_calls[self.n:] if a in WRITE]
        dlgs = self.page.evaluate('(d) => (window.__dlgs || []).slice(d)', self.d)
        self.steps.append({'step': name, 'calls': calls, 'dialogs': dlgs})
        print('步驟 %-28s 請求 %d 個、對話框 %d 個' % (name, len(calls), len(dlgs)))


def new_page(browser, mock, base, user, width=1384):
    ctx = browser.new_context(viewport={'width': width, 'height': 900})
    page = ctx.new_page()
    prepare(ctx, page, mock)
    ctx.add_init_script(DLG_JS)
    login(page, base, user, '?ui=new')
    page.wait_for_timeout(300)
    return page


def record(out, port):
    httpd, base = start_server(port)
    mock = M(base)
    steps = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        # ---- ① 個人資料：改地址、改手機（要目前密碼）、修改密碼 ----
        page = new_page(browser, mock, base, 'DZY100')
        r = Rec(page, mock)
        goto(page, base, '/me/profile', '[data-role="form"]')

        def edit_addr():
            if page.locator('[data-act="edit-profile"]').count():
                page.click('[data-act="edit-profile"]')
            page.fill('#me-address', '示範市新地址 8 號')
            page.click('[data-role="form"] [data-role="submit"]')
        r.step('個人資料：只改地址', edit_addr)

        def edit_phone_nopw():
            if page.locator('[data-act="edit-profile"]').count():
                page.click('[data-act="edit-profile"]')
            page.fill('#me-phone', '0911222333')
            page.click('[data-role="form"] [data-role="submit"]')
        r.step('個人資料：改手機沒填密碼（前端擋）', edit_phone_nopw)

        def edit_phone():
            page.fill('#me-curpw', 'pw-DZY100')
            page.click('[data-role="form"] [data-role="submit"]')
        r.step('個人資料：改手機帶目前密碼', edit_phone)

        def change_pw():
            b = page.locator('[data-act="change-password"]')
            (b if b.count() else page.locator('[data-nav="__password__"]')).first.click()
            page.wait_for_selector('#pw-old')
            page.fill('#pw-old', 'pw-DZY100')
            page.fill('#pw-new', 'new-pass-1234')
            page.fill('#pw-new2', 'new-pass-1234')
            page.click('.dialog .btn-primary')
        r.step('個人資料：修改密碼', change_pw)
        steps += r.steps
        page.context.close()

        # ---- ② 我的單位（店長）：新增、離職、撤銷離職、打卡連結 ----
        page = new_page(browser, mock, base, 'DZY102')
        r = Rec(page, mock)
        goto(page, base, '/me/team', '[data-role="team-row"]')

        def add():
            page.click('[data-role="add-staff"]')
            page.wait_for_selector('#ad-name')
            page.fill('#ad-name', '示範新同仁')
            page.select_option('#ad-title', 'pt')
            page.fill('#ad-hire', '2026-12-22')
            page.fill('#ad-phone', '0900000999')
            page.click('.dialog .btn-primary:has-text("送出")')
            page.wait_for_selector('[data-role="add-result"][data-state="done"]', timeout=15000)
            page.click('.dialog .btn:has-text("關閉")')
        r.step('我的單位：新增同仁', add)

        def leave():
            row_act(page, 'DZY112', 'leave')
            page.wait_for_selector('#lv-date')
            page.fill('#lv-date', datetime.date.today().isoformat())   # 視窗開好才取今天：剛好跨午夜也只會是明天，不會早於下限
            page.click('.dialog .btn-primary:has-text("送出")')
            if HAS_LEAVE_CHECKLIST:   # 離職提醒：等它列出來、關掉、確定不見了再往下
                page.wait_for_selector('.dialog [data-role="leave-checklist-items"]')
                page.click('.dialog .btn:has-text("知道了")')
                page.wait_for_selector('.dialog [data-role="leave-checklist-items"]', state='detached')
            else:
                page.wait_for_selector('#lv-date', state='detached')
        r.step('我的單位：登記離職', leave)

        def leave_cancel():
            row_act(page, 'DZY114', 'leave-cancel')
            page.click('.dialog .btn-primary:has-text("確定")')
        r.step('我的單位：撤銷離職（有確認步驟）', leave_cancel)

        def link():
            row_act(page, 'DZY110', 'link')
            page.wait_for_selector('[data-role="link-url"]', timeout=15000)
            page.click('.dialog:has([data-role="link-url"]) .btn:has-text("關閉")')
        r.step('我的單位：顯示打卡連結', link)
        steps += r.steps
        page.context.close()

        # ---- ③ 我的單位（總部）：改名、復職、在主店建打卡帳號 ----
        page = new_page(browser, mock, base, 'DZY101')
        r = Rec(page, mock)
        goto(page, base, '/me/team', '[data-role="team-row"]')

        def rename():
            row_act(page, 'DZY110', 'rename-clock')
            page.wait_for_selector('#rn2-name')
            page.fill('#rn2-name', '示範正職一改')
            page.click('.dialog .btn-primary:has-text("儲存")')
        r.step('我的單位（總部）：改名', rename)

        def reinstate():
            row_act(page, 'DZY121', 'reinstate')
            page.wait_for_selector('.dialog .btn-primary:has-text("復職")')
            page.click('.dialog .btn-primary:has-text("復職")')
        r.step('我的單位（總部）：復職', reinstate)

        def add_home():
            row_act(page, 'DZY122', 'add-home')
            page.click('.dialog .btn-primary:has-text("建立")')
        r.step('我的單位（總部）：在主店建打卡帳號', add_home)
        steps += r.steps
        page.context.close()

        # ---- ④ 兼任店長：門市切換 ----
        page = new_page(browser, mock, base, 'DZY104')
        r = Rec(page, mock)
        goto(page, base, '/me/team', '[data-role="unit-switch"]')

        def sw():
            page.select_option('[data-role="unit-switch"]', 'mala-ml')
            page.wait_for_selector('[data-role="team-row"][data-emp="DZY300"]')
        r.step('我的單位：門市切換', sw)
        steps += r.steps
        page.context.close()

        # ---- ⑤ 待審核：通過、退回（認領）、通過、退回（新進同仁申請） ----
        page = new_page(browser, mock, base, 'DZY102')
        r = Rec(page, mock)
        goto(page, base, '/me/review', '[data-role="review-row"]')

        def approve():
            page.click('[data-role="review-row"][data-emp="DZY131"] [data-act="approve"]')
            page.click('.dialog .btn-primary:has-text("已核對，通過")')
        r.step('待審核：通過（認領）', approve)

        def reject():
            page.click('[data-role="review-row"][data-emp="DZY132"] [data-act="reject"]')
            page.fill('#rv-reason', '示範退回原因')
            page.click('.dialog .btn-danger:has-text("退回")')
        r.step('待審核：退回（認領）', reject)

        def apply_ok():
            page.click('[data-role="apply-row"][data-id="AP001"] [data-act="apply-approve"]')
            page.click('.dialog .btn-primary:has-text("已核對，通過")')
            page.wait_for_selector('[data-role="apply-approved-emp"]')
            page.click('.dialog .btn-primary:has-text("知道了")')
        r.step('待審核：通過（新進同仁申請）', apply_ok)

        def apply_no():
            page.click('[data-role="apply-row"][data-id="AP002"] [data-act="apply-reject"]')
            page.fill('#apl-reason', '示範退回')
            page.click('.dialog .btn-danger:has-text("退回")')
        r.step('待審核：退回（新進同仁申請）', apply_no)
        steps += r.steps
        page.context.close()

        # ---- ⑥ 打卡對照（店長）：對、不對 ----
        page = new_page(browser, mock, base, 'DZY102')
        r = Rec(page, mock)
        goto(page, base, '/me/clock', '[data-role="cm-row"]')

        def yes():
            page.click('[data-role="cm-row"][data-emp-id="G16"] [data-act="cm-yes"]')
        r.step('打卡對照：對', yes)

        def no():
            page.click('[data-role="cm-row"][data-emp-id="G12"] [data-act="cm-no"]')
            page.click('.dialog .btn-primary')
        r.step('打卡對照：不對（有確認步驟）', no)
        steps += r.steps
        page.context.close()
        browser.close()
    httpd.shutdown()
    json.dump(steps, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, sort_keys=True)
    print('已記錄 %d 步 → %s' % (len(steps), out))


def compare(a, b):
    sa, sb = json.load(open(a, encoding='utf-8')), json.load(open(b, encoding='utf-8'))
    bad = 0
    if [x['step'] for x in sa] != [x['step'] for x in sb]:
        print('FAIL 步驟清單不同：%s ≠ %s' % ([x['step'] for x in sa], [x['step'] for x in sb]))
        sys.exit(1)
    for x, y in zip(sa, sb):
        same_calls, same_dlgs = x['calls'] == y['calls'], x['dialogs'] == y['dialogs']
        ok = same_calls and same_dlgs and len(x['calls']) > 0 or (same_calls and same_dlgs and x['step'].endswith('（前端擋）'))
        print('%s %s｜請求 %d 個%s｜對話框 %d 個%s' % ('PASS' if ok else 'FAIL', x['step'], len(x['calls']), '' if same_calls else '（不同）', len(x['dialogs']), '' if same_dlgs else '（不同）'))
        if not ok:
            bad += 1
            if not same_calls:
                print('  改版前：%s\n  改版後：%s' % (json.dumps(x['calls'], ensure_ascii=False), json.dumps(y['calls'], ensure_ascii=False)))
            if not same_dlgs:
                print('  改版前對話框：%s\n  改版後對話框：%s' % (json.dumps(x['dialogs'], ensure_ascii=False), json.dumps(y['dialogs'], ensure_ascii=False)))
    print('結果：%s' % ('全部相同（%d 步）' % len(sa) if not bad else 'FAIL %d 步不同' % bad))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    a = sys.argv[1:]
    if a and a[0] == 'record' and len(a) >= 2:
        record(a[1], free_port(int(a[2]) if len(a) > 2 else 9392))
    elif a and a[0] == 'compare' and len(a) == 3:
        compare(a[1], a[2])
    else:
        raise SystemExit(__doc__)
