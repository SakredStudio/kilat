// Confirms ("acknowledges") a Google Play purchase through our small server route.
// Why: in a Play TWA, PaymentResponse.complete('success') only closes the payment sheet. It does NOT acknowledge
// the purchase with Google, and Google refunds every purchase that is not acknowledged within 3 days. So the
// purchase token (nothing else: no name, no e-mail, no device id) goes to /v1/play/ack, which checks it with
// Google and acknowledges it. A failed call never blocks the buyer: access is granted, and the call repeats on
// later starts until it succeeds. The phone remembers a short one-way mark of each confirmed token, not the token.
// Same file in every studio app that sells through Play without a server of its own; keep the copies identical.

export const ACK_URL = 'https://shubhdate-api.mihir86-mp.workers.dev/v1/play/ack';

/** A short one-way mark of a token, so the phone can remember "this one is confirmed" without keeping the token. */
export function tokenMark(token) {
  let h = 5381;
  const t = String(token);
  for (let i = 0; i < t.length; i += 1) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}.${t.length}`;
}

function pickStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readMarks(store, key) {
  try {
    const v = JSON.parse(store.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Remember that these tokens are confirmed (keeps the last 20 marks). */
export function rememberAcknowledged(key, tokens, storage) {
  const store = pickStorage(storage);
  if (!store || !tokens.length) return;
  try {
    const all = [...new Set([...readMarks(store, key), ...tokens.map(tokenMark)])].slice(-20);
    store.setItem(key, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the call simply repeats on the next start */
  }
}

/** Ask our server to acknowledge one purchase with Google. True on a confirmed yes. Never throws. */
export async function acknowledgeWithServer(pkg, sku, token, { fetchImpl, timeoutMs = 8000 } = {}) {
  const f = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!f || !token || !pkg || !sku) return false;
  let timer = null;
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const call = f(ACK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pkg, sku, token: String(token) }),
      signal: ctl ? ctl.signal : undefined
    });
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        if (ctl) ctl.abort();
        resolve(null);
      }, timeoutMs);
    });
    const res = await Promise.race([call, timeout]);
    if (!res || !res.ok) return false;
    const body = await res.json().catch(() => null);
    return Boolean(body && body.ok === true);
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Acknowledge every owned purchase of `skus` (from the Digital Goods service `svc`) that this phone has not
 *  confirmed yet. Run at start and after a restore. Returns how many were confirmed now. Never throws. */
export async function acknowledgeOwnedPurchases(svc, { pkg, skus, storageKey, fetchImpl, storage, timeoutMs } = {}) {
  if (!svc || typeof svc.listPurchases !== 'function') return 0;
  let list = [];
  try {
    list = await svc.listPurchases();
  } catch {
    return 0;
  }
  if (!Array.isArray(list)) return 0;
  const store = pickStorage(storage);
  const done = store ? readMarks(store, storageKey) : [];
  const fresh = [];
  for (const p of list) {
    if (!p || !skus.includes(p.itemId) || !p.purchaseToken) continue;
    const mark = tokenMark(p.purchaseToken);
    if (done.includes(mark) || fresh.some((t) => tokenMark(t) === mark)) continue;
    if (await acknowledgeWithServer(pkg, p.itemId, p.purchaseToken, { fetchImpl, timeoutMs })) fresh.push(p.purchaseToken);
  }
  rememberAcknowledged(storageKey, fresh, store);
  return fresh.length;
}
