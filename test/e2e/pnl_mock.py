# -*- coding: utf-8 -*-
"""損益試算原生化（P3）的代轉：模擬 Mac mini /platform/proxy（ns pnl）＋平台 proxyAuthorize_，轉給本機真的損益後端
（test/e2e/pnl_backend.mjs 起的 kit 執行器；環境變數 PNL_RUNNER＝http://127.0.0.1:<port>/pnl/api）。

授權照 Auth.gs：讀清單內要 pnl.read／write／admin 任一；其餘要 pnl.write（admin 隱含 write）；管級動作另要 pnl.admin。
level＝admin＞write＞read；account＝登入帳號（轉大寫）；回應是損益後端原 JSON（前端 transformResponse_ 自己包）。
前端送來的 payload 不得帶 key／token／operator／level／inner／account（有就記進 mock.leaked）。全部假資料、假金鑰。
"""
import calendar
import copy
import json
import os
import urllib.request

KEY = 'test-dzy-key-0123456789abcdef'
READ = ['getMonth', 'getTrend', 'getTrendMulti', 'getSettings', 'exportEntries', 'getAttachment', 'getInventory', 'getDailyPnl', 'getJob']
ADMIN = ['finalize', 'unlock', 'saveSettings', 'createDraft', 'refreshConnectors', 'refreshFixed', 'loadGroupUnits', 'loadUnitAccounts',
         'getJob', 'adminSelfCheck', 'adminSyncSeed', 'adminApplyS01Connectors', 'adminCreateLastMonthDraft', 'adminLoadStoreSeedS01']
FORBIDDEN_FIELDS = ('key', 'token', 'operator', 'level', 'inner', 'account')


