#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""績效評核「單位結果」改外觀截圖＋橫向捲動量測（2026-12-22）。全程 mock、示範資料（人名全是虛構），不碰真後端。

用法：python3 test/e2e/shots_hr_eval.py <輸出資料夾> [埠]
  情境：有分數／整季沒人評；寬度 1384、390、320；另拍「填寫評鑑」不在評核名單的空狀態；每張量 scrollWidth <= innerWidth，結果寫 <輸出資料夾>/橫捲量測.txt。
  本機預覽（要在有螢幕的電腦上跑）：python3 test/e2e/shots_hr_eval.py --serve [埠]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import MockBackend, login, start_server

from playwright.sync_api import sync_playwright

UNITS = [{'unit': 'mzt-js', 'name': '新竹金山', 'brand': 'mzt'}, {'unit': 'mala-gf', 'name': '新竹光復', 'brand': 'mala'}]
TIERS = [['4.5 以上', 200], ['4.0～4.4', 190], ['3.5～3.9', 180], ['3.5 以下', 170]]


def res(att, perf, adj_a, adj_p, sub, total, grade, cnt, wage=0):
    return {'attitude': att, 'performance': perf, 'adjAtt': adj_a, 'adjPerf': adj_p, 'subtotal': sub, 'total': total, 'grade': grade,
            'wageIdx': wage, 'attCount': cnt, 'perfCount': cnt, 'source': 'live'}


def rows(scored):
    def row(emp, name, title, kind, result, self_done, **kw):
        r = {'emp': emp, 'name': name, 'title': title[0], 'titleName': title[1], 'kind': kind, 'isMe': False, 'canManage': True, 'canView': True,
             'locked': False, 'peerDone': scored, 'selfDone': self_done, 'result': result if scored else None}
        r.update(kw)
        return r
    return [
        row('DZY005', '示範店長甲', ('sm', '店長'), 'ft', res(36.2, 52.5, 1, 1, 88.7, 90.7, 'A', 3), True),
        row('DZY006', '示範正職乙', ('ft', '正職同仁'), 'ft', res(33.6, 47.0, 0, 0, 80.6, 80.6, 'B', 3), True),
        row('DZY014', '示範正職丙', ('ft', '正職同仁'), 'ft', res(28.4, 38.0, 0, -1, 66.4, 65.4, 'C', 2), True),
        row('DZY020', '示範計時丁', ('pt', '計時同仁'), 'pt', None, True),
        row('DZY021', '示範計時戊', ('pt', '計時同仁'), 'pt', None, False),
        row('DZY030', '示範區經理己', ('am', '區經理'), 'ft', None, False, canView=False, canManage=False),
    ]


class M(MockBackend):
    def platform_action(self, action, body):
        p = body.get('payload') or {}
        if action == 'evUnitResults':
            q = p.get('quarter') or '2026-Q4'
            u = p.get('unit') or 'mzt-js'
            return {'ok': True, 'data': {'units': UNITS, 'unit': u, 'unitName': '新竹金山' if u == 'mzt-js' else '新竹光復', 'brand': 'mzt', 'quarter': q,
                    'finalized': False, 'windowOpen': getattr(self, 'win', False), 'rows': rows(getattr(self, 'scored', True)), 'company': [],
                    'wageTiers': TIERS, 'gradeTable': [], 'canFinalize': True}}
        if action == 'evMe':
            return {'ok': True, 'data': {'evaluable': False, 'quarter': '2026-Q4', 'windowOpen': False, 'perms': {}}}
        return super().platform_action(action, body)


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def main():
    if '--serve' in sys.argv:
        nums = [a for a in sys.argv[1:] if a.isdigit()]
        httpd, base = start_server(int(nums[0]) if nums else 8873)
        mock = M(base)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=False)
            page = browser.new_context(viewport={'width': 1384, 'height': 900}).new_page()
            mock.install(page)
            login(page, base, 'admin', '?ui=new')
            page.goto(base + '/index.html?ui=new#/eval')
            print('已開出瀏覽器視窗（假資料、已用示範帳號登入績效評核）；關掉視窗就結束。')
            page.wait_for_event('close', timeout=0)
        httpd.shutdown()
        return
    out = sys.argv[1]
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8874
    os.makedirs(out, exist_ok=True)
    httpd, base = start_server(port)
    lines = []
    bad = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scen, scored in (('有分數', True), ('整季沒人評', False)):
            mock = M(base)
            mock.scored = scored
            for w in (1384, 390, 320):
                ctx = browser.new_context(viewport={'width': w, 'height': 900})
                page = ctx.new_page()
                mock.install(page)
                login(page, base, 'admin', '?ui=new')
                page.goto(base + '/index.html?ui=new#/eval')
                page.wait_for_selector('[data-role="ev-row"]', timeout=15000)
                page.wait_for_timeout(400)
                if w == 1384 and scored:
                    lines.append('預設分頁｜進「績效評核」落在 %s｜分頁順序 %s' % (page.evaluate('() => location.hash'), ' / '.join(page.locator('[data-role="view-nav"] .nav-item').all_inner_texts())))
                page.screenshot(path=os.path.join(out, '單位結果_%s_%d.png' % (scen, w)), full_page=True)
                sw, iw = measure(page)
                ok = sw <= iw
                bad += 0 if ok else 1
                lines.append('%s｜單位結果｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (scen, w, sw, iw, '沒有橫向捲動' if ok else '有橫向捲動'))
                if scored:
                    page.goto(base + '/index.html?ui=new#/eval/fill')
                    page.wait_for_selector('[data-role="ev-empty"]', timeout=15000)
                    page.wait_for_timeout(300)
                    page.screenshot(path=os.path.join(out, '填寫評鑑_不在名單_%d.png' % w))
                    sw, iw = measure(page)
                    ok = sw <= iw
                    bad += 0 if ok else 1
                    lines.append('填寫評鑑不在名單｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (w, sw, iw, '沒有橫向捲動' if ok else '有橫向捲動'))
                ctx.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '橫捲量測.txt'), 'w').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
