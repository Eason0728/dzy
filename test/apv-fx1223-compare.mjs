// node test/apv-fx1223-compare.mjs —— 表單簽核四件的「新舊對照」（2026-12-24 fx1223 APV）
//   同一批隨機送單（每個種子 400 步：個人代墊／單位請款／人事調薪／差旅、核准、退回再送、撤回、同 client_id 重送、上傳）
//   分別丟進「修正前 .gs」（APV_GS_DIR）與「修正後 .gs」（本 repo），逐步比對結果、最後比對每張單的內容。
//   階段 A（乾淨）：不放任何會觸發這四件的輸入 → 必須「逐步、逐張單完全相同」。
//   階段 B（混合）：放進這四件的輸入（過遠日期、同 client_id 改內容、同一份照片重複附、大量沒用到的上傳）→ 差異只能落在這四類，且樣式要對。
//   預期值不 import 被測的模組：這裡只比兩個版本的輸出；四類差異的「應該長怎樣」由本檔照規格寫死。
//   用法：APV_GS_DIR=<修正前 .gs 資料夾> [SEEDS=11,22,33] [N=400] node test/apv-fx1223-compare.mjs
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import crypto from 'node:crypto';
import { freshApp, post, advBody, rowsOf, tp, J, TRAVEL_DAY } from './fixtures/apv-adv-harness.mjs';

const OLD_DIR = process.env.APV_GS_DIR;
if (!OLD_DIR) { console.error('要設 APV_GS_DIR（修正前的 .gs 資料夾）'); process.exit(2); }
const SEEDS = (process.env.SEEDS || '11,22,33').split(',').map(Number);
const N = Number(process.env.N || 400);
// 送單人（各店計時／正職／店長、辦公室、總部各部門、央廚…）；人多一點，每人每天的上傳額度才不會被灌爆而讓階段 A 失準
const SENDERS = ['DZY922', 'DZY901', 'DZY902', 'DZY916', 'DZY913', 'DZY918', 'DZY907', 'DZY908', 'DZY914', 'DZY915', 'DZY917', 'DZY919', 'DZY920', 'DZY921', 'DZY924', 'DZY925', 'DZY926', 'DZY911', 'DZY909', 'DZY912'];
const QUOTA_EMP = 'DZY923';   // 只在階段 B 用來灌「沒用到的上傳」與額度（不在送單人名單裡）
const sha = (s) => crypto.createHash('sha256').update('cmp-' + s).digest('hex');

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const NOW = tp('2026-12-15 10:00');
const DAY = 86400000;

