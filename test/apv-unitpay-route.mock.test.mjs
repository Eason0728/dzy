// node test/apv-unitpay-route.mock.test.mjs —— 單位請款固定三關（2026-12-23 主管定案；docs/approvals/spec.md 第 18 節）
//   不分金額：單位主管（總部→執行長；門市、品牌辦公室→同品牌營運總監；央廚→廚藝總監）→ 單位會計（即時查設定）→ 財務部主管。
//   開關 APV_UNITPAY_V2_ON 恰好 '1' 才走；全部經 doPost（跟正式站同一條路），名單與會計設定都用假資料。
// ⚠ 姓名、編號全是假資料；dzy 是 public repo。
'use strict';
import { freshApp, peopleWith, J, eq, counter, post, send, decide, formRow, eventsOf, rowsOf, upload, HOUR } from './fixtures/apv-adv-harness.mjs';

const T = counter();
const ok = T.ok;
// 多兩位財務部同仁當會計；DZY909（財務部同仁）負責墨竹亭與總部，DZY928 負責小辛辣與央廚；DZY929 備用
const ACCTS = [['DZY928', '測試尾', 'remit', 'dzy-hq', 'fin', 'hs'], ['DZY929', '測試箕', 'staff', 'dzy-hq', 'fin', 'hs']];
const NO912 = { DZY912: null };   // 財務部主管只留總經理兼任（＝圖上的情形）；DZY912 另在需要時放回來
const UNIT_ACCT = { 'mzt-gf': ['DZY909'], 'mzt-hq': ['DZY909'], 'dzy-hq': ['DZY909'], 'mala-gf': ['DZY928'], 'mala-hq': ['DZY928'], ck: ['DZY928'] };

function setAcct(app, unit, emps) {
  const cur = rowsOf(app, 'apv_accountants').find((r) => r.unit === unit);
  app.now += 1000;
  const r = post(app, 'admin', 'apvAcctSave', { unit, emps, expected_updated_at: cur ? Number(cur.updated_at) : 0 });
  if (!r.ok) throw new Error('設會計失敗 ' + J(r));
}
function mk(o) {
  o = o || {};
  const app = freshApp({ people: peopleWith(Object.assign({}, NO912, o.chg), ACCTS.concat(o.add || [])), v2: '1', on: '1', now: o.now });
  if (o.sw !== null) app.props.APV_UNITPAY_V2_ON = o.sw === undefined ? '1' : o.sw;
  const accts = o.accts || UNIT_ACCT;
  Object.keys(accts).forEach((u) => setAcct(app, u, accts[u]));
  return app;
}
const upBody = (amount) => ({ pay_date: '2026-12-25', category: 'repair', amount, desc: '測試維修', vendor_name: '範例冷凍行' });
const sendUp = (app, emp, amount) => send(app, emp, amount || 8600, { type: 'unitpay', body: upBody(amount || 8600) });
const form = (app, id) => post(app, 'admin', 'apvGet', { id }).data.form;
const candsOf = (app, id) => { const g = form(app, id); return g.step === null ? [] : g.route.steps[g.step].candidates.map((x) => x.emp); };
/** 路線一行字：gate/role:狀態（候選人或簽的人） */
const line = (steps) => steps.map((s) => (s.gate === 'unit_head' ? '主管' : s.gate === 'unit_acct' ? '會計' : '財務') + '[' + s.role + ']' +
  (s.status === 'pending' ? '=' + (s.candidates || []).map((c) => c.emp).join('/') : s.status === 'done' ? '✓' + s.by + (s.self ? '本人' : '') + (s.dup ? '併' : '') : '略')).join(' ');
const preview = (app, emp, amount) => { const p = { type: 'unitpay' }; if (amount !== undefined) p.amount = amount; return post(app, emp, 'apvRoutePreview', p); };
const staffSet = (app, emp, key, val) => { const r = app.sheets.staff._data.find((x) => x[app.sb.STF_COL.emp_no] === emp); r[app.sb.STF_COL[key]] = val; };
/** 一路簽到底：每關由第一位候選人簽。回實際按核准的人 */
function signAll(app, id) {
  const who = [];
  for (let n = 0; n < 8 && form(app, id).status === 'signing'; n++) {
    const c = candsOf(app, id)[0];
    app.now += 60000;
    const r = decide(app, c, id, 'approve');
    if (!r.ok) throw new Error('簽不下去 ' + J(r));
    who.push(c);
  }
  return who;
}
const reassign = (app, id, to, who) => { const g = form(app, id); return post(app, who || 'DZY911', 'apvReassign', { id, rev: g.rev, step: g.step, to, reason: '測試改派' }); };
const resubmit = (app, emp, id, amount) => post(app, emp, 'apvResubmit', { id, rev: Number(formRow(app, id).rev), step: null, body: upBody(amount || 900), files: [upload(app, emp)] });
const withdraw = (app, emp, id) => { const g = form(app, id); return post(app, emp, 'apvWithdraw', { id, rev: g.rev, step: g.step }); };
const inTodo = (app, emp, id) => post(app, emp, 'apvTodo', {}).data.sign.some((f) => f.id === id);

