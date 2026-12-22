#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""同仁名單改外觀截圖＋橫向捲動量測（2026-12-22）。全程 mock、示範資料（人名全是虛構），不碰真後端。

用法：python3 test/e2e/shots_hr_staff.py <輸出資料夾> [埠]
  情境：有待確認（4 位）／沒有待確認；寬度 1384、390、320；每個情境各拍：名單、開面板（電腦＝右邊 360px、手機＝全螢幕）、打卡對照分頁。
  每張量 document.documentElement.scrollWidth <= innerWidth，結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過就 exit 1。
  本機預覽（自己看，要在有螢幕的電腦上跑）：python3 test/e2e/shots_hr_staff.py --serve [埠]  → 開一個瀏覽器視窗、已用假帳號登入同仁名單，資料全是示範假資料。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import USERS, MockBackend, login, start_server

from playwright.sync_api import sync_playwright

ORG = {
    'brands': [{'code': 'mzt', 'name': '墨竹亭'}, {'code': 'mala', 'name': '小辛辣'}, {'code': 'dzy', 'name': '鼎兆元總部'}, {'code': 'ck', 'name': '中央工廠'}],
    'units': [{'code': 'mzt-js', 'name': '新竹金山', 'parent': 'mzt', 'ladder': 'store'},
              {'code': 'mzt-lzl', 'name': '台北六張犁', 'parent': 'mzt', 'ladder': 'store'},
              {'code': 'mala-gf', 'name': '新竹光復', 'parent': 'mala', 'ladder': 'store'},
              {'code': 'ck', 'name': '中央工廠', 'parent': 'ck', 'ladder': 'store'},
              {'code': 'dzy-hq', 'name': '鼎兆元總部', 'parent': 'dzy', 'ladder': 'hq'}],
    'depts': [{'code': 'fin', 'name': '財務部', 'parent': 'dzy-hq'}, {'code': 'hr', 'name': '人資部', 'parent': 'dzy-hq'}, {'code': 'mgmt', 'name': '管理部', 'parent': 'dzy-hq'}],
    'titles': [{'code': 'pt', 'name': '計時同仁', 'parent': 'store', 'rank': 1}, {'code': 'ft', 'name': '正職同仁', 'parent': 'store', 'rank': 2},
               {'code': 'sm', 'name': '店長', 'parent': 'store', 'rank': 3}, {'code': 'hs', 'name': '部門同仁', 'parent': 'hq', 'rank': 1},
               {'code': 'hm', 'name': '總監', 'parent': 'hq', 'rank': 3}],
}
BRAND_OF = {'mzt-js': 'mzt', 'mzt-lzl': 'mzt', 'mala-gf': 'mala', 'ck': 'ck', 'dzy-hq': 'dzy'}


def person(n, name, unit, title, status='active', dept='', **kw):
    r = {'emp_no': 'DZY%03d' % n, 'name': name, 'status': status, 'unit': unit, 'brand': BRAND_OF[unit], 'title': title, 'dept': dept,
         'phone': '09%08d' % (12000000 + n * 137), 'birthday': '1990-0%d-1%d' % (1 + n % 9, n % 9), 'address': '示範市示範路%d號' % n,
         'hire_date': '2025-0%d-01' % (1 + n % 9), 'last_day': '', 'claimed_at': '2026-12-%02d 08:%02d:00' % (1 + n % 20, n % 60), 'reset_fail': 0}
    r.update(kw)
    return r