// ── 產生步驟（兩個版本吃同一份）──
function gen(seed, mixed, n) {
  const R = rng(seed);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
  const pick = (a) => a[Math.floor(R() * a.length)];
  const steps = [];
  let fileKey = 0;
  const goodDate = () => ymd(NOW + ri(-170, 170) * DAY);
  const badDate = () => (R() < 0.5 ? ymd(NOW - ri(420, 900) * DAY) : ymd(NOW + ri(420, 900) * DAY));
  const amount = () => { const r = R(); return r < 0.04 ? pick([0, -5, 1.5]) : r < 0.5 ? ri(50, 1999) : r < 0.8 ? ri(2000, 9999) : r < 0.97 ? ri(10000, 49999) : ri(50000, 400000); };
  const newFiles = (k, dupe) => { const a = []; for (let i = 0; i < k; i++) a.push({ k: 'f' + (++fileKey), sha: sha(seed + '-' + fileKey) }); if (dupe && a.length >= 2) a[1] = { k: 'f' + (++fileKey), sha: a[0].sha }; return a; };
  const pool = [];   // 兩邊都會建出來的單（步驟編號）
  const submitted = [];   // 可以拿來「同 client_id 重送」的步驟
  const mkSubmit = (emp, tag) => {
    const idx = steps.length;
    const type = pick(['advance', 'advance', 'advance', 'unitpay', 'personnel', 'travel']);
    const oor = tag === 'oor';
    const st = { t: 'submit', idx, emp, cid: 'cmp-' + seed + '-' + String(idx).padStart(4, '0'), type, tag: tag || '', files: [] };
    if (type === 'advance') { st.body = advBody(amount(), { spend_date: oor ? badDate() : goodDate(), category: pick(['supplies', 'transport', 'repair', 'food', 'misc']), desc: '測試說明' + ri(1, 99) }); st.files = newFiles(ri(1, 5), tag === 'dupfile'); }
    else if (type === 'unitpay') { st.body = { pay_date: oor ? badDate() : goodDate(), category: pick(['supplies', 'repair', 'misc']), amount: amount(), desc: '測試用品' + ri(1, 99), vendor_name: pick(['測試廠商甲', '測試廠商乙']) }; st.files = newFiles(ri(1, 5), tag === 'dupfile'); }
    else if (type === 'personnel') { st.emp = 'DZY902'; st.subject = pick(['DZY901', 'DZY922', 'DZY918']); st.body = { kind: 'raise', effective: oor ? badDate() : goodDate(), from: {}, to: { pay: ri(30000, 60000) }, reason: '測試調薪' }; }
    else { st.type = 'travel'; st.amount = ri(30, 200); st.emp = pick(['DZY922', 'DZY901']); if (oor || tag === 'dupfile') { st.type = 'advance'; st.body = advBody(amount(), { spend_date: oor ? badDate() : goodDate() }); st.files = newFiles(2, tag === 'dupfile'); } }
    steps.push(st);
    if (!tag) { pool.push(idx); submitted.push(idx); }
    return st;
  };
  for (let i = 0; i < n; i++) {
    const r = R();
    if (r < 0.40) mkSubmit(pick(SENDERS), '');
    else if (r < 0.62 && pool.length) steps.push({ t: 'decide', idx: steps.length, form: pick(pool), how: R() < 0.7 ? 'approve' : 'reject' });
    else if (r < 0.70 && pool.length) { const f = pick(pool); const s0 = steps[f]; const body = s0.type === 'advance' ? advBody(amount(), { spend_date: goodDate() }) : s0.type === 'unitpay' ? { pay_date: goodDate(), category: 'supplies', amount: amount(), desc: '再送', vendor_name: '測試廠商甲' } : null; if (body) steps.push({ t: 'resubmit', idx: steps.length, form: f, body, files: newFiles(ri(1, 3), false), tag: '' }); }
    else if (r < 0.74 && pool.length) steps.push({ t: 'withdraw', idx: steps.length, form: pick(pool) });
    else if (r < 0.82 && submitted.length) { const o = steps[pick(submitted)]; if (o.type !== 'travel' || true) steps.push({ t: 'retry', idx: steps.length, of: o.idx, tag: '', changed: false }); }
    else if (r < 0.86) { const f = pick(pool.length ? pool : [0]); steps.push({ t: 'list', idx: steps.length, emp: pick(SENDERS) }); void f; }
    else if (mixed) {
      const q = R();
      if (q < 0.30) mkSubmit(pick(SENDERS), 'oor');
      else if (q < 0.45 && pool.length) { const f = pick(pool); const s0 = steps[f]; if (s0.type === 'advance') { steps.push({ t: 'resubmit', idx: steps.length, form: f, body: advBody(amount(), { spend_date: badDate() }), files: newFiles(1, false), tag: 'oor' }); pool.splice(pool.indexOf(f), 1); } }
      else if (q < 0.70 && submitted.length) { const o = steps[pick(submitted)]; steps.push({ t: 'retry', idx: steps.length, of: o.idx, tag: 'retry-changed', changed: true }); }
      else if (q < 0.90) mkSubmit(pick(SENDERS), 'dupfile');
      else { steps.push({ t: 'churn', idx: steps.length, emp: QUOTA_EMP, n: ri(20, 100), tag: 'churn' }); steps.push({ t: 'submit', idx: steps.length, emp: QUOTA_EMP, cid: 'cmp-' + seed + '-q' + steps.length, type: 'advance', body: advBody(ri(100, 900), { spend_date: goodDate() }), files: newFiles(2, false), tag: 'churn' }); }
    } else mkSubmit(pick(SENDERS), '');
  }
  return steps;
}

