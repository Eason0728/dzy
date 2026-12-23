#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""年度計畫 e2e／截圖共用：本機測試後端（mktplan_backend.mjs）＋靜態站台＋Playwright 攔截（管理系統打正式平台網址的請求一律轉到本機後端）。
全部假資料、零真實網路；本檔也提供「假計畫內容」產生器與 CSV 組字（匯入用）。
⚠ dzy 是 public repo：活動名、人名一律虛構（前綴「假」），不要放任何真實計畫。"""
import csv
import datetime
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ROOT, load_backend_urls, start_server, pick_port

HERE = os.path.dirname(os.path.abspath(__file__))
PW = 'fake-staff-pw-1'
ADMIN = ('BOSS', 'fake-admin-pw-01')
CORS = {'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}
KINDS = ['event', 'exec', 'collab', 'note']
KIND_ZH = {'event': '檔期／新品', 'exec': '執行細節', 'collab': '聯名進度', 'note': '備註'}


def taipei_now():
    d = datetime.datetime.utcnow() + datetime.timedelta(hours=8)
    return d.year, d.month


class Env:
    """一組測試環境：後端 process、靜態站台、請求紀錄、可注入的失敗"""

    def __init__(self, port=8844, backend_port=8845, no_setup=False):
        self.no_setup = no_setup
        self.backend_port = pick_port(backend_port)
        self.port = port
        self.proc = None
        self.httpd = None
        self.base = ''
        self.acc = {}
        self.urls = load_backend_urls()
        self.leaks = []
        self.calls = []       # 每次打到平台 api 的 action（依序）
        self.fails = []       # [{'action', 'times', 'mode': 'abort'|'error'}]
        self.hits = []        # 最近一次被注入失敗的 action
        self.holds = []       # [{'action', 'times'}]：下一次送出這支 action 時先扣住（不回應），直到 release()
        self.held = []        # 被扣住的請求（放行用的函式）

    # ── 起停 ──
    def start(self):
        env = dict(os.environ, PORT=str(self.backend_port))
        if self.no_setup:
            env['MKTPLAN_NO_SETUP'] = '1'
        self.proc = subprocess.Popen(['node', os.path.join(HERE, 'mktplan_backend.mjs')], env=env,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        deadline = time.time() + 30
        while time.time() < deadline:
            line = self.proc.stdout.readline()
            if line.startswith('ACCOUNTS '):
                self.acc = json.loads(line[len('ACCOUNTS '):])
            if '測試後端 http' in line:
                break
        else:
            self.proc.kill()
            raise SystemExit('年度計畫測試後端沒有啟動')
        self.httpd, self.base = start_server(self.port)
        return self

    def stop(self):
        # 只停自己起的那一個 process（Popen 的 pid）
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except Exception:
                self.proc.kill()
        if self.httpd:
            self.httpd.shutdown()

    # ── 直接打後端（模擬「另一個同事」） ──
    def api(self, action, payload=None, token=''):
        data = json.dumps({'action': action, 'token': token, 'payload': payload or {}}).encode('utf-8')
        r = urllib.request.Request('http://127.0.0.1:%d/platform/api' % self.backend_port, data=data, headers={'Content-Type': 'text/plain'})
        return json.loads(urllib.request.urlopen(r, timeout=30).read())

    def drop_perm_rules(self, perm, ladders):
        """測試專用：把 perm_map 內該權限碼、這幾種階層、部門空白、職稱 * 的規則列真的刪掉（造出少了預設規則的狀況），回刪掉幾列"""
        r = self.api('__testDropPermRules', {'perm': perm, 'ladders': ladders})
        assert r.get('ok'), r
        return r['data']['dropped']

    def token(self, who):
        user, pw = ADMIN if who == 'admin' else (self.acc[who], PW)
        r = self.api('login', {'username': user, 'password': pw})
        assert r.get('ok'), r
        return r['data']['token']

    def cells(self, tok, plan_id):
        r = self.api('mktplanGet', {'plan_id': plan_id}, tok)
        assert r.get('ok'), r
        return {'%d|%s|%d' % (c['month'], c['kind'], c['week']): c for c in r['data']['cells']}

    # ── 瀏覽器攔截 ──
    def fail_next(self, action, times=1, mode='error'):
        self.fails.append({'action': action, 'times': times, 'mode': mode})

    def hold_next(self, action, times=1):
        """下一次打這支 action：請求被扣住、後端也還沒收到，直到 release()。拿來造出「儲存送出了、回應還沒回來」的狀態（不靠 sleep）"""
        self.holds.append({'action': action, 'times': times})

    def wait_held(self, page, n=1, timeout=15):
        """等到有 n 個請求被扣住（用不斷往瀏覽器問一下來讓事件進來；超過時間就報錯，不是固定睡幾秒）"""
        end = time.time() + timeout
        while len(self.held) < n:
            if time.time() > end:
                raise AssertionError('等不到被扣住的請求')
            page.evaluate('()=>0')

    def release(self):
        """放行所有被扣住的請求（照原順序）"""
        pending, self.held = self.held, []
        for go_ in pending:
            go_()

    def install_routes(self, context):
        real = self.urls['platform']
        base = real[:-len('/api')]
        env = self

        def fwd(path, record=False):
            def handle(route):
                body = route.request.post_data or ''
                action = None
                if record:
                    try:
                        action = json.loads(body).get('action')
                    except Exception:
                        action = None
                    env.calls.append(action)
                    for f in env.fails:
                        if f['action'] == action and f['times'] > 0:
                            f['times'] -= 1
                            env.hits.append(action)
                            if f['mode'] == 'abort':
                                return route.abort()
                            return route.fulfill(status=200, headers=CORS, body=json.dumps({'ok': False, 'error': 'busy', 'message': '模擬失敗：系統忙碌'}))
                def forward():
                    r = urllib.request.Request('http://127.0.0.1:%d/platform%s' % (env.backend_port, path), data=body.encode('utf-8'), headers={'Content-Type': 'text/plain'})
                    out = urllib.request.urlopen(r, timeout=30).read()
                    route.fulfill(status=200, headers=CORS, body=out)
                if record:
                    for hd in env.holds:
                        if hd['action'] == action and hd['times'] > 0:
                            hd['times'] -= 1
                            env.held.append(forward)
                            return
                forward()
            return handle

        ok_urls = {real, base + '/proxy', base + '/svc/apv-file-put', base + '/svc/apv-file-get'}

        def guard(route):
            u = route.request.url.split('?')[0]
            if u.endswith('/svc/ai-help'):
                return route.fulfill(status=200, headers=CORS, body='{"ok":true,"data":{"on":false,"reason":"off","left_today":0}}')
            if u in ok_urls:
                return route.fallback()
            env.leaks.append(route.request.url)
            return route.abort()
        context.route(re.compile(r'^https?://(?!127\.0\.0\.1)'), guard)
        context.route(base + '/proxy', fwd('/proxy'))
        context.route(real, fwd('/api', record=True))
        context.route(base + '/svc/apv-file-put', fwd('/svc/apv-file-put'))
        context.route(base + '/svc/apv-file-get', fwd('/svc/apv-file-get'))

    def new_page(self, browser, width=1280, height=900, **kw):
        ctx = browser.new_context(viewport={'width': width, 'height': height}, accept_downloads=True, **kw)
        self.install_routes(ctx)
        page = ctx.new_page()
        page.errors = []
        page.on('pageerror', lambda e: page.errors.append(str(e)))
        return ctx, page


# ── 瀏覽器操作 ──
def login(env, page, who):
    user, pw = ADMIN if who == 'admin' else (env.acc[who], PW)
    page.goto(env.base + '/index.html')
    page.fill('#login-username', user)
    page.fill('#login-password', pw)
    page.click('[data-role="submit"]')
    page.wait_for_selector('[data-role="view-content"]', state='attached', timeout=15000)
    page.wait_for_function("document.querySelectorAll('[data-nav]').length > 3", timeout=15000)


def go(env, page, ready='[data-keep=mktplan] .mp-wrap [data-role=body], [data-keep=mktplan] [data-role=mp-state]'):
    page.goto(env.base + '/index.html#/mktplan/plan')
    page.wait_for_selector('[data-keep=mktplan] .mp-wrap', timeout=15000)
    page.wait_for_selector(ready, timeout=15000)


def wait_loaded(page):
    """計畫讀回來了（全年總覽、電腦細表、手機單月，任一種畫面都算）"""
    page.wait_for_selector('[data-keep=mktplan] .mp-year, [data-keep=mktplan] .mp-tbl, [data-keep=mktplan] .mp-pm', timeout=15000)


def to_month(page):
    """畫面預設是「全年總覽」：要操作格子的測試先按「每月細表」（已經在細表就不按）"""
    if page.locator('[data-keep=mktplan] .mp-year').count():
        page.locator('[data-keep=mktplan] [data-a=v-month]').click()


def wait_table(page):
    """等計畫讀回來，並切到每月細表"""
    wait_loaded(page)
    to_month(page)
    page.wait_for_selector('[data-keep=mktplan] .mp-tbl, [data-keep=mktplan] .mp-pm', timeout=15000)


def cleanup(page, env):
    """共用瀏覽器儲存清乾淨、登出、視窗還原（規定：新 e2e 開頭與結尾都要做）"""
    try:
        page.set_viewport_size({'width': 1280, 'height': 900})
        page.evaluate('()=>{try{localStorage.clear();sessionStorage.clear()}catch(e){}}')
        btn = page.locator('[data-nav="__logout__"]')
        if btn.count():
            btn.first.click()
    except Exception:
        pass


# ── 假資料（全部虛構） ──
THEMES = ['（假）迎春試作月', '（假）櫻花季檔期', '（假）春遊集章月', '（假）新菜上市月', '（假）夏日冰涼月', '（假）暑期親子月',
          '（假）夏末回饋月', '（假）中秋禮盒月', '（假）秋季暖心月', '（假）週年慶預熱', '（假）年終感謝月', '（假）跨年倒數月']


def fake_cells(seed=0):
    """12 個月的假計畫：{ 'm|kind|w': text }（kind 含 theme，w=0）"""
    out = {}
    for m in range(1, 13):
        out['%d|theme|0' % m] = THEMES[(m - 1 + seed) % 12]
        out['%d|event|1' % m] = '（假）第 %d 月新品試吃' % m
        if m % 2:
            out['%d|event|3' % m] = '（假）會員日 %d 折\n限定兩天' % (m % 5 + 6)
        out['%d|exec|2' % m] = '（假）海報與社群貼文（美編：假小明）'
        if m % 3 == 0:
            out['%d|collab|1' % m] = '（假）虛構角色聯名杯　洽談中'
            out['%d|collab|4' % m] = '（假）聯名周邊打樣'
        if m % 4 == 0:
            out['%d|note|2' % m] = '（假）預算待確認'
    return out


def fx(s):
    """匯出格式的防公式注入（文件規則：格子開頭是任意個 ' 後接 = + - @ Tab CR → 前面多加一個 '；匯入時拿掉最前面一個）。測試自己實作一份，不引用後端程式"""
    return "'" + s if re.match(r"^'*[=+\-@\t\r]", s) else s


def csv_text(cells, bom=False, header=True, month_style='%d月'):
    """依 {'m|kind|w': text} 組出匯入用 CSV（後端格式：月份,本月主軸,項目,W1..W4）"""
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\r\n')
    if header:
        w.writerow(['月份', '本月主軸', '項目', 'W1', 'W2', 'W3', 'W4'])
    months = sorted({int(k.split('|')[0]) for k in cells})
    for m in months:
        for i, kind in enumerate(KINDS):
            row = [month_style % m, fx(cells.get('%d|theme|0' % m, '')) if i == 0 else '', KIND_ZH[kind]]
            row += [fx(cells.get('%d|%s|%d' % (m, kind, wk), '')) for wk in (1, 2, 3, 4)]
            w.writerow(row)
    return ('﻿' if bom else '') + buf.getvalue()


def write_file(path, text):
    with open(path, 'w', encoding='utf-8', newline='') as fh:
        fh.write(text)
    return path
