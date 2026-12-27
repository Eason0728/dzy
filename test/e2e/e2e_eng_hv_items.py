#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""點交清單的新增／修改／刪除＋預設點交清單，對「真的 Eng.gs」（eng_backend.mjs）的手機畫面 e2e。
流程：登入→改預設清單（加、調順序、改、刪、兩人同時改）→新店開始點交帶新清單、早已開始的店不變
→單店加一項、改一項、刪一項（含有缺失不能刪）→逐項拍照確認→全部確認完還能加→點交這一站標完成→不能再加
→營運部帳號看不到按鈕、直接打後端也被擋。375 與 320 寬各量一次橫向捲軸與按鈕高度。
全部假資料、只連 127.0.0.1。用法：python3 test/e2e/e2e_eng_hv_items.py（設 HV_SHOTS=<資料夾> 就把 375 寬的截圖存過去）"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eng_harness as H  # noqa: E402
from e2e_eng_live import FAILS, PASSES, NS, check, jpeg_bytes, fill, chip, ok_click, confirm_yes, pid_of, api, stations  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

SHOTS = os.environ.get('HV_SHOTS', '')
TPL = 'eng-newstore/hvtpl'
TODO = 'eng-newstore/todo'
PLANS = ['2026-11-03', '2026-11-17', '2026-11-24', '2026-12-21', '2027-01-12', '2027-01-19', '2027-01-26', '2027-01-29']
STALE = '清單剛被別人改過，已更新成最新的。你剛才的修改沒有存進去，請再改一次。'
LOCK = '點交這一站已經標完成。要再加項目，請先到「進度」把這一站取消完成。'
NEED_FIX = '這一項還有缺失沒處理完，要先把缺失複查通過，才能刪掉。'
ITEM_STALE = '這一項剛被別人改過，已更新成最新的。你剛才的修改沒有存進去，請再改一次。'


def shot(page, name, full=True):
    """375 寬截圖。full：把視窗暫時拉到整頁高（固定列才不會疊在中間）；提示泡泡先藏起來。確認框用 full=False"""
    if not SHOTS:
        return
    os.makedirs(SHOTS, exist_ok=True)
    hide = page.add_style_tag(content='.toast-stack{visibility:hidden !important}')
    if full:
        h = page.evaluate('document.documentElement.scrollHeight')
        page.set_viewport_size({'width': 375, 'height': max(812, h)})
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, name + '.png'))
    if full:
        page.set_viewport_size({'width': 375, 'height': 812})
    hide.evaluate('e => e.remove()')


def text(page):
    return page.inner_text('.eng-root')


def wait_text(page, s):
    page.wait_for_function("s => { const r = document.querySelector('.eng-root'); return !!r && r.innerText.indexOf(s) >= 0; }", arg=s, timeout=15000)


def wait_list(page):
    """回到清單頁（不是表單）而且畫好了"""
    page.wait_for_function("location.href.indexOf('form=') < 0 && !!document.querySelector('.eng-hvd')", timeout=15000)
    page.wait_for_timeout(300)


def wait_handover(page):
    page.wait_for_function("location.href.indexOf('form=') < 0 && !!document.querySelector('[data-act=\"proj-tab\"]') && !!document.querySelector('.eng-ho-i, [data-act=\"ho-add\"]')", timeout=15000)
    page.wait_for_timeout(300)


def names(page):
    return page.locator('.eng-hvd-t b').all_inner_texts()


def tpl_server(env):
    r = api(env, 'eng1', 'engHvTplGet')
    assert r.get('ok'), r
    return r['data']


def items_of(env, pid):
    return stations(env, 'eng1', pid)['handover']['items']