// ── 執行（對一個版本）──
function runWorld(dir, steps) {
  const app = freshApp({ on: '1', v2: '1', travel: '1', dir, now: NOW });
  const fid = {};      // 步驟編號 → 單號
  const fkey = {};     // 單號 → 步驟編號（第一次建單的步驟）
  const upl = {};      // 符號檔 → 檔號
  const sentBody = {}; // 步驟編號 → 實際送出的 body（retry 用）
  const out = [];
  let lastDay = -1;
  const DAYS_PER = 60;   // 每 60 步過一天（台北日期換日），每人每天的上傳額度重算；兩個版本吃同樣的時鐘
  const up = (emp, f) => {
    if (upl[f.k]) return upl[f.k];
    const r = app.sb.apvFileRegister_(emp, { kind: 'receipt', bytes: 1000, sha256: f.sha });
    if (!r.ok) return { err: r.error };
    if (!app.sb.apvFileCommit_(r.id).ok) return { err: 'commit' };
    upl[f.k] = r.id;
    return r.id;
  };
  const upAll = (emp, files) => { const ids = []; for (const f of files) { const id = up(emp, f); if (typeof id === 'object') return { err: id.err }; ids.push(id); } return { ids }; };
  const note = (id, idx) => { if (id && !fkey[id]) fkey[id] = idx; return id ? 'S' + fkey[id] : ''; };
  const norm = (r, idx) => r.ok ? { ok: true, id: note(r.data && r.data.id, idx), status: r.data && r.data.status, rev: r.data && r.data.rev, route: r.data && r.data.route && (r.data.route.steps || []).map((s) => s.role + ':' + s.status).join(',') } : { ok: false, error: r.error };
  // 差旅單的明細（同 harness 的 travelBody，但收據的內容雜湊由步驟編號決定，兩個版本才會一樣）
  const travelBodyOf = (s) => {
    const iso = (ms) => new Date(ms).toISOString();
    const sn = app.sb.apvTravelSnapPut_(s.emp, [{ date: TRAVEL_DAY, state: 'none', fetched_at: iso(app.now - 60000), fresh_at: iso(app.now - 60000), rows: [] }]);
    if (!sn.ok) throw new Error('snap 失敗 ' + J(sn));
    const r = app.sb.apvFileRegister_(s.emp, { kind: 'receipt', bytes: 1000, sha256: sha('travel-' + s.idx) });
    if (!r.ok) return { err: r.error };
    if (!app.sb.apvFileCommit_(r.id).ok) return { err: 'commit' };
    return { v: 1, date_from: TRAVEL_DAY, date_to: TRAVEL_DAY, desc: '測試出差事由', items: [{ k: 'transit', date: TRAVEL_DAY, mode: 'metro', paid: s.amount, file: r.id, note: '測試捷運' }] };
  };
  const doSubmit = (s, cid, body, ids) => {
    if (s.type === 'travel') { if (!sentBody[s.idx]) sentBody[s.idx] = travelBodyOf(s); if (sentBody[s.idx].err) return { ok: false, error: 'upload:' + sentBody[s.idx].err }; return post(app, s.emp, 'apvSubmit', { client_id: cid, type: 'travel', body: sentBody[s.idx] }); }
    return post(app, s.emp, 'apvSubmit', { client_id: cid, type: s.type, body, files: ids, ...(s.subject ? { subject: s.subject } : {}) });
  };
  for (const s of steps) {
    const day = Math.floor(s.idx / DAYS_PER);
    if (day !== lastDay) {   // 換日：照正式機的做法清掉「上傳超過 24 小時還沒掛上單」的孤兒檔（jobs 每天做）
      app.now = NOW + day * DAY; lastDay = day;
      const l = app.sb.apvFileSweepList_();
      app.sb.apvFileSweepDone_(l.map((x) => x.id));
    }
    app.now = NOW + day * DAY;
    let res;
    if (s.t === 'submit') {
      const u = s.type === 'travel' ? { ids: [] } : upAll(s.emp, s.files);
      if (u.err) res = { ok: false, error: 'upload:' + u.err };
      else { const r = doSubmit(s, s.cid, s.body, u.ids); res = norm(r, s.idx); if (r.ok) fid[s.idx] = r.data.id; sentBody[s.idx] = sentBody[s.idx] || s.body; }
    } else if (s.t === 'retry') {
      const o = steps[s.of];
      if (o.type === 'travel') {
        if (s.changed) { res = { ok: false, error: 'skip' }; }
        else {
          const r = doSubmit(o, o.cid, null, []); res = norm(r, s.idx);
          if (process.env.CMP_DEBUG && !r.ok && r.error === 'dup_changed') {
            const cc = app.sb.apvEnter_(app.tok[o.emp]); const pf = rowsOf(app, 'apv_forms').find((x) => x.id === fid[o.idx]);
            const nn = app.sb.apvNormalize_(cc, 'travel', sentBody[o.idx], [], '', rowsOf(app, 'apv_forms').map((x) => ({ f: x })), pf);
            const rv1 = rowsOf(app, 'apv_revisions').find((x) => x.form_id === pf.id && Number(x.rev) === 1);
            console.error('DEBUG travel retry 步驟', s.idx, 'norm.ok', nn.ok, nn.error, nn.message, '\n  新 items', J(nn.body && nn.body.items && nn.body.items.map((i) => { const c = Object.assign({}, i); delete c.calc; return c; })), '\n  舊 items', J(JSON.parse(rv1.body_json).items.map((i) => { const c = Object.assign({}, i); delete c.calc; return c; })), '\n  date', nn.body && nn.body.date_from, JSON.parse(rv1.body_json).date_from, 'desc', nn.body && nn.body.desc, JSON.parse(rv1.body_json).desc);
          }
        }
      } else {
        const ids = o.files.map((f) => upl[f.k]).filter(Boolean);
        let body = o.body;
        if (s.changed) { body = JSON.parse(J(o.body)); if (body.amount !== undefined) body.amount = Number(body.amount) + 7; else if (body.to) body.to = { pay: body.to.pay + 1000 }; }
        const r = doSubmit(o, o.cid, body, ids);
        res = norm(r, s.idx);
        if (process.env.CMP_DEBUG && !r.ok && r.error === 'dup_changed' && !s.changed) {
          const fid0 = fid[o.idx]; const rv = rowsOf(app, 'apv_revisions').filter((x) => x.form_id === fid0);
          console.error('DEBUG retry-same→dup_changed 步驟', s.idx, '原步驟', J(o).slice(0, 400), '\n  版本們', J(rv.map((x) => ({ rev: x.rev, amount: x.amount, body: x.body_json, files: x.files_json }))).slice(0, 900), '\n  這次 body', J(body), 'ids', J(ids), 'now', app.now);
        }
      }
    } else if (s.t === 'decide') {
      const id = fid[s.form];
      if (!id) res = { skip: 'noref' };
      else {
        const g = post(app, 'admin', 'apvGet', { id });
        if (!g.ok) res = { skip: 'get:' + g.error };
        else if (g.data.form.status !== 'signing') res = { skip: 'status:' + g.data.form.status };
        else {
          const st = g.data.form.route.steps[g.data.form.step];
          const who = st && st.candidates && st.candidates[0] && st.candidates[0].emp;
          if (!who) res = { skip: 'nocand' };
          else { const r = post(app, who, 'apvDecide', { id, rev: g.data.form.rev, step: g.data.form.step, decision: s.how, note: s.how === 'reject' ? '測試退回' : '' }); res = r.ok ? { ok: true, status: r.data.status } : { ok: false, error: r.error }; }
        }
      }
    } else if (s.t === 'resubmit') {
      const id = fid[s.form];
      if (!id) res = { skip: 'noref' };
      else {
        const row = rowsOf(app, 'apv_forms').find((x) => x.id === id);
        if (!row || row.status !== 'rejected') res = { skip: 'status:' + (row && row.status) };
        else {
          const u = upAll(row.sender, s.files);
          if (u.err) res = { ok: false, error: 'upload:' + u.err };
          else { const r = post(app, row.sender, 'apvResubmit', { id, rev: Number(row.rev), step: null, body: s.body, files: u.ids }); res = norm(r, s.idx); }
        }
      }
    } else if (s.t === 'withdraw') {
      const id = fid[s.form];
      if (!id) res = { skip: 'noref' };
      else {
        const row = rowsOf(app, 'apv_forms').find((x) => x.id === id);
        if (!row || row.status !== 'signing') res = { skip: 'status:' + (row && row.status) };
        else { const r = post(app, row.sender, 'apvWithdraw', { id, rev: Number(row.rev), step: Number(row.step) }); res = r.ok ? { ok: true, status: r.data.status } : { ok: false, error: r.error }; }
      }
    } else if (s.t === 'list') {
      const r = post(app, s.emp, 'apvMine', {});
      res = r.ok ? { ok: true, n: (r.data.forms || r.data.list || []).length } : { ok: false, error: r.error };
    } else if (s.t === 'churn') {
      let okN = 0, err = '';
      for (let i = 0; i < s.n; i++) { const r = app.sb.apvFileRegister_(s.emp, { kind: 'receipt', bytes: 1000, sha256: sha('churn-' + s.idx + '-' + i) }); if (r.ok) { app.sb.apvFileCommit_(r.id); okN++; } else { err = r.error; break; } }
      res = { okN, err };
    }
    out.push(res);
  }
  // 最後的單據內容（檔號換成符號檔的內容雜湊；單號換成步驟編號）
  const shaOf = {}; rowsOf(app, 'apv_files').forEach((f) => { shaOf[f.id] = f.sha256.slice(0, 6); });
  const forms = {};
  rowsOf(app, 'apv_forms').forEach((f) => {
    const key = 'S' + (fkey[f.id] === undefined ? f.id : fkey[f.id]);
    const bound = rowsOf(app, 'apv_files').filter((x) => x.form_id === f.id && x.state === 'bound').map((x) => shaOf[x.id]).sort();
    const evs = rowsOf(app, 'apv_events').filter((e) => e.form_id === f.id).map((e) => e.action).join(',');
    const body = String(f.body_json).replace(/"(F[0-9A-Z]{8,24})"/g, (_m, id) => '"' + (shaOf[id] || id) + '"');
    forms[key] = { type: f.type, status: f.status, amount: f.amount, step: f.step, rev: f.rev, sender: f.sender, body, evs, bound: bound.join('|'), nbound: bound.length };
  });
  return { out, forms };
}

