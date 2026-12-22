#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""權限設定改外觀：同一組假資料、同一串操作，量「送給後端的寫入請求（action＋payload＋順序）」與確認對話框文字，改版前後逐筆比對。

用法：
  python3 test/e2e/perms_req_compare.py old <改版前的程式樹根目錄> <輸出.json>   # 用舊畫面的選擇器（表單一直開著、按鈕直接在列上）
  python3 test/e2e/perms_req_compare.py new <改版後的程式樹根目錄> <輸出.json>   # 用新畫面（＋ 新增例外、「⋯」撤銷、改了才出現的列儲存）
  python3 test/e2e/perms_req_compare.py both <舊樹> <新樹>                         # 兩邊各跑一次並比對，逐筆相同才結束碼 0
操作：對照表改兩個開關→看名單→取消→再看名單→確認儲存、關掉一項→儲存、改了又放棄（不送）、查同仁；
      個別例外新增（一般碼含到期日、可新增同仁／兼任店長／只看考勤／排班管理／薪酬負責門市各一）、撤銷（取消一次、確認一次；生效中與已過期各一筆）；
      店別對照改一列（其他代碼）儲存、清空一列儲存、對到重複代碼（後端擋）；權限異動逐列已看過、全部已看過。
讀取（permMapGet、permExList…）不比；比寫入與查同仁（permWho）。假資料取自 shots_perms_ui.py（全是虛構）；全程 mock、只連 127.0.0.1。
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

mode = sys.argv[1]


