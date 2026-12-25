#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""e2e T22：損益試算「本月損益」頁的「當日損益（估）」卡片（2026-12-25，P6）。

後端是本機真的損益後端（pnl_backend.mjs；getMonth 等照舊），getDailyPnl 還沒有後端，所以由 pnl_mock.py 的 mock.daily 指定假回應
（形狀是設計書核心在 8 月測試夾具上算出來的真實輸出）。全部假資料假金鑰，不連任何正式系統。涵蓋：
  ① enabled:true：卡片、上半兩行數字（日期星期照實算）、資料算到哪一天；getMonth 先、getDailyPnl 後
  ② 展開每天：每天一列、沒有營業額那天灰底、負數紅字、最下面「本月至今」、營業額不標估其餘整欄標估
  ③ 展開「怎麼估的」；黃框；已定稿標題；本月還沒有營業額；過去月份不畫
  ④ enabled:false／FORBIDDEN／BAD_INPUT／後端不認得這個動作：整張不畫、沒有任何錯誤訊息、四格摘要與科目表照舊
  ⑤ 存檔後靜默重讀、展開狀態留著
  ⑥ 只能看的人也看得到；手機 375：不破版、日期欄固定、其餘橫向捲動、按鈕夠大
  ⑦ 後端定版後的新規則（2026-12-25）：已定稿月份本月合計＝帳上、每天仍用每天營業額估（每天加總 ≠ 本月合計不報錯）、asof.rev_diff 那一行白話說明、
     POS_MANUAL 的白話說明、核心算不出來（ENGINE_ERROR）
  ⑧ 真後端情境：另起一個開了「當日損益」的真後端，用 posDaily 寫逐日營業額，畫面讀它真的 getDailyPnl 回應（未定稿、定稿＋rev_diff 各一次），
     並逐鍵比對假回應（pnl_mock.py）與真回應的形狀。需要後端含 gas/dailyPnl.js：PNL_AUTO_DIR＝mala-pnl-auto（origin/main 之後）、
     DZY_KIT_DIR＝app.json 列了 dailyPnl.js 的 dzy-minikit（例：同步分支）；後端不認得 getDailyPnl 就印 SKIP 跳過這一段。
