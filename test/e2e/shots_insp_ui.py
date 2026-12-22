#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""營運巡檢改外觀（巡檢紀錄、題目設定、新增巡檢頂部）假資料預覽＋截圖＋橫向捲動量測（2026-12-22，第 4 批）。
全程 mock、店名全是虛構（示範○○店）、巡檢人是「示範督導」，沒有真名、沒有真實金額；只綁 127.0.0.1，page.route 擋掉所有外網。
題目用系統內建的小辛辣預設題庫（questions.js，公司自己的巡檢題目，不是個資）；分數、缺失由 scoring.js 照假作答算出來。

用法：
  本機預覽（自己點，要在有螢幕的電腦上跑）：
    python3 test/e2e/shots_insp_ui.py --serve <埠> [--headless] [--scene normal|empty|novoid]
      → 開瀏覽器、已用假管理者登入，印出網址；關掉視窗就結束。縮到 860px 以下看手機版。時間固定在 2026-12-22。
        情境：normal＝12 月有 5 筆巡檢（含 80 分以下）；empty＝12 月還沒有紀錄；novoid＝同 normal 但這個身分不能作廢。
        （假後端是這個瀏覽器視窗自己攔截的，把網址貼到別的瀏覽器登不進去。）
  截圖＋量橫捲：
    python3 test/e2e/shots_insp_ui.py <輸出資料夾> [埠] [--pages 名稱關鍵字,…] [--old <改版前程式樹>]
      → 每個情境 × 每個頁面 × 寬度 1384、390、375、320 各拍一張，量 scrollWidth <= innerWidth，
        結果寫 <輸出資料夾>/橫捲量測.txt；有一張超過就印 FAIL、結束碼 1。
      --old <目錄>：改拍改版前的畫面（目錄＝git archive 出來的 origin/main 樹），只拍巡檢紀錄與題目設定各一組當對照。
  「⋯」選單可點性自動檢查（2026-12-22 驗收員擋項：窄手機上分類的「⋯」選單被卡片切到螢幕外）：
    python3 test/e2e/shots_insp_ui.py --menucheck [埠]
      → 寬度 1384、390、375、360、320 × 字體標準與特大（照 platform/font-size.js 的 choose() 真正設定，並驗 --fz 真的變了），
        對題目設定四張表「每一個分類」的「⋯」、每張表第一題與最後一題的「⋯」、巡檢紀錄面板的「⋯」：打開後對每個項目
        document.elementFromPoint(項目中心) 必須命中該項目本身（且整個選單在可視範圍內、不被手機底部分頁列與存檔列蓋住），
        另檢查分類的「⋯」固定在標題列最右、跟標題同一列。任一不是 → FAIL、結束碼 1。