def run_one(mode, tree, out):
    import common
    common.ROOT = tree   # 要服務哪一棵程式樹
    import shots_perms_ui as S
    from playwright.sync_api import sync_playwright
    from common import login, start_server
    NEW = mode == 'new'
    httpd, base = start_server(S.free_port(9376))
    mock = S.PM(base)
    dialogs = []
    steps = []

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = ctx.new_page()
        S.prepare(ctx, page, mock)
        login(page, base, 'admin', '?ui=new')
        page.wait_for_timeout(3300)

        def goto(h, sel):
            page.goto('about:blank')
            page.goto(base + '/index.html?ui=new' + h)
            page.wait_for_selector(sel, timeout=15000)
            page.wait_for_timeout(500)

        def mark(label):
            steps.append([label, len(mock.writes)])

        def wait_writes(n, label):
            page.wait_for_function('() => true')
            for _ in range(60):
                if len(mock.writes) >= n:
                    break
                page.wait_for_timeout(100)
            else:
                raise RuntimeError('等不到請求：' + label)
            page.wait_for_timeout(500)

        def dlg_text():
            t = page.locator('.dialog').first.inner_text()
            dialogs.append(t)
            return t

        def dlg(label):
            page.locator('.dialog-actions .btn', has_text=label).click()
            page.wait_for_function("() => !document.querySelector('.dialog')")

        def role(name):
            page.locator('.pu-role' if NEW else '.pm-role', has=page.locator('span', has_text=name)).first.click()

        def tog(perm):
            page.locator('[data-perm="%s"] [data-act="toggle"]' % perm).first.click()

        # ---------------- 對照表 ----------------
        goto('#/perms/map', '[data-role="feature-row"]')
        role('店長')
        tog('platform.bulletin')
        tog('dorm.read')
        n = len(mock.writes)
        page.click('[data-act="save"]')                       # 看名單（preview）
        page.wait_for_selector('[data-role="preview-body"]')
        wait_writes(n + 1, 'preview1')
        mark('預覽1')
        dlg_text()
        dlg('取消')
        n = len(mock.writes)
        page.click('[data-act="save"]')                       # 再看一次名單 → 確認儲存
        page.wait_for_selector('[data-role="preview-body"]')
        wait_writes(n + 1, 'preview2')
        dlg_text()
        n = len(mock.writes)
        dlg('確認儲存')
        wait_writes(n + 1, 'save1')
        mark('確認儲存（開兩項）')
        page.wait_for_function("() => document.querySelector('[data-role=\"bar-msg\"]').innerText.includes('沒有未儲存')")
        tog('dorm.read')                                      # 關掉一項
        n = len(mock.writes)
        page.click('[data-act="save"]')
        page.wait_for_selector('[data-role="preview-body"]')
        wait_writes(n + 1, 'preview3')
        dlg_text()
        n = len(mock.writes)
        dlg('確認儲存')
        wait_writes(n + 1, 'save2')
        mark('確認儲存（關一項）')
        page.wait_for_function("() => document.querySelector('[data-role=\"bar-msg\"]').innerText.includes('沒有未儲存')")
        role('區督導')
        tog('platform.bulletin')
        tog('dorm.write')
        n = len(mock.writes)
        page.locator('[data-act="revert"]').dispatch_event('click')   # 放棄：不送請求
        page.wait_for_timeout(600)
        mark('放棄（不應有請求）')
        assert len(mock.writes) == n
        page.fill('[data-role="who-input"]', 'DZY901')          # 查同仁
        wait_writes(n + 1, 'who')
        page.wait_for_selector('[data-role="who-item"]')
        mark('查同仁')

        # ---------------- 個別例外 ----------------
        goto('#/perms/ex', '[data-role="ex-new"]' if NEW else '[data-role="ex-form"]')

        def open_form():
            if NEW and page.locator('[data-role="ex-form"]').is_hidden():
                page.click('[data-act="ex-new"]')
            page.wait_for_selector('[data-role="ex-form"]:not([hidden])')

        def add_ex(who, choice, note, until='', mode_v=None, unit_sel=None, unit_val=None):
            open_form()
            page.fill('[data-role="ex-who"]', who)
            page.select_option('[data-role="ex-perm"]', choice)
            if mode_v:
                page.select_option('[data-role="ex-mode"]', mode_v)
            if unit_sel:
                page.select_option(unit_sel, unit_val)
            page.fill('[data-role="ex-until"]', until)
            page.fill('[data-role="ex-note"]', note)
            n = len(mock.writes)
            page.click('[data-role="ex-submit"]')
            wait_writes(n + 1, 'ex ' + choice)
            page.wait_for_selector('.toast:has-text("已新增例外")')
            page.wait_for_timeout(400)
            mark('新增例外 ' + choice)

        add_ex('DZY011 測試甲', 'platform.bulletin', '一般碼含到期日', until='2026-12-31')
        add_ex('DZY012 測試乙', 'audit.read', '拿掉看全部', mode_v='remove')
        add_ex('DZY013 測試丙', '__staff_add__', '可新增同仁', unit_sel='[data-role="ex-staffadd"]', unit_val='s3')
        add_ex('DZY014 測試丁', '__acting__', '兼任店長', until='2027-01-31', unit_sel='[data-role="ex-acting"]', unit_val='s2')
        add_ex('DZY015 測試戊', '__att_view__', '只看考勤', unit_sel='[data-role="ex-unit"]', unit_val='s4')
        add_ex('DZY016 測試己', '__sched_admin__', '排班管理', unit_sel='[data-role="ex-sched"]', unit_val='s5')
        add_ex('DZY011 測試甲', '__payroll_store__', '薪酬負責門市', unit_sel='[data-role="ex-pay"]', unit_val='DEMO2')

        def revoke(ex_id, confirm, expired=False):
            if NEW:
                page.click('[data-act="seg"][data-seg="%s"]' % ('other' if expired else 'live'))
                page.locator('[data-role="ex-item"][data-ex="%s"] [data-role="menu-btn"]' % ex_id).click()
            page.locator('[data-role="ex-item"][data-ex="%s"] [data-act="revoke"]' % ex_id).click()
            page.wait_for_selector('.dialog')
            dlg_text()
            n = len(mock.writes)
            dlg('確定' if confirm else '取消')
            if confirm:
                wait_writes(n + 1, 'revoke ' + ex_id)
                page.wait_for_selector('.toast:has-text("已撤銷")')
                page.wait_for_timeout(400)
            else:
                page.wait_for_timeout(500)
            mark('撤銷 %s %s' % (ex_id, '確定' if confirm else '取消'))

        revoke('X001', False)
        revoke('X001', True)
        revoke('X005', True, expired=True)   # 已過期的也能撤銷

        # ---------------- 店別對照 ----------------
        goto('#/perms/stores', '[data-role="store-row"]')

        def store_save(unit, choice=None, other=None):
            row = page.locator('[data-role="store-row"][data-unit="%s"]' % unit)
            if choice is not None:
                row.locator('select').select_option(choice)
            if other is not None:
                row.locator('[data-role="store-other"]').fill(other)
            n = len(mock.writes)
            row.locator('[data-act="save"]').click()
            wait_writes(n + 1, 'store ' + unit)
            page.wait_for_selector('.toast')
            page.wait_for_timeout(500)
            mark('店別 ' + unit)

        store_save('s6', '__other__', 'demo-x')
        store_save('s1', '')
        store_save('s3', '__other__', 'demo-x')   # 對到已被別的單位用的代碼 → 後端擋（仍是一筆請求）

        # ---------------- 權限異動 ----------------
        goto('#/perms/audit', '[data-role="audit-item"]')
        n = len(mock.writes)
        page.locator('[data-role="audit-item"][data-row="4"] [data-act="seen"]').click()
        wait_writes(n + 1, 'seen')
        page.wait_for_timeout(500)
        mark('已看過 row 4')
        n = len(mock.writes)
        page.click('[data-act="seen-all"]')
        wait_writes(n + 1, 'seen-all')
        page.wait_for_timeout(500)
        mark('全部標為已看過')
        browser.close()
    httpd.shutdown()
    result = {'requests': mock.writes, 'dialogs': dialogs, 'steps': steps, 'leaked': mock.leaked}
    json.dump(result, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, sort_keys=True)
    print('%s：寫入請求 %d 筆、對話框 %d 個 → %s' % (mode, len(mock.writes), len(dialogs), out))
    return result


