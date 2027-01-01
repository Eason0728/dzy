#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉛：年度計畫（modules/mktplan，行銷部門）。後端＝本機 Node 把 apps-script/platform 的 .gs 載進 vm（mktplan_backend.mjs），
瀏覽器打正式平台網址的請求一律 route 到它，全部假名、零真實網路（做法同 e2e ⑲）。⚠ 計畫內容全是虛構（前綴「假」），不要放真實活動。

涵蓋：
 ① 未初始化（只有查看權的人：請系統管理者初始化；admin：按「初始化年度計畫」）→ 沒有計畫（有編輯權的人新增）→ 讀取失敗可重試（工作階段讀不到、計畫讀不到各一次）
 ② 匯入假計畫：預覽 新增／修改／清空、確認寫入；整批被拒（格式錯、預覽後有人改過任一格＝一格都不寫、重新預覽再寫）；檔案太大、不是 UTF-8
 ③ 匯出（只有一個 BOM）→ 再匯入 0 差異（含 250／007／=1+1／1/6／前後空白／多行／emoji）
 ④ 原地編輯：Ctrl+Enter 存、Esc 取消、重整後還在、未存切走提醒、存檔失敗保留輸入、字數超過擋下、修改紀錄、搜尋標示、月份跳轉、欄頭固定、今年標出本月
 ⑤ 衝突：保留目前內容／用我寫的覆蓋
 ⑥ 僅看者：沒有編輯入口、直接呼叫寫入被後端擋；只有編輯碼的人看得到也改得動；
    全公司可看（2026-12-22 晚）：初始化前一般帳號看不到；初始化後總部非行銷／門市店長／央廚／計時 選單在「行銷部門」、看得到內容、沒有編輯／新增／匯入入口、可匯出；
    手機「功能」頁有磚；admin 在權限設定關掉三條全部職稱查看後，回到看不到選單、打網址進不去、後端擋
 ⑦ 1280／1024／390／320 寬整頁不橫捲（含編輯中、對話框開著）
 ⑧ 手機（≤860px）一次一個月：月份切換、點擊處 ≥44px、輸入 16px、不顯示匯入匯出列印；視窗縮放當場換版
 ⑨ 列印：A4 橫式、12 個月、外框收起、月份不跨頁的樣式、可輸出 PDF
 ⑩ 第 2 輪審查（使用者打的字不可不聲不響消失）：B1 儲存中繼續打字、B2 開頭換行不被吃掉、B3 取消新增計畫後文字框仍可儲存、
    各入口（切格／月份／品牌／搜尋／重新整理／匯入／新增計畫／手機切版）逐一確認；R3 從選單切走再回來（30 分鐘內保留、超過後找回）
