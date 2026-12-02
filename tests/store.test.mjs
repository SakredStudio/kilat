import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeBook } from '../lib/books.js';
import {
  STORAGE_KEY,
  FREE_CUSTOMER_LIMIT,
  FREE_SUPPLIER_LIMIT,
  FREE_BROADCAST_DAILY_LIMIT,
  createInitialState,
  migrate,
  loadState,
  saveState,
  updateWarung,
  updateSettings,
  canAddCustomer,
  canAddSupplier,
  getBroadcastDailyCount,
  canSendBroadcast,
  recordBroadcastSend,
  addCustomer,
  addSupplier,
  addDebt,
  addPayment,
  undoLastAction,
  getUndoMeta,
  seedDemoData,
  daysAgoIsoDate,
  exportBackupJson,
  importBackupJson,
  exportCsv
} from '../lib/store.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

test('store: createInitialState and save/load round-trip on kilat.v1', () => {
  const mem = createMemoryStorage();
  const s0 = createInitialState();
  assert.equal(STORAGE_KEY, 'kilat.v1');
  assert.equal(s0.schemaVersion, 2);
  assert.equal(activeBook(s0).warung.currency, 'IDR');
  saveState(s0, mem);
  const loaded = loadState(mem);
  assert.deepEqual(loaded, s0);
});

test('store: enforces 10-customer free tier limit and unlocks with isPro', () => {
  const mem = createMemoryStorage();
  assert.equal(FREE_CUSTOMER_LIMIT, 10);
  let state = createInitialState();
  for (let i = 1; i <= FREE_CUSTOMER_LIMIT; i++) {
    state = addCustomer(state, { id: `c_${i}`, name: `Pelanggan ${i}`, phone: `0812000000${String(i).padStart(2, '0')}` }, mem);
  }
  assert.equal(activeBook(state).customers.length, 10);
  assert.equal(canAddCustomer(state), false);
  assert.throws(
    () => addCustomer(state, { name: 'Pelanggan 11', phone: '081299999999' }, mem),
    (err) => err.code === 'PRO_LIMIT_REACHED'
  );
  // Existing customers at/above limit can still record debts and payments
  state = addDebt(state, { customerId: 'c_1', amountIdr: 50000, date: '2026-10-01' }, mem);
  state = addPayment(state, { customerId: 'c_1', amountIdr: 25000, date: '2026-10-02' }, mem);
  assert.equal(activeBook(state).payments.length, 1);

  // Unlock Pro
  state = updateSettings(state, { isPro: true }, mem);
  assert.equal(canAddCustomer(state), true);
  state = addCustomer(state, { name: 'Pelanggan 11', phone: '081299999999' }, mem);
  assert.equal(activeBook(state).customers.length, 11);
});

test('store: enforces 3-supplier free tier limit and unlocks with isPro', () => {
  const mem = createMemoryStorage();
  assert.equal(FREE_SUPPLIER_LIMIT, 3);
  let state = createInitialState();
  for (let i = 1; i <= FREE_SUPPLIER_LIMIT; i++) {
    state = addSupplier(state, { name: `Supplier ${i}`, phone: `08130000000${i}` }, mem);
  }
  assert.equal(activeBook(state).suppliers.length, 3);
  assert.equal(canAddSupplier(state), false);
  assert.throws(
    () => addSupplier(state, { name: 'Supplier 4', phone: '081399999999' }, mem),
    (err) => err.code === 'PRO_LIMIT_REACHED'
  );

  state = updateSettings(state, { isPro: true }, mem);
  assert.equal(canAddSupplier(state), true);
  state = addSupplier(state, { name: 'Supplier 4', phone: '081399999999' }, mem);
  assert.equal(activeBook(state).suppliers.length, 4);
});

test('store: enforces 3/day free broadcast limit, resets next day, and unlocks with isPro', () => {
  const mem = createMemoryStorage();
  assert.equal(FREE_BROADCAST_DAILY_LIMIT, 3);
  let state = createInitialState();
  assert.equal(getBroadcastDailyCount(state, '2026-10-24'), 0);
  assert.equal(canSendBroadcast(state, '2026-10-24'), true);

  state = recordBroadcastSend(state, '2026-10-24', mem);
  state = recordBroadcastSend(state, '2026-10-24', mem);
  assert.equal(getBroadcastDailyCount(state, '2026-10-24'), 2);
  assert.equal(canSendBroadcast(state, '2026-10-24'), true);

  state = recordBroadcastSend(state, '2026-10-24', mem);
  assert.equal(getBroadcastDailyCount(state, '2026-10-24'), 3);
  assert.equal(canSendBroadcast(state, '2026-10-24'), false);

  // Resets on the next calendar day
  assert.equal(getBroadcastDailyCount(state, '2026-10-25'), 0);
  assert.equal(canSendBroadcast(state, '2026-10-25'), true);

  // Pro ignores the daily limit
  const proState = updateSettings(state, { isPro: true }, mem);
  assert.equal(canSendBroadcast(proState, '2026-10-24'), true);
});

