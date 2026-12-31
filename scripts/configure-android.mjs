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

const REQUIRED_ICON_RESOURCES = [
  'mipmap-anydpi-v26/ic_launcher.xml',
  'mipmap-anydpi-v26/ic_launcher_round.xml',
  'values/ic_launcher_background.xml',
  ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].flatMap((dpi) => [
    `mipmap-${dpi}/ic_launcher.png`,
    `mipmap-${dpi}/ic_launcher_round.png`,
    `mipmap-${dpi}/ic_launcher_foreground.png`,
    `mipmap-${dpi}/ic_launcher_background.png`,
  ]),
];

const REQUIRED_SPLASH_RESOURCES = [
  'drawable/splash.png',
  ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].flatMap((dpi) => [
    `drawable-port-${dpi}/splash.png`,
    `drawable-land-${dpi}/splash.png`,
  ]),
];

const REQUIRED_ANDROID_RESOURCES = [
  ...REQUIRED_ICON_RESOURCES,
  ...REQUIRED_SPLASH_RESOURCES,
];

function validateIconResources(baseDir, label) {
  const invalid = [];
  for (const rel of REQUIRED_ANDROID_RESOURCES) {
    const full = path.join(baseDir, rel);
    if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
      invalid.push(rel);
    }
  }
  if (invalid.length > 0) {
    throw new Error(
      `Missing or empty branded Android icon/splash resources in ${label} (${baseDir}):\n${invalid.map((f) => `  - ${f}`).join('\n')}`
    );
  }
}

if (fs.existsSync(resDir)) {
  if (!fs.existsSync(customResSource)) {
    throw new Error(
      `Missing branded Android icon resources at ${customResSource}. Aborting so default Capacitor icons are never shipped.`
    );
  }
  validateIconResources(customResSource, 'resources/android/res');
  // Remove Capacitor's default vector adaptive layers, webp launcher icons & default splash PNGs
  // so our branded NextGen Cricket adaptive/legacy icons & splash screens take precedence cleanly on all Android API levels
  const staleDefaultFiles = [
    path.join(resDir, 'drawable-v24', 'ic_launcher_foreground.xml'),
    path.join(resDir, 'drawable-v24', 'ic_launcher_background.xml'),
    path.join(resDir, 'drawable', 'ic_launcher_foreground.xml'),
    path.join(resDir, 'drawable', 'ic_launcher_background.xml'),
    path.join(resDir, 'drawable', 'splash.png'),
    ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].flatMap((dpi) => [
      path.join(resDir, `mipmap-${dpi}`, 'ic_launcher.webp'),
      path.join(resDir, `mipmap-${dpi}`, 'ic_launcher_round.webp'),
      path.join(resDir, `mipmap-${dpi}`, 'ic_launcher_foreground.webp'),
      path.join(resDir, `mipmap-${dpi}`, 'ic_launcher_background.webp'),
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
  validateIconResources(resDir, 'android/app/src/main/res');
  console.log(
    `[configure-android] Verified & installed ${REQUIRED_ANDROID_RESOURCES.length} NextGen Cricket resources (${REQUIRED_ICON_RESOURCES.length} icons/XML + ${REQUIRED_SPLASH_RESOURCES.length} splash screens) from ${customResSource} -> ${resDir}`
  );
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
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private int lastTopDp = 0;
    private int lastRightDp = 0;
    private int lastBottomDp = 0;
    private int lastLeftDp = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setNavigationBarContrastEnforced(false);
        }

        View decor = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            Insets sys = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            lastTopDp = Math.round(sys.top / density);
            lastRightDp = Math.round(sys.right / density);
            lastBottomDp = Math.round(sys.bottom / density);
            lastLeftDp = Math.round(sys.left / density);
            pushSafeAreaInsetsToWebView();
            return insets;
        });
    }

    private void pushSafeAreaInsetsToWebView() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        final String js = String.format(
            java.util.Locale.US,
            "(function(){var r=document.documentElement.style;r.setProperty('--android-inset-top','%dpx');r.setProperty('--android-inset-right','%dpx');r.setProperty('--android-inset-bottom','%dpx');r.setProperty('--android-inset-left','%dpx');})();",
            lastTopDp, lastRightDp, lastBottomDp, lastLeftDp
        );
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    @Override
    public void onStart() {
        super.onStart();
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.parseColor("#061B49"));
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            ViewCompat.requestApplyInsets(getWindow().getDecorView());
            pushSafeAreaInsetsToWebView();
            webView.postDelayed(this::pushSafeAreaInsetsToWebView, 450);
            webView.postDelayed(this::pushSafeAreaInsetsToWebView, 1200);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        ViewCompat.requestApplyInsets(getWindow().getDecorView());
        pushSafeAreaInsetsToWebView();
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
}
