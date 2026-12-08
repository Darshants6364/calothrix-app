import { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase.ts';
import type { AppLimitsConfig, UserProfile } from '../types/calotrix.ts';

export const DEFAULT_APP_LIMITS: AppLimitsConfig = {
  freeAiScansPerWeek: null,
  freeHistoryDays: null,
  freePlanCount: null,
};

export interface EntitlementsState {
  isPro: boolean;
  proPlan: 'free' | 'monthly' | 'yearly';
  trialActive: boolean;
  trialExpired: boolean;
  trialUsed: boolean;
  trialExpiresAtIso: string | null;
  canUseAiScan: boolean;
  hasFullHistory: boolean;
  canCreatePlans: boolean;
  limits: AppLimitsConfig;
  loadingLimits: boolean;
}

function resolveTimestampIso(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw === 'object') {
    const rec = raw as { seconds?: number; _seconds?: number; toDate?: () => Date };
    if (typeof rec.toDate === 'function') {
      const d = rec.toDate();
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const sec = typeof rec.seconds === 'number' ? rec.seconds : rec._seconds;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return null;
}

export function computeClientEntitlements(
  profile: Partial<UserProfile> | null | undefined,
  limits: AppLimitsConfig,
  loadingLimits = false
): EntitlementsState {
  const nowMs = Date.now();
  const trialUsed = profile?.proTrialUsed === true;
  const trialExpiresAtIso = resolveTimestampIso(profile?.proTrialExpiresAt);
  const trialExpiresMs = trialExpiresAtIso ? Date.parse(trialExpiresAtIso) : Number.NaN;
  const hasVerifiedPayment = Boolean(profile?.proPaymentRef && profile.proPaymentRef.trim().length > 4);
  const isAdminGrant = profile?.proPlanSource === 'admin';
  const isTrialSource =
    profile?.proPlanSource === 'trial' || (trialUsed && !hasVerifiedPayment && !isAdminGrant);

  const trialActive = Boolean(
    profile?.isPro === true &&
      isTrialSource &&
      Number.isFinite(trialExpiresMs) &&
      trialExpiresMs > nowMs
  );
  const trialExpired = Boolean(
    isTrialSource && Number.isFinite(trialExpiresMs) && trialExpiresMs <= nowMs
  );

  const isPro = Boolean(
    profile?.isPro === true &&
      (hasVerifiedPayment ||
        isAdminGrant ||
        trialActive ||
        (!isTrialSource && !Number.isFinite(trialExpiresMs)))
  );

  const hasActiveTrainer = Boolean(profile?.activeTrainerId);
  const canUseAiScan =
    isPro ||
    hasActiveTrainer ||
    limits.freeAiScansPerWeek === null ||
    limits.freeAiScansPerWeek === undefined ||
    limits.freeAiScansPerWeek > 0;
  const hasFullHistory =
    isPro || limits.freeHistoryDays === null || limits.freeHistoryDays === undefined;
  const canCreatePlans =
    isPro ||
    hasActiveTrainer ||
    limits.freePlanCount === null ||
    limits.freePlanCount === undefined ||
    limits.freePlanCount > 0;

  return {
    isPro,
    proPlan: isPro ? profile?.proPlan || 'monthly' : 'free',
    trialActive,
    trialExpired,
    trialUsed,
    trialExpiresAtIso,
    canUseAiScan,
    hasFullHistory,
    canCreatePlans,
    limits,
    loadingLimits,
  };
}

/**
 * Real-time subscription & feature entitlements hook backed by `appConfig/limits` and `users/{uid}`.
 */
export function useEntitlements(profileOverride?: Partial<UserProfile> | null): EntitlementsState {
  const [limits, setLimits] = useState<AppLimitsConfig>(DEFAULT_APP_LIMITS);
  const [observedProfile, setObservedProfile] = useState<Partial<UserProfile> | null>(null);
  const [loadingLimits, setLoadingLimits] = useState(true);

  useEffect(() => {
    let unsubLimits: (() => void) | undefined;
    let unsubProfile: (() => void) | undefined;

    const unsubAuth = auth.onAuthStateChanged((user) => {
      unsubLimits?.();
      unsubProfile?.();
      if (!user) {
        setLimits(DEFAULT_APP_LIMITS);
        setObservedProfile(null);
        setLoadingLimits(false);
        return;
      }

      unsubLimits = onSnapshot(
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

      if (profileOverride === undefined) {
        unsubProfile = onSnapshot(
          doc(db, 'users', user.uid),
          (snap) => {
            setObservedProfile(snap.exists() ? (snap.data() as Partial<UserProfile>) : null);
          },
          () => setObservedProfile(null)
        );
      }
    });

    return () => {
      unsubAuth();
      unsubLimits?.();
      unsubProfile?.();
    };
  }, [profileOverride !== undefined]);

  const effectiveProfile = profileOverride !== undefined ? profileOverride : observedProfile;

  return useMemo(
    () => computeClientEntitlements(effectiveProfile, limits, loadingLimits),
    [effectiveProfile, limits, loadingLimits]
  );
}
