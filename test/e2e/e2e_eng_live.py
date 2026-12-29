#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門（新店工程＋文件圖面）對「真的 Eng.gs＋EngCalc.gs＋EngFiles.gs」的完整流程 e2e（eng_backend.mjs 載真後端、svc 檔案路由用記憶體重做）。
流程：工程部（手機 390）新增專案→改預計日（沒寫原因被擋→寫了成功、後面跟著推）→開變更單→上傳簽回→通知廠商→完工→寫日誌帶照片
→點交（有缺失→修好→複查通過→點交這一站完成）→文件圖面上傳圖面、上傳新版、看舊版。
再用營運部、財務部、營運兼財務、沒權限、管理者各看一輪：每頁文字與「每一個網路回應」都掃不該有的東西。
最後管理者走上線準備：清除測試資料→復原→再清除→開始正式使用→再清除被擋。
全部假資料、只連 127.0.0.1。用法：python3 test/e2e/e2e_eng_live.py"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eng_harness as H  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

FAILS = []
PASSES = [0]


def check(name, ok, extra=''):
    if ok:
        PASSES[0] += 1
        print('  ok  ' + name)
    else:
        FAILS.append(name)
        print('  FAIL ' + name + (' —— ' + str(extra)[:300] if extra else ''))


NS = 'eng-newstore/projects'
PDF_SMALL = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'
PDF_BIG = b'%PDF-1.4\n' + (b'0123456789abcdef' * 28000) + b'\n%%EOF\n'      # 約 448KB → 3 段


def jpeg_bytes(page, w=320, h=240):
    """用瀏覽器畫一張小 JPEG（沒有任何真人照片）"""
    import base64
    b64 = page.evaluate("""([w,h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      x.fillStyle = '#9ab'; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(20, 20, 80, 60); return c.toDataURL('image/jpeg', 0.7).split(',')[1]; }""", [w, h])
    return base64.b64decode(b64)


def fill(page, **vals):
    for k, v in vals.items():
        page.locator('[name="%s"]' % k).first.fill(v)


def chip(page, name, text):
    page.locator('.eng-chips[data-name="%s"] .eng-chip' % name, has_text=text).first.click()


def ok_click(page):
    page.locator('[data-act="form-ok"]').click()


def confirm_yes(page):
    page.wait_for_selector('.dialog-actions button', timeout=10000)
    page.locator('.dialog-actions button').last.click()
    page.wait_for_timeout(500)


def pid_of(page):
    m = re.search(r'[?&]id=([^&]+)', page.url)
    return m.group(1) if m else ''


def api(env, who, action, payload=None):
    return env.api(action, payload or {}, env.token(who))


def stations(env, who, pid):
    r = api(env, who, 'engProjectGet', {'id': pid})
    assert r.get('ok'), r
    return r['data']


def wait_toast_or(page, text, timeout=8000):
    page.wait_for_function("t => document.body.innerText.indexOf(t) >= 0", arg=text, timeout=timeout)


