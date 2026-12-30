#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㊱：表單簽核的上傳（HEIC 轉檔、PDF 轉照片、格式大小說明）。全程 mock 後端、零真實網路。
需要 Playwright 的 chromium 與 webkit。壞檔、影片、各圖片格式兩個引擎都跑。

HEIC 夾具 fixtures/sample.heic：Mac 的 sips 從一張自己畫的直式收據轉的（相機橫拿、EXIF 轉 90 度；紅塊轉正後在右上角）。
PDF 夾具（全是假資料）：invoice-1p／3p／6p＝Chromium 列印的中文 A4 請款單、locked＝有開啟密碼、cjk-nonembed＝中文字型沒內嵌。
截圖與轉出的圖存 APV_SHOTS（預設系統暫存資料夾 apv-shots，不進 repo）。
"""
import base64
import io
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from common import FIXTURES, check, finish, login, start_server
from e2e_apv_travel_front import TravelMock

from PIL import Image
from playwright.sync_api import sync_playwright

PORT = 8836
SHOT_DIR = os.environ.get('APV_SHOTS') or os.path.join(tempfile.gettempdir(), 'apv-shots')
FILE_INPUT = '[data-role="photo-file"]'   # 主按鈕（拍照／選照片）
DOC_INPUT = '[data-role="doc-file"]'      # 第二顆（選 PDF／HEIC 檔）
BAD_PHOTO = '照片格式不對，請重新拍一張'
BAD_PDF = '這份 PDF 打不開（可能有密碼或檔案損壞），請改用拍照或截圖上傳'
SERVED = []   # 本機伺服器實際被要過的路徑（worker 抓的檔也算在內）
common.NoCacheHandler.log_message = lambda self, *a: SERVED.append(self.path)


def heic_loads():
    return [p for p in SERVED if 'libheif' in p or 'heic-worker' in p]


def vendor_loads():
    return [p for p in SERVED if '/vendor/' in p or 'heic-worker' in p]


def fixture(name):
    return open(os.path.join(FIXTURES, name), 'rb').read()


def count(page):
    return page.inner_text('[data-role="photo-count"]').strip()


def ink(im):
    """深色像素比例（有沒有真的畫出字）"""
    h = im.convert('L').histogram()
    return sum(h[:128]) / float(im.width * im.height)


def jpeg_of(mock, i=-1):
    f = list(mock.apv_state['files'].values())[i]
    raw = base64.b64decode(f['b64'])
    return f['mime'], raw, Image.open(io.BytesIO(raw)).convert('RGB')


def file_(name, buf, mime=''):
    return {'name': name, 'mimeType': mime or 'application/octet-stream', 'buffer': buf}


def pick(page, files, want, to=FILE_INPUT):
    """選檔並等照片張數變成 want"""
    page.set_input_files(to, files)
    page.wait_for_function("(n) => document.querySelector('[data-role=\"photo-count\"]').innerText.indexOf(n + '/') === 0", arg=want, timeout=30000)


def press(page, act, files, want):
    """真的按按鈕、在跳出的選檔窗選檔；回傳選檔窗對到的 input"""
    with page.expect_file_chooser() as fc:
        page.click('[data-role="photo-picker"] [data-act="%s"]' % act)
    role = fc.value.element.get_attribute('data-role')
    fc.value.set_files(files)
    page.wait_for_function("(n) => document.querySelector('[data-role=\"photo-count\"]').innerText.indexOf(n + '/') === 0", arg=want, timeout=30000)
    return role


def pick_bad(page, files, text, to=FILE_INPUT):
    before = page.locator('[data-role="photo-picker"] img').count()
    page.evaluate("() => document.querySelectorAll('.toast-danger').forEach((e) => e.remove())")
    page.set_input_files(to, files)
    page.wait_for_selector('.toast-danger:has-text("%s")' % text, timeout=30000)
    page.wait_for_function("() => !document.querySelector('[data-role=\"photo-count\"]').innerText.includes('中')")
    check(page.locator('[data-role="photo-picker"] img').count() == before, '沒有多出照片')


def open_type(page, base, kind):
    page.evaluate("location.hash = '#/approvals/mine'")
    page.evaluate("location.hash = '#/approvals/submit'")
    page.wait_for_selector('[data-type="%s"]' % kind)
    page.click('[data-type="%s"]' % kind)


def rule_text(page):
    return page.locator('[data-role="photo-rule"]').first.inner_text()


def check_pdf_pages(mock, n, tag):
    for i in range(-n, 0):
        mime, raw, im = jpeg_of(mock, i)
        corner = im.getpixel((3, 3))
        check(mime == 'image/jpeg' and len(raw) <= 180 * 1024 and max(im.size) <= 1600 and min(corner) >= 245 and ink(im) > 0.005,
              '★%s 第 %d 張：%d bytes、%s、角落 %s（白底）、深色像素 %.1f%%' % (tag, n + i + 1, len(raw), im.size, corner, ink(im) * 100))
        im.save(os.path.join(SHOT_DIR, '%s-%d.jpg' % (tag, n + i + 1)), 'JPEG', quality=95)
        with open(os.path.join(SHOT_DIR, '%s-%d-原樣.jpg' % (tag, n + i + 1)), 'wb') as f:
            f.write(raw)


def check_rules(page, base, width):
    """三個上傳點都看得到說明，張數跟該處上限一致，畫面不撐出橫向捲軸"""
    for kind, label, n in (('advance', '收據', 5), ('unitpay', '單據', 5), ('personnel', '離職紙本簽名照', 2)):
        open_type(page, base, kind)
        if kind == 'personnel':
            page.check('#f-mode-other')
            page.check('#f-sm-paper')
        page.wait_for_selector('[data-role="photo-rule"]')
        t = rule_text(page)
        count = page.inner_text('[data-role="photo-count"]').strip()
        check('最多 %d 張' % n in t and '180KB' in t and 'HEIC' in t and 'PDF 一頁算一張' in t and count.endswith('/%d 張' % n),
              '★%d px %s：上限 %d 張（計數 %s）｜%s' % (width, label, n, count, t))
        layout(page, width, label, 'rule-%s' % kind)


def layout(page, width, label, name):
    """沒有橫向捲軸、兩顆按鈕沒被擠壓（字不折行、在畫面內），然後截圖"""
    sw = page.evaluate('document.documentElement.scrollWidth')
    check(sw <= width, '%d px %s：沒有橫向捲軸（%d）' % (width, label, sw))
    picker = page.locator('[data-role="photo-picker"]').first
    boxes = [picker.locator('[data-act="%s"]' % a).bounding_box() for a in ('add', 'add-doc')]
    check(all(36 <= b['height'] <= 60 and b['width'] >= 100 and b['x'] >= 0 and b['x'] + b['width'] <= width for b in boxes),
          '%d px %s：兩顆按鈕沒被擠壓 %s' % (width, label, [(round(b['width']), round(b['height'])) for b in boxes]))
    page.evaluate("() => document.querySelectorAll('.toast').forEach((e) => e.remove())")
    picker.evaluate("e => e.scrollIntoView({block: 'center'})")
    page.screenshot(path=os.path.join(SHOT_DIR, 'v2-%s-%d.png' % (name, width)))


def check_travel(page, base, width, mock):
    """差旅明細（上限 1）：精簡說明、1 頁 PDF 收、3 頁 PDF 不收"""
    open_type(page, base, 'travel')
    page.wait_for_selector('[data-role="tv"]')
    page.click('[data-act="add-park"]')
    page.wait_for_selector('[data-role="photo-rule"]')
    t = rule_text(page)
    check(t == 'JPG、PNG、HEIC 或 1 頁 PDF，自動縮小', '★%d px 差旅明細：精簡說明「%s」' % (width, t))
    layout(page, width, '差旅', 'rule-travel')
    pick_bad(page, file_('three.pdf', fixture('invoice-3p.pdf')), '這份 PDF 有 3 頁，這裡最多還能加 1 張', DOC_INPUT)
    check(press(page, 'add-doc', file_('one.pdf', fixture('invoice-1p.pdf'), 'application/pdf'), 1) == 'doc-file', '差旅：第二顆按鈕選 1 頁 PDF 成功')


ORDER_PROBE = """
  window.__ev = [];
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (...a) { window.__ev.push('blob'); return toBlob.apply(this, a); };
  const f = window.fetch;
  window.fetch = function (u, ...r) { if (String(u && u.url || u).includes('apv-file-put')) window.__ev.push('put'); return f.call(this, u, ...r); };
