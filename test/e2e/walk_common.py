#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""desktop_pixel_compare.py／mobile_walk.py 共用件（2026-12-23 手機版改版的驗證工具）。

  ‧靜態伺服器：任意一棵樹（不 chdir），埠從 93xx 挑空的
  ‧外網一律擋：context.route(EXTERNAL) 接走所有非 127.0.0.1 的請求；瀏覽器另外用
    --host-resolver-rules 把其他主機名全部解析失敗（localhost:8794／8795 上的東西也碰不到）
  ‧嵌入頁一律換成固定假頁（FakeEmbeds）：照真實訊息格式送分頁清單與數字，可切情境
    normal 正常／select 要先選店／silent 完全沒回應／loginfail 登入失敗
    訊息格式出處：modules/{storeops,attendance,schedule,purchase,bulletin,payroll,transfer-fin}
    的 embed.js／index.js／bridge.js；分頁清單出處：mala-store-ops web/js（duty／schedule／registry）、
    mala-purchase web/js/common.js
"""
import json
import os
import re
import socket
import sys
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

# 外網＝任何不是 127.0.0.1 的 http(s)（不可用 'https://**'：Playwright 什麼都攔不到）
EXTERNAL = re.compile(r'^https?://(?!127\.0\.0\.1)')
BROWSER_ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
# 逐像素比對用：關掉會讓「同一畫面兩次畫出來差幾個像素」的最佳化（局部重畫、分批解碼圖片、GPU）
PIXEL_ARGS = ['--disable-gpu', '--disable-partial-raster', '--disable-checker-imaging', '--disable-skia-runtime-opts',
              '--disable-threaded-animation', '--force-color-profile=srgb']


# ------------------------------------------------------------
# 埠與靜態伺服器
# ------------------------------------------------------------

_used = set()


def free_port(start=9300, end=9399):
    """93xx 裡第一個沒人用的埠（只用 bind 判斷，不碰佔用者）"""
    for p in range(start, end + 1):
        if p in _used:
            continue
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(('127.0.0.1', p))
        except OSError:
            continue
        finally:
            s.close()
        _used.add(p)
        return p
    raise SystemExit('93xx 沒有空埠')


class _Quiet(common.NoCacheHandler):
    def log_error(self, *a):
        pass


def serve_tree(tree, port=None):
    """回 (httpd, base)。tree 底下要有 index.html。"""
    tree = os.path.abspath(tree)
    if not os.path.isfile(os.path.join(tree, 'index.html')):
        raise SystemExit('找不到 %s/index.html' % tree)
    port = port or free_port()
    ThreadingHTTPServer.request_queue_size = 128
    httpd = ThreadingHTTPServer(('127.0.0.1', port), partial(_Quiet, directory=tree))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d' % port


# ------------------------------------------------------------
# 嵌入頁假分頁清單（id, 名稱, 數字）
# ------------------------------------------------------------

DUTY = [('approve', '核定工時', 3), ('request', '申請審核', 8), ('summary', '申請單總表', 0), ('auditlog', '核定紀錄', 0),
        ('qr', '打卡 QR', 0), ('device', '裝置核准', 1), ('roster', '員工名冊', 0), ('notice', '公告', 0)]
SCHED = [('board', '班表', 1), ('needs', '指定休假和人力需求', 0), ('staff', '同仁', 0), ('shifts', '班別和工作站設定', 0),
         ('locklog', '鎖定紀錄', 0)]
STORE = [('home', '首頁', 0), ('purchase', '貨單辨識', 2), ('cashbook', '收支登記', 1), ('inventory', '庫存盤點', 8),
         ('transfer', '門市調撥', 0), ('loss', '耗損登記', 0), ('board', '叫貨看板', 0), ('checklist', '開收班巡檢', 0),
         ('staffperm', '本店同仁權限', 0)]
BUY = [('review', '待核對', 4), ('confirmed', '已入帳', 0), ('failed', '辨識失敗', 1), ('alerts', '價格提醒', 0),
       ('price', '單價走勢', 0), ('cost', '食材成本', 0), ('daily', '每日進貨', 0), ('items', '品項廠商', 0)]

# kind -> role -> 分頁清單。權限（看不看得到這個模組）另外由真規則決定，這裡只決定「嵌入頁會送幾項」。
TABS = {
    'attendance': {'admin': [('overview', '各店總覽', 0)] + DUTY, 'manager': DUTY,
                   'staff': [('request', '申請審核', 0), ('summary', '申請單總表', 0)]},
    'schedule': {'admin': SCHED + [('go-hq', '總部排班', 0), ('go-cf', '央廚排班', 0)], 'manager': SCHED,
                 'staff': [('self', '我的班表', 0)]},
    'storeops': {'admin': [t for t in STORE if t[0] != 'staffperm'] + [('admin', '後台管理', 0)], 'manager': STORE,
                 'staff': [('home', '首頁', 0), ('checklist', '開收班巡檢', 2), ('transfer', '門市調撥', 0),
                           ('loss', '耗損登記', 0), ('inventory', '庫存盤點', 0)]},
    'purchase': {'admin': BUY + [('users', '帳號', 0)], 'manager': BUY, 'staff': BUY},
}
DYNAMIC = tuple(TABS)


# ------------------------------------------------------------
# 假嵌入頁
# ------------------------------------------------------------

_PAGE = """<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;padding:12px;font:14px sans-serif;background:#fff;color:#222}
h1{font-size:16px;margin:0 0 8px}div.r{padding:10px 0;border-bottom:1px solid #ddd}
button{display:block;margin:8px 0;padding:10px 14px}</style></head><body>
<h1 id="t">嵌入頁（假）</h1><div id="b"></div>
<script>
var C = __CFG__;
var items = C.items.slice(), cur = items.length ? items[0].id : '', authed = false;
window.__navSent = 0; window.__go = []; window.__msgs = [];
function send(m) { try { window.parent.postMessage(m, '*'); } catch (e) {} }
function body(html) { document.getElementById('b').innerHTML = html; }
function draw() {
  var name = ''; items.forEach(function (x) { if (x.id === cur) name = x.label; });
  body('<div class="r">嵌入頁 ' + C.kind + '</div><div class="r" id="cur">目前分頁 ' + (name || cur) + '</div>' +
       '<div class="r">第一列</div><div class="r">第二列</div>');
}
function nav() {
  if (C.kind === 'bulletin' || C.kind === 'payroll' || C.kind === 'transfer' || C.kind === 'other') return;
  send({ type: C.proto + '-nav', v: 1, items: items, cur: cur }); window.__navSent++;
}
function ready() {
  if (C.kind === 'bulletin') send({ type: 'dzyb-sso-ready' });
  else if (C.kind === 'payroll') send({ type: 'dzy-payroll-ready', v: 1, steps: 1 });
  else if (C.kind === 'transfer') send({ type: 'dzy-transfer-ready', v: 1 });
  else if (C.kind !== 'other') send({ type: C.proto + '-ready', v: 1 });
}
window.__switchStore = function (list) {
  items = list; if (!items.some(function (x) { return x.id === cur; })) cur = items.length ? items[0].id : '';
  draw(); nav();
};
window.addEventListener('message', function (e) {
  var m = e.data; if (!m || typeof m !== 'object') return;
  window.__msgs.push(m.type);
  if (m.type === C.proto + '-sso') {
    authed = true;
    if (C.scenario === 'select') {
      body('<div class="r">請選擇門市</div><button id="pick">測試一店</button><button>測試二店</button>');
      document.getElementById('pick').onclick = function () { draw(); nav(); };
    } else if (C.scenario === 'loginfail') {
      body('<div class="r" id="fail">登入失敗，請按重新連線</div><button>重新連線</button>');
    } else { draw(); nav(); }
  } else if (m.type === C.proto + '-go') {
    window.__go.push(m.id);
    if (items.some(function (x) { return x.id === m.id; })) { cur = m.id; draw(); nav(); }
  }
});
if (C.scenario === 'silent') { document.body.innerHTML = '<div id="t">嵌入頁（假）沒有回應</div>'; }
else { draw(); if (C.kind === 'bulletin' || C.kind === 'payroll' || C.kind === 'transfer' || C.kind === 'other') {} else body('<div class="r">正在連線管理系統…</div>'); ready(); }
</script></body></html>"""


def embed_kind(url):
    u = urlparse(url)
    q = parse_qs(u.query)
    path = u.path
    if '/dzy-store/' in path:
        only = (q.get('only') or [''])[0]
        return {'duty': 'attendance', 'schedule': 'schedule'}.get(only, 'storeops')
    if path.endswith('/review.html'):
        return 'purchase'
    if path.endswith('/payroll.html'):
        return 'payroll'
    if path.endswith('/report.html'):
        return 'transfer'
    if u.netloc == 'dzy-bulletin.github.io' and path in ('/', '/index.html'):
        return 'bulletin'
    return 'other'


_PROTO = {'attendance': 'dzy-store', 'schedule': 'dzy-store', 'storeops': 'dzy-store', 'purchase': 'dzy-purchase'}


class FakeEmbeds:
    """每次嵌入頁被載入就用目前的 role／scenario 產一份固定假頁；loads 記載入次數（驗「不重載」）。"""

    def __init__(self, role='admin'):
        self.role = role
        self.scenario = 'normal'
        self.count = None          # 整數＝只送前 N 項（驗 1、2 項的行為）
        self.loads = {}
        self.tickets = {}          # aud -> 換券次數

    def tabs(self, kind, count=None):
        rows = TABS.get(kind, {}).get(self.role, [])
        n = self.count if count is None else count
        if n is not None:
            rows = rows[:n]
        return [{'id': i, 'label': name, 'badge': b} for i, name, b in rows]

    def fulfill(self, route):
        kind = embed_kind(route.request.url)
        self.loads[kind] = self.loads.get(kind, 0) + 1
        cfg = {'kind': kind, 'proto': _PROTO.get(kind, 'x'), 'scenario': self.scenario, 'items': self.tabs(kind)}
        route.fulfill(status=200, content_type='text/html; charset=utf-8',
                      body=_PAGE.replace('__CFG__', json.dumps(cfg, ensure_ascii=False)))


def json_reply(route, obj, status=200):
    route.fulfill(status=status, headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
                                          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'},
                  content_type='application/json', body=json.dumps(obj, ensure_ascii=False))


PROXY_FAKED = ('audit', 'dorm', 'cashbook', 'attendance', 'schedule')   # common.MockBackend.proxy 有假資料的代轉


def console_text(msg):
    """console 錯誤附上是哪個檔／網址（不然 404 只看得到一句話）"""
    url = (msg.location or {}).get('url') or ''
    return msg.text + (' @ ' + url.split('?')[0] if url else '')


def is_embed_document(req):
    if req.resource_type != 'document':
        return False
    try:
        return req.frame.parent_frame is not None
    except Exception:
        return False


FAKE_TICKET = 'ab' * 32


# ------------------------------------------------------------
# 頁面穩定判斷
# ------------------------------------------------------------

class Inflight:
    """記還沒回來的請求（外網請求由我們 fulfill，一樣會觸發 finished）"""

    def __init__(self, page):
        self.pending = set()
        page.on('request', lambda r: self.pending.add(r))
        page.on('requestfinished', lambda r: self.pending.discard(r))
        page.on('requestfailed', lambda r: self.pending.discard(r))


_SIG = """() => { let s = document.body ? document.body.innerHTML : ''; let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return s.length + ':' + h + ':' + location.hash; }"""


def settle(page, inflight=None, quiet_ms=450, max_ms=9000, step=90):
    """DOM 連續 quiet_ms 沒變、沒有進行中的請求。回 True＝穩定了，False＝到上限還在動。"""
    last, same, spent = None, 0, 0
    while spent < max_ms:
        page.wait_for_timeout(step)
        spent += step
        try:
            sig = page.evaluate(_SIG)
        except Exception:
            last, same = None, 0
            continue
        busy = bool(inflight and inflight.pending)
        if sig == last and not busy:
            same += step
            if same >= quiet_ms:
                return True
        else:
            same = 0
            last = sig
    return False


# ------------------------------------------------------------
# 首頁／待處理的假提醒（形狀照 modules/{attendance,schedule,storeops,purchase} 讀法；全部假資料）
# ------------------------------------------------------------
ATT_ALERTS = {'ok': True, 'data': {'partial': False, 'pending': False, 'items': [
    {'kind': 'approve', 'count': 3}, {'kind': 'request', 'count': 2}, {'kind': 'device', 'count': 1}]}}
SCHED_ALERTS = {'ok': True, 'data': {'partial': False, 'pending': False, 'items': [
    {'code': 'gf', 'name': '測試光復', 'periods': ['T12']}]}}
CK_ALERTS = {'ok': True, 'data': {'asOf': '', 'items': [
    {'code': 'gf', 'name': '測試光復', 'kind': 'todo', 'level': 'warn', 'text': '今天開班還有 3 項沒做'}]}}
PURCHASE_COUNTS = {'ok': True, 'data': {'review': 4, 'failed': 1}}
ATT_PENDING = [
    {'store': 'gf', 'id': 'R1', 'name': '測試甲', 'label': '事假', 'date': '2026-12-20', 'from': '14:00', 'to': '18:00',
     'hours': 4, 'storeName': '測試光復', 'reason': '家裡有事'},
    {'store': 'gf', 'id': 'R2', 'name': '測試乙', 'label': '加班', 'date': '2026-12-21', 'from': '14:00', 'to': '16:00',
     'hours': 2, 'storeName': '測試光復', 'reason': '盤點'},
]
