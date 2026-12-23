#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""電腦版前後截圖逐像素比對（2026-12-23 手機版改版：「電腦版一個像素都不要變」）。

用法：python3 test/e2e/desktop_pixel_compare.py <舊樹> <新樹> <輸出資料夾> [--only 模組[,模組]]
       [--fz std|xl] [--narrow-modules audit-stock,audit-ops,storeops] [--keep]

兩棵樹各起一個本機靜態伺服器（93xx 埠），同一套假後端（common.py MockBackend＋固定的假資料），
時間固定、動畫關掉、外網全擋、嵌入頁換固定假頁。管理員身分走：
  1280×900：首頁、功能／待處理／我（網址直達）、registry 每個模組的每個 manifest view
  861×900 ：首頁＋三個模組的每個 view（手機版斷點上一格）
有任何差異／截圖不穩定／新版才出現的 console 錯誤／漏出去的請求 → 結束碼 1。
"""
import argparse
import datetime
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import walk_common as W  # noqa: E402

from PIL import Image, ImageChops  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

BOOT_WAIT_MS = 2900
FIXED_NOW = datetime.datetime(2026, 12, 23, 10, 0, 0, tzinfo=datetime.timezone(datetime.timedelta(hours=8)))

NOANIM = """(() => { const add = () => { const s = document.createElement('style');
  s.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';
  (document.head || document.documentElement).appendChild(s); };
  if (document.head) add(); else document.addEventListener('DOMContentLoaded', add); })();"""


def seed_mock(mock):
    """兩邊種一模一樣的假資料，讓清單頁有列可以比（不是空畫面）"""
    mock.att_alerts = W.ATT_ALERTS
    mock.sched_alerts = W.SCHED_ALERTS
    mock.ck_alerts = W.CK_ALERTS
    mock.att_req = {'reqPending': [dict(x) for x in W.ATT_PENDING]}
    mock.staff = [
        {'emp_no': 'DZY001', 'name': '測試店長', 'status': 'active', 'brand': 'mzt', 'unit': 'mzt-gf', 'title': 'sm', 'phone': '0900000001'},
        {'emp_no': 'DZY002', 'name': '測試正職', 'status': 'pending', 'p_brand': 'mzt', 'p_unit': 'mzt-gf', 'p_title': 'pt',
         'claimed_at': '2026-12-20 10:00:00'},
        {'emp_no': 'DZY003', 'name': '測試計時', 'status': 'unclaimed'},
    ]
    mock.contracts['E2E-C001'] = {'contract_id': 'E2E-C001', 'name': '測試住戶', 'room': '二樓單人房', 'bed': '',
                                  'room_bed_display': '二樓單人房', 'rent': 2000, 'term_start': '2026-09-01',
                                  'term_end': '2027-01-31', 'term_no': 1, 'status': '在住', 'terminate_flag': '',
                                  'signed_at': '2026-09-01 10:00', 'md': ''}


class Side:
    def __init__(self, browser, tree, label, width, fz):
        self.label = label
        self.tree = os.path.abspath(tree)
        self.httpd, self.base = W.serve_tree(self.tree)
        self.mock = common.MockBackend(self.base)
        seed_mock(self.mock)
        self.embeds = W.FakeEmbeds('admin')
        self.unknown = []
        self.proxy_404 = set()      # 假後端沒有資料的代轉（那幾頁拍到的是讀取失敗的樣子，新舊相同）
        self.errors = []
        self.ctx = browser.new_context(viewport={'width': width, 'height': 900}, timezone_id='Asia/Taipei',
                                       locale='zh-TW', reduced_motion='reduce', device_scale_factor=1)
        self.ctx.clock.set_fixed_time(FIXED_NOW)
        self.ctx.add_init_script(NOANIM)
        if fz != 1:
            self.ctx.add_init_script("try { localStorage.setItem('dzy.fz', '%d'); } catch (e) {}" % fz)
        self.ctx.route(W.EXTERNAL, self.route)
        self.page = self.ctx.new_page()
        self.page.on('console', lambda m: m.type == 'error' and self.errors.append(W.console_text(m)))
        self.page.on('pageerror', lambda e: self.errors.append('pageerror: %s' % e))
        self.inflight = W.Inflight(self.page)
        self.fz = fz

    def route(self, route):
        req = route.request
        url = req.url
        if W.is_embed_document(req):
            return self.embeds.fulfill(route)
        if req.method == 'OPTIONS':
            return W.json_reply(route, {})
        if '/purchase/api/' in url:
            return W.json_reply(route, W.PURCHASE_COUNTS)
        if '/__gw/' in url:
            return W.json_reply(route, {'ok': True})
        if self.mock.backend_of(url) is None:
            self.unknown.append(url)
            return route.fulfill(status=204, body='')
        if req.method == 'POST':
            try:
                body = json.loads(req.post_data or '{}')
            except ValueError:
                body = {}
            action = body.get('action')
            if url.endswith('/platform/proxy') and body.get('ns') not in W.PROXY_FAKED:
                self.proxy_404.add('%s:%s' % (body.get('ns'), action))
            if action == 'ssoTicket':
                return W.json_reply(route, {'ok': True, 'data': {'ticket': W.FAKE_TICKET}})
        return self.mock._route(route)

    def login(self):
        common.login(self.page, self.base, 'admin')
        W.settle(self.page, self.inflight)
        if self.fz != 1:
            self.set_fz()

    def set_fz(self):
        got = self.page.evaluate("""async (c) => { const m = await import('/platform/font-size.js'); m.choose(c);
            return document.documentElement.getAttribute('data-fz'); }""", self.fz)
        if got != str(self.fz):
            raise SystemExit('字體大小沒設上：要 %d 得到 %s' % (self.fz, got))

    def load(self, hash_):
        """整頁重載到 hash_（先不等；兩邊一起載，計時器同時跑）"""
        pg = self.page
        pg.goto('about:blank')
        pg.goto(self.base + '/index.html' + hash_)
        pg.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)

    def full_shot(self):
        """整頁圖＝視窗大小一格一格往下拍再拼起來。
        不用 full_page=True：headless Chromium 拍整頁時會把視窗瞬間縮成 1×1，跨過 860px 斷點，
        首頁因此整頁重畫（拍到的不是使用者看到的那一頁，861 寬還會每次都不一樣）。"""
        pg = self.page
        total = pg.evaluate('document.documentElement.scrollHeight')
        width, height = pg.viewport_size['width'], pg.viewport_size['height']
        canvas = Image.new('RGB', (width, max(total, height)), (255, 255, 255))
        covered, y = 0, 0
        while True:
            top = pg.evaluate("""(y) => new Promise((ok) => { window.scrollTo(0, y);
                requestAnimationFrame(() => requestAnimationFrame(() => ok(Math.round(window.scrollY)))); })""", y)
            tile = Image.open(io.BytesIO(pg.screenshot(animations='disabled', caret='hide'))).convert('RGB')
            # 只貼還沒拍過的那幾列；每格重疊 200px，黏在頂端的列才不會蓋掉下面的內容
            canvas.paste(tile.crop((0, covered - top, width, height)), (0, covered))
            covered = top + height
            if covered >= total:
                break
            y += height - 200
        pg.evaluate('window.scrollTo(0, 0)')
        return canvas

    def shoot(self):
        """穩定後拍整頁。回 (PIL 圖, 最後網址 hash, 是否穩定)"""
        pg = self.page
        stable = W.settle(pg, self.inflight, quiet_ms=630)
        if self.fz != 1:
            self.set_fz()
            stable = W.settle(pg, self.inflight, quiet_ms=630)
        pg.mouse.move(0, 0)
        prev = None
        for _ in range(5):
            img = self.full_shot()
            if prev is not None and prev.size == img.size and ImageChops.difference(prev, img).getbbox() is None:
                return img, pg.evaluate('location.hash'), stable
            prev = img
            pg.wait_for_timeout(350)
            W.settle(pg, self.inflight)
        return prev, pg.evaluate('location.hash'), False

    def close(self):
        self.ctx.close()
        self.httpd.shutdown()
        self.httpd.server_close()


def diff_images(a, b):
    """回 (差異像素數, 差異圖或 None)。尺寸不同時，多出來的區域全算差異。"""
    w, h = max(a.width, b.width), max(a.height, b.height)
    pa = Image.new('RGB', (w, h), (255, 0, 255))
    pb = Image.new('RGB', (w, h), (0, 255, 0))
    pa.paste(a, (0, 0))
    pb.paste(b, (0, 0))
    r, g, bl = ImageChops.difference(pa, pb).split()
    mask = ImageChops.lighter(ImageChops.lighter(r, g), bl).point(lambda v: 255 if v else 0)
    n = mask.histogram()[255]
    if not n:
        return 0, None
    out = Image.blend(pa, Image.new('RGB', (w, h), (255, 255, 255)), 0.6)
    out.paste(Image.new('RGB', (w, h), (230, 0, 0)), (0, 0), mask)
    return n, out


def manifest_views(page):
    return page.evaluate("""async () => { const r = await import('/platform/registry.js');
      const list = await r.loadManifests(() => true);
      return list.map((m) => ({ id: m.id, views: m.views.map((v) => v.id) })); }""")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('old')
    ap.add_argument('new')
    ap.add_argument('out')
    ap.add_argument('--only', default='', help='只比這些模組（逗號分隔；首頁等殼頁面就不跑）')
    ap.add_argument('--fz', default='std', choices=['std', 'big', 'xl'])
    ap.add_argument('--narrow-modules', default='audit-stock,audit-ops,storeops')
    ap.add_argument('--keep', action='store_true', help='沒差異的截圖也存')
    args = ap.parse_args()
    fz = {'std': 1, 'big': 2, 'xl': 3}[args.fz]
    only = [x for x in args.only.split(',') if x]
    narrow_mods = [x for x in args.narrow_modules.split(',') if x]
    os.makedirs(args.out, exist_ok=True)

    results = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=W.BROWSER_ARGS + W.PIXEL_ARGS)
        for width in (1280, 861):
            sides = [Side(browser, args.old, 'old', width, fz), Side(browser, args.new, 'new', width, fz)]
            for s in sides:
                s.login()
            # 兩棵樹的 view 清單取聯集：新版多或少一個分頁也要看得到
            views = {}
            order = []
            for s in sides:
                for m in manifest_views(s.page):
                    if m['id'] not in views:
                        views[m['id']] = []
                        order.append(m['id'])
                    views[m['id']] += [v for v in m['views'] if v not in views[m['id']]]
            if only:
                bad = [x for x in only if x not in views]
                if bad:
                    raise SystemExit('沒有這個模組：%s（有：%s）' % (', '.join(bad), ', '.join(order)))
            targets = []
            if width == 1280:
                if not only:
                    targets += [('home', '#/home'), ('page-apps', '#/apps'), ('page-todo', '#/todo'), ('page-account', '#/account')]
                mods = [m for m in order if not only or m in only]
            else:
                if not only:
                    targets.append(('home', '#/home'))
                mods = [m for m in order if m in narrow_mods and (not only or m in only)]
            for mid in mods:
                targets += [('%s__%s' % (mid, v), '#/%s/%s' % (mid, v)) for v in views[mid]]
            for name, hash_ in targets:
                key = '%d_%s' % (width, name)
                n0 = [len(s.errors) for s in sides]
                for s in sides:
                    s.load(hash_)
                # 直接開在模組頁時，殼 2.5 秒後才在背景補側邊欄數字（shell.js NAV_BADGE_DEFER_MS）：等它跑完再拍
                sides[1].page.wait_for_timeout(BOOT_WAIT_MS)
                shots = [s.shoot() for s in sides]
                errs = [s.errors[i:] for s, i in zip(sides, n0)]
                (a, ha, sa), (b, hb, sb) = shots
                pixels, dimg = diff_images(a, b)
                new_errs = [e for e in errs[1] if e.replace(sides[1].base, '') not in
                            [x.replace(sides[0].base, '') for x in errs[0]]]
                row = {'page': key, 'pixels': pixels, 'stable': bool(sa and sb), 'hash_old': ha, 'hash_new': hb,
                       'size_old': list(a.size), 'size_new': list(b.size), 'errors_old': errs[0], 'errors_new_only': new_errs}
                results.append(row)
                if pixels:
                    dimg.save(os.path.join(args.out, key + '.diff.png'))
                if pixels or args.keep or not row['stable']:
                    a.save(os.path.join(args.out, key + '.old.png'))
                    b.save(os.path.join(args.out, key + '.new.png'))
                flag = 'SAME' if not pixels else 'DIFF'
                extra = ''
                if not row['stable']:
                    extra += ' [截圖不穩定]'
                if ha != hb:
                    extra += ' [網址不同 %s / %s]' % (ha, hb)
                if new_errs:
                    extra += ' [新版才有的 console 錯誤 %d：%s]' % (len(new_errs), new_errs[0][:120])
                print('%s %-44s 差異像素=%d 尺寸=%dx%d%s' % (flag, key, pixels, b.width, b.height, extra), flush=True)
            for s in sides:
                row = {'side': s.label, 'width': width, 'unknown': sorted(set(s.unknown)), 'leaked': s.mock.leaked,
                       'proxy_404': sorted(s.proxy_404)}
                if s.mock.leaked:
                    print('LEAK %s %d：%s' % (s.label, width, s.mock.leaked[:3]))
                results.append(row)
                s.close()
        browser.close()

    pages = [r for r in results if 'page' in r]
    diff = [r for r in pages if r['pixels']]
    unstable = [r for r in pages if not r['stable']]
    newerr = [r for r in pages if r['errors_new_only']]
    moved = [r for r in pages if r['hash_old'] != r['hash_new']]
    leaked = sum(len(r['leaked']) for r in results if 'leaked' in r)
    old_err = sum(len(r['errors_old']) for r in pages)
    summary = ('SUMMARY pages=%d same=%d diff=%d diff_pixels=%d unstable=%d url_differs=%d new_console_errors=%d '
               'old_console_errors=%d leaked=%d' % (len(pages), len(pages) - len(diff), len(diff),
                                                    sum(r['pixels'] for r in diff), len(unstable), len(moved),
                                                    len(newerr), old_err, leaked))
    with open(os.path.join(args.out, 'results.json'), 'w', encoding='utf-8') as f:
        json.dump({'old': os.path.abspath(args.old), 'new': os.path.abspath(args.new), 'fz': args.fz,
                   'summary': summary, 'results': results}, f, ensure_ascii=False, indent=1)
    print(summary)
    sys.exit(1 if (diff or unstable or newerr or moved or leaked or not pages) else 0)


if __name__ == '__main__':
    main()
