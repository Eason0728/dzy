#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""年度計畫截圖（真實管理系統外框＋假計畫資料）。用法：python3 test/e2e/mktplan_shots.py <輸出資料夾>
起本機測試後端（mktplan_backend.mjs，已初始化）＋靜態站台，用 Playwright 開真正的管理系統（左側選單、分頁列、手機底部四格），
行銷部同仁登入 → 灌虛構計畫 → 存：
  0 全年總覽（預設畫面）：0a 1280（0b 整頁）、0c 1024、0d／0e 搜尋中（聯名、找不到）、0f 空月份多、0g 特大字、0h 細表（W 日期、本週上色）、
    0i 手機 390（0j 整頁、0k 搜尋中、0l 空月份多、0m 特大字）、0n 320；0o 長文後段搜尋命中、0p 1024 特大字、0q 1024 唯讀；
  1 電腦總表 1280（1b 開啟時捲到本月、1c 滑到空格、1d 展開空項目列、1e「⋯」打開）、1440 寬、
  2 編輯中（2b 靠右 W4、2c 本月主軸）、3 手機 390（3b 整頁、3c「⋯」打開、3d 編輯中、3e 展開空項目、3f 320 寬整頁）、
  4 衝突並列、5 列印 A4 橫式 PDF、6 空月份多的計畫（電腦／手機）、7 字體特大（電腦／手機）、8 唯讀身分（電腦／手機）、9 觸控 1180（可編輯／唯讀）。
最後印出量測：1280×900 初始看得到幾個月、手機整頁高度、各寬度有沒有橫向捲軸、欄頭與格內文字左緣差。
資料全是虛構（前綴「假」）；輸出資料夾請放 repo 以外，截圖不要進 repo。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mktplan_harness import Env, login, go, wait_loaded, wait_table, cleanup, taipei_now, fake_cells, csv_text

from playwright.sync_api import sync_playwright

Y, M = taipei_now()
MOD = '[data-keep=mktplan] '

# 量「欄頭文字」與「格內文字」的左緣差（px）：每一欄取畫面上第一個有字的格子
ALIGN_JS = """()=>{
  const root=document.querySelector('[data-keep=mktplan] .mp-tbl');
  const left=(el)=>{const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){if(n.textContent.trim()){const r=document.createRange();r.selectNodeContents(n);return r.getClientRects()[0].left}}return null};
  const ths=[...root.querySelectorAll('thead th')];
  const out={};
  const body=[...root.querySelectorAll('tbody')];
  const diff=(i,els)=>{const h=left(ths[i]);const v=els.map(left).filter(x=>x!==null).map(x=>Math.abs(x-h));return v.length?Math.round(Math.max(...v)*10)/10:null};
  out['月份數字']=diff(0,body.map(b=>b.querySelector('.mp-mo strong')));
  out['本月主軸']=diff(0,[...root.querySelectorAll('.mp-th .mp-t')]);
  out['項目']=diff(1,[...root.querySelectorAll('tbody th.mp-k')]);
  for(let w=1;w<=4;w++){out['W'+w]=diff(1+w,[...root.querySelectorAll('tbody tr')].map(tr=>{const c=tr.querySelectorAll('td.mp-w');return c.length?c[w-1].querySelector('.mp-t'):null}).filter(Boolean))}
  return out}"""

# 1280×900 不捲動時看得到幾個月（最後一個露出一部分的月份算比例）
MONTHS_JS = """()=>{let n=0;for(const b of document.querySelectorAll('[data-keep=mktplan] .mp-tbl tbody')){const r=b.getBoundingClientRect();if(r.bottom<=innerHeight)n+=1;else if(r.top<innerHeight)n+=(innerHeight-r.top)/r.height}return Math.round(n*10)/10}"""

HSCROLL_JS = """()=>{const d=document.documentElement,k=document.querySelector('[data-keep=mktplan]');return {page:d.scrollWidth-d.clientWidth,module:k.scrollWidth-k.clientWidth}}"""


