import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';

/**
 * Calotrix native shell configuration.
 *
 * The web bundle (dist/) is packaged into the app; all API calls go to VITE_API_BASE_URL
 * (the Render deployment), and Supabase is called directly with the anon key + RLS.
 * Custom URL scheme `app.calotrix.fitness://` handles OAuth / magic-link callbacks and invites.
 */
const config: CapacitorConfig = {
  appId: 'app.calotrix.fitness',
  appName: 'Calothrix',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'never',
  },
  plugins: {
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0E1116',
      overlaysWebView: false,
    },
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      backgroundColor: '#0E1116',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    Keyboard: {
      resize: KeyboardResize.Body,
      resizeOnFullScreen: true,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
