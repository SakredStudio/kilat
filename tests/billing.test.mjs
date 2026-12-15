import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPlayBillingAvailable, getProPrice, hasProPurchase, buyPro, acknowledgeOwned, formatPrice, PRO_SKU, PLAY_PACKAGE } from '../lib/billing.js';
import { ACK_URL } from '../lib/play-ack.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeServer(answer = { ok: true }) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: answer.ok, json: async () => answer }; };
  return { calls, fetchImpl };
}
function memStorage() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; }

function fakeWindow({ purchases = [], showResult = 'ok' } = {}) {
  const completed = [];
  const svc = {
    getDetails: async (ids) => ids.map((itemId) => ({ itemId, price: { currency: 'IDR', value: '29000.00' } })),
    listPurchases: async () => purchases
  };
  class PaymentRequest {
    constructor(methods) { this.sku = methods[0].data.sku; }
    async show() {
      if (showResult === 'abort') { const e = new Error('user closed'); e.name = 'AbortError'; throw e; }
      return { details: { purchaseToken: 'tok_' + this.sku }, complete: async (r) => { completed.push(r); } };
    }
  }
  return { win: { getDigitalGoodsService: async () => svc, PaymentRequest }, completed };
}

test('billing: unavailable outside the Play TWA (no window / no bridge)', async () => {
  assert.equal(await isPlayBillingAvailable(null), false);
  assert.equal(await isPlayBillingAvailable({}), false);
  assert.equal(await getProPrice(null), null);
  assert.equal(await getProPrice({}), null);
  assert.equal(await hasProPurchase({}), false);
  await assert.rejects(buyPro({}), (e) => e.code === 'unavailable');
});

test('billing: getProPrice returns null when Play returns no price or getDetails rejects, and no hard-coded Pro price exists in app', async () => {
  const noPriceWin = {
    getDigitalGoodsService: async () => ({
      getDetails: async () => [{ itemId: PRO_SKU }],
      listPurchases: async () => []
    })
  };
  assert.equal(await getProPrice(noPriceWin), null);
  const rejectingWin = {
    getDigitalGoodsService: async () => ({
      getDetails: async () => { throw new Error('play unavailable'); },
      listPurchases: async () => []
    })
  };
  assert.equal(await getProPrice(rejectingWin), null);

  for (const rel of ['app.js', 'lib/billing.js', 'i18n/en.json', 'i18n/id.json']) {
    const raw = fs.readFileSync(path.join(APP, rel), 'utf8');
    const codeOnly = rel.endsWith('.json') ? raw : raw.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    assert.ok(!raw.includes('PRO_PRICE_FALLBACK'), `PRO_PRICE_FALLBACK found in ${rel}`);
    assert.ok(!/Rp\s?(?:29|39)\.000/.test(codeOnly), `hard-coded Pro price found in ${rel}`);
  }
});

test('billing: IDR price from Play formats as Rp29.000; restore; buy confirms with our server, then complete(success)', async () => {
  const { win, completed } = fakeWindow({ purchases: [{ itemId: PRO_SKU, purchaseToken: 'x' }] });
  const server = fakeServer();
  assert.equal(await isPlayBillingAvailable(win), true);
  assert.equal(await getProPrice(win), 'Rp29.000');
  assert.equal(formatPrice({ currency: 'IDR', value: '1250000' }), 'Rp1.250.000');
  assert.equal(await hasProPurchase(win), true);
  assert.equal(await buyPro(win, { fetchImpl: server.fetchImpl, storage: memStorage() }), true);
  assert.deepEqual(completed, ['success']);
  assert.equal(server.calls[0].url, ACK_URL);
  assert.deepEqual(server.calls[0].body, { pkg: PLAY_PACKAGE, sku: PRO_SKU, token: 'tok_' + PRO_SKU });
});

test('billing: a failed confirmation never blocks the buyer', async () => {
  const { win, completed } = fakeWindow();
  const down = async () => { throw new Error('offline'); };
  assert.equal(await buyPro(win, { fetchImpl: down, storage: memStorage() }), true);
  assert.deepEqual(completed, ['success']);
});

test('billing: owned purchases are confirmed once; a "no" from the server is asked again next start', async () => {
  const { win } = fakeWindow({ purchases: [{ itemId: PRO_SKU, purchaseToken: 'tokA' }, { itemId: 'other_sku', purchaseToken: 'tokB' }] });
  const storage = memStorage();
  const no = fakeServer({ ok: false, error: 'play_api_error' });
  assert.equal(await acknowledgeOwned(win, { fetchImpl: no.fetchImpl, storage }), 0);
  const yes = fakeServer();
  assert.equal(await acknowledgeOwned(win, { fetchImpl: yes.fetchImpl, storage }), 1);
  assert.deepEqual(yes.calls.map((c) => c.body.token), ['tokA']);
  const again = fakeServer();
  assert.equal(await acknowledgeOwned(win, { fetchImpl: again.fetchImpl, storage }), 0);
  assert.equal(again.calls.length, 0);
  assert.equal(await acknowledgeOwned({}, { fetchImpl: again.fetchImpl, storage }), 0);
});

test('billing: a bridge that does not return our product cannot sell', async () => {
  const win = { getDigitalGoodsService: async () => ({ getDetails: async () => [], listPurchases: async () => [] }), PaymentRequest: class {} };
  assert.equal(await isPlayBillingAvailable(win), false);
});

test('billing: user cancel surfaces as code "cancelled"', async () => {
  const { win } = fakeWindow({ showResult: 'abort' });
  await assert.rejects(buyPro(win), (e) => e.code === 'cancelled');
});

// Duet review 2026-12-13, A2: a refunded or revoked purchase must switch Pro off, but only on a clear answer.
test('billing: proPurchaseStatus is owned / none / unknown, and only a real list counts as "none"', async () => {
  const { proPurchaseStatus } = await import('../lib/billing.js');
  const winWith = (listPurchases) => ({ getDigitalGoodsService: async () => ({ getDetails: async () => [], listPurchases }) });
  assert.equal(await proPurchaseStatus(winWith(async () => [{ itemId: PRO_SKU, purchaseToken: 't' }])), 'owned');
  assert.equal(await proPurchaseStatus(winWith(async () => [])), 'none', 'refunded / never bought: Play answers with no Pro');
  assert.equal(await proPurchaseStatus(winWith(async () => [{ itemId: 'something_else' }])), 'none');
  assert.equal(await proPurchaseStatus(winWith(async () => { throw new Error('offline'); })), 'unknown', 'an error never switches Pro off');
  assert.equal(await proPurchaseStatus(winWith(async () => null)), 'unknown');
  assert.equal(await proPurchaseStatus({}), 'unknown', 'no billing service (browser tab) never switches Pro off');
  assert.equal(await hasProPurchase(winWith(async () => [{ itemId: PRO_SKU }])), true, 'hasProPurchase still works');
});

test('billing: app start-up sync switches Pro off only on a clear "none" (source check)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(src, /status === 'none' && appState\.settings\.isPro\) \{\s*appState = updateSettings\(appState, \{ isPro: false \}\)/);
  assert.doesNotMatch(src, /status === 'unknown'[^\n]*isPro: false/);
});