// ---- A 每一種送件人（含圖上 7 種）× 金額：路線、預覽＝送出、誰實際按了核准 ----
{
  const WANT = [
    // [送件人, 說明, 預覽／送出的路線, 實際按核准的人]
    ['DZY901', '門市正職', '主管[adv_ops]=DZY903 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY903,DZY928,DZY904'],
    ['DZY922', '門市計時', '主管[adv_ops]=DZY903 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY903,DZY928,DZY904'],
    ['DZY902', '小辛辣店長（圖 2）：店長自己不簽', '主管[adv_ops]=DZY903 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY903,DZY928,DZY904'],
    ['DZY913', '墨竹亭店長（圖 1）', '主管[adv_ops]=DZY924 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY924,DZY909,DZY904'],
    ['DZY925', '門市區經理', '主管[adv_ops]=DZY924 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY924,DZY909,DZY904'],
    ['DZY916', '品牌辦公室區督導', '主管[adv_ops]=DZY903 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY903,DZY928,DZY904'],
    ['DZY923', '品牌辦公室行政', '主管[adv_ops]=DZY903 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY903,DZY928,DZY904'],
    ['DZY918', '央廚正職', '主管[adv_ck]=DZY920 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY920,DZY928,DZY904'],
    ['DZY919', '央廚廠長', '主管[adv_ck]=DZY920 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY920,DZY928,DZY904'],
    ['DZY915', '總部部門總監（圖 3）', '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY905,DZY909,DZY904'],
    ['DZY914', '總部部門同仁：部門總監不簽', '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY905,DZY909,DZY904'],
    ['DZY924', '墨竹亭總監本人（圖 4）→執行長', '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY905,DZY909,DZY904'],
    ['DZY903', '小辛辣總監本人（圖 5）→執行長', '主管[ceo]=DZY905 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY905,DZY928,DZY904'],
    ['DZY920', '廚藝總監本人→執行長', '主管[ceo]=DZY905 會計[unit_acct]=DZY928 財務[fin_head]=DZY904', 'DZY905,DZY928,DZY904'],
    ['DZY909', '總部會計本人（圖 6）：會計關自動通過', '主管[ceo]=DZY905 會計[unit_acct]✓DZY909本人 財務[fin_head]=DZY904', 'DZY905,DZY904'],
    ['DZY928', '總部財務同仁但不是總部的會計：會計關照簽', '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY905,DZY909,DZY904'],
    ['DZY905', '執行長本人（圖 7）→總經理簽兩次', '主管[gm]=DZY904 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY904,DZY909,DZY904'],
    ['DZY904', '總經理本人（兼財務部主管）→執行長、會計；財務關視同核准', '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]✓DZY904本人', 'DZY905,DZY909'],
    ['DZY906', '董事長本人→執行長', '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]=DZY904', 'DZY905,DZY909,DZY904'],
    ['DZY926', '品牌沒有總監、單位沒設會計：主管往上到執行長、會計略過', '主管[adv_ops]略 主管[ceo]=DZY905 會計[unit_acct]= 財務[fin_head]=DZY904', 'DZY905,DZY904']
  ];
  const app = mk();
  WANT.forEach(([emp, name, route, signers]) => {
    const got = [undefined, 1, 5000, 42000].map((a) => line(preview(app, emp, a).data.steps));
    ok(got.every((g) => g === route), `A ${name}：預覽路線正確，沒填金額與 1／5,000／42,000 元都一樣`, got);
    [1, 42000].forEach((a) => {
      const pv = preview(app, emp, a).data.steps;
      const s = sendUp(app, emp, a);
      const g = form(app, s.data.id);
      ok(s.ok && line(g.route.steps) === route && eq(g.route.steps.map((x) => Object.assign({}, x, { at: 0 })), pv.map((x) => Object.assign({}, x, { at: 0 }))), `A ${name} ${a} 元：送出的路線與預覽逐欄相同（含候選人、名稱）`, [line(g.route.steps), pv]);
      const who = signAll(app, s.data.id);
      ok(who.join() === signers && form(app, s.data.id).status === 'handling', `A ${name} ${a} 元：依序由 ${signers} 核准後進待出帳`, who);
    });
  });
  const p = preview(app, 'DZY901').data;
  ok(p.steps.map((s) => s.gate || s.role).join() === 'unit_head,unit_acct,fin_head' && p.steps[0].label === '營運總監' && p.steps[1].label === '單位會計' && eq(p.unitpay, { v: 2, unit: 'mala-gf', unit_name: '新竹光復' }) && p.handler === 'fin' && !p.matrix, 'A 預覽帶得出每關名稱、gate、unitpay（單位名）', p);
  ok(preview(app, 'DZY926').data.steps[2].vacant_skip === true && p.steps[1].vacant_skip === undefined, 'A 單位沒有會計：預覽那一關標 vacant_skip（會略過）');
  ok(preview(app, 'DZY901', 0).error === 'bad_amount' && preview(app, 'DZY901', 1.5).error === 'bad_amount', 'A 金額有填但不合法：照舊 bad_amount');
  ok(post(app, 'DZY901', 'apvRoutePreview', { type: 'advance' }).error === 'bad_amount', 'A 別的單種沒填金額：照舊 bad_amount');
}

