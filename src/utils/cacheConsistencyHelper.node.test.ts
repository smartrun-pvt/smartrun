import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isNoCacheStaticAsset,
  isHashedImmutableAsset,
  shouldAutoReloadForNewBuild,
  NO_STORE_CACHE_HEADERS
} from './cacheConsistencyHelper';

test('isNoCacheStaticAsset catches sw.js, index.html, version.json, and manifests', () => {
  assert.equal(isNoCacheStaticAsset('/app/public/sw.js'), true);
  assert.equal(isNoCacheStaticAsset('/app/dist/index.html'), true);
  assert.equal(isNoCacheStaticAsset('/app/public/version.json'), true);
  assert.equal(isNoCacheStaticAsset('/app/public/manifest.json'), true);
  assert.equal(isNoCacheStaticAsset('/app/public/manifest.webmanifest'), true);
  assert.equal(isNoCacheStaticAsset('/app/dist/assets/index-ABC123.js'), false);
});

test('isHashedImmutableAsset allows hashed /assets/*.js and images but blocks sw.js and root js', () => {
  assert.equal(isHashedImmutableAsset('/app/dist/assets/index-ABC123.js'), true);
  assert.equal(isHashedImmutableAsset('/app/dist/assets/index-ABC123.css'), true);
  assert.equal(isHashedImmutableAsset('/app/public/SmartRun.png'), true);
  assert.equal(isHashedImmutableAsset('/app/public/sw.js'), false);
  assert.equal(isHashedImmutableAsset('/app/dist/sw.js'), false);
  assert.equal(isHashedImmutableAsset('/app/public/cordova.js'), false);
  assert.equal(isHashedImmutableAsset('/app/dist/index.html'), false);
});

test('NO_STORE_CACHE_HEADERS includes both browser and Cloudflare CDN directives', () => {
  assert.match(NO_STORE_CACHE_HEADERS['Cache-Control'], /no-store/);
  assert.equal(NO_STORE_CACHE_HEADERS['CDN-Cache-Control'], 'no-store');
  assert.equal(NO_STORE_CACHE_HEADERS['Cloudflare-CDN-Cache-Control'], 'no-store');
});

test('shouldAutoReloadForNewBuild only triggers once per new production build on safe routes', () => {
  const base = {
    clientBuildId: 'v1.1.4-15-1000',
    serverBuildId: 'v1.1.4-15-2000',
    isDev: false,
    isNativeApp: false,
    hostname: 'www.smartrun.in',
    pathname: '/',
    hasActiveInputFocus: false,
    lastReloadedBuildId: null
  };

  assert.equal(shouldAutoReloadForNewBuild(base), true);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, hostname: 'smartrun.in' }), true);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, lastReloadedBuildId: 'v1.1.4-15-2000' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, clientBuildId: 'v1.1.4-15-2000' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, isDev: true }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, isNativeApp: true }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, hostname: 'localhost' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, hostname: 'ais-dev-xyz.run.app' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, pathname: '/cart' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, pathname: '/orders/123' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, pathname: '/login' }), false);
  assert.equal(shouldAutoReloadForNewBuild({ ...base, hasActiveInputFocus: true }), false);
});
