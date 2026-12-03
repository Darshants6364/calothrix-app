import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Calotrix Capacitor configuration (Phase 5B scaffolding).
 *
 * Deferred native integrations (do NOT install plugins until dedicated Firebase/IAM & store setup):
 * - TODO(Phase 6 - Push): Add @capacitor/push-notifications + APNs/FCM native capability.
 * - TODO(Phase 6 - Deep Links): Configure App Links (Android assetlinks.json) & Universal Links (iOS apple-app-site-association) for invite links (`/?invite=...&coach=...`).
 * - TODO(Phase 6 - Health): Integrate Health Connect (Android) & Apple HealthKit (iOS) step/workout sync plugins.
 * - TODO(Phase 6 - Store): Run `npx cap add android && npx cap add ios`, configure signing keystores/provisioning profiles, and generate icon/splash sets from `resources/`.
 */
const config: CapacitorConfig = {
  appId: 'app.calotrix.fitness',
  appName: 'Calotrix',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  plugins: {
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0E1116',
      overlaysWebView: false,
    },
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#0E1116',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
  },
};

export default config;
