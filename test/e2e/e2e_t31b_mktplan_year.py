#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㉛b：年度計畫的「全年總覽｜每月細表」切換（預設總覽）。環境同 e2e ㉛（mktplan_harness：本機假後端、零真實網路）。
⚠ 計畫內容全是虛構（前綴「假」），不要放真實活動。

涵蓋：
 ① 預設畫面是總覽 12 格；本月／本週標示；主軸、檔期日期、其他項目數量；空月份「還沒安排」、有內容沒主軸「未填主軸」
 ② 點 1 月／本月／12 月進到對的月（電腦看捲動位置、手機看選中的月）、切回總覽
 ③ 搜尋檔期與非檔期（聯名）都看得到標示、找不到有提示、清掉回到 12 格
 ④ 文字含 <b> & 等特殊字不會變成標籤
 ⑤ 換品牌／年度內容跟著換
 ⑥ 編輯中按「全年總覽」先問；草稿找回落在細表；讀取失敗時切換鈕照樣反映選取
 ⑦ 衝突三顆按鈕各自的結果、主按鈕與預設焦點是「先回去編輯」
 ⑧ 唯讀身分：可看總覽、可點進細表、沒有任何＋
 ⑨ 1280／1024／390／320 寬、標準與特大字整頁不橫捲
 ⑩ 列印內容不受目前是總覽還是細表影響
 ⑪ 版面：A 長文後段的搜尋命中看得到；B 特大字手機日期不斷行；C 找不到框跟工具列有間距；D 1024 寬按鈕留在第一排；E 手機切換鈕高 44px
 ⑫ 手機總覽自動捲到本月（固定時間 1／6／12 月；390、320；標準與特大字），以及不該捲的情況