// ---- B 第 1 關空缺（沒人、沒開通、停用）往上；全空＝exception；送件人永遠排除 ----
{
  const chain = (chg, emp, add) => { const app = mk({ chg, add }); const s = sendUp(app, emp); const g = form(app, s.data.id); return { app, id: s.data.id, g, txt: g.route.steps.filter((x) => x.gate === 'unit_head').map((x) => x.role + (x.status === 'pending' ? '=' + x.candidates.map((c) => c.emp).join('/') : '略')).join('>') }; };
  ok(chain({ DZY903: null }, 'DZY901').txt === 'adv_ops略>ceo=DZY905', 'B 營運總監空缺 → 執行長');
  ok(chain({ DZY903: ['mala-hq', '', 'odir', { status: 'unclaimed' }] }, 'DZY901').txt === 'adv_ops略>ceo=DZY905', 'B 營運總監還沒開通 → 執行長');
  ok(chain({ DZY903: ['mala-hq', '', 'odir', { status: 'disabled' }] }, 'DZY901').txt === 'adv_ops略>ceo=DZY905', 'B 營運總監停用 → 執行長');
  ok(chain({ DZY920: null }, 'DZY918').txt === 'adv_ck略>ceo=DZY905', 'B 廚藝總監空缺 → 執行長');
  ok(chain({ DZY903: null, DZY905: null }, 'DZY901').txt === 'adv_ops略>ceo略>gm=DZY904', 'B 營運總監、執行長都空缺 → 總經理');
  ok(chain({ DZY905: null, DZY904: null }, 'DZY914').txt === 'ceo略>gm略>chair=DZY906', 'B 執行長、總經理都空缺 → 董事長');
  ok(chain({ DZY904: null }, 'DZY905').txt === 'gm略>chair=DZY906', 'B 執行長送、總經理空缺 → 董事長（不會回到自己）');
  ok(chain({ DZY905: null }, 'DZY904').txt === 'ceo略>gm略>chair=DZY906', 'B 總經理送、執行長空缺 → 跳過自己 → 董事長');
  const x = chain({ DZY905: null, DZY904: null }, 'DZY906');
  ok(x.g.status === 'exception' && x.txt === 'ceo略>gm略>chair略', 'B 董事長送、執行長與總經理都空缺 → exception', x.txt);
  const ev = eventsOf(x.app, x.id).filter((e) => e.action === 'skip').map((e) => e.note);
  ok(ev.length === 3 && /執行長 找不到合格的人，改找總經理/.test(ev[0]) && /董事長 就是送件人本人/.test(ev[2]) && /已無更高一級/.test(ev[2]), 'B 每一次略過都有事件', ev);
  ok(post(x.app, 'admin', 'apvTodo', {}).data.exception.some((f) => f.id === x.id), 'B exception 出現在人資／管理者待辦');
  const two = chain({}, 'DZY901', [['DZY940', '測試斗', 'staff', 'mala-hq', '', 'odir']]);
  ok(two.txt === 'adv_ops=DZY903/DZY940' && decide(two.app, 'DZY940', two.id, 'approve').ok, 'B 同品牌有兩位總監 → 任一位可簽', two.txt);
  const act = mk({ add: [['DZY941', '測試牛', 'staff', 'mala-gf', '', 'ft', { acting: ['mzt-gf'] }], ['DZY942', '測試女', 'staff', 'dzy-hq', 'hr', 'hs', { extra: 'training:hm' }]] });
  ok(/主管\[adv_ops\]=DZY924 /.test(line(preview(act, 'DZY913').data.steps)) && /主管\[ceo\]=DZY905 /.test(line(preview(act, 'DZY914').data.steps)), 'B 兼任店長、兼任部門總監都不會變成第 1 關');
}

