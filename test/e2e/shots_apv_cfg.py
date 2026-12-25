#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""表單簽核「核決權限」「差旅設定」改外觀截圖＋橫向捲動量測（2026-12-22）。全程 mock、示範資料（人名、地名、金額全是虛構），不碰真後端。

用法：
  python3 test/e2e/shots_apv_cfg.py <輸出資料夾> [埠] [--root <資料夾>] [--tag <檔名前綴>]
    拍 1384、390、320 寬：核決權限（初始、改了上限尚未存、確認框、修改紀錄展開［2026-12-24］、舊後端沒有個人代墊區與修改紀錄）、差旅設定（初始、編輯地點、修改紀錄展開、確認框）。
    每張量 document.documentElement.scrollWidth <= innerWidth，結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過印 FAIL、結束碼非 0。
    --root：拿另一份程式碼（例如改版前的 git worktree）來拍，用來產「改版前」對照圖；這時只拍兩邊都有的畫面（初始、改上限、編輯地點）。
    --tag：輸出檔名前綴（對照圖用，例 改版前）。
  python3 test/e2e/shots_apv_cfg.py --serve [埠] [--headless]
    本機假資料預覽：開瀏覽器視窗、已用示範管理員登入「核決權限」，改分頁看「差旅設定」；關掉視窗就結束。
    --headless：不開視窗，只把假資料站台與瀏覽器掛著（給自動化接手用），Ctrl-C 結束。
