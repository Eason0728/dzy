// 稽核系統共用格式化純函式（spec.md §5 逐字元契約）
// 同時支援瀏覽器（掛 window.Format）與 node（module.exports）

(function (root) {
  'use strict';

  var MONTH_LABELS = {
    '01': '一月', '02': '二月', '03': '三月', '04': '四月',
    '05': '五月', '06': '六月', '07': '七月', '08': '八月',
    '09': '九月', '10': '十月', '11': '十一月', '12': '十二月'
  };

  // recordKey('sxl-gf', '2026-08') → 'sxl-gf_2026-08'
  function recordKey(store, month) {
    return store + '_' + month;
  }

  // monthLabel('2026-08') → '八月'
  function monthLabel(month) {
    var mm = String(month).split('-')[1];
    return MONTH_LABELS[mm] || '';
  }

  // correctRate(19, 20) → 95（四捨五入整數）
  function correctRate(correct, total) {
    if (!total) return 0;
    return Math.round((correct / total) * 100);
  }

  // anomalyOnlyCounts(異常項數, 標準項數) → {sample_count, correct_count, correct_rate}
  // 「只填異常項」模式用：會計只輸入異常的品項，其餘視同正確，
  // 分母固定＝標準項數（預設 20），所以 1 項異常 → 19/20 → 95。
  // 異常項數超過標準項數時 correct_count 夾在 0（不產生負數），由前端另外擋下送出。
  function anomalyOnlyCounts(anomalyCount, sampleSize) {
    var total = Number(sampleSize) > 0 ? Number(sampleSize) : 20;
    var anomalies = Math.max(0, Number(anomalyCount) || 0);
    var correct = Math.max(0, total - anomalies);
    return {
      sample_count: total,
      correct_count: correct,
      correct_rate: correctRate(correct, total)
    };
  }

  // buildAnomalyText(details) → 只取 verdict==='異常' 的項，依傳入順序編號
  // 格式：{序號}.{品項}:盤點{盤點數}{單位}，覆盤{複盤數}{單位}，多筆以 '\n' 連接
  function buildAnomalyText(details) {
    var list = (details || []).filter(function (d) {
      return d.verdict === '異常';
    });
    var lines = list.map(function (d, i) {
      return (i + 1) + '.' + d.item + ':盤點' + d.book_qty + d.unit +
        '，覆盤' + d.recount_qty + d.unit;
    });
    return lines.join('\n');
  }

  // ── 營運稽核表（2026-08-11 新增；與上面的月初盤點抽查是兩套獨立統計）──────────

  // opsCounts(details, total) → {total, pass, fail, pending, track, pass_rate}
  // details: [{verdict:'合格'|'未完成'|'未檢查', track:bool}]，total＝檢查表細項總數。
  // 合格率分母固定＝total（細項總數），**未檢查的項目算在分母裡**——
  // 沒檢查完的稽核不該顯示 100%，這是刻意的（跟盤點那套「只填異常項」的固定分母同精神）。
  function opsCounts(details, total) {
    var list = details || [];
    var denom = Number(total) > 0 ? Number(total) : list.length;
    var pass = 0, fail = 0, track = 0;
    list.forEach(function (d) {
      if (d.verdict === '合格') pass++;
      else if (d.verdict === '未完成') fail++;
      if (d.track) track++;
    });
    return {
      total: denom,
      pass: pass,
      fail: fail,
      pending: Math.max(0, denom - pass - fail),
      track: track,
      pass_rate: correctRate(pass, denom)
    };
  }

  // buildOpsSummary(details) → 只取 verdict==='未完成' 的項，依傳入順序編號
  // 格式：{序號}.{群組}－{檢查項目}:{說明}，多筆以 '\n' 連接（冒號半形，同 buildAnomalyText）
  // 沒填說明就只到項目名為止，不留一個孤零零的冒號。
  function buildOpsSummary(details) {
    var list = (details || []).filter(function (d) {
      return d.verdict === '未完成';
    });
    var lines = list.map(function (d, i) {
      var head = (i + 1) + '.' + (d.group || '') + '－' + (d.text || '');
      var note = (d.note || '').trim();
      return note ? head + ':' + note : head;
    });
    return lines.join('\n');
  }

  // ── 總覽外觀用的純函式（2026-12-22 管理部門改外觀；只算畫面要顯示的數字，不改任何資料） ──────

  // scoreTier(rate) → 'a'（95 以上）｜'b'（90–94）｜'c'（80–89）｜'d'（未滿 80）｜''（不是數字）
  // 總覽 12 個月表的格子依分數上色用；80 剛好算 c（橘），d 是「未滿 80」。
  function scoreTier(rate) {
    if (rate === '' || rate === null || rate === undefined) return '';
    var n = Number(rate);
    if (isNaN(n)) return '';
    if (n >= 95) return 'a';
    if (n >= 90) return 'b';
    if (n >= 80) return 'c';
    return 'd';
  }

  // prevMonth('2026-01') → '2025-12'
  function prevMonth(month) {
    var p = String(month).split('-');
    var y = Number(p[0]);
    var m = Number(p[1]);
    if (!y || !m) return '';
    m -= 1;
    if (m < 1) { m = 12; y -= 1; }
    return y + '-' + (m < 10 ? '0' : '') + m;
  }

  // overviewSummary({stores, records, month, rateKey}) → 這個月的進度摘要
  //   stores：[{code,name,order}]（已經是這個人看得到的店）；records：盤點用 records／營運用 ops_records；
  //   month：'YYYY-MM'（本月）；rateKey：'correct_rate'（盤點）｜'pass_rate'（營運）。
  //   回傳 { total, done, rest, due, pending:[{code,name,last}], avg, prevAvg, low:[{code,name,rate}] }
  //   · done＝這個月「已稽核」的店數；rest＝這個月「輪休」（畫面叫不抽查）的店數；due＝total − rest（應做幾家）
  //   · pending＝這個月既沒有已稽核也沒有輪休紀錄的店（同首頁徽章 pendingNodes 的算法），last＝上一次已稽核 {month, rate, record_key}｜null
  //   · avg／prevAvg＝這個月／上個月已稽核分數的平均（四捨五入整數）；沒有就是 null
  //   · low＝這個月已稽核、分數未滿 90 的店，分數低的排前面
  function overviewSummary(o) {
    var stores = (o.stores || []).slice().sort(function (a, b) { return a.order - b.order; });
    var records = o.records || [];
    var rateKey = o.rateKey;
    var month = o.month;
    var byKey = {};
    records.forEach(function (r) { byKey[r.store + '_' + r.month] = r; });

    function numRate(r) {
      if (!r || r[rateKey] === '' || r[rateKey] === null || r[rateKey] === undefined) return null;
      var n = Number(r[rateKey]);
      return isNaN(n) ? null : n;
    }
    function avgOf(m) {
      var sum = 0, n = 0;
      stores.forEach(function (s) {
        var r = byKey[s.code + '_' + m];
        if (r && r.status === '已稽核' && numRate(r) !== null) { sum += numRate(r); n++; }
      });
      return n ? Math.round(sum / n) : null;
    }
    function lastBefore(code) {
      var best = null;
      records.forEach(function (r) {
        if (r.store !== code || r.status !== '已稽核' || numRate(r) === null) return;
        if (r.month >= month) return;
        if (!best || r.month > best.month) best = { month: r.month, rate: numRate(r), record_key: r.record_key };
      });
      return best;
    }

    var done = 0, rest = 0, pending = [], low = [];
    stores.forEach(function (s) {
      var r = byKey[s.code + '_' + month];
      if (r && r.status === '已稽核') {
        done++;
        if (numRate(r) !== null && numRate(r) < 90) low.push({ code: s.code, name: s.name, rate: numRate(r) });
      } else if (r && r.status === '輪休') {
        rest++;
      } else {
        pending.push({ code: s.code, name: s.name, last: lastBefore(s.code) });
      }
    });
    low.sort(function (a, b) { return a.rate - b.rate; });
    return {
      total: stores.length,
      done: done,
      rest: rest,
      due: stores.length - rest,
      pending: pending,
      avg: avgOf(month),
      prevAvg: avgOf(prevMonth(month)),
      low: low
    };
  }

  // opsTrackSummary({stores, records, details}) → {count, stores}
  // 營運稽核「追蹤中」：每家店最新一筆已稽核紀錄裡 track===true 的明細列數，加總（算法同 modules/audit-ops/index.js 的 badge）。
  // byStore[code]＝那一家的項數；stores＝有追蹤項目的店數。
  function opsTrackSummary(o) {
    var codes = {};
    (o.stores || []).forEach(function (s) { codes[s.code] = true; });
    var latest = {};
    (o.records || []).forEach(function (r) {
      if (r.status !== '已稽核' || !codes[r.store]) return;
      var prev = latest[r.store];
      if (!prev || r.month > prev.month) latest[r.store] = r;
    });
    var byStore = {};
    var count = 0, n = 0;
    Object.keys(latest).forEach(function (code) {
      var key = latest[code].record_key;
      var c = (o.details || []).filter(function (d) { return d.record_key === key && d.track === true; }).length;
      byStore[code] = c;
      count += c;
      if (c > 0) n++;
    });
    return { count: count, stores: n, byStore: byStore };
  }

  // ── 手機版總覽（2026-12-23 手機版改版；只算畫面文字，不改任何資料） ─────────────

  // yearList('2027-01') → ['2026','2027']：資料從 2026 開始，一路列到「現在」那一年（跨年不用再改程式）。
  function yearList(currentMonthStr) {
    var cur = Number(String(currentMonthStr).slice(0, 4)) || 2026;
    var out = ['2026'];
    for (var y = 2027; y <= cur; y++) out.push(String(y));
    return out;
  }

  // mobileSentence({summary（overviewSummary 的回傳）, month（本月）, verb:'盤點'|'稽核', restText:'不抽查'|'輪休', trackCount?（營運稽核才給）})
  // → {title, sub}：手機總覽第一句。trackCount 沒給＝盤點抽查（小字講期限與進度）。
  function mobileSentence(o) {
    var s = o.summary;
    var m = Number(String(o.month).slice(5));
    var verb = o.verb;
    var hasTrack = typeof o.trackCount === 'number';
    var track = !hasTrack ? '' : (o.trackCount > 0 ? o.trackCount + ' 項追蹤未完成' : '沒有追蹤中的項目');
    var progress = s.done + ' / ' + s.due + ' 家';
    var rest = s.rest > 0 ? '（另有 ' + s.rest + ' 家本月' + o.restText + '）' : '';
    if (!s.total) return { title: '目前沒有門市', sub: track };
    if (s.pending.length) {
      return {
        title: m + ' 月還有 ' + s.pending.length + ' 家沒' + verb,
        sub: (hasTrack ? track : '月底前要完成') + '，目前 ' + progress + rest
      };
    }
    var lead = hasTrack ? track + '，' : '';
    if (!s.due) return { title: m + ' 月沒有要' + verb + '的店', sub: lead + s.rest + ' 家本月都' + o.restText };
    return { title: m + ' 月都' + verb + '完了', sub: lead + '本月 ' + progress + '已完成' + rest };
  }

  // monthText('2026-07', '2026-12') → '7 月'；不同年帶年份：monthText('2026-12', '2027-01') → '2026 年 12 月'
  function monthText(month, currentMonthStr) {
    var y = String(month).slice(0, 4);
    var m = Number(String(month).slice(5)) + ' 月';
    return y === String(currentMonthStr).slice(0, 4) ? m : y + ' 年 ' + m;
  }

  // opsTrackItems({stores, records, details}) → [{store, name, month, text, record_key}]
  // 跟 opsTrackSummary 同一套算法（每家店最新一筆已稽核紀錄裡 track===true 的明細），只是逐列列出、照店的順序。
  function opsTrackItems(o) {
    var latest = {};
    (o.records || []).forEach(function (r) {
      if (r.status !== '已稽核') return;
      var prev = latest[r.store];
      if (!prev || r.month > prev.month) latest[r.store] = r;
    });
    var out = [];
    (o.stores || []).slice().sort(function (a, b) { return a.order - b.order; }).forEach(function (s) {
      var r = latest[s.code];
      if (!r) return;
      (o.details || []).forEach(function (d) {
        if (d.record_key === r.record_key && d.track === true) {
          out.push({ store: s.code, name: s.name, month: r.month, text: d.text, record_key: r.record_key });
        }
      });
    });
    return out;
  }

  var Format = {
    yearList: yearList,
    mobileSentence: mobileSentence,
    monthText: monthText,
    opsTrackItems: opsTrackItems,
    recordKey: recordKey,
    monthLabel: monthLabel,
    correctRate: correctRate,
    anomalyOnlyCounts: anomalyOnlyCounts,
    buildAnomalyText: buildAnomalyText,
    opsCounts: opsCounts,
    buildOpsSummary: buildOpsSummary,
    scoreTier: scoreTier,
    prevMonth: prevMonth,
    overviewSummary: overviewSummary,
    opsTrackSummary: opsTrackSummary
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Format;
  } else {
    root.Format = Format;
  }
})(typeof window !== 'undefined' ? window : this);
