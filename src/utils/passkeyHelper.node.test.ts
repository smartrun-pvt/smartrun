import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PASSKEY_NAME_LENGTH,
  sanitizePasskeyDeviceName
} from './passkeyHelper.ts';

test('sanitizePasskeyDeviceName trims and normalizes valid custom passkey names', () => {
  const res = sanitizePasskeyDeviceName('   Hasib\'s   Pixel   9   Pro  ');
  assert.equal(res.valid, true);
  assert.equal(res.name, "Hasib's Pixel 9 Pro");
});

test('sanitizePasskeyDeviceName strips control characters cleanly', () => {
  const res = sanitizePasskeyDeviceName('Work\t\nLaptop\u0000 2026');
  assert.equal(res.valid, true);
  assert.equal(res.name, 'WorkLaptop 2026');
});

test('sanitizePasskeyDeviceName rejects empty, whitespace-only, and non-string values', () => {
  assert.equal(sanitizePasskeyDeviceName('').valid, false);
  assert.equal(sanitizePasskeyDeviceName('     ').valid, false);
  assert.equal(sanitizePasskeyDeviceName(null).valid, false);
  assert.equal(sanitizePasskeyDeviceName(12345).valid, false);
});

test('sanitizePasskeyDeviceName enforces max length strictly', () => {
  const exact = 'a'.repeat(MAX_PASSKEY_NAME_LENGTH);
  assert.equal(sanitizePasskeyDeviceName(exact).valid, true);

  const tooLong = 'a'.repeat(MAX_PASSKEY_NAME_LENGTH + 1);
  const res = sanitizePasskeyDeviceName(tooLong);
  assert.equal(res.valid, false);
  assert.match(res.error || '', /60 characters/);
});
