#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e：手機「匯出 PDF」（2027-01-01）。全程 mock 後端、全部假資料、擋外網。
iPhone「加入主畫面」的網頁 App 裡 window.print() 沒反應：這裡的手機把它換成什麼都不做，確認改走「產生 PDF 檔 → 面板 → 分享／下載」。
電腦仍然叫一次 window.print、不出面板。PDF 與每頁圖片存 APV_SHOTS（預設系統暫存資料夾 apv-pdf-shots，不進 repo）。
瀏覽器預設 chromium；APV_BROWSER=webkit 用 WebKit 跑同一套。
"""
import datetime as dt
import os
import re
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e_apv_month_export as E
import shots_apv_ui as S
from common import check, finish, login, start_server
from playwright.sync_api import sync_playwright

PORT = 8848
SHOT_DIR = os.environ.get('APV_SHOTS') or os.path.join(tempfile.gettempdir(), 'apv-pdf-shots')
ENGINE = os.environ.get('APV_BROWSER') or 'chromium'
MINE, ALLR = E.MINE, E.ALLR
NOW = dt.datetime(2027, 1, 1, 2, 0, tzinfo=dt.timezone.utc)
PHONE = dict(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, device_scale_factor=3)

STUB = """
window.__printed = 0; window.print = () => { window.__printed += 1; };
window.__shared = []; window.__shareError = '';
Object.defineProperty(Navigator.prototype, 'canShare', {configurable: true, value: function () { return true; }});
Object.defineProperty(Navigator.prototype, 'share', {configurable: true, value: function (d) {
  window.__shared.push({keys: Object.keys(d).join(), files: d.files.length, type: d.files[0].type, name: d.files[0].name, size: d.files[0].size});
  if (window.__shareError) return Promise.reject(new DOMException('x', window.__shareError));
  return Promise.resolve();
}});
"""
NO_SHARE = "Object.defineProperty(Navigator.prototype, 'canShare', {configurable: true, value: function () { return false; }});"


def one():
    return [E.mk('APV-261220-001', 'done', 1234567, E.utc(12, 20))]


def many(n):
    """多頁：跨兩個月、長事由、長單位名、沒金額、各種狀態"""
    out = []
    for i in range(n):
        month, day = (12, 28 - i % 27) if i < n * 2 // 3 else (11, 28 - i % 27)
        status = ('done', 'signing', 'done', 'voided', 'handling')[i % 5]
        f = E.mk('APV-26%02d%02d-%03d' % (month, day, i + 1), status, None if i % 11 == 4 else 1000 + i * 137, E.utc(month, day, 3, 59 - i % 60),
                 cost=E.CU if i % 4 == 1 else None, ftype='personnel' if i % 11 == 4 else 'advance')
        if i % 7 == 2 and f['type'] == 'advance':
            f['body']['desc'] = '示範長事由：門市冷藏櫃壓縮機故障，緊急請廠商到場更換零件並清洗散熱排，含交通與工資 ABC-123'
        out.append(f)
    return out


def check_pdf(path, label, min_pages=1, max_pages=None):
    """拆開 PDF：檔頭、xref 位移、頁數；每頁的 JPEG 另存成圖（就是使用者看到的那一頁內容）"""
    raw = open(path, 'rb').read()
    ok = raw.startswith(b'%PDF-1.4') and raw.endswith(b'%%EOF\n')
    xref = int(re.search(rb'startxref\n(\d+)\n', raw).group(1))
    n = int(re.match(rb'xref\n0 (\d+)\n', raw[xref:]).group(1))
    table = raw[xref:].split(b'\n')[3:3 + n - 1]
    offs = all(raw[int(e[:10]):].startswith(b'%d 0 obj' % (i + 1)) for i, e in enumerate(table))
    images = []
    for m in re.finditer(rb'/Width (\d+) /Height (\d+) [^>]*/DCTDecode /Length (\d+) >>\nstream\n', raw):
        data = raw[m.end():m.end() + int(m.group(3))]
        images.append((int(m.group(1)), int(m.group(2)), data))
    pages = len(re.findall(rb'/Type /Page ', raw))
    check(ok and offs and pages == len(images) and pages >= min_pages and (max_pages is None or pages <= max_pages)
          and all(d[:2] == b'\xff\xd8' and d[-2:] == b'\xff\xd9' and w == 1376 and h == 2033 for w, h, d in images),
          '%s：合法 PDF、%d 頁、每頁一張 1376x2033 JPEG（%d KB）' % (label, pages, len(raw) // 1024))
    for i, (_, _, d) in enumerate(images):
        open('%s-p%d.jpg' % (path[:-4], i + 1), 'wb').write(d)
    return pages, [d for _, _, d in images]


def open_page(browser, base, forms, extra='', ua=None, context=None):
    ext = []
    kw = dict(context or PHONE)
    if ua:
        kw['user_agent'] = ua
    ctx = browser.new_context(accept_downloads=True, timezone_id='America/Los_Angeles', **kw)
    ctx.add_init_script(STUB + extra)
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route(S.EXTERNAL, lambda route: (ext.append(route.request.url), route.abort()))
    mock = E.M(base)
    mock.apv_state['forms'] = sorted(forms, key=lambda f: -f['created_at'])
    mock.apv_state['events'] = {f['id']: [] for f in forms}
    mock.install(page)
    login(page, base, 'admin', '?ui=new')
    page.clock.set_fixed_time(NOW)
    return ctx, page, mock, ext, errors


def goto_mine(page, base):
    page.goto(base + '/index.html?ui=new#/approvals/mine')
    page.wait_for_selector('%s [data-role="apv-month-sec"]' % MINE, timeout=15000)


def goto_all(page, base, month):
    page.goto(base + '/index.html?ui=new#/approvals/all')
    page.wait_for_selector('%s #apv-all-month' % ALLR, timeout=15000)
    page.fill('#apv-all-month', month)
    page.locator('#apv-all-month').blur()   # 電腦版 WebKit 的月份欄是一般文字框，離開欄位才發 change
    page.wait_for_selector('%s [data-role="apv-month-sec"]' % ALLR, timeout=15000)


PANEL = '.dialog [data-role="apv-pdf-panel"]'


def export(page, button, label, filename, min_pages=1, max_pages=None, tag=''):
    page.evaluate("window.__shared = []; window.__shareError = ''")
    t = time.time()
    page.click('[data-role="%s"]' % button)
    clicked = time.time() - t
    page.wait_for_selector(PANEL, timeout=60000)
    secs = time.time() - t
    check(page.inner_text('.dialog-title') == 'PDF 已準備好', '%s：面板出現（按下 %.1f 秒、到面板 %.1f 秒）' % (label, clicked, secs))
    check(page.evaluate('window.__printed') == 0 and page.locator('#apv-list-print').count() == 0, '%s：手機不叫 window.print、不放列印節點' % label)
    check(page.locator('[data-role="apv-pdf-layout"]').count() == 0, '%s：量版面用的節點收掉了' % label)
    for sel in ('[data-role="apv-pdf-share"]', '[data-role="apv-pdf-download"]', '.dialog-actions .btn'):
        b = page.locator(sel).bounding_box()
        check(b and b['height'] >= 44 and b['x'] >= 0 and b['x'] + b['width'] <= page.viewport_size['width'], '%s：%s 至少 44px 高且在畫面內 %s' % (label, sel, b and b['height']))
    check(page.evaluate('window.__shared.length') == 0, '%s：沒按之前不自動分享' % label)
    with page.expect_download() as d:
        page.click('[data-role="apv-pdf-download"]')
    check(d.value.suggested_filename == filename, '%s：下載檔名 %s' % (label, d.value.suggested_filename))
    path = os.path.join(SHOT_DIR, '%s-%s%s.pdf' % (ENGINE, filename[:-4], tag))
    d.value.save_as(path)
    pages, images = check_pdf(path, label, min_pages, max_pages)
    page.click('[data-role="apv-pdf-share"]')
    got = page.evaluate('window.__shared.pop()')
    check(got == {'keys': 'files', 'files': 1, 'type': 'application/pdf', 'name': filename, 'size': os.path.getsize(path)}, '%s：分享帶 PDF 檔 %s' % (label, got))
    page.screenshot(path=os.path.join(SHOT_DIR, '%s-panel-%s%s.png' % (ENGINE, filename[:-4], tag)))
    return images


def close_panel(page):
    page.click('.dialog-actions .btn')
    page.wait_for_selector('.dialog', state='detached')


def main():
    os.makedirs(SHOT_DIR, exist_ok=True)
    httpd, base = start_server(PORT)
    with sync_playwright() as pw:
        browser = getattr(pw, ENGINE).launch()

        # 1 張
        ctx, page, mock, ext, errors = open_page(browser, base, one())
        goto_mine(page, base)
        check(page.evaluate("matchMedia('(pointer: coarse)').matches"), '手機模擬：pointer: coarse 成立')
        check(page.inner_text('#apv-mine-pdf-note') == 'PDF：產生後可分享或儲存', '我的單：手機的按鈕說明')
        export(page, 'apv-mine-pdf', '我的單 1 張', '我的單-全部.pdf', 1, 1, '-1')
        check(page.inner_text('[data-role="apv-mine-pdf"]') == '匯出 PDF' and page.locator('[data-role="apv-mine-pdf"]').is_enabled(), '產完按鈕恢復')
        # 分享取消：安靜；其他失敗：提示按直接下載
        page.evaluate("window.__shareError = 'AbortError'")
        page.click('[data-role="apv-pdf-share"]')
        page.wait_for_timeout(200)
        check(page.inner_text('[data-role="apv-pdf-hint"]') == '' and page.locator(PANEL).count() == 1, '取消分享：沒有提示、面板還在')
        page.evaluate("window.__shareError = 'NotAllowedError'")
        page.click('[data-role="apv-pdf-share"]')
        page.wait_for_timeout(200)
        check('請按「直接下載」' in page.inner_text('[data-role="apv-pdf-hint"]'), '分享失敗：提示按直接下載')
        close_panel(page)
        # 離開頁面：面板收掉
        page.click('[data-role="apv-mine-pdf"]')
        page.wait_for_selector(PANEL, timeout=30000)
        page.evaluate("location.hash = '#/approvals/sign'")
        page.wait_for_selector('.dialog', state='detached', timeout=8000)
        check(True, '換分頁：面板收掉')
        goto_all(page, base, '2026-12')
        check('產生後可分享或儲存' in page.inner_text('#apv-all-pdf-note'), '全部單據：手機的按鈕說明')
        export(page, 'apv-all-pdf', '全部單據 1 張', '表單簽核-2026-12.pdf', 1, 1, '-1')
        close_panel(page)
        check(ext == [] and mock.leaked == [] and errors == [], '1 張：沒有外網請求、沒打到真後端、沒有程式錯誤 %s %s %s' % (ext, mock.leaked, errors))
        ctx.close()

        # 多頁（45 張）；深色模式＋特大字級產出的頁面要一模一樣
        ctx, page, mock, ext, errors = open_page(browser, base, many(45))
        goto_mine(page, base)
        plain = export(page, 'apv-mine-pdf', '我的單 45 張', '我的單-全部.pdf', 2, 4, '-45')
        close_panel(page)
        page.emulate_media(color_scheme='dark')
        page.evaluate("document.documentElement.setAttribute('data-fz', '3')")
        dark = export(page, 'apv-mine-pdf', '我的單 45 張（深色＋特大字）', '我的單-全部.pdf', 2, 4, '-45-dark')
        check(dark == plain, '深色模式與特大字級不影響 PDF 內容（每頁圖片位元組相同）')
        close_panel(page)
        page.emulate_media(color_scheme='light')
        page.evaluate("document.documentElement.setAttribute('data-fz', '1')")
        goto_all(page, base, '')
        export(page, 'apv-all-pdf', '全部單據 45 張', '表單簽核-全部.pdf', 2, 6, '-45')
        close_panel(page)
        check(ext == [] and mock.leaked == [] and errors == [], '45 張：沒有外網請求、沒打到真後端、沒有程式錯誤 %s %s %s' % (ext, mock.leaked, errors))
        ctx.close()

        # 200 張做得完
        ctx, page, mock, ext, errors = open_page(browser, base, many(200))
        goto_mine(page, base)
        export(page, 'apv-mine-pdf', '我的單 200 張', '我的單-全部.pdf', 6, 15, '-200')
        close_panel(page)
        check(errors == [] and mock.leaked == [], '200 張：沒有程式錯誤 %s' % errors)
        ctx.close()

        # 不能分享＋LINE 內建瀏覽器
        ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.1.0'
        ctx, page, mock, ext, errors = open_page(browser, base, one(), NO_SHARE, ua)
        goto_mine(page, base)
        page.click('[data-role="apv-mine-pdf"]')
        page.wait_for_selector(PANEL, timeout=30000)
        check(page.locator('[data-role="apv-pdf-share"]').count() == 0 and page.locator('[data-role="apv-pdf-download"]').count() == 1, 'canShare 為假：只有直接下載')
        check('用瀏覽器開啟' in page.inner_text('[data-role="apv-pdf-line"]'), 'LINE 內建瀏覽器：多一行提示')
        page.screenshot(path=os.path.join(SHOT_DIR, '%s-panel-line.png' % ENGINE))
        ctx.close()

        # 產檔失敗要有提示
        ctx, page, mock, ext, errors = open_page(browser, base, one(), "HTMLCanvasElement.prototype.toBlob = function (cb) { cb(null); };")
        goto_mine(page, base)
        page.click('[data-role="apv-mine-pdf"]')
        page.wait_for_selector('.toast-danger', timeout=15000)
        check('PDF 產生失敗' in page.inner_text('.toast-danger') and page.locator('.dialog').count() == 0
              and page.locator('[data-role="apv-mine-pdf"]').is_enabled() and page.inner_text('[data-role="apv-mine-pdf"]') == '匯出 PDF', '產檔失敗：明確提示、按鈕恢復')
        ctx.close()

        # 電腦照舊
        ctx, page, mock, ext, errors = open_page(browser, base, one(), context={'viewport': {'width': 1280, 'height': 900}})
        goto_mine(page, base)
        check(page.inner_text('#apv-mine-pdf-note') == 'PDF：在列印畫面選「儲存為 PDF」', '電腦：按鈕說明照舊')
        page.click('[data-role="apv-mine-pdf"]')
        page.wait_for_function('window.__printed === 1')
        page.wait_for_timeout(500)
        check(page.evaluate('window.__printed') == 1 and page.locator('.dialog').count() == 0, '電腦 我的單：叫 window.print 一次、不出面板')
        goto_all(page, base, '2026-12')
        page.click('[data-role="apv-all-pdf"]')
        page.wait_for_function('window.__printed === 2', timeout=15000)
        page.wait_for_timeout(500)
        check(page.evaluate('window.__printed') == 2 and page.locator('.dialog').count() == 0, '電腦 全部單據：叫 window.print 一次、不出面板')
        ctx.close()
        browser.close()
    httpd.shutdown()
    print('PDF／圖：' + SHOT_DIR)
    finish()


if __name__ == '__main__':
    main()