"""


def uploaded(mock):
    return len(getattr(mock, 'apv_state', {}).get('files', {}))


def image_(fmt, size=(80, 60)):
    b = io.BytesIO()
    Image.new('RGB', size, (200, 40, 40)).save(b, fmt)
    return b.getvalue()


def fail_second(reply):
    """第 2 個上傳請求改用 reply，其餘照 mock（handler 只能收一個參數，兩個的話 Playwright 會把 request 塞進第二個）"""
    seen = []

    def handle(route):
        seen.append(1)
        if len(seen) == 2:
            reply(route)
        else:
            route.fallback()
    return handle


def engine_checks(p, kind, base, mock):
    """同一組案例在 Chromium 與 WebKit（Safari 引擎）各跑一次：正常格式照收、壞掉的 HEIC 與影片一律擋"""
    print('──── %s ────' % kind)
    browser = getattr(p, kind).launch()
    page = browser.new_context(viewport={'width': 1280, 'height': 900}).new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    mock.install_travel(page)
    page.add_init_script(ORDER_PROBE)
    login(page, base, 'admin')
    page.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
    open_type(page, base, 'advance')
    heic = fixture('sample.heic')

    def fresh():
        open_type(page, base, 'advance')
        open_type(page, base, 'unitpay')

    def accept(files):
        fresh()
        for i, (name, buf, mime) in enumerate(files):
            before = uploaded(mock)
            pick(page, file_(name, buf, mime), i + 1)
            m, raw, im = jpeg_of(mock)
            check(uploaded(mock) == before + 1 and m == 'image/jpeg' and len(raw) <= 180 * 1024 and max(im.getextrema()[0]) > 100,
                  '%s 收 %s → JPEG %s %d bytes（不是全黑）' % (kind, name, im.size, len(raw)))

    # 正常格式（主線原本收得下的都要在）
    del SERVED[:]
    accept([('a.jpg', image_('JPEG'), 'image/jpeg'), ('a.png', image_('PNG'), 'image/png'), ('a.gif', image_('GIF'), 'image/gif'),
            ('a.webp', image_('WEBP'), 'image/webp'), ('a.bmp', image_('BMP'), 'image/bmp')])
    accept([('a.avif', fixture('sample.avif'), 'image/avif'), ('a.ico', image_('ICO', (48, 48)), 'image/x-icon'),
            ('a.svg', b'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#c82828"/></svg>', 'image/svg+xml')]
           + ([('a.tif', image_('TIFF'), 'image/tiff')] if kind == 'webkit' else []))   # TIFF 只有 Safari 引擎本來就收
    check(not vendor_loads(), '★%s 一般圖片格式都沒有載入 vendor／heic-worker：%s' % (kind, vendor_loads()))
    accept([('a.heic', heic, 'image/heic')])
    check(any('libheif' in x for x in SERVED), '%s 的 HEIC 走 libheif（不靠瀏覽器原生解碼）' % kind)
    fresh()
    pick(page, file_('one.pdf', fixture('invoice-1p.pdf'), 'application/pdf'), 1, DOC_INPUT)
    pick(page, file_('three.pdf', fixture('invoice-3p.pdf'), 'application/pdf'), 4, DOC_INPUT)
    check(True, '%s 1 頁與 3 頁 PDF 照收' % kind)

    # 壞掉的 HEIC
    fresh()
    n = uploaded(mock)
    meta_end = int.from_bytes(heic[:4], 'big')
    meta_end += int.from_bytes(heic[meta_end:meta_end + 4], 'big')
    for name, buf in (('cut60.heic', heic[:len(heic) * 6 // 10]), ('cut200.heic', heic[:-200]), ('head-meta.heic', heic[:meta_end]), ('head-ftyp.heic', heic[:32])):
        for to in (FILE_INPUT, DOC_INPUT):
            pick_bad(page, file_(name, buf, 'image/heic'), BAD_PHOTO, to)
        check(uploaded(mock) == n, '★%s %s（%d bytes）→ %s、0 張上傳' % (kind, name, len(buf), BAD_PHOTO))

    # 影片（含改名）
    for name, fx, mime in (('v.mp4', 'video.mp4', 'video/mp4'), ('mp4.jpg', 'video.mp4', 'image/jpeg'), ('mp4.heic', 'video.mp4', 'image/heic'), ('v.mov', 'video.mov', 'video/quicktime')):
        for to in (FILE_INPUT, DOC_INPUT):
            pick_bad(page, file_(name, fixture(fx), mime), BAD_PHOTO, to)
        check(uploaded(mock) == n, '★%s %s → %s、0 張上傳' % (kind, name, BAD_PHOTO))

    # 3 頁 PDF、第 2 頁上傳失敗
    for label, text, reply in (('quota', '今天上傳的照片太多了', lambda r: r.fulfill(status=200, content_type='application/json', body='{"ok":false,"error":"quota"}')),
                               ('斷線', '連線失敗', lambda r: r.abort())):
        fresh()
        page.route('**/svc/apv-file-put', fail_second(reply))
        page.evaluate('window.__ev.length = 0')
        pick_bad(page, file_('three.pdf', fixture('invoice-3p.pdf'), 'application/pdf'), text, DOC_INPUT)
        ev = page.evaluate('window.__ev.join(",")').split(',')
        first = ev.index('put')
        check(ev.count('put') == 2 and ev[:first].count('blob') >= 3 and 'blob' not in ev[first:],
              '★%s 第 2 頁%s：第一次上傳前三頁都轉好了（%s）' % (kind, label, ' '.join(ev)))
        check(count(page) == '0/5 張', '%s 第 2 頁%s：單上沒有這份 PDF 的任何一頁（%s）' % (kind, label, count(page)))
        page.unroute('**/svc/apv-file-put')
    check(not errors, '%s 沒有未接住的錯誤：%s' % (kind, errors))
    browser.close()


def main():
    os.makedirs(SHOT_DIR, exist_ok=True)
    httpd, base = start_server(PORT)
    mock = TravelMock(base)
    mock.travel_on = True
    heic = open(os.path.join(FIXTURES, 'sample.heic'), 'rb').read()
    jpg = io.BytesIO()
    png = io.BytesIO()
    Image.new('RGB', (800, 600), (40, 120, 200)).save(jpg, 'JPEG')
    Image.new('RGB', (600, 800), (40, 200, 120)).save(png, 'PNG')
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            mock.install_travel(page)
            login(page, base, 'admin')
            page.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            open_type(page, base, 'advance')

            # ── 平常的 JPG／PNG：不載任何轉檔元件 ──
            check(page.get_attribute(FILE_INPUT, 'accept') == 'image/*', '★主按鈕的 input accept 嚴格等於 image/*（手機拍照入口跟原本一樣）')
            check(page.get_attribute(DOC_INPUT, 'accept') == 'application/pdf,.pdf,.heic,.heif', '第二個 input 的 accept：%s' % page.get_attribute(DOC_INPUT, 'accept'))
            check(press(page, 'add', file_('a.jpg', jpg.getvalue(), 'image/jpeg'), 1) == 'photo-file', '主按鈕開的是照片 input；JPG 成功')
            pick(page, file_('b.png', png.getvalue(), 'image/png'), 2)
            mime, raw, im = jpeg_of(mock)
            check(mime == 'image/jpeg' and im.size == (600, 800), 'PNG 照舊轉成 JPEG 上傳：%s %s' % (mime, im.size))
            check(not vendor_loads(), '★選 JPG／PNG 沒有載入 pdf.js 與 HEIC 元件：%s' % vendor_loads())

            # ── 真的 HEIC（副檔名與 file.type 都不給線索，只靠檔頭）──
            pick(page, file_('IMG_0001', heic), 3)   # 主按鈕也收得到 HEIC（iPhone 送原始檔的情況）
            mime, raw, im = jpeg_of(mock)
            check(mime == 'image/jpeg' and raw[:3] == b'\xff\xd8\xff', '★HEIC → 上傳的是 JPEG')
            check(len(raw) <= 180 * 1024 and max(im.size) <= 1600, '★HEIC 結果 %d bytes、%s（≤184320、長邊 ≤1600）' % (len(raw), im.size))
            r, g, b = im.getpixel((im.width - 20, 20))
            check(im.height > im.width and r > 150 and g < 90 and b < 90, '方向正確（直式、紅塊在右上角）：%s %s' % (im.size, (r, g, b)))
            check(any('libheif' in x for x in SERVED), '（對照）選 HEIC 之後伺服器才收到元件請求：%s' % heic_loads())
            im.save(os.path.join(SHOT_DIR, 'heic-output.jpg'), 'JPEG', quality=95)

            # 兩張一起選：一張一張轉，都成功
            check(press(page, 'add-doc', [file_('1.heic', heic), file_('2.HEIC', heic)], 5) == 'doc-file', '★第二顆按鈕一次選兩張 HEIC 都轉成功（與主按鈕合併共 5 張）')

            # ── 壞檔 ──
            open_type(page, base, 'unitpay')
            pick_bad(page, file_('junk.heic', b'this is not an image at all' * 50, 'image/heic'), BAD_PHOTO)
            check(True, '★亂碼改名 .heic → %s' % BAD_PHOTO)
            pick_bad(page, file_('broken.heic', heic[:3000]), BAD_PHOTO)
            check(True, '檔頭是 HEIC 但內容壞掉 → %s' % BAD_PHOTO)

            # ── 元件下載不到：講連線，不講照片格式 ──
            page.route('**/libheif-bundle.mjs', lambda r: r.abort())
            pick_bad(page, file_('x.heic', heic), '連線失敗')
            check(True, '元件載不到 → 連線失敗訊息')
            page.unroute('**/libheif-bundle.mjs')

            # ── PDF：一頁一張 ──
            check(not any('pdfjs' in x for x in SERVED), '到這裡（只選過照片）都沒有載入 pdf.js')
            open_type(page, base, 'advance')
            pick(page, file_('one.pdf', fixture('invoice-1p.pdf'), 'application/pdf'), 1, DOC_INPUT)
            check_pdf_pages(mock, 1, 'pdf1')
            check(any('pdf.worker' in x for x in SERVED), '（對照）選 PDF 之後伺服器才收到 pdf.js 請求')
            pick(page, file_('three', fixture('invoice-3p.pdf')), 4, DOC_INPUT)   # 沒副檔名、沒 type：只靠檔頭
            check_pdf_pages(mock, 3, 'pdf3')

            # 已選 4 張再加 3 頁：整份不收、一張都沒上傳
            up = len(mock.apv_state['files'])
            pick_bad(page, file_('three.pdf', fixture('invoice-3p.pdf')), '這份 PDF 有 3 頁，這裡最多還能加 1 張，請分開上傳或只留需要的頁', DOC_INPUT)
            check(count(page) == '4/5 張' and len(mock.apv_state['files']) == up, '★已 4 張＋3 頁 → 整份不加入（%s）' % count(page))

            open_type(page, base, 'unitpay')
            pick_bad(page, file_('six.pdf', fixture('invoice-6p.pdf')), '這份 PDF 有 6 頁，這裡最多還能加 5 張', DOC_INPUT)
            check(count(page) == '0/5 張' and len(mock.apv_state['files']) == up, '★6 頁、上限 5 → 整份不加入、沒有上傳')

            # 打不開的
            pick_bad(page, file_('locked.pdf', fixture('locked.pdf'), 'application/pdf'), BAD_PDF, DOC_INPUT)
            check(True, '★有密碼的 PDF → 打不開訊息')
            pick_bad(page, file_('junk.pdf', b'this is not a pdf' * 100, 'application/pdf'), BAD_PDF, DOC_INPUT)
            check(True, '★亂碼改名 .pdf → 打不開訊息')
            pick_bad(page, file_('broken.pdf', b'%PDF-1.7\n' + b'garbage' * 200), BAD_PDF, DOC_INPUT)
            check(True, '檔頭是 PDF 但內容壞掉 → 打不開訊息')
            # 檔頭前面有雜訊的 PDF：靠檔名認出來，三頁都要收（不能只收第一頁）
            pick(page, file_('bom.pdf', b'\xef\xbb\xbf\r\n' + fixture('invoice-3p.pdf'), 'application/pdf'), 3, DOC_INPUT)
            check(True, '檔頭前有雜訊的 3 頁 PDF → 3 張')
            open_type(page, base, 'advance')
            open_type(page, base, 'unitpay')

            # 中文字型沒內嵌：靠本站的 cmaps，字不能整片消失
            pick(page, file_('cjk.pdf', fixture('cjk-nonembed.pdf')), 1, DOC_INPUT)
            check_pdf_pages(mock, 1, 'cjk')
            check(any('/cmaps/' in x for x in SERVED), '有載入本站的 cmaps：%s' % [x for x in SERVED if '/cmaps/' in x])

            # 兩個入口合併算上限：1（上面的 cjk）＋照片 1＋PDF 3＝5，滿了兩顆按鈕都不再開選檔窗
            pick(page, file_('a.jpg', jpg.getvalue(), 'image/jpeg'), 2)
            pick(page, file_('three.pdf', fixture('invoice-3p.pdf')), 5, DOC_INPUT)
            check(True, '照片（主按鈕）＋3 頁 PDF（第二顆）合併 → 5/5 張')
            for act in ('add', 'add-doc'):
                page.evaluate("() => document.querySelectorAll('.toast-warn').forEach((e) => e.remove())")
                page.click('[data-role="photo-picker"] [data-act="%s"]' % act)
                page.wait_for_selector('.toast-warn:has-text("最多 5 張")')
            check(True, '滿 5 張後兩顆按鈕都提示「最多 5 張」')

            # 某一頁上傳失敗：整份不加入
            open_type(page, base, 'advance')
            open_type(page, base, 'unitpay')
            seen = []
            svc = lambda r: (seen.append(1), r.fulfill(status=200, content_type='application/json', body='{"ok":false,"error":"quota"}') if len(seen) == 2 else r.fallback())
            page.route('**/svc/apv-file-put', svc)
            pick_bad(page, file_('three.pdf', fixture('invoice-3p.pdf')), '今天上傳的照片太多了', DOC_INPUT)
            check(count(page) == '0/5 張', '★第 2 頁傳失敗 → 整份不加入（%s）' % count(page))
            page.unroute('**/svc/apv-file-put')

            # 離職紙本簽名照：上限 2
            open_type(page, base, 'personnel')
            page.check('#f-mode-other')
            page.check('#f-sm-paper')
            pick_bad(page, file_('three.pdf', fixture('invoice-3p.pdf')), '這份 PDF 有 3 頁，這裡最多還能加 2 張', DOC_INPUT)
            check(count(page) == '0/2 張', '紙本簽名照 3 頁 → 不收')

            # ── 格式大小說明 ──
            check_rules(page, base, 1280)
            check_travel(page, base, 1280, mock)
            page.set_viewport_size({'width': 390, 'height': 844})
            check_rules(page, base, 390)
            check_travel(page, base, 390, mock)

            check(not errors, '沒有未接住的錯誤：%s' % errors)
            browser.close()
            for kind in ('chromium', 'webkit'):
                engine_checks(p, kind, base, mock)
            check(not mock.leaked, '沒有流到外面的請求：%s' % mock.leaked)
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
