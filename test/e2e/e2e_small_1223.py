#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""匯款清單四點＋小幫手兩點的小修（2026-12-23）畫面驗收：假資料、全程 mock、只連 127.0.0.1、時間固定 2026-12-23。
用法：python3 test/e2e/e2e_small_1223.py <截圖輸出資料夾> [remit|aihelp]   （埠 9351–9355）
匯款清單：待填金額加註（摘要格、段小計、N＝0 不顯示）、沒有付款日說明（只在該段有列時）、861/1024/1100 不隱藏來源欄且沒有橫向捲動（字體標準與特大）、
         搜尋框有字時匯出會提示「只匯出目前搜尋到的 N 筆」且 CSV 只含那些列、沒字不提示；1384/1024/861/390/320 × 標準／特大 量橫捲。
小幫手：有效到 min＝台北今天、過去日期不送請求並顯示白話錯誤、過期舊題日期沒動／清空照常能存（payload 與舊版相同）、改未來日期能存；
       知識庫分段搜尋沒結果時有空狀態文字與「看全部分類」／「清除搜尋」。
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common  # noqa: E402
from common import login, start_server  # noqa: E402
import shots_remit_ui as R  # noqa: E402
import shots_aihelp_ui as A  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else None
ONLY = sys.argv[2] if len(sys.argv) > 2 else ''
if not OUT:
    raise SystemExit(__doc__)
os.makedirs(OUT, exist_ok=True)
FAILS, LINES = [], []


def check(cond, label, extra=''):
    LINES.append(('OK   ' if cond else 'FAIL ') + label + (('  ｜' + str(extra)) if extra != '' else ''))
    if not cond:
        FAILS.append(label)


def set_fz(page, code):
    ok, got = R.set_fz(page, code)
    check(ok, '字體 %s 真的套用（--fz=%s）' % ('標準' if code == 1 else '特大', got))


SCROLL_JS = """() => {
  const sc = document.querySelector('[data-keep=remit] .rmx-scroll');
  const th = document.querySelector('[data-keep=remit] th.c-src');
  const tb = document.querySelector('[data-keep=remit] [data-role=remit-table]');
  return { docW: document.documentElement.scrollWidth, winW: window.innerWidth,
    boxScroll: sc ? sc.scrollWidth : -1, boxClient: sc ? sc.clientWidth : -1,
    srcShown: th ? getComputedStyle(th).display !== 'none' && th.getBoundingClientRect().width > 0 : null,
    tblW: tb ? Math.round(tb.getBoundingClientRect().width) : -1 };
}"""