"""
import os
import re
import sys
import tempfile
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import check as _check, finish
from mktplan_harness import (Env, login, go, wait_table, cleanup, taipei_now, fake_cells, csv_text, write_file, THEMES, KIND_ZH)

from playwright.sync_api import sync_playwright

Y, M = taipei_now()


def check(cond, label, extra=None):
    _check(bool(cond), label)
    if not cond and extra is not None:
        print('   詳細：%r' % (extra,))


PORT = int(os.environ.get('E2E_PORT', '8844'))
BPORT = int(os.environ.get('E2E_BACKEND_PORT', '8845'))
MOD = '[data-keep=mktplan] '
TMP = tempfile.mkdtemp(prefix='mktplan-e2e-')


def m(page, sel):
    return page.locator(MOD + sel)


def cell(page, key):
    """某一格的按鈕。空的項目列預設收起來：這一列還收著就先按該月的「＋項目」展開"""
    mm, kind, _ = key.split('|')
    add = page.locator(MOD + '[data-a=addrow][data-row="%s|%s"]' % (mm, kind))
    if add.count():
        add.click()
    return page.locator(MOD + '[data-k="%s"]' % key)


def act(page, a):
    """按工具列動作：收在「⋯」選單裡的（匯入／匯出／列印／重新整理，手機還有新增計畫）先打開選單"""
    btn = m(page, '[data-a=%s]' % a)
    if not btn.is_visible():
        m(page, '[data-a=more]').click()
    btn.click()


def no_toast(page):
    page.wait_for_function("()=>!document.querySelector('.toast-stack .toast')", timeout=15000)


def toast_text(page):
    return page.locator('.toast-stack').inner_text()


def dlg(page):
    return page.locator('.dialog')


def dlg_btn(page, text):
    return page.locator('.dialog button', has_text=text)


def hs(page):
    """整頁橫向捲動檢查：documentElement／body／模組容器都不可比可視寬度寬"""
    return page.evaluate("""()=>{const d=document.documentElement,b=document.body,k=document.querySelector('[data-keep=mktplan]');
      return {d:d.scrollWidth,dc:d.clientWidth,b:b.scrollWidth,bc:b.clientWidth,k:k?k.scrollWidth:0,kc:k?k.clientWidth:0,w:window.innerWidth}}""")


def no_hscroll(page):
    r = hs(page)
    return r['d'] <= r['dc'] and r['b'] <= r['bc'] and r['k'] <= r['kc'], r


def rect(page, sel):
    return page.evaluate("(s)=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,l:r.left,r:r.right,w:r.width,h:r.height}}", sel)


def import_file(page, path):
    with page.expect_file_chooser() as fc:
        act(page, 'import')
    fc.value.set_files(path)


def counts_of(page):
    t = page.locator('[data-role=mp-counts]').inner_text()
    n = lambda w: int(re.search(w + r'\s*(\d+)', t).group(1))
    return {'add': n('新增'), 'update': n('修改'), 'clear': n('清空'), 'same': n('相同')}


def text_of(cells, k):
    c = cells.get(k)
    return c['text'] if c else ''


def before_of(page, key):
    """某一格的 ::before（淡「＋」就畫在這裡）"""
    return page.evaluate("(s)=>{const c=getComputedStyle(document.querySelector(s),'::before');return [c.content,Number(c.opacity)]}", MOD + '[data-k="%s"]' % key)


RO_TEXT = '只能查看（你沒有編輯權限）'


def ro_full(page):
    """唯讀說明：不用滑過就整句看得到（沒有被切掉、在畫面寬度內）"""
    return page.evaluate("""(t)=>{const e=document.querySelector('[data-keep=mktplan] [data-role=mp-ro-tag]');if(!e)return false;
      const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return e.innerText===t&&s.visibility==='visible'&&Number(s.opacity)===1&&r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth+1&&e.scrollWidth<=e.clientWidth+1}""", RO_TEXT)


def touch_page(env, browser, who):
    """沒有滑鼠滑過的裝置、電腦版寬度（平板橫放）"""
    ctx, page = env.new_page(browser, 1180, 820, has_touch=True, is_mobile=True)
    login(env, page, who)
    go(env, page)
    wait_table(page)
    return ctx, page


def main():
    env = Env(port=PORT, backend_port=BPORT, no_setup=True).start()
    acc = env.acc
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            run(env, browser, acc)
            browser.close()
    finally:
        env.stop()
        import shutil
        shutil.rmtree(TMP, ignore_errors=True)
    check(not env.leaks, '全程沒有打到任何真實網路（擋下 %d 筆：%s）' % (len(env.leaks), env.leaks[:3]))
    finish()


def run(env, browser, acc):
    # ═════════ ① 未初始化 → admin 初始化 → 沒有計畫 ═════════
    ctx, page = env.new_page(browser)
    login(env, page, 'viewer')   # 營運部同仁＋個別例外只給查看
    go(env, page)
    page.wait_for_selector(MOD + '[data-role=mp-notready]', timeout=15000)
    check('請系統管理者先初始化' in m(page, '[data-role=mp-state]').inner_text() and m(page, '[data-a=setup]').count() == 0,
          '① 未初始化：只有查看權的人看到「請系統管理者先初始化」、沒有初始化鈕')
    cleanup(page, env); ctx.close()

    # 初始化前：沒有個別例外的一般帳號（總部非行銷、門市店長）＝沒有碼＝看不到、後端擋
    for who in ('none', 'storeSm'):
        ctx, page = env.new_page(browser)
        login(env, page, who)
        check(page.locator('[data-nav=mktplan]').count() == 0, '① 未初始化：%s 選單沒有「年度計畫」' % who)
        check(env.api('mktplanMeta', {}, env.token(who)).get('error') == 'forbidden', '① 未初始化：%s 後端擋（forbidden）' % who)
        cleanup(page, env); ctx.close()

    ctx, page = env.new_page(browser)
    login(env, page, 'admin')
    go(env, page)
    page.wait_for_selector(MOD + '[data-role=mp-notready]', timeout=15000)
    check(m(page, '[data-a=setup]').inner_text() == '初始化年度計畫', '① 未初始化：admin 看到「初始化年度計畫」鈕')
    m(page, '[data-a=setup]').click()
    page.wait_for_selector(MOD + '[data-role=mp-empty]', timeout=15000)
    t = m(page, '[data-role=mp-empty]').inner_text()
    check('還沒有任何年度計畫' in t and m(page, '[data-a=mk]').count() == 1, '① 初始化後：沒有計畫的狀態，admin 有「建立」鈕')
    check('直接點格子' not in t and '在全年總覽點月份進到細表，按「＋ 檔期／新品」等按鈕，再點要填的那一週' in t and '未填主軸' in t, '① 空白計畫說明照現在的做法寫（點月份、按「＋項目」再點週） %r' % t)
    tok_admin = env.token('admin')
    again = env.api('mktplanSetup', {}, tok_admin)
    check(again.get('ok') and again['data']['created'] == [] and again['data']['permAdded'] == [], '① 初始化重按不重複（沒有新分頁、沒有新規則）', again)

    # 讀取失敗可重試（工作階段）
    env.fail_next('mktplanMeta', 1, 'error')
    page.reload()
    page.wait_for_selector(MOD + '[data-role=mp-fail-msg]', timeout=15000)
    check('讀取失敗' in m(page, '[data-role=mp-fail-msg]').inner_text() and m(page, '[data-a=retry]').count() == 1, '① 讀取失敗：顯示原因與「重試」')
    m(page, '[data-a=retry]').click()
    page.wait_for_selector(MOD + '[data-role=mp-empty]', timeout=15000)
    check(True, '① 按「重試」後讀得回來')
    cleanup(page, env); ctx.close()

    # ═════════ ② 行銷部同仁：新增計畫、匯入假計畫 ═════════
    ctx, page = env.new_page(browser)
    login(env, page, 'mkt')
    go(env, page)
    page.wait_for_selector(MOD + '[data-role=mp-empty]', timeout=15000)
    st_text = m(page, '[data-role=status]').inner_text()
    check('只能查看' not in st_text and '點格子就能修改' not in st_text and m(page, '[data-a=newplan]').is_visible(), '② 有編輯權的人：沒有「只能查看」、沒有常駐說明文字（改由空格滑過提示）')
    m(page, '[data-a=newplan]').click()
    page.wait_for_selector('.dialog [data-role=mp-np-year]')
    page.fill('.dialog [data-role=mp-np-year]', '1999')
    dlg_btn(page, '建立').click()
    page.wait_for_selector('.dialog [data-role=mp-np-err]')
    check('2024' in page.locator('.dialog [data-role=mp-np-err]').inner_text(), '② 新增計畫：年度不在範圍內 → 留在視窗並說明')
    page.fill('.dialog [data-role=mp-np-year]', str(Y))
    dlg_btn(page, '建立').click()
    wait_table(page)
    check(m(page, '[data-role=brand]').input_value() == 'mzt' and m(page, '[data-role=year]').input_value() == str(Y), '② 建好計畫並切過去（墨竹亭 %d）' % Y)
    check(m(page, '[data-role=mp-now]').count() == 1 and m(page, 'tbody[data-m="%d"] [data-role=mp-now]' % M).count() == 1, '② 今年的計畫：只在 %d 月標「本月」' % M)
    check(m(page, '.mp-mb.on.now').count() == 1 and m(page, '.mp-mb.now').get_attribute('data-m') == str(M), '② 月份列標出本月且選中本月')
    if M > 1:
        page.wait_for_function("()=>window.scrollY>0", timeout=5000)
    top = rect(page, MOD + 'tbody[data-m="%d"]' % M)
    check(top is not None and top['t'] < 900 and top['b'] > 0, '② 開啟後捲到本月（本月 tbody 在畫面內：top=%d）' % top['t'])
    check(m(page, 'tbody[data-m]').count() == 12 and m(page, '.mp-tbl thead th').count() == 6, '② 全年總表：12 個月、欄頭 6 欄（月份與主軸、項目、W1–W4）')
    check(m(page, 'tbody[data-m="1"] tr').count() == 1 and m(page, 'tbody[data-m="1"] [data-a=addrow]').count() == 4, '② 整月都空：只有一排，四顆「＋項目」')
    check(cell(page, '1|theme|0').get_attribute('title') == '點一下新增', '② 空格滑過提示「點一下新增」')
    for kind in ('event', 'exec', 'collab', 'note'):
        m(page, '[data-a=addrow][data-row="1|%s"]' % kind).click()
    check(m(page, 'tbody[data-m="1"] tr').count() == 4 and m(page, 'tbody[data-m="1"] th.mp-mo').get_attribute('rowspan') == '4', '② 每月四列，月份＋主軸跨四列（四個項目都展開）')

    # 沒有滑鼠滑過的裝置（電腦版寬度）：空白主軸常駐「＋ 填主軸」
    ctx_t, pt = touch_page(env, browser, 'mktHm')   # 換另一位行銷同仁：同一帳號在別處登出會讓主畫面的登入失效
    check(pt.evaluate("()=>matchMedia('(hover: none)').matches") and pt.locator(MOD + '.mp-tbl').count() == 1, '② 觸控 1180 寬：是 hover:none、用電腦總表')
    b = before_of(pt, '1|theme|0')
    check(b[0] == '"＋ 填主軸"', '② 觸控 1180 寬：空白主軸不用滑過就顯示「＋ 填主軸」 %s' % b)
    cleanup(pt, env); ctx_t.close()

    # 讀取失敗（計畫內容）可重試
    env.fail_next('mktplanGet', 1, 'error')
    page.reload()
    page.wait_for_selector(MOD + '[data-role=mp-fail]', timeout=15000)
    m(page, '[data-a=retry-plan]').click()
    wait_table(page)
    check(True, '② 計畫內容讀取失敗 → 「重試」後讀得回來')

    # 匯入假計畫（內含各種特殊字串）
    base = fake_cells()
    special = {'1|note|1': '250', '1|note|2': '007', '1|note|3': '=1+1', '1|note|4': '1/6', '2|note|1': '  前後空白  ', '2|note|2': 'a\nb\n\nc',
               '2|note|3': '😀 試吃 😀', '2|note|4': "'=假公式", '4|note|1': '- 第一點\n- 第二點', '4|note|2': '@提到', '4|note|3': '"引號"，逗號'}
    full = dict(base)
    full.update(special)
    full_csv = os.path.join(TMP, 'full.csv')
    write_file(full_csv, csv_text(full, bom=True))
    import_file(page, full_csv)
    page.wait_for_selector('[data-role=mp-counts]', timeout=15000)
    c = counts_of(page)
    want = len([1 for v in full.values() if v != ''])
    check(c['add'] == want and c['update'] == 0 and c['clear'] == 0, '② 匯入預覽（空計畫）：全部是新增 %d 格、沒有修改與清空 %s' % (want, c))
    check(page.locator('[data-role=mp-chg][data-op=add]').count() == want, '② 預覽逐格列出每一筆新增')
    dlg_btn(page, '確認匯入 %d 格' % want).click()
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('已匯入')", timeout=15000)
    tok_mkt = env.token('mkt')
    pid = 'mzt-%d' % Y
    got = env.cells(tok_mkt, pid)
    bad = [k for k, v in full.items() if text_of(got, k) != v]
    check(not bad and len([1 for c2 in got.values() if c2['text']]) == want, '② 匯入後 %d 格逐字相同（特殊字串往返）：不符 %s' % (want, bad[:3]))
    check(m(page, '[data-role=status]').inner_text().count('已填 %d 格' % want) == 1, '② 狀態列「已填 %d 格」' % want)
    page.mouse.move(2, 2)
    b = before_of(page, '1|exec|1')
    check(b[0] == 'none', '② 有滑鼠的電腦：沒滑過的空格不放「＋」 %s' % b)
    ctx_t, pt = touch_page(env, browser, 'mktHm')   # 換另一位行銷同仁：同一帳號在別處登出會讓主畫面的登入失效
    b = before_of(pt, '1|exec|1')
    check(b[0] == '"＋"' and 0 < b[1] < 1, '② 觸控 1180 寬：可編輯的空格常駐淡「＋」 %s' % b)
    b = before_of(pt, '1|exec|2')
    check(b[0] == 'none', '② 觸控 1180 寬：有字的格子沒有「＋」 %s' % b)
    cleanup(pt, env); ctx_t.close()

    # ═════════ ③ 匯出 → 再匯入 0 差異 ═════════
    no_toast(page)
    with page.expect_download() as dl:
        act(page, 'export')
    d = dl.value
    exp1 = os.path.join(TMP, 'export1.csv')
    d.save_as(exp1)
    raw = open(exp1, 'rb').read()
    check(raw[:3] == b'\xef\xbb\xbf' and raw[3:6] != b'\xef\xbb\xbf' and raw.count(b'\xef\xbb\xbf') == 1, '③ 匯出檔只有一個 BOM（沒有重複加）')
    check(d.suggested_filename == '年度計畫-墨竹亭-%d.csv' % Y and b'\r\n' in raw, '③ 檔名「%s」、CRLF' % d.suggested_filename)
    import_file(page, exp1)
    page.wait_for_selector('[data-role=mp-nodiff]', timeout=15000)
    check(dlg_btn(page, '確認匯入').count() == 0 and '完全一樣' in dlg(page).inner_text(), '③ 匯出再匯入：0 差異（沒有確認鈕）')
    dlg_btn(page, '關閉').click()
    got2 = env.cells(tok_mkt, pid)
    check(all(got2[k]['ver'] == got[k]['ver'] for k in got), '③ 0 差異＝所有格子版本都沒動')

    # 太大、非 UTF-8
    big = os.path.join(TMP, 'big.csv')
    write_file(big, 'a' * 200000)
    import_file(page, big)
    page.wait_for_selector('.dialog', timeout=10000)
    check('檔案太大' in dlg(page).inner_text(), '② 匯入：檔案太大 → 說明、沒有送出')
    dlg_btn(page, '關閉').click()
    big5 = os.path.join(TMP, 'big5.csv')
    with open(big5, 'wb') as fh:
        fh.write('月份,本月主軸,項目,W1,W2,W3,W4\r\n1月,'.encode('utf-8') + b'\xb0\xaa\xa4\xa3,' + '活動,,,,'.encode('utf-8'))
    import_file(page, big5)
    page.wait_for_selector('.dialog', timeout=10000)
    check('UTF-8' in dlg(page).inner_text(), '② 匯入：不是 UTF-8 → 請另存成 CSV UTF-8')
    dlg_btn(page, '關閉').click()

    # ═════════ ④ 原地編輯 ═════════
    k1 = '3|event|2'
    cell(page, k1).click()
    ta = m(page, '#mp-ta')
    ta.wait_for(timeout=5000)
    check(m(page, '[data-a=save]').count() == 1 and m(page, '[data-a=cancel]').count() == 1 and m(page, '[data-a=hist]').count() == 1, '④ 點格子：就地出現 儲存／取消／修改紀錄')
    who = m(page, '.mp-ed [data-role=mp-ed-who]')
    check(who.is_visible() and who.inner_text() == '3 月・檔期／新品・W2', '④ 浮動編輯框最上方寫明正在改哪一格 %r' % (who.inner_text() if who.count() else None))
    wb, tb_ = who.bounding_box(), ta.bounding_box()
    check(wb['y'] + wb['height'] <= tb_['y'] + 1 and wb['height'] >= 20, '④ 小標在文字框上面')
    ta.fill('（假）第一版\n兩行')
    check('/ 2000' in m(page, '[data-role=mp-cnt]').inner_text(), '④ 顯示字數')
    page.keyboard.press('Control+Enter')
    page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=15000)
    check(cell(page, k1).inner_text() == '（假）第一版\n兩行' or cell(page, k1).inner_text().replace('\r', '') == '（假）第一版\n兩行', '④ Ctrl+Enter 儲存，格子顯示新字')
    check(text_of(env.cells(tok_mkt, pid), k1) == '（假）第一版\n兩行', '④ 後端真的存了')
    page.reload()
    wait_table(page)
    check(cell(page, k1).inner_text().strip() == '（假）第一版\n兩行', '④ 重新整理後仍在')
    # Esc 取消
    no_toast(page)
    cell(page, k1).click()
    m(page, '#mp-ta').fill('不要存這個')
    page.keyboard.press('Escape')
    page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=5000)
    check(cell(page, k1).inner_text().strip() == '（假）第一版\n兩行', '④ Esc 取消：沒存、字還是舊的')
    cell(page, '3|theme|0').click()
    t = m(page, '[data-role=mp-ed-who]').inner_text()
    check(t == '3 月・本月主軸', '④ 改主軸時小標是「3 月・本月主軸」 %r' % t)
    m(page, '[data-a=cancel]').click()
    # 最底一列：加了小標之後，儲存鈕仍在畫面內、點得到（標準字與特大字）
    for fz in (1, 3):
        page.evaluate("async(n)=>{const f=await import(new URL('platform/font-size.js',document.baseURI).href);f.choose(n)}", fz)
        page.wait_for_timeout(300)
        page.evaluate("(s)=>{const e=document.querySelector(s);window.scrollBy(0,e.getBoundingClientRect().bottom-innerHeight+2)}", MOD + '[data-k="12|note|4"]')
        cell(page, '12|note|4').click()
        m(page, '#mp-ta').wait_for(timeout=5000)
        hit = page.evaluate("""()=>{const b=document.querySelector('[data-keep=mktplan] [data-a=save]'),r=b.getBoundingClientRect();
          return {ok:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b&&r.bottom<=innerHeight,bottom:r.bottom,vh:innerHeight}}""")
        check(hit['ok'], '④ 最底一列（12 月備註 W4、字級 %d）：儲存鈕沒被擋、點得到 %s' % (fz, hit))
        m(page, '[data-a=cancel]').click()
    page.evaluate("async()=>{const f=await import(new URL('platform/font-size.js',document.baseURI).href);f.choose(1)}")
    page.wait_for_timeout(300)
    # 未存切走提醒
    k2 = '3|event|4'
    cell(page, k1).click()
    m(page, '#mp-ta').fill('改到一半')
    cell(page, k2).click()
    page.wait_for_selector('.dialog', timeout=5000)
    check('還沒儲存' in dlg(page).inner_text(), '④ 未存內容要切去別格 → 先提醒')
    dlg_btn(page, '繼續編輯').click()
    check(m(page, '#mp-ta').input_value() == '改到一半', '④ 選「繼續編輯」：還在原格、字沒掉')
    cell(page, k2).click()
    dlg_btn(page, '不儲存').click()
    page.wait_for_function("()=>document.querySelector('[data-keep=mktplan] #mp-ta')&&document.querySelector('[data-keep=mktplan] #mp-ta').getAttribute('aria-label').includes('W4')", timeout=5000)
    check(cell(page, k1).inner_text().strip() == '（假）第一版\n兩行', '④ 選「不儲存」：換到新格，舊格沒被改')
    # 切月份 / 搜尋 / 切品牌時有未存內容也要擋
    m(page, '#mp-ta').fill('又改一半')
    m(page, '[data-role=q]').fill('假')
    check('先儲存或取消' in toast_text(page) and m(page, '[data-role=q]').input_value() == '', '④ 改到一半去搜尋 → 擋下並提示、搜尋欄還原')
    m(page, '[data-a=cancel]').click()
    # 存檔失敗保留輸入
    no_toast(page)
    cell(page, k2).click()
    m(page, '#mp-ta').fill('（假）第二版')
    env.fail_next('mktplanCellSave', 1, 'error')
    m(page, '[data-a=save]').click()
    page.wait_for_selector(MOD + '[data-role=mp-ed-err]:not([hidden])', timeout=10000)
    check(m(page, '#mp-ta').input_value() == '（假）第二版' and '模擬失敗' in m(page, '[data-role=mp-ed-err]').inner_text(), '④ 存檔失敗：輸入還在、顯示原因')
    check(text_of(env.cells(tok_mkt, pid), k2) == '', '④ 失敗那次沒有寫進後端')
    m(page, '[data-a=save]').click()
    page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=15000)
    check(text_of(env.cells(tok_mkt, pid), k2) == '（假）第二版', '④ 再按一次儲存成功')
    # 字數超過擋下
    no_toast(page)
    cell(page, k2).click()
    m(page, '#mp-ta').fill('字' * 2001)
    n0 = env.calls.count('mktplanCellSave')
    m(page, '[data-a=save]').click()
    page.wait_for_selector(MOD + '[data-role=mp-ed-err]:not([hidden])', timeout=5000)
    check('2000' in m(page, '[data-role=mp-ed-err]').inner_text() and 'over' in m(page, '[data-role=mp-cnt]').get_attribute('class') and env.calls.count('mktplanCellSave') == n0, '④ 超過 2000 字：擋在前端、字數變紅、沒打後端')
    # 修改紀錄（同一格改兩次）
    m(page, '#mp-ta').fill('（假）第三版')
    m(page, '[data-a=save]').click()
    page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=15000)
    no_toast(page)
    cell(page, k2).click()
    m(page, '[data-a=hist]').click()
    page.wait_for_selector('.dialog [data-role=mp-hist-item]', timeout=10000)
    items = page.locator('.dialog [data-role=mp-hist-item]')
    check(items.count() == 2 and '（假）第三版' in items.nth(0).inner_text() and '（假）第二版' in items.nth(0).inner_text(), '④ 修改紀錄：兩筆、新到舊、有改前改後')
    dlg_btn(page, '關閉').click()
    m(page, '[data-a=cancel]').click()
    # 搜尋標示、月份快速跳轉、欄頭固定
    no_toast(page)
    m(page, '[data-role=q]').fill('虛構角色')
    marks = m(page, 'mark').count()
    enabled = sorted(int(b.get_attribute('data-m')) for b in m(page, '.mp-mb:not([disabled])').all())
    check(marks == 4 and enabled == [3, 6, 9, 12] and m(page, 'tbody[data-m]').count() == 4, '④ 搜尋「虛構角色」：標出 4 處、只有 3/6/9/12 月可點、總表只留這 4 個月（%s）' % enabled)
    m(page, '[data-role=q]').fill('不存在的字')
    check(m(page, '[data-role=mp-nohit]').count() == 1 and m(page, '.mp-mb:not([disabled])').count() == 0, '④ 搜尋不到：顯示說明')
    m(page, '[data-role=q]').fill('')
    check(m(page, 'tbody[data-m]').count() == 12, '④ 清掉搜尋字回到 12 個月')
    m(page, '.mp-mb[data-m="7"]').click()
    hb = rect(page, MOD + '.mp-tbl thead th')
    tb = rect(page, MOD + 'tbody[data-m="7"]')
    check(hb and tb and tb['t'] >= hb['b'] - 12 and tb['t'] <= hb['b'] + 60, '④ 點月份「7 月」：跳到 7 月（緊貼在固定欄頭下方 top=%d, 欄頭底=%d）' % (tb['t'], hb['b']))
    m(page, '.mp-mb[data-m="12"]').click()
    check(m(page, '.mp-mb.on').get_attribute('data-m') == '12', '④ 點「12 月」（頁尾放不下也停在 12 月）')
    m(page, '.mp-mb[data-m="3"]').click()
    page.mouse.wheel(0, 700)
    page.wait_for_function("()=>document.querySelector('[data-keep=mktplan] .mp-mb.on')&&document.querySelector('[data-keep=mktplan] .mp-mb.on').dataset.m!=='3'", timeout=5000)
    hb = rect(page, MOD + '.mp-tbl thead th')
    check(hb and 0 <= hb['t'] < 150, '④ 往下捲：欄頭固定在上方（top=%d）' % hb['t'])
    cur_m = int(m(page, '.mp-mb.on').get_attribute('data-m'))
    ct = rect(page, MOD + 'tbody[data-m="%d"]' % cur_m)
    check(cur_m > 3 and ct['t'] <= hb['b'] + 20, '④ 往下捲：月份列自動標出目前看到的月份（%d 月，已捲到欄頭下）' % cur_m)
    mb = rect(page, MOD + '.mp-months')
    check(mb and 0 <= mb['t'] < 150, '④ 月份快速跳轉列也固定在上方')

    # ═════════ ⑤ 衝突 ═════════
    tok_hm = env.token('mktHm')
    for key, mode in (('5|note|3', 'theirs'), ('6|note|3', 'mine')):
        no_toast(page)
        m(page, '.mp-mb[data-m="%s"]' % key.split('|')[0]).click()
        cell(page, key).click()
        mine, theirs = '（假）A 的版本 %s' % key, '（假）B 的版本 %s' % key
        m(page, '#mp-ta').fill(mine)
        ver0 = (env.cells(tok_mkt, pid)[key])['ver']
        r = env.api('mktplanCellSave', {'plan_id': pid, 'month': int(key[0]), 'kind': 'note', 'week': 3, 'text': theirs, 'expected_ver': ver0}, tok_hm)
        check(r.get('ok'), '⑤ （同事先存了同一格 %s）' % key, r)
        m(page, '[data-a=save]').click()
        page.wait_for_selector('.dialog [data-role=mp-mine]', timeout=10000)
        check(page.locator('[data-role=mp-mine]').inner_text() == mine and page.locator('[data-role=mp-theirs]').inner_text() == theirs, '⑤ 衝突：並列兩份（你寫的／目前內容）')
        check('剛被別人改過' in dlg(page).inner_text() and dlg_btn(page, '保留目前內容').count() == 1 and dlg_btn(page, '用我寫的覆蓋').count() == 1, '⑤ 衝突視窗有「保留目前內容」「用我寫的覆蓋」')
        if mode == 'theirs':
            shot_conflict(page)
            dlg_btn(page, '保留目前內容').click()
            page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=10000)
            now_c = env.cells(tok_mkt, pid)[key]
            check(cell(page, key).inner_text().strip() == theirs and now_c['text'] == theirs and now_c['ver'] == ver0 + 1, '⑤ 選「保留目前內容」：畫面換成同事的字、後端沒被蓋（ver %d）' % now_c['ver'])
        else:
            dlg_btn(page, '用我寫的覆蓋').click()
            page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=10000)
            now_c = env.cells(tok_mkt, pid)[key]
            check(cell(page, key).inner_text().strip() == mine and now_c['text'] == mine and now_c['ver'] == ver0 + 2, '⑤ 選「用我寫的覆蓋」：存成我的字、版本 +2（ver %d）' % now_c['ver'])
        no_toast(page)

    # ═════════ ② 續：第二份計畫的匯入情境（新增／修改／清空、整批被拒） ═════════
    no_toast(page)
    m(page, '[data-role=brand]').select_option('mala')
    page.wait_for_selector(MOD + '[data-role=mp-empty]', timeout=10000)
    check('還沒有計畫' in m(page, '[data-role=mp-empty]').inner_text() and m(page, '[data-a=mk]').count() == 1, '② 選到沒有計畫的品牌／年度：顯示「還沒有計畫」＋建立鈕')
    m(page, '[data-a=mk]').click()
    wait_table(page)
    pid2 = 'mala-%d' % Y
    A = {'1|theme|0': '（假）新年測試', '1|event|1': '（假）活動甲', '2|event|2': '（假）活動乙\n第二行', '3|note|1': '007', '4|collab|3': '=1+1'}
    f1 = os.path.join(TMP, 'a.csv'); write_file(f1, csv_text(A))
    import_file(page, f1)
    page.wait_for_selector('[data-role=mp-counts]', timeout=10000)
    check(counts_of(page)['add'] == 5, '② 匯入 A：新增 5 格')
    dlg_btn(page, '確認匯入 5 格').click()
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('已匯入 5 格')", timeout=15000)
    gA = env.cells(tok_mkt, pid2)
    check(all(text_of(gA, k) == v for k, v in A.items()), '② 匯入 A 後後端逐字相同')
    no_toast(page)
    # 修改＋清空＋新增，先取消
    B = dict(A)
    B['1|event|1'] = '（假）活動甲改'
    B['2|event|2'] = ''
    B['5|exec|4'] = '（假）新增'
    f2 = os.path.join(TMP, 'b.csv'); write_file(f2, csv_text(B))
    import_file(page, f2)
    page.wait_for_selector('[data-role=mp-counts]', timeout=10000)
    cB = counts_of(page)
    check(cB['add'] == 1 and cB['update'] == 1 and cB['clear'] == 1, '② 預覽：新增 1、修改 1、清空 1 %s' % cB)
    clr = page.locator('[data-role=mp-chg][data-op=clear]')
    check(clr.count() == 1 and '（假）活動乙' in clr.inner_text() and '2 月 檔期／新品 W2' in clr.inner_text() and page.locator('[data-role=mp-clear-warn]').count() == 1, '② 清空要明白列出：哪一格、原本的字、紅色警示')
    check(page.locator('[data-role=mp-missing]').count() == 1 and '維持原樣' in page.locator('[data-role=mp-missing]').inner_text(), '② 檔案裡沒有的列：標示「維持原樣」')
    dlg_btn(page, '取消').click()
    check(env.cells(tok_mkt, pid2)['1|event|1']['text'] == '（假）活動甲', '② 預覽後按取消：什麼都沒寫')
    # 整批被拒 (a)：格式錯
    bad = os.path.join(TMP, 'bad.csv')
    write_file(bad, '月份,本月主軸,項目,W1,W2,W3,W4\r\n1月,x,活動,a,b,c,d\r\n13月,y,活動,a,b,c,d\r\n')
    import_file(page, bad)
    page.wait_for_selector('[data-role=mp-refused-msg]', timeout=10000)
    check('第 3 列' in page.locator('[data-role=mp-refused-msg]').inner_text() and '整份檔案都沒有匯入' in dlg(page).inner_text(), '② 格式錯：說出第幾列、整批不匯入')
    dlg_btn(page, '關閉').click()
    check(env.cells(tok_mkt, pid2)['1|event|1']['text'] == '（假）活動甲' and env.cells(tok_mkt, pid2)['1|theme|0']['text'] == '（假）新年測試', '② 格式錯那份一格都沒寫')
    # 整批被拒 (b)：預覽後有人改了其中一格
    C = dict(A)
    C['1|event|1'] = '（假）整批C1'
    C['3|note|1'] = '（假）整批C2'
    f3 = os.path.join(TMP, 'c.csv'); write_file(f3, csv_text(C))
    import_file(page, f3)
    page.wait_for_selector('[data-role=mp-counts]', timeout=10000)
    check(counts_of(page)['update'] == 2, '② 預覽 C：修改 2 格')
    v = env.cells(tok_mkt, pid2)['3|note|1']['ver']
    rr = env.api('mktplanCellSave', {'plan_id': pid2, 'month': 3, 'kind': 'note', 'week': 1, 'text': '（假）同事先改', 'expected_ver': v}, tok_hm)
    check(rr.get('ok'), '② （同事在預覽之後改了 3 月備註 W1）', rr)
    dlg_btn(page, '確認匯入 2 格').click()
    page.wait_for_selector('[data-role=mp-conflict-line]', timeout=15000)
    check('沒有匯入' in dlg(page).inner_text() and '3 月 備註 W1' in page.locator('[data-role=mp-conflict-line]').first.inner_text(), '② 預覽後有人改過：整批被拒並指出哪一格')
    gC = env.cells(tok_mkt, pid2)
    check(gC['1|event|1']['text'] == '（假）活動甲' and gC['3|note|1']['text'] == '（假）同事先改' and gC['1|event|1']['ver'] == gA['1|event|1']['ver'], '② 被拒＝一格都沒寫（另一格沒被改到、同事的字沒被蓋）')
    dlg_btn(page, '重新預覽').click()
    page.wait_for_selector('[data-role=mp-counts]', timeout=15000)
    check(counts_of(page)['update'] == 2, '② 重新預覽：看到最新差異')
    dlg_btn(page, '確認匯入 2 格').click()
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('已匯入 2 格')", timeout=15000)
    gC = env.cells(tok_mkt, pid2)
    check(gC['1|event|1']['text'] == '（假）整批C1' and gC['3|note|1']['text'] == '（假）整批C2', '② 重新預覽後確認：兩格都寫入')
    # 清空真的寫入
    no_toast(page)
    import_file(page, f2)
    page.wait_for_selector('[data-role=mp-counts]', timeout=10000)
    cB2 = counts_of(page)
    check(cB2['clear'] == 1, '② 再比對 B：仍有 1 格清空')
    dlg_btn(page, '確認匯入').click()
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('已匯入')", timeout=15000)
    gB = env.cells(tok_mkt, pid2)
    check(gB['2|event|2']['text'] == '' and gB['5|exec|4']['text'] == '（假）新增', '② 確認後：清空與新增都寫入')
    h = env.api('mktplanHistory', {'plan_id': pid2, 'month': 2, 'kind': 'event', 'week': 2}, tok_mkt)
    check(h.get('ok') and h['data']['items'][0]['via'] == 'import' and h['data']['items'][0]['before'] == '（假）活動乙\n第二行', '② 清空有進修改紀錄（來源＝匯入、留下原字）')
    # 回到墨竹亭
    no_toast(page)
    m(page, '[data-role=brand]').select_option('mzt')
    wait_table(page)

    # ═════════ ⑦ 四種寬度不橫捲 ═════════
    longk = '10|event|1'
    r = env.api('mktplanCellSave', {'plan_id': pid, 'month': 10, 'kind': 'event', 'week': 1, 'text': '超長不換行字串' + 'W' * 300 + '\n' + '很長的一行文字' * 30, 'expected_ver': env.cells(tok_mkt, pid)[longk]['ver']}, tok_mkt)
    check(r.get('ok'), '⑦ （放一格超長字串測版面）', r)
    for w, h_ in ((1280, 900), (1024, 800), (390, 844), (320, 640)):
        page.set_viewport_size({'width': w, 'height': h_})
        page.reload()
        wait_table(page)
        ok_, info = no_hscroll(page)
        check(ok_, '⑦ %d 寬：整頁不橫捲 %s' % (w, info))
        # 項目名稱（檔期／新品最長）：電腦欄內不被切、不換行；手機標題不超出畫面
        if w > 860:
            kw = page.evaluate("""()=>{const t=Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-tbl .mp-k')).find(e=>e.textContent.trim()==='檔期／新品');if(!t)return null;const r=document.createRange();r.selectNodeContents(t);const rr=r.getBoundingClientRect();return {sw:t.scrollWidth,cw:t.clientWidth,lines:Math.round(rr.height/parseFloat(getComputedStyle(t).lineHeight||18))}}""")
            check(kw and kw['sw'] <= kw['cw'] and kw['lines'] <= 1, '⑦ %d 寬：「檔期／新品」在項目欄裡不被切、不換行 %s' % (w, kw))
        else:
            # 手機只列「有內容的項目」的卡，畫面預設停在本月，而假資料的聯名只放 3 的倍數月：固定看 3 月（四個項目裡要驗的三個都有內容），不跟今天是幾月走
            m(page, '.mp-mb[data-m="3"]').click()
            page.wait_for_selector(MOD + '.mp-pm[data-m="3"]', timeout=5000)
            h3 = page.evaluate("""()=>{const t=Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-pm h3')).map(e=>e.textContent.trim());return t}""")
            check('檔期／新品' in h3 and '執行細節' in h3 and '聯名進度' in h3, '⑦ %d 寬：手機單月標題用正式名稱 %s' % (w, h3))
        # 編輯中
        if w <= 860:
            m(page, '.mp-mb[data-m="10"]').click()
        cell(page, longk).click()
        m(page, '#mp-ta').wait_for(timeout=5000)
        ok_, info = no_hscroll(page)
        check(ok_, '⑦ %d 寬：編輯中整頁不橫捲 %s' % (w, info))
        m(page, '[data-a=cancel]').click()
        # 對話框
        act(page, 'newplan')
        page.wait_for_selector('.dialog', timeout=5000)
        ok_, info = no_hscroll(page)
        dr = rect(page, '.dialog')
        check(ok_ and dr['l'] >= 0 and dr['r'] <= w + 1, '⑦ %d 寬：對話框開著整頁不橫捲、視窗在畫面內 %s' % (w, info))
        dlg_btn(page, '取消').click()
        if w == 1024:
            check(m(page, '.mp-tbl').count() == 1 and m(page, '.mp-pm').count() == 0, '⑦ 1024 寬仍是電腦總表')

    # ═════════ ⑧ 手機一次一個月 ═════════
    page.set_viewport_size({'width': 390, 'height': 844})
    page.reload()
    wait_table(page)
    check(m(page, '.mp-pm').count() == 1 and m(page, '.mp-tbl').count() == 0, '⑧ 手機：一次只顯示一個月（沒有全年總表）')
    check(m(page, '.mp-pm').get_attribute('data-m') == str(M), '⑧ 手機：今年的計畫一開始就在本月（%d 月）' % M)
    mbs = m(page, '.mp-mb')
    check(mbs.count() == 12, '⑧ 手機：上方 12 個月份按鈕')
    small = [i for i in range(12) if (lambda r_: r_['width'] < 44 or r_['height'] < 44)(mbs.nth(i).bounding_box())]
    check(not small, '⑧ 手機：月份按鈕都 ≥44×44px %s' % small)
    m(page, '.mp-mb[data-m="5"]').click()
    check(m(page, '.mp-pm').get_attribute('data-m') == '5' and THEMES[4] in m(page, '.mp-pm').inner_text() and THEMES[5] not in m(page, '.mp-pm').inner_text(), '⑧ 手機：點「5 月」只看 5 月（有 5 月主軸、沒有 6 月的）')
    nxt = m(page, '[data-a=next]'); prv = m(page, '[data-a=prev]')
    nb, pb = nxt.bounding_box(), prv.bounding_box()
    check(nb['height'] >= 44 and pb['height'] >= 44, '⑧ 手機：上個月／下個月按鈕高度 ≥44px')
    nxt.click()
    check(m(page, '.mp-pm').get_attribute('data-m') == '6' and m(page, '.mp-mb.on').get_attribute('data-m') == '6', '⑧ 手機：「下個月」→ 6 月，月份列跟著')
    prv.click()
    check(m(page, '.mp-pm').get_attribute('data-m') == '5', '⑧ 手機：「上個月」→ 5 月')
    # 整個項目都空的只剩一行「＋項目」：先展開，才數得到完整的 17 格
    for btn_row in [b.get_attribute('data-row') for b in m(page, '.mp-pm [data-a=addrow]').all()]:
        add = m(page, '[data-a=addrow][data-row="%s"]' % btn_row)
        check(add.bounding_box()['height'] >= 44, '⑧ 手機：「＋項目」高度 ≥44px（%s）' % btn_row)
        add.click()
    cells_ = m(page, '.mp-pm button.mp-c')
    n_cells = cells_.count()
    short = [i for i in range(n_cells) if cells_.nth(i).bounding_box()['height'] < 44]
    check(n_cells == 17 and not short, '⑧ 手機：一個月 17 格（主軸＋4×4）、每格點擊高度 ≥44px %s' % short)
    check(all(not m(page, '[data-a=%s]' % a).is_visible() for a in ('import', 'export', 'print')), '⑧ 手機：不顯示匯入／匯出／列印')
    fs = lambda sel: page.evaluate("(s)=>getComputedStyle(document.querySelector(s)).fontSize", sel)
    check(fs(MOD + '[data-role=q]') == '16px' and fs(MOD + '[data-role=brand]') == '16px' and fs(MOD + '[data-role=year]') == '16px', '⑧ 手機：搜尋欄與下拉選單字級 16px（iPhone 不會自動放大）')
    qh = rect(page, MOD + '[data-role=q]')
    check(qh['h'] >= 44, '⑧ 手機：搜尋欄高度 ≥44px')
    cell(page, '5|exec|1').click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    check(fs(MOD + '#mp-ta') == '16px', '⑧ 手機：編輯框字級 16px')
    row = m(page, '.mp-r.is-ed').inner_text()
    card = page.locator(MOD + '.mp-card', has=page.locator('.mp-r.is-ed'))
    check(m(page, '[data-role=mp-ed-who]').count() == 0 and row.startswith('W1') and '執行細節' in card.locator('h3').inner_text(), '⑧ 手機：編輯框在原本那一列裡（上面有項目名與 W1），不另加小標')
    eb = [m(page, '.mp-ed-bar .btn').nth(i).bounding_box()['height'] for i in range(3)]
    check(min(eb) >= 44, '⑧ 手機：儲存／取消／修改紀錄按鈕 ≥44px %s' % eb)
    m(page, '#mp-ta').fill('（假）手機上改的')
    m(page, '.mp-mb[data-m="7"]').click()
    page.wait_for_selector('.dialog', timeout=5000)
    check('還沒儲存' in dlg(page).inner_text(), '⑧ 手機：改一半切月份 → 先提醒')
    dlg_btn(page, '繼續編輯').click()
    m(page, '[data-a=save]').click()
    page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=15000)
    check(text_of(env.cells(tok_mkt, pid), '5|exec|1') == '（假）手機上改的', '⑧ 手機：編輯儲存成功')
    no_toast(page)
    # 手機上的衝突視窗
    cell(page, '5|exec|2').click()
    m(page, '#mp-ta').fill('（假）手機的版本')
    v = env.cells(tok_mkt, pid)['5|exec|2']['ver']
    env.api('mktplanCellSave', {'plan_id': pid, 'month': 5, 'kind': 'exec', 'week': 2, 'text': '（假）同事的版本', 'expected_ver': v}, tok_hm)
    m(page, '[data-a=save]').click()
    page.wait_for_selector('.dialog [data-role=mp-mine]', timeout=10000)
    ok_, info = no_hscroll(page)
    dr = rect(page, '.dialog')
    check(ok_ and dr['l'] >= 0 and dr['r'] <= 391, '⑧ 手機：衝突並列視窗在畫面內、整頁不橫捲 %s' % info)
    shot_phone_conflict(page)
    dlg_btn(page, '保留目前內容').click()
    page.wait_for_selector(MOD + '#mp-ta', state='detached', timeout=10000)
    # 視窗縮放：當場換版
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    check(m(page, '.mp-pm').count() == 0 and m(page, 'tbody[data-m]').count() == 12, '⑧ 視窗拉寬：當場換成電腦總表')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_selector(MOD + '.mp-pm', timeout=5000)
    check(m(page, 'tbody[data-m]').count() == 0, '⑧ 視窗縮窄：當場換成單月')

    # ═════════ ⑨ 列印 ═════════
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.wait_for_selector(MOD + '.mp-tbl')
    page.evaluate('()=>{window.__printed=0;window.print=()=>{window.__printed++}}')
    act(page, 'print')
    check(page.evaluate('window.__printed') == 1 and page.evaluate("()=>!!document.getElementById('mp-page-style')"), '⑨ 按「列印」：呼叫列印、並指定 A4 橫式頁面')
    page.emulate_media(media='print')
    ok_print = page.evaluate("""()=>{const v=(s)=>{const e=document.querySelector(s);return e?getComputedStyle(e).display:'none'};
      return {side:v('.sidebar'),top:v('.topbar'),nav:v('[data-role=view-nav]'),screen:v('[data-keep=mktplan] .mp-screen'),print:v('[data-keep=mktplan] .mp-print'),
      groups:document.querySelectorAll('[data-keep=mktplan] .mp-pt tbody').length, rows:document.querySelectorAll('[data-keep=mktplan] .mp-pt tbody tr').length,
      avoid:[...document.querySelectorAll('[data-keep=mktplan] .mp-pt tbody')].every(t=>{const s=getComputedStyle(t);return s.breakInside==='avoid'}),
      head:getComputedStyle(document.querySelector('[data-keep=mktplan] .mp-pt thead')).display}}""")
    check(ok_print['side'] == 'none' and ok_print['top'] == 'none' and ok_print['nav'] == 'none' and ok_print['screen'] == 'none' and ok_print['print'] == 'block', '⑨ 列印版面：側邊欄、頁名、分頁列、螢幕畫面全收起，只剩計畫表 %s' % ok_print)
    check(ok_print['groups'] == 12 and ok_print['rows'] == 48 and ok_print['avoid'] and ok_print['head'] == 'table-header-group', '⑨ 列印：12 個月、48 列、每個月不跨頁、欄頭每頁重複')
    pdf = os.path.join(TMP, 'plan.pdf')
    page.pdf(path=pdf, prefer_css_page_size=True, print_background=True)
    pb = open(pdf, 'rb').read()
    mb = re.search(rb'/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]', pb)
    pages = len(re.findall(rb'/Type\s*/Page[^s]', pb))
    check(mb and float(mb.group(1)) > float(mb.group(2)) and 830 < float(mb.group(1)) < 850, '⑨ PDF：A4 橫式（%s × %s）' % (mb.group(1).decode(), mb.group(2).decode()))
    check(2 <= pages <= 8, '⑨ PDF：共 %d 頁（12 個月分頁，月份不被切開）' % pages)
    if os.environ.get('MKTPLAN_KEEP_PDF'):
        import shutil
        shutil.copy(pdf, os.environ['MKTPLAN_KEEP_PDF'])
    page.emulate_media(media='screen')
    review2(env, browser, page, pid, tok_mkt, tok_hm)
    check(not page.errors, '前面（行銷同仁）頁面沒有 JS 錯誤 %s' % page.errors[:2])
    cleanup(page, env); ctx.close()

    # ═════════ ⑥ 權限 ═════════
    ctx, page = env.new_page(browser)
    login(env, page, 'viewer')
    go(env, page)
    wait_table(page)
    check(page.locator(MOD + '[data-k]').count() == 0 and m(page, '.mp-c').count() > 100, '⑥ 僅看者：沒有任何可點的格子')
    check(all(m(page, '[data-a=%s]' % a).count() == 0 for a in ('newplan', 'import', 'mk', 'save')) and '只能查看' in m(page, '[data-role=status]').inner_text(), '⑥ 僅看者：沒有新增／匯入入口、標示「只能查看」')
    check(m(page, '[data-a=export]').count() == 1 and m(page, '[data-a=print]').count() == 1, '⑥ 僅看者：仍可匯出、列印')
    page.mouse.move(2, 2)
    check(ro_full(page), '⑥ 僅看者電腦：不用滑過就看得到整句「%s」' % RO_TEXT)
    m(page, '.mp-c').first.click()
    check(m(page, '#mp-ta').count() == 0, '⑥ 僅看者：點格子不會開編輯')
    check(m(page, '[data-a=addrow]').count() == 0, '⑥ 僅看者：空的項目不顯示「＋項目」')
    check('（假）' in m(page, 'tbody[data-m="1"]').inner_text(), '⑥ 僅看者：看得到計畫內容')
    tok_v = env.token('viewer')
    refused = {}
    for action, payload in (('mktplanCellSave', {'plan_id': pid, 'month': 1, 'kind': 'note', 'week': 1, 'text': '駭', 'expected_ver': 1}),
                            ('mktplanCreate', {'brand': 'yiwu', 'year': Y}),
                            ('mktplanImport', {'plan_id': pid, 'csv': 'x', 'mode': 'preview'}),
                            ('mktplanSetup', {})):
        res = env.api(action, payload, tok_v)
        refused[action] = (res.get('ok'), res.get('error'))
    check(all(v == (False, 'forbidden') for v in refused.values()), '⑥ 僅看者直接呼叫四支寫入：後端全部擋下（forbidden）%s' % refused)
    check(text_of(env.cells(tok_v, pid), '1|note|1') == '250', '⑥ 擋下之後資料沒變')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.reload(); wait_table(page)
    check(page.locator(MOD + '[data-k]').count() == 0 and '只能查看' in m(page, '[data-role=status]').inner_text(), '⑥ 僅看者手機：同樣沒有編輯入口')
    check(ro_full(page), '⑥ 僅看者手機 390：整句「%s」常駐看得到' % RO_TEXT)
    page.set_viewport_size({'width': 320, 'height': 640})
    page.evaluate("async()=>{const f=await import(new URL('platform/font-size.js',document.baseURI).href);f.choose(3)}")
    page.reload(); wait_table(page)
    ok_, info = no_hscroll(page)
    check(ro_full(page) and ok_, '⑥ 僅看者手機 320・字級特大：整句仍完整、整頁不橫捲 %s' % info)
    page.evaluate("async()=>{const f=await import(new URL('platform/font-size.js',document.baseURI).href);f.choose(1)}")
    cleanup(page, env); ctx.close()

    ctx, page = touch_page(env, browser, 'viewer')
    check(ro_full(page), '⑥ 僅看者觸控 1180：整句「%s」常駐看得到' % RO_TEXT)
    plus = page.evaluate("()=>[...document.querySelectorAll('[data-keep=mktplan] .mp-tbl .mp-c.is-empty')].filter(e=>getComputedStyle(e,'::before').content.includes('＋')).length")
    check(page.locator(MOD + '.mp-tbl .mp-c.is-empty').count() > 0 and plus == 0, '⑥ 僅看者觸控 1180：空格沒有「＋」（%d）' % plus)
    cleanup(page, env); ctx.close()

    ctx, page = env.new_page(browser)
    login(env, page, 'editorEx')   # 只有編輯碼、沒有查看碼
    go(env, page)
    wait_table(page)
    check(page.locator(MOD + '[data-k]').count() > 100, '⑥ 只有編輯碼的人：看得到、也改得動（編輯隱含查看）')
    cleanup(page, env); ctx.close()

    # 全公司可看：沒有個別例外的總部非行銷、門市店長、央廚、計時（電腦版）
    plain = (('none', '總部人資同仁'), ('storeSm', '門市店長'), ('ckFt', '央廚同仁'), ('storePt', '門市計時'))
    for who, zh in plain:
        ctx, page = env.new_page(browser)
        login(env, page, who)
        check(page.locator('[data-dept=marketing] [data-nav=mktplan]').count() == 1, '⑥ 全公司可看・%s：選單「行銷部門」分組下有「年度計畫」' % zh)
        go(env, page)
        wait_table(page)
        check('（假）' in m(page, 'tbody[data-m="1"]').inner_text(), '⑥ 全公司可看・%s：看得到計畫內容' % zh)
        check(page.locator(MOD + '[data-k]').count() == 0 and all(m(page, '[data-a=%s]' % a).count() == 0 for a in ('newplan', 'import', 'mk', 'save', 'setup'))
              and '只能查看' in m(page, '[data-role=status]').inner_text(), '⑥ 全公司可看・%s：沒有可點的格子、沒有新增／匯入／初始化入口、標示「只能查看」' % zh)
        m(page, '.mp-c').first.click()
        check(m(page, '#mp-ta').count() == 0, '⑥ 全公司可看・%s：點格子不會開編輯' % zh)
        with page.expect_download() as dl:
            act(page, 'export')
        fn = os.path.join(TMP, 'export-%s.csv' % who)
        dl.value.save_as(fn)
        raw = open(fn, 'rb').read()
        check(raw[:3] == b'\xef\xbb\xbf' and '（假）' in raw.decode('utf-8'), '⑥ 全公司可看・%s：可匯出 CSV' % zh)
        check(m(page, '[data-a=print]').count() == 1, '⑥ 全公司可看・%s：有列印' % zh)
        tok_p = env.token(who)
        refused = {}
        for action, payload in (('mktplanCellSave', {'plan_id': pid, 'month': 1, 'kind': 'note', 'week': 1, 'text': '駭', 'expected_ver': 1}),
                                ('mktplanCreate', {'brand': 'yiwu', 'year': Y}),
                                ('mktplanImport', {'plan_id': pid, 'csv': 'x', 'mode': 'preview'}),
                                ('mktplanSetup', {})):
            res = env.api(action, payload, tok_p)
            refused[action] = (res.get('ok'), res.get('error'))
        check(all(v == (False, 'forbidden') for v in refused.values()), '⑥ 全公司可看・%s：直接呼叫四支寫入全部擋下 %s' % (zh, refused))
        check(not page.errors, '⑥ 全公司可看・%s：頁面沒有 JS 錯誤 %s' % (zh, page.errors[:2]))
        cleanup(page, env); ctx.close()
    check(text_of(env.cells(env.token('none'), pid), '1|note|1') == '250', '⑥ 全公司可看：擋下之後資料沒變')

    # 門市店長用手機：底部「功能」頁有「年度計畫」磚，點進去一次一個月、沒有編輯入口
    ctx, page = env.new_page(browser, width=390, height=844)
    login(env, page, 'storeSm')
    page.goto(env.base + '/index.html#/apps')
    page.wait_for_selector('[data-role=m-tile][data-module=mktplan]', timeout=15000)
    check(page.locator('[data-kind=apps] [data-role=m-tile][data-module=mktplan]').count() == 1, '⑥ 全公司可看・門市店長手機：「功能」頁有「年度計畫」磚')
    page.locator('[data-kind=apps] [data-role=m-tile][data-module=mktplan]').click()
    wait_table(page)
    check(page.locator(MOD + '[data-k]').count() == 0 and '只能查看' in m(page, '[data-role=status]').inner_text(), '⑥ 全公司可看・門市店長手機：看得到、沒有編輯入口')
    check(not page.errors, '⑥ 全公司可看・門市店長手機：頁面沒有 JS 錯誤 %s' % page.errors[:2])
    cleanup(page, env); ctx.close()

    # admin 在權限設定把三條「全部職稱查看」關掉 → 一般帳號回到沒有權限（後端沒有寫死放行）
    tok_admin = env.token('admin')
    mg = env.api('permMapGet', {}, tok_admin)
    ids = [r['rule_id'] for r in mg['data']['rules'] if r['perm'] == 'platform.mktplan-view' and r['dept'] == '' and r['title'] == '*']
    rm = env.api('permMapSave', {'remove': ids}, tok_admin)
    check(len(ids) == 3 and rm.get('ok'), '⑥ admin 在權限設定關掉三條全部職稱查看 %s' % ids, rm)

    ctx, page = env.new_page(browser)
    login(env, page, 'none')
    check(page.locator('[data-nav=mktplan]').count() == 0, '⑥ 沒有權限的人：選單看不到「年度計畫」')
    page.goto(env.base + '/index.html#/mktplan/plan')
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('沒有權限')", timeout=10000)
    check(page.locator('[data-keep=mktplan] .mp-wrap').count() == 0, '⑥ 沒有權限的人：直接打網址也進不去')
    check(env.api('mktplanMeta', {}, env.token('none')).get('error') == 'forbidden', '⑥ 沒有權限的人：後端也擋（forbidden）')
    check(all(env.api('mktplanMeta', {}, env.token(w)).get('error') == 'forbidden' for w in ('storeSm', 'ckFt', 'storePt')), '⑥ 規則關掉後：門市、央廚、計時後端也擋')
    cleanup(page, env); ctx.close()

    # 行銷同仁在選單看得到（掛在行銷部門）
    ctx, page = env.new_page(browser)
    login(env, page, 'mkt')
    check(page.locator('[data-nav=mktplan]').count() == 1, '⑥ 行銷部同仁：選單有「年度計畫」')
    cleanup(page, env); ctx.close()

    # ═════════ ⑪ 已啟用後：管理者「補上預設權限」（2026-12-23） ═════════
    # ⑥ 在權限設定「關掉」的三條只是 active=FALSE（列還在、補預設權限認列不認 active）；這裡把那三列真的刪掉，造出「正式環境少了三條預設規則」
    tok_admin = env.token('admin')
    for who in ('mkt', 'viewer', 'editorEx'):
        ctx, page = env.new_page(browser)
        login(env, page, who)
        go(env, page)
        wait_table(page)
        check(m(page, '[data-a=reseed]').count() == 0, '⑪ %s（非管理者）：看不到「補上預設權限」' % who)
        check(page.locator('button', has_text='補上預設權限').count() == 0, '⑪ %s：整頁都沒有這個字的按鈕' % who)
        cleanup(page, env); ctx.close()

    ctx, page = env.new_page(browser)
    login(env, page, 'admin')
    go(env, page)
    wait_table(page)
    btn = m(page, '[data-a=reseed]')
    check(btn.count() == 1 and btn.inner_text() == '補上預設權限' and not btn.is_visible(), '⑪ 管理者（電腦）：已啟用畫面有「補上預設權限」，收在「⋯」選單裡（選單沒開時看不到）')
    check(m(page, '[data-a=setup]').count() == 0, '⑪ 已啟用：沒有「初始化年度計畫」鈕')
    check(btn.evaluate("(b)=>b.closest('.mp-menu')!==null && b.getAttribute('role')==='menuitem' && b.nextElementSibling && b.nextElementSibling.getAttribute('data-a')==='reload'"), '⑪ 按鈕放在「⋯」選單裡、「重新整理」前面（跟其他次要動作同一層）')
    m(page, '[data-a=more]').click()
    check(btn.is_visible(), '⑪ 打開「⋯」選單：看得到「補上預設權限」')
    m(page, '[data-a=more]').click()
    ok_, info = no_hscroll(page)
    check(ok_, '⑪ 1280 寬有按鈕：整頁不橫捲 %s' % info)
    check(env.drop_perm_rules('platform.mktplan-view', ['hq', 'store', 'office']) == 3, '⑪ （測試佈置）perm_map 真的少了三條全部職稱查看')
    check(env.api('mktplanMeta', {}, env.token('none')).get('error') == 'forbidden', '⑪ 補之前：總部非行銷同仁看不到年度計畫')
    # 先開一格、打字但不存 → 按補權限 → 編輯中的字原封不動
    key = '5|note|2'
    cell(page, key).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    page.fill(MOD + '#mp-ta', '（假）補權限時還沒存的字\n第二行')
    no_toast(page)
    act(page, 'reseed')
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('已補上')", timeout=15000)
    check('已補上 3 條預設權限' in toast_text(page), '⑪ 補上時提示「已補上 3 條預設權限」（⑥ 關掉的三條）', toast_text(page))
    check(m(page, '#mp-ta').count() == 1 and m(page, '#mp-ta').input_value() == '（假）補權限時還沒存的字\n第二行', '⑪ 補權限後：編輯中未存的字原封不動、編輯框還在')
    check(m(page, '[data-a=save]').count() == 1, '⑪ 補權限後：「儲存」鈕還在，沒有被整頁重畫')
    rules = env.api('permMapGet', {}, tok_admin)['data']['rules']
    back = [r for r in rules if r['perm'] == 'platform.mktplan-view' and r['dept'] == '' and r['title'] == '*' and r['ladder'] in ('hq', 'store', 'office')]
    check(len(back) == 3, '⑪ 權限設定裡真的補回三條全部職稱查看', back)
    check(env.api('mktplanMeta', {}, env.token('none')).get('ok') is True, '⑪ 補完後：總部非行銷同仁又看得到年度計畫')
    # 取消編輯，再按一次 → 沒有可補
    m(page, '[data-a=cancel]').click()
    no_toast(page)
    act(page, 'reseed')
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('預設權限')", timeout=15000)
    check('預設權限都已經有了' in toast_text(page) and '已補上' not in toast_text(page), '⑪ 再按一次：提示「預設權限都已經有了」', toast_text(page))
    check(len(env.api('permMapGet', {}, tok_admin)['data']['rules']) == len(rules), '⑪ 重按沒有多出規則')
    # 後端失敗 → 顯示原因、不當成功
    env.fail_next('mktplanSetup', 1, 'error')
    no_toast(page)
    act(page, 'reseed')
    page.wait_for_selector('.toast-stack .toast', timeout=15000)
    check('已補上' not in toast_text(page) and '都已經有了' not in toast_text(page), '⑪ 後端失敗：不顯示成功提示', toast_text(page))
    # 全年總覽：搜尋框打的字、看法都不變（補權限不重畫）
    no_toast(page)
    m(page, '[data-a=v-year]').click()
    page.wait_for_selector(MOD + '.mp-year', timeout=5000)
    m(page, '[data-role=q]').fill('（假）搜尋字')
    page.wait_for_timeout(500)
    no_toast(page)
    html0 = m(page, '[data-role=body]').inner_html()
    act(page, 'reseed')
    page.wait_for_selector('.toast-stack .toast', timeout=15000)
    check('預設權限' in toast_text(page), '⑪ 全年總覽下按補權限：有提示', toast_text(page))
    check(m(page, '[data-a=v-year]').get_attribute('aria-pressed') == 'true' and m(page, '[data-role=q]').input_value() == '（假）搜尋字' and m(page, '[data-role=body]').inner_html() == html0, '⑪ 全年總覽下補權限：仍在全年總覽、搜尋框的字沒掉、本體畫面沒被重畫')
    check(not page.errors, '⑪ 頁面沒有 JS 錯誤 %s' % page.errors[:2])
    cleanup(page, env); ctx.close()

    # 手機寬度：390、320 看得到、點得到（≥44px）、不橫捲
    for w, h_ in ((390, 844), (320, 640)):
        ctx, page = env.new_page(browser, width=w, height=h_)
        login(env, page, 'admin')
        go(env, page)
        wait_table(page)
        b = m(page, '[data-a=reseed]')
        m(page, '[data-a=more]').click()
        r_ = rect(page, MOD + '[data-a=reseed]')
        check(b.count() == 1 and b.is_visible() and r_ and r_['h'] >= 44 and r_['l'] >= 0 and r_['r'] <= w, '⑪ %d 寬：打開「⋯」後「補上預設權限」看得到、高 ≥44px、沒超出畫面 %s' % (w, r_))
        ok_, info = no_hscroll(page)
        check(ok_, '⑪ %d 寬（管理者選單多一項）：整頁不橫捲 %s' % (w, info))
        cleanup(page, env); ctx.close()

    # 試跑模式：按了只提示、不真的呼叫 mktplanSetup
    ctx, page = env.new_page(browser)
    sent = []
    page.on('request', lambda rq: sent.append(rq.post_data or '') if rq.method == 'POST' else None)
    login(env, page, 'admin')
    page.goto(env.base + '/index.html?dryrun=1#/mktplan/plan')
    page.wait_for_selector('[data-keep=mktplan] .mp-wrap', timeout=15000)
    wait_table(page)
    n0 = len([x for x in sent if 'mktplanSetup' in x])
    tok_admin = env.token('admin')   # 前面頁面登出時舊的工作階段已失效
    check(env.drop_perm_rules('platform.mktplan-view', ['hq']) == 1, '⑪ （測試佈置）再刪一條，讓「真的按會補一條」')
    perm_before = len(env.api('permMapGet', {}, tok_admin)['data']['rules'])
    act(page, 'reseed')
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('試跑模式')", timeout=15000)
    check('沒有真的補上權限' in toast_text(page), '⑪ 試跑模式：提示「試跑模式：沒有真的補上權限」', toast_text(page))
    check(len([x for x in sent if 'mktplanSetup' in x]) == n0, '⑪ 試跑模式：沒有送出 mktplanSetup 請求')
    check(len(env.api('permMapGet', {}, tok_admin)['data']['rules']) == perm_before and env.api('mktplanSetup', {}, tok_admin)['data']['permAdded'] != [], '⑪ 試跑模式：權限規則沒有變（那一條仍然缺著）')
    cleanup(page, env); ctx.close()


