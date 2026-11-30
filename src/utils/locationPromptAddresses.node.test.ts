import test from 'node:test';
import assert from 'node:assert/strict';
import type { KolkataArea, SavedAddress } from '../types.ts';
import {
  MAX_PROMPT_SAVED_ADDRESSES,
  selectPromptSavedAddresses,
  formatPromptSavedAddressLine,
  buildPromptLocalSearchResults
} from './locationPromptAddresses.ts';

function makeAddress(id: string, overrides: Partial<SavedAddress> = {}): SavedAddress {
  return {
    id,
    tag: 'home',
    houseName: `House ${id}`,
    houseFlat: `Flat ${id}`,
    buildingRoad: `${id} Park Street`,
    area: {
      name: 'Salt Lake',
      pincode: '700091',
      zone: 'East',
      hub: 'Salt Lake Hub',
      deliveryMinutes: 45,
      serviceable: true
    },
    ...overrides
  };
}

test('returns empty list when user is not logged in even if addresses are passed', () => {
  const result = selectPromptSavedAddresses({
    isLoggedIn: false,
    savedAddresses: [makeAddress('1'), makeAddress('2')]
  });

  assert.deepEqual(result, { visibleAddresses: [], totalCount: 0, hiddenCount: 0 });
});

test('caps visible saved addresses to at most 3 and reports hiddenCount', () => {
  assert.equal(MAX_PROMPT_SAVED_ADDRESSES, 3);
  const addresses = [makeAddress('1'), makeAddress('2'), makeAddress('3'), makeAddress('4'), makeAddress('5')];

  const result = selectPromptSavedAddresses({
    isLoggedIn: true,
    savedAddresses: addresses
  });

  assert.equal(result.visibleAddresses.length, 3);
  assert.deepEqual(
    result.visibleAddresses.map((a) => a.id),
    ['1', '2', '3']
  );
  assert.equal(result.totalCount, 5);
  assert.equal(result.hiddenCount, 2);
});

test('prioritizes active saved address into the visible top 3 when it is further down the list', () => {
  const addresses = [makeAddress('1'), makeAddress('2'), makeAddress('3'), makeAddress('4')];

  const result = selectPromptSavedAddresses({
    isLoggedIn: true,
    savedAddresses: addresses,
    activeAddress: addresses[3]
  });

  assert.deepEqual(
    result.visibleAddresses.map((a) => a.id),
    ['4', '1', '2']
  );
  assert.equal(result.totalCount, 4);
  assert.equal(result.hiddenCount, 1);
});

test('deduplicates address IDs and ignores malformed entries safely', () => {
  const valid1 = makeAddress('a1');
  const valid2 = makeAddress('a2');
  const duplicate1 = makeAddress('a1', { houseName: 'Duplicate' });

  const result = selectPromptSavedAddresses({
    isLoggedIn: true,
    savedAddresses: [null as any, { id: '' } as any, valid1, duplicate1, valid2]
  });

  assert.deepEqual(
    result.visibleAddresses.map((a) => a.id),
    ['a1', 'a2']
  );
  assert.equal(result.totalCount, 2);
  assert.equal(result.hiddenCount, 0);
});

test('formatPromptSavedAddressLine prefers houseName, falls back to houseFlat, and deduplicates parts', () => {
  const a1 = makeAddress('1', { houseName: 'Shanti Villa', buildingRoad: 'Kasba Main Rd' });
  assert.equal(formatPromptSavedAddressLine(a1), 'Shanti Villa, Kasba Main Rd, Salt Lake');

  const a2 = makeAddress('2', { houseName: '', houseFlat: 'Flat 4B', buildingRoad: 'Salt Lake' });
  assert.equal(formatPromptSavedAddressLine(a2), 'Flat 4B, Salt Lake');

  const a3 = makeAddress('3', {
    houseName: '',
    houseFlat: '',
    buildingRoad: '',
    area: { name: '', pincode: '700001', zone: 'Central', hub: 'Central Hub', deliveryMinutes: 45, serviceable: true }
  });
  assert.equal(formatPromptSavedAddressLine(a3), 'Kolkata');
});

test('buildPromptLocalSearchResults matches area name, pincode, and street while respecting maxResults', () => {
  const sampleAreas: KolkataArea[] = [
    { name: 'Salt Lake Sector V', pincode: '700091', zone: 'East', hub: 'Salt Lake Hub', deliveryMinutes: 30, serviceable: true, exactStreet: 'Ring Road', lat: 22.5735, lng: 88.4331 },
    { name: 'Kasba', pincode: '700042', zone: 'South', hub: 'Kasba Hub', deliveryMinutes: 20, serviceable: true, exactStreet: 'Rashbehari Connector', lat: 22.5176, lng: 88.3832 },
    { name: 'Park Street', pincode: '700016', zone: 'Central', hub: 'Central Hub', deliveryMinutes: 25, serviceable: true, exactStreet: 'Mother Teresa Sarani', lat: 22.5551, lng: 88.3515 }
  ];

  assert.deepEqual(buildPromptLocalSearchResults('   ', sampleAreas), []);
  assert.equal(buildPromptLocalSearchResults('700042', sampleAreas)[0]?.name, 'Kasba');
  assert.equal(buildPromptLocalSearchResults('rashbehari', sampleAreas)[0]?.pincode, '700042');
  assert.equal(buildPromptLocalSearchResults('7000', sampleAreas, 2).length, 2);
});
