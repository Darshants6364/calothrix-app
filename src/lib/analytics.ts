import * as Sentry from '@sentry/react';
import posthog from 'posthog-js';

export type CalotrixAnalyticsEvent =
  | 'signup'
  | 'onboarding_complete'
  | 'meal_logged'
  | 'weight_logged'
  | 'ai_scan'
  | 'workout_completed'
  | 'paywall_view'
  | 'subscribe';

const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
const posthogKey = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const posthogHost = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://us.i.posthog.com';

let sentryEnabled = false;
let posthogEnabled = false;

if (typeof window !== 'undefined') {
  if (sentryDsn && sentryDsn.trim().startsWith('http')) {
    try {
      Sentry.init({
        dsn: sentryDsn.trim(),
        tracesSampleRate: 0.1,
      });
      sentryEnabled = true;
    } catch {
      sentryEnabled = false;
    }
  }

  if (posthogKey && posthogKey.trim().length > 4) {
    try {
      posthog.init(posthogKey.trim(), {
        api_host: posthogHost,
        person_profiles: 'identified_only',
        autocapture: false,
        capture_pageview: false,
      });
      posthogEnabled = true;
    } catch {
      posthogEnabled = false;
    }
  }
}

export function identifyUser(uid: string, traits?: Record<string, unknown>): void {
  if (sentryEnabled) {
    Sentry.setUser({ id: uid });
  }
  if (posthogEnabled) {
    posthog.identify(uid, traits);
  }
}

export function resetAnalyticsUser(): void {
  if (sentryEnabled) {
    Sentry.setUser(null);
  }
  if (posthogEnabled) {
    posthog.reset();
  }
}

export function trackEvent(event: CalotrixAnalyticsEvent, props?: Record<string, unknown>): void {
  if (posthogEnabled) {
    posthog.capture(event, props);
  }
}

export function captureError(error: unknown, context?: Record<string, unknown>): void {
  if (sentryEnabled) {
    Sentry.captureException(error, context ? { extra: context } : undefined);
  }
}