def quiet(page):
    """登入成功等提示訊息消失後再截圖（不要蓋住畫面）"""
    page.wait_for_function("()=>!document.querySelector('.toast-stack .toast')", timeout=15000)
    page.wait_for_timeout(200)


def seed(env, tok, brand, cells, year=Y):
    r = env.api('mktplanCreate', {'brand': brand, 'year': year}, tok)
    assert r.get('ok'), r
    pid = r['data']['plan']['plan_id']
    csv = csv_text(cells, bom=True)
    pv = env.api('mktplanImport', {'plan_id': pid, 'csv': csv, 'mode': 'preview'}, tok)
    assert pv.get('ok'), pv
    exp = [{'month': c['month'], 'kind': c['kind'], 'week': c['week'], 'ver': c['ver']} for c in pv['data']['changes']]
    cm = env.api('mktplanImport', {'plan_id': pid, 'csv': csv, 'mode': 'commit', 'expected': exp}, tok)
    assert cm.get('ok'), cm
    return pid


def sparse_cells():
    """很多空月份的一年：只有 2、6、10 月有東西，3 月只有主軸"""
    return {'2|theme|0': '（假）春節禮盒月', '2|event|1': '（假）禮盒開賣', '2|exec|1': '（假）門市陳列照',
            '3|theme|0': '（假）春遊集章月',
            '6|theme|0': '（假）夏日冰涼月：這是一段比較長的主軸文字用來看折行', '6|event|2': '（假）冰品三款上市\n第二週加碼', '6|event|4': '（假）父親節預購',
            '6|collab|2': '（假）虛構角色聯名　打樣中', '10|theme|0': '（假）週年慶預熱', '10|note|3': '（假）預算待確認'}


def set_font(page, fz):
    page.evaluate("async(n)=>{const f=await import(new URL('platform/font-size.js',document.baseURI).href);f.choose(n)}", fz)
    page.wait_for_timeout(300)


def shot(page, out, name, **kw):
    page.screenshot(path=os.path.join(out, name), **kw)


def top(page):
    page.evaluate('()=>window.scrollTo(0,0)')
    page.wait_for_timeout(300)


def pick(page, brand):
    page.locator(MOD + '[data-role=brand]').select_option(brand)
    page.wait_for_function("(b)=>{const s=document.querySelector('[data-keep=mktplan] [data-role=status]');return document.querySelector('[data-keep=mktplan] [data-role=brand]').value===b&&s&&s.textContent.includes('已填')}", arg=brand, timeout=15000)
    page.wait_for_timeout(300)


