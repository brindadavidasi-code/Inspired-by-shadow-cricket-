import fs from 'node:fs';
import path from 'node:path';

const APP_DISPLAY_NAME = 'NextGen Cricket';
const androidDir = path.resolve('android');
const resDir = path.join(androidDir, 'app', 'src', 'main', 'res');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const stringsPath = path.join(resDir, 'values', 'strings.xml');
const customResSource = path.resolve('resources', 'android', 'res');

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  const requiredTags = [
    '<uses-permission android:name="android.permission.CAMERA" />',
    '<uses-permission android:name="android.permission.VIBRATE" />',
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
    '<uses-feature android:name="android.hardware.camera" android:required="false" />',
    '<uses-feature android:name="android.hardware.camera.front" android:required="false" />',
  ];

  const missingTags = requiredTags.filter((tag) => !manifest.includes(tag));
  if (missingTags.length > 0) {
    manifest = manifest.replace(
      '<application',
      `    ${missingTags.join('\n    ')}\n\n    <application`
    );
  }

  if (!manifest.includes('android:hardwareAccelerated=')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:hardwareAccelerated="true"'
    );
  }

  if (!manifest.includes('android:icon=')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:icon="@mipmap/ic_launcher"'
    );
  }

  if (!manifest.includes('android:roundIcon=')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:roundIcon="@mipmap/ic_launcher_round"'
    );
  }

  if (manifest.includes('<activity')) {
    if (!manifest.includes('android:windowSoftInputMode=')) {
      manifest = manifest.replace(
        '<activity',
        '<activity\n            android:windowSoftInputMode="adjustResize"'
      );
    }
    if (!manifest.includes('android:configChanges=')) {
      manifest = manifest.replace(
        '<activity',
        '<activity\n            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"'
      );
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
}

// Enforce NextGen Cricket launcher & activity display names in Android strings.xml
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml.replace(
    /<string name="app_name">[^<]*<\/string>/,
    `<string name="app_name">${APP_DISPLAY_NAME}</string>`
  );
  stringsXml = stringsXml.replace(
    /<string name="title_activity_main">[^<]*<\/string>/,
    `<string name="title_activity_main">${APP_DISPLAY_NAME}</string>`
  );
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
}

// Install custom NextGen Cricket adaptive/legacy icons & splash screen into Android res/
function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

if (fs.existsSync(resDir) && fs.existsSync(customResSource)) {
  // Remove Capacitor's default vector adaptive layers & default Capacitor splash PNGs
  // so our branded NextGen Cricket adaptive icons and layer-list splash take precedence cleanly
  const staleDefaultFiles = [
    path.join(resDir, 'drawable-v24', 'ic_launcher_foreground.xml'),
    path.join(resDir, 'drawable', 'ic_launcher_background.xml'),
    path.join(resDir, 'drawable', 'splash.png'),
    ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].flatMap((dpi) => [
      path.join(resDir, `drawable-port-${dpi}`, 'splash.png'),
      path.join(resDir, `drawable-land-${dpi}`, 'splash.png'),
    ]),
  ];
  for (const stale of staleDefaultFiles) {
    if (fs.existsSync(stale)) {
      fs.unlinkSync(stale);
    }
  }
  copyDirRecursive(customResSource, resDir);
}

function findMainActivity(dir) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivity(full);
      if (found) return found;
    } else if (entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

const javaRoot = path.join(androidDir, 'app', 'src', 'main', 'java');
const mainActivityPath = findMainActivity(javaRoot);

if (mainActivityPath) {
  const mainActivitySource = `package com.shadowcricket.app;

import android.graphics.Color;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onStart() {
        super.onStart();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(Color.parseColor("#061B49"));
            WebSettings settings = getBridge().getWebView().getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
}