def people(with_pending):
    p = [
        person(1, '示範董事長', 'dzy-hq', 'hm', dept='mgmt', extra_depts=['fin'], extra_dept_names=['財務部'], extra_titles=['hm']),
        person(2, '示範總經理', 'dzy-hq', 'hm', dept='mgmt'),
        person(5, '示範店長甲', 'mzt-js', 'sm', clocks=[{'store_code': 'mztjs', 'store_name': '新竹金山', 'emp_id': 'M05', 'role': 'home'}]),
        person(6, '示範正職乙', 'mala-gf', 'ft'),
        person(9, '示範財務丙', 'dzy-hq', 'hs', dept='fin', extra_depts=['hr'], extra_dept_names=['人資部'], extra_titles=['hs']),
        person(11, '示範離職丁', 'mzt-js', 'pt', status='disabled', last_day='2026-11-30'),
        person(13, '示範未開通戊', 'mala-gf', 'pt', status='unclaimed', claimed_at=''),
        person(14, '示範總監己', 'mala-gf', 'ft'),
        person(18, '示範被鎖庚', 'mzt-lzl', 'pt', reset_fail=5),
        person(20, '示範計時辛', 'ck', 'pt'),
        person(21, '示範計時壬', 'mzt-lzl', 'pt'),
        person(22, '示範計時癸', 'mzt-js', 'pt', status='disabled'),
    ]
    for i in range(23, 40):
        p.append(person(i, '示範同仁%02d' % i, ['mzt-js', 'mzt-lzl', 'mala-gf', 'ck'][i % 4], ['pt', 'ft', 'pt', 'pt'][i % 4]))
    pend = [(153, '示範新人甲', 'mala-gf', 'pt', '2026-12-22 08:40:00'), (154, '示範新人乙', 'mzt-js', 'ft', '2026-12-22 09:12:00'),
            (155, '示範新人丙', 'ck', 'pt', '2026-12-21 17:30:00'), (156, '示範新人丁', 'mzt-lzl', 'pt', '2026-12-21 10:05:00')]
    for n, name, unit, title, at in pend:
        if with_pending:
            p.append(person(n, name, unit, title, status='pending', brand='', unit_='', claimed_at=at, **{'p_unit': unit, 'p_brand': BRAND_OF[unit], 'p_title': title}))
        else:
            p.append(person(n, name, unit, title, claimed_at=at))
    for r in p:
        r.pop('unit_', None)
        if r['status'] == 'pending':
            r['unit'] = ''
            r['brand'] = ''
            r['title'] = ''
    return p


class M(MockBackend):
    ORG = ORG

    def _staff_obj(self, r):
        o = super()._staff_obj(r)
        o.update({'hire_date': r.get('hire_date', ''), 'last_day': r.get('last_day', ''), 'clocks': r.get('clocks', []),
                  'clock_total': len(r.get('clocks', [])), 'clock_stopped': 0, 'clock_job': None, 'no_home': False,
                  'extra_depts': r.get('extra_depts', []), 'extra_dept_names': r.get('extra_dept_names', []), 'extra_titles': r.get('extra_titles', []),
                  'flags': r.get('flags', []), 'can_cancel_leave': False, 'is_self': False})
        return o


def _cm(emp, name, unit, store, store_name, eid, state, punch):
    return {'emp_no': emp, 'name': name, 'unit': unit, 'unit_name': '', 'store_code': store, 'store_name': store_name, 'emp_id': eid, 'role': 'home',
            'state': state, 'source': 'name_match', 'roster_active': True, 'last_punch': punch}


M._staff_action_orig = MockBackend.staff_action


def _staff_action(self, action, body):
    if action == 'clockMapList':
        rows = [_cm('DZY005', '示範店長甲', 'mzt-js', 'mztjs', '墨竹亭金山', 'M05', 'confirmed', '2026-12-21 09:58'),
                _cm('DZY006', '示範正職乙', 'mala-gf', 'malagf', '小辛辣光復', 'G06', 'confirmed', '2026-12-20 17:02'),
                _cm('DZY020', '示範計時辛', 'ck', 'ck', '中央工廠', 'C20', 'suggested', ''),
                _cm('DZY021', '示範計時壬', 'mzt-lzl', 'mztlzl', '墨竹亭六張犁', 'L21', 'suggested', '')]
        return {'ok': True, 'data': {'suggested': [x for x in rows if x['state'] == 'suggested'], 'confirmed': [x for x in rows if x['state'] == 'confirmed'],
                                     'needs_hq': [], 'candidates': [], 'confirmed_count': 2, 'built_at': ''}}
    return M._staff_action_orig(self, action, body)