def measure(page, label):
    """目前寬度：沒有橫向捲軸、這次新做的按鈕都 ≥44px"""
    w = page.evaluate('[document.documentElement.scrollWidth, window.innerWidth]')
    check('%s：沒有橫向捲軸（%d ≤ %d）' % (label, w[0], w[1]), w[0] <= w[1], w)
    low = page.evaluate("""() => Array.from(document.querySelectorAll('.eng-ho-ed, .eng-hvd-mv, .eng-hvd-main, [data-act="ho-add"], [data-act="hvt-add"], [data-act="ho-ok"], [data-act="ho-bad"], [data-act="form-ok"], [data-act="form-remove"], [data-act="form-discard"], .eng-chip'))
      .map(b => { const r = b.getBoundingClientRect(); return { t: (b.innerText || b.getAttribute('aria-label') || '').trim(), c: b.className, h: Math.round(r.height), w: Math.round(r.width), right: Math.round(r.right) }; })
      .filter(x => x.h > 0 && (x.h < 44 || x.w < 44 || x.right > window.innerWidth))""")
    check('%s：按鈕高寬都 ≥44px、沒有超出畫面' % label, not low, low)


def both_widths(page, label):
    measure(page, label + '（375）')
    page.set_viewport_size({'width': 320, 'height': 700})
    page.wait_for_timeout(300)
    measure(page, label + '（320）')
    page.set_viewport_size({'width': 375, 'height': 812})
    page.wait_for_timeout(200)


def no_overlap(page, label):
    a = page.locator('[data-act="form-remove"]').bounding_box()
    b = page.locator('[data-act="form-discard"]').bounding_box()
    check('%s：「刪掉這一項」和「放棄，不存了」點擊範圍不重疊' % label, a['y'] + a['height'] <= b['y'], (a, b))


def dialog_no(page):
    page.wait_for_selector('.dialog-actions button', timeout=10000)
    t = page.inner_text('body')
    page.locator('.dialog-actions button').first.click()
    page.wait_for_timeout(600)
    return t


def make_project(env, pid, store):
    r = api(env, 'eng1', 'engProjectCreate', {'id': pid, 'store_name': store, 'brand': 'mala', 'kind': '直營店', 'budget': 1000000, 'plans': PLANS, 'use_tpl': True})
    assert r.get('ok'), r


def start_by_api(env, pid):
    r = api(env, 'eng1', 'engHvStart', {'project_id': pid, 'ver': stations(env, 'eng1', pid)['ver'], 'req_id': 'R-e2e-start-' + pid})
    assert r.get('ok'), r


