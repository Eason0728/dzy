#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ㊱：表單簽核的上傳（HEIC 轉檔、格式大小說明）。全程 mock 後端、零真實網路。

HEIC 夾具 fixtures/sample.heic：Mac 的 sips 從一張自己畫的直式收據轉的（相機橫拿、EXIF 轉 90 度；紅塊轉正後在右上角）。
截圖存 APV_SHOTS（預設系統暫存資料夾 apv-shots，不進 repo）。
"""
import base64
import io
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from common import FIXTURES, MockBackend, check, finish, login, start_server

from PIL import Image
from playwright.sync_api import sync_playwright

PORT = 8836
SHOT_DIR = os.environ.get('APV_SHOTS') or os.path.join(tempfile.gettempdir(), 'apv-shots')
FILE_INPUT = '[data-role="photo-file"]'
BAD_PHOTO = '照片格式不對，請重新拍一張'
SERVED = []   # 本機伺服器實際被要過的路徑（worker 抓的檔也算在內）
common.NoCacheHandler.log_message = lambda self, *a: SERVED.append(self.path)


def heic_loads():
    return [p for p in SERVED if 'libheif' in p or 'heic-worker' in p]


def jpeg_of(mock, i=-1):
    f = list(mock.apv_state['files'].values())[i]
    raw = base64.b64decode(f['b64'])
    return f['mime'], raw, Image.open(io.BytesIO(raw)).convert('RGB')


def file_(name, buf, mime=''):
    return {'name': name, 'mimeType': mime or 'application/octet-stream', 'buffer': buf}


def pick(page, files, want):
    """選檔並等照片張數變成 want"""
    page.set_input_files(FILE_INPUT, files)
    page.wait_for_function("(n) => document.querySelector('[data-role=\"photo-count\"]').innerText.indexOf(n + '/') === 0", arg=want, timeout=30000)


def pick_bad(page, files, text):
    before = page.locator('[data-role="photo-picker"] img').count()
    page.evaluate("() => document.querySelectorAll('.toast-danger').forEach((e) => e.remove())")
    page.set_input_files(FILE_INPUT, files)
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
        check('最多 %d 張' % n in t and '180KB' in t and 'HEIC' in t and count.endswith('/%d 張' % n),
              '★%d px %s：上限 %d 張（計數 %s）｜%s' % (width, label, n, count, t))
        sw = page.evaluate('document.documentElement.scrollWidth')
        check(sw <= width, '%d px %s：沒有橫向捲軸（%d）' % (width, label, sw))
        page.evaluate("() => document.querySelectorAll('.toast').forEach((e) => e.remove())")
        page.locator('[data-role="photo-picker"]').first.evaluate("e => e.scrollIntoView({block: 'center'})")
        page.screenshot(path=os.path.join(SHOT_DIR, 'rule-%s-%d.png' % (kind, width)))


def main():
    os.makedirs(SHOT_DIR, exist_ok=True)
    httpd, base = start_server(PORT)
    mock = MockBackend(base)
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
            mock.install(page)
            login(page, base, 'admin')
            page.wait_for_selector('[data-role="module-card"][data-module="approvals"]', timeout=10000)
            open_type(page, base, 'advance')

            # ── 平常的 JPG／PNG：不載任何轉檔元件 ──
            pick(page, file_('a.jpg', jpg.getvalue(), 'image/jpeg'), 1)
            pick(page, file_('b.png', png.getvalue(), 'image/png'), 2)
            mime, raw, im = jpeg_of(mock)
            check(mime == 'image/jpeg' and im.size == (600, 800), 'PNG 照舊轉成 JPEG 上傳：%s %s' % (mime, im.size))
            check(not heic_loads(), '★選 JPG／PNG 沒有載入轉檔元件：%s' % heic_loads())
            check(page.get_attribute(FILE_INPUT, 'accept').startswith('image/*,.heic,.heif'), 'accept 明列 .heic／.heif')

            # ── 真的 HEIC（副檔名與 file.type 都不給線索，只靠檔頭）──
            pick(page, file_('IMG_0001', heic), 3)
            mime, raw, im = jpeg_of(mock)
            check(mime == 'image/jpeg' and raw[:3] == b'\xff\xd8\xff', '★HEIC → 上傳的是 JPEG')
            check(len(raw) <= 180 * 1024 and max(im.size) <= 1600, '★HEIC 結果 %d bytes、%s（≤184320、長邊 ≤1600）' % (len(raw), im.size))
            r, g, b = im.getpixel((im.width - 20, 20))
            check(im.height > im.width and r > 150 and g < 90 and b < 90, '方向正確（直式、紅塊在右上角）：%s %s' % (im.size, (r, g, b)))
            check(any('libheif' in x for x in SERVED), '（對照）選 HEIC 之後伺服器才收到元件請求：%s' % heic_loads())
            im.save(os.path.join(SHOT_DIR, 'heic-output.jpg'), 'JPEG', quality=95)

            # 兩張一起選：一張一張轉，都成功
            pick(page, [file_('1.heic', heic), file_('2.HEIC', heic)], 5)
            check(True, '一次選兩張 HEIC 都轉成功（共 5 張）')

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

            # ── 格式大小說明 ──
            check_rules(page, base, 1280)
            page.set_viewport_size({'width': 390, 'height': 844})
            check_rules(page, base, 390)

            check(not errors, '沒有未接住的錯誤：%s' % errors)
            check(not mock.leaked, '沒有流到外面的請求：%s' % mock.leaked)
            browser.close()
    finally:
        httpd.shutdown()
    finish()


if __name__ == '__main__':
    main()