def settle(page, sel, state, t=4000):
    """等某個元素出現／消失；等不到回 False（不丟例外，讓修正前的紅燈一項一項報出來）"""
    try:
        page.wait_for_selector(sel, state=state, timeout=t)
        return True
    except Exception:
        return False


def toast_has(page, text, t=4000):
    try:
        page.wait_for_function("(x)=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes(x)", arg=text, timeout=t)
        return True
    except Exception:
        return False


def review2(env, browser, page, pid, tok, tok_hm):
    """⑩ 第 2 輪審查的三個擋項與一個確認項。page＝行銷同仁、1280 寬、在墨竹亭計畫上；全部假資料"""
    page.set_viewport_size({'width': 1280, 'height': 900})
    no_toast(page)

    def put(key, text):
        mm, kind, w = key.split('|')
        v = env.cells(tok, pid).get(key, {}).get('ver', 0)
        r = env.api('mktplanCellSave', {'plan_id': pid, 'month': int(mm), 'kind': kind, 'week': int(w), 'text': text, 'expected_ver': v}, tok)
        assert r.get('ok'), r

    def reread():
        page.reload()
        wait_table(page)
        no_toast(page)

    def server(key):
        return text_of(env.cells(tok, pid), key)

    def ta_val():
        return m(page, '#mp-ta').input_value() if m(page, '#mp-ta').count() else None

    def end_edit():
        """用「取消」收掉編輯框（測試收尾用）"""
        if m(page, '#mp-ta').count():
            if m(page, '[data-a=cancel]').is_disabled():
                return
            m(page, '[data-a=cancel]').click()
            settle(page, MOD + '#mp-ta', 'detached')
        no_toast(page)

    # ───── B1：儲存送出後、回應回來前繼續打字 ─────
    kb = '8|exec|3'
    put(kb, '')
    reread()
    cell(page, kb).click()
    ta = m(page, '#mp-ta')
    ta.wait_for(timeout=5000)
    ta.fill('春季活動')
    env.hold_next('mktplanCellSave')
    m(page, '[data-a=save]').click()
    env.wait_held(page)
    check(m(page, '[data-a=save]').is_disabled() and m(page, '[data-a=save]').inner_text() == '儲存中…', '⑩ B1：儲存送出了、回應還沒回來（請求被扣住）')
    check(server(kb) == '', '⑩ B1：後端此時還沒收到')
    ta.click()
    page.keyboard.press('Control+End')
    page.keyboard.type('第二波')
    check(ta_val() == '春季活動第二波', '⑩ B1：儲存中文字框仍可打字')
    check(m(page, '[data-a=cancel]').is_disabled(), '⑩ B1：儲存中「取消」停用（回應回來前不能把格子丟掉）')
    page.keyboard.press('Escape')
    check(ta_val() == '春季活動第二波', '⑩ B1：儲存中按 Esc 不會丟掉編輯框')
    env.release()
    check(toast_has(page, '已儲存'), '⑩ B1：回應回來，提示「已儲存」')
    check(server(kb) == '春季活動', '⑩ B1：後端存的是送出去的那一份（春季活動）')
    check(ta_val() == '春季活動第二波', '⑩ B1：儲存成功後，儲存期間打的「第二波」仍在文字框，沒有被清掉（目前：%r）' % ta_val())
    check(ta_val() is not None and not m(page, '[data-a=save]').is_disabled() and m(page, '[data-a=save]').inner_text() == '儲存', '⑩ B1：儲存鈕恢復，可以再存')
    if ta_val() is not None:
        no_toast(page)
        page.keyboard.press('Control+Enter')
        settle(page, MOD + '#mp-ta', 'detached', 8000)
    check(server(kb) == '春季活動第二波', '⑩ B1：再按一次儲存，後打的字也進後端（以第一次的新版本為基準，沒有衝突）')
    end_edit()

    # B1 衝突版：儲存中又打字，回來是衝突 → 並列視窗的「你寫的」要是文字框現在的內容
    kc = '8|exec|4'
    put(kc, '')
    reread()
    cell(page, kc).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    m(page, '#mp-ta').fill('我的第一段')
    put(kc, '（假）同事先存了')
    env.hold_next('mktplanCellSave')
    m(page, '[data-a=save]').click()
    env.wait_held(page)
    m(page, '#mp-ta').click()
    page.keyboard.press('Control+End')
    page.keyboard.type('加打的字')
    env.release()
    page.wait_for_selector('.dialog [data-role=mp-mine]', timeout=10000)
    mine_txt = page.locator('[data-role=mp-mine]').evaluate('e=>e.textContent')
    check(mine_txt == '我的第一段加打的字', '⑩ B1：儲存中又打字、回來是衝突 → 「你寫的」含後來打的字 %r' % mine_txt)
    dlg_btn(page, '先回去編輯').click()
    check(ta_val() == '我的第一段加打的字', '⑩ B1：選「先回去編輯」→ 文字原封不動')
    end_edit()

    # ───── B2：開頭是換行的文字再次編輯 ─────
    k2 = '9|note|2'
    put(k2, '\n第一行')
    reread()
    cell(page, k2).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    check(ta_val() == '\n第一行', '⑩ B2：開啟時文字框保留開頭的換行 %r' % ta_val())
    page.keyboard.press('Control+End')
    page.keyboard.type('！')
    page.keyboard.press('Control+Enter')
    settle(page, MOD + '#mp-ta', 'detached', 8000)
    check(server(k2) == '\n第一行！', '⑩ B2：改一個字再存，開頭的換行沒被吃掉 %r' % server(k2))
    no_toast(page)
    cell(page, k2).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    m(page, '[data-a=hist]').click()
    page.wait_for_selector('.dialog [data-role=mp-hist-item] pre', timeout=10000)
    pres = page.locator('.dialog [data-role=mp-hist-item]').first.locator('pre')
    before_t = pres.nth(0).evaluate('e=>e.textContent')
    after_t = pres.nth(1).evaluate('e=>e.textContent')
    check(before_t == '\n第一行' and after_t == '\n第一行！', '⑩ B2：修改紀錄的改前／改後保留開頭換行 %r／%r' % (before_t, after_t))
    first_line_h = page.evaluate("()=>{const p=document.querySelector('.dialog [data-role=mp-hist-item] pre');const r=document.createRange();r.selectNodeContents(p);const rr=r.getClientRects();return rr.length}")
    check(first_line_h >= 1, '⑩ B2：修改紀錄的 <pre> 有實際畫出來')
    dlg_btn(page, '關閉').click()
    end_edit()
    k2c = '9|note|3'
    put(k2c, '')
    reread()
    cell(page, k2c).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    m(page, '#mp-ta').fill('\n我的')
    put(k2c, '\n別人的')
    m(page, '[data-a=save]').click()
    page.wait_for_selector('.dialog [data-role=mp-mine]', timeout=10000)
    t_mine = page.locator('[data-role=mp-mine]').evaluate('e=>e.textContent')
    t_their = page.locator('[data-role=mp-theirs]').evaluate('e=>e.textContent')
    check(t_mine == '\n我的' and t_their == '\n別人的', '⑩ B2：衝突並列視窗保留開頭換行 %r／%r' % (t_mine, t_their))
    dlg_btn(page, '保留目前內容').click()
    settle(page, MOD + '#mp-ta', 'detached')
    no_toast(page)

    # ───── B3：編輯中按「＋新增計畫」再取消 ─────
    k3 = '10|note|2'
    put(k3, '')
    reread()
    cell(page, k3).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    m(page, '[data-a=newplan]').click()
    page.wait_for_selector('.dialog [data-role=mp-np-year]', timeout=5000)
    dlg_btn(page, '取消').click()
    page.wait_for_selector('.dialog', state='detached', timeout=5000)
    m(page, '#mp-ta').fill('取消新增後打的字')
    m(page, '[data-a=save]').click()
    settle(page, MOD + '#mp-ta', 'detached', 6000)
    check(server(k3) == '取消新增後打的字', '⑩ B3：按「新增計畫」又取消後，原文字框還能儲存（後端：%r）' % server(k3))
    no_toast(page)
    reread()   # 修正前這裡會留著一個已經不能存的文字框，重新整理才能讓後面的檢查繼續跑
    # 同一個情境、有未存的字：取消後文字原封不動
    cell(page, k3).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    m(page, '#mp-ta').fill('B3 未存草稿')
    m(page, '[data-a=newplan]').click()
    opened = settle(page, '.dialog [data-role=mp-np-year]', 'attached', 5000)
    check(opened, '⑩ B3：有未存的字時按「新增計畫」→ 直接開新增視窗（要等確定建立才處理那一格）')
    if opened:
        dlg_btn(page, '取消').click()
    elif page.locator('.dialog').count():
        dlg_btn(page, '繼續編輯').click()
    settle(page, '.dialog', 'detached', 5000)
    check(ta_val() == 'B3 未存草稿', '⑩ B3：有未存的字時按「新增計畫」又取消 → 草稿還在 %r' % ta_val())
    n_create = env.calls.count('mktplanCreate')
    m(page, '[data-a=newplan]').click()
    if settle(page, '.dialog [data-role=mp-np-year]', 'attached', 5000):
        dlg_btn(page, '建立').click()
    saw_ask = False
    try:
        page.wait_for_function("()=>{const d=document.querySelector('.dialog');return !!d&&d.innerText.includes('還沒儲存')}", timeout=8000)
        saw_ask = True
    except Exception:
        pass
    check(saw_ask, '⑩ B3：確定要建立時，有未存的字 → 先提醒「還沒儲存」')
    if saw_ask:
        dlg_btn(page, '繼續編輯').click()
    check(ta_val() == 'B3 未存草稿' and env.calls.count('mktplanCreate') == n_create, '⑩ B3：選「繼續編輯」→ 草稿還在、沒有建立計畫')
    end_edit()

    # ───── 不變式總檢查：有未存的字時，每個入口都不能讓字無聲消失 ─────
    ks = '11|exec|2'
    put(ks, '')
    reread()
    draft = '不變式草稿\n第二行'

    def begin():
        end_edit()
        cell(page, ks).click()
        m(page, '#mp-ta').wait_for(timeout=5000)
        m(page, '#mp-ta').fill(draft)

    def keep_after(label, act, prompt=True):
        begin()
        act()
        asked = False
        if prompt:
            try:
                page.wait_for_function("()=>{const d=document.querySelector('.dialog');return !!d&&d.innerText.includes('還沒儲存')}", timeout=5000)
                asked = True
            except Exception:
                pass
            if asked:
                dlg_btn(page, '繼續編輯').click()
                page.wait_for_selector('.dialog', state='detached', timeout=5000)
        check((asked or not prompt) and ta_val() == draft, '⑩ 不變式：%s → %s、文字還在 %r' % (label, '先提醒' if prompt else '擋下／不動', ta_val()))

    keep_after('切到別格', lambda: cell(page, '11|exec|4').click())   # W3 被浮動的編輯框蓋住，點沒被蓋到的 W4
    keep_after('切月份', lambda: m(page, '.mp-mb[data-m="5"]').click())
    keep_after('重新整理', lambda: act(page, 'reload'))
    keep_after('切品牌', lambda: m(page, '[data-role=brand]').select_option('mala'))
    check(m(page, '[data-role=brand]').input_value() == 'mzt', '⑩ 不變式：切品牌被擋下後，下拉選單退回原本的品牌')
    keep_after('匯入', lambda: act(page, 'import'))
    keep_after('搜尋', lambda: m(page, '[data-role=q]').fill('假'), prompt=False)
    check(m(page, '[data-role=q]').input_value() == '', '⑩ 不變式：搜尋被擋下，搜尋欄還原')
    no_toast(page)
    # 匯出、列印：不影響編輯
    begin()
    with page.expect_download():
        act(page, 'export')
    check(ta_val() == draft, '⑩ 不變式：匯出 → 文字還在')
    page.evaluate('()=>{window.print=()=>{}}')
    act(page, 'print')
    check(ta_val() == draft, '⑩ 不變式：列印 → 文字還在')
    # 電腦縮成手機：正在改的那一格要還看得到
    page.set_viewport_size({'width': 390, 'height': 844})
    settle(page, MOD + '.mp-pm', 'attached', 5000)
    check(ta_val() == draft, '⑩ 不變式：電腦縮成手機（目前月份不是編輯那格的月份）→ 編輯框仍在畫面上 %r' % ta_val())
    # 手機切月、上下個月
    if ta_val() is not None:
        keep_after('手機：切月份', lambda: m(page, '.mp-mb[data-m="3"]').click())
        keep_after('手機：下個月', lambda: m(page, '[data-a=next]').click())
        keep_after('手機：上個月', lambda: m(page, '[data-a=prev]').click())
    end_edit()
    page.set_viewport_size({'width': 1280, 'height': 900})
    wait_table(page)
    reread()
    # 按「取消」＝使用者自己放棄：這是唯一該消失的情況
    begin()
    m(page, '[data-a=cancel]').click()
    check(settle(page, MOD + '#mp-ta', 'detached') and server(ks) == '', '⑩ 不變式：按「取消」才會丟掉草稿（使用者自己的選擇）')

    # ───── R3：編輯到一半從左側選單切去別的模組再回來 ─────
    kr = '12|exec|1'
    put(kr, '')
    reread()
    cell(page, kr).click()
    m(page, '#mp-ta').wait_for(timeout=5000)
    m(page, '#mp-ta').fill('R3 切走前的草稿')
    page.click('[data-nav="__home__"]')
    page.wait_for_selector('[data-keep=mktplan][hidden]', state='attached', timeout=8000)
    check(page.locator('[data-keep=mktplan]').count() == 1, '⑩ R3：切去首頁 → 年度計畫只是藏起來（平台 keepAlive 30 分鐘），沒有卸載')
    page.click('[data-nav="mktplan"]')
    page.wait_for_selector('[data-keep=mktplan]:not([hidden]) #mp-ta', timeout=8000)
    check(ta_val() == 'R3 切走前的草稿', '⑩ R3：30 分鐘內從選單切回來：草稿還在 %r' % ta_val())
    end_edit()

    # 超過保留時間（平台把模組卸載）：用假時鐘把時間撥快 31 分鐘
    ctx2, p2 = env.new_page(browser)
    try:
        p2.clock.install()
        login(env, p2, 'mkt')
        go(env, p2)
        wait_table(p2)
        c2 = p2.locator(MOD + '[data-k="%s"]' % kr)
        c2.click()
        p2.locator(MOD + '#mp-ta').wait_for(timeout=5000)
        p2.locator(MOD + '#mp-ta').fill('R3 逾時前的草稿\n第二行')
        p2.click('[data-nav="__home__"]')
        p2.wait_for_selector('[data-keep=mktplan][hidden]', state='attached', timeout=8000)
        p2.clock.fast_forward('31:00')
        gone = settle(p2, '[data-keep=mktplan]', 'detached', 8000)
        check(gone, '⑩ R3：超過 30 分鐘平台把年度計畫卸載了（確認這個情境真的會發生）')
        p2.click('[data-nav="mktplan"]')
        back = settle(p2, MOD + '#mp-ta', 'attached', 10000)
        v2 = p2.locator(MOD + '#mp-ta').input_value() if back else None
        check(back and v2 == 'R3 逾時前的草稿\n第二行', '⑩ R3：卸載後再打開：沒存的草稿被找回、放進原本那一格的編輯框 %r' % v2)
        check(back and toast_has(p2, '已找回'), '⑩ R3：找回時有提示「已找回上次沒存的內容」')
        if back:
            m(p2, '[data-a=save]').click()
            settle(p2, MOD + '#mp-ta', 'detached', 8000)
            check(text_of(env.cells(tok, pid), kr) == 'R3 逾時前的草稿\n第二行', '⑩ R3：找回的草稿按儲存即寫入')
        check(not p2.errors, '⑩ R3：頁面沒有 JS 錯誤 %s' % p2.errors[:2])
    finally:
        cleanup(p2, env)
        ctx2.close()

    # ───── 暫存草稿的隱私：換人登入就清掉；同一人登出再登入找得回 ─────
    KEY = 'dzy.mktplan.draft'
    ctx3, p3 = env.new_page(browser)
    try:
        def stash_raw():
            return p3.evaluate("(k)=>sessionStorage.getItem(k)", KEY)

        def edit_and_logout(who, text):
            login(env, p3, who)
            go(env, p3)
            wait_table(p3)
            p3.locator(MOD + '[data-k="%s"]' % kr).click()
            p3.locator(MOD + '#mp-ta').wait_for(timeout=5000)
            p3.locator(MOD + '#mp-ta').fill(text)
            p3.click('[data-nav="__logout__"]')
            p3.wait_for_selector('#login-username', timeout=10000)

        edit_and_logout('mkt', '機密草稿 A\n第二行')
        raw = stash_raw()
        check(raw is not None and '機密草稿 A' in raw, '⑩ 隱私：A 沒存就登出 → 草稿暫放在 sessionStorage（登出時不清，同一人才找得回）')
        login(env, p3, 'mktHm')
        go(env, p3)
        wait_table(p3)
        check(stash_raw() is None, '⑩ 隱私：B 在同一個分頁登入、打開年度計畫 → A 的暫存當場被刪（sessionStorage 該鍵不存在）')
        check(p3.locator(MOD + '#mp-ta').count() == 0 and '機密草稿 A' not in p3.locator(MOD).inner_text(), '⑩ 隱私：B 畫面上沒有 A 的字、也沒有被開啟的編輯框')
        p3.click('[data-nav="__logout__"]')
        p3.wait_for_selector('#login-username', timeout=10000)
        login(env, p3, 'mkt')
        go(env, p3)
        wait_table(p3)
        check(p3.locator(MOD + '#mp-ta').count() == 0 and stash_raw() is None, '⑩ 隱私：A 再登入 → 找不回（上一步已被清掉，屬預期）')
        p3.click('[data-nav="__logout__"]')
        p3.wait_for_selector('#login-username', timeout=10000)
        # 同一人登出再登入：找得回
        edit_and_logout('mkt', '同一人的草稿\n第二行')
        login(env, p3, 'mkt')
        go(env, p3)
        back3 = settle(p3, MOD + '#mp-ta', 'attached', 10000)
        v3 = p3.locator(MOD + '#mp-ta').input_value() if back3 else None
        check(back3 and v3 == '同一人的草稿\n第二行' and stash_raw() is None, '⑩ 隱私：同一人登出再登入 → 草稿找得回，找回後暫存刪除 %r' % v3)
        # 格式壞掉、過期、別人的：進來就刪
        p3.evaluate("(k)=>sessionStorage.setItem(k,'{壞掉')", KEY)
        p3.reload(); wait_table(p3)
        check(stash_raw() is None, '⑩ 隱私：暫存格式壞掉 → 進年度計畫就刪')
        p3.evaluate("(k)=>sessionStorage.setItem(k,JSON.stringify({u:'別人',plan:'x',k:'1|note|1',ver:0,text:'x',at:Date.now()}))", KEY)
        p3.reload(); wait_table(p3)
        check(stash_raw() is None, '⑩ 隱私：暫存不是目前使用者的 → 進年度計畫就刪')
        check(not p3.errors, '⑩ 隱私：頁面沒有 JS 錯誤 %s' % p3.errors[:2])
    finally:
        cleanup(p3, env)
        ctx3.close()

    # ───── 第 3 輪審查：暫存單一關卡（B4 兩份計畫互不覆蓋、N7 還原後看得到、N8 儲存中先擋、R4 寫入失敗不壞卸載） ─────
    ctx4, p4 = env.new_page(browser)
    try:
        def open_mine():
            login(env, p4, 'mkt')
            go(env, p4)
            wait_table(p4)

        def logout4():
            p4.click('[data-nav="__logout__"]')
            p4.wait_for_selector('#login-username', timeout=10000)

        def pick(brand):
            m(p4, '[data-role=brand]').select_option(brand)
            settle(p4, MOD + '.mp-tbl', 'attached', 8000)
            p4.wait_for_function("(b)=>document.querySelector('[data-keep=mktplan] [data-role=brand]').value===b", arg=brand, timeout=8000)

        def edit4(key, text):
            cell(p4, key).click()
            p4.locator(MOD + '#mp-ta').wait_for(timeout=5000)
            p4.locator(MOD + '#mp-ta').fill(text)

        def ta4():
            return p4.locator(MOD + '#mp-ta').input_value() if p4.locator(MOD + '#mp-ta').count() else None

        ka, kb = '6|note|2', '6|note|3'
        open_mine()
        D = m(p4, '[data-role=brand]').input_value()
        O = 'mala' if D != 'mala' else 'mzt'
        pick(O)
        edit4(ka, 'A 的活動企劃')
        logout4()
        open_mine()   # 預設開 D，草稿 A 還在暫存裡
        check(m(p4, '[data-role=brand]').input_value() == D and ta4() is None, '⑩ B4：重新登入預設開另一份計畫（%s），A 的草稿（%s）先留在暫存' % (D, O))
        edit4(kb, 'B 的活動企劃')
        logout4()    # 第二次卸載：不可以蓋掉 A
        open_mine()   # 預設開 D → B 的草稿當場還原
        got_b = settle(p4, MOD + '#mp-ta', 'attached', 8000)
        check(got_b and ta4() == 'B 的活動企劃', '⑩ B4：打開 B → 找回 B 的草稿 %r' % ta4())
        if got_b:
            m(p4, '[data-a=cancel]').click()
            settle(p4, MOD + '#mp-ta', 'detached', 5000)
        no_toast(p4)
        pick(O)
        got_a = settle(p4, MOD + '#mp-ta', 'attached', 8000)
        check(got_a and ta4() == 'A 的活動企劃', '⑩ B4：打開 A → 仍找得回 A 的草稿（第二次卸載沒有把它蓋掉）%r' % ta4())
        if got_a:
            m(p4, '[data-a=cancel]').click()
            settle(p4, MOD + '#mp-ta', 'detached', 5000)
        no_toast(p4)

        # N7：搜尋條件會把月份濾掉 → 還原時要先清掉搜尋，草稿看得到、存得了
        pick(O)
        edit4(ka, 'N7 草稿')
        logout4()
        open_mine()
        m(p4, '[data-role=q]').fill('虛構角色')
        check(m(p4, '.mp-mb:not([disabled])').count() > 0, '⑩ N7：（準備）預設那份計畫搜尋「虛構角色」有結果')
        pick(O)
        got7 = settle(p4, MOD + '#mp-ta', 'attached', 8000)
        check(got7 and ta4() == 'N7 草稿', '⑩ N7：搜尋中切到有草稿的計畫 → 編輯框看得到（還原前清掉搜尋）%r' % ta4())
        check(m(p4, '[data-role=q]').input_value() == '' and m(p4, '[data-role=mp-nohit]').count() == 0, '⑩ N7：搜尋框同步清空、沒有「找不到」')
        if got7:
            m(p4, '[data-a=save]').click()
            settle(p4, MOD + '#mp-ta', 'detached', 8000)
        check(text_of(env.cells(env.token('mktHm'), '%s-%d' % (O, Y)), ka) == 'N7 草稿', '⑩ N7：還原的草稿存得了（後端有）')
        no_toast(p4)

        # N8：儲存中按「＋新增計畫」→ 先擋
        pick(D)
        edit4(kb, 'N8 草稿')
        env.hold_next('mktplanCellSave')
        m(p4, '[data-a=save]').click()
        env.wait_held(p4)
        m(p4, '[data-a=newplan]').click()
        check(toast_has(p4, '正在儲存') and p4.locator('.dialog').count() == 0, '⑩ N8：儲存中按「新增計畫」→ 提示「正在儲存」、沒有先開新增視窗')
        env.release()
        settle(p4, MOD + '#mp-ta', 'detached', 8000)
        no_toast(p4)

        # R4：瀏覽器拒絕寫入暫存，登出（卸載）仍要順利完成
        edit4(kb, 'R4 草稿')
        p4.evaluate("()=>{Storage.prototype.setItem=function(){throw new Error('QuotaExceededError')}}")
        n_err = len(p4.errors)
        logout4()
        check(len(p4.errors) == n_err and p4.locator('#login-username').count() == 1, '⑩ R4：暫存寫入被瀏覽器拒絕 → 卸載／登出照常完成、沒有 JS 錯誤 %s' % p4.errors[n_err:][:2])
        check(not p4.errors, '⑩ 第 3 輪：頁面沒有 JS 錯誤 %s' % p4.errors[:2])
    finally:
        cleanup(p4, env)
        ctx4.close()


# 自查截圖用（只有設定了 MKTPLAN_SHOTS 才存；不進 repo）
def shot_conflict(page):
    d = os.environ.get('MKTPLAN_SHOTS')
    if d:
        os.makedirs(d, exist_ok=True)
        page.screenshot(path=os.path.join(d, 'e2e-conflict.png'))


def shot_phone_conflict(page):
    d = os.environ.get('MKTPLAN_SHOTS')
    if d:
        os.makedirs(d, exist_ok=True)
        page.screenshot(path=os.path.join(d, 'e2e-phone-conflict.png'))


if __name__ == '__main__':
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(1)