def run_engineer(env, browser, st):
    print('== 工程部（手機）：從新增專案走到點交 ==')
    ctx, page = env.new_page(browser, 390, 844)
    H.login(env, page, 'eng1')
    H.open_view(env, page, NS)
    txt = page.inner_text('.eng-root')
    check('測試階段每頁最上面有「測試中」橫幅', '測試中：現在輸入的資料之後會清掉' in txt)
    check('沒有專案：空狀態與新增按鈕（工程部）', '還沒有新店專案' in txt and page.locator('[data-act="new-project"]').count() == 1)
    check('工程部看不到「上線準備」區塊（只有管理者）', '上線準備' not in txt)

    # 新增專案
    page.locator('[data-act="new-project"]').click()
    page.wait_for_selector('[name="store"]')
    fill(page, store='示範竹北店', budget='2800000', openDate='2027-04-30', ownerName='示範加盟主甲', ownerPhone='0900-000-001')
    # 負責工程師：點選（名單來自後端 engMe.staff），不用打字
    pm_chips = page.locator('.eng-chips[data-name="pm"] .eng-chip').all_inner_texts()
    check('負責工程師是膠囊點選：有「先不選」與工程部同仁（甲、乙、己），沒有營運、財務同仁', '先不選' in pm_chips and all(n in pm_chips for n in ['示範工程師甲', '示範工程師乙', '示範工程己']) and not any('營運' in n or '財務' in n for n in pm_chips), pm_chips)
    chip(page, 'pm', '示範工程師乙')
    ok_click(page)
    page.wait_for_function("document.body.innerText.indexOf('示範竹北店') >= 0 && document.querySelector('[data-act=\"proj-tab\"]')", timeout=15000)
    pid = pid_of(page)
    check('新增專案成功並進到專案頁', pid.startswith('EP-'), page.url)
    st['pid'] = pid
    d = stations(env, 'eng1', pid)
    check('後端有這個專案、預算 2,800,000、八站', d['budget'] == 2800000 and len(d['stations']) == 8)
    check('負責工程師存成「示範工程師乙」（pm_emp 是員工編號）', d['pm'] == '示範工程師乙' and d['pmEmp'] != '' and d['pmEmp'] != d['pm'], (d['pm'], d['pmEmp']))
    check('專案頁顯示「負責 示範工程師乙」', '負責 示範工程師乙' in page.inner_text('.eng-root'))
    plan4 = d['stations'][3]['plan']
    plan3 = d['stations'][2]['plan']

    # 改預計日：沒寫原因被擋
    H.open_view(env, page, NS + '?id=%s&tab=progress&form=prog-edit&i=2' % pid)
    nxt = '2027-%s' % ('0' + str(int(plan3[5:7]) + 1) if int(plan3[5:7]) < 9 else str(int(plan3[5:7]) + 1))
    nd = plan3[:5] + ('%02d' % (int(plan3[5:7]) + 1)) + plan3[7:] if int(plan3[5:7]) < 12 else plan3
    n0 = len([c for c in env.calls if c == 'engStationPlan'])
    fill(page, date=nd)
    page.wait_for_timeout(300)
    check('往後延、沒寫原因：存檔列提示要寫原因，按了也不送出', '原因' in page.inner_text('.eng-foot-n'))
    ok_click(page)
    page.wait_for_timeout(500)
    check('沒有打到後端（先提示）', len([c for c in env.calls if c == 'engStationPlan']) == n0)
    fill(page, reason='材料延遲到貨')
    ok_click(page)
    page.wait_for_function("document.querySelector('[data-act=\"proj-tab\"]') !== null", timeout=15000)
    d2 = stations(env, 'eng1', pid)
    check('寫了原因成功：第 3 站日期改了', d2['stations'][2]['plan'] == nd, d2['stations'][2])
    check('後面的站跟著往後推', d2['stations'][3]['plan'] > plan4, (plan4, d2['stations'][3]['plan']))
    check('晚幾天由後端算（late>0）並顯示在專案卡', d2['late'] > 0 and ('晚 %d 天' % d2['late']) in page.inner_text('.eng-root'))

    # 防漏：廠商欄寫了電話 → 後端擋，並指出是「廠商」這一格；紅框與游標落在那一格，標題欄不亮
    H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % pid)
    fill(page, title='加一組插座', amt='38000', vendor='0900-123-456')
    ok_click(page)
    page.wait_for_selector('.eng-field.is-err', timeout=10000)
    errs = page.evaluate("Array.from(document.querySelectorAll('.eng-field.is-err [name]')).map(e => e.name)")
    check('防漏被擋：紅框只落在「廠商」這一格（不是標題、金額）', errs == ['vendor'], errs)
    check('游標在那一格', page.evaluate("document.activeElement ? document.activeElement.name : ''") == 'vendor')
    foot = page.inner_text('.eng-foot-n')
    check('提示是白話：『廠商』裡不能寫電話（財務部看得到這一格），沒有把電話回給畫面以外', '廠商' in foot and '電話' in foot and '財務部' in foot, foot)
    check('被擋的變更單沒有寫進去', len(stations(env, 'eng1', pid)['changes']) == 0)
    # 變更單
    H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % pid)
    fill(page, title='加一組插座', amt='38000', vendor='示範水電行')
    ok_click(page)
    page.wait_for_function("document.body.innerText.indexOf('加一組插座') >= 0 && document.querySelector('[data-act=\"proj-tab\"]')", timeout=15000)
    c = stations(env, 'eng1', pid)['changes']
    check('變更單開好：等簽回、金額 38,000、不計入預估總額', len(c) == 1 and c[0]['state'] == 'wait' and c[0]['amt'] == 38000)
    no = c[0]['no']
    # 還沒簽回就不能通知廠商：畫面上沒有「通知廠商」鈕
    check('還沒簽回：沒有「通知廠商」按鈕', page.locator('[data-act="chg-notify"]').count() == 0)

    # 上傳簽回（先故意讓第一次上傳失敗再重傳那一個：在 e2e_eng_forms 測；這裡走正常流程）
    H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-signed&no=%s' % (pid, no))
    page.locator('.eng-up-file').first.set_input_files([{'name': '簽回報價單.pdf', 'mimeType': 'application/pdf', 'buffer': PDF_SMALL}])
    page.wait_for_function("document.body.innerText.indexOf('簽回報價單.pdf') >= 0", timeout=10000)
    page.wait_for_timeout(800)
    ok_click(page)
    page.wait_for_function("document.querySelector('[data-act=\"proj-tab\"]') !== null", timeout=15000)
    c = stations(env, 'eng1', pid)['changes'][0]
    check('簽回上傳成功：state=signed、帶著檔案', c['state'] == 'signed' and len(c['signedFiles']) == 1, c)
    p = stations(env, 'eng1', pid)
    check('簽回後才計入預估總額（後端算：2,838,000）', p['sum']['est'] == 2838000, p['sum'])
    # 通知廠商、完工
    page.locator('[data-act="chg-notify"]').first.click()
    confirm_yes(page)
    page.wait_for_function("document.querySelector('[data-act=\"chg-finish\"]') !== null", timeout=15000)
    check('通知廠商後變成施工中', stations(env, 'eng1', pid)['changes'][0]['state'] == 'work')
    page.locator('[data-act="chg-finish"]').first.click()
    confirm_yes(page)
    page.wait_for_function("document.body.innerText.indexOf('完工') >= 0", timeout=15000)
    check('完工', stations(env, 'eng1', pid)['changes'][0]['state'] == 'done')
    # 簽回檔點得開（讀回 Blob）
    H.open_view(env, page, NS + '?id=%s&tab=changes' % pid)
    check('完工的變更單：有一列可以點開簽回的報價單', page.locator('[data-act="chg-file"]').count() >= 1)
    page.locator('[data-act="chg-file"]').first.click()
    page.wait_for_selector('[data-act="open-file"]', timeout=10000)
    with page.context.expect_page() as pg:
        page.locator('[data-act="open-file"]').first.click()
    popup = pg.value
    popup.wait_for_timeout(1500)
    check('簽回的 PDF 點了開新分頁、檔案是分段從後端讀回來的（無頭瀏覽器沒有 PDF 檢視器，網址可能停在 about:blank）', any(x.startswith('eng-file-get') for x in env.svc), env.svc[-5:])
    popup.close()

    # 日誌帶照片
    jp = jpeg_bytes(page)
    H.open_view(env, page, NS + '?id=%s&tab=diary&form=diary-new' % pid)
    chip(page, 'trades', '水電')
    fill(page, text='天花板骨架完成七成')
    page.locator('.eng-up-file').first.set_input_files([{'name': 'a.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}])
    page.wait_for_timeout(1500)
    ok_click(page)
    page.wait_for_function("document.body.innerText.indexOf('天花板骨架完成七成') >= 0 && document.querySelector('[data-act=\"proj-tab\"]')", timeout=15000)
    dd = stations(env, 'eng1', pid)['diary']
    check('日誌存好、帶 1 張照片', len(dd) == 1 and len(dd[0]['photos']) == 1, dd)
    page.wait_for_selector('.eng-thumbs img[src^="blob:"]', timeout=10000)
    check('照片縮圖是讀回來的 Blob 網址', True)

    # 同一天第二篇日誌（第四輪 NOTE 4）：這次拍的照片要帶進改字表單，按存檔後原本照片＋新照片都在
    first_photo = dd[0]['photos'][0]
    H.open_view(env, page, NS + '?id=%s&tab=diary&form=diary-new' % pid)
    chip(page, 'trades', '木作')
    fill(page, text='下午補的一句')
    page.locator('.eng-up-file').first.set_input_files([{'name': 'second.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}])
    page.wait_for_function("document.querySelector('.eng-up[data-name=\"photos\"]').getAttribute('data-n') === '1'", timeout=15000)
    ok_click(page)
    page.wait_for_function("location.href.indexOf('form=diary-edit') >= 0", timeout=15000)
    page.wait_for_selector('.eng-up[data-name="photos"] .eng-up-row', timeout=10000)
    check('同日第二篇：這次拍的照片出現在改字表單的照片區（1 張、已上傳）', page.locator('.eng-up[data-name="photos"] .eng-up-row.is-ok').count() == 1 and 'second.jpg' in page.inner_text('.eng-up[data-name="photos"]'), page.inner_text('.eng-fbody')[:300])
    check('提示說照片已放在照片區、確認後按存檔才加進去，沒有再說「沒有存進去」', '照片已經放在照片區' in page.inner_text('body') and '沒有存進去' not in page.inner_text('body'))
    d_mid = stations(env, 'eng1', pid)['diary']
    check('按存檔前：後端那一篇還是原本 1 張照片、字沒被改', len(d_mid) == 1 and d_mid[0]['photos'] == [first_photo] and d_mid[0]['text'] == '天花板骨架完成七成', d_mid)
    ok_click(page)
    page.wait_for_function("document.querySelector('[data-act=\"proj-tab\"]') !== null && location.href.indexOf('form=') < 0", timeout=15000)
    d_end = stations(env, 'eng1', pid)['diary']
    check('存檔後：原本的照片還在、新照片接在後面（共 2 張）、字與工種合進去了', len(d_end) == 1 and len(d_end[0]['photos']) == 2 and d_end[0]['photos'][0] == first_photo and '下午補的一句' in d_end[0]['text'] and sorted(d_end[0]['trades']) == ['木作', '水電'], d_end)

    # 點交
    H.open_view(env, page, NS + '?id=%s&tab=handover' % pid)
    page.locator('[data-act="ho-start"]').click()
    page.wait_for_selector('[data-act="ho-ok"]', timeout=15000)
    items = stations(env, 'eng1', pid)['handover']['items']
    check('開始點交：清單帶出來', len(items) >= 3, len(items))
    # 第一項記成有缺失
    page.locator('[data-act="ho-bad"]').first.click()
    page.wait_for_selector('[name="text"]')
    fill(page, text='右側有刮痕', vendor='示範水電行')
    page.locator('.eng-up-file').first.set_input_files([{'name': 'b.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}])
    page.wait_for_timeout(1500)
    ok_click(page)
    page.wait_for_selector('[data-act="ho-ok"]', timeout=15000)
    # 其他每一項拍照確認
    for _ in range(60):
        btns = page.locator('[data-act="ho-ok"]')
        if btns.count() == 0:
            break
        with page.expect_file_chooser() as fc:
            btns.first.click()
        fc.value.set_files([{'name': 'c.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}])
        page.wait_for_function("n => document.querySelectorAll('[data-act=\"ho-ok\"]').length < n", arg=btns.count(), timeout=15000)
    h = stations(env, 'eng1', pid)['handover']
    check('逐項拍照確認完；有 1 個缺失待修、點交還沒完成', len(h['defects']) == 1 and h['state'] != 'done' and all(i['ok'] or i['bad'] for i in h['items']), h['state'])
    page.locator('[data-act="ho-fixed"]').first.click()
    page.wait_for_selector('[data-act="ho-pass"]', timeout=15000)
    page.locator('[data-act="ho-pass"]').first.click()
    confirm_yes(page)
    page.wait_for_function("document.body.innerText.indexOf('點交完成') >= 0", timeout=15000)
    h = stations(env, 'eng1', pid)['handover']
    check('缺失修好、複查通過 → 後端把點交算完成', h['state'] == 'done' and h['defects'][0]['state'] == 'closed', h['state'])
    # 點交這一站標完成
    page.locator('[data-act="ho-station"]').click()
    page.wait_for_selector('[name="date"]')
    fill(page, reason='點交完成補記')
    ok_click(page)
    page.wait_for_timeout(1500)
    check('頁面沒有 JS 錯誤', not page.errors, page.errors)

    # 開幕後不能取消前面的站（第四輪 NOTE 1）：前 7 站補完成 → 先開著「取消第 3 站」的表單 → 另一邊標開幕 → 按取消，畫面要講白話
    today = api(env, 'eng1', 'engMe')['data']['today']
    LOCK = '已經標開幕了，要先取消開幕才能改前面的站'

    def mark(idx, done):
        pr = stations(env, 'eng1', pid)
        return api(env, 'eng1', 'engStationDone', {'project_id': pid, 'idx': idx, 'done': done, 'reason': '補登', 'ver': pr['ver']})
    for i in (1, 2, 3, 4, 6, 7):
        r = mark(i, today)
        assert r.get('ok'), (i, r)
    H.open_view(env, page, NS + '?id=%s&tab=progress&form=prog-edit&i=2' % pid)
    page.wait_for_selector('[name="station"]')
    check('開幕前：第 3 站已完成，有「取消這一站的完成」', page.locator('[data-act="form-remove"]').is_visible())
    r8 = mark(8, today)
    assert r8.get('ok') and stations(env, 'eng1', pid)['opened'] is True, r8
    page.locator('[data-act="form-remove"]').click()
    confirm_yes(page)
    page.wait_for_function("document.querySelector('.eng-foot-n') && document.querySelector('.eng-foot-n').innerText.indexOf('剛被別人改過') >= 0", timeout=15000)
    check('開幕後（畫面還是舊的）按取消第 3 站：先走「剛被別人改過」（ver 已變），畫面重讀最新並把前站的取消入口收起', not page.locator('[data-act="form-remove"]').is_visible(), page.inner_text('.eng-foot-n'))
    lk = api(env, 'eng1', 'engStationDone', {'project_id': pid, 'idx': 3, 'done': '', 'ver': stations(env, 'eng1', pid)['ver']})
    check('後端（帶最新 ver 直接打）：取消第 3 站 → opened_locked＋白話「%s」' % LOCK, lk.get('ok') is False and lk.get('error') == 'opened_locked' and lk.get('message') == LOCK, lk)
    st_now = stations(env, 'eng1', pid)
    check('後端：第 3 站仍完成、專案仍已開幕（擋在寫入之前）', st_now['stations'][2]['done'] == today and st_now['opened'] is True)
    H.open_view(env, page, NS + '?id=%s&tab=progress&form=prog-edit&i=2' % pid)
    page.wait_for_selector('[name="station"]')
    check('重新開表單：前面站的「取消完成」入口收起，改顯示一句說明', not page.locator('[data-act="form-remove"]').is_visible() and LOCK in page.inner_text('.eng-fbody'), page.inner_text('.eng-fbody')[:300])
    H.open_view(env, page, NS + '?id=%s&tab=progress&form=prog-edit&i=7' % pid)
    page.wait_for_selector('[name="station"]')
    check('開幕（第 8 站）自己仍可取消完成', page.locator('[data-act="form-remove"]').is_visible())
    page.locator('[data-act="form-remove"]').click()
    confirm_yes(page)
    page.wait_for_function("document.querySelector('[data-act=\"proj-tab\"]') !== null && location.href.indexOf('form=') < 0", timeout=15000)
    check('取消開幕後專案不再是已開幕', stations(env, 'eng1', pid)['opened'] is False)
    H.open_view(env, page, NS + '?id=%s&tab=progress&form=prog-edit&i=2' % pid)
    page.wait_for_selector('[name="station"]')
    check('取消開幕後：前面站的「取消完成」又出現', page.locator('[data-act="form-remove"]').is_visible())
    for i in (7, 6, 4, 3, 2, 1):   # 還原：後面的檢查不依賴這幾站完成
        assert mark(i, '').get('ok'), i
    check('頁面沒有 JS 錯誤（開幕鎖）', not page.errors, page.errors)

    # 文件圖面
    H.open_view(env, page, 'eng-docs/stores')
    check('文件圖面：門市清單有這家店', '示範竹北店' in page.inner_text('.eng-root'))
    page.locator('[data-act="go"]', has_text='示範竹北店').first.click()
    page.wait_for_selector('[data-act="doc-upload"]', timeout=10000)
    page.locator('[data-act="doc-upload"]').first.click()
    page.wait_for_selector('[name="title"]')
    fill(page, title='平面配置圖', why='第一版')
    page.locator('.eng-up-file').first.set_input_files([{'name': 'plan.pdf', 'mimeType': 'application/pdf', 'buffer': PDF_BIG}])
    page.wait_for_function("document.body.innerText.indexOf('plan.pdf') >= 0", timeout=10000)
    page.wait_for_function("document.querySelector('.eng-foot-n') && document.querySelector('.eng-foot-n').innerText.indexOf('上傳中') < 0", timeout=20000)
    ok_click(page)
    page.wait_for_selector('text=平面配置圖', timeout=15000)
    check('PDF 450KB 分段上傳（begin／part／end 都走 svc）', any(s.endswith(':begin') for s in env.svc) and sum(1 for s in env.svc if s.endswith(':part')) >= 3, env.svc[-8:])
    page.locator('[data-act="go"]', has_text='平面配置圖').first.click()
    page.wait_for_selector('[data-act="doc-upload"][data-group]', timeout=10000)
    page.locator('[data-act="doc-upload"][data-group]').first.click()
    page.wait_for_selector('[name="why"]')
    fill(page, why='吧台改到入口右側')
    page.locator('.eng-up-file').first.set_input_files([{'name': 'plan2.pdf', 'mimeType': 'application/pdf', 'buffer': PDF_SMALL}])
    page.wait_for_function("document.body.innerText.indexOf('plan2.pdf') >= 0", timeout=10000)
    page.wait_for_timeout(800)
    ok_click(page)
    page.wait_for_function("document.body.innerText.indexOf('每一版') >= 0", timeout=15000)
    tx = page.inner_text('.eng-root')
    check('上傳新版 → 第 2 版，舊版保留', '每一版' in tx and '第 1 版' in tx, tx[:400])
    page.locator('[data-act="go"]', has_text='第 1 版').first.click()
    page.wait_for_selector('text=這是舊版', timeout=10000)
    check('點舊版：看得到舊版（標示這是舊版）', True)
    check('圖面頁沒有 JS 錯誤', not page.errors, page.errors)
    ctx.close()


SECRET_TEXT = re.compile(r'示範加盟主甲|0900-|示範水電行')       # 營運部
SECRET_FIN = re.compile(r'示範加盟主甲|0900-')                    # 財務部看得到廠商（變更單上）
MONEY_TEXT = re.compile(r'\d{1,3}(,\d{3})+|\d\s*元|NT\$')
OPS_KEYS = re.compile(r'"(budget|amount|amt|vendor|owner|ownerName|ownerPhone|changes|bills|sum|billed|billedPct|est)"\s*:')
FIN_KEYS = re.compile(r'"(todos|todoSum|diary|handover|docs|timeline|owner|ownerName|ownerPhone)"\s*:|"stations"\s*:\s*\[\s*\{')
PAGES_OPS = [NS, 'eng-newstore/todo']


def run_viewer(env, browser, who, label, st, want_money, want_todo):
    ctx, page = env.new_page(browser, 390, 844)
    H.login(env, page, who)
    pid = st['pid']
    texts = []
    H.open_view(env, page, NS)
    texts.append(page.inner_text('.eng-root'))
    H.open_view(env, page, NS + '?id=%s' % pid)
    texts.append(page.inner_text('.eng-root'))
    tabs = [t.get_attribute('data-v') for t in page.locator('[data-act="proj-tab"]').all()]
    for tb in tabs:
        H.open_view(env, page, NS + '?id=%s&tab=%s' % (pid, tb))
        texts.append(page.inner_text('.eng-root'))
    if want_todo:
        H.open_view(env, page, 'eng-newstore/todo')
        texts.append(page.inner_text('.eng-root'))
    body = '\n'.join(texts)
    check('%s：頁面上有「測試中」橫幅' % label, '測試中：現在輸入的資料之後會清掉' in body)
    rx = SECRET_TEXT if who == 'ops' else SECRET_FIN
    check('%s：頁面文字沒有加盟主姓名／電話%s' % (label, '／廠商' if who == 'ops' else ''), not rx.search(body), rx.findall(body))
    check('%s：沒有按鈕可改東西（只能查看）' % label, page.locator('[data-act="new-project"], [data-act="proj-edit"], [data-act="form-ok"]').count() == 0)
    if not want_money:
        check('%s：頁面文字沒有金額' % label, not MONEY_TEXT.search(body), MONEY_TEXT.findall(body)[:3])
    mine = [r for r in env.responses if r['who'] == who and str(r['action']).startswith('eng')]
    allt = '\n'.join(r['text'] for r in mine)
    check('%s：每個 eng 網路回應沒有加盟主／電話%s（%d 筆）' % (label, '／廠商' if who == 'ops' else '', len(mine)), not rx.search(allt), rx.findall(allt))
    if who == 'ops':
        check('營運部：網路回應沒有金額相關的鍵', not OPS_KEYS.search(allt), OPS_KEYS.findall(allt))
        check('營運部：網路回應沒有 2800000／38000', '2800000' not in allt and '38000' not in allt)
    if who == 'fin':
        check('財務部：網路回應沒有待辦、時間線、日誌、點交、圖面、加盟主的鍵', not FIN_KEYS.search(allt), FIN_KEYS.findall(allt))
    check('%s：沒有 JS 錯誤' % label, not page.errors, page.errors)
    # 表單網址打進去：營運／財務不給填
    H.open_view(env, page, NS + '?id=%s&tab=changes&form=chg-new' % pid)
    check('%s：直接打表單網址不給填' % label, page.locator('[data-act="form-ok"]').count() == 0)
    ctx.close()
    return mine


def run_plain(env, browser):
    ctx, page = env.new_page(browser, 390, 844)
    H.login(env, page, 'plain')
    nav = page.locator('[data-nav*="eng"]').count()
    check('沒有任何 eng 權限：選單裡沒有工程部門的功能', nav == 0, nav)
    page.goto(env.base + '/index.html#/' + NS)
    page.wait_for_timeout(1500)
    txt = page.inner_text('body')
    check('直接打網址：看不到專案內容（走平台的無權限畫面）', '示範竹北店' not in txt and page.locator('.eng-root [data-act="new-project"]').count() == 0, txt[:200])
    ctx.close()


def run_admin(env, browser, st):
    print('== 管理者：上線準備 ==')
    ctx, page = env.new_page(browser, 390, 844)
    H.login(env, page, 'admin')
    H.open_view(env, page, NS)
    txt = page.inner_text('.eng-root')
    check('管理者看得到「上線準備」，狀態是測試階段', '上線準備' in txt and '現在是測試階段' in txt)
    check('清除／開始 兩顆按鈕與確認字樣欄都在', page.locator('[data-act="live-purge"]').count() == 1 and page.locator('[data-act="live-go"]').count() == 1)
    # 沒打確認字樣：擋
    page.locator('[data-act="live-purge"]').click()
    page.wait_for_function("document.body.innerText.indexOf('才能清除') >= 0", timeout=5000)
    check('沒輸入確認字樣：擋下並講白話', True)
    fill(page, purgeConfirm='清除測試資料')
    page.locator('[data-act="live-purge"]').click()
    confirm_yes(page)
    page.wait_for_function("document.body.innerText.indexOf('清好了') >= 0", timeout=15000)
    t = page.inner_text('.eng-root')
    check('清除成功：顯示每種資料清了幾筆、有「復原這次清除」', re.search(r'清好了：.*\d+ 筆', t) is not None and page.locator('[data-act="live-undo"]').count() == 1, t[-300:])
    check('清掉後專案清單是空的', '還沒有新店專案' in t)
    page.locator('[data-act="live-undo"]').click()
    page.wait_for_function("document.body.innerText.indexOf('已復原') >= 0", timeout=15000)
    check('復原後專案回來了', '示範竹北店' in page.inner_text('.eng-root'))
    # 還有測試資料就不能開始
    fill(page, goConfirm='開始正式使用')
    page.locator('[data-act="live-go"]').click()
    confirm_yes(page)
    page.wait_for_function("document.body.innerText.indexOf('筆測試資料') >= 0", timeout=15000)
    check('還有測試資料：開始被擋，講「還有 N 筆測試資料沒清」', re.search(r'還有 \d+ 筆測試資料', page.inner_text('.eng-root')) is not None)
    fill(page, purgeConfirm='清除測試資料')
    page.locator('[data-act="live-purge"]').click()
    confirm_yes(page)
    page.wait_for_function("document.body.innerText.indexOf('清好了') >= 0", timeout=15000)
    fill(page, goConfirm='開始正式使用')
    page.locator('[data-act="live-go"]').click()
    confirm_yes(page)
    page.wait_for_function("document.body.innerText.indexOf('已於') >= 0", timeout=15000)
    t = page.inner_text('.eng-root')
    today = api(env, 'admin', 'engMe')['data']['today']
    check('上線準備區顯示「已於 M/D 開始正式使用」（日期是按下去那天）', ('已於 %d/%d 開始正式使用' % (int(today[5:7]), int(today[8:10]))) in t, t[-200:])
    check('開始正式使用後：橫幅消失、兩顆按鈕收起來、只留「已正式使用」', '測試中：' not in t and page.locator('[data-act="live-purge"], [data-act="live-go"]').count() == 0)
    r = api(env, 'admin', 'engPurgeTest', {'confirm': '清除測試資料'})
    check('開始之後再清除：後端擋（already_live）', not r.get('ok') and r.get('error') == 'already_live', r)
    ctx.close()


def main():
    env = H.EngEnv(port=int(os.environ.get('ENG_E2E_PORT', '8848')), backend_port=int(os.environ.get('ENG_BACKEND_PORT', '8846'))).start()
    st = {}
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            run_engineer(env, browser, st)
            print('== 營運部／財務部／營運兼財務／沒權限：看到什麼 ==')
            run_viewer(env, browser, 'ops', '營運部', st, False, True)
            run_viewer(env, browser, 'fin', '財務部', st, True, False)
            run_viewer(env, browser, 'both', '營運兼財務', st, True, True)
            run_plain(env, browser)
            run_admin(env, browser, st)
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
