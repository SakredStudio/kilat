import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, addCustomer, addDebt, addPayment, updateSettings } from '../lib/store.js';
import {
  buildRekapModel,
  drawRekapToCanvas,
  shiftMonthKey,
  REKAP_WIDTH,
  REKAP_HEIGHT,
  MAX_REKAP_ROWS
} from '../lib/rekap-card.js';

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
    measureText: (s) => ({ width: String(s).length * 16 }),
    fillText: (s) => texts.push(String(s))
  };
  return { width: 0, height: 0, texts, getContext: (k) => (k === '2d' ? ctx : null) };
}

test('rekap-card: shiftMonthKey steps cleanly across year boundaries', () => {
  assert.equal(shiftMonthKey('2026-01', -1), '2025-12');
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01');
  assert.equal(shiftMonthKey('2026-10', -2), '2026-08');
});

test('rekap-card: buildRekapModel filters entries to requested month, computes totals & Pro watermark', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Pak Hendra', phone: '0812' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 100000, date: '2026-09-25', note: 'Beras bulan lalu' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 150000, date: '2026-10-05', note: 'Sembako' }, st);
  s = addPayment(s, { customerId: 'c1', amountIdr: 75000, date: '2026-10-12', note: 'Cicilan 1' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 50000, date: '2026-10-19', note: 'Gas LPG' }, st);

  const freeModel = buildRekapModel(s, { customerId: 'c1', monthKey: '2026-10' }, '2026-10-24');
  assert.equal(freeModel.width, REKAP_WIDTH);
  assert.equal(freeModel.height, REKAP_HEIGHT);
  assert.equal(freeModel.periodKey, '2026-10');
  assert.equal(freeModel.entries.length, 3);
  assert.equal(freeModel.periodDebt, 200000);
  assert.equal(freeModel.periodPaid, 75000);
  assert.equal(freeModel.remainingBalance, 225000); // 100k Sep + 200k Oct - 75k Oct
  assert.equal(freeModel.isLunas, false);
  assert.equal(freeModel.showWatermark, true);
  assert.ok(freeModel.shareText.includes('Pak Hendra'));

  const proState = updateSettings(s, { isPro: true }, st);
  const proModel = buildRekapModel(proState, { customerId: 'c1', monthKey: '2026-10' }, '2026-10-24');
  assert.equal(proModel.showWatermark, false);
  assert.equal(proModel.watermarkText, '');
});

test('rekap-card: caps visible rows at MAX_REKAP_ROWS and draws 1080x1350 canvas', () => {
  const st = mem();
  let s = updateSettings(createInitialState(), { isPro: true }, st);
  s = addCustomer(s, { id: 'c1', name: 'Bu Ratna', phone: '0813' }, st);
  for (let i = 1; i <= 12; i++) {
    const day = String(i).padStart(2, '0');
    s = addDebt(s, { customerId: 'c1', amountIdr: 10000 * i, date: `2026-10-${day}`, note: `Belanja ${i}` }, st);
  }
  const m = buildRekapModel(s, { customerId: 'c1', monthKey: '2026-10' }, '2026-10-24');
  assert.equal(m.entries.length, MAX_REKAP_ROWS);
  assert.equal(m.overflowCount, 2);

  const canvas = mockCanvas();
  drawRekapToCanvas(canvas, m);
  assert.equal(canvas.width, 1080);
  assert.equal(canvas.height, 1350);
  assert.ok(canvas.texts.includes('Bu Ratna'));
  assert.ok(canvas.texts.some((t) => t.includes('+ 2 transaksi lainnya')));
  assert.ok(canvas.texts.some((t) => t.includes('Rekap Resmi')));
});

test('rekap-card: balance reflects end of chosen month, ignoring later-month debts and payments', () => {
  const st = mem();
  let s = addCustomer(createInitialState(), { id: 'c1', name: 'Pak Hendra', phone: '0812' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 100000, date: '2026-09-25', note: 'Beras' }, st);
  s = addDebt(s, { customerId: 'c1', amountIdr: 150000, date: '2026-10-05', note: 'Sembako' }, st);
  s = addPayment(s, { customerId: 'c1', amountIdr: 50000, date: '2026-10-12', note: 'Cicilan Okt' }, st);
  // November activity must NOT alter October's end-of-month balance
  s = addDebt(s, { customerId: 'c1', amountIdr: 300000, date: '2026-11-02', note: 'Belanja Nov' }, st);
  s = addPayment(s, { customerId: 'c1', amountIdr: 200000, date: '2026-11-10', note: 'Bayar Nov' }, st);

  const octModel = buildRekapModel(s, { customerId: 'c1', monthKey: '2026-10' }, '2026-11-20');
  assert.equal(octModel.isCurrentPeriod, false);
  assert.equal(octModel.periodDebt, 150000);
  assert.equal(octModel.periodPaid, 50000);
  assert.equal(octModel.remainingBalance, 200000); // 100k Sep + 150k Oct - 50k Oct
  assert.ok(octModel.shareText.includes('Sisa saldo akhir Okt 2026: *Rp 200.000*'));

  const canvas = mockCanvas();
  drawRekapToCanvas(canvas, octModel);
  assert.ok(canvas.texts.includes('Saldo Akhir Bulan'));

  const novModel = buildRekapModel(s, { customerId: 'c1', monthKey: '2026-11' }, '2026-11-20');
  assert.equal(novModel.isCurrentPeriod, true);
  assert.equal(novModel.periodDebt, 300000);
  assert.equal(novModel.periodPaid, 200000);
  assert.equal(novModel.remainingBalance, 300000); // 200k + 300k - 200k
});