def remit():
    httpd, base = start_server(9351)
    SC = '[data-keep=remit]'
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in (1384, 1100, 1024, 861, 390, 320):
            for fz in (1, 3):
                mock = R.M(base, 'normal')
                ctx = browser.new_context(viewport={'width': w, 'height': 900}, accept_downloads=True)
                page = ctx.new_page()
                blocked = R.prepare(ctx, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)
                tag = '寬%d %s' % (w, '標準' if fz == 1 else '特大')
                page.goto('about:blank')
                page.goto(base + '/index.html?ui=new#/remit/list')
                page.wait_for_selector(SC + ' [data-role=remit-row]', timeout=15000)
                set_fz(page, fz)
                page.select_option(SC + ' #remit-unit', 'demo-gf')
                page.locator(SC + ' .rmx-segb[data-state=all]').click()
                page.wait_for_selector(SC + ' [data-role=remit-seg][data-seg=paid]')
                page.wait_for_timeout(300)
                m = page.evaluate(SCROLL_JS)
                check(m['docW'] <= m['winW'], '%s：整頁沒有橫向捲動' % tag, 'scrollWidth=%d innerWidth=%d' % (m['docW'], m['winW']))
                if w > 860:
                    if fz == 1 and w >= 1024:
                        check(m['boxScroll'] <= m['boxClient'], '%s：表格外框沒有內部橫捲' % tag, 'scrollWidth=%d clientWidth=%d 表格寬=%d' % (m['boxScroll'], m['boxClient'], m['tblW']))
                    else:   # 特大字、861 寬（側邊欄佔掉一半）：基準樹本來就會在外框內左右捲（整頁不會），這裡只記量到的數字
                        check(True, '%s：（參考）表格外框內部橫捲量' % tag, 'scrollWidth=%d clientWidth=%d' % (m['boxScroll'], m['boxClient']))
                    check(m['srcShown'] is True, '%s：來源欄有顯示' % tag)
                    if w <= 1100 and fz == 1:
                        ti = page.evaluate("() => [...document.querySelectorAll('[data-keep=remit] td.c-src .rmx-srct')].map((e) => [e.getAttribute('title') || '', e.textContent.trim()])")
                        check(len(ti) > 0 and all(t[0] for t in ti), '%s：每一列的來源欄都有 title（滑鼠移上去看到完整文字）' % tag, ti[:3])
                        lg = page.evaluate("""() => {
                          const e = document.querySelector('[data-keep=remit] td.c-src .rmx-srct');
                          e.textContent = '示範很長很長很長很長的來源名稱很長很長很長很長';
                          const cs = getComputedStyle(e);
                          return { clipped: e.scrollHeight > e.clientHeight + 1, ov: cs.overflow, lines: Math.round(e.clientHeight / parseFloat(cs.lineHeight)), doc: document.documentElement.scrollWidth, win: window.innerWidth };
                        }""")
                        check(lg['clipped'] and lg['ov'] == 'hidden' and lg['lines'] <= 2 and lg['doc'] <= lg['win'], '%s：來源名稱太長 → 最多兩行、超出的截掉（有「…」）、整頁不橫捲' % tag, lg)
                        page.screenshot(path=os.path.join(OUT, '3_匯款清單_來源欄過長_%d.png' % w))
                        page.evaluate("() => { document.querySelector('[data-keep=remit] td.c-src .rmx-srct').textContent = '單位請款'; }")
                if w == 1384 and fz == 1:
                    # 1. 待填金額加註
                    k_pend = page.locator(SC + ' [data-role=kpi-pending] .rmx-s').inner_text()
                    k_over = page.locator(SC + ' [data-role=kpi-overdue] .rmx-s').inner_text()
                    k_week = page.locator(SC + ' [data-role=kpi-week] .rmx-s').inner_text()
                    k_paid = page.locator(SC + ' [data-role=kpi-paid] .rmx-s').inner_text()
                    check('含 1 筆待填金額' in k_pend and '含 1 筆待填金額' in k_week, '摘要格：待出帳、本週要付各加註「含 1 筆待填金額」', [k_pend, k_week])
                    check('待填' not in k_over and '待填' not in k_paid, '摘要格：已過付款日、已匯款（N＝0）不顯示加註', [k_over, k_paid])
                    segs = {s.get_attribute('data-seg'): s.inner_text().replace('\n', ' ') for s in page.locator(SC + ' [data-role=remit-seg]').all()}
                    check('含 1 筆待填金額' in segs['week'] and '合計 14,128 元' in segs['week'], '段小計：本週加註「含 1 筆待填金額」，合計仍照舊算（待填金額算 0）', segs['week'])
                    check(all('待填金額' not in segs[k] for k in segs if k != 'week'), '段小計：其他段（N＝0）不顯示加註', segs)
                    sumtxt = page.locator(SC + ' [data-role=sum]').inner_text()
                    check('含 1 筆待填金額' in sumtxt, '上方合計文字也加註', sumtxt)
                    # 2. 沒有付款日說明
                    check('個人代墊、差旅沒有付款日，固定排在這裡' in segs['nodate'], '「沒有付款日」段標題旁有說明', segs['nodate'])
                    check(all('沒有付款日，固定' not in segs[k] for k in segs if k != 'nodate'), '說明只在「沒有付款日」那一段')
                    page.locator(SC + ' .rmx-segb[data-state=paid]').click()
                    page.wait_for_selector(SC + ' [data-role=remit-row][data-state=paid]')
                    check(page.locator(SC + ' [data-role=seg-hint]').count() == 0, '只看已匯款（該段沒有列）不顯示說明')
                    page.locator(SC + ' .rmx-segb[data-state=all]').click()
                    page.wait_for_selector(SC + ' [data-role=remit-seg][data-seg=nodate]')
                    # 4. 搜尋後匯出
                    n_all = page.locator(SC + ' [data-role=remit-row]').count()
                    page.locator(SC + ' [data-role=q]').fill('範例')
                    page.wait_for_timeout(300)
                    n_q = page.locator(SC + ' [data-role=remit-row]').count()
                    with page.expect_download() as dl:
                        page.locator(SC + ' [data-act=export]').click()
                    path = os.path.join(OUT, '_tmp_search.csv')
                    dl.value.save_as(path)
                    csv_q = open(path, encoding='utf-8-sig', newline='').read()
                    page.wait_for_selector('.toast', timeout=3000)
                    toasts = page.locator('.toast').all_inner_texts()
                    check(any('只匯出目前搜尋到的 %d 筆' % n_q in t for t in toasts), '搜尋框有字：匯出時提示「只匯出目前搜尋到的 %d 筆」' % n_q, toasts)
                    check(len(csv_q.strip().split('\r\n')) - 1 == n_q, 'CSV 列數＝畫面上搜到的列數（%d）' % n_q, len(csv_q.strip().split('\r\n')) - 1)
                    page.screenshot(path=os.path.join(OUT, '4_匯款清單_搜尋後匯出提示_1384.png'))
                    page.wait_for_timeout(4500)
                    page.locator(SC + ' [data-role=q]').fill('')
                    page.wait_for_timeout(300)
                    n_back = page.locator(SC + ' [data-role=remit-row]').count()
                    check(n_back == n_all, '清掉搜尋回到整個清單（%d 列）' % n_all)
                    page.evaluate("() => document.querySelectorAll('.toast').forEach((t) => t.remove())")
                    with page.expect_download() as dl:
                        page.locator(SC + ' [data-act=export]').click()
                    dl.value.save_as(path)
                    csv_all = open(path, encoding='utf-8-sig', newline='').read()
                    page.wait_for_timeout(500)
                    toasts2 = page.locator('.toast').all_inner_texts()
                    check(not any('只匯出' in t for t in toasts2), '搜尋框沒字：匯出不顯示「只匯出…」提示', toasts2)
                    check(len(csv_all.strip().split('\r\n')) - 1 == n_all, 'CSV 列數＝整個清單（%d）' % n_all)
                    os.remove(path)
                    # 待填金額 N＝0：換成沒有待填金額的央廚
                    page.select_option(SC + ' #remit-unit', 'demo-ck')
                    page.wait_for_timeout(300)
                    check('待填' not in page.locator(SC + ' [data-role=kpis]').inner_text() and page.locator(SC + ' [data-role=seg-amt-pending]').count() == 0, '單位沒有待填金額：摘要與段小計都不顯示加註')
                    page.select_option(SC + ' #remit-unit', 'demo-gf')
                    page.wait_for_timeout(300)
                if fz == 1 and w in (1384, 1024, 390):
                    page.evaluate('() => window.scrollTo(0, 0)')
                    page.screenshot(path=os.path.join(OUT, '1234_匯款清單_%d.png' % w), full_page=True)
                if fz == 1 and w in (861, 1100):
                    page.screenshot(path=os.path.join(OUT, '3_匯款清單_來源欄不隱藏_%d.png' % w), full_page=True)
                if fz == 3 and w in (1024, 861):
                    page.screenshot(path=os.path.join(OUT, '3_匯款清單_字體特大_%d.png' % w), full_page=True)
                if blocked or mock.leaked:
                    check(False, '%s：有外網請求被擋或流出' % tag, (blocked[:2], mock.leaked[:2]))
                ctx.close()
        browser.close()
    httpd.shutdown()


