#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""工程部門 e2e／截圖共用：本機測試後端（eng_backend.mjs，跑真的 Eng.gs＋EngCalc.gs＋EngFiles.gs）＋靜態站台＋Playwright 攔截。
管理系統打正式平台網址（api、proxy、svc/eng-file-put／eng-file-get）的請求一律轉到本機後端；其他外網一律擋下並記成 leaks。
全部假資料、零真實網路。同時記錄每一個後端回應（responses），給「回應掃描」用。"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import start_server, pick_port  # noqa: E402
import mktplan_harness as MH  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
PW = MH.PW
ADMIN = MH.ADMIN
CORS = MH.CORS


class EngEnv(MH.Env):
    def __init__(self, port=8848, backend_port=8846, no_setup=False):
        super().__init__(port=port, backend_port=backend_port, no_setup=no_setup)
        self.responses = []      # [{'who', 'action', 'text'}]：每一個平台回應（掃描用）
        self.svc = []            # svc 呼叫的 op 紀錄
        self.who = ''
        self.bodies = []         # 送給平台 api 的每個請求（看 req_id 有沒有重送同一個）

    def start(self):
        env = dict(os.environ, PORT=str(self.backend_port))
        if self.no_setup:
            env['ENG_NO_SETUP'] = '1'
        self.proc = subprocess.Popen(['node', os.path.join(HERE, 'eng_backend.mjs')], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        deadline = time.time() + 40
        while time.time() < deadline:
            line = self.proc.stdout.readline()
            if line.startswith('ACCOUNTS '):
                self.acc = json.loads(line[len('ACCOUNTS '):])
            if '測試後端 http' in line:
                break
        else:
            self.proc.kill()
            raise SystemExit('工程部門測試後端沒有啟動')
        self.httpd, self.base = start_server(self.port)
        return self

    def raw(self, path, obj):
        r = urllib.request.Request('http://127.0.0.1:%d%s' % (self.backend_port, path), data=json.dumps(obj).encode('utf-8'), headers={'Content-Type': 'text/plain'})
        return json.loads(urllib.request.urlopen(r, timeout=30).read())

    def set_today(self, ymd):
        self.raw('/__test/today', {'date': ymd})

    def install_routes(self, context):
        super().install_routes(context)
        real = self.urls['platform']
        base = real[:-len('/api')]
        env = self

        def svc(name):
            def handle(route):
                body = route.request.post_data or ''
                try:
                    op = json.loads(body).get('op') or name
                except Exception:
                    op = name
                env.svc.append(name + ':' + str(op))
                r = urllib.request.Request('http://127.0.0.1:%d/platform/svc/%s' % (env.backend_port, name), data=body.encode('utf-8'), headers={'Content-Type': 'text/plain'})
                try:
                    out = urllib.request.urlopen(r, timeout=30)
                    route.fulfill(status=200, headers=CORS, body=out.read())
                except urllib.error.HTTPError as e:
                    route.fulfill(status=e.code, headers=CORS, body=e.read())
            return handle
        # 櫃台探活：測試裡櫃台是活的（只有被注入失敗的那一個請求斷線），不然平台會判成櫃台故障改走舊網址
        context.route(re.compile(r'/__gw/ping'), lambda route: route.fulfill(status=200, headers=CORS, body='{"ok":true}'))
        context.route(base + '/svc/eng-file-put', svc('eng-file-put'))
        context.route(base + '/svc/eng-file-get', svc('eng-file-get'))

        # 把每一個 api 回應記下來（掃描）：再包一層，轉發後讀回應內容
        return None

    def new_page(self, browser, width=1280, height=900, **kw):
        ctx, page = super().new_page(browser, width, height, **kw)
        env = self

        def on_resp(r):
            try:
                if r.url.split('?')[0] == env.urls['platform']:
                    req = r.request
                    try:
                        action = json.loads(req.post_data or '{}').get('action')
                    except Exception:
                        action = ''
                    env.responses.append({'who': env.who, 'action': action, 'text': r.text()})
            except Exception:
                pass
        def on_req(r):
            try:
                if r.url.split('?')[0] == env.urls['platform'] and r.post_data:
                    env.bodies.append(json.loads(r.post_data))
            except Exception:
                pass
        page.on('request', on_req)
        page.on('response', on_resp)
        return ctx, page


def login(env, page, who):
    env.who = who
    MH.login(env, page, who)


def open_view(env, page, hash_path, ready='.eng-root'):
    """換到 #/<模組>/<頁>：等 .eng-root 換成新的一張（舊的先標記）"""
    page.evaluate("document.querySelectorAll('.eng-root').forEach(function (e) { e.setAttribute('data-old', '1'); })")
    if page.url.endswith('#/' + hash_path):
        page.reload()
    else:
        page.goto(env.base + '/index.html#/' + hash_path)
    page.wait_for_selector('.eng-root:not([data-old])', timeout=20000)
    page.wait_for_timeout(400)
