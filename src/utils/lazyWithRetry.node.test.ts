import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDynamicImportError,
  isStaleReactModuleMismatchError,
  isRecoverableModuleError
} from './lazyWithRetry';
import viteConfigExport from '../../vite.config';

test('isDynamicImportError recognizes standard chunk fetch failures', () => {
  assert.equal(
    isDynamicImportError(new TypeError('Failed to fetch dynamically imported module: /src/components/LoginPage.tsx')),
    true
  );
  assert.equal(isDynamicImportError(new Error('Importing a module script failed.')), true);
  assert.equal(isDynamicImportError(new Error('Ordinary runtime error')), false);
});

test('isStaleReactModuleMismatchError recognizes Vite dual-React hook dispatcher mismatches', () => {
  assert.equal(
    isStaleReactModuleMismatchError(new TypeError("Cannot read properties of null (reading 'useContext')")),
    true
  );
  assert.equal(
    isStaleReactModuleMismatchError(new TypeError("Cannot read properties of null (reading 'useState')")),
    true
  );
  assert.equal(
    isStaleReactModuleMismatchError(new TypeError("null is not an object (evaluating 'dispatcher.useContext')")),
    true
  );
  assert.equal(
    isStaleReactModuleMismatchError(new Error('Invalid hook call. Hooks can only be called inside of the body of a function component.')),
    true
  );
  assert.equal(
    isStaleReactModuleMismatchError(new TypeError("Cannot read properties of null (reading 'id')")),
    false
  );
  assert.equal(isStaleReactModuleMismatchError(null), false);
});

test('isRecoverableModuleError combines chunk fetch and dual-React mismatch checks', () => {
  assert.equal(
    isRecoverableModuleError(new TypeError("Cannot read properties of null (reading 'useContext')")),
    true
  );
  assert.equal(
    isRecoverableModuleError(new Error('Failed to fetch dynamically imported module')),
    true
  );
  assert.equal(isRecoverableModuleError(new Error('Network timeout')), false);
});

test('vite.config.ts produces deterministic define values in dev serve mode', async () => {
  const fn = viteConfigExport as (env: { command: 'serve' | 'build'; mode: string }) => any;
  const first = await fn({ command: 'serve', mode: 'development' });
  await new Promise((resolve) => setTimeout(resolve, 15));
  const second = await fn({ command: 'serve', mode: 'development' });

  assert.deepEqual(first.define, second.define);
  assert.ok(Array.isArray(first.resolve?.dedupe));
  assert.ok(first.resolve.dedupe.includes('react'));
  assert.ok(first.resolve.dedupe.includes('react-dom'));
  assert.ok(first.resolve.dedupe.includes('react-router-dom'));
  assert.ok(first.resolve.dedupe.includes('react-router'));
});