環境變數 PNL_AUTO_DIR、DZY_KIT_DIR 指到要測的後端；PNL_SHOTS 指定資料夾就留截圖（P6b-開頭：已定稿桌機、已定稿手機、未定稿桌機）。
"""
import datetime
import json
import math
import os
import re
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, check, finish, start_server, pick_port
import pnl_mock

from playwright.sync_api import sync_playwright

PORT = pick_port(8836)
BPORT = pick_port(18936)
RPORT = pick_port(18956)   # 真後端情境另起的後端（開了「當日損益」）
PUSH_KEY = 'test-push-key-0123456789ABCDEFGH'
K = '[data-keep="pnl"] '
SHOTS = os.environ.get('PNL_SHOTS', '')
WEEK = ['一', '二', '三', '四', '五', '六', '日']
BAD_WORDS = ['錯誤', '沒有權限', '不支援', '失敗', '請稍後', '重新整理', 'BAD_INPUT', 'FORBIDDEN']


def start_backend(port, extra_env=None):
    env = dict(os.environ, PNL_E2E_HQ='1', **(extra_env or {}))
    proc = subprocess.Popen(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pnl_backend.mjs'), str(port)],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    seen = []
    for line in proc.stdout:
        seen.append(line)
        if line.startswith('READY'):
            return proc
    proc.terminate()
    raise SystemExit('損益後端沒有起來：' + ''.join(seen)[-800:])


def main():
    procs = []
    try:
        procs.append(start_backend(BPORT))
        os.environ['PNL_RUNNER'] = 'http://127.0.0.1:%d/pnl/api' % BPORT
        run(procs)
    finally:
        for pr in procs:   # 只停自己起的（pid 是自己 Popen 出來的）
            pr.terminate()
    finish()


def backend(action, payload, level='admin', port=None):
    import urllib.request
    body = {'action': 'dzyProxy', 'key': pnl_mock.KEY, 'level': level, 'account': 'E2EPREP', 'operator': 'prep', 'inner': action, 'payload': payload}
    req = urllib.request.Request('http://127.0.0.1:%d/pnl/api' % (port or BPORT), data=json.dumps(body).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read().decode())


def post_raw(port, body):
    import urllib.request
    req = urllib.request.Request('http://127.0.0.1:%d/pnl/api' % port, data=json.dumps(body).encode(), headers={'Content-Type': 'text/plain'})
    return json.loads(urllib.request.urlopen(req, timeout=60).read().decode())


def fnum(x):
    """跟畫面一樣的整數千分位（四捨五入照 JS：.5 進位；負號用 −）"""
    r = int(math.floor(x + 0.5))
    s = '{:,}'.format(abs(r))
    return ('−' if r < 0 else '') + s


def fsigned(x):
    r = int(math.floor(x + 0.5))
    return '0' if r == 0 else ('－' if r < 0 else '＋') + '{:,}'.format(abs(r))


def squash(t):
    return re.sub(r'\s+', ' ', t).strip()


def run(procs):
    tw = time.gmtime(time.time() + 8 * 3600)
    M = '%04d-%02d' % (tw.tm_year, tw.tm_mon)
    shift = lambda m, d: ('%04d-%02d' % ((int(m[:4]) * 12 + int(m[5:]) - 1 + d) // 12, (int(m[:4]) * 12 + int(m[5:]) - 1 + d) % 12 + 1))
    PREV = shift(M, -1)
    mon = int(M[5:])
    N = pnl_mock.calendar.monthrange(int(M[:4]), mon)[1]
    SHOTDIR = SHOTS

    httpd, base = start_server(PORT)
    mock = MockBackend(base)
    mk = lambda name, perms: {'password': 'e2e-pw', 'perms': perms, 'user': {'id': 'u-' + name, 'name': name, 'role': 'staff', 'node': ''}}
    USERS['pnladm'] = mk('損益管理', ['platform.self', 'pnl.admin'])
    USERS['pnlrd'] = mk('損益檢視', ['platform.self', 'pnl.read'])

    # 準備：光復這個月有一筆填寫（科目表有東西可看）
    r = backend('addEntry', {'entry': {'store_id': 'S01', 'month': M, 'acc_id': 'A023', 'amount': 20000, 'split_months': 1}})
    check(r['ok'], '準備：光復這個月填了總公司帳單')

    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()

            def new_page(user, w=1280, h=900, init=None):
                ctx = browser.new_context(viewport={'width': w, 'height': h}, has_touch=w < 500, is_mobile=w < 500)
                pg = ctx.new_page()
                if init:
                    pg.add_init_script(init)
                pg.on('pageerror', lambda e: errors.append(str(e)))
                mock.install(pg)
                pg.goto(base + '/index.html')
                pg.fill('#login-username', user)
                pg.fill('#login-password', USERS[user]['password'])
                pg.click('[data-role="submit"]')
                pg.wait_for_selector('[data-role="module-card"],[data-role="m-tabs"]', state='attached', timeout=15000)
                return pg

            def settle(pg):
                pg.wait_for_function("() => { const b = document.querySelector('[data-keep=pnl] [data-role=pm-body]'); return b && b.children.length && !b.querySelector('[data-role=pnl-loading]'); }", timeout=20000)
                pg.wait_for_timeout(120)

            def go(pg, store, m=M):
                pg.evaluate("(h) => { location.hash = h; }", '#/pnl/month?store=%s&month=%s' % (store, m))
                pg.wait_for_function("(a) => { const s = document.querySelector('[data-keep=pnl] [data-role=pnl-store]'), m = document.querySelector('[data-keep=pnl] [data-role=pnl-month]'); return s && m && s.value === a[0] && m.value === a[1]; }", arg=[store, m], timeout=20000)
                settle(pg)

            def calls():
                return len(getattr(mock, 'daily_payloads', []))

            def after_daily(pg, before, ms=700):
                """getDailyPnl 已經送出（比 before 多），再多等一下讓回應畫上去"""
                for _ in range(100):
                    if calls() > before:
                        break
                    pg.wait_for_timeout(100)
                pg.wait_for_timeout(ms)

            def fresh(user, spec, store='S01', m=M, w=1280, init=None):
                """開新頁、換好假回應、進本月損益；回 (頁面, 進頁前的呼叫數)"""
                mock.daily = spec
                n0 = calls()
                pg = new_page(user, w, init=init)
                if w < 500:
                    pg.evaluate("() => { location.hash = '#/pnl/month'; }")
                else:
                    pg.click('[data-nav="pnl"]')
                settle(pg)
                go(pg, store, m)
                return pg, n0

            def wide(pg):
                return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")

            def shot(pg, name):
                if SHOTDIR:
                    pg.screenshot(path=os.path.join(SHOTDIR, name + '.png'), full_page=True)

            def shot_top(pg, name):
                """從頁首截到卡片底（截圖給人看卡片用；登入成功的提示先藏起來才不會蓋住卡片）"""
                if not SHOTDIR:
                    return
                pg.add_style_tag(content='.toast,[class*=toast],[data-role=m-tabs]{display:none!important}')
                pg.evaluate('() => window.scrollTo(0, 0)')
                pg.wait_for_timeout(200)
                box = pg.evaluate("() => { const r = document.querySelector('[data-keep=pnl] [data-role=pd-card]').getBoundingClientRect(); return [r.bottom + window.scrollY, document.documentElement.clientWidth]; }")
                pg.screenshot(path=os.path.join(SHOTDIR, name + '.png'), full_page=True, clip={'x': 0, 'y': 0, 'width': box[1], 'height': min(box[0] + 24, 2400)})

            def probe(pg, css):
                """取主題變數算出來的顏色（紅字、灰底）"""
                return pg.evaluate("(c) => { const e = document.createElement('i'); e.style.cssText = c; document.body.appendChild(e); const v = getComputedStyle(e); const r = [v.color, v.backgroundColor]; e.remove(); return r; }", css)

            C = lambda s: K + '[data-role="pd-card"] ' + s
            card = K + '[data-role="pd-card"]'
            pd = pnl_mock.daily_payload(M, 'ok')
            days = pd['days']
            last = days[-1]
            lastdate = datetime.date(int(M[:4]), mon, 23)
            sums = lambda pg: squash(pg.locator(K + '[data-role="pm-sum"]').inner_text())
            tiles = lambda pg: pg.locator(K + '[data-role="pm-sum"] > div').count()
            groups = lambda pg: pg.locator(K + '[data-role="pm-group"]').count()

            # ---------- ① enabled:true ----------
            mock.pnl_calls = []
            pg, n0 = fresh('pnladm', 'ok')
            after_daily(pg, n0)
            pg.wait_for_selector(card, timeout=10000)
            order = [a for a, _ in mock.pnl_calls if a in ('getMonth', 'getDailyPnl')]
            check(order and order[0] == 'getMonth' and 'getDailyPnl' in order and order.index('getMonth') < order.index('getDailyPnl'), 'getMonth 先、getDailyPnl 另外在後面讀：%s' % order[:4])
            check(mock.daily_payloads[-1] == {'store_id': 'S01', 'month': M}, '送的參數只有單位與月份：%s' % mock.daily_payloads[-1])
            check(pg.locator(K + '[data-role="pm-daily-slot"] [data-role="pd-card"]').count() == 1, '卡片在掛載點裡（四格摘要與科目表之間）')
            pos = pg.evaluate("""() => { const r = (s) => document.querySelector('[data-keep=pnl] ' + s).getBoundingClientRect().top;
              return [r('[data-role=pm-sum]'), r('[data-role=pd-card]'), r('[data-role=pm-group]')]; }""")
            check(pos[0] < pos[1] < pos[2], '位置：四格摘要 < 當日損益卡 < 科目表：%s' % pos)
            check(pg.inner_text(C('[data-role="pd-title"]')) == '當日損益（估）', '標題：當日損益（估）')
            check(pg.inner_text(C('[data-role="pd-through"]')) == '資料算到 %d/23' % mon, '右側小字：資料算到 %d/23' % mon)
            wd = WEEK[lastdate.weekday()]
            l1 = squash(pg.inner_text(C('[data-role="pd-latest"]')))
            want1 = '%d/23（%s）營業額%s｜當日損益（估）%s' % (mon, wd, fnum(last['blocks']['營收']), fsigned(last['net_profit']))
            check(l1.replace(' ', '') == want1, '第一行：%s（實際：%s）' % (want1, l1))
            check('（%s）' % wd in l1 and wd == WEEK[datetime.date(int(M[:4]), mon, 23).weekday()], '星期照日期實際算：%d/23 是週%s' % (mon, wd))
            mtd = pd['mtd']
            pct = '%.1f%%' % (math.floor(mtd['net_profit'] / mtd['blocks']['營收'] * 1000 + 0.5) / 10)
            l2 = squash(pg.inner_text(C('[data-role="pd-mtd"]'))).replace('｜ ', '｜')
            want2 = '本月至今 1–23 日：營業額 %s｜損益（估） %s｜淨利率 %s' % (fnum(mtd['blocks']['營收']), fnum(mtd['net_profit']), pct)
            check(l2 == want2, '第二行：%s（實際：%s）' % (want2, l2))
            asof = squash(pg.inner_text(C('[data-role="pd-asof"]')))
            check(asof == '營業額到 %d/23（每天早上 5 點多更新）；現金帳、調撥 14:10 更新；人事依打卡算到 %d/23' % (mon, mon), '資料算到哪一天：%s' % asof)
            check(pg.locator(C('[data-role="pd-days"]')).is_hidden(), '預設收合：每天的表沒有顯示')
            check(pg.locator(C('[data-pd="how"]')).is_hidden(), '「怎麼估的」在展開之後才出現')
            base_sums = sums(pg)
            base_tiles, base_groups = tiles(pg), groups(pg)
            check(base_tiles >= 3 and base_groups >= 1, '原頁正常：四格摘要 %d 格、科目表 %d 組' % (base_tiles, base_groups))
            bad = pg.locator(K + '[data-role="pnl-error"], .toast:not(.toast-ok), .dialog').evaluate_all("els => els.map(e => e.className + ':' + e.textContent.slice(0, 60))")
            check(not bad, '沒有錯誤訊息：%s' % bad)

            # ---------- ② 展開每天 ----------
            pg.click(C('[data-pd="days"]'))
            pg.wait_for_selector(C('[data-role="pd-days"]'), state='visible')
            check(pg.inner_text(C('[data-pd="days"]')) == '收起每天' and pg.get_attribute(C('[data-pd="days"]'), 'aria-expanded') == 'true', '按鈕變「收起每天」、aria-expanded=true')
            check(pg.locator(C('[data-role="pd-row"]')).count() == 23 and pg.locator(C('[data-role="pd-total"]')).count() == 1, '每天一列（23 列）＋本月至今一列')
            heads = [squash(x) for x in pg.locator(C('thead th')).all_inner_texts()]
            check(heads == ['日期', '營業額', '食材包材 估', '人事 估', '可控 估', '不可控 估', '稅＋營業外 估', '當日損益 估'], '欄位：營業額實際不標估、其餘整欄標估：%s' % heads)
            first = [squash(x) for x in pg.locator(C('[data-role="pd-row"]')).first.locator('td').all_inner_texts()]
            d1 = days[0]
            want_first = ['%d/1（%s）' % (mon, WEEK[datetime.date(int(M[:4]), mon, 1).weekday()]), fnum(d1['blocks']['營收']), fnum(d1['blocks']['食材'] + d1['blocks']['包材']), fnum(d1['blocks']['人事']),
                          fnum(d1['blocks']['可控']), fnum(d1['blocks']['不可控']), fsigned(d1['blocks']['營業外收入'] - d1['blocks']['營業稅']), fnum(d1['net_profit'])]
            check(first == want_first, '第一天那列的每一格：%s（實際：%s）' % (want_first, first))
            miss = pg.locator(C('[data-role="pd-row"][data-pos="missing"]'))
            check(miss.count() == 1 and '沒有營業額資料（公休或未採集）' in miss.inner_text() and '%d/6' % mon in miss.inner_text(), '沒有營業額那天一列，寫明「沒有營業額資料（公休或未採集）」')
            danger, bg = probe(pg, 'color:var(--danger);background:var(--bg)')[0], probe(pg, 'color:var(--danger);background:var(--bg)')[1]
            mbg = miss.locator('td').nth(1).evaluate("e => getComputedStyle(e).backgroundColor")
            nbg = pg.locator(C('[data-role="pd-row"]')).first.locator('td').nth(1).evaluate("e => getComputedStyle(e).backgroundColor")
            check(mbg == bg and nbg != bg, '那天是灰底（%s），其他天不是（%s）' % (mbg, nbg))
            # 負數紅字：算出每一格該不該紅，和畫面上 neg 的格子數、顏色對起來
            exp_neg = 0
            for x in days + [{'blocks': mtd['blocks'], 'net_profit': mtd['net_profit'], 'pos': 'ok'}]:
                b = x['blocks']
                vals = [b['人事'], b['可控'], b['不可控'], b['營業外收入'] - b['營業稅'], x['net_profit']]
                if x.get('pos') != 'missing':
                    vals += [b['營收'], b['食材'] + b['包材']]
                exp_neg += sum(1 for v in vals if math.floor(v + 0.5) < 0)
            negs = pg.locator(C('td.neg'))
            colors = set(negs.evaluate_all("els => els.map(e => getComputedStyle(e).color)"))
            check(exp_neg >= 1 and negs.count() == exp_neg, '負數格都標紅：預期 %d 格、畫面 %d 格' % (exp_neg, negs.count()))
            check(colors == {danger}, '紅字是主題的危險色 %s：%s' % (danger, colors))
            nonneg_red = pg.locator(C('td:not(.neg)')).evaluate_all("els => els.filter(e => /^[−－]/.test(e.textContent.trim())).length")
            check(nonneg_red == 0, '沒有負數沒標紅')
            tot = [squash(x) for x in pg.locator(C('[data-role="pd-total"] td')).all_inner_texts()]
            check(tot[0] == '本月至今' and tot[1] == fnum(mtd['blocks']['營收']) and tot[-1] == fnum(mtd['net_profit']), '最下面一列「本月至今」：%s' % tot)
            check(pg.evaluate("() => { const t = document.querySelector('[data-keep=pnl] [data-role=pd-days] tbody'); return t.lastElementChild.dataset.role; }") == 'pd-total', '本月至今在表的最下面')
            check(wide(pg) <= 0, '桌機：沒有橫向捲動（%s）' % wide(pg))

            # ---------- ③ 怎麼估的 ----------
            check(pg.locator(C('[data-pd="how"]')).is_visible() and pg.locator(C('[data-role="pd-how"]')).is_hidden(), '展開後出現「怎麼估的」，預設收合')
            pg.click(C('[data-pd="how"]'))
            pg.wait_for_selector(C('[data-role="pd-how"]'), state='visible')
            how = squash(pg.inner_text(C('[data-role="pd-how"]')))
            SHORT = {'UE 營收': 'Uber Eats', '薪資-正職': '正職薪資', '支援MDSSL收入': '支援小辛辣的收入', '支援DZY收入': '支援鼎兆元的收入'}   # month-lib.js 的簡稱，本月損益表上也是這樣叫
            names = {}
            for it in backend('getSettings', {})['data']['accounts']:
                names[it['acc_id']] = SHORT.get(it['name'], it['name'])
            want = ['按天攤（月額 × 23/%d）' % N, names['A065'], names['A085'], '估算', '%s %s（依 %d 月 44,391 ÷ 31 × 23）' % (names['A066'], fnum(32935.26), int(shift(M, -4)[5:])),
                    '人事', '依打卡工時推估（至 %d/23）：%s' % (mon, names['A031']), '庫存沒調整', '本月期初沒有數字，上月盤點也還沒抓到', '還缺、沒估', names['A050'], names['A051']]
            check(all(w in how for w in want), '「怎麼估的」每一組都有：缺 %s；畫面 %s' % ([w for w in want if w not in how], how))
            check(pg.get_attribute(C('[data-pd="how"]'), 'aria-expanded') == 'true', '「怎麼估的」aria-expanded=true')
            check(pg.locator(C('[data-role="pd-warn"]')).count() == 0, '沒有黃框（沒有 POS_LEDGER_DIFF／DAY_SUM_MISMATCH）')
            man = squash(pg.inner_text(C('[data-role="pd-manual"]'))) if pg.locator(C('[data-role="pd-manual"]')).count() else ''
            check(re.match(r'^這個月帳上的營業額有人工輸入的數字（[^）A]+），「本月損益」和這裡的營業額可能不同', man) is not None, '未定稿＋POS_MANUAL：上半有白話說明（不用展開）：%s' % man)
            check(pg.locator(C('[data-role="pd-revdiff"]')).count() == 0, '未定稿、沒有 rev_diff：沒有那一行')
            shot_top(pg, 'P6b-當日損益-未定稿-桌機-1280')

            # ---------- ⑤ 存檔後靜默重讀 ----------
            n1 = calls()
            pg.fill(K + '[data-cell="A023"]', '21000')
            pg.keyboard.press('Tab')
            for _ in range(100):
                if calls() > n1:
                    break
                pg.wait_for_timeout(100)
            pg.wait_for_timeout(700)
            check(calls() > n1, '存檔之後卡片也重讀一次（%d → %d）' % (n1, calls()))
            check(pg.locator(C('[data-role="pd-days"]')).is_visible() and pg.locator(C('[data-role="pd-how"]')).is_visible() and pg.locator(card).count() == 1,
                  '重讀之後展開狀態還在、卡片只有一張')
            # 換月份再換回來：重新讀
            nn = calls()
            go(pg, 'S01', PREV)
            after_daily(pg, nn)
            nn = calls()
            go(pg, 'S01', M)
            after_daily(pg, nn)
            base_sums = sums(pg)
            pg.wait_for_selector(card)
            check(pg.locator(C('[data-role="pd-days"]')).is_hidden(), '換月份回來：重新讀，預設收合')
            check(pg.locator(card).count() == 1, '換月份回來：卡片一張')

            # ---------- ③b 黃框、已定稿、還沒有營業額、過去的月份 ----------
            pg.context.close()
            pg, n0 = fresh('pnladm', 'warn')
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            warns = [squash(x) for x in pg.locator(C('[data-role="pd-warn"]')).all_inner_texts()]
            check(len(warns) == 2 and names['A002'] in warns[0] and '150,000' in warns[0] and '151,200' in warns[0] and '對不起來' in warns[1], '兩個黃框直接看得到（不用展開）：%s' % warns)
            wbg = pg.locator(C('[data-role="pd-warn"]')).first.evaluate("e => getComputedStyle(e).backgroundColor")
            check(wbg != 'rgba(0, 0, 0, 0)', '黃框有底色：%s' % wbg)
            pg.context.close()

            pg, n0 = fresh('pnladm', 'final')
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check(pg.inner_text(C('[data-role="pd-title"]')) == '當月逐日損益（已定稿，成本為實際）', '已定稿：標題「當月逐日損益（已定稿，成本為實際）」')
            l1 = squash(pg.inner_text(C('[data-role="pd-latest"]')))
            check('當日損益（估）' not in l1 and '當日損益' in l1 and '損益（估）' not in squash(pg.inner_text(C('[data-role="pd-mtd"]'))), '已定稿：不再寫「估」：%s' % l1)
            pg.click(C('[data-pd="days"]'))
            check(pg.locator(C('[data-role="pd-row"]')).count() == N and pg.locator(C('[data-role="pd-row"][data-pos="missing"]')).count() == 0, '已定稿：每天一列（%d 天）' % N)
            heads = [squash(x) for x in pg.locator(C('thead th')).all_inner_texts()]
            check(all('估' not in h for h in heads), '已定稿：欄位不標估：%s' % heads)
            pg.context.close()

            # ---------- ⑦ 已定稿＋rev_diff（後端定版的新規則）：桌機 ----------
            fd = pnl_mock.daily_payload(M, 'final_diff')
            rd = fd['asof']['rev_diff']
            Dd = fd['d']
            want_rd = '每天的營業額加起來是 %s 元，帳上的營業額是 %s 元，相差 %s 元。每天的數字是照每天的營業額估的，加起來不一定等於本月合計。' % (fnum(rd['daily']), fnum(rd['ledger']), fnum(rd['ledger'] - rd['daily']))
            pg, n0 = fresh('pnladm', 'final_diff')
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check(squash(pg.inner_text(C('[data-role="pd-revdiff"]'))) == want_rd, '已定稿＋rev_diff：上半有說明（千分位、差額）：%s' % want_rd)
            check(pg.locator(C('[data-role="pd-revdiff"]')).is_visible() and pg.locator(C('[data-role="pd-days"]')).is_hidden(), 'rev_diff 那一行不用展開就看得到')
            check(not re.search(r'rev_diff|ledger|daily|finalized|mtd', pg.inner_text(card)), '畫面上沒有術語／欄位名')
            l2 = squash(pg.inner_text(C('[data-role="pd-mtd"]'))).replace('｜ ', '｜')
            fm = fd['mtd']
            want2 = '本月至今 1–%d 日：營業額 %s｜損益 %s｜淨利率 %s' % (Dd, fnum(fm['blocks']['營收']), fnum(fm['net_profit']), '%.1f%%' % (math.floor(fm['net_profit'] / fm['blocks']['營收'] * 1000 + 0.5) / 10))
            check(l2 == want2, '已定稿：本月至今用 mtd（帳上定稿的數字，不是每天加總）：%s（實際：%s）' % (want2, l2))
            pg.click(C('[data-pd="days"]'))
            pg.wait_for_selector(C('[data-role="pd-days"]'), state='visible')
            tot = [squash(x) for x in pg.locator(C('[data-role="pd-total"] td')).all_inner_texts()]
            row_sum = sum(x['blocks']['營收'] for x in fd['days'])
            check(tot[1] == fnum(fm['blocks']['營收']) and fnum(row_sum) != tot[1], '最下面「本月至今」＝mtd（%s），與每天加總（%s）不同也沒有任何報錯' % (tot[1], fnum(row_sum)))
            check(pg.locator(C('[data-role="pd-warn"]')).count() == 0 and '對不起來' not in pg.inner_text(card), '畫面沒有自己比對報錯（沒有黃框、沒有「對不起來」）')
            check(pg.locator(C('[data-role="pd-row"]')).count() == Dd, '每天仍是每天自己的數字（%d 列）' % Dd)
            first = [squash(x) for x in pg.locator(C('[data-role="pd-row"]')).first.locator('td').all_inner_texts()]
            check(first[1] == fnum(fd['days'][0]['blocks']['營收']), '第一天的營業額是每天自己的數字：%s' % first[1])
            pg.click(C('[data-pd="how"]'))
            pg.wait_for_selector(C('[data-role="pd-how"]'), state='visible')
            how = squash(pg.inner_text(C('[data-role="pd-how"]')))
            check('已定稿' in how and '加起來不一定等於本月合計' in how and ('營業額只到 %d/%d，成本仍是整月' % (mon, Dd)) in how, '「怎麼估的」已定稿那一組：%s' % how[:160])
            man = squash(pg.inner_text(C('[data-role="pd-manual"]')))
            check('帳上的營業額有人工輸入的數字' in man and '本月合計照帳上的數字' in man, '已定稿＋POS_MANUAL：說法是「本月合計照帳上」：%s' % man)
            check(wide(pg) <= 0, '桌機：沒有橫向捲動')
            pg.click(C('[data-pd="how"]'))
            pg.click(C('[data-pd="days"]'))   # 收合後截圖：上半的說明一眼看得到
            shot_top(pg, 'P6b-當日損益-已定稿-桌機-1280')
            pg.context.close()

            # 手機 375
            pg, n0 = fresh('pnladm', 'final_diff', w=375)
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check(squash(pg.inner_text(C('[data-role="pd-revdiff"]'))) == want_rd, '手機：rev_diff 那一行看得到')
            check(wide(pg) <= 0, '手機 375：已定稿＋rev_diff 沒有橫向捲動（%s）' % wide(pg))
            rr = pg.evaluate("""() => { const e = document.querySelector('[data-keep=pnl] [data-role=pd-revdiff]'), c = document.querySelector('[data-keep=pnl] [data-role=pd-card]');
              const a = e.getBoundingClientRect(), b = c.getBoundingClientRect(); return [a.left >= b.left - 0.5, a.right <= b.right + 0.5, a.right <= document.documentElement.clientWidth + 0.5]; }""")
            check(all(rr), '手機：說明那一行沒有超出卡片或螢幕：%s' % rr)
            shot_top(pg, 'P6b-當日損益-已定稿-手機-375')
            pg.context.close()

            pg, n0 = fresh('pnladm', 'engine_error')
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check('這個月的當日損益暫時算不出來，請通知總部。' in pg.inner_text(card) and pg.locator(C('[data-pd]')).count() == 0, 'ENGINE_ERROR：本月寫白話「暫時算不出來，請通知總部」，沒有碼、沒有按鈕')
            check(not re.search(r'ENGINE_ERROR|formula error', pg.inner_text(card)), 'ENGINE_ERROR：不把碼或後端訊息印出來')
            nn = calls()
            go(pg, 'S01', PREV)
            after_daily(pg, nn)
            check(pg.locator(card).count() == 0, 'ENGINE_ERROR：過去的月份不畫')
            pg.context.close()

            # 不認得的提示碼、不認得的 reason：不顯示、不報錯
            def odd(payload):
                x = pnl_mock.daily_payload(payload.get('month'), 'ok')
                x['notes'] += [{'code': 'FUTURE_CODE_X', 'acc_ids': ['A001']}, {'code': None}, {}]
                return 200, {'ok': True, 'data': x}
            pg, n0 = fresh('pnladm', odd)
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check('FUTURE_CODE_X' not in pg.inner_text(card) and pg.locator(C('[data-role="pd-warn"]')).count() == 0, '不認得的提示碼：不顯示、卡片照畫')
            pg.context.close()
            pg, n0 = fresh('pnladm', lambda payload: (200, {'ok': True, 'data': dict(pnl_mock.daily_payload(payload.get('month'), 'nodata'), reason='SOMETHING_NEW')}))
            after_daily(pg, n0, 900)
            check(pg.locator(card).count() == 0, '不認得的 reason：整張不畫（也不寫「明天早上才會進來」）')
            pg.context.close()

            pg, n0 = fresh('pnladm', 'nodata')
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check('這個月的營業額明天早上才會進來' in pg.inner_text(card) and pg.locator(C('[data-pd]')).count() == 0, '本月還沒有營業額：寫「營業額明天早上才會進來」')
            nn = calls()
            go(pg, 'S01', PREV)
            after_daily(pg, nn)
            check(pg.locator(card).count() == 0, '過去的月份沒有逐日資料：不畫')
            pg.context.close()

            # ---------- ④ 四種「整張不畫」 ----------
            for spec, label in [('off', 'enabled:false'), ('forbidden', 'FORBIDDEN（沒有權限）'), ('bad', 'BAD_INPUT'), (None, '後端不認得這個動作（還沒上線）')]:
                pg, n0 = fresh('pnladm', spec)
                after_daily(pg, n0, 900)
                got = calls() - n0
                check(got >= 1, '%s：確實有去讀 getDailyPnl（%d 次）' % (label, got))
                check(pg.locator(card).count() == 0 and pg.locator(K + '[data-role="pd-host"]:not([hidden])').count() == 0, '%s：整張不畫' % label)
                body = pg.inner_text(K + '[data-role="pm-body"]')
                bad = pg.locator(K + '[data-role="pnl-error"], .toast:not(.toast-ok), .dialog').evaluate_all("els => els.map(e => e.className + ':' + e.textContent.slice(0, 60))")
                check(not [w for w in BAD_WORDS if w in body] and not bad, '%s：頁面沒有任何錯誤訊息：%s %s' % (label, [w for w in BAD_WORDS if w in body], bad))
                check(tiles(pg) == base_tiles and groups(pg) == base_groups, '%s：四格摘要與科目表照舊（%d 格、%d 組）' % (label, tiles(pg), groups(pg)))
                check(sums(pg) == base_sums, '%s：四格摘要的數字與有卡片時一樣' % label)
                check(pg.locator(K + '[data-cell]').count() > 0 and wide(pg) <= 0, '%s：科目表的格子還在、可以填' % label)
                pg.context.close()

            # ---------- ④b 白天更新失敗、getDailyPnl 慢 3 秒 ----------
            pg, n0 = fresh('pnladm', 'fail')
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            asof = squash(pg.inner_text(C('[data-role="pd-asof"]')))
            check('14:10 現金帳、調撥沒拉到，數字停在13:10' in asof, '白天更新失敗：寫「14:10 現金帳、調撥沒拉到，數字停在13:10」：%s' % asof)
            pg.context.close()

            # getDailyPnl 慢 3 秒才回：四格摘要與科目表先出現，3 秒後卡片才畫出。伺服器端在回應前睡 3 秒（會卡住測試這一端），
            # 所以用頁面裡的 MutationObserver 記下各元素第一次出現的時間，事後比對。
            arrivals = []

            def slow(payload):
                arrivals.append(time.time() * 1000)
                time.sleep(3)
                return 200, {'ok': True, 'data': pnl_mock.daily_payload(payload.get('month'), 'ok')}

            watch = ("window.__t = {}; new MutationObserver(() => { [['sum', '[data-role=pm-sum]'], ['grp', '[data-role=pm-group]'], ['card', '[data-role=pd-card]']].forEach((x) => {"
                     " if (!window.__t[x[0]] && document.querySelector('[data-keep=pnl] ' + x[1])) window.__t[x[0]] = Date.now(); }); }).observe(document, { subtree: true, childList: true });")
            pg, n0 = fresh('pnladm', slow, init=watch)
            after_daily(pg, n0, 300)
            pg.wait_for_selector(card, timeout=15000)
            pg.wait_for_timeout(200)
            tt = pg.evaluate("() => window.__t")
            check(bool(arrivals) and tt.get('sum') and tt.get('grp') and tt.get('card'), '慢 3 秒：三樣東西都有出現過：%s' % tt)
            if arrivals and tt.get('sum') and tt.get('grp') and tt.get('card'):
                first = arrivals[0]   # 第一次 getDailyPnl 送到的時間（之後換頁可能再讀一次，那是第二次）
                check(tt['sum'] <= first and tt['grp'] <= first, '慢 3 秒：四格摘要與科目表在 getDailyPnl 送出之前就畫好了（領先 %d ms）' % (first - tt['sum']))
                check(tt['card'] - first >= 2900 and tt['card'] - tt['sum'] >= 2900, '慢 3 秒：卡片在回應之後才出現（比請求晚 %d ms、比四格摘要晚 %d ms）' % (tt['card'] - first, tt['card'] - tt['sum']))
            check(pg.inner_text(C('[data-role="pd-title"]')) == '當日損益（估）' and fnum(last['blocks']['營收']) in pg.inner_text(C('[data-role="pd-latest"]')), '慢 3 秒：卡片內容正確')
            check(tiles(pg) == base_tiles and groups(pg) == base_groups and sums(pg) == base_sums, '慢 3 秒：四格摘要與科目表沒被卡片影響')
            pg.context.close()

            # ---------- ⑥ 只能看的人、手機 ----------
            pg, n0 = fresh('pnlrd', 'ok')
            after_daily(pg, n0)
            check(pg.locator(card).count() == 1, '只能看的人（pnl.read）也看得到這張卡')
            pg.context.close()

            pg, n0 = fresh('pnladm', 'ok', w=375)
            after_daily(pg, n0)
            pg.wait_for_selector(card)
            check(wide(pg) <= 0, '手機 375：卡片收合時沒有橫向捲動（%s）' % wide(pg))
            l1 = squash(pg.inner_text(C('[data-role="pd-latest"]')))
            check(l1.startswith('%d/23（%s）' % (mon, wd)) and fnum(last['blocks']['營收']) in l1 and fsigned(last['net_profit']) in l1, '手機：第一行看得到日期、營業額、當日損益：%s' % l1)
            pg.tap(C('[data-pd="days"]'))
            pg.wait_for_selector(C('[data-role="pd-days"]'), state='visible')
            pg.tap(C('[data-pd="how"]'))
            pg.wait_for_selector(C('[data-role="pd-how"]'), state='visible')
            check(wide(pg) <= 0, '手機 375：展開後整頁沒有橫向捲動（%s）' % wide(pg))
            m = pg.evaluate("""() => { const w = document.querySelector('[data-keep=pnl] [data-role=pd-days]'), c = document.querySelector('[data-keep=pnl] [data-role=pd-card]');
              const td = w.querySelector('tbody td'); return {ws: w.scrollWidth, wc: w.clientWidth, card: c.getBoundingClientRect().right, vw: document.documentElement.clientWidth, pos: getComputedStyle(td).position}; }""")
            check(m['ws'] > m['wc'] and m['card'] <= m['vw'] + 0.5, '手機：表自己橫向捲動（內容 %d > 可見 %d），卡片沒有超出螢幕（%.0f ≤ %d）' % (m['ws'], m['wc'], m['card'], m['vw']))
            check(m['pos'] == 'sticky', '手機：日期欄固定（position:sticky）')
            # 捲到最右邊，日期欄還在可見範圍左邊
            x = pg.evaluate("""() => { const w = document.querySelector('[data-keep=pnl] [data-role=pd-days]'); w.scrollLeft = w.scrollWidth;
              const wr = w.getBoundingClientRect(), tr = w.querySelector('tbody tr:nth-child(10) td').getBoundingClientRect(); return [Math.round(tr.left - wr.left), w.scrollLeft]; }""")
            check(abs(x[0]) <= 2 and x[1] > 0, '手機：捲到最右邊，日期欄還貼在左邊（位移 %s、捲動 %s）' % (x[0], x[1]))
            small = pg.locator(C('button')).evaluate_all("els => els.filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.textContent)")
            check(not small, '手機：按鈕夠高（≥44px）：%s' % small)
            pg.evaluate("() => { document.querySelector('[data-keep=pnl] [data-role=pd-days]').scrollLeft = 0; }")
            pg.wait_for_timeout(100)
            pg.context.close()

            # ---------- ⑧ 真後端：畫面讀真的 getDailyPnl 回應 ----------
            RM = '2026-08'   # 後端夾具月份（光復，假資料）
            real_ok = False
            try:
                procs.append(start_backend(RPORT, {'PNL_E2E_DAILY': '1'}))
                probe = backend('getDailyPnl', {'store_id': 'S01', 'month': RM}, port=RPORT)
                real_ok = bool(probe.get('ok')) and isinstance(probe.get('data'), dict) and probe['data'].get('enabled') is True
                if not real_ok:
                    print('SKIP 真後端情境：這個後端不認得 getDailyPnl 或沒開（PNL_AUTO_DIR／DZY_KIT_DIR 要指到含 gas/dailyPnl.js 的版本）：%s' % json.dumps(probe, ensure_ascii=False)[:200])
            except BaseException as e:   # 起不來也不讓前面的結果作廢
                print('SKIP 真後端情境：後端起不來：%s' % str(e)[:200])
            if real_ok:
                days_in = [{'date': '%s-%02d' % (RM, d), 'channels': {'A001': 9000 + d * 137 % 5000, 'A002': 2500 + d * 31 % 900, 'A003': 400 + d * 17 % 300, 'A005': 1200 + d * 53 % 700}} for d in range(1, 31)]
                r = post_raw(RPORT, {'action': 'posDaily', 'key': PUSH_KEY, 'store_id': 'S01', 'month': RM, 'source': 'e2e假資料', 'days': days_in})
                check(r.get('ok') and r['data']['written'] == 30, '真後端：posDaily 寫入 30 天逐日營業額（假資料）：%s' % r)

                def to_real(payload):
                    return 200, backend('getDailyPnl', payload, port=RPORT)

                def real_data():
                    r2 = backend('getDailyPnl', {'store_id': 'S01', 'month': RM}, port=RPORT)
                    return r2['data']

                def contract(mock_d, real_d, label):
                    check(sorted(mock_d.keys()) == sorted(real_d.keys()), '形狀（%s）頂層鍵：假回應與真回應一致：假－真＝%s、真－假＝%s' % (label, sorted(set(mock_d) - set(real_d)), sorted(set(real_d) - set(mock_d))))
                    check(sorted(mock_d['asof'].keys()) == sorted(real_d['asof'].keys()), '形狀（%s）asof 的鍵一致：假 %s／真 %s' % (label, sorted(mock_d['asof']), sorted(real_d['asof'])))
                    check(sorted(mock_d['mtd'].keys()) == sorted(real_d['mtd'].keys()) and sorted(mock_d['mtd']['blocks'].keys()) == sorted(real_d['mtd']['blocks'].keys()), '形狀（%s）mtd 與各區塊鍵一致' % label)
                    check(sorted(mock_d['days'][0].keys()) == sorted(real_d['days'][0].keys()) and sorted(mock_d['days'][0]['blocks'].keys()) == sorted(real_d['days'][0]['blocks'].keys())
                          and sorted(mock_d['days'][0]['revenue'].keys()) == sorted(real_d['days'][0]['revenue'].keys()), '形狀（%s）每天一筆的鍵（含 blocks、revenue）一致' % label)
                    ik = {tuple(sorted(v.keys())) for v in real_d['items'].values()} | {tuple(sorted(v.keys())) for v in mock_d['items'].values()}
                    check(ik == {('basis', 'kind', 'value')}, '形狀（%s）items 每筆都是 kind／value／basis：%s' % (label, ik))
                    check(set(real_d['items'].keys()) == set(mock_d['items'].keys()), '形狀（%s）items 的科目一致' % label)
                    codes = {n['code'] for n in real_d['notes']}
                    check(codes <= {'POS_MANUAL', 'FINAL_FULL_MONTH_COSTS', 'MISSING', 'INVENTORY_NOT_ADJUSTED', 'POS_LEDGER_DIFF', 'DAY_SUM_MISMATCH', 'NO_REVENUE_RATIO', 'FORMULA_NOT_SCALED'}, '真回應的提示碼畫面都認得：%s' % sorted(codes))

                # --- 未定稿（真資料）---
                rd0 = real_data()
                contract(pnl_mock.daily_payload(RM, 'ok', d=rd0['d']), rd0, '未定稿')
                pg, n0 = fresh('pnladm', to_real, m=RM)
                after_daily(pg, n0)
                pg.wait_for_selector(card, timeout=15000)
                D0 = rd0['d']
                lastd = rd0['days'][-1]
                wdl = WEEK[datetime.date(2026, 8, D0).weekday()]
                l1 = squash(pg.inner_text(C('[data-role="pd-latest"]')))
                check(l1.replace(' ', '') == '8/%d（%s）營業額%s｜當日損益（估）%s' % (D0, wdl, fnum(lastd['blocks']['營收']), fsigned(lastd['net_profit'])), '真後端未定稿：第一行＝真回應最後一天：%s' % l1)
                l2 = squash(pg.inner_text(C('[data-role="pd-mtd"]'))).replace('｜ ', '｜')
                m0 = rd0['mtd']
                check(l2.startswith('本月至今 1–%d 日：營業額 %s｜損益（估） %s' % (D0, fnum(m0['blocks']['營收']), fnum(m0['net_profit']))), '真後端未定稿：第二行＝真回應 mtd：%s' % l2)
                check(pg.inner_text(C('[data-role="pd-title"]')) == '當日損益（估）' and pg.inner_text(C('[data-role="pd-through"]')) == '資料算到 8/%d' % D0, '真後端未定稿：標題與資料算到哪天')
                check(pg.locator(C('[data-role="pd-revdiff"]')).count() == 0, '真後端未定稿：沒有 rev_diff 那一行（後端只在已定稿才帶）')
                has_manual = any(n['code'] == 'POS_MANUAL' for n in rd0['notes'])
                check(pg.locator(C('[data-role="pd-manual"]')).count() == (1 if has_manual else 0), '真後端未定稿：POS_MANUAL（%s）→ 上半%s白話說明' % (has_manual, '有' if has_manual else '沒有'))
                check(pg.locator(C('[data-role="pd-warn"]')).count() == 0, '真後端未定稿：沒有黃框')
                pg.click(C('[data-pd="days"]'))
                pg.wait_for_selector(C('[data-role="pd-days"]'), state='visible')
                check(pg.locator(C('[data-role="pd-row"]')).count() == D0, '真後端未定稿：每天一列（%d 列）' % D0)
                tot = [squash(x) for x in pg.locator(C('[data-role="pd-total"] td')).all_inner_texts()]
                check(tot[1] == fnum(m0['blocks']['營收']) and tot[-1] == fnum(m0['net_profit']), '真後端未定稿：最下面一列＝真回應 mtd：%s' % tot)
                pg.context.close()

                # --- 已定稿（真資料）：定稿後的 getDailyPnl 帶 asof.rev_diff ---
                f = backend('finalize', {'store_id': 'S01', 'month': RM}, port=RPORT)
                check(f.get('ok'), '真後端：把 %s 定稿：%s' % (RM, f))
                rd1 = real_data()
                check(rd1['finalized'] is True and rd1['status'] == '定稿', '真後端：回應 finalized===true')
                rv = rd1['asof'].get('rev_diff')
                check(isinstance(rv, dict) and sorted(rv.keys()) == ['daily', 'ledger'] and abs(rv['daily'] - rv['ledger']) > 1, '真後端：定稿且日營收加總≠帳上營業額 → asof.rev_diff＝{daily, ledger}：%s' % rv)
                contract(pnl_mock.daily_payload(RM, 'final_diff'), rd1, '已定稿')
                rsum = sum(x['blocks']['營收'] for x in rd1['days'])
                check(abs(rsum - rd1['mtd']['blocks']['營收']) > 1, '前提：真回應的每天加總（%s）≠ mtd 的營業額（%s）' % (fnum(rsum), fnum(rd1['mtd']['blocks']['營收'])))
                pg, n0 = fresh('pnladm', to_real, m=RM)
                after_daily(pg, n0)
                pg.wait_for_selector(card, timeout=15000)
                D1 = rd1['d']
                want_rd = '每天的營業額加起來是 %s 元，帳上的營業額是 %s 元，相差 %s 元。每天的數字是照每天的營業額估的，加起來不一定等於本月合計。' % (
                    fnum(rv['daily']), fnum(rv['ledger']), fnum(abs(math.floor(rv['daily'] + 0.5) - math.floor(rv['ledger'] + 0.5))))
                check(squash(pg.inner_text(C('[data-role="pd-revdiff"]'))) == want_rd, '真後端已定稿：rev_diff 說明＝%s' % want_rd)
                check(pg.inner_text(C('[data-role="pd-title"]')) == '當月逐日損益（已定稿，成本為實際）', '真後端已定稿：標題')
                l2 = squash(pg.inner_text(C('[data-role="pd-mtd"]'))).replace('｜ ', '｜')
                m1 = rd1['mtd']
                check(l2.startswith('本月至今 1–%d 日：營業額 %s｜損益 %s' % (D1, fnum(m1['blocks']['營收']), fnum(m1['net_profit']))), '真後端已定稿：本月至今＝真回應 mtd（帳上）：%s' % l2)
                check(pg.locator(C('[data-role="pd-warn"]')).count() == 0, '真後端已定稿：每天加總≠本月合計，畫面沒有報錯（沒有黃框）')
                pg.click(C('[data-pd="days"]'))
                pg.wait_for_selector(C('[data-role="pd-days"]'), state='visible')
                pg.click(C('[data-pd="how"]'))
                pg.wait_for_selector(C('[data-role="pd-how"]'), state='visible')
                how = squash(pg.inner_text(C('[data-role="pd-how"]')))
                check(('營業額只到 8/%d，成本仍是整月' % D1) in how, '真後端已定稿：FINAL_FULL_MONTH_COSTS 有白話：%s' % how[:140])
                tot = [squash(x) for x in pg.locator(C('[data-role="pd-total"] td')).all_inner_texts()]
                check(tot[1] == fnum(m1['blocks']['營收']) and tot[-1] == fnum(m1['net_profit']), '真後端已定稿：最下面一列＝mtd：%s' % tot)
                d1 = [squash(x) for x in pg.locator(C('[data-role="pd-row"]')).first.locator('td').all_inner_texts()]
                check(d1[1] == fnum(rd1['days'][0]['blocks']['營收']) and d1[-1] == fnum(rd1['days'][0]['net_profit']), '真後端已定稿：第一天＝真回應第一天：%s' % d1)
                pg.context.close()

            check(not errors, '沒有程式錯誤：%s' % errors[:3])
            check(not mock.leaked, '沒有送出不該送的欄位：%s' % mock.leaked[:3])
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
