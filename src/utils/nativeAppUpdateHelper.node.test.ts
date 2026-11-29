import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDownloadProgressPercent,
  parseNativeAppUpdateState,
  shouldShowNativeUpdateBanner,
  isNativeAppUpdateBridgeAvailable,
} from './nativeAppUpdateHelper';

test('computeDownloadProgressPercent computes clamped percentages and handles edge cases', () => {
  assert.equal(computeDownloadProgressPercent(0, 1000), 0);
  assert.equal(computeDownloadProgressPercent(500, 1000), 50);
  assert.equal(computeDownloadProgressPercent(1000, 1000), 100);
  assert.equal(computeDownloadProgressPercent(1500, 1000), 100);
  assert.equal(computeDownloadProgressPercent(-10, 1000), null);
  assert.equal(computeDownloadProgressPercent(100, 0), null);
  assert.equal(computeDownloadProgressPercent(undefined, undefined), null);
});

test('parseNativeAppUpdateState parses JSON strings, objects, and malformed payloads safely', () => {
  const fromJson = parseNativeAppUpdateState(
    JSON.stringify({
      status: 'downloading',
      bytesDownloaded: 2500000,
      totalBytesToDownload: 10000000,
      availableVersionCode: 16,
    })
  );
  assert.equal(fromJson.status, 'DOWNLOADING');
  assert.equal(fromJson.bytesDownloaded, 2500000);
  assert.equal(fromJson.totalBytesToDownload, 10000000);
  assert.equal(fromJson.availableVersionCode, 16);
  assert.equal(fromJson.progressPercent, 25);

  const downloaded = parseNativeAppUpdateState({
    status: 'DOWNLOADED',
    bytesDownloaded: 0,
    totalBytesToDownload: 0,
    availableVersionCode: 16,
  });
  assert.equal(downloaded.status, 'DOWNLOADED');
  assert.equal(downloaded.progressPercent, 100);

  const malformed = parseNativeAppUpdateState('{broken json');
  assert.equal(malformed.status, 'IDLE');
  assert.equal(malformed.progressPercent, null);

  const unknownStatus = parseNativeAppUpdateState({ status: 'WEIRD_STATE', bytesDownloaded: -5 });
  assert.equal(unknownStatus.status, 'IDLE');
  assert.equal(unknownStatus.bytesDownloaded, 0);
});

test('shouldShowNativeUpdateBanner displays only for active/ready update states and respects dismissal', () => {
  assert.equal(
    shouldShowNativeUpdateBanner(parseNativeAppUpdateState({ status: 'IDLE' })),
    false
  );
  assert.equal(
    shouldShowNativeUpdateBanner(parseNativeAppUpdateState({ status: 'CANCELED' })),
    false
  );
  assert.equal(
    shouldShowNativeUpdateBanner(parseNativeAppUpdateState({ status: 'FAILED' })),
    false
  );
  assert.equal(
    shouldShowNativeUpdateBanner(parseNativeAppUpdateState({ status: 'INSTALLED' })),
    false
  );

  const downloading = parseNativeAppUpdateState({
    status: 'DOWNLOADING',
    bytesDownloaded: 40,
    totalBytesToDownload: 100,
    availableVersionCode: 16,
  });
  assert.equal(shouldShowNativeUpdateBanner(downloading, null), true);
  assert.equal(shouldShowNativeUpdateBanner(downloading, 16), false);

  const downloaded = parseNativeAppUpdateState({
    status: 'DOWNLOADED',
    availableVersionCode: 16,
  });
  assert.equal(shouldShowNativeUpdateBanner(downloaded, null), true);
  assert.equal(shouldShowNativeUpdateBanner(downloaded, 16), false);
  // Newer version re-enables prompt
  assert.equal(shouldShowNativeUpdateBanner(downloaded, 15), true);

  const installing = parseNativeAppUpdateState({
    status: 'INSTALLING',
    availableVersionCode: 16,
  });
  assert.equal(shouldShowNativeUpdateBanner(installing, 16), true);
});

test('isNativeAppUpdateBridgeAvailable detects injected Android bridge safely', () => {
  assert.equal(isNativeAppUpdateBridgeAvailable(undefined), false);
  assert.equal(isNativeAppUpdateBridgeAvailable({}), false);
  assert.equal(
    isNativeAppUpdateBridgeAvailable({
      SmartRunAppUpdate: {
        isSupported: () => false,
        completeUpdate: () => {},
      },
    }),
    false
  );
  assert.equal(
    isNativeAppUpdateBridgeAvailable({
      SmartRunAppUpdate: {
        isSupported: () => true,
        completeUpdate: () => {},
      },
    }),
    true
  );
});
