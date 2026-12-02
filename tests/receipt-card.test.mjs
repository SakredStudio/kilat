import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, addCustomer, addDebt, addPayment, updateSettings } from '../lib/store.js';
import { buildReceiptModel, drawReceiptToCanvas, RECEIPT_WIDTH, RECEIPT_HEIGHT } from '../lib/receipt-card.js';
import { shareLineFor } from '../lib/wa.js';
import { watermarkFor } from '../lib/share-card.js';
const SHARE_LINE = shareLineFor('receipt');
const WATERMARK_TEXT = watermarkFor('receipt');

function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

function mockCanvas() {
  const texts = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    createLinearGradient: () => ({ addColorStop: () => {} }),
    fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {}, arc() {},
    measureText: (s) => ({ width: String(s).length * 20 }),
    fillText: (s) => texts.push(String(s))
  };
  return { width: 0, height: 0, texts, getContext: (k) => (k === '2d' ? ctx : null) };
}

test('receipt-card: partial payment model has amount paid, remaining, lunas=false, watermark on free', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Pak Budi', phone: '0812' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 300000, date: '2026-10-01' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 50000, date: '2026-10-20' }, st);
  s = addPayment(s, { id: 'p1', customerId: 'c1', amountIdr: 100000, date: '2026-10-22', note: 'Cicilan 1' }, st);

  const m = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p1' }, '2026-10-24');
  assert.equal(m.width, RECEIPT_WIDTH);
  assert.equal(m.height, RECEIPT_HEIGHT);
  assert.equal(m.amountPaid, 100000);
  assert.equal(m.amountPaidFormatted, 'Rp 100.000');
  assert.equal(m.remaining, 250000);
  assert.equal(m.isLunas, false);
  assert.equal(m.customerName, 'Pak Budi');
  assert.equal(m.dateLabel, '22 Okt 2026');
  assert.equal(m.showWatermark, true);
  assert.ok(m.shareText.includes('Sisa catatan: *Rp 250.000*'));
  assert.ok(m.shareText.includes('Cicilan 1'));
  assert.ok(m.shareText.endsWith(SHARE_LINE));
  assert.ok(!/(?:Bonrapi|Kilat) (menerima|mentransfer)/i.test(m.shareText));
});

test('receipt-card: remaining is computed as of that payment; later payments give lunas; Pro drops watermark', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Bu Sari', phone: '0813' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 200000, date: '2026-10-01' }, st);
  s = addPayment(s, { id: 'p1', customerId: 'c1', amountIdr: 120000, date: '2026-10-10' }, st);
  s = addPayment(s, { id: 'p2', customerId: 'c1', amountIdr: 80000, date: '2026-10-20' }, st);

  const first = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p1' }, '2026-10-24');
  assert.equal(first.remaining, 80000);
  assert.equal(first.isLunas, false);
  assert.equal(first.currentBalance, 0);

  const second = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p2' }, '2026-10-24');
  assert.equal(second.remaining, 0);
  assert.equal(second.isLunas, true);
  assert.ok(second.shareText.includes('*LUNAS*'));

  s = updateSettings(s, { isPro: true }, st);
  const pro = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p2' }, '2026-10-24');
  assert.equal(pro.showWatermark, false);

  assert.throws(() => buildReceiptModel(s, { customerId: 'c1', paymentId: 'nope' }), /Payment not found/);
  assert.throws(() => buildReceiptModel(s, { customerId: 'zz', paymentId: 'p1' }), /Customer not found/);
});

test('receipt-card: drawReceiptToCanvas renders 1080x1350 with name, amount, status and watermark', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Pak Budi', phone: '0812' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 100000, date: '2026-10-01' }, st);
  s = addPayment(s, { id: 'p1', customerId: 'c1', amountIdr: 100000, date: '2026-10-22' }, st);
  const m = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p1' }, '2026-10-24');
  const canvas = mockCanvas();
  drawReceiptToCanvas(canvas, m);
  assert.equal(canvas.width, 1080);
  assert.equal(canvas.height, 1350);
  assert.ok(canvas.texts.includes('Pak Budi'));
  assert.ok(canvas.texts.includes('Rp 100.000'));
  assert.ok(canvas.texts.includes('LUNAS ✅'));
  assert.ok(canvas.texts.includes(WATERMARK_TEXT));
});

