import { acknowledgeWithServer, acknowledgeOwnedPurchases, rememberAcknowledged } from './play-ack.js';

// Google Play Billing for Bonrapi Pro, via the Digital Goods API + Payment Request.
// Only works inside the Play-installed TWA (androidbrowserhelper billing bridge); everywhere else
// every function reports "unavailable" and the app sells nothing (Play policy: no external paywall).
// A one-time, non-consumable product; entitlement is restored from listPurchases().
// complete('success') does NOT acknowledge the purchase: lib/play-ack.js does that through our server route.

export const PLAY_BILLING_METHOD = 'https://play.google.com/billing';
export const PRO_SKU = 'kilat_pro';
export const PLAY_PACKAGE = 'com.sakredstudio.kilat';
const ACK_KEY = 'kilat.ackDone';

export class PurchaseError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function getWindow(w) {
  return w !== undefined ? w : typeof window !== 'undefined' ? window : null;
}

const serviceCache = new WeakMap();

async function service(w) {
  const win = getWindow(w);
  if (!win || typeof win.getDigitalGoodsService !== 'function') return null;
  if (serviceCache.has(win)) return serviceCache.get(win);
  let svc = null;
  try {
    svc = await win.getDigitalGoodsService(PLAY_BILLING_METHOD);
  } catch {
    svc = null;
  }
  if (svc) serviceCache.set(win, svc); // a miss is asked again next time
  return svc || null;
}

const canSell = new WeakSet();

/** True only when this build can really sell: Payment Request exists, the Play billing bridge answers AND Play
 *  returns our product (a service object alone is not proof). A yes is remembered; a no is asked again. */
export async function isPlayBillingAvailable(w) {
  const win = getWindow(w);
  if (!win || typeof win.PaymentRequest !== 'function') return false;
  if (canSell.has(win)) return true;
  const svc = await service(w);
  if (!svc) return false;
  try {
    const details = await svc.getDetails([PRO_SKU]);
    const ok = Array.isArray(details) && details.some((x) => x && x.itemId === PRO_SKU);
    if (ok) canSell.add(win);
    return ok;
  } catch {
    return false;
  }
}

/** Confirm with Google every Pro purchase this account owns that this phone has not confirmed yet. */
export async function acknowledgeOwned(w, opts = {}) {
  return acknowledgeOwnedPurchases(await service(w), { ...opts, pkg: PLAY_PACKAGE, skus: [PRO_SKU], storageKey: ACK_KEY });
}

/** Localised Play price for the Pro SKU, or null when Play did not give one. Never a typed-in figure. */
export async function getProPrice(w) {
  const svc = await service(w);
  if (!svc) return null;
  try {
    const details = await svc.getDetails([PRO_SKU]);
    const d = Array.isArray(details) ? details.find((x) => x.itemId === PRO_SKU) : null;
    if (!d || !d.price) return null;
    return formatPrice(d.price);
  } catch {
    return null;
  }
}

/** IDR has no minor units in practice: "Rp29.000". Other currencies fall back to Intl. */
export function formatPrice(price) {
  try {
    const value = Number(price.value);
    if (price.currency === 'IDR') {
      return 'Rp' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(value));
    }
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: price.currency, maximumFractionDigits: 2 })
      .format(value)
      .replace(/,00$/, '');
  } catch {
    return `${price.currency} ${price.value}`;
  }
}

/** Does this Google account already own Pro (reinstall / new phone)? */
export async function hasProPurchase(w) {
  return (await proPurchaseStatus(w)) === 'owned';
}

/**
 * What Google Play says about Pro on this account: 'owned', 'none' (Play answered with a list that
 * has no Pro: never bought, or refunded / revoked) or 'unknown' (no billing service, an error, or a
 * reply that is not a list). Only a clear 'none' may switch Pro off (Duet review 2026-12-13, A2).
 */
export async function proPurchaseStatus(w) {
  const svc = await service(w);
  if (!svc) return 'unknown';
  try {
    const list = await svc.listPurchases();
    if (!Array.isArray(list)) return 'unknown';
    return list.some((p) => p && p.itemId === PRO_SKU) ? 'owned' : 'none';
  } catch {
    return 'unknown';
  }
}

/** Buy Pro inside the Play app. Resolves true once Play reports success. */
export async function buyPro(w, opts = {}) {
  const win = getWindow(w);
  if (!(await isPlayBillingAvailable(w))) throw new PurchaseError('unavailable');
  const request = new win.PaymentRequest(
    [{ supportedMethods: PLAY_BILLING_METHOD, data: { sku: PRO_SKU } }],
    // Play ignores this total and uses the Console price.
    { total: { label: PRO_SKU, amount: { currency: 'IDR', value: '0' } } }
  );
  let response;
  try {
    response = await request.show();
  } catch (e) {
    throw new PurchaseError(e && e.name === 'AbortError' ? 'cancelled' : 'show_failed', e && e.message);
  }
  const details = response.details || {};
  const token = details.purchaseToken || details.token;
  if (!token) {
    await response.complete('fail').catch(() => null);
    throw new PurchaseError('no_token');
  }
  // Confirm with Google through our server, then close the sheet. The buyer has paid, so Pro is granted either
  // way; an unconfirmed token is retried by acknowledgeOwned() on the next start.
  if (await acknowledgeWithServer(PLAY_PACKAGE, PRO_SKU, token, opts)) rememberAcknowledged(ACK_KEY, [token], opts.storage);
  await response.complete('success');
  return true;
}