def proxy(mock, body):
    from common import USERS
    action = body.get('action', '')
    payload = body.get('payload') or {}
    token = body.get('token') or ''
    if not token:
        return 401, {'ok': False, 'error': 'NO_TOKEN', 'code': 'NO_TOKEN'}
    who = token.replace('e2e-token-', '')
    u = USERS.get(who)
    if not u:
        return 401, {'ok': False, 'error': '登入已失效', 'code': 'BAD_TOKEN'}
    perms = u['perms']
    has = lambda p: '*' in perms or p in perms
    level = 'admin' if has('pnl.admin') else 'write' if has('pnl.write') else 'read' if has('pnl.read') else ''
    if not level:
        return 403, {'ok': False, 'error': '沒有權限', 'code': 'FORBIDDEN'}
    if action not in READ and level == 'read':
        return 403, {'ok': False, 'error': '沒有權限', 'code': 'FORBIDDEN'}
    if action in ADMIN and level != 'admin':   # getJob 也只給管（同 Auth.gs PROXY_PNL_ADMIN_ACTIONS；夜審 #8）
        return 403, {'ok': False, 'error': '沒有權限', 'code': 'FORBIDDEN'}
    for k in FORBIDDEN_FIELDS:
        if isinstance(payload, dict) and k in payload:
            mock.leaked.append('PNL FIELD %s in %s' % (k, action))
    if action == 'getDailyPnl':   # 當日損益（估）：後端還沒上線，假的回應由測試用 mock.daily 指定（沒指定＝照舊轉給本機後端，它不認得這個動作）
        mock.daily_payloads = getattr(mock, 'daily_payloads', []) + [dict(payload)]
        fake = daily_response(getattr(mock, 'daily', None), payload)
        if fake is not None:
            mock.pnl_calls = getattr(mock, 'pnl_calls', []) + [(action, level)]
            return fake
    mock.pnl_calls = getattr(mock, 'pnl_calls', []) + [(action, level)]
    out = {'action': 'dzyProxy', 'key': KEY, 'level': level, 'account': who.upper()[:40], 'operator': u['user']['name'], 'inner': action, 'payload': payload}
    req = urllib.request.Request(os.environ['PNL_RUNNER'], data=json.dumps(out).encode('utf-8'), headers={'Content-Type': 'text/plain', 'X-Forwarded-For': 'e2e-%d' % (len(mock.pnl_calls) // 60)})   # 執行器每個來源每分鐘 120 次，測試跑得比人快
    with urllib.request.urlopen(req, timeout=60) as resp:
        return 200, json.loads(resp.read().decode('utf-8'))

# ---------------------------------------------------------------------------------------------------
# 當日損益（估）getDailyPnl 的假回應（2026-12-25，P6）。
# 夾具＝設計書 core/dailyPnlCore.js 在 mala-pnl-auto 8 月測試夾具（S01、31 天）上算出的真實輸出形狀（數字取到小數 2 位，全是測試夾具的數字）。
# 回應時把月份與日期換成請求的月份（星期由日期實際算）、只留前 D 天，並把「本月至今」改成這 D 天的加總。
# test/pnl-daily.test.mjs 也從這裡讀同一份夾具（標記 DAILY-FIXTURE-BEGIN／END 之間），別改標記。
# ---------------------------------------------------------------------------------------------------
# DAILY-FIXTURE-BEGIN
DAILY_FIXTURE_JSON = r'''{"store_id":"S01","month":"2026-08","status":"草稿","n":31,"finalized":false,"available":true,"through":"2026-08-31","d":31,"mtd":{"blocks":{"營收":1004388,"食材":435792,"包材":32654.45,"人事":264866.12,"可控":180318.59,"不可控":77626.67,"營業稅":2000,"營業外收入":26250},"operating_profit":13130.17,"net_profit":37380.17},"food_ratio":{"食材":0.43,"包材":0.03},"days":[{"day":1,"date":"2026-08-01","pos":"ok","revenue":{"A001":12656,"A002":6360,"A003":1628,"A004":0,"A005":2383,"A070":10144.71},"blocks":{"營收":23027,"食材":9991.14,"包材":748.65,"人事":8544.07,"可控":5591.55,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-4352.49,"net_profit":-3570.23},{"day":2,"date":"2026-08-02","pos":"ok","revenue":{"A001":21604,"A002":5140,"A003":968,"A004":0,"A005":3200,"A070":10144.71},"blocks":{"營收":30912,"食材":13412.35,"包材":1005.0,"人事":8544.07,"可控":4965.55,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":480.95,"net_profit":1263.2},{"day":3,"date":"2026-08-03","pos":"ok","revenue":{"A001":19305,"A002":3216,"A003":865,"A004":6950,"A005":3617,"A070":10144.71},"blocks":{"營收":33953,"食材":14731.8,"包材":1103.87,"人事":8544.07,"可控":5668.43,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1400.74,"net_profit":2183.0},{"day":4,"date":"2026-08-04","pos":"ok","revenue":{"A001":19876,"A002":4098,"A003":305,"A004":8625,"A005":1391,"A070":10144.71},"blocks":{"營收":34295,"食材":14880.19,"包材":1114.99,"人事":8544.07,"可控":6124.11,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1127.55,"net_profit":1909.81},{"day":5,"date":"2026-08-05","pos":"ok","revenue":{"A001":60343,"A002":5614,"A003":505,"A004":6485,"A005":3178,"A070":10144.71},"blocks":{"營收":76125,"食材":33029.73,"包材":2474.96,"人事":8544.07,"可控":6275.55,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":23296.61,"net_profit":24078.87},{"day":6,"date":"2026-08-06","pos":"ok","revenue":{"A001":18831,"A002":7193,"A003":747,"A004":0,"A005":6433,"A070":10144.71},"blocks":{"營收":33204,"食材":14406.82,"包材":1079.52,"人事":8544.07,"可控":5592.85,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1076.66,"net_profit":1858.92},{"day":7,"date":"2026-08-07","pos":"ok","revenue":{"A001":16220,"A002":5945,"A003":1653,"A004":0,"A005":5150,"A070":10144.71},"blocks":{"營收":28968,"食材":12568.87,"包材":941.8,"人事":8544.07,"可控":5458.45,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-1049.27,"net_profit":-267.02},{"day":8,"date":"2026-08-08","pos":"ok","revenue":{"A001":11299,"A002":3840,"A003":773,"A004":0,"A005":2416,"A070":10144.71},"blocks":{"營收":18328,"食材":7952.3,"包材":595.88,"人事":8544.07,"可控":4461.15,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-5729.48,"net_profit":-4947.22},{"day":9,"date":"2026-08-09","pos":"ok","revenue":{"A001":14105,"A002":7943,"A003":299,"A004":0,"A005":4088,"A070":10144.71},"blocks":{"營收":26435,"食材":11469.83,"包材":859.45,"人事":8544.07,"可控":5704.49,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-2646.92,"net_profit":-1864.66},{"day":10,"date":"2026-08-10","pos":"ok","revenue":{"A001":17615,"A002":6773,"A003":1832,"A004":2345,"A005":4560,"A070":10144.71},"blocks":{"營收":33125,"食材":14372.54,"包材":1076.95,"人事":8544.07,"可控":6266.25,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":361.1,"net_profit":1143.36},{"day":11,"date":"2026-08-11","pos":"ok","revenue":{"A001":20805,"A002":6883,"A003":1489,"A004":1580,"A005":2994,"A070":10144.71},"blocks":{"營收":33751,"食材":14644.16,"包材":1097.31,"人事":8544.07,"可控":6040.89,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":920.5,"net_profit":1702.75},{"day":12,"date":"2026-08-12","pos":"ok","revenue":{"A001":19420,"A002":4608,"A003":415,"A004":2070,"A005":1894,"A070":10144.71},"blocks":{"營收":28407,"食材":12325.46,"包材":923.56,"人事":8544.07,"可控":5021.71,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-911.88,"net_profit":-129.62},{"day":13,"date":"2026-08-13","pos":"ok","revenue":{"A001":22395,"A002":5180,"A003":2105,"A004":5640,"A005":3802,"A070":10144.71},"blocks":{"營收":39122,"食材":16974.57,"包材":1271.93,"人事":8544.07,"可控":6470.99,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":3356.36,"net_profit":4138.62},{"day":14,"date":"2026-08-14","pos":"ok","revenue":{"A001":22806,"A002":10902,"A003":2725,"A004":3160,"A005":3879,"A070":10144.71},"blocks":{"營收":43472,"食材":18861.98,"包材":1413.35,"人事":8544.07,"可控":8118.87,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":4029.64,"net_profit":4811.9},{"day":15,"date":"2026-08-15","pos":"ok","revenue":{"A001":19345,"A002":3875,"A003":850,"A004":0,"A005":1785,"A070":10144.71},"blocks":{"營收":25855,"食材":11218.18,"包材":840.59,"人事":8544.07,"可控":4497.69,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-1749.61,"net_profit":-967.35},{"day":16,"date":"2026-08-16","pos":"ok","revenue":{"A001":12985,"A002":7416,"A003":1648,"A004":0,"A005":6036,"A070":10144.71},"blocks":{"營收":28085,"食材":12185.75,"包材":913.09,"人事":8544.07,"可控":5956.99,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-2018.98,"net_profit":-1236.72},{"day":17,"date":"2026-08-17","pos":"ok","revenue":{"A001":20104,"A002":5404,"A003":3308,"A004":4990,"A005":2327,"A070":10144.71},"blocks":{"營收":36133,"食材":15677.68,"包材":1174.75,"人事":8544.07,"可控":6802.11,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1430.31,"net_profit":2212.57},{"day":18,"date":"2026-08-18","pos":"ok","revenue":{"A001":16752,"A002":5547,"A003":895,"A004":5815,"A005":6872,"A070":10144.71},"blocks":{"營收":35881,"食材":15568.34,"包材":1166.56,"人事":8544.07,"可控":6243.57,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1854.38,"net_profit":2636.64},{"day":19,"date":"2026-08-19","pos":"ok","revenue":{"A001":16439,"A002":5913,"A003":1338,"A004":3615,"A005":1930,"A070":10144.71},"blocks":{"營收":29235,"食材":12684.72,"包材":950.48,"人事":8544.07,"可控":6069.77,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-1518.12,"net_profit":-735.86},{"day":20,"date":"2026-08-20","pos":"ok","revenue":{"A001":20602,"A002":6436,"A003":1711,"A004":2035,"A005":3836,"A070":10144.71},"blocks":{"營收":34620,"食材":15021.21,"包材":1125.56,"人事":8544.07,"可控":6050.95,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1374.13,"net_profit":2156.39},{"day":21,"date":"2026-08-21","pos":"ok","revenue":{"A001":17957,"A002":4598,"A003":1398,"A004":1735,"A005":2760,"A070":10144.71},"blocks":{"營收":28448,"食材":12343.25,"包材":924.9,"人事":8544.07,"可控":5265.87,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-1134.17,"net_profit":-351.91},{"day":22,"date":"2026-08-22","pos":"ok","revenue":{"A001":15484,"A002":5953,"A003":3179,"A004":0,"A005":2416,"A070":10144.71},"blocks":{"營收":27032,"食材":11728.86,"包材":878.86,"人事":8544.07,"可控":5949.49,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-2573.36,"net_profit":-1791.1},{"day":23,"date":"2026-08-23","pos":"ok","revenue":{"A001":19055,"A002":5453,"A003":879,"A004":0,"A005":5023,"A070":10144.71},"blocks":{"營收":30410,"食材":13194.54,"包材":988.68,"人事":8544.07,"可控":5043.49,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":135.14,"net_profit":917.4},{"day":24,"date":"2026-08-24","pos":"ok","revenue":{"A001":13296,"A002":4601,"A003":919,"A004":2355,"A005":3344,"A070":10144.71},"blocks":{"營收":24515,"食材":10636.77,"包材":797.03,"人事":8544.07,"可控":5237.61,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-3204.55,"net_profit":-2422.3},{"day":25,"date":"2026-08-25","pos":"ok","revenue":{"A001":15047,"A002":5346,"A003":1045,"A004":3015,"A005":1937,"A070":10144.71},"blocks":{"營收":26390,"食材":11450.31,"包材":857.99,"人事":8544.07,"可控":5663.23,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-2629.67,"net_profit":-1847.42},{"day":26,"date":"2026-08-26","pos":"ok","revenue":{"A001":20805,"A002":6094,"A003":1843,"A004":2675,"A005":3570,"A070":10144.71},"blocks":{"營收":34987,"食材":15180.44,"包材":1137.49,"人事":8544.07,"可控":6104.91,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1516.01,"net_profit":2298.26},{"day":27,"date":"2026-08-27","pos":"ok","revenue":{"A001":22045,"A002":3392,"A003":1193,"A004":2520,"A005":3308,"A070":10144.71},"blocks":{"營收":32458,"食材":14083.14,"包材":1055.27,"人事":8544.07,"可控":4947.23,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1324.21,"net_profit":2106.47},{"day":28,"date":"2026-08-28","pos":"ok","revenue":{"A001":18917,"A002":8130,"A003":1653,"A004":1715,"A005":4754,"A070":10144.71},"blocks":{"營收":35169,"食材":15259.41,"包材":1143.41,"人事":8544.07,"可控":6544.35,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":1173.68,"net_profit":1955.94},{"day":29,"date":"2026-08-29","pos":"ok","revenue":{"A001":11994,"A002":6997,"A003":665,"A004":0,"A005":3426,"A070":10144.71},"blocks":{"營收":23082,"食材":10015.01,"包材":750.44,"人事":8544.07,"可控":5499.97,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-4231.56,"net_profit":-3449.31},{"day":30,"date":"2026-08-30","pos":"ok","revenue":{"A001":15500,"A002":9007,"A003":759,"A004":0,"A005":2220,"A070":10144.71},"blocks":{"營收":27486,"食材":11925.85,"包材":893.62,"人事":8544.07,"可控":6213.45,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":-2595.07,"net_profit":-1812.81},{"day":31,"date":"2026-08-31","pos":"ok","revenue":{"A001":24710,"A002":4625,"A003":889,"A004":8510,"A005":2744,"A070":10144.7},"blocks":{"營收":41478,"食材":17996.81,"包材":1348.52,"人事":8544.07,"可控":6467.17,"不可控":2504.09,"營業稅":64.52,"營業外收入":846.77},"operating_profit":4617.34,"net_profit":5399.6}],"items":{"A001":{"kind":"actual","value":598317,"basis":{"source":"daily_revenue","through":31}},"A002":{"kind":"actual","value":182482,"basis":{"source":"daily_revenue","through":31}},"A003":{"kind":"actual","value":40481,"basis":{"source":"daily_revenue","through":31}},"A004":{"kind":"actual","value":75835,"basis":{"source":"daily_revenue","through":31}},"A005":{"kind":"actual","value":107273,"basis":{"source":"daily_revenue","through":31}},"A006":{"kind":"formula","value":1004388,"basis":{}},"A098":{"kind":"empty","value":0,"basis":{}},"A007":{"kind":"actual","value":129207,"basis":{}},"A008":{"kind":"actual","value":17605,"basis":{}},"A009":{"kind":"actual","value":2901,"basis":{}},"A010":{"kind":"actual","value":14915,"basis":{}},"A011":{"kind":"actual","value":30070,"basis":{}},"A012":{"kind":"actual","value":123665,"basis":{}},"A013":{"kind":"actual","value":16018,"basis":{}},"A014":{"kind":"actual","value":70495,"basis":{}},"A015":{"kind":"empty","value":0,"basis":{}},"A016":{"kind":"actual","value":0,"basis":{}},"A017":{"kind":"actual","value":0,"basis":{}},"A018":{"kind":"actual","value":-2516,"basis":{}},"A019":{"kind":"actual","value":22697,"basis":{}},"A020":{"kind":"actual","value":83303,"basis":{}},"A021":{"kind":"actual","value":-72568,"basis":{}},"A022":{"kind":"actual","value":6903,"basis":{}},"A023":{"kind":"actual","value":19430,"basis":{}},"A024":{"kind":"formula","value":11650,"basis":{}},"A025":{"kind":"actual","value":1368.45,"basis":{}},"A026":{"kind":"actual","value":0,"basis":{}},"A027":{"kind":"actual","value":8159,"basis":{}},"A028":{"kind":"actual","value":0,"basis":{}},"A029":{"kind":"actual","value":27250,"basis":{}},"A030":{"kind":"actual","value":-22676,"basis":{}},"A031":{"kind":"actual","value":85497.5,"basis":{}},"A032":{"kind":"actual","value":58620,"basis":{}},"A033":{"kind":"actual","value":8300,"basis":{}},"A034":{"kind":"actual","value":15000,"basis":{}},"A035":{"kind":"actual","value":3000,"basis":{}},"A036":{"kind":"empty","value":0,"basis":{}},"A037":{"kind":"actual","value":96495.62,"basis":{}},"A038":{"kind":"actual","value":7000,"basis":{}},"A039":{"kind":"empty","value":0,"basis":{}},"A040":{"kind":"actual","value":1380,"basis":{}},"A041":{"kind":"actual","value":11211,"basis":{}},"A042":{"kind":"actual","value":4398,"basis":{}},"A043":{"kind":"actual","value":7452,"basis":{}},"A044":{"kind":"actual","value":1405,"basis":{}},"A045":{"kind":"actual","value":1170,"basis":{}},"A046":{"kind":"actual","value":9575,"basis":{}},"A047":{"kind":"empty","value":0,"basis":{}},"A048":{"kind":"empty","value":0,"basis":{}},"A049":{"kind":"empty","value":0,"basis":{}},"A050":{"kind":"actual","value":0,"basis":{}},"A051":{"kind":"actual","value":0,"basis":{}},"A052":{"kind":"actual","value":-2400,"basis":{}},"A053":{"kind":"actual","value":-43238,"basis":{}},"A054":{"kind":"actual","value":2371,"basis":{}},"A055":{"kind":"empty","value":0,"basis":{}},"A056":{"kind":"empty","value":0,"basis":{}},"A057":{"kind":"actual","value":1300,"basis":{}},"A058":{"kind":"empty","value":0,"basis":{}},"A059":{"kind":"actual","value":1057,"basis":{}},"A060":{"kind":"empty","value":0,"basis":{}},"A061":{"kind":"empty","value":0,"basis":{}},"A062":{"kind":"empty","value":0,"basis":{}},"A063":{"kind":"actual","value":6050,"basis":{}},"A064":{"kind":"actual","value":416.67,"basis":{}},"A065":{"kind":"actual","value":924.5,"basis":{}},"A066":{"kind":"actual","value":44391,"basis":{}},"A067":{"kind":"actual","value":11280,"basis":{}},"A068":{"kind":"actual","value":356,"basis":{}},"A069":{"kind":"actual","value":1053,"basis":{}},"A070":{"kind":"actual","value":314486.0,"basis":{"source":"daily_revenue","through":31}},"A071":{"kind":"formula","value":13553.92,"basis":{}},"A072":{"kind":"formula","value":62543.88,"basis":{}},"A073":{"kind":"formula","value":7264.63,"basis":{}},"A074":{"kind":"formula","value":15167,"basis":{}},"A075":{"kind":"actual","value":90,"basis":{}},"A076":{"kind":"empty","value":0,"basis":{}},"A077":{"kind":"actual","value":7500,"basis":{}},"A078":{"kind":"empty","value":0,"basis":{}},"A079":{"kind":"actual","value":5000,"basis":{}},"A080":{"kind":"empty","value":0,"basis":{}},"A081":{"kind":"actual","value":3000,"basis":{}},"A082":{"kind":"actual","value":1500,"basis":{}},"A083":{"kind":"actual","value":3015,"basis":{}},"A084":{"kind":"actual","value":60015,"basis":{}},"A085":{"kind":"actual","value":6000,"basis":{}},"A086":{"kind":"actual","value":1500,"basis":{}},"A087":{"kind":"actual","value":1780,"basis":{}},"A088":{"kind":"actual","value":816.67,"basis":{}},"A089":{"kind":"actual","value":2000,"basis":{}},"A090":{"kind":"empty","value":0,"basis":{}},"A091":{"kind":"actual","value":25000,"basis":{}},"A092":{"kind":"actual","value":1250,"basis":{}},"A093":{"kind":"actual","value":0,"basis":{}},"A094":{"kind":"actual","value":0,"basis":{}},"A095":{"kind":"empty","value":0,"basis":{}},"A096":{"kind":"actual","value":0,"basis":{}},"A097":{"kind":"empty","value":0,"basis":{}},"A099":{"kind":"empty","value":0,"basis":{}},"A100":{"kind":"empty","value":0,"basis":{}},"A101":{"kind":"empty","value":0,"basis":{}},"A102":{"kind":"empty","value":0,"basis":{}},"A103":{"kind":"empty","value":0,"basis":{}},"A104":{"kind":"empty","value":0,"basis":{}},"A105":{"kind":"empty","value":0,"basis":{}},"A106":{"kind":"empty","value":0,"basis":{}},"A107":{"kind":"empty","value":0,"basis":{}},"A108":{"kind":"empty","value":0,"basis":{}},"A109":{"kind":"empty","value":0,"basis":{}},"A110":{"kind":"empty","value":0,"basis":{}}},"labor_basis":null,"opening_basis":null,"notes":[{"code":"POS_MANUAL","acc_ids":["A001","A002","A003","A004","A005","A070"]}],"engine_errors":[]}'''
# DAILY-FIXTURE-END

BLOCKS = ['營收', '食材', '包材', '人事', '可控', '不可控', '營業稅', '營業外收入']


def daily_payload(month, variant, d=23):
    """variant：ok（D=d、第 6 天沒有營業額、含估算與各種標記）｜warn（ok＋兩個黃框）｜final（已定稿、D＝月底、日營收加總＝帳上、沒有 rev_diff）｜
    final_diff（已定稿、D＝月底前一天、帳上營業額比每天加總多 12,345：asof.rev_diff、FINAL_FULL_MONTH_COSTS、POS_MANUAL）｜
    nodata（本月還沒有逐日營業額）｜engine_error（核心算不出來）｜off（enabled:false）
    形狀對照真後端（gas/dailyPnl.js apiGetDailyPnl_＋gas/dailyPnlCore.js），e2e 的「真後端」情境會逐鍵比對。"""
    if variant == 'off':
        return {'enabled': False}
    n = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
    base = copy.deepcopy(json.loads(DAILY_FIXTURE_JSON))
    out = {'enabled': True, 'store_id': 'S01', 'month': month, 'status': '草稿', 'n': n, 'finalized': False, 'available': True}
    gen = '%s-%02dT12:00:00+08:00' % (month, min(d, n))   # 後端 nowIso_()＝台北時間 ISO
    if variant in ('nodata', 'engine_error'):
        out['asof'] = {'pos_through': None, 'labor_as_of': None, 'intraday': None, 'generated_at': gen}
        if variant == 'nodata':
            out.update({'available': False, 'reason': 'NO_DAILY_REVENUE'})
        else:
            out.update({'available': False, 'reason': 'ENGINE_ERROR', 'message': 'formula error'})
        return out
    final = variant in ('final', 'final_diff')
    D = n if variant == 'final' else (n - 1 if variant == 'final_diff' else d)
    days = base['days'][:D]
    for i, x in enumerate(days):
        x['date'] = '%s-%02d' % (month, i + 1)
    if not final:
        m = days[5]   # 第 6 天：POS 沒資料（公休或沒採集）；人事、固定成本照樣分到
        m['pos'] = 'missing'
        m['revenue'] = {k: 0 for k in m['revenue']}
        for k in ('營收', '食材', '包材'):
            m['blocks'][k] = 0
        m['operating_profit'] = round(-(m['blocks']['人事'] + m['blocks']['可控'] + m['blocks']['不可控']), 2)
        m['net_profit'] = round(m['operating_profit'] - m['blocks']['營業稅'] + m['blocks']['營業外收入'], 2)
    mtd = {k: round(sum(x['blocks'][k] for x in days), 2) for k in BLOCKS}
    out.update({
        'through': days[-1]['date'], 'd': D, 'days': days,
        'mtd': {'blocks': mtd, 'operating_profit': round(sum(x['operating_profit'] for x in days), 2), 'net_profit': round(sum(x['net_profit'] for x in days), 2)},
        'food_ratio': base['food_ratio'], 'items': base['items'], 'labor_basis': None, 'opening_basis': None,
        'notes': [{'code': 'POS_MANUAL', 'acc_ids': ['A001']}], 'engine_errors': [],
        'asof': {'pos_through': days[-1]['date'], 'labor_as_of': None, 'intraday': None, 'generated_at': gen}})
    if final:
        out.update({'status': '定稿', 'finalized': True})
        for a in ('A001', 'A002', 'A003', 'A004', 'A005', 'A070'):   # 已定稿：通路營業額用帳上有效明細
            out['items'][a]['basis'] = {'source': 'ledger'}
        if variant == 'final_diff':
            daily = round(sum(x['blocks']['營收'] for x in days), 2)
            ledger = round(daily + 12345, 2)
            out['mtd']['blocks']['營收'] = round(out['mtd']['blocks']['營收'] + 12345, 2)   # 本月合計＝帳上定稿的數字；每天仍是每天營業額估的
            out['mtd']['operating_profit'] = round(out['mtd']['operating_profit'] + 12345, 2)
            out['mtd']['net_profit'] = round(out['mtd']['net_profit'] + 12345, 2)
            out['asof']['rev_diff'] = {'daily': daily, 'ledger': ledger}
            out['notes'].append({'code': 'FINAL_FULL_MONTH_COSTS'})
        return out
    ym = int(month[:4]) * 12 + int(month[5:]) - 1 - 4
    prev = '%04d-%02d' % (ym // 12, ym % 12 + 1)   # 往前 4 個月
    it = out['items']
    for a in ('A065', 'A085'):
        it[a]['kind'] = 'prorate'
        it[a]['basis'] = {'factor': round(D / n, 4), 'days': D, 'month_days': n}
    it['A087']['kind'] = 'mixed'
    it['A087']['basis'] = {'factor': round(D / n, 4), 'days': D, 'month_days': n}
    it['A066'] = {'kind': 'estimate', 'value': 32935.26, 'basis': {'source': 'recent_month', 'month': prev, 'month_raw': 44391, 'month_days': 31, 'days': D}}
    it['A038'] = {'kind': 'estimate', 'value': 5193.55, 'basis': {'source': 'recent_month', 'month': prev, 'month_raw': 7000, 'month_days': 31, 'days': D}}
    it['A031'] = {'kind': 'estimate', 'value': 61000, 'basis': {'source': 'labor', 'label': '依打卡工時推估（至 %d/%d）' % (int(month[5:]), D), 'as_of': '%s-%02d' % (month, D), 'scale': 1}}
    for a in ('A020', 'A021'):
        it[a]['kind'] = 'excluded'
        it[a]['basis'] = {'reason': 'NO_OPENING'}
    out['labor_basis'] = {'source': 'labor', 'as_of': '%s-%02d' % (month, D), 'days': D, 'scale': 1, 'label': '依打卡工時推估（至 %d/%d）' % (int(month[5:]), D)}
    out['notes'] += [{'code': 'MISSING', 'acc_ids': ['A050', 'A051']}, {'code': 'INVENTORY_NOT_ADJUSTED', 'acc_ids': ['A020', 'A021']}]
    out['asof']['labor_as_of'] = '%s-%02d' % (month, D)
    day = '%s-%02d' % (month, D)
    # 後端定版的形狀：{date, at(ISO UTC), status, last:{slot,status,at,codes}, last_ok:{slot,at}|null}；最外層 at／status＝最後一個有紀錄的時段
    if variant == 'fail':   # 14:10 這一輪失敗，最後一次成功是 13:10
        out['asof']['intraday'] = {'date': day, 'at': day + 'T06:10:00.000Z', 'status': 'fail', 'last': {'slot': '14', 'status': 'fail', 'at': day + 'T06:10:00.000Z', 'codes': ['CONNECTOR_FAIL']},
                                   'last_ok': {'slot': '13', 'at': day + 'T05:10:00.000Z'}}
    else:
        out['asof']['intraday'] = {'date': day, 'at': day + 'T06:10:00.000Z', 'status': 'done', 'last': {'slot': '14', 'status': 'done', 'at': day + 'T06:10:00.000Z', 'codes': []},
                                   'last_ok': {'slot': '14', 'at': day + 'T06:10:00.000Z'}}   # 台北 14:10
    if variant == 'warn':
        out['notes'] += [{'code': 'POS_LEDGER_DIFF', 'diffs': [{'acc_id': 'A002', 'daily': 150000, 'ledger': 151200}]}, {'code': 'DAY_SUM_MISMATCH', 'blocks': ['食材']}]
    return out


def daily_response(spec, payload):
    """spec＝None（照舊轉給後端）｜'forbidden'｜'bad'｜'off'｜'ok'｜'warn'｜'fail'｜'final'｜'final_diff'｜'nodata'｜'engine_error'｜可呼叫的函式(payload)→(status, body)"""
    if spec is None:
        return None
    if callable(spec):
        return spec(payload)
    if spec == 'forbidden':
        return 403, {'ok': False, 'error': '沒有權限', 'code': 'FORBIDDEN'}
    if spec == 'bad':
        return 200, {'ok': False, 'error': 'BAD_INPUT', 'message': '不支援的動作'}
    return 200, {'ok': True, 'data': daily_payload(payload.get('month'), spec)}