// ── 比對 ──
let totalSteps = 0, totalDiff = 0, unexpected = 0;
const classes = {};
function bump(k) { classes[k] = (classes[k] || 0) + 1; }
function compare(seed, mixed, steps, A, B) {
  const label = (mixed ? 'B 混合' : 'A 乾淨') + ' 種子 ' + seed;
  let diffs = 0, unexp = 0;
  steps.forEach((s, i) => {
    totalSteps++;
    const a = A.out[i], b = B.out[i];
    if (J(a) === J(b)) return;
    diffs++; totalDiff++;
    let cls = '';
    if (s.t === 'list') {   // 「我的申請」張數：差的就是前面已歸類的那幾張（舊版多建的過遠日期單、舊版被額度擋掉而新版有的單）
      let delta = 0;
      for (let j = 0; j < i; j++) {
        const sj = steps[j];
        if (sj.t !== 'submit' || sj.emp !== s.emp) continue;
        if (sj.tag === 'oor' && A.out[j].ok && !B.out[j].ok) delta++;
        if (sj.tag === 'churn' && B.out[j].ok && !A.out[j].ok) delta--;
      }
      if (a.ok && b.ok && a.n - b.n === delta) cls = '「我的申請」張數差＝前面已歸類的那幾張單（①舊版多建的、④舊版被額度擋掉的）';
    } else if (s.t === 'submit' && s.tag === 'oor' && a.ok && !b.ok && b.error === 'bad_request') cls = '①日期過遠：舊版建單、新版 bad_request';
    else if (s.t === 'submit' && s.tag === 'oor' && !a.ok && !b.ok && b.error === 'bad_request') cls = '①日期過遠且另有欄位不合法：兩版都擋、新版先講日期（錯誤碼不同）';
    else if (s.t === 'resubmit' && s.tag === 'oor' && !a.ok && !b.ok && b.error === 'bad_request') cls = '①日期過遠且另有欄位不合法（改完再送）：兩版都擋、新版先講日期（錯誤碼不同）';
    else if (s.t === 'resubmit' && s.tag === 'oor' && a.ok && !b.ok && b.error === 'bad_request') cls = '①日期過遠（改完再送）：舊版通過、新版 bad_request';
    else if (s.t === 'retry' && s.tag === 'retry-changed' && a.ok && !b.ok && b.error === 'dup_changed') cls = '②同 client_id 改內容：舊版悄悄回舊單、新版 dup_changed';
    else if (s.t === 'churn' && s.tag === 'churn' && (a.okN || 0) <= (b.okN || 0)) cls = '④沒用到的上傳：舊版 60 張擋、新版放行';
    else if (s.t === 'churn' && s.tag === 'churn' && b.err === 'quota' && b.okN < a.okN) cls = '④沒用到的上傳：新版改由「沒掛上的同時 120 張」上限擋（之前堆著還沒清的算進去）';
    else if (s.tag === 'churn' && (a.error || '').startsWith('upload:quota') && b.ok) cls = '④沒用到的上傳之後，舊版連附照片送單都被額度擋、新版正常送出';
    else if (s.tag === 'churn' && s.t === 'submit' && a.ok && (b.error || '').startsWith('upload:quota')) cls = '④灌了一堆沒用到的上傳之後，新版被「沒掛上的同時 120 張」上限擋（舊版是當天 60 張還沒滿）';
    if (cls) bump(cls); else { unexp++; unexpected++; if (unexp <= 8) console.error('  未預期差異 [' + label + '] 步驟 ' + i + ' ' + J(s).slice(0, 200) + '\n    舊=' + J(a) + '\n    新=' + J(b)); }
  });
  // 單據內容
  const keys = new Set([...Object.keys(A.forms), ...Object.keys(B.forms)]);
  let formDiff = 0, formN = 0;
  for (const k of keys) {
    formN++;
    const a = A.forms[k], b = B.forms[k];
    if (J(a) === J(b)) continue;
    const st = steps[Number(k.slice(1))];
    let cls = '';
    const oorResub = steps.some((x) => x.t === 'resubmit' && x.tag === 'oor' && 'S' + x.form === k);
    const churnForm = st && st.tag === 'churn';
    if (a && b && oorResub && a.rev > b.rev) cls = '①日期過遠（改完再送）：舊版的單被改成過遠日期、新版擋下（單維持被退回）';
    else if (a && !b && churnForm) cls = '④灌了一堆沒用到的上傳之後：新版被「沒掛上的同時 120 張」上限擋、單沒建出來';
    else if (a && !b && st && st.tag === 'oor') cls = '①日期過遠：舊版有這張單、新版沒有';
    else if (a && b && st && st.tag === 'dupfile' && J({ ...a, bound: '', nbound: 0 }) === J({ ...b, bound: '', nbound: 0 }) && b.nbound < a.nbound && b.nbound === new Set(b.bound.split('|')).size) cls = '③同一份照片重複：新版只掛一次';
    else if (a && b && st && st.tag === '' && J({ ...a, bound: '', nbound: 0 }) === J({ ...b, bound: '', nbound: 0 }) && b.nbound <= a.nbound && b.bound === [...new Set(a.bound.split('|'))].sort().join('|') && a.nbound !== b.nbound) cls = '③同一份照片重複（正常單裡剛好抽到同雜湊）：新版只掛一次';
    else if (a && b && st && st.tag === 'churn') cls = '④沒用到的上傳之後的單（舊版因額度擋掉、新版有）';
    else if (!a && b && st && st.tag === 'churn') cls = '④沒用到的上傳之後的單（舊版因額度擋掉、新版有）';
    formDiff++;
    if (cls) bump(cls); else { unexpected++; console.error('  未預期的單據差異 [' + label + '] ' + k + '\n    舊=' + J(a) + '\n    新=' + J(b)); }
  }
  console.log(`${label}：步驟 ${steps.length} 步、單據 ${formN} 張；逐步差異 ${diffs} 步、單據內容差異 ${formDiff} 張；未預期 ${unexp + 0}`);
}