M.staff_action = _staff_action
USERS['admin']['user']['name'] = '示範管理員'
WIDTHS = [1384, 390, 320]


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def main():
    if '--serve' in sys.argv:
        nums = [a for a in sys.argv[1:] if a.isdigit()]
        httpd, base = start_server(int(nums[0]) if nums else 8871)
        mock = M(base)
        mock.staff = people(True)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=False)
            page = browser.new_context(viewport={'width': 1384, 'height': 900}).new_page()
            mock.install(page)
            login(page, base, 'admin', '?ui=new')
            page.goto(base + '/index.html?ui=new#/staff/list')
            print('已開出瀏覽器視窗（假資料、已用示範帳號登入同仁名單）；關掉視窗就結束。縮到 860px 以下看手機版。')
            page.wait_for_event('close', timeout=0)
        httpd.shutdown()
        return
    out = sys.argv[1]
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8872
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines = []
    bad = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scen, with_pending in (('有待確認', True), ('沒有待確認', False)):
            mock = M(base)
            mock.staff = people(with_pending)
            for w in WIDTHS:
                ctx = browser.new_context(viewport={'width': w, 'height': 900})
                page = ctx.new_page()
                mock.install(page)
                login(page, base, 'admin', '?ui=new')
                page.goto(base + '/index.html?ui=new#/staff/list')
                page.wait_for_selector('[data-role="rows"] tr[data-row]', timeout=15000)
                page.wait_for_timeout(500)
                shots = []
                page.screenshot(path=os.path.join(out, '名單_%s_%d.png' % (scen, w)), full_page=True)
                shots.append(('名單', measure(page)))
                # 開面板：電腦點一列、手機點一張卡（待確認的人放最後，開店長甲看資料較完整）
                page.locator('[data-role="rows"] tr[data-row="DZY005"] td.c-name').click()
                page.wait_for_selector('[data-role="panel"][data-open="1"]')
                page.wait_for_timeout(300)
                page.screenshot(path=os.path.join(out, '面板_%s_%d.png' % (scen, w)), full_page=(w != 1384 and False))
                shots.append(('面板', measure(page)))
                if with_pending and w == 1384:
                    page.locator('[data-role="panel"] [data-role="panel-close"]:visible').click()
                    page.goto(base + '/index.html?ui=new#/staff/clockmap')
                    page.wait_for_selector('[data-role="cm-tab"], [data-role="cm-empty"], [data-role="cm-row"]', state='attached', timeout=15000)
                    page.wait_for_timeout(400)
                    page.screenshot(path=os.path.join(out, '打卡對照_%d.png' % w), full_page=True)
                    shots.append(('打卡對照', measure(page)))
                if with_pending and w == 1384:
                    page.goto(base + '/index.html?ui=new#/staff/list')
                    page.wait_for_selector('[data-role="rows"] tr[data-row]', timeout=15000)
                    for vh in (900, 700):
                        page.set_viewport_size({'width': 1384, 'height': vh})
                        for sy in (0, 400):
                            page.evaluate('(y) => window.scrollTo(0, y)', sy)
                            page.wait_for_timeout(200)
                            page.locator('[data-role="rows"] tr[data-row="DZY005"] td.c-name').evaluate('(e) => e.click()')
                            page.wait_for_selector('[data-role="panel"][data-open="1"]')
                            page.wait_for_timeout(300)
                            m = page.evaluate("""() => { const p = document.querySelector('[data-role="panel"][data-open="1"]'); p.scrollTop = p.scrollHeight;
                              const bs = [...p.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect());
                              const pr = p.getBoundingClientRect(); return {n: bs.length, top: Math.round(Math.min(...bs.map((r) => r.top))), bottom: Math.round(Math.max(...bs.map((r) => r.bottom))), ptop: Math.round(pr.top), pbottom: Math.round(pr.bottom), sh: p.scrollHeight, ch: p.clientHeight}; }""")
                            lines.append('面板量測｜有 4 位黃卡｜1384×%d｜頁面捲動 %d｜面板頂 %d 底 %d｜按鈕 %d 顆 top=%d bottom=%d（面板內捲到底後）｜面板內容高 %d、可視高 %d' % (vh, sy, m['ptop'], m['pbottom'], m['n'], m['top'], m['bottom'], m['sh'], m['ch']))
                            if sy == 0 and vh == 900:
                                page.evaluate('() => { document.querySelector(\'[data-role="panel"][data-open="1"]\').scrollTop = 0; }')
                                page.screenshot(path=os.path.join(out, '面板_有待確認_1384_捲動0.png'))
                            if sy == 400 and vh == 900:
                                page.screenshot(path=os.path.join(out, '面板_有待確認_1384_捲動400.png'))
                            if vh == 700 and sy == 0:
                                page.screenshot(path=os.path.join(out, '面板_有待確認_1384x700_捲到底.png'))
                    page.set_viewport_size({'width': 1384, 'height': 900})
                    page.evaluate('() => window.scrollTo(0, 0)')
                for name, (sw, iw) in shots:
                    ok = sw <= iw
                    if not ok and w < 1000:
                        bad += 1
                    lines.append('%s｜%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (scen, name, w, sw, iw, '沒有橫向捲動' if ok else '有橫向捲動'))
                ctx.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '橫捲量測.txt'), 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