// ---- C 單位會計：換會計、離職、調出財務部、沒設、兩位、看得到與簽得到、附件 ----
{
  const app = mk();
  const s = sendUp(app, 'DZY901'); const id = s.data.id;
  const fid = JSON.parse(rowsOf(app, 'apv_revisions').find((r) => r.form_id === id).files_json)[0];
  const see = (emp) => post(app, emp, 'apvGet', { id }).ok;
  const file = (emp) => app.sb.apvFileCanRead_(app.tok[emp], fid).ok && post(app, emp, 'apvFileMeta', { id: fid }).ok;
  ok(!see('DZY928') && !file('DZY928') && !inTodo(app, 'DZY928', id), 'C 還沒輪到會計：看不到單、看不到附件、待我辦沒有（同其他關）');
  ok(decide(app, 'DZY928', id, 'approve').error === 'not_found', 'C 會計不能跳過第 1 關');
  ok(decide(app, 'DZY902', id, 'approve').ok === false && decide(app, 'DZY916', id, 'approve').ok === false, 'C 店長、區督導不能簽');
  ok(decide(app, 'DZY903', id, 'approve').data.step === 1, 'C 總監核准 → 到會計');
  ok(see('DZY928') && file('DZY928') && inTodo(app, 'DZY928', id) && post(app, 'DZY928', 'apvGet', { id }).data.form.can.decide === true, 'C 輪到會計：待我辦有、看得到單與附件照片、可以核准');
  ok(!see('DZY909') && !file('DZY909') && !inTodo(app, 'DZY909', id) && decide(app, 'DZY909', id, 'approve').error === 'not_found', 'C 別單位的會計看不到、簽不到');
  ok(!see('DZY929') && !file('DZY929') && !see('DZY902') && !see('DZY904'), 'C 財務部其他同仁、同店店長、還沒輪到的財務部主管都看不到');
  setAcct(app, 'mala-gf', ['DZY929']);
  ok(eq(candsOf(app, id), ['DZY929']) && inTodo(app, 'DZY929', id) && see('DZY929') && file('DZY929') && !see('DZY928') && !file('DZY928') && !inTodo(app, 'DZY928', id), 'C 換會計：簽核中的單馬上跟著新會計，舊會計看不到（新會計沒有匯款清單權限也能簽）');
  staffSet(app, 'DZY929', 'status', 'disabled');
  setAcct(app, 'mala-gf', ['DZY928']);
  staffSet(app, 'DZY929', 'status', 'active');
  setAcct(app, 'mala-gf', ['DZY929', 'DZY928']);
  staffSet(app, 'DZY929', 'status', 'disabled');
  ok(eq(candsOf(app, id), ['DZY928']), 'C 兩位會計其中一位離職（仍在設定裡）→ 只剩另一位');
  staffSet(app, 'DZY929', 'status', 'active'); staffSet(app, 'DZY929', 'dept', 'hr');
  ok(eq(candsOf(app, id), ['DZY928']), 'C 會計調出財務部 → 不算');
  staffSet(app, 'DZY929', 'dept', 'fin');
  ok(eq(candsOf(app, id), ['DZY929', 'DZY928']) && inTodo(app, 'DZY929', id) && inTodo(app, 'DZY928', id), 'C 兩位都有效：兩位的待我辦都有');
  const g = form(app, id);
  ok(decide(app, 'DZY929', id, 'approve').data.step === 2 && line(form(app, id).route.steps) === '主管[adv_ops]✓DZY903 會計[unit_acct]✓DZY929 財務[fin_head]=DZY904', 'C 任一位簽就過；沒有誤判成一併完成後面那關');
  ok(post(app, 'DZY928', 'apvDecide', { id, rev: g.rev, step: g.step, decision: 'approve' }).error === 'conflict', 'C 另一位晚一步按 → conflict（不是找不到）');
  ok(see('DZY929') && decide(app, 'DZY929', id, 'approve').error === 'forbidden', 'C 簽過的會計還看得到，但不能簽財務關');
}
{
  // 離職／清空：簽核中變成沒有有效會計 → 略過、直接財務部主管；不往執行長、不 exception
  const app = mk();
  const id = sendUp(app, 'DZY901').data.id;
  decide(app, 'DZY903', id, 'approve');
  staffSet(app, 'DZY928', 'status', 'disabled');
  ok(line(form(app, id).route.steps) === '主管[adv_ops]✓DZY903 會計[unit_acct]略 財務[fin_head]=DZY904' && inTodo(app, 'DZY904', id) && !inTodo(app, 'DZY905', id), 'C 會計離職、沒有別的會計 → 略過，直接到財務部主管（不到執行長）', line(form(app, id).route.steps));
  ok(formRow(app, id).step === 1, 'C 讀取時只在記憶體重算，沒有寫回');
  staffSet(app, 'DZY928', 'status', 'active');
  ok(eq(candsOf(app, id), ['DZY928']), 'C 還沒寫回前會計恢復 → 仍由會計簽');
  staffSet(app, 'DZY928', 'status', 'disabled');
  const rc = app.sb.apvReconcile_();
  ok(rc.skipped === 1 && Number(formRow(app, id).step) === 2 && formRow(app, id).status === 'signing' && eventsOf(app, id).some((e) => e.action === 'skip' && e.note === '單位會計 這個單位目前沒有有效的會計，這一關略過'), 'C 每日重算寫回：略過有事件', [rc, eventsOf(app, id).map((e) => e.note)]);
  ok(app.sb.apvReconcile_().skipped === 0, 'C 再跑一次不重複寫');
  ok(decide(app, 'DZY904', id, 'approve').data.status === 'handling', 'C 財務部主管簽完進待出帳');
  const e = mk({ accts: {} });
  ok(e.sheets.apv_accountants === undefined && signAll(e, sendUp(e, 'DZY901').data.id).join() === 'DZY903,DZY904', 'C 從來沒設定過單位會計（連表都沒有）→ 總監 → 財務部主管');
  // 送件人後來變成唯一的會計 → 不能簽自己的單，略過
  const m = mk(); const mid = sendUp(m, 'DZY928').data.id;   // 總部的單，總部會計是 DZY909
  decide(m, 'DZY905', mid, 'approve');
  setAcct(m, 'dzy-hq', ['DZY928']);
  ok(line(form(m, mid).route.steps) === '主管[ceo]✓DZY905 會計[unit_acct]略 財務[fin_head]=DZY904' && !inTodo(m, 'DZY928', mid), 'C 送出後送件人才變成唯一會計 → 不能簽自己的單，略過');
  setAcct(m, 'dzy-hq', ['DZY928', 'DZY909']);
  ok(eq(candsOf(m, mid), ['DZY909']), 'C 會計有兩位、其中一位是送件人 → 只有另一位能簽');
  const n = mk({ accts: { 'dzy-hq': ['DZY909', 'DZY928'] } });
  ok(/會計\[unit_acct\]✓DZY909本人/.test(line(form(n, sendUp(n, 'DZY909').data.id).route.steps)), 'C 會計有兩位、送件人是其中一位 → 送出即自動通過');
}