def year_shots(env, browser, out, measures):
    """全年總覽（預設畫面）。細表的 W 日期與本週上色也在這裡截一張"""
    cols = "()=>{const e=document.querySelector('[data-keep=mktplan] .mp-year');return e?getComputedStyle(e).gridTemplateColumns.split(' ').length:0}"
    q = MOD + '[data-role=q]'
    r = env.api('mktplanCellSave', {'plan_id': 'mala-%d' % Y, 'month': 10, 'kind': 'event', 'week': 2,
                                    'text': '（假）很長的檔期說明' * 8 + '最後才是尾端暗號', 'expected_ver': 0}, env.token('mktHm'))
    assert r.get('ok'), r
    ctx, page = env.new_page(browser, 1280, 900)
    login(env, page, 'mkt')
    go(env, page)
    wait_loaded(page)
    pick(page, 'mzt')
    quiet(page)
    top(page)
    shot(page, out, '0a-year-1280.png')
    shot(page, out, '0b-year-1280-full.png', full_page=True)
    measures.append('總覽 1280：%d 欄、橫向多出(px) %s' % (page.evaluate(cols), page.evaluate(HSCROLL_JS)))
    page.set_viewport_size({'width': 1024, 'height': 800})
    top(page)
    shot(page, out, '0c-year-1024.png', full_page=True)
    measures.append('總覽 1024：%d 欄、橫向多出(px) %s' % (page.evaluate(cols), page.evaluate(HSCROLL_JS)))
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.locator(q).fill('聯名')
    page.wait_for_timeout(200)
    shot(page, out, '0d-year-search.png', full_page=True)
    page.locator(q).fill('找不到的字')
    page.wait_for_timeout(200)
    shot(page, out, '0e-year-search-none.png')
    page.locator(q).fill('')
    pick(page, 'mala')
    top(page)
    shot(page, out, '0f-year-sparse-1280.png', full_page=True)
    page.locator(q).fill('尾端暗號')
    page.wait_for_timeout(200)
    shot(page, out, '0o-year-search-long.png')
    page.locator(q).fill('')
    pick(page, 'mzt')
    set_font(page, 3)
    top(page)
    shot(page, out, '0g-year-font-xl-1280.png', full_page=True)
    measures.append('總覽 1280 特大：橫向多出(px) %s' % page.evaluate(HSCROLL_JS))
    page.set_viewport_size({'width': 1024, 'height': 800})
    top(page)
    shot(page, out, '0p-year-1024-font-xl.png')
    page.set_viewport_size({'width': 1280, 'height': 900})
    set_font(page, 1)
    page.locator(MOD + '.mp-y[data-m="%d"]' % M).click()
    page.wait_for_selector(MOD + '.mp-tbl')
    page.mouse.move(5, 5)
    page.wait_for_timeout(300)
    shot(page, out, '0h-month-1280-week.png')
    cleanup(page, env)
    ctx.close()

    ctx, page = env.new_page(browser, 1024, 800)
    login(env, page, 'viewer')
    go(env, page)
    wait_loaded(page)
    pick(page, 'mzt')
    quiet(page)
    top(page)
    shot(page, out, '0q-year-1024-readonly.png')
    cleanup(page, env)
    ctx.close()

    for width, height in ((390, 844), (320, 640)):
        ctx, page = env.new_page(browser, width, height, device_scale_factor=2, is_mobile=True, has_touch=True)
        login(env, page, 'mkt')
        go(env, page)
        wait_loaded(page)
        pick(page, 'mzt')
        quiet(page)
        top(page)
        measures.append('總覽手機 %d：%d 欄、整頁高 %dpx、橫向多出(px) %s、切換鈕高 %s' % (
            width, page.evaluate(cols), page.evaluate('()=>document.documentElement.scrollHeight'), page.evaluate(HSCROLL_JS),
            page.evaluate("()=>Array.from(document.querySelectorAll('[data-keep=mktplan] .mp-seg button')).map(b=>Math.round(b.getBoundingClientRect().height))")))
        if width == 320:
            shot(page, out, '0n-year-phone-320.png')
        else:
            shot(page, out, '0i-year-phone-390.png')
            shot(page, out, '0j-year-phone-390-full.png', full_page=True)
            page.locator(q).fill('聯名')
            page.wait_for_timeout(200)
            shot(page, out, '0k-year-phone-search.png')
            page.locator(q).fill('')
            pick(page, 'mala')
            top(page)
            shot(page, out, '0l-year-phone-sparse.png')
            pick(page, 'mzt')
            set_font(page, 3)
            top(page)
            shot(page, out, '0m-year-phone-font-xl.png')
            measures.append('總覽手機 390 特大：橫向多出(px) %s' % page.evaluate(HSCROLL_JS))
            set_font(page, 1)
        cleanup(page, env)
        ctx.close()


