import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase.ts';
import { AppLimitsConfig } from '../types/calotrix.ts';

export const DEFAULT_APP_LIMITS: AppLimitsConfig = {
  freeAiScansPerWeek: null,
  freeHistoryDays: null,
  freePlanCount: null,
};

export interface EntitlementsState {
  isPro: boolean;
  canUseAiScan: boolean;
  hasFullHistory: boolean;
  canCreatePlans: boolean;
  limits: AppLimitsConfig;
  loadingLimits: boolean;
}

/**
 * Centralized entitlements & limits hook.
 * Currently returns all features unlocked per current release scope so gating
 * can be enabled later in a single location once payments are turned on.
 */
export function useEntitlements(): EntitlementsState {
  const [limits, setLimits] = useState<AppLimitsConfig>(DEFAULT_APP_LIMITS);
  const [loadingLimits, setLoadingLimits] = useState(true);

  useEffect(() => {
    const unsubAuth = auth.onAuthStateChanged((user) => {
      if (!user) {
        setLimits(DEFAULT_APP_LIMITS);
        setLoadingLimits(false);
        return;
      }
      const unsubDoc = onSnapshot(
        doc(db, 'appConfig', 'limits'),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Partial<AppLimitsConfig>;
            setLimits({
              freeAiScansPerWeek:
                typeof data.freeAiScansPerWeek === 'number' ? data.freeAiScansPerWeek : null,
              freeHistoryDays:
                typeof data.freeHistoryDays === 'number' ? data.freeHistoryDays : null,
              freePlanCount:
                typeof data.freePlanCount === 'number' ? data.freePlanCount : null,
              updatedAt: data.updatedAt,
            });
          } else {
            setLimits(DEFAULT_APP_LIMITS);
          }
          setLoadingLimits(false);
        },
        () => {
          setLimits(DEFAULT_APP_LIMITS);
          setLoadingLimits(false);
        }
      );
      return unsubDoc;
    });
    return () => unsubAuth();
  }, []);

  return {
    isPro: true,
    canUseAiScan: true,
    hasFullHistory: true,
    canCreatePlans: true,
    limits,
    loadingLimits,
  };
}
