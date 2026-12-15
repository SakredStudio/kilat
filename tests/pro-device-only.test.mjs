// Duet review 2026-12-13, A1: Pro is a Google Play purchase on THIS phone. A backup file or a cloud-vault
// restore must never switch it on (a paying shop sharing its backup gave Pro to everyone who imported it),
// and must never switch it off on a phone that really bought it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, updateSettings, exportBackupJson, parseBackup,
  importBackupJson, keepDeviceAccess, loadState, isProActive
} from '../lib/store.js';

function createMemoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

test('pro: a paying phone\'s backup carries no Pro flag', () => {
  const paid = updateSettings(createInitialState(), { isPro: true }, createMemoryStorage());
  const out = JSON.parse(exportBackupJson(paid));
  assert.equal('isPro' in out.settings, false);
});

test('pro: importing a paying shop\'s backup on a free phone does not give Pro', () => {
  const paid = updateSettings(createInitialState(), { isPro: true }, createMemoryStorage());
  const friend = createMemoryStorage();
  const after = importBackupJson(exportBackupJson(paid), friend);
  assert.equal(after.settings.isPro, false);
  assert.equal(isProActive(loadState(friend)), false);
});

test('pro: a hand-edited backup with "isPro": true does not give Pro (file import and cloud restore paths)', () => {
  const forged = JSON.stringify({ ...JSON.parse(exportBackupJson(createInitialState())), settings: { ...createInitialState().settings, isPro: true } });
  assert.equal(parseBackup(forged).state.settings.isPro, false);
  assert.equal(importBackupJson(forged, createMemoryStorage()).settings.isPro, false);
  // cloud restore = parseBackup + keepDeviceAccess against the current (free) phone
  assert.equal(keepDeviceAccess(parseBackup(forged).state, createInitialState()).settings.isPro, false);
});

test('pro: restoring a backup on a phone that bought Pro keeps Pro', () => {
  const mem = createMemoryStorage();
  updateSettings(createInitialState(), { isPro: true }, mem);
  const after = importBackupJson(exportBackupJson(createInitialState()), mem);
  assert.equal(after.settings.isPro, true);
  assert.equal(keepDeviceAccess(parseBackup(exportBackupJson(createInitialState())).state, loadState(mem)).settings.isPro, true);
});
