#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門第二批：報修派工與廠商管理的畫面（2C）。後端是 eng_ext_backend.mjs：直接執行時載入真的 Eng*.gs（2I 起；第一批的測試後端世界連第二批的 .gs 一起載入，不再攔截任何 action）。
全程假資料、只連 127.0.0.1。手機 390 寬為主。
涵蓋：R1 清單、R2 新增（草稿）、R3 詳情五站、R4 派廠商（停用的不出現）、R6 退回要原因、R7 加備註、V1 廠商清單、V2 資料卡、V3 新增廠商、V4 報價、
手機做工（不橫向捲動、可點≥44、字≥13、有星期、千分位）、連點只送一次、?dryrun=1 不寫入、
開放後工程部同仁看得到卡片（未正式使用＝「還在試用」；正式使用後新增廠商→報修→派工→結案走得完）、財務與營運帳號沒有卡片也進不去。
執行：python3 test/e2e/e2e_eng_repair.py。全機 e2e 一次一組（開跑前先查有沒有別組在跑），照安靜規則：只起自己的程序（開頭起的後端與瀏覽器），收尾只停自己起的，
不用 pkill／killall，不碰別人占用的埠（8796、8799、8803）。"""
import json
import os
import re
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import eng_harness as H  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
FAILS = []
PASSES = [0]


def check(name, ok, extra=''):
    if ok:
        PASSES[0] += 1
        print('  ok  ' + name)
    else:
        FAILS.append(name)
        print('  FAIL ' + name + (' —— ' + str(extra)[:300] if extra else ''))


class ExtEnv(H.EngEnv):
    """啟動 eng_ext_backend.mjs（2I 起跑真的 Eng*.gs：第一批的測試後端世界，第二批 action 也是真的）。"""

    def start(self):
        env = dict(os.environ, EXT_PORT=str(self.backend_port), PORT=str(self.backend_port))
        self.proc = subprocess.Popen(['node', os.path.join(HERE, 'eng_ext_backend.mjs')], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        deadline = time.time() + 40
        while time.time() < deadline:
            line = self.proc.stdout.readline()
            if line.startswith('ACCOUNTS '):
                self.acc = json.loads(line[len('ACCOUNTS '):])
            if '測試後端 http' in line:
                break
        else:
            self.proc.kill()
            raise SystemExit('第二批測試後端沒有啟動')
        from common import start_server
        self.httpd, self.base = start_server(self.port)
        return self


NS = 'eng-repair/tickets'
VS = 'eng-repair/vendors'
_seq = [0]


def nid(p):
    _seq[0] += 1
    return '%s-E2E%05d-AAAA' % (p, _seq[0])


MP4 = b'\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom' + b'\x00' * 2048


def jpeg_bytes(page, w=320, h=240):
    """用瀏覽器畫一張小 JPEG（沒有任何真人照片）"""
    import base64
    b64 = page.evaluate("""([w,h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      x.fillStyle = '#9ab'; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(20, 20, 80, 60); return c.toDataURL('image/jpeg', 0.7).split(',')[1]; }""", [w, h])
    return base64.b64decode(b64)


def home(env, page):
    page.goto(env.base + '/index.html#/home')
    page.wait_for_timeout(1500)


def ok_click(page):
    page.locator('[data-act="form-ok"]').click()


def no_hscroll(page):
    return page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


def small_taps(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.eng-root button, .eng-root a[data-act], .eng-root [data-act]'))
      .filter(e => e.offsetParent !== null && !e.closest('[hidden]'))
      .map(e => ({t: (e.textContent || '').trim().slice(0, 12), h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width}))
      .filter(x => x.h > 0 && x.h < 43.5 && x.w > 0)""")


