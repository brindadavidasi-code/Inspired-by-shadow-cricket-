import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.shadowcricket.app',
  appName: 'NextGen Cricket',
  webDir: 'dist',
  backgroundColor: '#061B49',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#061B49',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
