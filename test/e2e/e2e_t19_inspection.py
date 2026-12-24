#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e ⑲：營運巡檢（modules/inspection）。後端＝本機 Node 把 apps-script/platform 的 .gs 載進 vm（inspect_backend.mjs），
照片路由 /platform/svc/apv-file-put|get 也由它模擬；瀏覽器打正式平台網址的請求一律 route 到它，全部假名、零真實網路。

資料帶入（data-drive-test）：每次執行隨機抽門市、每一題分數（先抽一個「水準中心」再浮動，高中低等級都會出現）、
缺失原因、哪些缺失附照片（照片是隨機色塊 BMP）、加分項、加重扣分；預期分數由本檔照 docs/spec.md §4 公式自己算
（不 import 系統的 scoring.js）。E2E_SEED=<種子> 可重現同一組。

① 小辛辣督導（1280）：選店＋日期 → 四張表逐題評分、寫原因、拍照、加分、加重扣分 → 頁頂即時分數＝預期 → 送出 → 報告分數、缺失數、照片數＝預期、照片看得到。
② 該店店長：清單有這筆、報告與照片看得到、沒有「新增巡檢」；別家店長看不到。
③ 試跑模式（?dryrun=1）：填一題按送出 → 不寫入（清單筆數不變）、草稿還在。
④ 計時同仁：選單沒有營運巡檢；直打網址也進不去。
⑥ 題目設定：墨竹亭預設空白（區經理開不了巡檢）→ 營運部隨機新增分類與題目（含上下移、刪除、權重錯誤擋下、放棄改動）→ 存檔 → 區經理用新題目巡檢，報告分數＝預期。
⑤ 375 寬：填寫頁、報告頁不撐出橫向捲軸。
⑦ 390／375／320 寬 × 標準／特大字：存檔列停在殼的底部四格上面，捲到頂／中／底與鍵盤彈出時每顆鈕都點得到；草稿、下一張、送出照常。
按鈕稽核：巡檢畫面出現過的每一種按鈕（data-act／data-tab／data-open）都要點過，漏了就失敗。
2026-12-22 改外觀：清單改成「點一列開右邊面板、面板按『看完整報告』」，作廢收進面板的「⋯」；題目設定的題目平常只是文字、點一題才變成格子，
上移／下移／刪除與分類上移／下移／刪除收進「⋯」。這支只照新畫面改選擇器與操作步驟，斷言沒有刪、沒有放寬（清單預設只看本月，所以先把月份清空＝全部月份，等同改版前的預設）。
"""
import json
import os
import random
import re
import struct
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ROOT, SHOTS, check, finish, load_backend_urls, start_server, pick_port

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get('E2E_PORT', '8841'))
BACKEND_PORT = pick_port(int(os.environ.get('E2E_BACKEND_PORT', '8842')))
PW = 'fake-staff-pw-1'
HERE = os.path.dirname(os.path.abspath(__file__))
SHOT_DIR = os.environ.get('INSP_SHOTS') or SHOTS
SEED = int(os.environ.get('E2E_SEED') or random.randrange(1, 10**9))
rnd = random.Random(SEED)
print('E2E_SEED=%d' % SEED)

# ── 題庫（資料，不是算式）：從 questions.js 讀 ──
BANK = json.loads(subprocess.check_output(['node', '-e',
    "import('./modules/inspection/questions.js').then(m=>console.log(JSON.stringify({mala:m.defaultForms('mala'),mzt:m.defaultForms('mzt'),bands:m.GRADE_BANDS})))"], cwd=ROOT, text=True))


# ── 獨立算式（照 docs/spec.md §4 與舊站定案）──
def r1(x):
    return int(x * 10 + 0.5) / 10.0 if x >= 0 else -int(-x * 10 + 0.5) / 10.0


def grade(s):
    for b in BANK['bands']:
        if s >= b['min']:
            return b['grade']
    return '未達'


def expect(forms, ans):
    out = {}
    for f in forms:
        cats = []
        for c in f['categories']:
            if c['role'] != 'scored':
                continue
            vals = [ans['scores'][key(f, c, it)] for it in c['items'] if key(f, c, it) in ans['scores']]
            if vals:
                cats.append((c['weight'], sum(vals) / (5.0 * len(vals))))
        bonus = 0
        for c in f['categories']:
            if c['role'] != 'bonus':
                continue
            for it in c['items']:
                k = key(f, c, it)
                if it['type'] == 'bonus' and ans['bonuses'].get(k):
                    bonus += it['points']
                if it['type'] == 'bonus_free':
                    bonus += it['points'] * min(it['max'], len([s for s in ans['free'].get(k, []) if s.strip()]))
        pen = sum(it['points'] for c in f['categories'] if c['role'] == 'penalty' for it in c['items'] if ans['pen'].get(key(f, c, it)))
        score = None
        if cats:
            w = sum(x for x, _ in cats)
            score = sum(x * r for x, r in cats) / w * 100 + bonus
        out[f['id']] = {'score': score, 'pen': pen, 'inop': f['inOperational']}
    ev = [v for v in out.values() if v['inop'] and v['score'] is not None]
    pen = sum(v['pen'] for v in out.values() if v['inop'])
    op = r1(sum(v['score'] for v in ev) / len(ev) - pen) if ev else None
    mg = out['management']['score']
    mg = r1(mg) if mg is not None else None
    return {'op': op, 'opg': grade(op) if op is not None else '未評', 'mg': mg, 'mgg': grade(mg) if mg is not None else '未評'}


def key(f, c, it):
    return '%s.%s.%s' % (f['id'], c['id'], it['n'])


def fmt(n):
    if n is None:
        return '—'
    return ('%.1f' % n).rstrip('0').rstrip('.')


def defects(forms, ans):
    n = 0
    for f in forms:
        for c in f['categories']:
            for it in c['items']:
                k = key(f, c, it)
                if c['role'] == 'scored' and k in ans['scores'] and ans['scores'][k] < 5:
                    n += 1
                if c['role'] == 'penalty' and ans['pen'].get(k):
                    n += 1
    return n


def bmp(path, w, h, color):
    row = bytes(color) * w + b'\x00' * ((4 - (w * 3) % 4) % 4)
    data = row * h
    hdr = b'BM' + struct.pack('<IHHI', 54 + len(data), 0, 0, 54) + struct.pack('<IiiHHIIiiII', 40, w, h, 1, 24, 0, len(data), 2835, 2835, 0, 0)
    with open(path, 'wb') as fh:
        fh.write(hdr + data)


# ── 隨機作答（分層：每張表一個水準中心）──
def make_answers(forms):
    ans = {'scores': {}, 'bonuses': {}, 'free': {}, 'pen': {}, 'reason': {}, 'photo': {}}
    for f in forms:
        center = rnd.choice([5, 4.6, 4, 3.2, 2.5])
        for c in f['categories']:
            for it in c['items']:
                k = key(f, c, it)
                if c['role'] == 'scored':
                    if rnd.random() < 0.1:
                        continue   # 一成不評（不計分）
                    if it['type'] == 'score':
                        v = max(0, min(5, int(round(rnd.gauss(center, 0.9)))))
                    else:
                        v = 0 if rnd.random() < (0.15 if center < 4 else 0.04) else 5
                    ans['scores'][k] = v
                    if v < 5:
                        ans['reason'][k] = rnd.choice(['桌面有油漬', '沒有招呼客人', '冰箱溫度 9 度', '標籤朝內', '醬汁比例偏鹹', '監視器有死角']) + ' #' + str(rnd.randrange(100))
                        if rnd.random() < 0.3:
                            ans['photo'][k] = rnd.randint(1, 2)
                elif c['role'] == 'bonus':
                    if it['type'] == 'bonus' and rnd.random() < 0.3:
                        ans['bonuses'][k] = True
                    if it['type'] == 'bonus_free' and rnd.random() < 0.3:
                        ans['free'][k] = ['主動幫客人叫車 %d' % rnd.randrange(100)][:it['max']]
                elif c['role'] == 'penalty' and rnd.random() < 0.15:
                    ans['pen'][k] = '說明 %d' % rnd.randrange(100)
                    if rnd.random() < 0.3:
                        ans['photo'][k] = 1
    # 每種題型至少出現一次（按鈕稽核要點得到），挑哪一題仍是隨機
    items = [(f, c, it) for f in forms for c in f['categories'] for it in c['items']]
    pick = lambda t: rnd.choice([x for x in items if x[2]['type'] == t])
    if not ans['free']:
        f, c, it = pick('bonus_free'); ans['free'][key(f, c, it)] = ['主動幫客人叫車 %d' % rnd.randrange(100)]
    if not ans['bonuses']:
        f, c, it = pick('bonus'); ans['bonuses'][key(f, c, it)] = True
    if not ans['pen']:
        f, c, it = pick('penalty'); ans['pen'][key(f, c, it)] = '說明 %d' % rnd.randrange(100)
    if not ans['photo']:
        k = next(iter(ans['reason']), None) or next(iter(ans['pen']))
        ans['photo'][k] = 1
    return ans


def make_answers_simple(forms):
    """自訂題庫的隨機作答（同 make_answers，但不強制每種題型都出現）"""
    ans = {'scores': {}, 'bonuses': {}, 'free': {}, 'pen': {}, 'reason': {}, 'photo': {}}
    for f in forms:
        center = rnd.choice([5, 4.2, 3])
        for c in f['categories']:
            for it in c['items']:
                k = key(f, c, it)
                if c['role'] == 'scored':
                    v = max(0, min(5, int(round(rnd.gauss(center, 1))))) if it['type'] == 'score' else rnd.choice([0, 5, 5])
                    ans['scores'][k] = v
                    if v < 5:
                        ans['reason'][k] = '原因 %d' % rnd.randrange(100)
                elif c['role'] == 'penalty' and rnd.random() < 0.5:
                    ans['pen'][k] = '說明 %d' % rnd.randrange(100)
                elif c['role'] == 'bonus' and it['type'] == 'bonus_free' and rnd.random() < 0.6:
                    ans['free'][k] = ['加分事實 %d' % rnd.randrange(100)]
    return ans


def start_backend():
    env = dict(os.environ, PORT=str(BACKEND_PORT))
    proc = subprocess.Popen(['node', os.path.join(HERE, 'inspect_backend.mjs')], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    accounts = None
    deadline = time.time() + 30
    while time.time() < deadline:
        line = proc.stdout.readline()
        if line.startswith('ACCOUNTS '):
            accounts = json.loads(line[len('ACCOUNTS '):])
        if '測試後端 http' in line:
            return proc, accounts
    proc.kill()
    raise SystemExit('營運巡檢測試後端沒有啟動')


def install_routes(context, urls):
    # 做法同 e2e ⑱：平台網址與照片路由轉給本機後端，其他 https 一律擋下並記錄
    real = urls['platform']
    base = real[:-len('/api')]

    def fwd(path):
        def handle(route):
            data = route.request.post_data.encode('utf-8') if route.request.post_data else b''
            r = urllib.request.Request('http://127.0.0.1:%d/platform%s' % (BACKEND_PORT, path), data=data, headers={'Content-Type': 'text/plain'})
            body = urllib.request.urlopen(r, timeout=30).read()
            route.fulfill(status=200, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}, body=body)
        return handle
    leaks = ALL_LEAKS
    ok_urls = {real, base + '/proxy', base + '/svc/apv-file-put', base + '/svc/apv-file-get'}

    def guard(route):
        if route.request.url.split('?')[0].endswith('/svc/ai-help'):   # AI 小幫手（2026-11-02）：殼登入後會問 status；回「關」＝按鈕不出現，不算流出
            return route.fulfill(status=200, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}, body='{"ok":true,"data":{"on":false,"reason":"off","left_today":0}}')
        if route.request.url.split('?')[0] in ok_urls:
            return route.fallback()
        leaks.append(route.request.url)
        return route.abort()
    context.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), guard)   # 本機以外一律先經過這關
    context.route(base + '/proxy', fwd('/proxy'))   # 殼的其他模組（稽核提醒等）打代轉：給本機後端回錯誤，不讓它碰到正式主機
    context.route(real, fwd('/api'))
    context.route(base + '/svc/apv-file-put', fwd('/svc/apv-file-put'))
    context.route(base + '/svc/apv-file-get', fwd('/svc/apv-file-get'))
    return leaks


ALL_LEAKS = []

# 存檔列上每顆按鈕：中心與四邊中點都要點到自己、整顆在視窗內、在底部四格上面
SAVEBAR = """() => {
  const bar = document.querySelector('[data-keep=inspection] .ip-sticky'), tabs = document.querySelector('.m-tabs').getBoundingClientRect();
  const bad = []; let n = 0;
  for (const b of bar.querySelectorAll('button')) {
    n++;
    const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, name = b.textContent.trim();
    const miss = [[cx, cy], [cx, r.top + 2], [cx, r.bottom - 2], [r.left + 2, cy], [r.right - 2, cy]]
      .filter(([x, y]) => { const t = document.elementFromPoint(x, y); return !(t && (t === b || b.contains(t))); });
    if (miss.length) bad.push(name + '（' + miss.length + '/5 點被蓋）');
    if (r.top < 0 || r.bottom > tabs.top + 0.5) bad.push(name + '（' + Math.round(r.top) + '–' + Math.round(r.bottom) + '，四格頂 ' + Math.round(tabs.top) + '）');
  }
  return { bad, n };
}"""

# 捲到底：最後一題整塊在存檔列上面、裡面每個可按／可打字的東西都點得到
LAST_ITEM = """() => {
  const items = document.querySelectorAll('[data-keep=inspection] .ip-item'), last = items[items.length - 1];
  const bar = document.querySelector('[data-keep=inspection] .ip-sticky').getBoundingClientRect();
  const bad = [];
  if (last.getBoundingClientRect().bottom > bar.top + 0.5) bad.push('最後一題壓到存檔列');
  for (const el of last.querySelectorAll('.ip-pt, textarea, input, label.btn')) {
    if (!el.getClientRects().length) continue;
    const r = el.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.bottom - 2);
    if (!(t && (t === el || el.contains(t)))) bad.push((el.textContent.trim() || el.tagName) + ' 被蓋');
  }
  return bad;
}"""

# 打缺失原因時（鍵盤彈出）：備註欄、照片鈕本身點得到
HIT = """(el) => { const r = el.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!(t && (t === el || el.contains(t))); }"""


# 提示訊息與存檔列不重疊（沒有提示訊息＝None）
TOAST_GAP = """() => { const t = document.querySelector('.toast-stack .toast'); if (!t) return null;
  const a = document.querySelector('.toast-stack').getBoundingClientRect(), b = document.querySelector('[data-keep=inspection] .ip-sticky').getBoundingClientRect();
  return { ok: a.bottom <= b.top + 0.5 && a.top >= 0, toast: [Math.round(a.top), Math.round(a.bottom)], barTop: Math.round(b.top) }; }"""


def scroll_to(page, where):
    page.evaluate('(w) => window.scrollTo(0, w === "top" ? 0 : w === "mid" ? Math.round((document.documentElement.scrollHeight - innerHeight) / 2) : 1e7)', where)
    page.wait_for_timeout(150)


def mobile_savebar(browser, urls, base, acc):
    """⑦ 手機（2026-12-23）：存檔列停在殼的底部四格上面，按得到；草稿、送出照常"""
    W = '[data-keep=inspection] '
    for w, h, kb in [(390, 844, 480), (375, 667, 380), (320, 568, 330)]:
        ctx = browser.new_context(viewport={'width': w, 'height': h})
        install_routes(ctx, urls)
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        login(page, base, acc['malaOsv'])
        go(page, base, 'fill')
        page.wait_for_selector(W + '#ip-unit')
        page.select_option(W + '#ip-unit', 'mala-gf')
        no_toast(page); page.locator(W + '[data-act=start]').click()
        page.wait_for_selector(W + '.ip-sticky')
        for fz in (1, 3):
            tag = '⑦ %d×%d %s字' % (w, h, '標準' if fz == 1 else '特大')
            page.set_viewport_size({'width': w, 'height': h})
            page.evaluate('(f) => document.documentElement.setAttribute("data-fz", String(f))', fz)
            page.locator(W + '.ip-tab[data-tab=service]').click()
            page.wait_for_timeout(250)
            # 提示訊息出現時（真的提示：一題都沒評就按送出）也不能擋住存檔鈕
            if fz == 1:
                no_toast(page); page.locator(W + '.ip-sticky [data-act=submit]').evaluate('e => e.click()')   # 只是要叫出提示；真的用手按在下面
                page.wait_for_selector('.toast-stack .toast')
                for where in ('top', 'bot'):
                    scroll_to(page, where)
                    r, g = page.evaluate(SAVEBAR), page.evaluate(TOAST_GAP)
                    check(r['n'] == 2 and not r['bad'] and g and g['ok'], '%s・%s：提示訊息出現時不擋存檔鈕 %s %s' % (tag, where, r['bad'], g))
            # 最後一題可評分的做成缺失 → 長出備註欄與照片鈕（按在視窗正中，不受固定列影響）
            zero = page.locator(W + '.ip-item [data-act=score][data-v="0"]').last
            if 'on' not in (zero.get_attribute('class') or ''):
                zero.evaluate('e => e.scrollIntoView({block: "center"})')
                zero.click()
            page.wait_for_selector(W + 'textarea[data-act=reason]')
            no_toast(page)
            for where, name in (('top', '捲到頂'), ('mid', '捲到中段'), ('bot', '捲到底')):
                scroll_to(page, where)
                r = page.evaluate(SAVEBAR)
                check(r['n'] == 2 and not r['bad'], '%s・%s：存檔列 %d 顆鈕都點得到、在四格上面 %s' % (tag, name, r['n'], r['bad']))
            bad = page.evaluate(LAST_ITEM)
            check(not bad, '%s・捲到底：最後一題沒被存檔列蓋住 %s' % (tag, bad))
            # 鍵盤彈出（可視高度變小）：打缺失原因、照片鈕、存檔鈕都能用
            page.set_viewport_size({'width': w, 'height': kb})
            page.wait_for_timeout(250)
            note = page.locator(W + 'textarea[data-act=reason]').last
            note.evaluate('e => e.scrollIntoView({block: "center"})')
            note.fill('打字中 %d' % fz)
            photo = page.locator(W + '.ip-photos label.btn').last
            ok_note = note.evaluate(HIT)
            photo.evaluate('e => e.scrollIntoView({block: "center"})')
            ok_photo = photo.evaluate(HIT)
            scroll_to(page, 'bot')   # 太矮時存檔列不黏，捲到底就按得到
            r = page.evaluate(SAVEBAR)
            check(not r['bad'] and ok_note and ok_photo, '%s・鍵盤彈出（高 %d）：存檔鈕 %s、備註欄 %s、照片鈕 %s' % (tag, kb, r['bad'], ok_note, ok_photo))
        check(no_hscroll(page), '⑦ %d 寬沒有橫向捲軸' % w)
        page.set_viewport_size({'width': w, 'height': h})
        page.evaluate('document.documentElement.setAttribute("data-fz", "1")')
        # 草稿（邊填邊存，沒有另外的存草稿鈕）
        draft = page.evaluate("() => Object.keys(localStorage).filter((k) => k.endsWith('.insp_draft')).map((k) => localStorage.getItem(k)).join('')")
        check('打字中 3' in draft, '⑦ %d 寬：草稿有存到剛打的缺失原因' % w)
        scroll_to(page, 'mid')
        no_toast(page); page.locator(W + '.ip-sticky [data-tab=environment]').click()
        check(page.locator(W + '.ip-tab.on').get_attribute('data-tab') == 'environment', '⑦ %d 寬：「下一張」按得動' % w)
        # 離開巡檢（模組保留在背景）→ 提示訊息位置回到原本的下方
        toast_css = "() => { const s = document.querySelector('.toast-stack'); return [getComputedStyle(s).bottom, Math.round(s.getBoundingClientRect().top)]; }"
        on_fill = page.evaluate(toast_css)
        page.evaluate("location.hash = '#/apps'")
        page.wait_for_selector('[data-role="m-tile"]', timeout=10000)
        away = page.evaluate(toast_css)
        check(away[0] == '80px' and on_fill[0] != '80px', '⑦ %d 寬：填寫頁提示訊息讓到存檔列上面、離開後回原位 %s → %s' % (w, on_fill, away))
        page.evaluate("location.hash = '#/inspection/fill'")
        page.wait_for_selector(W + '[data-act=go], ' + W + '.ip-sticky', timeout=15000)
        if page.locator(W + '[data-act=go]').count():
            page.locator(W + '[data-act=go]').click()
        page.wait_for_selector(W + '.ip-sticky')
        # 真的送出（假後端）
        scroll_to(page, 'mid')
        no_toast(page); page.locator(W + '.ip-sticky [data-act=submit]').click(); confirm(page)
        page.wait_for_selector(W + '[data-act=back]', timeout=20000)
        check('營運巡檢報告' in page.locator('[data-keep=inspection]').inner_text(), '⑦ %d 寬：按送出成功、看到報告' % w)
        check(not errs, '⑦ %d 寬沒有 JS 錯誤 %s' % (w, errs[:2]))
        ctx.close()
    # 電腦版不受影響：照舊黏在最底、提示訊息照舊在右下
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
    install_routes(ctx, urls)
    page = ctx.new_page()
    login(page, base, acc['malaOsv'])
    go(page, base, 'fill')
    page.wait_for_selector('[data-keep=inspection] #ip-unit')
    page.select_option('[data-keep=inspection] #ip-unit', 'mala-gf')
    no_toast(page); page.locator('[data-keep=inspection] [data-act=start]').click()
    page.wait_for_selector('[data-keep=inspection] .ip-sticky')
    no_toast(page); page.locator('[data-keep=inspection] .ip-sticky [data-act=submit]').click()
    d = page.evaluate("""() => [getComputedStyle(document.querySelector('[data-keep=inspection] .ip-sticky')).bottom,
      getComputedStyle(document.querySelector('.toast-stack')).bottom]""")
    check(d == ['0px', '24px'], '⑦ 1280：存檔列與提示訊息位置照舊 %s' % d)
    ctx.close()

# ── 按鈕稽核 ──
seen, clicked = {}, set()
SKIP = {'act:drop': '捨棄草稿的確認在 cancel 測過同一支 confirm', 'act:setup': '只在沒初始化時出現（node 測試 3a–3d 測過）'}
WORDS = ['桌面乾淨', '招呼客人', '冰箱溫度', '湯頭溫度', '出餐時間', '制服整齊', '收銀正確', '叉燒切片厚度', '麵條口感', '餐具清潔']


def scan(page, where):
    for k in page.eval_on_selector_all('[data-keep=inspection] [data-act], [data-keep=inspection] [data-tab], [data-keep=inspection] [data-open]',
                                       "els=>els.map(e=>e.dataset.act?'act:'+e.dataset.act:(e.dataset.tab?'tab:'+e.dataset.tab:'open'))"):
        seen.setdefault(k, where)


def mark(k):
    clicked.add(k)


def login(page, base, user, q=''):
    page.goto(base + '/index.html' + q)
    page.fill('#login-username', user)
    page.fill('#login-password', PW)
    page.click('[data-role="submit"]')
    page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
    page.wait_for_function("document.querySelectorAll('[data-nav]').length > 3", timeout=15000)


def go(page, base, view, q=''):
    page.goto(base + '/index.html' + q + '#/inspection/' + view)
    page.wait_for_selector('[data-keep=inspection] .ip-wrap', timeout=15000)


def all_months(page):
    """清單預設只看本月；這支測試的巡檢日期在 10 月，先把月份清空＝看全部月份（改版前的預設）"""
    page.wait_for_selector('[data-keep=inspection] [data-role=month]', timeout=15000)
    page.fill('[data-keep=inspection] [data-role=month]', '')
    page.dispatch_event('[data-keep=inspection] [data-role=month]', 'change')


def click_all_months(page):
    """「全部月份」（2026-12-22 新增）：空狀態卡的「看全部月份」連結、月份旁的「全部月份」按鈕各點一次（按鈕稽核）；
    點完月份清空＝全部月份，後端請求跟以前預設相同（month 空）。這裡只多點兩下，其他斷言與步驟不動。"""
    K = '[data-keep=inspection] '

    def settle():
        page.wait_for_timeout(300)
        page.wait_for_function("()=>!document.querySelector('[data-keep=inspection] .ipl-load')", timeout=15000)
    if page.locator(K + '[data-act=empty-all-months]').count():
        page.locator(K + '[data-act=empty-all-months]').click(); mark('act:empty-all-months')
        page.wait_for_function("()=>!document.querySelector('[data-keep=inspection] [data-role=month]').value", timeout=15000)
        settle()
    page.fill(K + '[data-role=month]', '2020-01')
    page.dispatch_event(K + '[data-role=month]', 'change')
    settle()
    page.locator(K + '[data-act=all-months]').click(); mark('act:all-months')
    page.wait_for_function("()=>!document.querySelector('[data-keep=inspection] [data-role=month]').value", timeout=15000)
    settle()
    # 還原成開頁時的預設（本月，台灣時間），後面的步驟照原本的畫面狀態往下走
    import datetime
    now_tw = datetime.datetime.utcnow() + datetime.timedelta(hours=8)
    page.fill(K + '[data-role=month]', now_tw.strftime('%Y-%m'))
    page.dispatch_event(K + '[data-role=month]', 'change')
    settle()


def rows_ready(page):
    all_months(page)
    page.wait_for_selector('[data-keep=inspection] [data-row]', timeout=15000)


def open_report(page, nth=0):
    """點清單第 nth 列 → 右邊面板 → 按「看完整報告」"""
    page.locator('[data-keep=inspection] [data-row]').nth(nth).click()
    page.wait_for_selector('[data-keep=inspection] [data-role=panel][data-open="1"] [data-open]', timeout=15000)
    page.locator('[data-keep=inspection] [data-role=panel] [data-open]').click(); mark('open')


def empty_all(page):
    """清單真的讀完「全部月份」且沒有紀錄（標題剛好是「還沒有巡檢紀錄」，沒有月份字樣；本月的空狀態標題帶「12 月」）"""
    page.wait_for_function("()=>{const h=document.querySelector('[data-keep=inspection] [data-role=empty] h3');return !!h&&h.innerText.trim()==='還沒有巡檢紀錄'}", timeout=15000)


def no_toast(page):
    # 提示訊息會蓋住頁底的送出鈕（登入成功等），等它消失再點
    page.wait_for_function("()=>!document.querySelector('.toast-stack .toast')", timeout=15000)


def confirm(page):
    page.locator('.dialog button', has_text='確定').click()


def no_hscroll(page):
    return page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')


def fill_all(page, forms, ans, tmp):
    root = page.locator('[data-keep=inspection]')
    pcount = 0
    for fi, f in enumerate(forms):
        root.locator('[data-tab=%s].ip-tab' % f['id']).click()
        mark('tab:' + f['id'])
        page.wait_for_selector('[data-keep=inspection] .ip-tab.on[data-tab=%s]' % f['id'])
        scan(page, '填寫・' + f['name'])
        for c in f['categories']:
            for it in c['items']:
                k = key(f, c, it)
                box = root.locator('[data-k="%s"]' % k)
                if k in ans['scores']:
                    box.locator('[data-act=score][data-v="%d"]' % ans['scores'][k]).click()
                    mark('act:score')
                    if k in ans['reason']:
                        box.locator('[data-act=reason]').fill(ans['reason'][k])
                        mark('act:reason')
                elif k in ans['bonuses']:
                    box.locator('[data-act=bonus]').check()
                    mark('act:bonus')
                elif k in ans['free']:
                    for i, s in enumerate(ans['free'][k]):
                        box.locator('[data-act=free][data-i="%d"]' % i).fill(s)
                    mark('act:free')
                elif k in ans['pen']:
                    box.locator('[data-act=pen]').check()
                    box.locator('[data-act=pennote]').fill(ans['pen'][k])
                    mark('act:pen'); mark('act:pennote')
                if k in ans['photo']:
                    paths = []
                    for i in range(ans['photo'][k]):
                        pcount += 1
                        p = os.path.join(tmp, 'p%d.bmp' % pcount)
                        bmp(p, rnd.randint(40, 120), rnd.randint(40, 120), (rnd.randrange(256), rnd.randrange(256), rnd.randrange(256)))
                        paths.append(p)
                    box.locator('[data-act=photo]').set_input_files(paths)
                    page.wait_for_function("([k,n])=>document.querySelectorAll('[data-keep=inspection] [data-k=\"'+k+'\"] .ip-thumb img').length===n && !document.querySelector('[data-keep=inspection] .ip-thumb.busy')", arg=[k, len(paths)], timeout=15000)
                    mark('act:photo')
        if fi == 0:
            scan(page, '填寫・' + f['name'])
    return pcount


def main():
    os.makedirs(SHOT_DIR, exist_ok=True)
    tmp = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'insp-e2e-%d' % SEED)
    os.makedirs(tmp, exist_ok=True)
    proc, acc = start_backend()
    httpd, base = start_server(PORT)
    urls = load_backend_urls()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            store = rnd.choice(['mala-gf', 'mala-mc', 'mala-nc'])
            forms = BANK['mala']
            ans = make_answers(forms)
            exp = expect(forms, ans)
            ndef = defects(forms, ans)
            nphoto = sum(ans['photo'].values())
            print('本次門市 %s、營運 %s（%s）、經營 %s（%s）、缺失 %d、照片 %d' % (store, exp['op'], exp['opg'], exp['mg'], exp['mgg'], ndef, nphoto))

            # ① 督導巡檢
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            leaks = install_routes(ctx, urls)
            page = ctx.new_page()
            errs = []
            page.on('pageerror', lambda e: errs.append(str(e)))
            login(page, base, acc['malaOsv'])
            check(page.locator('[data-nav=inspection]').count() == 1, '① 督導選單有「營運巡檢」')
            check(page.evaluate("(()=>{const n=document.querySelector('[data-nav=inspection]');const d=n&&n.closest('[data-dept]');return d?d.dataset.dept:(n?n.closest('*[data-nav-dept]')?.dataset.navDept||'':'')})()") in ('ops', ''), '① 掛在營運部門底下')
            page.locator('[data-nav=inspection]').first.click()
            page.wait_for_selector('[data-keep=inspection] .ip-wrap')
            page.wait_for_selector('[data-keep=inspection] [data-act=new]', timeout=15000)
            scan(page, '紀錄（空）')
            check('還沒有巡檢紀錄' in page.locator('[data-keep=inspection]').inner_text(), '① 一開始沒有紀錄')
            click_all_months(page)
            page.locator('[data-keep=inspection] [data-act=new-first]').click(); mark('act:new-first')
            page.wait_for_selector('[data-keep=inspection] #ip-unit')
            go(page, base, 'list')
            page.wait_for_selector('[data-keep=inspection] [data-act=new]', timeout=15000)
            page.locator('[data-keep=inspection] [data-act=new]').click(); mark('act:new')
            page.wait_for_selector('[data-keep=inspection] #ip-unit')
            scan(page, '開始')
            page.locator('[data-keep=inspection] [data-act=start]').click(); mark('act:start')
            check(page.locator('.toast-stack').inner_text().find('請先選門市') != -1, '① 沒選門市不能開始')
            opts = page.eval_on_selector_all('[data-keep=inspection] #ip-unit option', 'o=>o.map(x=>x.value).filter(Boolean)')
            check(sorted(opts) == ['mala-gf', 'mala-mc', 'mala-nc'], '① 督導只能選小辛辣三店')
            page.select_option('[data-keep=inspection] #ip-unit', store)
            page.fill('[data-keep=inspection] #ip-date', '2026-10-%02d' % rnd.randint(1, 27))
            page.locator('[data-keep=inspection] [data-act=start]').click()
            page.wait_for_selector('[data-keep=inspection] .ip-tab')
            scan(page, '填寫')
            # 草稿：重新整理後能繼續
            page.locator('[data-keep=inspection] [data-k="service.attitude.1"] [data-act=score][data-v="5"]').click()
            page.reload(); page.wait_for_selector('[data-keep=inspection] [data-act=go]', timeout=15000)
            scan(page, '續填')
            page.locator('[data-keep=inspection] [data-act=go]').click(); mark('act:go')
            page.wait_for_selector('[data-keep=inspection] .ip-tab')
            check(page.locator('[data-keep=inspection] [data-k="service.attitude.1"] .ip-pt.on').inner_text() == '5', '① 重新整理後草稿還在')
            # 再按一次＝取消，讓作答回到隨機資料
            page.locator('[data-keep=inspection] [data-k="service.attitude.1"] [data-act=score][data-v="5"]').click()
            npic = fill_all(page, forms, ans, tmp)
            # 刪一張再補回（測 rmphoto）
            if nphoto:
                k = next(iter(ans['photo']))
                f0 = k.split('.')[0]
                page.locator('[data-keep=inspection] [data-tab=%s].ip-tab' % f0).click()
                box = page.locator('[data-keep=inspection] [data-k="%s"]' % k)
                box.locator('[data-act=rmphoto]').first.click(); mark('act:rmphoto')
                p = os.path.join(tmp, 'again.bmp'); bmp(p, 50, 50, (10, 200, 30))
                box.locator('[data-act=photo]').set_input_files([p])
                page.wait_for_function("([k,n])=>document.querySelectorAll('[data-keep=inspection] [data-k=\"'+k+'\"] .ip-thumb img').length===n && !document.querySelector('[data-keep=inspection] .ip-thumb.busy')", arg=[k, ans['photo'][k]], timeout=15000)
            bar = page.locator('[data-keep=inspection] [data-role=score]').inner_text()
            check(('%s' % fmt(exp['op'])) in bar.split('經營評鑑')[0] and exp['opg'] in bar.split('經營評鑑')[0], '① 頁頂營運總分＝預期 %s %s（畫面：%s）' % (fmt(exp['op']), exp['opg'], bar.replace('\n', ' ')))
            check(fmt(exp['mg']) in bar.split('經營評鑑')[1] and exp['mgg'] in bar.split('經營評鑑')[1], '① 頁頂經營評鑑＝預期 %s %s' % (fmt(exp['mg']), exp['mgg']))
            # 下一張按鈕
            page.locator('[data-keep=inspection] [data-tab=service].ip-tab').click()
            no_toast(page); page.locator('[data-keep=inspection] .ip-sticky [data-tab=environment]').click()
            check(page.locator('[data-keep=inspection] .ip-tab.on').get_attribute('data-tab') == 'environment', '① 「下一張」換到環境表')
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_1_fill.png'), full_page=False)
            # 捨棄草稿：按取消不捨棄
            no_toast(page); page.locator('[data-keep=inspection] [data-act=cancel]').click(); mark('act:cancel')
            page.locator('.dialog button', has_text='取消').click()
            check(page.locator('[data-keep=inspection] .ip-tab').count() == 4, '① 捨棄草稿按取消＝沒捨棄')
            no_toast(page); page.locator('[data-keep=inspection] [data-act=submit]').click(); mark('act:submit')
            dlg = page.locator('.dialog').inner_text()
            check(('營運 %s（%s）' % (fmt(exp['op']), exp['opg'])) in dlg and ('缺失 %d 項' % ndef) in dlg, '① 送出確認框列出分數與缺失數（%s）' % dlg.replace('\n', ' ')[:80])
            confirm(page)
            page.wait_for_selector('[data-keep=inspection] [data-act=back]', timeout=20000)
            rep = page.locator('[data-keep=inspection]').inner_text()
            scan(page, '報告')
            check('營運巡檢報告' in rep and ('%s' % fmt(exp['op'])) in rep, '① 送出後直接看到報告、營運總分＝預期')
            check(('%d 項' % ndef) in rep and ('照片 %d 張' % nphoto) in rep, '① 報告缺失 %d 項、照片 %d 張' % (ndef, nphoto))
            some = next(iter(ans['reason'].values()), None)
            check(some is None or ('原因：' + some) in rep, '① 報告列出缺失原因')
            if nphoto:
                page.wait_for_function("()=>{const im=[...document.querySelectorAll('[data-keep=inspection] .ip-bigphotos img')];return im.length>0&&im.every(i=>i.src.startsWith('data:image'))}", timeout=15000)
            check(page.locator('[data-keep=inspection] .ip-bigphotos img').count() == nphoto, '① 報告裡的照片都讀得出來（%d 張）' % nphoto)
            check(page.locator('[data-keep=inspection] [data-act=void]').count() == 0, '① 督導沒有作廢鈕')
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_2_report.png'), full_page=True)
            page.locator('[data-keep=inspection] [data-act=back]').click(); mark('act:back')
            rows_ready(page)
            scan(page, '紀錄')
            row = page.locator('[data-keep=inspection] tbody tr').first.inner_text()
            check(fmt(exp['op']) in row and str(ndef) in row and '測試小辛辣督導' in row, '① 清單有這筆（分數、缺失、巡檢人）')
            page.locator('[data-keep=inspection] [data-row]').first.click()
            page.wait_for_selector('[data-keep=inspection] [data-role=panel][data-open="1"] [data-role=defect]', timeout=15000)
            scan(page, '紀錄面板（督導）')
            check(('缺失 %d 項' % ndef) in page.locator('[data-keep=inspection] [data-role=panel]').inner_text(), '① 面板列出缺失 %d 項（點了才讀明細）' % ndef)
            check(page.locator('[data-keep=inspection] [data-role=panel] [data-role=dots]').count() == 0, '① 督導的面板沒有「⋯」（沒有作廢權限）')
            page.select_option('[data-keep=inspection] [data-role=unit]', store); mark('sel:unit')
            page.wait_for_selector('[data-keep=inspection] [data-row]')
            page.fill('[data-keep=inspection] [data-role=month]', '2020-01'); page.dispatch_event('[data-keep=inspection] [data-role=month]', 'change')
            page.wait_for_function("()=>document.querySelector('[data-keep=inspection]').innerText.includes('還沒有巡檢紀錄')", timeout=10000)
            check(True, '① 月份篩選 2020-01 → 沒有紀錄')
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_3_list_filter.png'))
            check(not errs, '① 頁面沒有 JS 錯誤 %s' % errs[:2])
            check(not leaks, '① 沒有打到任何真實網路 %s' % leaks[:2])
            ctx.close()

            # ② 店長
            sm_key = {'mala-gf': 'gfSm', 'mala-mc': 'mcSm', 'mala-nc': None}[store]
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            if sm_key:
                login(page, base, acc[sm_key])
                go(page, base, 'list')
                rows_ready(page)
                check(page.locator('[data-keep=inspection] [data-act=new]').count() == 0, '② 店長沒有「新增巡檢」')
                open_report(page)
                page.wait_for_selector('[data-keep=inspection] [data-act=back]')
                if nphoto:
                    page.wait_for_function("()=>[...document.querySelectorAll('[data-keep=inspection] .ip-bigphotos img')].every(i=>i.src.startsWith('data:image'))", timeout=15000)
                check(page.locator('[data-keep=inspection] .ip-bigphotos img').count() == nphoto, '② 店長看得到自己店的報告與照片')
                page.screenshot(path=os.path.join(SHOT_DIR, 't19_4_sm_report.png'), full_page=True)
                other = 'mcSm' if sm_key == 'gfSm' else 'gfSm'
            else:
                other = 'gfSm'
                mark('open')
            ctx.close()
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc[other])
            go(page, base, 'list')
            all_months(page)
            empty_all(page)
            check(True, '② 別家店長看不到這筆')
            ctx.close()

            # ③ 試跑模式
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc['malaOsv'], '?dryrun=1')
            go(page, base, 'fill', '?dryrun=1')
            page.wait_for_selector('[data-keep=inspection] #ip-unit')
            check('試跑模式' in page.locator('[data-keep=inspection]').inner_text(), '③ 試跑模式有提示')
            page.select_option('[data-keep=inspection] #ip-unit', store)
            page.locator('[data-keep=inspection] [data-act=start]').click()
            page.locator('[data-keep=inspection] [data-k="service.attitude.1"] [data-act=score][data-v="2"]').click()
            no_toast(page); page.locator('[data-keep=inspection] [data-act=submit]').click()
            confirm(page)
            page.wait_for_function("()=>document.querySelector('.toast-stack')&&document.querySelector('.toast-stack').innerText.includes('試跑模式')", timeout=10000)
            check(page.locator('[data-keep=inspection] .ip-tab').count() == 4, '③ 試跑送出後還停在填寫頁（草稿還在）')
            go(page, base, 'list', '?dryrun=1')
            rows_ready(page)
            check(page.locator('[data-keep=inspection] tbody tr').count() == 1, '③ 試跑沒有多寫一筆')
            # ⑤ 375 寬
            page.set_viewport_size({'width': 375, 'height': 800})
            go(page, base, 'fill', '?dryrun=1')
            page.wait_for_selector('[data-keep=inspection] [data-act=go]', timeout=15000)
            page.locator('[data-keep=inspection] [data-act=go]').click()
            page.wait_for_selector('[data-keep=inspection] .ip-tab')
            check(no_hscroll(page), '⑤ 375 寬填寫頁沒有橫向捲軸')
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_5_fill_375.png'))
            # 手機捲下去：評分分類列緊接在殼的固定列下面（頂列；剛好兩個分頁時還有上方切換列），不被蓋住、不留空隙
            page.evaluate('window.scrollTo(0, 700)')
            page.wait_for_timeout(200)
            g = page.evaluate("""() => { const t = document.querySelector('[data-keep=inspection] .ip-tabs').getBoundingClientRect(), b = document.querySelector('[data-keep=inspection] .ip-tab').getBoundingClientRect();
              const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
              const n = document.querySelector('[data-role="view-nav"]'), tabs = n.querySelectorAll('.nav-item').length;
              const edge = Math.max(document.querySelector('.m-bar').getBoundingClientRect().bottom, n.getClientRects().length ? n.getBoundingClientRect().bottom : 0);
              return [scrollY, t.top, edge, !!(hit && hit.closest('.ip-tab')), tabs]; }""")
            check(g[0] > 300 and g[2] - 1 <= g[1] <= g[2] + 1 and g[3], '⑤ 375 寬填寫頁捲下去：分類列緊接在固定列下面、點得到 %s' % g)
            page.evaluate('window.scrollTo(0, 0)')
            go(page, base, 'list', '?dryrun=1')
            rows_ready(page)
            check(no_hscroll(page), '⑤ 375 寬清單頁沒有橫向捲軸')
            page.locator('[data-keep=inspection] [data-row]').first.click()
            page.wait_for_selector('[data-keep=inspection] [data-role=panel][data-open="1"] [data-role=defect]', timeout=15000)
            check(no_hscroll(page), '⑤ 375 寬明細面板沒有橫向捲軸')
            page.locator('[data-keep=inspection] [data-role=panel] [data-open]').click()
            page.wait_for_selector('[data-keep=inspection] [data-act=back]')
            check(no_hscroll(page), '⑤ 375 寬報告頁沒有橫向捲軸')
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_6_report_375.png'), full_page=True)
            ctx.close()

            # 營運部：作廢鈕（按取消不作廢）
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc['ops'])
            go(page, base, 'list')
            rows_ready(page)
            page.locator('[data-keep=inspection] [data-row]').first.click()
            page.wait_for_selector('[data-keep=inspection] [data-role=panel][data-open="1"] [data-role=dots]', timeout=15000)
            scan(page, '紀錄面板（營運部）')
            check(page.locator('[data-keep=inspection] [data-role=panel] .ipx-menu').is_hidden(), '作廢收在「⋯」裡（沒按之前看不到）')
            page.locator('[data-keep=inspection] [data-role=panel] [data-role=dots]').click()
            page.locator('[data-keep=inspection] [data-role=panel] [data-act=void]').click(); mark('act:void')
            page.locator('.dialog button', has_text='取消').click()
            page.wait_for_timeout(300)
            check(page.locator('[data-keep=inspection] [data-row]').count() == 1, '作廢按取消＝沒作廢（清單還在）')
            page.locator('[data-keep=inspection] [data-role=panel] [data-role=dots]').click()
            page.locator('[data-keep=inspection] [data-role=panel] [data-act=void]').click()
            confirm(page)
            empty_all(page)
            check(True, '營運部作廢後清單不再列出')
            ctx.close()

            # ⑥ 題目設定（墨竹亭）
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc['mztAm'])
            go(page, base, 'fill')
            page.wait_for_selector('[data-keep=inspection] #ip-unit')
            page.select_option('[data-keep=inspection] #ip-unit', 'mzt-gf')
            no_toast(page); page.locator('[data-keep=inspection] [data-act=start]').click()
            page.wait_for_function("()=>document.querySelector('.toast-stack').innerText.includes('還沒有巡檢題目')", timeout=10000)
            check(page.locator('[data-keep=inspection] .ip-tab').count() == 0, '⑥ 墨竹亭預設空白：區經理開不了巡檢、提示找營運部或總監')
            check(page.evaluate("[...document.querySelectorAll('.view-nav [data-view], [data-view]')].some(e=>e.dataset.view==='bank')") is False, '⑥ 區經理沒有「題目設定」分頁')
            ctx.close()
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc['ops'])
            go(page, base, 'bank')
            page.wait_for_selector('[data-keep=inspection] [data-role=brand]')
            scan(page, '題目設定')
            check(sorted(page.eval_on_selector_all('[data-keep=inspection] [data-role=brand] option', 'o=>o.map(x=>x.value)')) == ['mala', 'mzt', 'yiwu'], '⑥ 營運部可設定三個品牌')
            page.select_option('[data-keep=inspection] [data-role=brand]', 'mala')
            page.wait_for_function("()=>document.querySelector('[data-keep=inspection]').innerText.includes('尚未存過')&&!document.querySelector('[data-keep=inspection]').innerText.includes('共 0 題')", timeout=10000)
            nmala = sum(len(c['items']) for f in BANK['mala'] for c in f['categories'])
            check(('共 %d 題' % nmala) in page.locator('[data-keep=inspection]').inner_text() and '尚未存過' in page.locator('[data-keep=inspection]').inner_text(), '⑥ 小辛辣顯示預設題目（%d 題，尚未存過）' % nmala)
            page.select_option('[data-keep=inspection] [data-role=brand]', 'mzt'); mark('sel:brand')
            page.wait_for_function("()=>document.querySelector('[data-keep=inspection]').innerText.includes('共 0 題')", timeout=10000)
            check(True, '⑥ 墨竹亭題目一開始是 0 題')
            R = page.locator('[data-keep=inspection]')

            def cat_box(i):
                return R.locator('[data-role=cats] > .ip-item').nth(i)

            def open_item(cb, ii):
                """題目平常只是一行字：點一題才變成可以改的格子（textarea、給分方式…）"""
                row = cb.locator('[data-role=item]').nth(ii)
                if row.locator('[data-act=text]').count() == 0:
                    row.click(); mark('act:edit')
                    row.locator('[data-act=text]').wait_for()
                return row

            def item_text(cb, ii):
                row = cb.locator('[data-role=item]').nth(ii)
                if row.locator('[data-act=text]').count():
                    return row.locator('[data-act=text]').input_value()
                return row.locator('.ipb-txt').get_attribute('title')

            def item_menu(cb, ii, act):
                """題目的上移／下移／刪除在每題右邊的「⋯」裡"""
                row = cb.locator('[data-role=item]').nth(ii)
                row.locator('[data-role=dots]').click()
                row.locator('[data-act=%s]' % act).click(); mark('act:' + act)

            def cat_menu(cb, act):
                cb.locator('.ipb-cathd [data-role=dots]').click()
                cb.locator('.ipb-cathd [data-act=%s]' % act).click(); mark('act:' + act)
            # 服務：兩個評分分類，權重隨機拆
            plan_words = []
            ncat = 2
            for ci in range(ncat):
                R.locator('[data-act=addcat][data-role-v=scored]').click(); mark('act:addcat')
            scan(page, '題目設定・服務')
            for ci in range(ncat):
                cb = cat_box(ci)
                cb.locator('[data-act=catname]').fill('分類%d-%d' % (ci + 1, rnd.randrange(100))); mark('act:catname')
                extra = rnd.randint(1, 3)
                for _ in range(extra):
                    cat_box(ci).locator('[data-act=additem]').click(); mark('act:additem')
                for ti in range(cat_box(ci).locator('[data-role=item]').count()):
                    w = rnd.choice(WORDS) + ' %d' % rnd.randrange(1000)
                    open_item(cat_box(ci), ti).locator('[data-act=text]').fill(w); plan_words.append(w)
                mark('act:text')
            scan(page, '題目設定・服務（有題目）')
            # 第一個分類第一題改成「重大缺失」
            open_item(cat_box(0), 0).locator('[data-act=type]').select_option('critical'); mark('act:type')
            cat_box(0).locator('[data-role=item]').first.locator('[data-act=done]').click(); mark('act:done')
            check(cat_box(0).locator('[data-act=text]').count() == 0 and '重大缺失' in cat_box(0).locator('[data-role=item]').first.inner_text(), '⑥ 按「完成」＝收回成一行字，給分方式顯示「重大缺失」')
            # 上下移
            if cat_box(0).locator('[data-act=itemdown]').count() > 1:
                t0 = item_text(cat_box(0), 0)
                item_menu(cat_box(0), 0, 'itemdown')
                check(item_text(cat_box(0), 1) == t0, '⑥ 題目下移')
                item_menu(cat_box(0), 1, 'itemup')
                check(item_text(cat_box(0), 0) == t0, '⑥ 題目上移')
            else:
                mark('act:itemdown'); mark('act:itemup')
            n0 = cat_box(1).locator('[data-act=catname]').input_value()
            cat_menu(cat_box(1), 'catup')
            check(cat_box(0).locator('[data-act=catname]').input_value() == n0, '⑥ 分類上移')
            cat_menu(cat_box(0), 'catdown')
            check(cat_box(1).locator('[data-act=catname]').input_value() == n0, '⑥ 分類下移')
            # 刪一題
            before = cat_box(1).locator('[data-role=item]').count()
            if before > 1:
                gone = item_text(cat_box(1), before - 1)
                item_menu(cat_box(1), before - 1, 'itemdel')
                plan_words.remove(gone)
            else:
                cat_box(1).locator('[data-act=additem]').click(); item_menu(cat_box(1), 1, 'itemdel')
            mark('act:itemdel')
            # 權重：第一個分類拿全部 100%，第二個 0 → 存檔擋下；再改成隨機拆
            no_toast(page); R.locator('[data-act=save]').click(); mark('act:save')
            page.wait_for_function("()=>document.querySelector('.toast-stack').innerText.includes('權重')", timeout=10000)
            check(True, '⑥ 權重加總不是 100% → 存不了')
            w1 = rnd.randint(10, 90)
            R.locator('[data-act=weight][data-ci="0"]').fill(str(w1)); R.locator('[data-act=weight][data-ci="1"]').fill(str(100 - w1)); mark('act:weight')
            check('100%，可以存' in R.locator('[data-role=wsum]').inner_text(), '⑥ 權重合計即時顯示 100%，可以存')
            # 多加一個分類再刪掉（按取消一次、確定一次）
            R.locator('[data-act=addcat][data-role-v=scored]').click()
            cat_menu(R.locator('[data-role=cats] > .ip-item').last, 'catdel')
            page.locator('.dialog button', has_text='取消').click()
            check(R.locator('[data-role=cats] > .ip-item').count() == 3, '⑥ 刪除分類按取消＝沒刪')
            cat_menu(R.locator('[data-role=cats] > .ip-item').last, 'catdel'); confirm(page)
            check(R.locator('[data-role=cats] > .ip-item').count() == 2, '⑥ 刪除分類')
            # 菜色：加重扣分；經營評鑑：一個評分分類＋自由填寫加分
            R.locator('[data-tab=food]').click(); mark('tab:food')
            R.locator('[data-act=addcat][data-role-v=penalty]').click()
            pen_pts = rnd.randint(3, 15)
            open_item(cat_box(0), 0).locator('[data-act=points]').fill(str(pen_pts)); mark('act:points')
            open_item(cat_box(0), 0).locator('[data-act=text]').fill('食材過期 %d' % rnd.randrange(100))
            R.locator('[data-tab=management]').click(); mark('tab:management')
            R.locator('[data-act=addcat][data-role-v=scored]').click()
            open_item(cat_box(0), 0).locator('[data-act=text]').fill('監視器正常 %d' % rnd.randrange(100))
            R.locator('[data-act=addcat][data-role-v=bonus]').click()
            open_item(cat_box(1), 0).locator('[data-act=type]').select_option('bonus_free')
            open_item(cat_box(1), 0).locator('[data-act=max]').fill(str(rnd.randint(1, 3))); mark('act:max')
            open_item(cat_box(1), 0).locator('[data-act=text]').fill('超乎預期的服務')
            R.locator('[data-role=heading]').fill('墨竹亭經營評鑑表'); mark('act:heading')
            scan(page, '題目設定・經營評鑑')
            # 放棄改動：先存一次，再改一字、按放棄，應回到存檔的內容
            no_toast(page); R.locator('[data-act=save]').click()
            page.wait_for_function("()=>document.querySelector('.toast-stack').innerText.includes('題目已存檔')", timeout=10000)
            check('目前版本 mzt-v1' in R.inner_text(), '⑥ 存檔成功（mzt-v1）')
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_7_bank.png'), full_page=True)
            open_item(cat_box(0), 0).locator('[data-act=text]').fill('不要存的字')
            check('有改動還沒存' in R.locator('[data-role=dirty]').inner_text(), '⑥ 改字後工具列顯示「有改動還沒存」')
            no_toast(page); R.locator('[data-act=reload]').click(); mark('act:reload'); confirm(page)
            page.wait_for_selector('[data-keep=inspection] [data-role=brand]')
            page.wait_for_function("()=>!document.querySelector('[data-keep=inspection]').innerText.includes('有改動還沒存')", timeout=10000)
            titles = [t.get_attribute('title') or '' for t in R.locator('.ipb-txt').all()]
            check(len(titles) > 0 and all('不要存的字' not in t for t in titles), '⑥ 放棄改動回到存檔內容')
            ctx.close()
            # 從後端讀回題目（資料，不是算式），隨機作答，區經理巡檢
            tok = json.loads(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:%d/platform/api' % BACKEND_PORT, data=json.dumps({'action': 'login', 'payload': {'username': acc['mztAm'], 'password': PW}}).encode(), headers={'Content-Type': 'text/plain'})).read())['data']['token']
            mforms = json.loads(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:%d/platform/api' % BACKEND_PORT, data=json.dumps({'action': 'inspBankGet', 'token': tok, 'payload': {'brand': 'mzt'}}).encode(), headers={'Content-Type': 'text/plain'})).read())['data']['forms']
            got_words = [it['text'] for f in mforms for c in f['categories'] for it in c['items']]
            check(all(w in got_words for w in plan_words) and len([w for w in got_words if w in plan_words]) == len(plan_words), '⑥ 存進去的題目＝畫面上輸入的（%d 題服務題）' % len(plan_words))
            sc = [c for c in mforms[0]['categories']]
            check(sorted(int(round(c['weight'] * 100)) for c in sc) == sorted([w1, 100 - w1]), '⑥ 權重存成 %d%%／%d%%' % (w1, 100 - w1))
            mans = make_answers_simple(mforms)
            mexp = expect(mforms, mans)
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc['mztAm'])
            go(page, base, 'fill')
            page.wait_for_selector('[data-keep=inspection] #ip-unit')
            page.select_option('[data-keep=inspection] #ip-unit', 'mzt-gf')
            no_toast(page); page.locator('[data-keep=inspection] [data-act=start]').click()
            page.wait_for_selector('[data-keep=inspection] .ip-tab')
            fill_all(page, mforms, mans, tmp)
            no_toast(page); page.locator('[data-keep=inspection] [data-act=submit]').click(); confirm(page)
            page.wait_for_selector('[data-keep=inspection] [data-act=back]', timeout=20000)
            rep = page.locator('[data-keep=inspection]').inner_text()
            check(fmt(mexp['op']) in rep and fmt(mexp['mg']) in rep, '⑥ 墨竹亭巡檢報告分數＝預期（營運 %s %s、經營 %s %s）' % (fmt(mexp['op']), mexp['opg'], fmt(mexp['mg']), mexp['mgg']))
            page.screenshot(path=os.path.join(SHOT_DIR, 't19_8_mzt_report.png'), full_page=True)
            ctx.close()

            # ④ 計時同仁
            ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
            install_routes(ctx, urls)
            page = ctx.new_page()
            login(page, base, acc['gfPt'])
            check(page.locator('[data-nav=inspection]').count() == 0, '④ 計時同仁選單沒有營運巡檢')
            page.goto(base + '/index.html#/inspection/list')
            time.sleep(1.5)
            check(page.locator('[data-keep=inspection] .ip-wrap').count() == 0, '④ 直打網址也進不去')
            ctx.close()

            mobile_savebar(browser, urls, base, acc)
            browser.close()
    finally:
        proc.kill()
        httpd.shutdown()

    check(not ALL_LEAKS, '全程沒有打到任何真實網路（擋下 %d 筆：%s）' % (len(ALL_LEAKS), ALL_LEAKS[:3]))
    missing = sorted(k for k in seen if k not in clicked and k not in SKIP)
    check(not missing, '按鈕稽核：出現過的 %d 種按鈕都點過（漏：%s）' % (len(seen), ', '.join('%s@%s' % (k, seen[k]) for k in missing)))
    print('E2E_SEED=%d' % SEED)
    finish()


if __name__ == '__main__':
    main()
