#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""字體大小設定（2026-12-04）：兩批 fz_shots.py 截圖逐像素比對。用法：fz_compare.py <改前資料夾> <改後資料夾> [--report 檔]
每張同名 PNG：尺寸不同＝整張算不同；尺寸相同＝數不同像素（任一色版差 >0 就算）。差異 0 的才算過；有差異的另存差異圖 <改後>/diff/<寬>/<名稱>.png。
"""
import json
import os
import sys

from PIL import Image, ImageChops


def main():
    a, b = sys.argv[1], sys.argv[2]
    rep = sys.argv[sys.argv.index('--report') + 1] if '--report' in sys.argv else ''
    result = {'identical': 0, 'different': [], 'missing': []}
    for wdir in sorted(d for d in os.listdir(b) if d.isdigit()):
        for fn in sorted(os.listdir(os.path.join(b, wdir))):
            if not fn.endswith('.png'):
                continue
            pa, pb = os.path.join(a, wdir, fn), os.path.join(b, wdir, fn)
            key = '%s/%s' % (wdir, fn[:-4])
            if not os.path.exists(pa):
                result['missing'].append(key)
                continue
            ia, ib = Image.open(pa).convert('RGB'), Image.open(pb).convert('RGB')
            if ia.size != ib.size:
                result['different'].append({'page': key, 'reason': '尺寸不同 %s → %s' % (ia.size, ib.size), 'pixels': None})
                continue
            diff = ImageChops.difference(ia, ib)
            box = diff.getbbox()
            if box is None:
                result['identical'] += 1
                continue
            n = sum(1 for px in diff.getdata() if px != (0, 0, 0))
            os.makedirs(os.path.join(b, 'diff', wdir), exist_ok=True)
            diff.point(lambda v: 255 if v else 0).save(os.path.join(b, 'diff', wdir, fn))
            result['different'].append({'page': key, 'reason': '像素不同', 'pixels': n, 'bbox': box})
    print('逐像素相同 %d 張；有差異 %d 張；改前沒有對應 %d 張' % (result['identical'], len(result['different']), len(result['missing'])))
    for d in result['different']:
        print('  差異：%s %s %s' % (d['page'], d['reason'], d.get('pixels') if d.get('pixels') is not None else ''))
    if rep:
        json.dump(result, open(rep, 'w'), ensure_ascii=False, indent=1)
    sys.exit(1 if result['different'] else 0)


if __name__ == '__main__':
    main()
