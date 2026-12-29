#!/usr/bin/env python3
"""選單圖示產生器（2026-10-16 Eason：選單不用 logo，改 LINE 圖文選單那種線條圖示）。
每個圖示＝圓角色塊＋白色線條，輸出 assets/icons/<名稱>.png（180×180）。改圖示改這裡再跑：python3 tools/make-icons.py
新模組要圖示：在 ICONS 加一列（名稱＝manifest.icon）。"""
import os
from playwright.sync_api import sync_playwright

S = 'fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"'
ICONS = {
    'eng-newstore': ('#c9741a', f'<path {S} d="M46 110 A44 44 0 0 1 134 110"/><path {S} d="M34 110 H146 V124 H34 Z"/><path {S} d="M80 68 V96 M100 68 V96"/>'),   # 工程部門：新店工程（工程帽）
    'eng-docs': ('#2c7a7b', f'<path {S} d="M40 62 H76 L88 74 H140 V132 H40 Z"/><path {S} d="M60 96 H120 M60 114 H100"/>'),   # 工程部門：文件圖面（資料夾）
    'eng-repair': ('#b0482f', '<path fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" transform="translate(30 30) scale(5)" d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'),   # 工程部門：報修派工（扳手；2026-12-26）
    'eng-fees': ('#3f7a4d', f'<rect {S} x="48" y="44" width="84" height="92" rx="10"/><path {S} d="M64 72 H116 M64 92 H116 M64 112 H92"/><path {S} d="M104 112 L112 120 L124 104"/>'),   # 工程部門：加盟店費用與對帳單（有明細的單據加勾；2026-12-26）
    'eng-equip': ('#2f6f9f', f'<rect {S} x="62" y="76" width="44" height="66" rx="14"/><path {S} d="M76 76 V60 H92 V76 M70 50 H98 M76 60 V50"/><path {S} d="M92 64 H108 L122 70 L126 88"/><path {S} d="M74 108 L82 116 L96 98"/><path {S} d="M74 130 H94"/>'),   # 工程部門：設備與保養（滅火器加保養勾；2026-12-26，圖檔因這台沒有 Playwright 用 PIL 以同一組線條畫）
    'home': ('#5b6b7c', f'<path {S} d="M40 88 L90 46 L140 88"/><path {S} d="M54 78 V134 H126 V78"/><path {S} d="M80 134 V106 H100 V134"/>'),
    'me': ('#c8402c', f'<circle {S} cx="90" cy="70" r="20"/><path {S} d="M50 134 C54 108 70 98 90 98 C110 98 126 108 130 134 Z"/>'),
    'bulletin': ('#e07a2c', f'<path {S} d="M48 78 V104 H64 L112 128 V54 L64 78 Z"/><path {S} d="M64 104 L72 132 H86 L80 106"/><path {S} d="M128 76 C136 84 136 98 128 106"/>'),
    'users': ('#3d6fb6', f'<rect {S} x="40" y="52" width="100" height="76" rx="12"/><circle {S} cx="72" cy="84" r="11"/><path {S} d="M54 114 C57 102 64 98 72 98 C80 98 87 102 90 114"/><path {S} d="M104 80 H124 M104 96 H124 M104 112 H118"/>'),
    'staff': ('#7a4fb0', f'<circle {S} cx="70" cy="72" r="16"/><path {S} d="M40 128 C43 108 55 98 70 98 C85 98 97 108 100 128"/><circle {S} cx="116" cy="78" r="13"/><path {S} d="M108 100 C124 100 136 110 140 128 H112"/>'),
    'dorm': ('#2f9a8a', f'<path {S} d="M38 84 L90 46 L142 84"/><path {S} d="M50 76 V134 H130 V76"/><path {S} d="M64 124 V100 H116 V124"/><path {S} d="M64 112 H116"/>'),
    'audit-stock': ('#24467a', f'<path {S} d="M50 70 L90 50 L130 70 L90 90 Z"/><path {S} d="M50 70 V112 L90 132 V90"/><path {S} d="M130 70 V96"/><path {S} d="M108 120 L118 130 L138 108"/>'),
    'audit-ops': ('#4a86b8', f'<rect {S} x="52" y="48" width="76" height="92" rx="10"/><path {S} d="M74 44 H106 V58 H74 Z"/><path {S} d="M66 84 L72 90 L82 78 M92 84 H114"/><path {S} d="M66 112 L72 118 L82 106 M92 112 H114"/>'),
    'approvals': ('#8a5a2b', f'<path {S} d="M56 44 H104 L128 68 V136 H56 Z"/><path {S} d="M104 44 V68 H128"/><path {S} d="M70 100 L82 112 L106 88"/><path {S} d="M70 126 H114"/>'),
    'storeops': ('#d4a017', f'<path {S} d="M44 70 L54 46 H126 L136 70"/><path {S} d="M44 70 C44 80 58 80 58 70 C58 80 76 80 76 70 C76 80 94 80 94 70 C94 80 112 80 112 70 C112 80 130 80 130 70 H136 C136 80 130 84 124 82"/><path {S} d="M52 84 V134 H128 V84"/><path {S} d="M76 134 V104 H104 V134"/>'),
    'payroll': ('#b5462f', f'<rect {S} x="40" y="56" width="100" height="68" rx="10"/><circle {S} cx="90" cy="90" r="16"/><path {S} d="M56 74 V106 M124 74 V106"/><path {S} d="M52 138 H128"/>'),
    'cashbook': ('#2f7d5b', f'<rect {S} x="46" y="46" width="88" height="88" rx="12"/><path {S} d="M62 74 H118 M62 94 H118 M62 114 H98"/><path {S} d="M108 106 L118 116 L132 98"/>'),
    'eval': ('#c27c0e', f'<path {S} d="M90 44 L102 72 L132 75 L109 95 L116 125 L90 109 L64 125 L71 95 L48 75 L78 72 Z"/><path {S} d="M58 140 H122"/>'),
    'inspection': ('#b5522d', f'<path {S} d="M60 46 H120 V136 H60 Z"/><path {S} d="M76 40 H104 V54 H76 Z"/><path {S} d="M72 82 L82 92 L98 72"/><path {S} d="M72 112 H108"/>'),
    'schedule': ('#6a4fc0', f'<rect {S} x="42" y="52" width="96" height="84" rx="10"/><path {S} d="M42 76 H138 M70 42 V60 M110 42 V60"/><path {S} d="M62 96 H74 M84 96 H96 M106 96 H118 M62 116 H74 M84 116 H96"/>'),
    'purchase': ('#2b6c8f', f'<path {S} d="M56 40 H124 V140 L112 130 L100 140 L90 130 L80 140 L68 130 L56 140 Z"/><path {S} d="M72 70 H108 M72 90 H108"/><path {S} d="M74 112 L84 120 L104 100"/>'),
    'pnl': ('#2b6e4f', f'<path {S} d="M44 136 H140"/><path {S} d="M56 136 V104 M82 136 V84 M108 136 V96 M134 136 V64"/><path {S} d="M52 86 L80 62 L104 76 L136 44"/><path {S} d="M118 44 H136 V62"/>'),
    'transfer': ('#b03a74', f'<path {S} d="M44 70 H130"/><path {S} d="M110 50 L132 70 L110 90"/><path {S} d="M136 112 H50"/><path {S} d="M70 92 L48 112 L70 132"/>'),
    'ai-help': ('#7a3fb0', f'<path {S} d="M48 52 H132 A10 10 0 0 1 142 62 V104 A10 10 0 0 1 132 114 H92 L68 136 V114 H48 A10 10 0 0 1 38 104 V62 A10 10 0 0 1 48 52 Z"/><path {S} d="M90 66 L96 82 L112 88 L96 94 L90 110 L84 94 L68 88 L84 82 Z"/>'),
    'remit': ('#1f6f8b', f'<path {S} d="M40 70 L90 44 L140 70 Z"/><path {S} d="M52 78 V118 M76 78 V118 M104 78 V118 M128 78 V118"/><path {S} d="M40 132 H140"/>'),   # 2026-11-18 匯款清單（銀行）
    'mktplan': ('#0f8591', f'<rect {S} x="42" y="52" width="96" height="84" rx="10"/><path {S} d="M42 76 H138 M70 42 V60 M110 42 V60"/><path {S} d="M68 124 V94"/><path {S} d="M68 94 L98 102 L68 112"/><path {S} d="M112 96 H124 M112 114 H124"/>'),   # 2026-12-22 行銷部門年度計畫（月曆＋旗子）
    'attendance': ('#1f8a5b', f'<circle {S} cx="90" cy="88" r="42"/><path {S} d="M90 62 V90 L108 102"/><path {S} d="M70 140 H110"/>'),
}

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'icons')
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 180, 'height': 180})
    for name, (color, body) in ICONS.items():
        pg.set_content(f'<html><body style="margin:0;background:transparent"><svg width="180" height="180" viewBox="0 0 180 180" xmlns="http://www.w3.org/2000/svg"><rect width="180" height="180" rx="40" fill="{color}"/>{body}</svg></body></html>')
        pg.screenshot(path=os.path.join(OUT, name + '.png'), omit_background=True)
    b.close()
print('已輸出', len(ICONS), '個圖示')