def main():
    out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'mktplan-shots')
    os.makedirs(out, exist_ok=True)
    env = Env(port=int(os.environ.get('E2E_PORT', '8844')), backend_port=int(os.environ.get('E2E_BACKEND_PORT', '8845'))).start()
    measures = []
    try:
        tok = env.token('mkt')
        tok_b = env.token('mktHm')
        pid = seed(env, tok, 'mzt', fake_cells())
        seed(env, tok, 'mala', sparse_cells())
        with sync_playwright() as pw:
            browser = pw.chromium.launch()

            # ── 電腦 1280 ──
            ctx, page = env.new_page(browser, 1280, 900)
            login(env, page, 'mkt')
            go(env, page)
            wait_table(page)
            pick(page, 'mzt')
            quiet(page)
            shot(page, out, '1b-desktop-1280-now.png')   # 開啟時的樣子：已捲到本月
            top(page)
            shot(page, out, '1-desktop-1280.png')
            measures.append('1280×900 看得到的月份數：%s' % page.evaluate(MONTHS_JS))
            measures.append('欄頭與格內文字左緣差(px)：%s' % page.evaluate(ALIGN_JS))
            measures.append('1280 橫向多出(px)：%s' % page.evaluate(HSCROLL_JS))
            page.locator(MOD + '[data-k="1|exec|4"]').hover()
            page.wait_for_timeout(200)
            shot(page, out, '1c-hover-empty.png')
            page.locator(MOD + '[data-a=addrow][data-row="1|collab"]').click()
            page.mouse.move(5, 5)
            page.wait_for_timeout(200)
            shot(page, out, '1d-row-opened.png')
            page.locator(MOD + '[data-a=more]').click()
            page.wait_for_timeout(200)
            shot(page, out, '1e-menu.png')
            page.keyboard.press('Escape')
            # 編輯中：靠右 W4、本月主軸
            page.locator(MOD + '[data-k="1|exec|4"]').click()
            page.locator(MOD + '#mp-ta').fill('（假）靠右邊這一格往左展開，打一段比較長的字看看會不會超出表格')
            page.wait_for_timeout(200)
            shot(page, out, '2b-editing-w4.png')
            page.locator(MOD + '[data-a=cancel]').click()
            page.locator(MOD + '[data-k="2|theme|0"]').click()
            page.wait_for_timeout(200)
            shot(page, out, '2c-editing-theme.png')
            page.locator(MOD + '[data-a=cancel]').click()
            top(page)
            key = '2|event|1'
            page.locator(MOD + '[data-k="%s"]' % key).click()
            ta = page.locator(MOD + '#mp-ta')
            ta.fill(ta.input_value() + '（改到一半，還沒存）')
            page.wait_for_timeout(200)
            shot(page, out, '2-editing.png')
            measures.append('1280 編輯中橫向多出(px)：%s' % page.evaluate(HSCROLL_JS))
            # 衝突：另一位同事先存了同一格
            ck = env.cells(tok, pid)[key]
            env.api('mktplanCellSave', {'plan_id': pid, 'month': 2, 'kind': 'event', 'week': 1, 'text': '（假）同事剛剛改成這樣', 'expected_ver': ck['ver']}, tok_b)
            page.locator(MOD + '[data-a=save]').click()
            page.wait_for_selector('.dialog [data-role=mp-mine]')
            page.wait_for_timeout(200)
            shot(page, out, '4-conflict.png')
            page.locator('.dialog button', has_text='保留目前內容').click()
            page.wait_for_selector(MOD + '#mp-ta', state='detached')
            quiet(page)
            # 列印（A4 橫式 PDF）
            page.evaluate('()=>{window.print=()=>{}}')
            page.locator(MOD + '[data-a=more]').click()
            page.locator(MOD + '[data-a=print]').click()
            page.emulate_media(media='print')
            page.pdf(path=os.path.join(out, '5-print.pdf'), prefer_css_page_size=True, print_background=True)
            page.emulate_media(media='screen')
            # 空月份多的計畫
            pick(page, 'mala')
            top(page)
            shot(page, out, '6-sparse-1280.png')
            shot(page, out, '6b-sparse-1280-full.png', full_page=True)
            pick(page, 'mzt')
            # 1440 寬
            page.set_viewport_size({'width': 1440, 'height': 900})
            top(page)
            shot(page, out, '1f-desktop-1440.png')
            # 窄電腦畫面
            page.set_viewport_size({'width': 1024, 'height': 800})
            top(page)
            shot(page, out, '1g-desktop-1024.png')
            measures.append('1024 橫向多出(px)：%s' % page.evaluate(HSCROLL_JS))
            # 字體特大
            page.set_viewport_size({'width': 1280, 'height': 900})
            set_font(page, 3)
            top(page)
            shot(page, out, '7-font-xl-1280.png')
            page.locator(MOD + '[data-k="1|event|1"]').click()
            page.wait_for_timeout(200)
            shot(page, out, '7b-font-xl-editing.png')
            measures.append('1280 特大 橫向多出(px)：%s' % page.evaluate(HSCROLL_JS))
            page.locator(MOD + '[data-a=cancel]').click()
            set_font(page, 1)
            cleanup(page, env)
            ctx.close()

            # ── 手機 ──
            for width in (390, 320):
                ctx, page = env.new_page(browser, width, 844 if width == 390 else 640, device_scale_factor=2, is_mobile=True, has_touch=True)
                login(env, page, 'mkt')
                go(env, page)
                wait_table(page)
                pick(page, 'mzt')
                quiet(page)
                top(page)
                height = page.evaluate('()=>document.documentElement.scrollHeight')
                measures.append('手機 %d：%d 月整頁高度 %dpx；橫向多出(px) %s' % (width, M, height, page.evaluate(HSCROLL_JS)))
                if width == 390:
                    shot(page, out, '3-phone-390.png')
                    shot(page, out, '3b-phone-390-full.png', full_page=True)
                    page.locator(MOD + '[data-a=more]').click()
                    page.wait_for_timeout(200)
                    shot(page, out, '3c-phone-390-menu.png')
                    page.keyboard.press('Escape')
                else:
                    shot(page, out, '3f-phone-320-full.png', full_page=True)
                page.locator(MOD + '.mp-chip').first.click()
                page.locator(MOD + '#mp-ta').fill('（假）手機上新增一週的內容')
                page.wait_for_timeout(300)
                measures.append('手機 %d 編輯中橫向多出(px)：%s' % (width, page.evaluate(HSCROLL_JS)))
                shot(page, out, '3d-phone-%d-editing.png' % width)
                page.locator(MOD + '[data-a=cancel]').click()
                pick(page, 'mala')
                page.locator(MOD + '.mp-mb[data-m="3"]').click()
                page.wait_for_timeout(300)
                top(page)
                if width == 390:
                    shot(page, out, '6c-sparse-phone.png', full_page=True)
                    page.locator(MOD + '[data-a=addrow][data-row="3|event"]').click()
                    page.wait_for_timeout(300)
                    shot(page, out, '3e-phone-390-opened.png', full_page=True)
                    set_font(page, 3)
                    pick(page, 'mzt')
                    top(page)
                    shot(page, out, '7c-font-xl-phone.png', full_page=True)
                    measures.append('手機 390 特大 橫向多出(px)：%s' % page.evaluate(HSCROLL_JS))
                    set_font(page, 1)
                cleanup(page, env)
                ctx.close()

            # ── 沒有滑鼠滑過的裝置、電腦版寬度（平板橫放） ──
            for who, name in (('mkt', '9-touch-1180.png'), ('viewer', '9b-touch-readonly-1180.png')):
                ctx, page = env.new_page(browser, 1180, 820, is_mobile=True, has_touch=True)
                login(env, page, who)
                go(env, page)
                wait_table(page)
                pick(page, 'mzt')
                quiet(page)
                top(page)
                shot(page, out, name)
                cleanup(page, env)
                ctx.close()

            # ── 唯讀身分 ──
            for width, h, name in ((1280, 900, '8-readonly-1280.png'), (390, 844, '8b-readonly-phone.png')):
                ctx, page = env.new_page(browser, width, h, **({'device_scale_factor': 2, 'is_mobile': True, 'has_touch': True} if width < 860 else {}))
                login(env, page, 'viewer')
                go(env, page)
                wait_table(page)
                pick(page, 'mzt')
                quiet(page)
                top(page)
                shot(page, out, name, full_page=width < 860)
                if width > 860:
                    measures.append('唯讀 1280×900 看得到的月份數：%s' % page.evaluate(MONTHS_JS))
                cleanup(page, env)
                ctx.close()

            # ── 全年總覽（放最後：它的登出會讓上面拿的 token 失效） ──
            year_shots(env, browser, out, measures)
            browser.close()
    finally:
        env.stop()
    print('已存到', out)
    for f in sorted(os.listdir(out)):
        print('  ', f)
    print('量測：')
    for line in measures:
        print('  ', line)


if __name__ == '__main__':
    main()
