import { useEffect, useMemo, useState } from 'react';
import { subscribeTableChange, supabase } from '../lib/supabase.ts';
import { rowToDomain } from '../shared/supabaseMappers.ts';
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
 * Real-time subscription & feature entitlements hook backed by `app_config` (`limits`) and `users`.
 */
export function useEntitlements(profileOverride?: Partial<UserProfile> | null): EntitlementsState {
  const [limits, setLimits] = useState<AppLimitsConfig>(DEFAULT_APP_LIMITS);
  const [observedProfile, setObservedProfile] = useState<Partial<UserProfile> | null>(null);
  const [loadingLimits, setLoadingLimits] = useState(true);

  useEffect(() => {
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let unsubLocalUsers: (() => void) | undefined;
    let unsubLocalConfig: (() => void) | undefined;

    const loadLimits = async () => {
      try {
        const { data } = await supabase
          .from('app_config')
          .select('*')
          .eq('id', 'limits')
          .maybeSingle();
        if (!active) return;
        if (data) {
          const parsed = rowToDomain<Partial<AppLimitsConfig>>('app_config', data);
          setLimits({
            freeAiScansPerWeek:
              typeof parsed.freeAiScansPerWeek === 'number' ? parsed.freeAiScansPerWeek : null,
            freeHistoryDays:
              typeof parsed.freeHistoryDays === 'number' ? parsed.freeHistoryDays : null,
            freePlanCount:
              typeof parsed.freePlanCount === 'number' ? parsed.freePlanCount : null,
            updatedAt: parsed.updatedAt,
          });
        } else {
          setLimits(DEFAULT_APP_LIMITS);
        }
      } catch {
        if (active) setLimits(DEFAULT_APP_LIMITS);
      } finally {
        if (active) setLoadingLimits(false);
      }
    };

    const loadProfile = async (uid: string) => {
      if (profileOverride !== undefined) return;
      try {
        const { data } = await supabase.from('users').select('*').eq('uid', uid).maybeSingle();
        if (active) {
          setObservedProfile(data ? rowToDomain<Partial<UserProfile>>('users', data) : null);
        }
      } catch {
        if (active) setObservedProfile(null);
      }
    };

    const attachForUser = (uid: string | null) => {
      if (channel) {
        supabase.removeChannel(channel);
        channel = null;
      }
      unsubLocalUsers?.();
      unsubLocalConfig?.();

      if (!uid) {
        setLimits(DEFAULT_APP_LIMITS);
        setObservedProfile(null);
        setLoadingLimits(false);
        return;
      }

      loadLimits();
      loadProfile(uid);

      unsubLocalConfig = subscribeTableChange('app_config', () => {
        loadLimits();
      });
      if (profileOverride === undefined) {
        unsubLocalUsers = subscribeTableChange('users', () => {
          loadProfile(uid);
        });
      }

      channel = supabase
        .channel(`entitlements_${uid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'app_config' },
          () => loadLimits()
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'users', filter: `uid=eq.${uid}` },
          () => loadProfile(uid)
        )
        .subscribe();
    };

    supabase.auth.getSession().then(({ data }) => {
      if (active) attachForUser(data.session?.user?.id ?? null);
    });

    const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) attachForUser(session?.user?.id ?? null);
    });

    return () => {
      active = false;
      authSub.subscription.unsubscribe();
      unsubLocalUsers?.();
      unsubLocalConfig?.();
      if (channel) supabase.removeChannel(channel);
    };
  }, [profileOverride !== undefined]);

  const effectiveProfile = profileOverride !== undefined ? profileOverride : observedProfile;

  return useMemo(
    () => computeClientEntitlements(effectiveProfile, limits, loadingLimits),
    [effectiveProfile, limits, loadingLimits]
  );
}