"""
import datetime
import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import check as _check, finish
from mktplan_harness import Env, login, go, wait_loaded, cleanup
from mktplan_shots import seed

from playwright.sync_api import sync_playwright

# 固定「今天」（台北中午），不跟真的今天走：底下的假資料分別放「1 月」「12 月」「本月」，本月若是 1 或 12 月，
# 同一格會互相蓋掉。瀏覽器用 page.clock.set_fixed_time 蓋成同一天（open_page／open_at）。
BASE_DAY = datetime.date(2026, 10, 15)
BASE_NOW = datetime.datetime(BASE_DAY.year, BASE_DAY.month, BASE_DAY.day, 4, 0, tzinfo=datetime.timezone.utc)
Y, M = BASE_DAY.year, BASE_DAY.month
PORT = int(os.environ.get('E2E_PORT', '8846'))
BPORT = int(os.environ.get('E2E_BACKEND_PORT', '8847'))
MOD = '[data-keep=mktplan] '

# 本週（台北）：1–7、8–14、15–21、22–月底
TODAY = BASE_DAY.day
WK = min(4, (TODAY + 6) // 7)
LAST = (datetime.date(Y + (M == 12), M % 12 + 1, 1) - datetime.timedelta(days=1)).day
RANGE = {1: '1–7', 2: '8–14', 3: '15–21', 4: '22–%d' % LAST}

# 挑四個不是 1 月、本月、12 月的月份當特別情境
EMPTY, NOTHEME, SPECIAL, COLLAB = [x for x in range(2, 12) if x != M][:4]

SPECIAL_THEME = '（假）<b>粗體</b> & "引號"'
SPECIAL_EVENT = '（假）<img src=x onerror=window.__xss=1> A&amp;B'
LONG_EVENT = '（假）很長的檔期說明' * 8 + '最後才是檔期暗號'
LONG_NOTE = '（假）很長的備註說明' * 8 + '最後才是備註暗號'


def plan_cells():
    return {'1|theme|0': '（假）一月主軸', '1|event|1': '（假）一月檔期',
            '12|theme|0': '（假）十二月主軸', '12|event|2': '（假）十二月檔期',
            '%d|theme|0' % M: '（假）本月主軸', '%d|event|%d' % (M, WK): '（假）本週檔期',
            '%d|exec|1' % M: '（假）海報', '%d|exec|2' % M: '（假）貼文', '%d|note|1' % M: '（假）預算',
            '%d|event|1' % NOTHEME: '（假）沒有主軸的檔期', '%d|collab|2' % NOTHEME: '（假）打樣',
            '%d|theme|0' % SPECIAL: SPECIAL_THEME, '%d|event|1' % SPECIAL: SPECIAL_EVENT,
            '%d|theme|0' % COLLAB: '（假）合作月', '%d|collab|3' % COLLAB: '（假）星星聯名洽談',
            '1|note|4': '（假）一月底收尾', '%d|event|2' % COLLAB: LONG_EVENT, '%d|note|1' % COLLAB: LONG_NOTE}


def check(cond, label, extra=None):
    _check(bool(cond), label)
    if not cond and extra is not None:
        print('   詳細：%r' % (extra,))


def m(page, sel):
    return page.locator(MOD + sel)


def ycell(page, mm):
    return m(page, '.mp-y[data-m="%d"]' % mm)


def pressed(page):
    return ' '.join(a for a in ('v-year', 'v-month') if m(page, '[data-a=%s]' % a).get_attribute('aria-pressed') == 'true')


def dlg(page):
    return page.locator('.dialog')


def dlg_btn(page, text):
    return page.locator('.dialog button', has_text=text)


def no_toast(page):
    page.wait_for_function("()=>!document.querySelector('.toast-stack .toast')", timeout=15000)


def gone(page, sel):
    page.wait_for_selector(sel, state='detached', timeout=10000)


def rect(page, sel):
    return page.evaluate("(s)=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,l:r.left,r:r.right,w:r.width,h:r.height}}", sel)


def set_font(page, fz):
    page.evaluate("async(n)=>{const f=await import(new URL('platform/font-size.js',document.baseURI).href);f.choose(n)}", fz)
    page.wait_for_timeout(250)


def open_page(env, browser, who='mkt', width=1280, height=900, **kw):
    ctx, page = env.new_page(browser, width, height, **kw)
    page.clock.set_fixed_time(BASE_NOW)
    login(env, page, who)
    go(env, page)
    wait_loaded(page)
    return ctx, page


def to_year(page):
    m(page, '[data-a=v-year]').click()
    page.wait_for_selector(MOD + '.mp-year', timeout=5000)


def marks_visible(page):
    """總覽裡的搜尋標示：每一個都有實際畫出來（沒有被格子或行數上限裁掉）"""
    return page.evaluate("""()=>Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-year mark')).map(k=>{
      const r=k.getBoundingClientRect(),p=k.closest('.mp-y-e>span,.mp-y-t').getBoundingClientRect();
      return {text:k.textContent,ok:r.width>0&&r.height>0&&r.top>=p.top-3&&r.bottom<=p.bottom+3}})""")


def near_head(page, mm):
    """電腦：mm 月的那一段緊貼在固定欄頭下方"""
    hb = rect(page, MOD + '.mp-tbl thead th')
    tb = rect(page, MOD + 'tbody[data-m="%d"]' % mm)
    return bool(hb and tb and hb['b'] - 12 <= tb['t'] <= hb['b'] + 60), {'head': hb and hb['b'], 'tbody': tb and tb['t']}


def main():
    env = Env(port=PORT, backend_port=BPORT).start()
    try:
        tok = env.token('mkt')
        pid = seed(env, tok, 'mzt', plan_cells(), year=Y)
        seed(env, tok, 'mala', {'1|theme|0': '（假）麻辣一月', '1|event|1': '（假）麻辣鍋底上市'}, year=Y)
        seed(env, tok, 'mzt', {'3|theme|0': '（假）明年三月主軸', '%d|event|%d' % (M, WK): '（假）明年同一週'}, year=Y + 1)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            desktop(env, browser)
            editing(env, browser, pid)
            readonly(env, browser)
            widths(env, browser)
            layout(env, browser)
            now_scroll(env, browser)
            browser.close()
    finally:
        env.stop()
    check(not env.leaks, '全程沒有打到任何真實網路（擋下 %d 筆：%s）' % (len(env.leaks), env.leaks[:3]))
    finish()


def desktop(env, browser):
    ctx, page = open_page(env, browser)
    no_toast(page)
    # ═════ ① 預設總覽 ═════
    check(m(page, '.mp-year').count() == 1 and m(page, '.mp-y').count() == 12 and m(page, '.mp-tbl').count() == 0 and m(page, '.mp-months').count() == 0,
          '① 一進來是全年總覽：12 格、沒有細表、沒有月份列')
    check(pressed(page) == 'v-year', '① 切換鈕選中「全年總覽」')
    check(page.evaluate('()=>window.scrollY') == 0, '① 總覽從最上面開始看')
    check([int(b.get_attribute('data-m')) for b in m(page, '.mp-y').all()] == list(range(1, 13)), '① 12 格依 1–12 月排')
    check(m(page, '.mp-y.is-now').count() == 1 and ycell(page, M).get_attribute('aria-current') == 'date' and '本月' in ycell(page, M).inner_text(), '① 只有 %d 月標「本月」' % M)
    t = ycell(page, M).inner_text()
    check('（假）本月主軸' in t and '（假）本週檔期' in t and RANGE[WK] in t, '① 本月格：主軸＋檔期＋日期 %s' % RANGE[WK], t)
    check('（假）海報' not in t and '執行細節 2' in t and '備註 1' in t and '聯名進度' not in t, '① 其他項目只列數量（執行細節 2、備註 1；沒有的不列）', t)
    wk = m(page, '.mp-y-e.is-wk')
    check(wk.count() == 1 and '（假）本週檔期' in wk.inner_text(), '① 只有本週（W%d）那一筆上色' % WK, wk.count())
    check('還沒安排' in ycell(page, EMPTY).inner_text() and 'is-none' in ycell(page, EMPTY).get_attribute('class'), '① 空月份顯示「還沒安排」')
    t = ycell(page, NOTHEME).inner_text()
    check('未填主軸' in t and '還沒安排' not in t and '（假）沒有主軸的檔期' in t and '聯名進度 1' in t, '① 有內容沒主軸顯示「未填主軸」', t)
    check(page.evaluate("()=>getComputedStyle(document.querySelector('[data-keep=mktplan] .mp-year')).gridTemplateColumns.split(' ').length") == 4, '① 1280 寬：4 欄')

    # ═════ ② 點月份進細表、切回 ═════
    ycell(page, 1).click()
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    ok_, info = near_head(page, 1)
    check(ok_ and m(page, '.mp-mb.on').get_attribute('data-m') == '1' and pressed(page) == 'v-month', '② 點 1 月 → 細表捲到 1 月', info)
    heads = ' '.join(m(page, '.mp-tbl thead th').all_inner_texts())
    check(all(w in heads for w in ('1–7 日', '8–14 日', '15–21 日', '22 日–月底')), '② 細表欄頭標 W1–W4 的日期', heads)
    col = page.evaluate("()=>Array.from(document.querySelectorAll('[data-keep=mktplan] td.is-wk')).map(td=>[Number(td.closest('tbody').dataset.m),Array.from(td.parentNode.querySelectorAll('td.mp-w')).indexOf(td)+1])")
    check(len(col) > 0 and all(a == [M, WK] for a in col), '② 細表只有本月本週（%d 月 W%d）那一欄上色' % (M, WK), col)
    to_year(page)
    check(m(page, '.mp-y').count() == 12 and m(page, '.mp-tbl').count() == 0 and page.evaluate('()=>window.scrollY') == 0 and pressed(page) == 'v-year', '② 切回總覽：12 格、回到最上面')
    ycell(page, M).click()
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    r = rect(page, MOD + 'tbody[data-m="%d"]' % M)
    check(m(page, '.mp-mb.on').get_attribute('data-m') == str(M) and r['t'] < 900 and r['b'] > 0 and (M == 1 or page.evaluate('()=>window.scrollY') > 0), '② 點本月 → 細表停在 %d 月' % M, r)
    to_year(page)
    ycell(page, 12).click()
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    page.wait_for_timeout(200)
    r = rect(page, MOD + 'tbody[data-m="12"]')
    bottom = page.evaluate('()=>window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-2')
    ok_, info = near_head(page, 12)
    check(m(page, '.mp-mb.on').get_attribute('data-m') == '12' and r['t'] < 900 and r['b'] > 0 and (ok_ or bottom), '② 點 12 月 → 細表捲到 12 月（頁尾放不下就捲到底）', (r, info))
    to_year(page)
    ycell(page, EMPTY).click()
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    check(m(page, '.mp-mb.on').get_attribute('data-m') == str(EMPTY), '② 「還沒安排」的月份也點得進去（%d 月）' % EMPTY)
    to_year(page)
    ycell(page, 1).focus()
    page.keyboard.press('Enter')
    check(m(page, '.mp-tbl').count() == 1, '② 用鍵盤按 Enter 也進得去')
    to_year(page)

    # ═════ ③ 搜尋 ═════
    q = m(page, '[data-role=q]')
    q.fill('本週檔期')
    mk = marks_visible(page)
    check(m(page, '.mp-y').count() == 1 and [x['text'] for x in mk] == ['本週檔期'] and mk[0]['ok'], '③ 搜檔期：只剩那個月、標示看得到', mk)
    q.fill('聯名')
    mk = marks_visible(page)
    check(m(page, '.mp-y').count() == 1 and ycell(page, COLLAB).count() == 1 and [x['text'] for x in mk] == ['聯名'] and mk[0]['ok'], '③ 搜非檔期（聯名進度裡的字）：那一筆列出來並標示', mk)
    check('15–21' in ycell(page, COLLAB).inner_text(), '③ 聯名那一筆帶日期（W3＝15–21）')
    q.fill('合作月')
    mk = marks_visible(page)
    check([x['text'] for x in mk] == ['合作月'] and mk[0]['ok'], '③ 搜主軸：主軸標示', mk)
    for word, zh in (('檔期暗號', '檔期'), ('備註暗號', '備註')):
        q.fill(word)
        mk = marks_visible(page)
        check([x['text'] for x in mk] == [word] and mk[0]['ok'], '⑪A 長文最後面的%s命中：標示看得到（那一筆不裁行）' % zh, mk)
    q.fill('')
    lines = "()=>Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-y-e>span')).filter(e=>e.textContent.includes('很長的檔期')).map(e=>Math.round(e.getBoundingClientRect().height/parseFloat(getComputedStyle(e).lineHeight)))"
    n = page.evaluate(lines)
    check(n == [2], '⑪A 沒在搜尋時：長文仍只顯示 2 行', n)
    q.fill('不存在的字')
    check(m(page, '[data-role=mp-nohit]').count() == 1 and m(page, '.mp-y').count() == 0 and '找不到' in m(page, '[data-role=mp-nohit]').inner_text(), '③ 找不到：有提示')
    gap = rect(page, MOD + '[data-role=mp-nohit]')['t'] - rect(page, MOD + '.mp-bar')['b']
    check(gap >= 11.5, '⑪C 「找不到」方框跟工具列有間距', gap)
    q.fill('')
    check(m(page, '.mp-y').count() == 12 and m(page, '.mp-year mark').count() == 0 and '（假）星星聯名' not in ycell(page, COLLAB).inner_text(), '③ 清掉搜尋：回到 12 格、非檔期收回')

    # ═════ ④ 特殊字 ═════
    tags_js = "()=>document.querySelectorAll('[data-keep=mktplan] .mp-year b,[data-keep=mktplan] .mp-year img').length"
    t = ycell(page, SPECIAL).inner_text()
    n_tags = page.evaluate(tags_js)
    check(SPECIAL_THEME in t and SPECIAL_EVENT in t and n_tags == 0 and page.evaluate('()=>window.__xss') is None, '④ 總覽：<b>、&、<img> 原樣顯示、不變成標籤', (t, n_tags))
    for word in ('<b>', '&', '"'):
        q.fill(word)
        n_tags = page.evaluate(tags_js)
        txt = ycell(page, SPECIAL).inner_text()
        check(m(page, '.mp-year mark').count() >= 1 and SPECIAL_THEME in txt and n_tags == 0, '④ 搜「%s」：有標示、仍不變成標籤' % word, (txt, n_tags))
    q.fill('')
    ycell(page, SPECIAL).click()
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    body = m(page, 'tbody[data-m="%d"]' % SPECIAL)
    check(SPECIAL_EVENT in body.inner_text() and body.locator('img').count() == 0 and page.evaluate('()=>window.__xss') is None, '④ 細表：同樣原樣顯示')
    to_year(page)

    # ═════ ⑤ 換品牌／年度 ═════
    cell_has = "([mm,t])=>{const e=document.querySelector('[data-keep=mktplan] .mp-y[data-m=\"'+mm+'\"]');return !!e&&e.innerText.includes(t)}"
    m(page, '[data-role=brand]').select_option('mala')
    page.wait_for_function(cell_has, arg=[1, '麻辣一月'], timeout=10000)
    check(m(page, '.mp-y').count() == 12 and '（假）本月主軸' not in m(page, '.mp-year').inner_text() and pressed(page) == 'v-year', '⑤ 換品牌：總覽內容跟著換、仍在總覽')
    m(page, '[data-role=brand]').select_option('yiwu')
    page.wait_for_selector(MOD + '[data-role=mp-empty]', timeout=10000)
    check(m(page, '.mp-year').count() == 0, '⑤ 沒有計畫的品牌：顯示「還沒有計畫」、沒有殘留的總覽')
    m(page, '[data-role=brand]').select_option('mzt')
    page.wait_for_selector(MOD + '.mp-year', timeout=10000)
    m(page, '[data-role=year]').select_option(str(Y + 1))
    page.wait_for_function(cell_has, arg=[3, '明年三月'], timeout=10000)
    check(m(page, '.mp-y').count() == 12 and m(page, '.mp-y.is-now').count() == 0 and m(page, '.mp-y-e.is-wk').count() == 0, '⑤ 換年度：內容跟著換；別的年度沒有「本月」、沒有本週上色')
    m(page, '[data-role=year]').select_option(str(Y))
    page.wait_for_selector(MOD + '.mp-y.is-now', timeout=10000)

    # ═════ ⑥ 讀取失敗時按切換鈕 ═════
    env.fail_next('mktplanGet', 1, 'error')
    page.reload()
    page.wait_for_selector(MOD + '[data-role=mp-fail]', timeout=15000)
    m(page, '[data-a=v-month]').click()
    check(pressed(page) == 'v-month', '⑥ 讀取失敗時按「每月細表」：選中狀態跟著換', pressed(page))
    m(page, '[data-a=retry-plan]').click()
    wait_loaded(page)
    check(m(page, '.mp-tbl').count() == 1 and pressed(page) == 'v-month', '⑥ 重試成功後是細表')

    # ═════ ⑩ 列印不受看法影響 ═════
    def printed():
        return page.evaluate("()=>{const c=document.querySelector('[data-keep=mktplan] [data-role=print]').cloneNode(true);const t=c.querySelector('.mp-pmeta');if(t)t.remove();return c.innerHTML}")

    def do_print():
        page.evaluate('()=>{window.__printed=0;window.print=()=>{window.__printed++}}')
        m(page, '[data-a=more]').click()
        m(page, '[data-a=print]').click()
        return page.evaluate('window.__printed')

    n1 = do_print()
    from_month = printed()
    to_year(page)
    n2 = do_print()
    from_year = printed()
    check(n1 == 1 and n2 == 1 and from_month == from_year and '（假）本週檔期' in from_year and '（假）海報' in from_year, '⑩ 總覽與細表按「列印」：印出來的內容一樣（含所有項目）')
    page.emulate_media(media='print')
    v = page.evaluate("""()=>({screen:getComputedStyle(document.querySelector('[data-keep=mktplan] .mp-screen')).display,
      print:getComputedStyle(document.querySelector('[data-keep=mktplan] .mp-print')).display,
      rows:document.querySelectorAll('[data-keep=mktplan] .mp-pt tbody tr').length})""")
    check(v == {'screen': 'none', 'print': 'block', 'rows': 48}, '⑩ 在總覽時列印版面：只有 48 列計畫表、總覽收起', v)
    page.emulate_media(media='screen')
    check(not page.errors, '①～⑤、⑩ 頁面沒有 JS 錯誤 %s' % page.errors[:2])
    cleanup(page, env)
    ctx.close()


def editing(env, browser, pid):
    ctx, page = open_page(env, browser)
    tok_hm = env.token('mktHm')   # 換另一位行銷同仁直接打後端：同一帳號再登入會讓畫面上那個登入失效
    no_toast(page)

    def server(key):
        return env.cells(tok_hm, pid).get(key, {}).get('text', '')

    def ta_val():
        return m(page, '#mp-ta').input_value() if m(page, '#mp-ta').count() else None

    k = '1|event|1'
    ycell(page, 1).click()
    m(page, '[data-k="%s"]' % k).click()
    m(page, '#mp-ta').fill('（假）改到一半')
    m(page, '[data-a=v-month]').click()
    page.wait_for_timeout(300)
    check(dlg(page).count() == 0 and ta_val() == '（假）改到一半', '⑥ 編輯中按已經選中的「每月細表」：什麼都不變、不問', (dlg(page).count(), ta_val()))
    if dlg(page).count():
        dlg_btn(page, '繼續編輯').click()
        gone(page, '.dialog')
    m(page, '[data-a=v-year]').click()
    page.wait_for_selector('.dialog', timeout=5000)
    check('還沒儲存' in dlg(page).inner_text(), '⑥ 編輯到一半按「全年總覽」：先問要不要放棄')
    dlg_btn(page, '繼續編輯').click()
    gone(page, '.dialog')
    check(ta_val() == '（假）改到一半' and m(page, '.mp-year').count() == 0 and pressed(page) == 'v-month', '⑥ 選「繼續編輯」：留在原處、字一個不少', ta_val())
    m(page, '[data-a=v-year]').click()
    dlg_btn(page, '不儲存').click()
    page.wait_for_selector(MOD + '.mp-year', timeout=5000)
    check(ta_val() is None and server(k) == '（假）一月檔期', '⑥ 選「不儲存」：到總覽、後端沒被改')
    ycell(page, 1).click()
    m(page, '[data-k="%s"]' % k).click()
    m(page, '[data-a=v-month]').click()
    page.wait_for_timeout(200)
    check(ta_val() == '（假）一月檔期', '⑥ 開著編輯框但沒改字、按「每月細表」：編輯框還在', ta_val())
    if ta_val() is None:
        m(page, '[data-k="%s"]' % k).click()
    # 儲存中按「全年總覽」
    m(page, '#mp-ta').fill('（假）儲存中')
    env.hold_next('mktplanCellSave')
    m(page, '[data-a=save]').click()
    env.wait_held(page)
    m(page, '[data-a=v-year]').click()
    page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('正在儲存')", timeout=5000)
    check(m(page, '.mp-year').count() == 0 and ta_val() == '（假）儲存中', '⑥ 儲存中按「全年總覽」：提示正在儲存、留在原處')
    env.release()
    gone(page, MOD + '#mp-ta')
    no_toast(page)
    to_year(page)
    check('（假）儲存中' in ycell(page, 1).inner_text(), '⑥ 存完切回總覽：看到新的字')

    # ═════ ⑦ 衝突三顆按鈕 ═════
    def conflict(key, mine, theirs):
        mm, kind, w = key.split('|')
        m(page, '[data-k="%s"]' % key).click()
        m(page, '#mp-ta').fill(mine)
        ver = env.cells(tok_hm, pid)[key]['ver']
        r = env.api('mktplanCellSave', {'plan_id': pid, 'month': int(mm), 'kind': kind, 'week': int(w), 'text': theirs, 'expected_ver': ver}, tok_hm)
        assert r.get('ok'), r
        m(page, '#mp-ta').press('Control+Enter')
        page.wait_for_selector('.dialog [data-role=mp-mine]', timeout=10000)

    ycell(page, 1).click()
    conflict(k, '（假）我的一', '（假）同事一')
    btns = page.evaluate("()=>Array.from(document.querySelectorAll('.dialog-actions button')).map(b=>[b.textContent,b.classList.contains('btn-primary'),b===document.activeElement])")
    check(sorted(b[0] for b in btns) == sorted(['先回去編輯', '保留目前內容', '用我寫的覆蓋']) and [b[0] for b in btns if b[1]] == ['先回去編輯'], '⑦ 三顆按鈕、主按鈕是「先回去編輯」', btns)
    check([b[0] for b in btns if b[2]] == ['先回去編輯'], '⑦ 視窗一開焦點在「先回去編輯」', btns)
    page.keyboard.press('Enter')
    gone(page, '.dialog')
    page.wait_for_timeout(500)
    check(server(k) == '（假）同事一' and ta_val() == '（假）我的一', '⑦ 衝突視窗直接按 Enter：不會蓋掉同事的字、自己打的字還在', (server(k), ta_val()))
    page.reload()   # 重新讀回，下一段從乾淨的狀態開始
    wait_loaded(page)
    no_toast(page)
    if m(page, '.mp-year').count():
        ycell(page, 1).click()
    conflict(k, '（假）我的二', '（假）同事二')
    dlg_btn(page, '先回去編輯').click()
    gone(page, '.dialog')
    check(ta_val() == '（假）我的二' and server(k) == '（假）同事二' and '剛被別人改過' in m(page, '[data-role=mp-ed-err]').inner_text(), '⑦ 「先回去編輯」：字還在、後端是同事的、有說明')
    m(page, '#mp-ta').press('Control+Enter')
    page.wait_for_selector('.dialog [data-role=mp-mine]', timeout=10000)
    dlg_btn(page, '保留目前內容').click()
    gone(page, MOD + '#mp-ta')
    check(server(k) == '（假）同事二' and m(page, '[data-k="%s"]' % k).inner_text().strip() == '（假）同事二', '⑦ 「保留目前內容」：畫面換成同事的、後端沒被蓋')
    no_toast(page)
    conflict(k, '（假）我的三', '（假）同事三')
    dlg_btn(page, '用我寫的覆蓋').click()
    gone(page, MOD + '#mp-ta')
    check(server(k) == '（假）我的三' and m(page, '[data-k="%s"]' % k).inner_text().strip() == '（假）我的三', '⑦ 「用我寫的覆蓋」：存成我的字')
    no_toast(page)

    # ═════ ⑥ 草稿找回：落在細表 ═════
    for width, height in ((1280, 900), (390, 844)):
        page.set_viewport_size({'width': width, 'height': height})
        page.reload()
        wait_loaded(page)
        ycell(page, 12).click()
        add = m(page, '[data-a=addrow][data-row="12|note"]')   # 整個項目空的要先按「＋項目」
        if add.count():
            add.click()
        m(page, '[data-k="12|note|4"]').click()
        draft = '（假）找回的草稿 %d\n第二行' % width
        m(page, '#mp-ta').fill(draft)
        page.set_viewport_size({'width': 1280, 'height': 900})   # 登出鈕在左側選單
        page.click('[data-nav="__logout__"]')
        page.wait_for_selector('#login-username', timeout=10000)
        login(env, page, 'mkt')
        page.set_viewport_size({'width': width, 'height': height})
        go(env, page)
        page.wait_for_selector(MOD + '#mp-ta', timeout=10000)
        page.wait_for_timeout(300)
        r = rect(page, MOD + '#mp-ta')
        check(ta_val() == draft and m(page, '.mp-year').count() == 0 and pressed(page) == 'v-month' and r['t'] >= 0 and r['t'] < height and r['h'] > 0,
              '⑥ %d 寬：找回草稿時落在細表、編輯框在畫面內' % width, (ta_val(), pressed(page), r))
        if width < 860:
            check(m(page, '.mp-pm').get_attribute('data-m') == '12', '⑥ 手機找回草稿：停在 12 月')
        m(page, '[data-a=cancel]').click()
        gone(page, MOD + '#mp-ta')
        no_toast(page)
    check(not page.errors, '⑥⑦ 頁面沒有 JS 錯誤 %s' % page.errors[:2])
    cleanup(page, env)
    ctx.close()


def readonly(env, browser):
    # 看得到的按鈕裡有沒有「＋」（文字或 ::before／::after 畫出來的）
    plus = """()=>Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-screen button')).filter(b=>b.offsetParent&&
      (b.textContent.includes('＋')||getComputedStyle(b,'::before').content.includes('＋')||getComputedStyle(b,'::after').content.includes('＋'))).length"""
    for width, height in ((1280, 900), (390, 844)):
        phone = width < 860
        kw = {'is_mobile': True, 'has_touch': True} if phone else {}
        ctx, page = open_page(env, browser, 'viewer', width, height, **kw)
        no_toast(page)
        check(m(page, '.mp-y').count() == 12 and page.evaluate(plus) == 0, '⑧ 唯讀 %d：看得到總覽 12 格、沒有任何＋' % width)
        for mm in (1, M, EMPTY):
            ycell(page, mm).click()
            page.wait_for_selector(MOD + ('.mp-pm' if phone else '.mp-tbl'), timeout=5000)
            check(m(page, '.mp-mb.on').get_attribute('data-m') == str(mm) and m(page, '[data-k]').count() == 0 and m(page, '[data-a=addrow]').count() == 0 and page.evaluate(plus) == 0,
                  '⑧ 唯讀 %d：點得進 %d 月細表、沒有任何＋與可編輯的格' % (width, mm))
            if phone:   # 手機點月份列換月：月份列停在殼的固定列下面（年度計畫只有一項＝只有頂列；2026-12-23）
                nxt = m(page, '.mp-mb:not(.on):not([disabled])').first
                nm_ = nxt.get_attribute('data-m')
                nxt.click()
                page.wait_for_function("(n)=>document.querySelector('[data-keep=mktplan] .mp-mb.on').dataset.m===n", arg=nm_, timeout=5000)
                page.wait_for_timeout(200)
                g = page.evaluate("()=>{const n=document.querySelector('[data-role=view-nav]');return [document.querySelector('[data-keep=mktplan] .mp-months').getBoundingClientRect().top,Math.max(document.querySelector('.m-bar').getBoundingClientRect().bottom,n.getClientRects().length?n.getBoundingClientRect().bottom:0),scrollY]}")
                check(g[0] >= g[1] - 1, '⑧ 手機換月：月份列沒被固定列蓋住（月份列 %.0f、固定列下緣 %.0f、y=%d）' % tuple(g))
            to_year(page)
        check(not page.errors, '⑧ 唯讀 %d：沒有 JS 錯誤 %s' % (width, page.errors[:2]))
        cleanup(page, env)
        ctx.close()


OVERFLOW_JS = """()=>{const d=document.documentElement,b=document.body,k=document.querySelector('[data-keep=mktplan]');
  return {d:d.scrollWidth-d.clientWidth,b:b.scrollWidth-b.clientWidth,k:k.scrollWidth-k.clientWidth,
    cells:Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-y')).filter(e=>e.scrollWidth>e.clientWidth+1).length}}"""


def one_line_dates(page):
    """看得到的日期（總覽的 time、手機細表的 W 下方日期）：只有一行、沒有超出自己那一欄"""
    return page.evaluate("""()=>Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-y-e time,[data-keep=mktplan] .mp-r>span .mp-wd'))
      .filter(e=>e.offsetParent).map(e=>{const g=document.createRange();g.selectNodeContents(e);const rs=Array.from(g.getClientRects());
        const col=e.tagName==='TIME'?e:e.parentElement;
        return {t:e.textContent,ok:new Set(rs.map(r=>Math.round(r.top))).size===1&&Math.max(...rs.map(r=>r.right))<=col.getBoundingClientRect().right+0.5}})""")


def layout(env, browser):
    for width, height in ((390, 844), (320, 640)):
        ctx, page = open_page(env, browser, 'mkt', width, height, is_mobile=True, has_touch=True)
        hs = [round(rect(page, MOD + '[data-a=%s]' % a)['h']) for a in ('v-year', 'v-month')]
        check(min(hs) >= 44, '⑪E 手機 %d：切換鈕高 ≥44px' % width, hs)
        for fz in (1, 3):
            set_font(page, fz)
            to_year(page)
            d = one_line_dates(page)
            check(d and all(x['ok'] for x in d), '⑪B 手機 %d・字級 %d・總覽：日期不斷行、不超出欄' % (width, fz), [x for x in d if not x['ok']])
            ycell(page, 1).click()
            page.wait_for_selector(MOD + '.mp-pm', timeout=5000)
            d = one_line_dates(page)
            check(any(x['t'] == '22–31' for x in d) and all(x['ok'] for x in d), '⑪B 手機 %d・字級 %d・細表：「22–31」等日期不斷行、不超出欄' % (width, fz), d)
            to_year(page)
        set_font(page, 1)
        cleanup(page, env)
        ctx.close()
    for who, zh in (('mkt', '可編輯'), ('viewer', '唯讀')):
        ctx, page = open_page(env, browser, who, 1024, 800)
        for fz in (1, 2, 3):
            set_font(page, fz)
            no_toast(page)
            seg, acts, q = (rect(page, MOD + s) for s in ('.mp-seg', '.mp-acts', '[data-role=q]'))
            o = page.evaluate(OVERFLOW_JS)
            check(acts['t'] < seg['b'] and acts['b'] > seg['t'] and q['w'] >= 89 and not any(o.values()),
                  '⑪D 1024 寬・%s・字級 %d：按鈕留在第一排、搜尋框 ≥90px、不橫捲' % (zh, fz), (seg, acts, q['w'], o))
        set_font(page, 1)
        cleanup(page, env)
        ctx.close()


def widths(env, browser):
    for width, height, cols in ((1280, 900, 4), (1024, 800, 3), (390, 844, 1), (320, 640, 1)):
        phone = width < 860
        kw = {'is_mobile': True, 'has_touch': True} if phone else {}
        ctx, page = open_page(env, browser, 'mkt', width, height, **kw)
        for fz in (1, 3):
            set_font(page, fz)
            no_toast(page)
            to_year(page)
            zh = '特大' if fz == 3 else '標準'
            n = page.evaluate("()=>getComputedStyle(document.querySelector('[data-keep=mktplan] .mp-year')).gridTemplateColumns.split(' ').length")
            o = page.evaluate(OVERFLOW_JS)
            check(n == cols and not any(o.values()), '⑨ %d 寬・%s字・總覽：%d 欄、整頁與各格都沒有橫向捲軸' % (width, zh, cols), (n, o))
            for mm in (1, M, 12):
                ycell(page, mm).click()
                page.wait_for_selector(MOD + ('.mp-pm' if phone else '.mp-tbl'), timeout=5000)
                page.wait_for_timeout(200)
                o = page.evaluate(OVERFLOW_JS)
                on = m(page, '.mp-mb.on').get_attribute('data-m')
                if phone:
                    mb = rect(page, MOD + '.mp-mb.on')
                    where = m(page, '.mp-pm').get_attribute('data-m') == str(mm) and mb['l'] >= -1 and mb['r'] <= width + 1 and page.evaluate('()=>window.scrollY') == 0
                else:
                    r = rect(page, MOD + 'tbody[data-m="%d"]' % mm)
                    where = r['t'] < height and r['b'] > 0
                check(on == str(mm) and where and not any(o.values()), '⑨ %d 寬・%s字：點 %d 月進對的月、細表不橫捲' % (width, zh, mm), (on, o))
                to_year(page)
        set_font(page, 1)
        check(not page.errors, '⑨ %d 寬：沒有 JS 錯誤 %s' % (width, page.errors[:2]))
        cleanup(page, env)
        ctx.close()


# 本月那一格有沒有整格露出來：上緣在固定列下面、下緣在底部分頁列上面，而且上下緣點下去拿到的是它自己（沒有被蓋住）
SEEN_JS = """(mm)=>{const c=document.querySelector('[data-keep=mktplan] .mp-y[data-m="'+mm+'"]');if(!c)return null;
  const r=c.getBoundingClientRect();
  const top=Math.max(0,...Array.from(document.querySelectorAll('.m-bar,[data-role=view-nav]')).filter(e=>e.offsetHeight).map(e=>e.getBoundingClientRect().bottom));
  const bottom=document.querySelector('.m-tabs').getBoundingClientRect().top;
  const own=(y)=>{const e=document.elementFromPoint(r.left+r.width/2,y);return !!e&&c.contains(e)};
  const at=(y)=>{const e=document.elementFromPoint(r.left+r.width/2,y);return e?String(e.className||e.tagName):''};
  return {ok:r.top>=top-0.5&&r.bottom<=bottom+0.5&&own(r.top+2)&&own(r.bottom-2),t:r.top,b:r.bottom,top,bottom,y:window.scrollY,at:[at(r.top+2),at(r.bottom-2)]}}"""


def scroll_y(page):
    return page.evaluate('()=>Math.round(window.scrollY)')


def scroll_to(page, y):
    page.evaluate('(y)=>window.scrollTo(0,y)', y)
    page.wait_for_timeout(100)


def seen(page, mm):
    page.wait_for_timeout(250)
    return page.evaluate(SEEN_JS, mm)


def open_at(env, browser, month, width, height, fz=1, phone=True):
    """把瀏覽器時間固定在今年 month 月 15 日，登入後（先不進年度計畫）回傳 page"""
    kw = {'is_mobile': True, 'has_touch': True} if phone else {}
    ctx, page = env.new_page(browser, width, height, **kw)
    page.clock.set_fixed_time(datetime.datetime(Y, month, 15, 4, 0, tzinfo=datetime.timezone.utc))
    login(env, page, 'mkt')
    set_font(page, fz)
    return ctx, page


def done(env, ctx, page, label):
    check(not page.errors, '⑫ %s：沒有 JS 錯誤 %s' % (label, page.errors[:2]))
    set_font(page, 1)
    cleanup(page, env)
    ctx.close()


def now_scroll(env, browser):
    # ═════ 要捲：第一次進來、從細表切回 ═════
    for width, height in ((390, 844), (320, 640)):
        for fz in (1, 3):
            for mm in (1, 6, 12):
                label = '%d 寬・%s字・本月＝%d 月' % (width, '特大' if fz == 3 else '標準', mm)
                ctx, page = open_at(env, browser, mm, width, height, fz)
                go(env, page)
                wait_loaded(page)
                no_toast(page)
                v = seen(page, mm)
                check(ycell(page, mm).get_attribute('aria-current') == 'date' and v['ok'], '⑫ %s：第一次進來本月格整格看得到' % label, v)
                if mm == 1:
                    check(v['y'] == 0, '⑫ %s：1 月本來就看得到、停在最上面' % label, v)
                else:
                    check(v['t'] - v['top'] <= 16 or page.evaluate('()=>window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-2'),
                          '⑫ %s：本月格停在固定列下面（或已捲到底）' % label, v)
                scroll_to(page, 0)
                m(page, '[data-a=v-month]').click()
                page.wait_for_selector(MOD + '.mp-pm', timeout=5000)
                to_year(page)
                v = seen(page, mm)
                check(v['ok'], '⑫ %s：從細表切回總覽也捲到本月' % label, v)
                done(env, ctx, page, label)

    # ═════ 換品牌／年度 ═════
    ctx, page = open_at(env, browser, 6, 390, 844)
    go(env, page)
    wait_loaded(page)
    no_toast(page)

    def pick(role, value, text):
        scroll_to(page, 0)
        m(page, '[data-role=%s]' % role).select_option(value)
        page.wait_for_function("(t)=>{const e=document.querySelector('[data-keep=mktplan] .mp-year');return !!e&&e.innerText.includes(t)}", arg=text, timeout=10000)

    pick('brand', 'mala', '麻辣一月')
    v = seen(page, 6)
    check(v['ok'], '⑫ 換品牌（新資料是今年）：捲到本月', v)
    pick('brand', 'mzt', '一月主軸')
    pick('year', str(Y + 1), '明年三月')
    page.wait_for_timeout(250)
    check(scroll_y(page) == 0, '⑫ 換到別的年度：停在最上面', scroll_y(page))
    m(page, '[data-a=v-month]').click()
    to_year(page)
    page.wait_for_timeout(250)
    check(scroll_y(page) == 0, '⑫ 別的年度：從細表切回也停在最上面', scroll_y(page))
    pick('year', str(Y), '一月主軸')
    v = seen(page, 6)
    check(v['ok'], '⑫ 換回今年：捲到本月', v)

    # ═════ 不捲：搜尋、清掉搜尋、重新整理、畫面重畫 ═════
    scroll_to(page, 0)
    q = m(page, '[data-role=q]')
    q.fill('假')
    page.wait_for_timeout(250)
    check(scroll_y(page) == 0 and m(page, '.mp-year').count() == 1, '⑫ 搜尋中：不捲', scroll_y(page))
    m(page, '[data-a=v-month]').click()
    to_year(page)
    page.wait_for_timeout(250)
    check(scroll_y(page) == 0, '⑫ 搜尋中從細表切回總覽：不捲', scroll_y(page))
    scroll_to(page, 40)
    q.evaluate("(e)=>{e.value='';e.dispatchEvent(new Event('input',{bubbles:true}))}")   # 不讓 Playwright 自己捲畫面
    page.wait_for_timeout(250)
    check(scroll_y(page) == 40 and m(page, '.mp-y').count() == 12, '⑫ 清掉搜尋：位置不動', scroll_y(page))
    scroll_to(page, 0)
    n = env.calls.count('mktplanGet')
    m(page, '[data-a=more]').click()
    m(page, '[data-a=reload]').click()
    page.wait_for_timeout(800)
    wait_loaded(page)
    check(env.calls.count('mktplanGet') > n and scroll_y(page) == 0, '⑫ 重新整理資料：不捲', scroll_y(page))
    page.set_viewport_size({'width': 1000, 'height': 844})
    page.wait_for_timeout(250)
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(250)
    check(scroll_y(page) == 0, '⑫ 版面改變造成的重畫：不捲', scroll_y(page))

    # ═════ 不捲：切到別的功能再回來（保留原位置） ═════
    scroll_to(page, 200)
    # 去別的功能期間把頁面墊高：首頁比這個位置矮的話，瀏覽器自己就把捲動歸零（2026-12-28 手機首頁拿掉「常用」後首頁不到一個畫面高），
    # 那不是年度計畫在搶位置。墊高後還會變動，就只可能是程式在捲。
    page.evaluate("()=>{document.body.style.minHeight='3000px'}")
    page.evaluate("()=>{location.hash='#/home'}")
    page.wait_for_selector(MOD + '.mp-year', state='hidden', timeout=10000)
    page.wait_for_timeout(300)
    page.evaluate("()=>{location.hash='#/mktplan/plan'}")
    page.wait_for_selector(MOD + '.mp-year', timeout=10000)
    page.wait_for_timeout(500)
    check(scroll_y(page) == 200, '⑫ 切到別的功能再回來：停在原來的位置', scroll_y(page))
    done(env, ctx, page, '換品牌年度與不捲')

    # ═════ 資料還沒讀好：使用者自己滑過、正在打字、切走了 → 讀好後不搶 ═════
    for how, zh in (('none', '什麼都沒做'), ('wheel', '自己滑過畫面'), ('type', '正在搜尋框打字'), ('leave', '已經切到首頁')):
        ctx, page = open_at(env, browser, 12, 390, 844)
        env.hold_next('mktplanGet')
        go(env, page)
        env.wait_held(page)
        if how == 'wheel':
            page.mouse.move(195, 500)
            page.mouse.wheel(0, 300)
        elif how == 'type':
            m(page, '[data-role=q]').click()
        elif how == 'leave':
            page.evaluate("()=>{location.hash='#/home'}")
            page.wait_for_selector(MOD + '.mp-wrap', state='hidden', timeout=10000)
        page.wait_for_timeout(300)
        y0 = scroll_y(page)
        env.release()
        page.wait_for_selector(MOD + '.mp-year', state='attached', timeout=10000)
        page.wait_for_timeout(500)
        if how == 'none':
            no_toast(page)   # 提示訊息浮在畫面下方，等它收掉再量有沒有被蓋住
            v = seen(page, 12)
            check(v['ok'] and v['y'] > 0, '⑫ 慢速讀取、%s：讀好後捲到本月' % zh, v)
        else:
            check(scroll_y(page) == y0, '⑫ 讀好前%s：不搶畫面' % zh, (y0, scroll_y(page)))
        done(env, ctx, page, '慢速讀取（%s）' % zh)

    # ═════ 不捲：電腦版 ═════
    ctx, page = open_at(env, browser, 12, 1280, 500, phone=False)
    go(env, page)
    wait_loaded(page)
    page.wait_for_timeout(300)
    check(scroll_y(page) == 0, '⑫ 電腦版第一次進來：不捲', scroll_y(page))
    m(page, '[data-a=v-month]').click()
    page.wait_for_selector(MOD + '.mp-tbl', timeout=5000)
    to_year(page)
    page.wait_for_timeout(300)
    check(scroll_y(page) == 0, '⑫ 電腦版切回總覽：不捲', scroll_y(page))
    done(env, ctx, page, '電腦版')


if __name__ == '__main__':
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(1)