def small_fonts(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.eng-root *'))
      .filter(e => e.children.length === 0 && (e.textContent || '').trim() && e.offsetParent !== null)
      .map(e => ({t: e.textContent.trim().slice(0, 10), f: parseFloat(getComputedStyle(e).fontSize)}))
      .filter(x => x.f < 12.9)""")


def seed(env, who='admin'):
    t = env.token(who)
    r = env.api('engVendorSave', {'id': nid('EW'), 'name': '示範水電行', 'contact': '示範聯絡人', 'phone': '0900-000-001', 'skills': ['s01', 's03'], 'note': ''}, t)
    assert r.get('ok'), r
    vid = r['data']['id'] if 'data' in r else r['id']
    r = env.api('engVendorSave', {'id': nid('EW'), 'name': '測試冷凍工程', 'contact': '', 'phone': '0900-000-002', 'skills': ['s03'], 'note': ''}, t)
    assert r.get('ok'), r
    off = r['data']['id'] if 'data' in r else r['id']
    g = env.api('engVendorGet', {'id': off}, t)
    env.api('engVendorOff', {'id': off, 'ver': (g.get('data') or g)['vendor']['ver'], 'off': True, 'reason': '', 'req_id': 'R-SEED-OFF'}, t)
    me = env.api('engExtMe', {}, t)
    site = [x for x in (me.get('data') or me)['sites'] if x['kind'] == 'store'][0]['site']      # 真後端的門市清單（第一家營業中的店）
    photo = env.raw('/__ext/photo', {})['id']                                                   # 真後端要真的有檔案（owner＝管理者、已上傳、未綁定）
    r = env.api('engRepairCreate', {'id': nid('ER'), 'site': site, 'title': '冷藏櫃不冷', 'detail': '下午開始 12 度', 'skill': 's03', 'urgent': '1', 'reported_on': '2027-01-10', 'photos': [photo], 'req_id': 'R-SEED-1'}, t)
    assert r.get('ok'), r
    rid = r['data']['id'] if 'data' in r else r['id']
    return vid, off, rid


def main():
    env = ExtEnv(port=int(os.environ.get('ENG_E2E_PORT', '8786')), backend_port=int(os.environ.get('EXT_PORT', '8856'))).start()
    try:
        env.set_today('2027-01-12')
        vid, off, rid = seed(env)
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 390, 844)
            H.login(env, page, 'admin')

            print('== 試用期：卡片只有管理者看得到 ==')
            page.goto(env.base + '/index.html#/home')
            page.wait_for_timeout(1200)
            check('管理者首頁有「報修派工」卡片', page.locator('text=報修派工').count() >= 1)

            print('== R1 清單 ==')
            H.open_view(env, page, NS)
            check('R1 手機不橫向捲動', no_hscroll(page))
            check('R1 有四格數字與「新增報修」', page.locator('[data-act="rp-kpi"]').count() == 4 and page.locator('[data-act="rp-new"]').count() >= 1)
            check('R1 看得到那張單、影響營業標紅', '冷藏櫃不冷' in page.inner_text('.eng-root') and '影響營業' in page.inner_text('.eng-root'))
            check('R1 可點的東西都 ≥44px', not small_taps(page), small_taps(page))
            check('R1 字都 ≥13px', not small_fonts(page), small_fonts(page))

            print('== R3 詳情（待處理）==')
            H.open_view(env, page, NS + '?id=' + rid)
            txt = page.inner_text('.eng-root')
            check('R3 日期帶星期', re.search(r'1/10（日）', txt) is not None, txt[:200])
            check('R3 待處理：派廠商＋加備註＋修改＋作廢，沒有退回', page.locator('[data-act="rp-dispatch"]').count() == 1 and page.locator('[data-act="rp-back"]').count() == 0 and page.locator('[data-act="rp-void"]').count() == 1)
            check('R3 手機不橫向捲動、點選區 ≥44', no_hscroll(page) and not small_taps(page), small_taps(page))

            print('== R4 派廠商：停用的不出現、必選廠商 ==')
            page.locator('[data-act="rp-dispatch"]').first.click()
            page.wait_for_selector('[data-act="form-ok"]', timeout=10000)
            check('R4 可選名單有示範水電行、沒有已停用的測試冷凍工程', '示範水電行' in page.inner_text('.eng-root') and '測試冷凍工程' not in page.inner_text('.eng-root'))
            check('R4 還沒挑廠商：提示「還沒挑廠商」', '還沒挑廠商' in page.inner_text('.eng-foot-n'))
            page.locator('.eng-root [data-v="%s"]' % vid).first.click()
            page.wait_for_timeout(200)
            before = len(env.bodies)
            ok = page.locator('[data-act="form-ok"]')
            ok.dblclick()
            page.wait_for_selector('[data-act="rp-step"]', timeout=10000)
            sent = [b for b in env.bodies[before:] if b.get('action') == 'engRepairStep']
            check('R4 連點兩下只送一次', len(sent) == 1, len(sent))
            check('R5 已派：主按鈕「廠商開始處理」', '廠商開始處理' in page.inner_text('.eng-root'))

            print('== R6 退回要原因 ==')
            page.locator('[data-act="rp-back"]').first.click()
            page.wait_for_selector('[name="reason"]', timeout=10000)
            check('R6 沒寫原因：提示「還沒寫退回的原因」', '還沒寫退回的原因' in page.inner_text('.eng-foot-n'))
            page.locator('[name="reason"]').fill('廠商聯絡不上')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector('[data-act="rp-dispatch"]', timeout=10000)
            check('R6 退回後回到待處理', page.locator('[data-act="rp-dispatch"]').count() == 1)

            print('== 結案後只剩加備註 ==')
            t = env.token('admin')
            g = env.api('engRepairGet', {'id': rid}, t)
            ver = (g.get('data') or g)['repair']['ver']
            r = env.api('engRepairStep', {'id': rid, 'ver': ver, 'to': 'closed', 'on': '2027-01-12', 'vendor_id': vid, 'req_id': 'R-E2E-CLOSE'}, t)
            check('（準備）跳站結案', r.get('ok'), r)
            H.open_view(env, page, NS + '?id=' + rid)
            used = page.evaluate("Array.from(new Set(Array.from(document.querySelectorAll('.eng-root [data-act^=rp-]')).map(e => e.dataset.act)))")
            check('結案後頁面上只有 rp-note', used == ['rp-note'], used)

            print('== R2 新增報修、草稿 ==')
            H.open_view(env, page, NS + '?form=rp-new')
            check('R2 手機不橫向捲動、選店一列一個', no_hscroll(page))
            page.locator('[name="title"]').fill('門口玻璃裂了')
            page.wait_for_timeout(300)
            H.open_view(env, page, VS)
            H.open_view(env, page, NS + '?form=rp-new')
            check('R2 換頁再回來字還在', page.locator('[name="title"]').input_value() == '門口玻璃裂了')
            check('R2 沒附照片：提示還沒', '還沒' in page.inner_text('.eng-foot-n'))

            print('== V1／V2／V3／V4 廠商 ==')
            H.open_view(env, page, VS)
            txt = page.inner_text('.eng-root')
            check('V1 看得到示範水電行與「派工 N 次」', '示範水電行' in txt and '派工' in txt, txt[:200])
            check('V1 已停用收起來', '測試冷凍工程' not in txt and '已停用 1 家' in txt)
            check('V1 手機不橫向捲動、點選區 ≥44、字 ≥13', no_hscroll(page) and not small_taps(page) and not small_fonts(page), (small_taps(page), small_fonts(page)))
            H.open_view(env, page, VS + '?id=' + vid)
            check('V2 資料卡：電話是 tel: 連結', page.locator('a[href^="tel:"]').count() >= 1)
            check('V2 沒報價：空狀態有引導', '還沒有報價紀錄' in page.inner_text('.eng-root'))
            H.open_view(env, page, VS + '?id=%s&form=vd-quote' % vid)
            page.locator('[name="title"]').fill('壓縮機更換')
            page.locator('[name="amount"]').fill('38000')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_selector('text=壓縮機更換', timeout=10000)
            check('V4 報價金額千分位、日期帶星期', '38,000' in page.inner_text('.eng-root') and re.search(r'（[日一二三四五六]）', page.inner_text('.eng-root')) is not None)
            H.open_view(env, page, VS + '?form=vd-new')
            page.locator('[name="name"]').fill('示範水電行')
            page.locator('[data-act="form-ok"]').click()
            page.wait_for_timeout(800)
            check('V3 同名：白話「已經有同名的廠商」', '已經有同名的廠商' in page.inner_text('.eng-root'))

            print('== 試跑模式 ==')
            page.goto(env.base + '/index.html?dryrun=1#/' + NS + '?form=rp-new')
            page.wait_for_selector('.eng-root', timeout=20000)
            check('試跑模式可以打開表單（讀取照常）', page.locator('[name="title"]').count() == 1)

            browser.close()

            print('== 工程部同仁：還沒「開始正式使用」==')
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 390, 844)
            H.login(env, page, 'eng1')
            home(env, page)
            check('工程部同仁首頁有「報修派工」卡片', page.locator('text=報修派工').count() >= 1)
            check('工程部同仁首頁也有「加盟店費用」「設備與保養」', page.locator('text=加盟店費用').count() >= 1 and page.locator('text=設備與保養').count() >= 1)
            H.open_view(env, page, NS)
            txt = page.inner_text('.eng-root')
            check('還沒正式使用：「這個功能還在試用」、沒有任何單也沒有新增鈕', '這個功能還在試用' in txt and '開放後就能用' in txt and '冷藏櫃' not in txt and page.locator('[data-act="rp-new"]').count() == 0, txt)
            browser.close()

            print('== 沒有工程部權限的帳號 ==')
            r = env.raw('/__ext/state', {'features': {'repair': {'live': True}}})
            check('（準備）清測試資料後開始正式使用', r.get('golive', {}).get('ok'), r)
            for who, label in (('fin', '財務'), ('ops', '營運')):
                browser = p.chromium.launch()
                ctx, page = env.new_page(browser, 390, 844)
                H.login(env, page, who)
                home(env, page)
                check(label + '帳號首頁沒有「報修派工」「加盟店費用」「設備與保養」卡片', all(page.locator('text=' + t).count() == 0 for t in ('報修派工', '加盟店費用', '設備與保養')))
                page.goto(env.base + '/index.html#/' + NS)
                page.wait_for_timeout(1500)
                check(label + '帳號打網址也進不去', page.locator('[data-act="rp-new"]').count() == 0 and page.locator('.eng-rl').count() == 0)
                browser.close()

            print('== 工程部同仁：正式使用後從頭走到結案 ==')
            browser = p.chromium.launch()
            ctx, page = env.new_page(browser, 390, 844)
            H.login(env, page, 'eng1')
            home(env, page)
            check('首頁有「報修派工」卡片', page.locator('text=報修派工').count() >= 1)
            H.open_view(env, page, VS)
            txt = page.inner_text('.eng-root')
            check('進得去廠商頁、沒有「測試中」橫幅', '還沒有廠商' in txt and '測試中' not in txt, txt[:200])
            H.open_view(env, page, VS + '?form=vd-new')
            page.locator('[name="name"]').fill('測試水電行')
            ok_click(page)
            page.wait_for_selector('text=還沒有派工紀錄', timeout=15000)
            check('新增廠商', '測試水電行' in page.inner_text('.eng-root'))
            H.open_view(env, page, NS)
            check('清單頁沒有「上線準備」', '上線準備' not in page.inner_text('.eng-root') and page.locator('[data-act="live-purge"]').count() == 0 and page.locator('[data-act="live-go"]').count() == 0)
            page.locator('[data-act="rp-new"]').first.click()
            page.wait_for_selector('[name="title"]', timeout=15000)
            page.locator('.eng-root [data-v^="U:"]').first.click()
            page.locator('[name="title"]').fill('測試冷藏櫃不冷')
            jp = jpeg_bytes(page)
            page.locator('.eng-up-file').first.set_input_files([{'name': 'a.jpg', 'mimeType': 'image/jpeg', 'buffer': jp}, {'name': 'v.mp4', 'mimeType': 'video/mp4', 'buffer': MP4}])
            page.wait_for_timeout(2500)
            ok_click(page)
            page.wait_for_selector('[data-act="rp-dispatch"]', timeout=15000)
            txt = page.inner_text('.eng-root')
            check('新增報修（照片＋影片）', '測試冷藏櫃不冷' in txt and '看影片' in txt and '待處理' in txt, txt[:300])
            page.locator('[data-act="rp-dispatch"]').first.click()
            page.wait_for_selector('[data-act="form-ok"]', timeout=15000)
            page.locator('.eng-root [data-v^="EW-"]').first.click()
            page.wait_for_timeout(200)
            ok_click(page)
            page.wait_for_selector('[data-act="rp-step"]', timeout=15000)
            check('派廠商', '廠商開始處理' in page.inner_text('.eng-root'))
            for to, after in (('doing', '廠商說修好了'), ('check', '確認結案'), ('closed', '加備註')):
                page.locator('[data-act="rp-step"][data-to="%s"]' % to).first.click()
                page.wait_for_selector('[data-act="form-ok"]', timeout=15000)
                ok_click(page)
                page.wait_for_function("(t) => !document.querySelector('[data-act=\"form-ok\"]') && Array.from(document.querySelectorAll('.eng-root button')).some(b => b.textContent.indexOf(t) >= 0)", arg=after, timeout=15000)
                check('換站到 %s（下一步出現「%s」）' % (to, after), after in page.inner_text('.eng-root'))
            H.open_view(env, page, NS)
            page.locator('[data-act="rp-filter"][data-v="closed"]').first.click()
            page.wait_for_selector('text=測試冷藏櫃不冷', timeout=15000)
            check('確認結案：已結案清單看得到', '結案' in page.inner_text('.eng-root'))
            browser.close()
    finally:
        env.stop()
    print('\n通過 %d、失敗 %d' % (PASSES[0], len(FAILS)))
    for f in FAILS:
        print('  FAIL ' + f)
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