test('store: addDebt and addPayment support 5-second undo', () => {
  const mem = createMemoryStorage();
  let state = createInitialState();
  state = addCustomer(state, { id: 'c1', name: 'Pak Budi', phone: '081234567890' }, mem);
  state = addDebt(state, { customerId: 'c1', amountIdr: 350000, note: 'Sembako', date: '2026-10-01' }, mem);
  assert.equal(activeBook(state).debts.length, 1);
  assert.equal(getUndoMeta().type, 'debt');

  // Undo debt
  state = undoLastAction(mem);
  assert.equal(activeBook(state).debts.length, 0);

  // Add debt again + payment, then undo payment
  state = addDebt(state, { customerId: 'c1', amountIdr: 350000, note: 'Sembako', date: '2026-10-01' }, mem);
  state = addPayment(state, { customerId: 'c1', amountIdr: 150000, note: 'Cicilan', date: '2026-10-10' }, mem);
  assert.equal(activeBook(state).payments.length, 1);
  assert.equal(getUndoMeta().type, 'payment');

  state = undoLastAction(mem);
  assert.equal(activeBook(state).payments.length, 0);
  assert.equal(activeBook(state).debts.length, 1);
});

test('store: seedDemoData(12) seeds 12 customers + 20 debts, JSON backup round-trips, and CSV export is Pro-gated', () => {
  const mem = createMemoryStorage();
  let state = seedDemoData(createInitialState(), mem, { count: 12, referenceDate: '2026-10-24T00:00:00.000Z' });
  assert.equal(activeBook(state).customers.length, 12);
  assert.equal(activeBook(state).debts.length, 20);

  const json = exportBackupJson(state);
  const mem2 = createMemoryStorage();
  const restored = importBackupJson(json, mem2);
  assert.equal(activeBook(restored).customers.length, 12);
  assert.equal(activeBook(restored).debts.length, 20);

  assert.throws(() => exportCsv(restored), (err) => err.code === 'PRO_REQUIRED');
  const proState = updateSettings(restored, { isPro: true }, mem2);
  const csv = exportCsv(proState);
  assert.ok(csv.includes('Pak Budi Santoso'));
});

test('store: addCustomer parses Indonesian Rupiah thousands-separated initialDebtIdr before > 0 check', () => {
  const mem = createMemoryStorage();
  let state = createInitialState();
  state = addCustomer(state, { id: 'c_idr1', name: 'Pak Hendra', phone: '081200001111', initialDebtIdr: '1.250.000', daysAgo: 0 }, mem);
  state = addCustomer(state, { id: 'c_idr2', name: 'Bu Ratna', phone: '081200002222', initialDebtIdr: 'Rp 50.000', daysAgo: 2 }, mem);
  const debts = activeBook(state).debts;
  assert.equal(debts.length, 2);
  assert.equal(debts.find((d) => d.customerId === 'c_idr1').amountIdr, 1250000);
  assert.equal(debts.find((d) => d.customerId === 'c_idr2').amountIdr, 50000);
});

test('store: daysAgoIsoDate uses local calendar dates (no UTC shift)', () => {
  const lateNight = new Date(2026, 9, 24, 23, 45, 0); // local 2026-10-24 23:45
  const earlyMorning = new Date(2026, 9, 24, 0, 15, 0); // local 2026-10-24 00:15
  assert.equal(daysAgoIsoDate(0, lateNight), '2026-10-24');
  assert.equal(daysAgoIsoDate(0, earlyMorning), '2026-10-24');
  assert.equal(daysAgoIsoDate(3, lateNight), '2026-10-21');
  assert.equal(daysAgoIsoDate(3, earlyMorning), '2026-10-21');
});

test('store: seedDemoData(12) uses fictional warung names, no real politicians or celebrities', () => {
  const mem = createMemoryStorage();
  const state = seedDemoData(createInitialState(), mem, { count: 12 });
  const names = activeBook(state).customers.map((c) => c.name).join(' | ');
  for (const forbidden of ['Joko Widodo', 'Dedi Mulyadi', 'Bambang Pamungkas', 'Yuni Shara']) {
    assert.ok(!names.includes(forbidden), `Demo data must not contain ${forbidden}`);
  }
});