for (const mixed of (process.env.ONLY_A ? [false] : [false, true])) {
  for (const seed of SEEDS) {
    const steps = gen(seed * (mixed ? 7 : 3) + (mixed ? 1 : 0), mixed, N);
    const A = runWorld(OLD_DIR, steps), B = runWorld(undefined, steps);
    if (!mixed) {
      // 乾淨階段：整份結果逐位元相同
      const same = J(A.out) === J(B.out) && J(A.forms) === J(B.forms);
      console.log(`A 乾淨 種子 ${seed}：步驟 ${steps.length} 步、單據 ${Object.keys(A.forms).length} 張；整份結果${same ? '完全相同' : '【有差異】'}`);
      totalSteps += steps.length;
      if (!same) { unexpected++; compare(seed, mixed, steps, A, B); totalSteps -= steps.length; }
    } else compare(seed, mixed, steps, A, B);
    // 統計一下送單成功數
    const okN = A.out.filter((x, i) => steps[i].t === 'submit' && x && x.ok).length;
    console.log(`   （舊版成功送出 ${okN} 張；各步驟種類：${J(steps.reduce((m, s) => { m[s.t] = (m[s.t] || 0) + 1; return m; }, {}))}）`);
  }
}
console.log('\n差異歸類：'); Object.keys(classes).sort().forEach((k) => console.log('  ' + classes[k] + ' 筆：' + k));
console.log(`\n共 ${totalSteps} 步、逐步差異 ${totalDiff} 步，未預期差異 ${unexpected} 項`);
process.exit(unexpected ? 1 : 0);
