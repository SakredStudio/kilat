import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rp, formatIdr, parseIdr, avatarColor, avatarInitials, formatDateId } from '../lib/format.js';

test('format: rp() formats integer IDR with Indonesian dot thousands separator and no decimals', () => {
  assert.equal(rp(0), 'Rp0');
  assert.equal(rp(60000), 'Rp60.000');
  assert.equal(rp(350000), 'Rp350.000');
  assert.equal(rp(1250000), 'Rp1.250.000');
  assert.equal(rp(1250000, { spaced: true }), 'Rp 1.250.000');
  assert.equal(rp(1250000, { withPrefix: false }), '1.250.000');
  assert.equal(formatIdr(780000), 'Rp780.000');
});

test('format: parseIdr() parses formatted IDR strings and numbers cleanly', () => {
  assert.equal(parseIdr(350000), 350000);
  assert.equal(parseIdr('350.000'), 350000);
  assert.equal(parseIdr('Rp 1.250.000'), 1250000);
  assert.equal(parseIdr('Rp60.000'), 60000);
  assert.throws(() => parseIdr('abc'), RangeError);
  assert.throws(() => parseIdr(-100), RangeError);
});

test('format: parseIdr() truncates sen, handles shorthands, and rejects ambiguous text', () => {
  assert.equal(parseIdr('10.000,50'), 10000);
  assert.equal(parseIdr('10.000,99'), 10000);
  assert.equal(parseIdr('10,000.50'), 10000);
  assert.equal(parseIdr('10,000.99'), 10000);
  assert.equal(parseIdr('5000.99'), 5000);
  assert.equal(parseIdr('5000,50'), 5000);
  assert.equal(parseIdr('Rp10.000,-'), 10000);
  assert.equal(parseIdr(10000.9), 10000);
  assert.equal(parseIdr('50000'), 50000);
  assert.equal(parseIdr('50rb'), 50000);
  assert.equal(parseIdr('50 ribu'), 50000);
  assert.equal(parseIdr('50k'), 50000);
  assert.equal(parseIdr('29,5rb'), 29500);
  assert.equal(parseIdr('1,5jt'), 1500000);
  assert.equal(parseIdr('2 juta'), 2000000);
  assert.equal(parseIdr('1.234.567'), 1234567);

  for (const bad of ['', '   ', '29,5', '29.5', '1.5', '50rb5', 'abc']) {
    assert.throws(() => parseIdr(bad), RangeError, `expected RangeError for ${JSON.stringify(bad)}`);
  }
});

test('format: avatarInitials, avatarColor, and formatDateId work deterministically', () => {
  assert.equal(avatarInitials('Pak Budi Santoso'), 'PB');
  assert.equal(avatarInitials('Siti'), 'S');
  assert.equal(avatarColor('Pak Budi Santoso'), avatarColor('Pak Budi Santoso'));
  assert.equal(formatDateId('2026-10-24'), '24 Okt 2026');
});

test('parseIdr: a unit with three digits after the separator is refused, never guessed', () => {
  for (const v of ['1.500rb', '1.250jt', '50.000rb', '1,500k']) {
    assert.throws(() => parseIdr(v), RangeError, v);
  }
  assert.equal(parseIdr('1,5jt'), 1500000);
  assert.equal(parseIdr('29,55rb'), 29550);
});