// ---- D 相鄰同一人簽一次；不相鄰不合併 ----
{
  // 會計就是財務部主管（DZY912）：會計關簽完、財務關一併完成
  const app = mk({ chg: { DZY912: ['dzy-hq', 'fin', 'hm'], DZY904: ['dzy-hq', 'mgmt', 'gm'] }, accts: { 'mala-gf': ['DZY928', 'DZY912'] } });
  let id = sendUp(app, 'DZY901').data.id;
  decide(app, 'DZY903', id, 'approve');
  ok(decide(app, 'DZY912', id, 'approve').data.status === 'handling' && line(form(app, id).route.steps) === '主管[adv_ops]✓DZY903 會計[unit_acct]✓DZY912 財務[fin_head]✓DZY912併', 'D 兩位會計之一同時是財務部主管、由他簽 → 簽一次兩關都算');
  const ev = eventsOf(app, id).filter((e) => e.action === 'approve').map((e) => e.actor + '｜' + e.note);
  ok(eq(ev, ['DZY903｜', 'DZY912｜', 'DZY912｜前面的關已簽過，財務部主管這一關自動完成']), 'D 一併完成有留事件、沒有重複', ev);
  id = sendUp(app, 'DZY901').data.id;
  decide(app, 'DZY903', id, 'approve');
  ok(decide(app, 'DZY928', id, 'approve').data.status === 'signing' && eq(candsOf(app, id), ['DZY912']), 'D 同一個名單，由另一位（不是財務部主管）簽 → 財務關還是要簽，不誤判');
  // 總經理兼會計：執行長送 → 總經理一次簽完三關
  const g3 = mk({ accts: { 'dzy-hq': ['DZY904', 'DZY909'] } });
  id = sendUp(g3, 'DZY905').data.id;
  ok(decide(g3, 'DZY904', id, 'approve').data.status === 'handling' && line(form(g3, id).route.steps) === '主管[gm]✓DZY904 會計[unit_acct]✓DZY904併 財務[fin_head]✓DZY904併', 'D 三關都是同一人 → 簽一次三關都算', line(form(g3, id).route.steps));
  // 停在會計關時，後來把第 1 關簽過的人加進會計名單 → 不自動通過
  const l = mk(); id = sendUp(l, 'DZY905').data.id;
  decide(l, 'DZY904', id, 'approve');
  setAcct(l, 'dzy-hq', ['DZY909', 'DZY904']);
  ok(eq(candsOf(l, id), ['DZY909', 'DZY904']) && l.sb.apvReconcile_().skipped === 0 && form(l, id).status === 'signing', 'D 已經停在會計關時改名單 → 不會無人按就自動通過');
  // 執行長送：總經理 →（會計）→ 總經理：不相鄰，要簽第二次
  const c = mk(); id = sendUp(c, 'DZY905').data.id;
  decide(c, 'DZY904', id, 'approve');
  ok(eq(candsOf(c, id), ['DZY909']), 'D 執行長送：總經理簽第 1 關後到會計');
  decide(c, 'DZY909', id, 'approve');
  ok(form(c, id).status === 'signing' && eq(candsOf(c, id), ['DZY904']) && inTodo(c, 'DZY904', id), 'D 會計簽完 → 總經理要以財務部主管身分再簽一次');
  ok(decide(c, 'DZY904', id, 'approve').data.status === 'handling', 'D 總經理簽第二次 → 待出帳');
  // 沒有會計：第 1、3 關變相鄰
  const v = mk({ accts: {} }); id = sendUp(v, 'DZY905').data.id;
  ok(decide(v, 'DZY904', id, 'approve').data.status === 'handling' && line(form(v, id).route.steps) === '主管[gm]✓DZY904 會計[unit_acct]略 財務[fin_head]✓DZY904併', 'D 會計關略過 → 第 1、3 關相鄰、同一人簽一次', line(form(v, id).route.steps));
}