test('receipt-card: historical LUNAS receipt ignores debts dated after that payment', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Pak Slamet', phone: '0819' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 200000, date: '2026-10-01', note: 'Beras' }, st);
  s = addPayment(s, { id: 'p1', customerId: 'c1', amountIdr: 200000, date: '2026-10-10', note: 'Lunas' }, st);
  // Newer debt added later must NOT corrupt the older LUNAS receipt
  s = addDebt(s, { customerId: 'c1', amountIdr: 150000, date: '2026-10-18', note: 'Belanja baru' }, st);

  const oldReceipt = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p1' }, '2026-10-24');
  assert.equal(oldReceipt.remaining, 0);
  assert.equal(oldReceipt.isLunas, true);
  assert.equal(oldReceipt.totalDebt, 200000);
  assert.equal(oldReceipt.currentBalance, 150000);
  assert.ok(oldReceipt.shareText.includes('*LUNAS*'));
});

test('receipt-card: store stamps ISO createdAt on new debts and payments; same-day receipts stay ordered', async () => {
  const st = mem();
  const tick = () => new Promise((r) => setTimeout(r, 10));
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Bu Dewi', phone: '0814', initialDebtIdr: 100000, date: '2026-10-10' }, st);
  await tick();
  s = addDebt(s, { customerId: 'c1', amountIdr: 100000, date: '2026-10-10', note: 'Tambahan pagi' }, st);
  await tick();
  s = addPayment(s, { id: 'p1', customerId: 'c1', amountIdr: 80000, date: '2026-10-10', note: 'Cicil 1' }, st);
  await tick();
  s = addPayment(s, { id: 'p2', customerId: 'c1', amountIdr: 120000, date: '2026-10-10', note: 'Pelunasan' }, st);
  await tick();
  // Same-day debt recorded AFTER p2 must not turn p2 into an unpaid receipt
  s = addDebt(s, { customerId: 'c1', amountIdr: 50000, date: '2026-10-10', note: 'Bon sore' }, st);

  const book = s.books[0];
  assert.ok(book.debts.every((d) => /^\d{4}-\d{2}-\d{2}T/.test(d.createdAt)), 'every new debt has ISO createdAt');
  assert.ok(book.payments.every((p) => /^\d{4}-\d{2}-\d{2}T/.test(p.createdAt)), 'every new payment has ISO createdAt');

  const r1 = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p1' }, '2026-10-10');
  assert.equal(r1.remaining, 120000);
  assert.equal(r1.isLunas, false);

  const r2 = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p2' }, '2026-10-10');
  assert.equal(r2.remaining, 0);
  assert.equal(r2.isLunas, true);
  assert.equal(r2.currentBalance, 50000);
});

test('receipt-card: backdated payment before every bon shows today balance, never false LUNAS', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Pak Anton', phone: '0815' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 200000, date: '2026-10-10', note: 'Beras' }, st);
  s = addPayment(s, { id: 'p_back', customerId: 'c1', amountIdr: 50000, date: '2026-10-05', note: 'Salah tanggal' }, st);

  const m = buildReceiptModel(s, { customerId: 'c1', paymentId: 'p_back' }, '2026-10-12');
  assert.equal(m.remaining, 150000);
  assert.equal(m.isLunas, false);
  assert.ok(!m.shareText.includes('*LUNAS*'));
});

test('receipt-card: a payment backdated between two bons never says LUNAS while money is owed', () => {
  const storage = mem();
  let s = createInitialState();
  s = addCustomer(s, { id: 'cb', name: 'Bu Tini' }, storage);
  s = addDebt(s, { customerId: 'cb', amountIdr: 50000, date: '2026-10-01' }, storage);
  s = addDebt(s, { customerId: 'cb', amountIdr: 150000, date: '2026-10-10' }, storage);
  s = addPayment(s, { id: 'pb', customerId: 'cb', amountIdr: 100000, date: '2026-10-05' }, storage);
  const m = buildReceiptModel(s, { customerId: 'cb', paymentId: 'pb' }, '2026-10-12');
  assert.equal(m.remaining, 100000);
  assert.equal(m.isLunas, false);
});
