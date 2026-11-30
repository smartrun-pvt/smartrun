import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

test('Android styles.xml has zero deprecated Android 15 edge-to-edge attributes', () => {
  const stylesXml = readText('android/app/src/main/res/values/styles.xml');

  const deprecatedAttributes = [
    'android:statusBarColor',
    'android:navigationBarColor',
    'android:navigationBarDividerColor',
    'android:windowLayoutInDisplayCutoutMode',
    'android:windowOptOutEdgeToEdgeEnforcement',
    'shortEdges',
  ];

  for (const attr of deprecatedAttributes) {
    assert.equal(
      stylesXml.includes(attr),
      false,
      `styles.xml must not contain deprecated Android 15 edge-to-edge attribute: ${attr}`
    );
  }
});

test('MainActivity enables EdgeToEdge with explicit transparent light SystemBarStyle before super.onCreate', () => {
  const mainActivity = readText('android/app/src/main/java/in/smartrun/app/MainActivity.java');

  assert.match(mainActivity, /import android\.graphics\.Color;/);
  assert.match(mainActivity, /import androidx\.activity\.EdgeToEdge;/);
  assert.match(mainActivity, /import androidx\.activity\.SystemBarStyle;/);

  const edgeToEdgeIdx = mainActivity.indexOf('EdgeToEdge.enable(');
  const superOnCreateIdx = mainActivity.indexOf('super.onCreate(savedInstanceState);');
  assert.ok(edgeToEdgeIdx > 0, 'MainActivity must call EdgeToEdge.enable(...)');
  assert.ok(superOnCreateIdx > edgeToEdgeIdx, 'EdgeToEdge.enable(...) must run before super.onCreate(...)');

  assert.match(
    mainActivity,
    /EdgeToEdge\.enable\(\s*this,\s*SystemBarStyle\.light\(Color\.TRANSPARENT,\s*Color\.TRANSPARENT\),\s*SystemBarStyle\.light\(Color\.TRANSPARENT,\s*Color\.TRANSPARENT\)\s*\);/
  );

  // Ensure MainActivity never calls deprecated window color or systemUiVisibility APIs
  assert.equal(mainActivity.includes('setStatusBarColor'), false);
  assert.equal(mainActivity.includes('setNavigationBarColor'), false);
  assert.equal(mainActivity.includes('setNavigationBarDividerColor'), false);
  assert.equal(mainActivity.includes('setSystemUiVisibility'), false);
});

test('Deprecated @capacitor/status-bar plugin is completely removed from Android and Web configs', () => {
  const appTsx = readText('src/App.tsx');
  const capacitorConfigTs = readText('capacitor.config.ts');
  const androidCapConfig = readText('android/app/src/main/assets/capacitor.config.json');
  const androidCapPlugins = readText('android/app/src/main/assets/capacitor.plugins.json');
  const capBuildGradle = readText('android/app/capacitor.build.gradle');
  const capSettingsGradle = readText('android/capacitor.settings.gradle');
  const packageJson = readText('package.json');
  const viteConfig = readText('vite.config.ts');

  assert.equal(appTsx.includes('@capacitor/status-bar'), false);
  assert.equal(capacitorConfigTs.includes('StatusBar'), false);
  assert.equal(androidCapConfig.includes('StatusBar'), false);
  assert.equal(androidCapPlugins.includes('@capacitor/status-bar'), false);
  assert.equal(capBuildGradle.includes(':capacitor-status-bar'), false);
  assert.equal(capSettingsGradle.includes(':capacitor-status-bar'), false);
  assert.equal(packageJson.includes('@capacitor/status-bar'), false);
  assert.equal(viteConfig.includes('@capacitor/status-bar'), false);

  // Built-in Capacitor 8 SystemBars plugin remains configured with LIGHT style and disabled inset override
  assert.match(capacitorConfigTs, /SystemBars:\s*\{\s*insetsHandling:\s*'disable',\s*style:\s*'LIGHT'/);
  const parsedAndroidCapConfig = JSON.parse(androidCapConfig);
  assert.deepEqual(parsedAndroidCapConfig.plugins.SystemBars, {
    insetsHandling: 'disable',
    style: 'LIGHT',
  });
});

test('App version is set consistently to 15 (1.1.4) and keeps canonical package in.smartrun.app', () => {
  const buildGradle = readText('android/app/build.gradle');
  const packageJson = JSON.parse(readText('package.json'));
  const viteConfig = readText('vite.config.ts');
  const versionTs = readText('src/version.ts');
  const publicVersionJson = JSON.parse(readText('public/version.json'));

  assert.match(buildGradle, /applicationId\s+"in\.smartrun\.app"/);
  assert.equal(buildGradle.includes('com.girirajpower.buildnow'), false);
  assert.match(buildGradle, /versionCode\s+15\b/);
  assert.match(buildGradle, /versionName\s+"1\.1\.4"/);

  assert.equal(packageJson.version, '1.1.4');
  assert.match(viteConfig, /APP_VERSION_CODE\s*=\s*15\b/);
  assert.match(versionTs, /APP_VERSION_CODE\s*=\s*15\b/);
  assert.equal(publicVersionJson.version, '1.1.4');
  assert.equal(publicVersionJson.versionCode, 15);
});