// ---- E 財務關沿用現況：空缺往上 ----
{
  const app = mk({ chg: { DZY904: ['dzy-hq', 'mgmt', 'gm'] } });   // 總經理不兼、DZY912 也不在 → 沒有財務部主管
  const id = sendUp(app, 'DZY901').data.id;
  ok(signAll(app, id).join() === 'DZY903,DZY928,DZY905' && line(form(app, id).route.steps) === '主管[adv_ops]✓DZY903 會計[unit_acct]✓DZY928 財務[fin_head]略 財務[ceo]✓DZY905', 'E 沒有財務部主管 → 執行長（現行做法）', line(form(app, id).route.steps));
  const two = mk({ chg: { DZY912: ['dzy-hq', 'fin', 'hm'] } });
  const s = sendUp(two, 'DZY912');
  ok(line(form(two, s.data.id).route.steps) === '主管[ceo]=DZY905 會計[unit_acct]=DZY909 財務[fin_head]✓DZY912本人', 'E 財務部主管本人送 → 財務關視同核准（現行做法）');
  ok(eventsOf(two, s.data.id).some((e) => e.action === 'approve' && e.note === '本人核准（財務部主管本人送單）'), 'E 事件文字同現況');
}

// ---- F 退回再送、撤回、作廢、改派 ----
{
  const app = mk();
  let id = sendUp(app, 'DZY901').data.id;
  decide(app, 'DZY903', id, 'approve');
  const rj = decide(app, 'DZY928', id, 'reject', '單據不清楚');
  ok(rj.ok && rj.data.status === 'rejected' && post(app, 'DZY901', 'apvMine', {}).data.forms.find((f) => f.id === id).reject_note.note === '單據不清楚', 'F 會計退回：送件人看得到原因');
  setAcct(app, 'mala-gf', ['DZY929']);
  const rs = resubmit(app, 'DZY901', id);
  ok(rs.ok && rs.data.rev === 2 && line(form(app, id).route.steps) === '主管[adv_ops]=DZY903 會計[unit_acct]=DZY929 財務[fin_head]=DZY904', 'F 修改再送：三關從頭來、用現在的會計', rs);
  ok(signAll(app, id).join() === 'DZY903,DZY929,DZY904' && form(app, id).status === 'handling', 'F 再送後簽得完');
  id = sendUp(app, 'DZY901').data.id;
  ok(form(app, id).can.withdraw === false && post(app, 'DZY901', 'apvGet', { id }).data.form.can.withdraw === true && withdraw(app, 'DZY901', id).ok && formRow(app, id).status === 'withdrawn', 'F 沒人簽過可以撤回');
  id = sendUp(app, 'DZY909').data.id;
  ok(post(app, 'DZY909', 'apvGet', { id }).data.form.can.withdraw === true && withdraw(app, 'DZY909', id).ok, 'F 會計本人送單（會計關自動通過）還是可以撤回');
  ok(eventsOf(app, id).some((e) => e.action === 'approve' && e.actor === 'DZY909' && e.note === '本人核准（送件人就是這個單位的會計）'), 'F 會計關自動通過有事件');
  id = sendUp(app, 'DZY904').data.id;
  ok(withdraw(app, 'DZY904', id).ok, 'F 財務部主管本人送單、別人還沒簽 → 可以撤回');
  id = sendUp(app, 'DZY909').data.id; decide(app, 'DZY905', id, 'approve');
  ok(withdraw(app, 'DZY909', id).error === 'conflict', 'F 執行長簽過 → 不能撤回');
  { const g = form(app, id); ok(post(app, 'DZY911', 'apvVoid', { id, rev: g.rev, step: g.step, reason: '測試作廢' }).ok && formRow(app, id).status === 'voided', 'F 人資作廢'); }

  // 改派第 2 關：有效單位會計＋財務部主管，其他人都不行
  const r = mk({ accts: Object.assign({}, UNIT_ACCT, { 'mala-gf': ['DZY928', 'DZY929'] }) });
  id = sendUp(r, 'DZY901').data.id; decide(r, 'DZY903', id, 'approve');
  const allow = r.sb.apvReassignMembers_(JSON.parse(formRow(r, id).route_json), 1, 'signing', r.sb.apvRCtx_(r.sb.apvEnter_Anon_(), r.sb.apvParseForm_(formRow(r, id)))).map((p) => p.emp);
  ok(eq(allow, ['DZY928', 'DZY929', 'DZY904']), 'F 第 2 關改派人選＝有效單位會計＋財務部主管', allow);
  ok(['DZY909', 'DZY905', 'DZY906', 'DZY903', 'DZY901', 'DZY902'].every((e) => reassign(r, id, e).error === 'bad_request'), 'F 別單位會計、執行長、董事長、總監、送件人、店長都不能被改派到會計關');
  ok(reassign(r, id, 'DZY929', 'DZY903').error === 'forbidden', 'F 不是人資不能改派');
  ok(reassign(r, id, 'DZY929').ok && eq(candsOf(r, id), ['DZY929']) && !inTodo(r, 'DZY928', id), 'F 改派給指定會計 → 只有他能簽');
  staffSet(r, 'DZY929', 'status', 'disabled');
  ok(eq(candsOf(r, id), ['DZY928']), 'F 改派的人離職 → 回到這個單位目前的會計（不會整關略過）', candsOf(r, id));
  ok(decide(r, 'DZY928', id, 'approve').data.status === 'signing' && eventsOf(r, id).some((e) => e.action === 'skip' && /改派的人目前不能簽/.test(e.note)), 'F 有事件、簽得下去');
  id = sendUp(r, 'DZY901').data.id; decide(r, 'DZY903', id, 'approve'); reassign(r, id, 'DZY904');
  ok(decide(r, 'DZY904', id, 'approve').data.status === 'handling', 'F 會計關改派給財務部主管：他簽一次兩關都算');
  // 改派第 1 關
  id = sendUp(r, 'DZY901').data.id;
  ok(reassign(r, id, 'DZY902').error === 'bad_request' && reassign(r, id, 'DZY928').error === 'bad_request' && reassign(r, id, 'DZY905').ok, 'F 第 1 關只能改派給總監或更高一級');
  ok(signAll(r, id).join() === 'DZY905,DZY928,DZY904', 'F 改派後照簽');
  // 財務關改派沿用現況
  id = sendUp(r, 'DZY901').data.id; decide(r, 'DZY903', id, 'approve'); decide(r, 'DZY928', id, 'approve');
  ok(reassign(r, id, 'DZY928').error === 'bad_request' && reassign(r, id, 'DZY906').ok && decide(r, 'DZY906', id, 'approve').data.status === 'handling', 'F 財務關改派給董事長（現行做法）');
  // exception 後有人到任：人資改派就能接
  const x = mk({ chg: { DZY905: ['dzy-hq', 'mgmt', 'ceo', { status: 'unclaimed' }], DZY904: null } });
  id = sendUp(x, 'DZY906').data.id;
  ok(form(x, id).status === 'exception' && reassign(x, id, 'DZY905').error === 'bad_request', 'F exception：沒有合格人選時改派不出去');
  staffSet(x, 'DZY905', 'status', 'active');
  ok(reassign(x, id, 'DZY905').ok && decide(x, 'DZY905', id, 'approve').data.step === 3 && eq(candsOf(x, id), ['DZY909']), 'F 執行長到任 → 改派給他，簽完接著到會計', form(x, id).route.steps);
}