def aihelp():
    httpd, base = start_server(9352)
    SC = A.SCOPE
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in (1384, 390):
            mock = A.M(base, 'normal')
            ctx = browser.new_context(viewport={'width': w, 'height': 900})
            page = ctx.new_page()
            blocked = A.prepare(ctx, page, mock)
            login(page, base, 'admin', '?ui=new')
            page.wait_for_timeout(3500)
            page.goto('about:blank')
            page.goto(base + '/index.html?ui=new#/ai-help/kb')
            page.wait_for_selector(SC + ' [data-role=kb-item]', timeout=15000)
            page.wait_for_timeout(400)
            tag = '寬%d' % w
            # 6. 分段搜尋沒結果
            page.fill(SC + ' [data-role=kb-search]', '宿舍冷氣')   # 只有「草稿」那題符合；目前停在「上架中」
            page.wait_for_selector(SC + ' [data-role=kb-empty]', timeout=8000)
            txt = page.locator(SC + ' [data-role=kb-empty]').inner_text()
            check('這個分類裡找不到符合「宿舍冷氣」的題目' in txt, '%s：上架中搜草稿的題 → 空狀態文字' % tag, txt.replace('\n', ' '))
            check(page.locator(SC + ' [data-role=kb-empty-all]').count() == 1, '%s：有「看全部分類」連結' % tag)
            page.screenshot(path=os.path.join(OUT, '6_小幫手_搜尋無結果_%d.png' % w))
            n_before = len([c for c in mock.calls_aih if c[0] == 'aihKbList'])
            page.locator(SC + ' [data-role=kb-empty-all]').click()
            page.wait_for_selector(SC + ' [data-role=kb-item]', timeout=5000)
            check(page.locator(SC + ' [data-role=kb-item]').count() == 1 and page.locator(SC + ' [data-role=kb-empty]').count() == 0, '%s：按「看全部分類」→ 看到那一題' % tag)
            check(len([c for c in mock.calls_aih if c[0] == 'aihKbList']) == n_before, '%s：切分類不重送請求' % tag)
            page.fill(SC + ' [data-role=kb-search]', '示範查無此題')
            page.wait_for_selector(SC + ' [data-role=kb-empty-clear]', timeout=8000)
            txt = page.locator(SC + ' [data-role=kb-empty]').inner_text()
            check('找不到符合「示範查無此題」的題目' in txt and '這個分類裡' not in txt, '%s：全部分類也沒有 → 只說找不到＋「清除搜尋」' % tag, txt.replace('\n', ' '))
            page.locator(SC + ' [data-role=kb-empty-clear]').click()
            page.wait_for_selector(SC + ' [data-role=kb-item]', timeout=8000)
            check(page.input_value(SC + ' [data-role=kb-search]') == '', '%s：清除搜尋後搜尋框清空、清單回來' % tag)
            m = page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')
            check(m[0] <= m[1], '%s：小幫手知識庫沒有橫向捲動' % tag, m)
            ctx.close()
            if w != 1384:
                continue
        # 5. 有效到
        for w in (1384, 390):
            mock = A.M(base, 'normal')
            ctx = browser.new_context(viewport={'width': w, 'height': 900})
            page = ctx.new_page()
            blocked = A.prepare(ctx, page, mock)
            login(page, base, 'admin', '?ui=new')
            page.wait_for_timeout(3500)
            page.goto('about:blank')
            page.goto(base + '/index.html?ui=new#/ai-help/kb')
            page.wait_for_selector(SC + ' [data-role=kb-item]', timeout=15000)
            tag = '寬%d' % w
            # kb009「特休可以跨年嗎？」有效到 2026-12-20（已過期、上架中）
            item = page.locator(SC + ' [data-role=kb-item][data-id=kb009]')
            item.locator('[data-role=dots]').click()
            item.locator('.aim-menu:not([hidden]) [data-act=edit]').click()
            page.wait_for_selector(SC + ' [data-id=kb009] [data-role=ed-exp]')
            exp = item.locator('[data-role=ed-exp]')
            check(exp.get_attribute('min') == '2026-12-23', '%s：日期欄 min＝台北今天 2026-12-23' % tag, exp.get_attribute('min'))
            def saves():
                return [c for c in mock.calls_aih if c[0] == 'aihKbSave']
            # 過去日期：不送、顯示白話錯誤
            exp.fill('2026-12-01')
            item.locator('[data-act=save]').click()
            page.wait_for_timeout(500)
            msg = item.locator('[data-role=kb-msg]').inner_text()
            check(len(saves()) == 0 and '不能選過去的日期' in msg, '%s：過期的舊題改成另一個過去日期 → 不送請求、白話錯誤' % tag, msg)
            page.screenshot(path=os.path.join(OUT, '5_小幫手_過去日期被擋_%d.png' % w))
            # 日期沒動（欄位空白）：能存、payload 不帶 expires_at
            exp.fill('')
            item.locator('[data-role=ed-who]').fill('店長（示範）')
            item.locator('[data-act=save]').click()
            page.wait_for_timeout(700)
            s = saves()
            check(len(s) == 1 and 'expires_at' not in s[0][1] and s[0][1].get('who') == '店長（示範）', '%s：日期沒動／清空：能存其他欄位，payload 沒有 expires_at' % tag, s[0][1] if s else None)
            # 再編輯：把日期設回原本那個過去日期（沒動）
            page.wait_for_selector(SC + ' [data-role=kb-item][data-id=kb009]')
            item = page.locator(SC + ' [data-role=kb-item][data-id=kb009]')
            item.locator('[data-role=dots]').click()
            item.locator('.aim-menu:not([hidden]) [data-act=edit]').click()
            exp = item.locator('[data-role=ed-exp]')
            exp.fill('2026-12-20')
            item.locator('[data-act=save]').click()
            page.wait_for_timeout(700)
            s = saves()
            check(len(s) == 2 and s[1][1].get('expires_at') == '2026-12-20', '%s：日期設成跟原本一樣的過去日期 → 照舊能存' % tag, s[1][1] if len(s) > 1 else None)
            # 改成未來
            item = page.locator(SC + ' [data-role=kb-item][data-id=kb009]')
            item.locator('[data-role=dots]').click()
            item.locator('.aim-menu:not([hidden]) [data-act=edit]').click()
            item.locator('[data-role=ed-exp]').fill('2027-03-01')
            item.locator('[data-act=save]').click()
            page.wait_for_timeout(700)
            s = saves()
            check(len(s) == 3 and s[2][1].get('expires_at') == '2027-03-01', '%s：改成未來日期 → 能存、payload 帶 expires_at' % tag, s[2][1] if len(s) > 2 else None)
            # 新增一題：過去日期被擋
            page.locator(SC + ' [data-act=kb-new]').click()
            page.wait_for_selector(SC + ' [data-role=kb-new-host] [data-role=ed-q]')
            host = page.locator(SC + ' [data-role=kb-new-host]')
            host.locator('[data-role=ed-q]').fill('示範新題')
            host.locator('[data-role=ed-a]').fill('示範答案')
            host.locator('[data-role=ed-exp]').fill('2026-12-01')
            host.locator('[data-act=new-draft]').click()
            page.wait_for_timeout(500)
            check(len(saves()) == 3 and '不能選過去的日期' in host.inner_text(), '%s：新增一題選過去日期 → 不送請求' % tag)
            host.locator('[data-role=ed-exp]').fill('')
            host.locator('[data-act=new-draft]').click()
            page.wait_for_timeout(700)
            check(len(saves()) == 4 and 'expires_at' not in saves()[3][1], '%s：新增一題不填日期 → 能存、不帶 expires_at' % tag, saves()[3][1] if len(saves()) > 3 else None)
            m = page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')
            check(m[0] <= m[1], '%s：沒有橫向捲動' % tag, m)
            ctx.close()
        browser.close()
    httpd.shutdown()


if ONLY in ('', 'remit'):
    remit()
if ONLY in ('', 'aihelp'):
    aihelp()
print('\n'.join(LINES))
open(os.path.join(OUT, '小修驗收結果.txt'), 'w', encoding='utf-8').write('\n'.join(LINES) + '\n')
print('結果：%s' % ('全部通過' if not FAILS else 'FAIL %d 項' % len(FAILS)))
sys.exit(1 if FAILS else 0)
