#!/usr/bin/env node
/**
 * SmartRun Pre-Build CI Guardrails
 * Fast, zero-dependency static security, hygiene, and release-consistency gate
 * executed BEFORE every Web, Docker, and Android build in GitHub Actions and locally.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const errors = [];
const warnings = [];

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function fail(msg) {
  errors.push(msg);
}

function warn(msg) {
  warnings.push(msg);
}

function checkPackageJson() {
  const pkg = JSON.parse(readText('package.json'));
  if (pkg.scripts && Object.prototype.hasOwnProperty.call(pkg.scripts, 'postinstall')) {
    fail('package.json must NOT define a "postinstall" script (breaks Cloud Run Docker builds before COPY . .). Use npm run patch:android instead.');
  }
  for (const requiredScript of ['build', 'lint', 'test', 'start']) {
    if (!pkg.scripts || !pkg.scripts[requiredScript]) {
      fail(`package.json is missing required script: "${requiredScript}"`);
    }
  }
  return pkg;
}

function checkVersionConsistency(pkg) {
  const buildGradle = readText('android/app/build.gradle');
  const viteConfig = readText('vite.config.ts');
  const versionTs = readText('src/version.ts');
  const publicVersionJson = JSON.parse(readText('public/version.json'));

  const gradleVersionCode = buildGradle.match(/versionCode\s+(\d+)/)?.[1];
  const gradleVersionName = buildGradle.match(/versionName\s+"([^"]+)"/)?.[1];
  const viteVersionCode = viteConfig.match(/APP_VERSION_CODE\s*=\s*(\d+)/)?.[1];
  const versionTsCode = versionTs.match(/APP_VERSION_CODE\s*=\s*(\d+)/)?.[1];

  if (!gradleVersionCode || !gradleVersionName) {
    fail('Could not parse versionCode / versionName in android/app/build.gradle');
    return;
  }

  if (pkg.version !== gradleVersionName) {
    fail(`Version mismatch: package.json (${pkg.version}) !== android/app/build.gradle versionName (${gradleVersionName})`);
  }
  if (String(publicVersionJson.version) !== gradleVersionName) {
    fail(`Version mismatch: public/version.json (${publicVersionJson.version}) !== android/app/build.gradle versionName (${gradleVersionName})`);
  }
  if (String(publicVersionJson.versionCode) !== gradleVersionCode) {
    fail(`versionCode mismatch: public/version.json (${publicVersionJson.versionCode}) !== android/app/build.gradle (${gradleVersionCode})`);
  }
  if (viteVersionCode !== gradleVersionCode) {
    fail(`versionCode mismatch: vite.config.ts (${viteVersionCode}) !== android/app/build.gradle (${gradleVersionCode})`);
  }
  if (versionTsCode !== gradleVersionCode) {
    fail(`versionCode mismatch: src/version.ts (${versionTsCode}) !== android/app/build.gradle (${gradleVersionCode})`);
  }
}

function checkAndroidReleaseConfig() {
  const buildGradle = readText('android/app/build.gradle');
  const manifest = readText('android/app/src/main/AndroidManifest.xml');
  const capConfig = readText('capacitor.config.ts');

  if (!/applicationId\s+"in\.smartrun\.app"/.test(buildGradle)) {
    fail('android/app/build.gradle must declare applicationId "in.smartrun.app"');
  }
  for (const [label, content] of [
    ['android/app/build.gradle', buildGradle],
    ['AndroidManifest.xml', manifest],
    ['capacitor.config.ts', capConfig],
  ]) {
    if (content.includes('com.girirajpower.buildnow')) {
      fail(`Legacy package name "com.girirajpower.buildnow" detected in ${label}`);
    }
  }
  if (!/debuggable\s+false/.test(buildGradle)) {
    fail('android/app/build.gradle release buildType must set debuggable false');
  }
  if (!/minifyEnabled\s+true/.test(buildGradle) || !/shrinkResources\s+true/.test(buildGradle)) {
    fail('android/app/build.gradle release buildType must enable minifyEnabled true and shrinkResources true');
  }
  if (!/debugSymbolLevel\s+'(SYMBOL_TABLE|FULL)'/.test(buildGradle)) {
    fail("android/app/build.gradle release buildType must configure ndk { debugSymbolLevel 'SYMBOL_TABLE' }");
  }
}

function checkForbiddenFiles() {
  const aiStudioAssetsDir = path.join(ROOT_DIR, 'public/assets/aistudio');
  if ((process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true') && fs.existsSync(aiStudioAssetsDir)) {
    fail('Temporary directory public/assets/aistudio/ must never be present in CI / repository checkout.');
  }

  let trackedFiles = [];
  try {
    const out = execSync('git ls-files', { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    trackedFiles = out.split(/\r?\n/).filter(Boolean);
  } catch {
    warn('git metadata unavailable; skipping git ls-files tracked-file hygiene check.');
    return;
  }

  const forbiddenPatterns = [
    { regex: /^data\/(?!fee-settings\.json$).+\.json$/i, reason: 'Runtime customer data JSON must never be committed to Git' },
    { regex: /\.(jks|keystore|p12)$/i, reason: 'Android signing keystore must never be committed to Git' },
    { regex: /(^|\/)downloaded-logs-.*\.json$/i, reason: 'Downloaded Cloud logs must never be committed to Git' },
    { regex: /^public\/assets\/aistudio\//i, reason: 'Temporary AI Studio media must never be committed to Git' },
    { regex: /(^|\/)google-services\.json$/i, reason: 'google-services.json should be injected via CI secret, not tracked in Git' },
  ];

  for (const filePath of trackedFiles) {
    for (const rule of forbiddenPatterns) {
      if (rule.regex.test(filePath)) {
        fail(`${rule.reason}: ${filePath}`);
      }
    }
  }
}

function walkSourceFiles(dirPath, collected = []) {
  if (!fs.existsSync(dirPath)) return collected;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      walkSourceFiles(full, collected);
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name) && !/\.test\.(ts|tsx|js)$/.test(entry.name)) {
      collected.push(full);
    }
  }
  return collected;
}

function checkHardcodedSecrets() {
  const files = walkSourceFiles(path.join(ROOT_DIR, 'src'));
  const serverFile = path.join(ROOT_DIR, 'server.ts');
  if (fs.existsSync(serverFile)) files.push(serverFile);

  const secretPatterns = [
    { name: 'Private Key PEM block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { name: 'Hardcoded Resend API key', regex: /['"`]re_[A-Za-z0-9_]{24,}['"`]/ },
    { name: 'Hardcoded Razorpay live secret', regex: /RAZORPAY_KEY_SECRET\s*[:=]\s*['"`][A-Za-z0-9]{16,}['"`]/ },
  ];

  for (const fullPath of files) {
    const content = fs.readFileSync(fullPath, 'utf8');
    const rel = path.relative(ROOT_DIR, fullPath);
    for (const pattern of secretPatterns) {
      if (pattern.regex.test(content)) {
        fail(`Potential ${pattern.name} detected in ${rel}`);
      }
    }
  }
}

const pkg = checkPackageJson();
checkVersionConsistency(pkg);
checkAndroidReleaseConfig();
checkForbiddenFiles();
checkHardcodedSecrets();

for (const w of warnings) {
  console.warn(`[CI Guardrail Warning] ${w}`);
}

if (errors.length > 0) {
  console.error('\n[CI Guardrails FAILED]');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('[CI Guardrails] All security, version-sync, hygiene, and Android release checks passed.');