// ---- G 送出後調動：照送出時的單位 ----
{
  const app = mk();
  const id = sendUp(app, 'DZY901').data.id;
  staffSet(app, 'DZY901', 'unit', 'mzt-gf'); staffSet(app, 'DZY901', 'brand', 'mzt');
  ok(signAll(app, id).join() === 'DZY903,DZY928,DZY904', 'G 送件人調到別的品牌 → 仍由送出時單位的總監、會計簽');
  const id2 = sendUp(app, 'DZY901').data.id;
  ok(signAll(app, id2).join() === 'DZY924,DZY909,DZY904', 'G 調動後新送的 → 新單位');
}

// ---- H 開關 ----
{
  [null, '0', '', 'true', ' 1', '01'].forEach((sw) => {
    const app = mk({ sw });
    const s = sendUp(app, 'DZY901', 800);
    const raw = JSON.parse(formRow(app, s.data.id).route_json);
    ok(eq(Object.keys(raw), ['v', 'thr_ver', 'row', 'steps', 'handler']) && raw.steps.map((x) => x.role).join() === 'head,fin_head' && eq(Object.keys(raw.steps[0]), ['role', 'scope', 'status', 'of']) && preview(app, 'DZY901').error === 'bad_amount'
      && post(app, 'DZY901', 'apvThresholdGet', {}).data.unitpay_v2_on === undefined, `H 開關＝${sw === null ? '沒設' : J(sw)}：走原本的核決權限路線，路線欄位也沒多`, raw);
  });
  // 開著送、關掉後簽完（每一關、略過、退回再送走舊路線）
  const app = mk();
  const id = sendUp(app, 'DZY901').data.id, id2 = sendUp(app, 'DZY905').data.id, id3 = sendUp(app, 'DZY901').data.id;
  ok(post(app, 'DZY901', 'apvThresholdGet', {}).data.unitpay_v2_on === true, 'H 開著：核決權限資料帶 unitpay_v2_on');
  app.props.APV_UNITPAY_V2_ON = '0';
  ok(signAll(app, id).join() === 'DZY903,DZY928,DZY904' && signAll(app, id2).join() === 'DZY904,DZY909,DZY904', 'H 開關關掉後，已送出的單照固定三關簽完');
  decide(app, 'DZY903', id3, 'approve'); decide(app, 'DZY928', id3, 'reject', '測試');
  resubmit(app, 'DZY901', id3, 800);
  ok(form(app, id3).route.steps.map((x) => x.role).join() === 'head,fin_head' && form(app, id3).route.unitpay === undefined && signAll(app, id3).join() === 'DZY902,DZY904', 'H 關掉後退回再送 → 走原本路線');
  // 關著送的舊路線，打開後照舊簽完；退回再送走新路線
  const old = sendUp(app, 'DZY901', 800).data.id, old2 = sendUp(app, 'DZY901', 800).data.id;
  app.props.APV_UNITPAY_V2_ON = '1';
  ok(signAll(app, old).join() === 'DZY902,DZY904', 'H 打開前送出的單照原路線簽完');
  decide(app, 'DZY902', old2, 'reject', '測試'); resubmit(app, 'DZY901', old2, 800);
  ok(signAll(app, old2).join() === 'DZY903,DZY928,DZY904', 'H 打開後退回再送 → 走固定三關');
}

