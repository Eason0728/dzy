/**
 * 損益試算填數字共用函式（modules/pnl/views/entry-lib.js）：金額檢查、分攤提示、沿用、附件檢查、附件 id 解析、尺寸縮放。
 */
import assert from 'node:assert/strict';
import {
  fmtInt, validateAdd, splitHint, fitSize, classifyFile, checkBase64, attachFileId, attachKind, ATTACH_MAX_BASE64, prefillEntry, prefillBlocked, payrollFedHint, addResultToast
} from '../modules/pnl/views/entry-lib.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

t('新增驗證與分攤提示', () => {
  assert.deepEqual(validateAdd('1000', '2'), { ok: true, amount: 1000, split_months: 2 });
  assert.equal(validateAdd('', '1').ok, false);
  assert.equal(validateAdd('-1', '1').ok, false);
  assert.equal(validateAdd('10', '0').ok, false);
  assert.equal(validateAdd('10', 'x').ok, false);
  assert.equal(splitHint('1000', '4'), '這個月算 250');
  assert.equal(splitHint('1000', '1'), '');
  assert.equal(splitHint('', '3'), '');
});
t('金額格式', () => {
  assert.equal(fmtInt(1234567), '1,234,567');
  assert.equal(fmtInt(-1200), '−1,200');
  assert.equal(fmtInt(undefined), '—');
});
t('圖片縮放：長邊 1600px 以內、不放大', () => {
  assert.deepEqual(fitSize(4000, 2000, 1600), { w: 1600, h: 800 });
  assert.deepEqual(fitSize(1000, 3200, 1600), { w: 500, h: 1600 });
  assert.deepEqual(fitSize(800, 600, 1600), { w: 800, h: 600 });
});
t('選檔：HEIC 擋下、PDF 照傳、圖片壓縮、其他格式擋下', () => {
  assert.ok(classifyFile({ name: 'a.HEIC', type: '' }).error);
  assert.ok(classifyFile({ name: 'a.jpg', type: 'image/heic' }).error);
  assert.equal(classifyFile({ name: 'a.pdf', type: 'application/pdf' }).kind, 'pdf');
  assert.equal(classifyFile({ name: 'a.jpg', type: 'image/jpeg' }).kind, 'image');
  assert.equal(classifyFile({ name: 'a.png', type: '' }).kind, 'image');
  assert.ok(classifyFile({ name: 'a.docx', type: 'application/msword' }).error);
});
t('大小上限＝base64 3,900,000 字元（約 2.9MB）', () => {
  assert.equal(checkBase64('abc'), null);
  assert.equal(ATTACH_MAX_BASE64, 3900000);
  assert.equal(checkBase64('a'.repeat(ATTACH_MAX_BASE64)), null);
  assert.match(checkBase64('a'.repeat(ATTACH_MAX_BASE64 + 1)), /上限約 2\.9MB/);
  assert.ok(checkBase64(''));
});
t('附件 id：pnlfile 整串、drive 網址取 ID、其他 null', () => {
  assert.equal(attachFileId('pnlfile:S01/2026-08/abc.jpg'), 'pnlfile:S01/2026-08/abc.jpg');
  assert.equal(attachFileId('https://drive.google.com/file/d/1AbC_d-9/view?usp=drivesdk'), '1AbC_d-9');
  assert.equal(attachFileId('https://evil.example/x'), null);
  assert.equal(attachFileId(''), null);
  assert.equal(attachKind('image/jpeg'), 'image');
  assert.equal(attachKind('application/pdf'), 'pdf');
  assert.equal(attachKind('text/html'), 'none');
});

t('沿用：送出時帶 reuse:true 和畫面上的月份', () => {
  assert.deepEqual(prefillEntry('S30', '2026-12', 'A065', { month: '2026-11', amount: 800, split_months: 1 }),
    { store_id: 'S30', month: '2026-12', acc_id: 'A065', amount: 800, split_months: 1, note: '沿用 2026-11', attach_url: '', reuse: true, reuse_month: '2026-11', reuse_total: 800, reuse_split: 1 });
});
t('沿用被擋：三種原因各有提示，沒被擋沒有提示', () => {
  assert.deepEqual(['ALREADY_EXISTS', 'PREFILL_CHANGED', 'NO_PREFILL'].map((s) => prefillBlocked({ skipped: s })),
    ['這一格剛有人填過，沒有重複算', '上次填的數字剛改過，請看過再按一次', '上次填的數字已經不在了，請自己填']);
  assert.equal(prefillBlocked({ row_id: 'x' }), '');
});
t('薪資已帶入的科目：新增前先提醒、新增後說明已取代', () => {
  assert.equal(payrollFedHint('A031', ['A031', 'A037']).includes('不會相加'), true);
  assert.equal(payrollFedHint('A065', ['A031']), '');
  assert.equal(payrollFedHint('A031', undefined), '');
  assert.equal(addResultToast({ row_id: 'x' }), '已存');
  assert.equal(addResultToast({ row_id: 'x', superseded: [{ acc_id: 'A031', amount: 50000 }] }), '已存，原本帶入的薪資改用你填的');
});
console.log('\n' + n + ' passed');
