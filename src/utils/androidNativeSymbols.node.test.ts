import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const gradlePath = path.join(process.cwd(), 'android/app/build.gradle');
const gradleSource = fs.readFileSync(gradlePath, 'utf8');

test('android/app/build.gradle enables release NDK debugSymbolLevel for Play Console', () => {
  assert.match(gradleSource, /debugSymbolLevel\s+['"](SYMBOL_TABLE|FULL)['"]/);
});

test('android/app/build.gradle hooks pre-packaging native symbol tasks before packageReleaseBundle', () => {
  assert.match(gradleSource, /extractReleaseNativeSymbolTables/);
  assert.match(gradleSource, /extractReleaseNativeDebugMetadata/);
  assert.match(gradleSource, /mergeReleaseNativeDebugMetadata/);
  assert.match(gradleSource, /outputs\.upToDateWhen/);
  assert.match(gradleSource, /BUNDLE-METADATA\/com\.android\.tools\.build\.debugsymbols\//);
  assert.match(gradleSource, /verifyPlayNativeDebugSymbols/);
});

test('android/app/build.gradle uses POSIX zip paths and never overwrites existing NDK-extracted .so.sym/.so.dbg files', () => {
  // Ensures forward-slash zip entries (required on Windows builds) and skips __MACOSX
  assert.match(gradleSource, /normalizedName\.startsWith\('__MACOSX\/'\)/);
  assert.match(gradleSource, /existingSym\.exists\(\)/);
  assert.match(gradleSource, /existingEntries\.containsKey\(symKey\)\s*\|\|\s*existingEntries\.containsKey\(dbgKey\)/);
});

test('android/app/build.gradle has balanced braces', () => {
  let depth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < gradleSource.length; i++) {
    const ch = gradleSource[i];
    const next = gradleSource[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inSingleQuote || inDoubleQuote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (inSingleQuote && ch === "'") {
        inSingleQuote = false;
      } else if (inDoubleQuote && ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    assert.ok(depth >= 0, `Unbalanced closing brace at offset ${i}`);
  }
  assert.equal(depth, 0, 'Braces in android/app/build.gradle must be balanced');
});
