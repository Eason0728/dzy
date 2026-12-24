/**
 * 2026-12-25 規則限定品牌：前端純函式（modules/perms/lib.js、modules/me/perm-block.js）
 * 跑法：node test/perm-brand-rule-front.test.mjs
 * 規則：部門欄 brand:<品牌代碼>＝限定品牌（只有門市、品牌辦公室）；空白＝不分品牌。畫面上要看得出限定了哪個品牌。
 */
import assert from 'node:assert/strict';
import * as L from '../modules/perms/lib.js';
import * as B from '../modules/me/perm-block.js';

let pass = 0;
const fails = [];
function t(name, fn) {
  try { fn(); pass++; } catch (e) { fails.push(`${name}｜${e.message}`); }
}

const DATA = {
  ladders: [{ code: 'store', name: '門市' }, { code: 'office', name: '品牌辦公室' }, { code: 'hq', name: '總部' }],
  titles: [
    { code: 'sm', name: '店長', ladder: 'store', rank: 3 },
    { code: 'osv', name: '區督導', ladder: 'office', rank: 3 },
    { code: 'odir', name: '總監', ladder: 'office', rank: 4 },
    { code: 'hm', name: '總監', ladder: 'hq', rank: 2 }
  ],
  depts: [{ code: 'fin', name: '財務部', unit: 'dzy-hq' }],
  brands: [{ code: 'mzt', name: '墨竹亭' }, { code: 'mala', name: '麻的小辛辣' }, { code: 'yiwu', name: '一悟燒肉' }],
  rules: [
    { rule_id: 'R151', ladder: 'office', dept: '', title: 'odir', perm: 'transfer.write' },
    { rule_id: 'R200', ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'cashbook.write' }
  ],
  grantable: ['transfer.write', 'cashbook.write'],
  locked: []
};

t('ruleBrandOf／brandDept：格式嚴格（大寫、空白、多值都不算）', () => {
  assert.equal(L.ruleBrandOf('brand:mzt'), 'mzt');
  assert.equal(L.ruleBrandOf(' brand:mala '), 'mala');
  for (const bad of ['', 'fin', 'brand:', 'BRAND:mzt', 'brand:mzt,mala', 'brand:mzt mala', null, undefined]) assert.equal(L.ruleBrandOf(bad), '', String(bad));
  assert.equal(L.brandDept('mzt'), 'brand:mzt');
  assert.equal(L.brandDept(''), '');
});

t('規則對象文字看得出限定品牌；不分品牌照舊', () => {
  assert.equal(L.ruleTargetText(DATA.rules[0], DATA), '品牌辦公室・總監');
  assert.equal(L.ruleTargetText(DATA.rules[1], DATA), '品牌辦公室・總監（限墨竹亭）');
  assert.equal(L.ruleTargetText({ ladder: 'store', dept: 'brand:zzz', title: 'sm' }, DATA), '門市・店長（限zzz）');
  assert.equal(L.ruleTargetText({ ladder: 'hq', dept: 'fin', title: 'hm' }, DATA), '總部・財務部・總監');
  const rows = L.featureRows(DATA);
  assert.deepEqual(rows.find((r) => r.perm === 'cashbook.write').rules, [{ rule_id: 'R200', text: '品牌辦公室・總監（限墨竹亭）' }]);
});

t('左側身分：有規則的限品牌身分排在該職稱下面；沒規則的不列，正在看的才列', () => {
  const office = L.identityGroups(DATA).find((g) => g.id === 'office').items.map((i) => [i.key, i.name]);
  assert.deepEqual(office, [['office||osv', '區督導'], ['office||odir', '總監'], ['office|brand:mzt|odir', '總監（限墨竹亭）']]);
  assert.ok(!L.identityGroups(DATA).some((g) => g.id === 'other'), '限品牌的身分不會掉到「其他」');
  const withSel = L.identityGroups(DATA, ['office|brand:mala|odir', 'store|brand:yiwu|sm']);
  assert.deepEqual(withSel.find((g) => g.id === 'office').items.map((i) => i.key), ['office||osv', 'office||odir', 'office|brand:mzt|odir', 'office|brand:mala|odir']);
  assert.deepEqual(withSel.find((g) => g.id === 'store').items.map((i) => i.name), ['店長', '店長（限一悟燒肉）']);
  assert.equal(L.identityName(DATA, 'office|brand:mala|odir'), '總監（限麻的小辛辣）');
  // 沒有任何品牌規則時＝改動前的清單
  const plain = Object.assign({}, DATA, { rules: [DATA.rules[0]] });
  assert.deepEqual(L.identityGroups(plain).find((g) => g.id === 'office').items.map((i) => i.key), ['office||osv', 'office||odir']);
});

t('開關狀態與儲存內容：限品牌身分只看自己的規則；開＝新增 brand:<代碼> 的規則', () => {
  assert.equal(L.isOn(DATA, null, 'office|brand:mzt|odir', 'cashbook.write'), true);
  assert.equal(L.isOn(DATA, null, 'office||odir', 'cashbook.write'), false, '限品牌的規則不讓不分品牌的身分顯示成開');
  assert.equal(L.isOn(DATA, null, 'office|brand:mzt|odir', 'transfer.write'), false);
  const pending = { 'office|brand:mzt|odir|transfer.write': true, 'office|brand:mala|odir|transfer.write': true, 'office||odir|transfer.write': false };
  const payload = L.buildPayload(DATA, L.pendingChanges(DATA, pending));
  assert.deepEqual(payload, {
    add: [{ ladder: 'office', dept: 'brand:mzt', title: 'odir', perm: 'transfer.write' }, { ladder: 'office', dept: 'brand:mala', title: 'odir', perm: 'transfer.write' }],
    remove: ['R151']
  });
});

t('「也從…拿到」：不分品牌的規則會蓋到限品牌身分；反過來不會', () => {
  assert.deepEqual(L.alsoFrom(DATA, null, 'office|brand:mzt|odir', 'transfer.write'), ['總監']);
  assert.deepEqual(L.alsoFrom(DATA, null, 'office||odir', 'cashbook.write'), []);
});

t('權限來源白話：限定品牌顯示「限某品牌」；兩支 sourceText 一致', () => {
  const profile = { title_name: '總監' };
  const srcs = [{ source: 'title', brand: 'mzt', brand_name: '墨竹亭' }, { source: 'title', brand: 'mala' }, { source: 'title' }, { source: 'dept' }];
  assert.equal(B.sourceText(srcs[0], profile), '因為職稱：總監（限墨竹亭）');
  assert.equal(B.sourceText(srcs[1], profile), '因為職稱：總監（限mala）');
  assert.equal(B.sourceText(srcs[2], profile), '因為職稱：總監');
  srcs.forEach((s) => assert.equal(L.sourceText(s, profile), B.sourceText(s, profile)));
  const items = [{ perm: 'transfer.write', source: 'title', brand: 'mzt', brand_name: '墨竹亭' }];
  assert.deepEqual(L.whoLines(Object.assign({ sources: items }, profile)).map((x) => x.texts), [['因為職稱：總監（限墨竹亭）']]);
});

console.log(`${pass} passed, ${fails.length} failed`);
if (fails.length) { fails.forEach((f) => console.error('FAIL: ' + f)); process.exit(1); }