埠只用 9375–9379（被占用就換下一個，全占用就結束）；站台只綁 127.0.0.1；全程 mock，非 127.0.0.1 的網址一律擋掉並記錄。
"""
import copy
import os
import re
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apv_mock
import common
from common import USERS, login, start_server
from e2e_apv_travel_front import CFG, TravelMock

from playwright.sync_api import sync_playwright

WIDTHS = [1384, 390, 320]
PORT_RANGE = list(range(9375, 9380))
EXTERNAL = re.compile(r'^https?://(?!127\.0\.0\.1)')

# ---- 示範資料（假名、假金額、假座標；金額刻意不用真實級距）----
THR_ROWS = [
    {'seq': 1, 'max': 3000, 'store_role': 'head', 'hq_role': 'head'},
    {'seq': 2, 'max': 8000, 'store_role': 'brand_dir', 'hq_role': 'head'},
    {'seq': 3, 'max': 20000, 'store_role': 'gm', 'hq_role': 'gm'},
    {'seq': 4, 'max': None, 'store_role': 'chair', 'hq_role': 'chair'},
]


def _sg(*labels):
    return [{'role': 'x%d' % i, 'label': l} for i, l in enumerate(labels)]


FAKE_ADV = {
    'on': True, 'monthly_on': True, 'v2_on': True,
    'tables': [
        {'key': 'store', 'name': '示範店長', 'rows': [{'max': 1500, 'signers': _sg('區經理')}, {'max': 4000, 'signers': _sg('區經理', '營運總監')}, {'max': None, 'signers': _sg('區經理', '執行長', '總經理')}]},
        {'key': 'area', 'name': '示範區經理', 'rows': [{'max': 2500, 'signers': _sg('營運總監')}, {'max': None, 'signers': _sg('營運總監', '執行長')}]},
        {'key': 'trainer', 'name': '示範訓練專員', 'rows': [{'max': None, 'signers': _sg('訓練部總監')}]},
        {'key': 'engineer', 'name': '示範工程主任', 'rows': [{'max': None, 'signers': _sg('工程部總監')}]},
        {'key': 'pm', 'name': '示範專案經理', 'rows': [{'max': None, 'signers': _sg('財務部總監')}]},
        {'key': 'director', 'name': '示範總監', 'rows': [{'max': 7000, 'signers': _sg('執行長')}, {'max': None, 'signers': _sg('執行長', '總經理')}]},
    ],
    'heads': [
        {'dept': 'training', 'dept_name': '示範訓練部', 'role': 'adv_train', 'label': '訓練部總監', 'emp_no': 'DZY915', 'name': '示範總監乙', 'ok': True, 'source': 'assigned', 'error': '', 'people': [{'emp': 'DZY915', 'name': '示範總監乙'}]},
        {'dept': 'eng', 'dept_name': '示範工程部', 'role': 'adv_eng', 'label': '工程部總監', 'emp_no': '', 'name': '', 'ok': False, 'source': 'none', 'error': 'not_found', 'people': []},
        {'dept': 'fin', 'dept_name': '示範財務部', 'role': 'adv_fin', 'label': '財務部總監', 'emp_no': '', 'name': '', 'ok': True, 'source': 'dept_head', 'error': '', 'people': [{'emp': 'DZY912', 'name': '示範總監甲'}]},
    ],
    'warnings': [
        {'code': 'vacant', 'role': 'adv_ops', 'label': '營運總監', 'scope': '示範品牌', 'names': []},
    ],
}

# 核決權限「修改紀錄」（apvThresholdGet.data.log／log_total；只有系統管理者拿得到；格式照後端：最新在前、before／after 是逐級列）
def _lv(*rows):
    return [{'seq': i + 1, 'max': r[0], 'store_role': r[1], 'hq_role': r[2]} for i, r in enumerate(rows)]


THR_LOG = [
    {'at': apv_mock.NOW - 2 * 3600 * 1000, 'by': 'DZY901', 'by_name': '示範管理員', 'before': _lv((3000, 'head', 'head'), (8000, 'brand_dir', 'head'), (20000, 'gm', 'gm'), (None, 'chair', 'chair')),
     'after': _lv((3000, 'head', 'head'), (9000, 'brand_dir', 'head'), (20000, 'gm', 'gm'), (None, 'chair', 'chair'))},
    {'at': apv_mock.NOW - 3 * 24 * 3600 * 1000, 'by': 'DZY902', 'by_name': '', 'before': None,
     'after': _lv((3000, 'head', 'head'), (None, 'chair', 'chair'))},
]
THR_LOG_TOTAL = 25
THR_LOG_ROWS = 2

LANDMARKS = [
    {'id': 'LMA', 'name': '測試地標甲', 'lat': 24.1000, 'lng': 120.1000, 'on': True},
    {'id': 'LMB', 'name': '測試地標乙', 'lat': 24.2000, 'lng': 120.2000, 'on': True},
    {'id': 'LMC', 'name': '測試地標丙', 'lat': 24.3000, 'lng': 120.3000, 'on': True},
    {'id': 'LMD', 'name': '測試舊據點丁', 'lat': 24.4000, 'lng': 120.4000, 'on': False},
]
FAKE_CFG = {'ver': 5, 'rate_c': 420, 'park_cap': 180, 'stay_cap': 1100, 'meal_amt': 90, 'meal_min_h': 5, 'deadline_days': 21,
            'nomeal_keys': ['聚餐', '餐敘', '尾牙'], 'fare_ver': 'TEST-0001', 'landmarks': LANDMARKS}
LOG = [
    {'ver': 5, 'at': apv_mock.NOW - 2 * 24 * 3600 * 1000, 'by_name': '示範管理員', 'changes': ['停車每日上限：150 → 180']},
    {'ver': 4, 'at': apv_mock.NOW - 9 * 24 * 3600 * 1000, 'by_name': '示範管理員', 'changes': ['新增地標：測試地標丙（24.3, 120.3）']},
    {'ver': 3, 'at': apv_mock.NOW - 20 * 24 * 3600 * 1000, 'by_name': '示範管理員', 'changes': ['每公里費率：4 元 → 4.2 元', '餐費金額：80 → 90']},
    {'ver': 2, 'at': apv_mock.NOW - 31 * 24 * 3600 * 1000, 'by_name': '示範管理員', 'changes': ['送單期限天數：14 → 21']},
    {'ver': 1, 'at': apv_mock.NOW - 45 * 24 * 3600 * 1000, 'by_name': '示範管理員', 'changes': ['不給餐費關鍵字：聚餐、餐敘 → 聚餐、餐敘、尾牙']},
]
USERS['admin']['user']['name'] = '示範管理員'


class Mock(TravelMock):
    def __init__(self, base_url, with_adv=True, with_log=True):
        super().__init__(base_url)
        self.with_adv = with_adv
        self.with_log = with_log      # False ＝舊後端（沒有 data.log）
        self.apv_state = apv_mock.new_state()
        self.apv_state['rows'] = copy.deepcopy(THR_ROWS)
        self.cfg = copy.deepcopy(FAKE_CFG)
        self.cfg_log = copy.deepcopy(LOG)
        self.landmarks_visible = copy.deepcopy(LANDMARKS)
        self.travel_on = True

    def apv_action(self, action, payload, token=''):
        res = super().apv_action(action, payload, token)
        who = (token or '').replace('e2e-token-', '')
        if action == 'apvThresholdGet' and who == 'admin' and self.with_adv:
            res['data']['adv'] = copy.deepcopy(FAKE_ADV)
        if action == 'apvThresholdGet' and who == 'admin' and self.with_log:
            res['data']['log'] = copy.deepcopy(THR_LOG)
            res['data']['log_total'] = THR_LOG_TOTAL
        return res


def free_port(pref):
    order = [p for p in PORT_RANGE if p >= pref] + [p for p in PORT_RANGE if p < pref]
    for p in order:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            s.bind(('127.0.0.1', p))
            return p
        except OSError:
            continue
        finally:
            s.close()
    raise SystemExit('9375–9379 都被占用，不改用別的埠')


def new_ctx(browser, w, h, blocked):
    ctx = browser.new_context(viewport={'width': w, 'height': h})
    ctx.route(EXTERNAL, lambda r: (blocked.append(r.request.url), r.abort()))
    return ctx


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def open_view(page, base, view, ready):
    page.goto(base + '/index.html?ui=new#/approvals/' + view)
    page.wait_for_selector(ready, timeout=15000)
    page.wait_for_timeout(500)
    page.evaluate("() => document.querySelectorAll('.toast').forEach((e) => e.remove())")   # 「登入成功」提示會蓋在截圖上


def args_of(argv, name):
    return argv[argv.index(name) + 1] if name in argv else None


def main():
    argv = sys.argv[1:]
    root = args_of(argv, '--root')
    tag = args_of(argv, '--tag') or ''
    if root:
        common.ROOT = os.path.abspath(root)
    nums = [a for a in argv if a.isdigit()]
    if '--serve' in argv:
        port = free_port(int(nums[0]) if nums else 9375)
        httpd, base = start_server(port)
        assert base.startswith('http://127.0.0.1:')
        mock = Mock(base)
        blocked = []
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless='--headless' in argv)
            ctx = new_ctx(browser, 1384, 900, blocked)
            page = ctx.new_page()
            mock.install_travel(page)
            login(page, base, 'admin', '?ui=new')
            open_view(page, base, 'thr', '[data-role="thr-row"]')
            print('預覽網址（只在這個瀏覽器有假資料）：%s/index.html?ui=new#/approvals/thr　（差旅設定把 thr 換成 tcfg；縮到 860px 以下是手機版）' % base)
            if '--headless' in argv:
                print('headless：站台與假資料掛著，Ctrl-C 結束')
                try:
                    while True:
                        page.wait_for_timeout(1000)
                except KeyboardInterrupt:
                    pass
            else:
                print('已開出瀏覽器視窗；關掉視窗就結束。')
                page.wait_for_event('close', timeout=0)
            browser.close()
        httpd.shutdown()
        return
    if not nums and not argv:
        raise SystemExit(__doc__)
    out = [a for a in argv if not a.isdigit() and not a.startswith('--') and a not in (root, tag)][0]
    port = free_port(int(nums[0]) if nums else 9375)
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    assert base.startswith('http://127.0.0.1:')
    pre = (tag + '_') if tag else ''
    full = not tag      # 改版前對照只拍兩邊都有的畫面
    lines = []
    bad = 0
    blocked = []
    leaked = []

    def snap(page, name, w):
        nonlocal bad
        page.screenshot(path=os.path.join(out, '%s%s_%d.png' % (pre, name, w)), full_page=True)
        sw, iw = measure(page)
        ok = sw <= iw
        if not ok:
            bad += 1
        lines.append('%s%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (pre, name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in WIDTHS:
            # ---- 核決權限 ----
            mock = Mock(base)
            ctx = new_ctx(browser, w, 900, blocked)
            page = ctx.new_page()
            mock.install_travel(page)
            login(page, base, 'admin', '?ui=new')
            open_view(page, base, 'thr', '[data-role="thr-row"]')
            snap(page, '核決權限_初始', w)
            page.fill('#thr-max-0', '3500')
            if full:
                page.select_option('#thr-store-1', 'ceo')
                page.select_option('#thr-hq-2', 'brand_dir')
            page.wait_for_timeout(200)
            snap(page, '核決權限_改了上限尚未存', w)
            if full:
                page.click('[data-act="save"]')
                page.wait_for_selector('[data-role="thr-diff"]')
                page.wait_for_timeout(200)
                snap(page, '核決權限_儲存確認框', w)
                page.locator('.dialog-actions .btn', has_text='取消').click()
                # 修改紀錄展開（點右上角「修改紀錄」連結；頁內展開）
                page.locator('[data-role="thr-log-link"]').click()
                page.wait_for_selector('[data-role="thr-log"]')
                page.wait_for_timeout(200)
                snap(page, '核決權限_修改紀錄展開', w)
                tgt = page.evaluate('() => { const r = document.querySelector(\'[data-role="thr-log-link"]\').getBoundingClientRect(); return [r.width, r.height]; }')
                lines.append('核決權限_修改紀錄連結｜寬 %d｜大小 %dx%d｜%s' % (w, tgt[0], tgt[1], '點擊處夠大（高 >= 44）' if tgt[1] >= 44 else 'FAIL 太小'))
                if tgt[1] < 44:
                    bad += 1
                # 舊後端（沒有個人代墊區、沒有修改紀錄）
                ctx2 = new_ctx(browser, w, 900, blocked)
                p2 = ctx2.new_page()
                mock2 = Mock(base, with_adv=False, with_log=False)
                mock2.install_travel(p2)
                login(p2, base, 'admin', '?ui=new')
                open_view(p2, base, 'thr', '[data-role="thr-row"]')
                snap(p2, '核決權限_舊後端沒有個人代墊區', w)
                leaked += mock2.leaked
                ctx2.close()
            leaked += mock.leaked
            ctx.close()
            # ---- 差旅設定 ----
            mock = Mock(base)
            ctx = new_ctx(browser, w, 900, blocked)
            page = ctx.new_page()
            mock.install_travel(page)
            login(page, base, 'admin', '?ui=new')
            open_view(page, base, 'tcfg', '#tc-rate')
            snap(page, '差旅設定_初始', w)
            page.fill('#lm-name-0', '測試地標甲（改名）')
            page.fill('#lm-lat-1', '24.2500')
            page.locator('#lm-on-2').evaluate('(e) => e.click()')
            page.fill('#tc-rate', '4.5')
            page.wait_for_timeout(200)
            snap(page, '差旅設定_編輯地點', w)
            if full:
                page.click('[data-act="log-more"]')
                page.wait_for_timeout(200)
                snap(page, '差旅設定_修改紀錄展開', w)
                page.click('[data-act="save"]')
                page.wait_for_selector('[data-role="tcfg-diff"]')
                page.wait_for_timeout(200)
                snap(page, '差旅設定_儲存確認框', w)
                page.locator('.dialog-actions .btn', has_text='取消').click()
            leaked += mock.leaked
            ctx.close()
        # 非管理者：看不到兩個分頁、直打網址被導回
        mock = Mock(base)
        ctx = new_ctx(browser, 390, 800, blocked)
        page = ctx.new_page()
        mock.install_travel(page)
        login(page, base, 'lead', '?ui=new')
        page.goto(base + '/index.html?ui=new#/approvals/mine')
        page.wait_for_selector('[data-role="view-nav"] .nav-item, [data-role="view-content"]', state='attached', timeout=15000)
        page.wait_for_timeout(500)
        tabs = [t.strip() for t in page.locator('[data-role="view-nav"] .nav-item').all_inner_texts()]
        page.evaluate("location.hash = '#/approvals/thr'")
        page.wait_for_timeout(600)
        redirected = page.locator('[data-role="thr-row"]').count() == 0
        lines.append('非管理者（店長）｜分頁＝%s｜看得到核決權限／差旅設定＝%s｜直打 #/approvals/thr 被擋＝%s' % (tabs, any(t in ('核決權限', '差旅設定') for t in tabs), redirected))
        if any(t in ('核決權限', '差旅設定') for t in tabs) or not redirected:
            bad += 1
            lines.append('FAIL 非管理者看得到設定分頁')
        leaked += mock.leaked
        ctx.close()
        browser.close()
    httpd.shutdown()
    lines.append('被擋下的外網請求：%d 筆；沒被 mock 涵蓋而流出：%d 筆' % (len(blocked), len(leaked)))
    if blocked or leaked:
        bad += 1
        lines.append('FAIL 有外網請求：%s %s' % (blocked[:3], leaked[:3]))
    open(os.path.join(out, '%s橫捲量測.txt' % pre), 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