預覽埠只用 9381–9384。
"""
import copy
import json
import os
import shutil
import socket
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
from common import MockBackend, login, start_server  # noqa: E402

from playwright.sync_api import sync_playwright  # noqa: E402

WIDTHS = [1384, 390, 375, 320]
PIN = '2026-12-22T10:00:00+08:00'   # 預覽與截圖固定的「現在」：本月＝2026-12
NODE = shutil.which('node') or os.path.expanduser('~/.local/node/bin/node')

STORES = [
    {'unit': 'demo-1', 'name': '示範金山店', 'brand': 'mzt', 'brand_name': '墨竹亭'},
    {'unit': 'demo-2', 'name': '示範光復店', 'brand': 'mala', 'brand_name': '小辛辣'},
    {'unit': 'demo-3', 'name': '示範六張犁店', 'brand': 'mzt', 'brand_name': '墨竹亭'},
    {'unit': 'demo-4', 'name': '示範美村店', 'brand': 'mala', 'brand_name': '小辛辣'},
    {'unit': 'demo-5', 'name': '示範東區店', 'brand': 'mala', 'brand_name': '小辛辣'},
]
BRANDS = [{'brand': 'mala', 'brand_name': '小辛辣'}, {'brand': 'mzt', 'brand_name': '墨竹亭'}, {'brand': 'yiwu', 'brand_name': '一悟'}]
# 假巡檢：(編號, 店, 日期, 巡檢人, 缺失傾向)；傾向越大扣越多（由 scoring.js 算出實際分數與缺失數）
RECORDS = [
    ('INS-DEMO-01', 'demo-1', '2026-12-19', '示範督導甲', 0.05),
    ('INS-DEMO-02', 'demo-2', '2026-12-17', '示範督導乙', 0.16),
    ('INS-DEMO-03', 'demo-3', '2026-12-12', '示範督導甲', 0.35),
    ('INS-DEMO-04', 'demo-4', '2026-12-05', '示範督導乙', 0.12),
    ('INS-DEMO-05', 'demo-5', '2026-12-03', '示範督導丙', 0.22),
    ('INS-DEMO-06', 'demo-2', '2026-11-26', '示範督導乙', 0.10),
]

FIX_JS = r"""
import { defaultForms } from './modules/inspection/questions.js';
import { summaryOf } from './modules/inspection/scoring.js';
const forms = defaultForms('mala');
let seed = 20261222;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const specs = JSON.parse(process.argv[1]);
function make(level) {
  const ans = { scores: {}, bonuses: {}, freeBonuses: {}, penalties: {}, reasons: {}, photos: {} };
  forms.forEach((f) => f.categories.forEach((c) => c.items.forEach((it) => {
    const k = f.id + '.' + c.id + '.' + it.n;
    if (c.role === 'scored') {
      if (it.type === 'score') ans.scores[k] = rnd() < level ? Math.floor(rnd() * 4) + 1 : 5;
      else ans.scores[k] = rnd() < level / 2 ? 0 : 5;
      if (ans.scores[k] < 5) { ans.reasons[k] = '示範缺失說明'; if (rnd() < 0.3) ans.photos[k] = ['F-DEMO-' + k.replace(/\W/g, '')]; }
    } else if (c.role === 'penalty' && rnd() < level / 5) ans.penalties[k] = { checked: true, note: '示範說明' };
    else if (c.role === 'bonus' && it.type === 'bonus' && rnd() < 0.25) ans.bonuses[k] = true;
  })));
  return ans;
}
const out = specs.map((s) => { const ans = make(s.level); const sm = summaryOf(forms, ans); const photos = Object.values(ans.photos).reduce((n, a) => n + a.length, 0); return { id: s.id, answers: ans, summary: sm, photo_count: photos }; });
console.log(JSON.stringify({ forms, records: out }));
"""


def build_fixture():
    specs = [{'id': r[0], 'level': r[4]} for r in RECORDS]
    raw = subprocess.check_output([NODE, '--input-type=module', '-e', FIX_JS, json.dumps(specs)], cwd=common.ROOT, text=True)
    return json.loads(raw)


class M(MockBackend):
    """營運巡檢假後端：inspMe／inspList／inspGet／inspBankGet 回假資料；inspBankSave／inspVoid 只記下請求（calls_insp）。"""

    def __init__(self, base, scene='normal'):
        super().__init__(base)
        self.scene = scene
        fx = build_fixture()
        self.forms = fx['forms']
        self.full = {}
        self.items = []
        stores = {s['unit']: s for s in STORES}
        for rid, unit, date, who, _lv in RECORDS:
            rec = next(x for x in fx['records'] if x['id'] == rid)
            st = stores[unit]
            item = {'id': rid, 'unit': unit, 'unit_name': st['name'], 'brand': st['brand'], 'brand_name': st['brand_name'],
                    'date': date, 'inspector': 'DEMO', 'inspector_name': who, 'submitted_at': date + 'T11:00:00.000Z',
                    'bank_ver': 'mala-v3', 'summary': rec['summary'], 'photo_count': rec['photo_count'], 'state': 'active'}
            self.items.append(item)
            full = dict(item)
            full.update({'forms': self.forms, 'answers': rec['answers'], 'files': []})
            self.full[rid] = full
        self.bank_ver = 'mala-v3'
        self.calls_insp = []   # [action, payload]，寫入類與開始巡檢要比對

    def platform_action(self, action, body):
        if not action.startswith('insp'):
            return super().platform_action(action, body)
        payload = body.get('payload') or {}
        self.calls_insp.append([action, copy.deepcopy(payload)])
        if action == 'inspMe':
            return {'ok': True, 'data': {
                'ready': True, 'is_admin': True, 'can_do': True, 'can_void': self.scene != 'novoid', 'can_photo': True,
                'me': {'emp': 'DEMO001', 'name': '示範督導甲'}, 'stores': STORES, 'do_units': [s['unit'] for s in STORES],
                'bank_brands': BRANDS}}
        if action == 'inspList':
            if self.scene == 'empty':
                return {'ok': True, 'data': {'items': [], 'more': False}}
            rows = [x for x in self.items if x['state'] != 'void'
                    and (not payload.get('unit') or x['unit'] == payload['unit'])
                    and (not payload.get('month') or x['date'][:7] == payload['month'])]
            return {'ok': True, 'data': {'items': copy.deepcopy(rows), 'more': False}}
        if action == 'inspGet':
            f = self.full.get(payload.get('id'))
            return {'ok': True, 'data': copy.deepcopy(f)} if f else {'ok': False, 'error': 'not_found', 'message': '找不到這筆巡檢'}
        if action == 'inspBankGet':
            if payload.get('brand') == 'mala':
                return {'ok': True, 'data': {'brand': 'mala', 'ver': self.bank_ver, 'forms': copy.deepcopy(self.forms), 'updated_at': '', 'updated_by': ''}}
            return {'ok': True, 'data': {'brand': payload.get('brand'), 'ver': '', 'forms': None, 'updated_at': '', 'updated_by': ''}}
        if action == 'inspBankSave':
            n = sum(len(c['items']) for f in payload.get('forms', []) for c in f['categories'])
            self.bank_ver = payload.get('brand', 'mala') + '-v4'
            return {'ok': True, 'data': {'brand': payload.get('brand'), 'ver': self.bank_ver, 'total': n}}
        if action == 'inspVoid':
            for x in self.items:
                if x['id'] == payload.get('id'):
                    x['state'] = 'void'
            return {'ok': True, 'data': {'id': payload.get('id')}}
        return {'ok': False, 'error': 'bad_request', 'message': 'mock 沒有這個 action：' + action}


# ---- 要拍的頁面 ----
def _row_by_text(page, scope, text):
    return page.locator(scope + ' [data-row]', has_text=text).first


def _list_panel(page, w, scope):
    """點「示範東區店」那一列（80 分以下）：右邊（手機＝整頁）開面板，缺失明細點了才讀"""
    _row_by_text(page, scope, '示範東區店').click()
    page.wait_for_selector(scope + ' [data-role="defects"] [data-role="defect"]', timeout=10000)
    page.wait_for_timeout(300)
    return [('面板開啟', '點一列', 'viewport')]


def _list_panel_menu(page, w, scope):
    d = page.locator(scope + ' [data-role=panel] [data-role=dots]')
    if d.count():
        d.first.click()
        page.wait_for_selector(scope + ' [data-role=panel] .ipx-menu:not([hidden])')
    return [('面板的更多選單', '「⋯」打開', 'viewport')]


def _list_all_months(page, w, scope):
    """按「全部月份」：月份清空、摘要標題不寫「本月」、日期帶年"""
    page.locator(scope + ' [data-role=all-months]').click()
    page.wait_for_function("() => !document.querySelector('[data-keep=inspection] [data-role=month]').value")
    page.wait_for_selector(scope + ' [data-role=rows] [data-row]', timeout=10000)
    page.wait_for_timeout(300)
    return [('按全部月份', '按「全部月份」', 'viewport')]


def _bank_cat_menu(page, w, scope):
    """標題最長的分類（最後一個加分／扣分分類）的「⋯」打開：選單整個在畫面內"""
    page.keyboard.press('Escape')
    page.locator(scope + ' .ipb-cat').last.locator('.ipb-cathd [data-role=dots]').click()
    page.wait_for_selector(scope + ' .ipb-cat .ipx-menu:not([hidden])')
    return [('分類選單打開', '分類的「⋯」打開', 'viewport')]


def _bank_edit(page, w, scope):
    page.locator(scope + ' [data-role=item]').nth(2).click()
    page.wait_for_selector(scope + ' [data-role=item].is-edit textarea')
    return [('點開編輯一題', '點一題變成格子', 'viewport')]


def _bank_menu(page, w, scope):
    page.locator(scope + ' [data-role=item]').nth(1).locator('[data-role=dots]').click()
    page.wait_for_selector(scope + ' .ipx-menu:not([hidden])')
    return [('更多選單打開', '「⋯」打開', 'viewport')]


def _bank_dirty(page, w, scope):
    """改一題的字（有改動還沒存）；手機另拍視窗一張看固定底列"""
    page.keyboard.press('Escape')
    page.locator(scope + ' [data-role=item]').nth(2).click()
    ta = page.locator(scope + ' [data-role=item].is-edit textarea')
    ta.fill(ta.input_value() + '（示範：改過的字）')
    page.wait_for_timeout(200)
    return [('有改動還沒存', '改動後', 'viewport')]


def _bank_weight_bad(page, w, scope):
    """把第一個分類權重改成 50：合計不是 100%，標紅並說明不能存"""
    inp = page.locator(scope + ' input[data-act=weight]').first
    inp.fill('50')
    page.wait_for_timeout(200)
    return [('權重不是100', '權重合計 90%', 'viewport')]


def _open_cat_row(role_text):
    def fn(page, w, scope):
        row = page.locator(scope + ' .ipb-cat', has=page.locator('.ipb-role', has_text=role_text)).first.locator('[data-role=item]').first
        row.click()
        page.wait_for_selector(scope + ' [data-role=item].is-edit textarea')
        return [('點開%s的題' % role_text, '%s的欄位' % role_text, 'viewport')]
    return fn


def _tab(tab_id):
    def prep(page, w, scope):
        page.locator(scope + ' [data-tab=%s]' % tab_id).click()
        page.wait_for_timeout(300)
    return prep


K = 'inspection'
PAGES = [
    {'name': '巡檢紀錄', 'keep': K, 'hash': '#/inspection/list', 'wait': '[data-role=rows]', 'scenes': ['normal'], 'extra': [_list_all_months, _list_panel, _list_panel_menu]},
    {'name': '巡檢紀錄_空狀態', 'keep': K, 'hash': '#/inspection/list', 'wait': '[data-role=empty]', 'scenes': ['empty']},
    {'name': '巡檢紀錄_不能作廢的身分', 'keep': K, 'hash': '#/inspection/list', 'wait': '[data-role=rows]', 'scenes': ['novoid'], 'extra': [_list_panel]},
    {'name': '題目設定_服務', 'keep': K, 'hash': '#/inspection/bank', 'wait': '[data-role=item]', 'scenes': ['normal'], 'extra': [_bank_edit, _bank_menu, _bank_cat_menu, _bank_dirty, _bank_weight_bad]},
    {'name': '題目設定_環境', 'keep': K, 'hash': '#/inspection/bank', 'wait': '[data-role=item]', 'scenes': ['normal'], 'prep': _tab('environment')},
    {'name': '題目設定_菜色', 'keep': K, 'hash': '#/inspection/bank', 'wait': '[data-role=item]', 'scenes': ['normal'], 'prep': _tab('food'), 'extra': [_open_cat_row('加重扣分')]},
    {'name': '題目設定_經營評鑑', 'keep': K, 'hash': '#/inspection/bank', 'wait': '[data-role=item]', 'scenes': ['normal'], 'prep': _tab('management'), 'extra': [_open_cat_row('加分項')]},
    {'name': '新增巡檢_頂部', 'keep': K, 'hash': '#/inspection/fill', 'wait': '#ip-unit', 'scenes': ['normal']},
]
# 改版前的對照（--old）：選擇器是舊畫面的
OLD_PAGES = [
    {'name': '巡檢紀錄', 'keep': K, 'hash': '#/inspection/list', 'wait': '[data-open]', 'scenes': ['normal']},
    {'name': '題目設定_服務', 'keep': K, 'hash': '#/inspection/bank', 'wait': '[data-role=cats] .ip-item', 'scenes': ['normal']},
]
SCENES = ['normal', 'empty', 'novoid']


def pin_time_js():
    return """(() => {
      const Real = Date; const off = new Real(%r).getTime() - Real.now();
      class FakeDate extends Real {
        constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
        static now() { return Real.now() + off; }
      }
      window.Date = FakeDate;
      let seed = 20261222;
      Math.random = () => { seed = (seed * 1664525 + 1013904223) %% 4294967296; return seed / 4294967296; };
    })();""" % PIN


def prepare(context, page, mock):
    """擋外網（只放行本機）、裝假後端、固定時間。Playwright 後註冊的 route 先比對，所以擋外網的先裝。"""
    blocked = []

    def gate(route):
        u = route.request.url
        if u.startswith('http://127.0.0.1') or u.startswith('data:') or u.startswith('blob:'):
            route.continue_()
        else:
            blocked.append(u)
            route.abort()
    page.route('**/*', gate)
    mock.install(page)
    context.add_init_script(pin_time_js())
    return blocked


def free_port(preferred):
    """只在 9381–9384 裡找沒人用的埠（只用能不能 bind 判斷）"""
    want = [preferred] + [p for p in range(9381, 9385) if p != preferred]
    for p in want:
        if not 9381 <= p <= 9384:
            continue
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(('127.0.0.1', p))
            return p
        except OSError:
            pass
        finally:
            s.close()
    raise SystemExit('9381–9384 全都被佔用，請稍後再試')


def open_page(page, base, pg, scope, w):
    page.goto('about:blank')   # 只換 # 不會重載頁面，模組會留著上一頁的狀態；先清掉
    page.goto(base + '/index.html?ui=new' + pg['hash'])
    page.wait_for_selector(pg['wait'], timeout=15000)
    page.wait_for_timeout(500)
    if pg.get('prep'):
        pg['prep'](page, w, scope)
        page.wait_for_timeout(300)


def to_top(page):
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(150)


def measure(page):
    return page.evaluate('() => [document.documentElement.scrollWidth, window.innerWidth]')


def serve(port, scene, headless):
    httpd, base = start_server(port)
    mock = M(base, scene)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        context = browser.new_context(viewport={'width': 1384, 'height': 900})
        page = context.new_page()
        blocked = prepare(context, page, mock)
        login(page, base, 'admin', '?ui=new')
        page.goto(base + '/index.html?ui=new#/inspection/list')
        print('預覽網址（只有這個瀏覽器視窗連得上假資料）：%s/index.html?ui=new#/inspection/list' % base)
        print('題目設定：%s/index.html?ui=new#/inspection/bank' % base)
        print('新增巡檢：%s/index.html?ui=new#/inspection/fill' % base)
        print('情境 %s；假資料、時間固定在 %s；縮到 860px 以下看手機版；關掉視窗就結束。' % (scene, PIN[:10]))
        sys.stdout.flush()
        if headless:
            page.wait_for_timeout(1500)
        else:
            page.wait_for_event('close', timeout=0)
        if blocked:
            print('擋掉的外網請求：%d 個' % len(blocked))
    httpd.shutdown()


def shoot(out, port, only=(), old_tree=None):
    os.makedirs(out, exist_ok=True)
    if old_tree:
        common.ROOT = os.path.abspath(old_tree)
    httpd, base = start_server(port)
    pages_all = OLD_PAGES if old_tree else PAGES
    lines, bad = [], 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for scene in SCENES:
            pages = [pg for pg in pages_all if scene in pg['scenes'] and (not only or any(k in pg['name'] for k in only))]
            if not pages:
                continue
            mock = M(base, scene)
            for w in WIDTHS:
                context = browser.new_context(viewport={'width': w, 'height': 900})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)   # 等「登入成功」的提示自己消失
                for pg in pages:
                    scope = '[data-keep="%s"]' % pg['keep']
                    open_page(page, base, pg, scope, w)
                    shots = [(pg['name'], measure(page))]
                    to_top(page)
                    page.screenshot(path=os.path.join(out, '%s_%d.png' % (pg['name'], w)), full_page=True)
                    for fn in pg.get('extra', []):
                        for suffix, _label, *opt in fn(page, w, scope):
                            page.wait_for_timeout(200)
                            vp = bool(opt and opt[0] == 'viewport')
                            if not vp:
                                to_top(page)
                            page.screenshot(path=os.path.join(out, '%s_%s_%d.png' % (pg['name'], suffix, w)), full_page=not vp)
                            shots.append((pg['name'] + '·' + suffix, measure(page)))
                    for name, (sw, iw) in shots:
                        ok = sw <= iw
                        if not ok:
                            bad += 1
                        lines.append('%s｜%s｜寬 %d｜scrollWidth=%d innerWidth=%d｜%s' % (scene, name, w, sw, iw, '沒有橫向捲動' if ok else 'FAIL 有橫向捲動'))
                if blocked or mock.leaked:
                    bad += 1
                    lines.append('FAIL 有外網請求被擋或流出：%s %s' % (blocked[:3], mock.leaked[:3]))
                context.close()
        browser.close()
    httpd.shutdown()
    open(os.path.join(out, '橫捲量測.txt'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines))
    print('結果：%s' % ('全部沒有橫向捲動' if not bad else 'FAIL %d 項' % bad))
    sys.exit(1 if bad else 0)


MENU_WIDTHS = [1384, 390, 375, 360, 320]
MENU_JS = r"""(menu) => {
  const out = { n: 0, bad: [], inView: true };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const r = menu.getBoundingClientRect();
  out.inView = r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
  out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
  menu.querySelectorAll('.ipx-mi').forEach((it) => {
    const b = it.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    out.n += 1;
    if (hit !== it) out.bad.push({ text: it.textContent, x: Math.round(x), y: Math.round(y), hit: hit ? (hit.tagName + '.' + String(hit.className).slice(0, 30)) : null });
  });
  return out;
}"""
CAT_POS_JS = r"""(c) => {
  const h = c.querySelector('.ipb-cathd'), d = h.querySelector('[data-role=dots]'), n = h.querySelector('.ipb-cn');
  const hr = h.getBoundingClientRect(), dr = d.getBoundingClientRect(), nr = n.getBoundingClientRect();
  return { right: hr.right - dr.right, dy: Math.abs((dr.top + dr.bottom) / 2 - (nr.top + nr.bottom) / 2) };
}"""


def set_fz(page, code):
    """字體大小：照 platform/font-size.js 的 choose()（同一個模組實例），不是只改 data-fz 屬性；並驗 --fz 真的變了"""
    page.evaluate("(c) => import('/platform/font-size.js').then((m) => m.choose(c))", code)
    page.wait_for_timeout(200)
    got = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--fz').trim()")
    want = {1: '1', 2: '1.15', 3: '1.3'}[code]
    return got == want, got


def menucheck(port):
    httpd, base = start_server(port)
    st = {'menus': 0, 'items': 0, 'fail': 0}
    lines = []
    scope = '[data-keep=inspection]'

    def check_menu(page, dots, label, extra=None):
        dots.scroll_into_view_if_needed()
        dots.click()
        menu = dots.locator('xpath=following-sibling::div[contains(@class,"ipx-menu")]')
        menu.wait_for(state='visible', timeout=5000)
        res = menu.evaluate(MENU_JS)
        st['menus'] += 1
        st['items'] += res['n']
        probs = []
        if res['n'] == 0:
            probs.append('選單沒有項目')
        if not res['inView']:
            probs.append('選單超出可視範圍 %s' % res['rect'])
        if res['bad']:
            probs.append('點不到的項目 %s' % res['bad'])
        if extra:
            probs += extra()
        if probs:
            st['fail'] += 1
            lines.append('FAIL %s｜%s' % (label, '；'.join(probs)))
        page.keyboard.press('Escape')
        page.wait_for_timeout(60)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for w in MENU_WIDTHS:
            for fz in (1, 3):
                mock = M(base, 'normal')
                context = browser.new_context(viewport={'width': w, 'height': 800 if w > 500 else 740})
                page = context.new_page()
                blocked = prepare(context, page, mock)
                login(page, base, 'admin', '?ui=new')
                page.wait_for_timeout(3500)
                tag0 = '寬%d 字體%s' % (w, '標準' if fz == 1 else '特大')
                page.goto('about:blank')
                page.goto(base + '/index.html?ui=new#/inspection/bank')
                page.wait_for_selector(scope + ' [data-role=item]', timeout=15000)
                ok, got = set_fz(page, fz)
                if not ok:
                    st['fail'] += 1
                    lines.append('FAIL %s｜字體沒有真的套用：--fz=%s' % (tag0, got))
                page.wait_for_timeout(300)
                for tab in ('service', 'environment', 'food', 'management'):
                    page.locator(scope + ' [data-tab=%s]' % tab).click()
                    page.wait_for_timeout(250)
                    ncat = page.locator(scope + ' .ipb-cat').count()
                    for ci in range(ncat):
                        cat = page.locator(scope + ' .ipb-cat').nth(ci)
                        name = cat.locator('input[data-act=catname]').input_value()

                        def pos(cat=cat):
                            r = cat.evaluate(CAT_POS_JS)
                            p = []
                            if r['right'] > 16:
                                p.append('「⋯」不在標題列最右（離右緣 %.0fpx）' % r['right'])
                            if r['dy'] > 24:
                                p.append('「⋯」跟分類名稱不在同一列（差 %.0fpx）' % r['dy'])
                            return p
                        check_menu(page, cat.locator('.ipb-cathd [data-role=dots]'), '%s｜%s｜分類 #%d「%s」' % (tag0, tab, ci + 1, name), pos)
                    items = page.locator(scope + ' [data-role=item]')
                    n = items.count()
                    for lbl, idx in (('第一題', 0), ('最後一題', n - 1)):
                        check_menu(page, items.nth(idx).locator('[data-role=dots]'), '%s｜%s｜%s' % (tag0, tab, lbl))
                # 巡檢紀錄面板的「⋯」
                page.goto('about:blank')
                page.goto(base + '/index.html?ui=new#/inspection/list')
                page.wait_for_selector(scope + ' [data-role=rows]', timeout=15000)
                set_fz(page, fz)
                page.wait_for_timeout(300)
                page.locator(scope + ' [data-row]').first.click()
                page.wait_for_selector(scope + ' [data-role=panel][data-open="1"] [data-role=dots]', timeout=10000)
                check_menu(page, page.locator(scope + ' [data-role=panel] [data-role=dots]'), '%s｜巡檢紀錄面板' % tag0)
                if blocked or mock.leaked:
                    st['fail'] += 1
                    lines.append('FAIL %s｜有外網請求被擋或流出' % tag0)
                context.close()
        browser.close()
    httpd.shutdown()
    print('\n'.join(lines))
    print('選單可點性檢查：檢查 %d 個選單、%d 個項目、FAIL %d' % (st['menus'], st['items'], st['fail']))
    sys.exit(1 if st['fail'] else 0)


def main():
    args = sys.argv[1:]
    nums = [a for a in args if a.isdigit()]
    only = args[args.index('--pages') + 1].split(',') if '--pages' in args else []
    old = args[args.index('--old') + 1] if '--old' in args else None
    skip = set()
    for flag in ('--pages', '--old', '--scene'):
        if flag in args:
            skip.add(args[args.index(flag) + 1])
    out = next((a for a in args if not a.startswith('--') and not a.isdigit() and a not in skip), None)
    if not out:
        raise SystemExit(__doc__)
    shoot(out, free_port(int(nums[0]) if nums else 9381), only, old)


if __name__ == '__main__':
    if '--menucheck' in sys.argv:
        _nums = [a for a in sys.argv[1:] if a.isdigit()]
        menucheck(free_port(int(_nums[0]) if _nums else 9381))
    elif '--serve' in sys.argv:
        _args = sys.argv[1:]
        _nums = [a for a in _args if a.isdigit()]
        _scene = _args[_args.index('--scene') + 1] if '--scene' in _args else 'normal'
        if _scene not in SCENES:
            raise SystemExit('--scene 只能是 %s' % '、'.join(SCENES))
        serve(free_port(int(_nums[0]) if _nums else 9381), _scene, '--headless' in _args)
    else:
        main()