// ---- I 一條龍：送出 → 三關 → 匯款清單 → 標記已匯款；卡關彙整 ----
{
  const app = mk();
  const id = sendUp(app, 'DZY913', 42000).data.id;
  app.now += 80 * HOUR;
  let dg = app.sb.apvDigest_();
  ok(dg.count === 1 && dg.text === `${id}｜單位請款｜營運總監（測試亢）｜3天`, 'I 卡關彙整：第 1 關寫得出職稱與姓名', dg.text);
  ok(decide(app, 'DZY924', id, 'approve').ok, 'I 墨竹亭總監核准');
  app.now += 80 * HOUR;
  dg = app.sb.apvDigest_();
  ok(dg.count === 1 && dg.text === `${id}｜單位請款｜單位會計（測試壬）｜3天`, 'I 卡關彙整：會計關', dg.text);
  ok(post(app, 'DZY909', 'apvRemitList', {}).data.rows.length === 0, 'I 還沒簽完：不在匯款清單');
  ok(decide(app, 'DZY909', id, 'approve').ok && decide(app, 'DZY904', id, 'approve').data.status === 'handling', 'I 會計、財務部主管核准 → 待出帳');
  const row = post(app, 'DZY909', 'apvRemitList', {}).data.rows.find((x) => x.id === id);
  ok(row && row.mine === true && row.amount === 42000 && row.vendor_name === '範例冷凍行', 'I 匯款清單有這筆、負責的會計標成我的', row);
  ok(post(app, 'DZY909', 'apvTodo', {}).data.handle.length === 0, 'I 待我辦的承辦區不重複列');
  const mk1 = post(app, 'DZY909', 'apvRemitMark', { id, rev: 1, paid_date: app.sb.apvTodayYmd_(app.now), note: '' });
  ok(mk1.ok && formRow(app, id).status === 'done', 'I 會計標記已匯款 → 結案', mk1);
  ok(eventsOf(app, id).map((e) => e.action).join() === 'submit,approve,approve,approve,handle', 'I 事件完整', eventsOf(app, id).map((e) => e.action));
  const sha = rowsOf(app, 'apv_revisions').find((r) => r.form_id === id).sha256;
  ok(eventsOf(app, id).filter((e) => e.action === 'approve').every((e) => e.sha256 === sha), 'I 每次核准都綁這一版的內容雜湊');
}
T.done();