def confirm_photo(page, jp):
    """按第一顆「拍照確認」、選一張照片，等那顆按鈕少一顆"""
    btns = page.locator('[data-act="ho-ok"]')
    n = btns.count()
    with page.expect_file_chooser() as fc:
        btns.first.click()
    fc.value.set_files([{'name': 'c.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}])
    page.wait_for_function("n => document.querySelectorAll('[data-act=\"ho-ok\"]').length < n", arg=n, timeout=15000)
    page.wait_for_timeout(200)


def row(page, name):
    return page.locator('.eng-ho-i', has_text=name).first


def run_template(env, page):
    print('== 預設點交清單 ==')
    H.open_view(env, page, TODO)
    t = text(page)
    check('全部待辦：「檢核表範本」旁有「預設點交清單」入口', '檢核表範本' in t and '預設點交清單' in t and '之後開始點交的店，會自動帶入這份清單' in t, t[-300:])
    shot(page, '01-entry')
    page.locator('.eng-root [data-act="go"]', has_text='預設點交清單').click()
    page.wait_for_selector('.eng-hvd', timeout=15000)
    check('第一次：就是原本的 12 項、順序相同', names(page) == [x['name'] for x in tpl_server(env)['items']] and len(names(page)) == 12, names(page))
    check('畫面寫清楚只影響之後才開始點交的店', '改這份清單，只會影響之後才「開始點交」的店；已經開始點交的店不會變。' in text(page) and '12 項（最少 1、最多 100）' in text(page))
    check('第一項不能往上、最後一項不能往下', page.locator('[data-act="hvt-up"]').first.is_disabled() and page.locator('[data-act="hvt-down"]').last.is_disabled())
    original = names(page)
    both_widths(page, '預設清單頁')
    shot(page, '02-default-list')

    # 加一項（自己打區域），連按兩次存檔只會多一項
    page.locator('[data-act="hvt-add"]').click()
    page.wait_for_selector('[name="name"]')
    chip(page, 'area', '自己打')
    fill(page, own='示範包廂', name='示範拉門')
    both_widths(page, '預設清單加一項')
    shot(page, '03-default-add')
    n0 = len([c for c in env.calls if c == 'engHvTplSave'])
    page.evaluate("() => { const b = document.querySelector('[data-act=\"form-ok\"]'); b.click(); b.click(); }")
    wait_list(page)
    check('加一項：排在最後、只送出一次', names(page) == original + ['示範拉門'] and len([c for c in env.calls if c == 'engHvTplSave']) == n0 + 1, names(page))

    # 調順序
    page.locator('[data-act="hvt-up"]').last.click()
    page.wait_for_function("() => { const a = Array.from(document.querySelectorAll('.eng-hvd-t b')); return a.length === 13 && a[11].innerText === '示範拉門'; }", timeout=15000)
    page.wait_for_timeout(400)
    page.locator('[data-act="hvt-down"]').first.click()
    page.wait_for_function("t => document.querySelectorAll('.eng-hvd-t b')[1].innerText === t", arg=original[0], timeout=15000)
    page.wait_for_timeout(400)
    want = [original[1], original[0]] + original[2:11] + ['示範拉門', original[11]]
    check('上下移：畫面與後端順序一致', names(page) == want and [x['name'] for x in tpl_server(env)['items']] == want, names(page))

    # 改一項
    page.locator('.eng-hvd-main', has_text='示範拉門').click()
    page.wait_for_selector('[name="name"]')
    check('改一項：帶出原本的區域與名稱', page.locator('[name="name"]').input_value() == '示範拉門')
    fill(page, name='示範滑門')
    both_widths(page, '預設清單修改一項')
    no_overlap(page, '預設清單修改一項')
    shot(page, '04-default-edit')
    ok_click(page)
    wait_list(page)
    check('改好了', '示範滑門' in names(page) and '示範拉門' not in names(page), names(page))

    # 刪一項（先取消、再確定）
    gone = names(page)[-1]
    page.locator('.eng-hvd-main').last.click()
    page.wait_for_selector('[data-act="form-remove"]')
    page.locator('[data-act="form-remove"]').click()
    ask = dialog_no(page)
    check('刪除前要確認，寫明哪一項', '確定刪掉「' in ask and gone in ask and len(tpl_server(env)['items']) == 13)
    page.locator('[data-act="form-remove"]').click()
    confirm_yes(page)
    wait_list(page)
    check('刪掉了', gone not in names(page) and len(names(page)) == 12, names(page))

    # 兩個人同時改：按箭頭時
    cur = tpl_server(env)
    other = cur['items'] + [{'area': '示範別人', 'name': '示範別人加的'}]
    r = api(env, 'eng2', 'engHvTplSave', {'items': other, 'expected_ver': cur['ver'], 'req_id': 'R-e2e-other-1'})
    assert r.get('ok'), r
    page.locator('[data-act="hvt-down"]').first.click()
    wait_text(page, STALE)
    page.wait_for_timeout(300)
    check('兩人同時改（調順序）：看到提示、畫面換成別人的最新版、沒有蓋掉', names(page) == [x['name'] for x in other] and [x['name'] for x in tpl_server(env)['items']] == [x['name'] for x in other], names(page))
    shot(page, '05-default-conflict')

    # 兩個人同時改：表單開著時
    page.locator('.eng-hvd-main').first.click()
    page.wait_for_selector('[name="name"]')
    fill(page, name='示範我改的')
    cur = tpl_server(env)
    other2 = cur['items'] + [{'area': '示範別人', 'name': '示範別人又加的'}]
    r = api(env, 'eng2', 'engHvTplSave', {'items': other2, 'expected_ver': cur['ver'], 'req_id': 'R-e2e-other-2'})
    assert r.get('ok'), r
    ok_click(page)
    wait_list(page)
    check('兩人同時改（表單）：回清單看最新版、提示沒存進去', STALE in text(page) and '示範我改的' not in names(page) and '示範別人又加的' in names(page) and '示範我改的' not in [x['name'] for x in tpl_server(env)['items']], text(page)[:200])

    # 把別人加的兩項刪掉，清單回到 12 項（含「示範滑門」）
    for label in ['示範別人又加的', '示範別人加的']:
        page.locator('.eng-hvd-main', has_text=label).click()
        page.wait_for_selector('[data-act="form-remove"]')
        page.locator('[data-act="form-remove"]').click()
        confirm_yes(page)
        wait_list(page)
    check('提示只出現一次，之後的操作不再顯示', STALE not in text(page))
    return names(page)


def run_store(env, page, jp, want):
    print('== 單一家店 ==')
    pid = 'EP-HVB000-0001'
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)
    page.locator('[data-act="ho-list"]').click()
    wait_text(page, want[-1])
    t = text(page)
    check('「先看點交清單」是最新的預設清單', all(n in t for n in want), t[:300])
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)
    page.locator('[data-act="ho-start"]').click()
    page.wait_for_selector('.eng-ho-i', timeout=15000)
    page.wait_for_timeout(400)
    its = items_of(env, pid)
    check('新開始點交的店用新清單（項目與順序）', [x['name'] for x in its] == want, [x['name'] for x in its])
    check('每一項有「改」、最下面有「＋加一項」', page.locator('[data-act="ho-edit"]').count() == len(want) and page.locator('[data-act="ho-add"]').count() == 1)
    both_widths(page, '點交頁進行中')
    shot(page, '06-handover-doing')

    # 加一項（現有區域膠囊），連按兩次只多一項
    page.locator('[data-act="ho-add"]').click()
    page.wait_for_selector('[name="name"]')
    area0 = its[0]['area']
    chip(page, 'area', area0)
    fill(page, name='示範掛勾')
    both_widths(page, '單店加一項')
    shot(page, '07-item-add')
    n0 = len([c for c in env.calls if c == 'engHvItemSave'])
    page.evaluate("() => { const b = document.querySelector('[data-act=\"form-ok\"]'); b.click(); b.click(); }")
    wait_handover(page)
    now = items_of(env, pid)
    check('加一項成功、重複按只多一項', len(now) == len(want) + 1 and [x for x in now if x['name'] == '示範掛勾'][0]['area'] == area0 and len([c for c in env.calls if c == 'engHvItemSave']) == n0 + 1, len(now))

    # 改一項：區域改成自己打
    row(page, '示範掛勾').locator('[data-act="ho-edit"]').click()
    page.wait_for_selector('[name="name"]')
    chip(page, 'area', '自己打')
    fill(page, own='示範儲藏室', name='示範層板')
    no_overlap(page, '單店修改一項')
    both_widths(page, '單店修改一項')
    shot(page, '08-item-edit')
    ok_click(page)
    wait_handover(page)
    hit = [x for x in items_of(env, pid) if x['name'] == '示範層板']
    check('改好了（區域、名稱）', len(hit) == 1 and hit[0]['area'] == '示範儲藏室' and '示範儲藏室' in text(page), hit)

    # 兩個分頁：這邊打到一半沒存就返回，同一人在另一邊改了同一項的區域，回來重開不能把它蓋掉
    row(page, '示範層板').locator('[data-act="ho-edit"]').click()
    page.wait_for_selector('[name="name"]')
    fill(page, name='示範打到一半')
    page.locator('.eng-root .eng-back').click()
    wait_handover(page)
    it = hit[0]
    r = api(env, 'eng1', 'engHvItemSave', {'id': it['id'], 'project_id': pid, 'area': '示範別處', 'name': '示範層板', 'ver': it['ver'], 'req_id': 'R-e2e-tab2-1'})
    assert r.get('ok'), r
    row(page, '示範層板').locator('[data-act="ho-edit"]').click()
    page.wait_for_selector('[name="name"]')
    check('舊草稿不帶入：名稱與區域都是最新的，並寫一句提示',
          page.locator('[name="name"]').input_value() == '示範層板' and page.locator('.eng-chip.is-on').inner_text() == '示範別處' and '這一項剛被改過，已顯示最新內容' in text(page), text(page)[:300])
    ok_click(page)
    wait_handover(page)
    now = [x for x in items_of(env, pid) if x['id'] == it['id']][0]
    check('存檔後，另一個分頁改的區域還在', now['area'] == '示範別處' and now['name'] == '示範層板', now)
    r = api(env, 'eng1', 'engHvItemSave', {'id': it['id'], 'project_id': pid, 'area': '示範儲藏室', 'name': '示範層板', 'ver': now['ver'], 'req_id': 'R-e2e-tab2-2'})
    assert r.get('ok'), r
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)

    # 表單開著時，另一個人改了同一項：按存檔、按刪除都回點交頁看最新的，不能蓋掉
    for how in ['存檔', '刪掉']:
        row(page, '示範層板').locator('[data-act="ho-edit"]').click()
        page.wait_for_selector('[name="name"]')
        if how == '存檔':
            fill(page, name='示範我改的')
        cur = [x for x in items_of(env, pid) if x['id'] == it['id']][0]
        r = api(env, 'eng2', 'engHvItemSave', {'id': it['id'], 'project_id': pid, 'area': '示範別人區', 'name': '示範層板', 'ver': cur['ver'], 'req_id': 'R-e2e-open-' + str(cur['ver'])})
        assert r.get('ok'), r
        if how == '存檔':
            ok_click(page)
        else:
            page.locator('[data-act="form-remove"]').click()
            confirm_yes(page)
        wait_handover(page)
        now = [x for x in items_of(env, pid) if x['id'] == it['id']]
        check('表單開著時別人改了同一項（按%s）：回點交頁看到提示、項目是對方的內容' % how,
              ITEM_STALE in text(page) and '示範別人區' in text(page) and '示範我改的' not in text(page)
              and len(now) == 1 and now[0]['area'] == '示範別人區' and now[0]['name'] == '示範層板', (now, text(page)[:300]))
        if how == '存檔':
            both_widths(page, '點交頁撞到別人剛改過')
            shot(page, '13-item-conflict')
        row(page, '示範層板').locator('[data-act="ho-edit"]').click()
        page.wait_for_selector('[name="name"]')
        check('按%s撞到之後重開：表單是最新內容、沒有舊草稿' % how,
              page.locator('[name="name"]').input_value() == '示範層板' and page.locator('.eng-chip.is-on').inner_text() == '示範別人區'
              and '上次沒填完的字' not in text(page) and '這一項剛被改過，已顯示最新內容' not in text(page), text(page)[:300])
        page.locator('.eng-root .eng-back').click()
        wait_handover(page)
        check('提示只出現一次', ITEM_STALE not in text(page))
    now = [x for x in items_of(env, pid) if x['id'] == it['id']][0]
    r = api(env, 'eng1', 'engHvItemSave', {'id': it['id'], 'project_id': pid, 'area': '示範儲藏室', 'name': '示範層板', 'ver': now['ver'], 'req_id': 'R-e2e-open-back'})
    assert r.get('ok'), r
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)

    # 刪一項（還沒拍照的）
    row(page, '示範層板').locator('[data-act="ho-edit"]').click()
    page.wait_for_selector('[data-act="form-remove"]')
    page.locator('[data-act="form-remove"]').click()
    ask = dialog_no(page)
    check('沒拍照的項目：一般確認文字', '確定刪掉「示範儲藏室｜示範層板」嗎？' in ask, ask[-200:])
    page.locator('[data-act="form-remove"]').click()
    confirm_yes(page)
    wait_handover(page)
    check('刪掉了', [x['name'] for x in items_of(env, pid)] == want)

    # 有未結案缺失：不能刪
    first = want[0]
    row(page, first).locator('[data-act="ho-bad"]').click()
    page.wait_for_selector('[name="text"]')
    fill(page, text='示範刮痕', vendor='示範水電行')
    page.locator('.eng-up-file').first.set_input_files([{'name': 'b.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}])
    page.wait_for_timeout(1500)
    ok_click(page)
    wait_handover(page)
    row(page, first).locator('[data-act="ho-edit"]').click()
    page.wait_for_selector('[data-act="form-remove"]')
    check('有未結案缺失：刪除鈕變灰並說明', page.locator('[data-act="form-remove"]').is_disabled() and NEED_FIX in text(page))
    both_widths(page, '有缺失的項目')
    shot(page, '09-item-defect-blocked')
    it = [x for x in items_of(env, pid) if x['name'] == first][0]
    r = api(env, 'eng1', 'engHvItemVoid', {'id': it['id'], 'ver': it['ver'], 'req_id': 'R-e2e-void-defect'})
    check('直接打後端也刪不掉（has_open_defect）', not r.get('ok') and r.get('error') == 'has_open_defect' and r.get('message') == NEED_FIX, r)
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)
    page.locator('[data-act="ho-fixed"]').first.click()
    page.wait_for_selector('[data-act="ho-pass"]', timeout=15000)
    page.wait_for_timeout(400)
    page.locator('[data-act="ho-pass"]').first.click()
    confirm_yes(page)
    page.wait_for_function("!document.querySelector('[data-act=\"ho-pass\"]')", timeout=15000)
    page.wait_for_timeout(400)

    # 逐項拍照確認
    for _ in range(40):
        if page.locator('[data-act="ho-ok"]').count() == 0:
            break
        confirm_photo(page, jp)
    wait_text(page, '點交完成')
    t = text(page)
    check('全部確認完、這一站還沒標完成：保留完成卡與按鈕，下面列出項目、可改可加',
          page.locator('[data-act="ho-station"]').count() == 1 and page.locator('.eng-ho-i').count() == len(want) and page.locator('[data-act="ho-edit"]').count() == len(want) and page.locator('[data-act="ho-add"]').count() == 1, t[:200])
    both_widths(page, '全部確認完')
    shot(page, '10-all-confirmed')

    # 這時也能加一項，再拍照確認
    page.locator('[data-act="ho-add"]').click()
    page.wait_for_selector('[name="name"]')
    chip(page, 'area', area0)
    fill(page, name='示範收尾項')
    ok_click(page)
    wait_handover(page)
    check('完成卡狀態下加得進去，回到進行中', page.locator('[data-act="ho-ok"]').count() == 1 and len(items_of(env, pid)) == len(want) + 1)
    confirm_photo(page, jp)
    wait_text(page, '點交完成')

    # 已拍照確認的項目：確認文字講明照片紀錄
    row(page, '示範收尾項').locator('[data-act="ho-edit"]').click()
    page.wait_for_selector('[data-act="form-remove"]')
    page.locator('[data-act="form-remove"]').click()
    page.wait_for_selector('.dialog-actions button')
    shot(page, '11-delete-confirm-photo', full=False)
    ask = dialog_no(page)
    check('已拍照確認的項目：確認文字講明照片紀錄會消失', '這一項已經拍照確認過。刪掉後，這一項和它的照片紀錄都會從清單消失。確定刪掉嗎？' in ask, ask[-200:])
    page.locator('[data-act="form-remove"]').click()
    confirm_yes(page)
    wait_handover(page)
    check('刪掉了、回到全部確認完', len(items_of(env, pid)) == len(want) and '點交完成' in text(page))

    # 表單開著時另一邊把這一站標完成 → 存檔進不去
    page.locator('[data-act="ho-station"]').click()
    page.wait_for_selector('[name="date"]')
    fill(page, reason='示範補記')
    ok_click(page)
    page.wait_for_function("location.href.indexOf('form=') < 0", timeout=15000)
    page.wait_for_timeout(800)
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)
    check('點交這一站已標完成：項目照列、沒有「改」與「加一項」、寫怎麼辦',
          page.locator('.eng-ho-i').count() == len(want) and page.locator('[data-act="ho-edit"], [data-act="ho-add"]').count() == 0 and text(page).count(LOCK) == 1, text(page)[-200:])
    both_widths(page, '這一站已完成')
    shot(page, '12-station-done')
    H.open_view(env, page, NS + '?id=%s&tab=handover&form=ho-item' % pid)
    fill(page, name='示範硬要加')
    chip(page, 'area', area0)
    ok_click(page)
    page.wait_for_timeout(600)
    check('直接開加一項的網址也存不進去（底部寫原因）', LOCK in page.inner_text('.eng-foot-n') and len(items_of(env, pid)) == len(want))
    r = api(env, 'eng1', 'engHvItemSave', {'id': 'EH-E2E000-0001', 'project_id': pid, 'area': '示範區', 'name': '示範硬要加', 'req_id': 'R-e2e-done-add'})
    check('直接打後端新增：station_done', not r.get('ok') and r.get('error') == 'station_done', r)
    return pid


def run_viewer(env, browser, pid, old_pid):
    print('== 只能看的人 ==')
    ctx, page = env.new_page(browser, 375, 812)
    H.login(env, page, 'ops')
    H.open_view(env, page, TODO)
    check('營運部：全部待辦看不到「預設點交清單」', '預設點交清單' not in text(page))
    H.open_view(env, page, NS + '?id=%s&tab=handover' % old_pid)
    check('營運部：點交頁沒有改、加、拍照等按鈕', page.locator('[data-act="ho-edit"], [data-act="ho-add"], [data-act="ho-ok"], [data-act="ho-bad"]').count() == 0, text(page)[:200])
    cur = tpl_server(env)
    it = items_of(env, old_pid)[0]
    for act, payload in [('engHvTplGet', {}), ('engHvTplSave', {'items': cur['items'], 'expected_ver': cur['ver'], 'req_id': 'R-e2e-ops-1'}),
                         ('engHvItemSave', {'id': 'EH-E2E000-0002', 'project_id': old_pid, 'area': '示範區', 'name': '示範', 'req_id': 'R-e2e-ops-2'}),
                         ('engHvItemVoid', {'id': it['id'], 'ver': it['ver'], 'req_id': 'R-e2e-ops-3'})]:
        r = api(env, 'ops', act, payload)
        check('營運部直接打 %s：被擋（forbidden）' % act, not r.get('ok') and r.get('error') == 'forbidden', r)
    check('被擋之後資料沒變', tpl_server(env) == cur and items_of(env, old_pid)[0]['id'] == it['id'])
    check('營運部頁面沒有 JS 錯誤', not page.errors, page.errors)
    ctx.close()


def main():
    env = H.EngEnv(port=int(os.environ.get('ENG_HV_PORT', '8858')), backend_port=int(os.environ.get('ENG_HV_BACKEND_PORT', '8857'))).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 375, 812)
            H.login(env, page, 'eng1')
            jp = jpeg_bytes(page)
            # 兩家示範店：甲在改預設清單「之前」就開始點交，乙之後才開始
            old_pid = 'EP-HVA000-0001'
            make_project(env, old_pid, '示範舊店')
            make_project(env, 'EP-HVB000-0001', '示範新店')
            start_by_api(env, old_pid)
            before = items_of(env, old_pid)
            want = run_template(env, page)
            check('改預設清單後：早已開始點交的店項目不變', items_of(env, old_pid) == before and len(before) == 12)
            run_store(env, page, jp, want)
            check('工程部頁面沒有 JS 錯誤', not page.errors, page.errors)
            ctx.close()
            run_viewer(env, browser, 'EP-HVB000-0001', old_pid)
            check('全程沒有連到外網', not env.leaks, env.leaks)
            browser.close()
    finally:
        env.stop()
    print('通過 %d、失敗 %d' % (PASSES[0], len(FAILS)))
    for f in FAILS:
        print('FAIL:', f)
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