def norm_req(reqs):
    """store 的請求 payload 照樣比；唯一例外：permExSave 沒有 ex_id（本來就沒有）"""
    return [[a, p] for a, p in reqs]


if mode in ('old', 'new'):
    run_one(mode, os.path.abspath(sys.argv[2]), sys.argv[3])
else:
    old_tree, new_tree = os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
    outs = {}
    for m, tree in (('old', old_tree), ('new', new_tree)):
        out = os.path.join(os.environ.get('PERMS_CMP_OUT', '/private/tmp/claude-501/s/687983095632/scratchpad/perms-b5'), 'req_%s.json' % m)   # PERMS_CMP_OUT＝暫存資料夾（預設同舊版）
        subprocess.check_call([sys.executable, os.path.abspath(__file__), m, tree, out])
        outs[m] = json.load(open(out, encoding='utf-8'))
    a, b = outs['old'], outs['new']
    bad = 0
    for key in ('requests', 'dialogs', 'steps'):
        same = a[key] == b[key]
        print('%s：%s（舊 %d／新 %d）' % (key, '逐筆相同' if same else 'FAIL 不同', len(a[key]), len(b[key])))
        bad += 0 if same else 1
        if not same:
            for i, (x, y) in enumerate(zip(a[key], b[key])):
                if x != y:
                    print('  第 %d 筆：\n    舊 %s\n    新 %s' % (i, json.dumps(x, ensure_ascii=False), json.dumps(y, ensure_ascii=False)))
                    break
    if a['leaked'] or b['leaked']:
        print('FAIL 有外網請求流出：', a['leaked'], b['leaked'])
        bad += 1
    print('逐筆列出（action；payload）：')
    for i, (act, pl) in enumerate(b['requests']):
        print('  %2d. %s %s' % (i + 1, act, json.dumps(pl, ensure_ascii=False, sort_keys=True)))
    print('確認對話框文字：')
    for d in b['dialogs']:
        print('  - %s' % d.replace('\n', ' ｜ ')[:200])
    print('結果：%s' % ('全部逐筆相同' if not bad else 'FAIL'))
    sys.exit(1 if bad else 0)
