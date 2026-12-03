import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { trackEvent } from '../../lib/analytics.ts';
import { calculateAgeFromBirthYear, calculateMacroTargets } from '../../data/catalog.ts';
import {
  connectClientToTrainerCode,
  createProgressLog,
  fetchPendingInvite,
  lookupTrainerByCode,
  publishTrainerCode,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import {
  BiologicalSex,
  FitnessGoal,
  PendingInvite,
  TrainerCodeEntry,
  UserRole,
} from '../../types/calotrix.ts';
import { todayDateIso } from '../../utils/image.ts';
import { CalotrixLogo, Icon } from '../shared/CommonUI.tsx';

export const OnboardingFlow: React.FC = () => {
  const {
    firebaseUser,
    emailVerificationPending,
    profile,
    currentView,
    setCurrentView,
    openLegalView,
    preAuthConsentAccepted,
    setPreAuthConsentAccepted,
    clientLinks,
    pendingCoachParam,
    pendingInviteId,
    clearPendingInviteContext,
    signInWithGoogle,
    signInWithApple,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    resendEmailVerification,
    reloadFirebaseUser,
    startPhoneOtp,
    confirmPhoneOtp,
    signOutUser,
    showToast,
  } = useApp();

  const [authPanel, setAuthPanel] = useState<'none' | 'email' | 'phone'>('none');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('+91');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [role, setRole] = useState<UserRole>(profile?.role || 'client');
  const [goal, setGoal] = useState<FitnessGoal>(profile?.goal || 'lose_fat');
  const [units, setUnits] = useState<'metric' | 'imperial'>(profile?.units || 'metric');
  const [birthYear, setBirthYear] = useState<number>(profile?.birthYear || 1998);
  const [sex, setSex] = useState<BiologicalSex>(profile?.sex || 'male');
  const [weightKg, setWeightKg] = useState<number>(profile?.weightKg || 74);
  const [heightCm, setHeightCm] = useState<number>(profile?.heightCm || 173);
  const [targetWeightKg, setTargetWeightKg] = useState<number>(profile?.targetWeightKg || 68);
  const [dietType, setDietType] = useState<string>(profile?.dietType || 'Vegetarian');
  const [trainingPlace, setTrainingPlace] = useState<string>(profile?.trainingPlace || 'Gym');
  const [trainingDays, setTrainingDays] = useState<number>(profile?.trainingDaysPerWeek || 4);
  const [injuries, setInjuries] = useState<string>(profile?.injuries || '');
  const [editingTargets, setEditingTargets] = useState(false);
  const [showWhy, setShowWhy] = useState(false);

  const computed = useMemo(
    () =>
      calculateMacroTargets({
        goal,
        weightKg,
        heightCm,
        trainingDaysPerWeek: trainingDays,
        birthYear,
        sex,
      }),
    [goal, weightKg, heightCm, trainingDays, birthYear, sex]
  );

  const [customKcal, setCustomKcal] = useState<number | null>(null);
  const [customProtein, setCustomProtein] = useState<number | null>(null);
  const [customCarbs, setCustomCarbs] = useState<number | null>(null);
  const [customFat, setCustomFat] = useState<number | null>(null);

  const safeCalories = Math.max(
    computed.calorieFloorApplied,
    customKcal ?? computed.calorieTarget
  );

  const finalTargets = {
    calorieTarget: safeCalories,
    proteinTarget: customProtein ?? computed.proteinTarget,
    carbsTarget: customCarbs ?? computed.carbsTarget,
    fatTarget: customFat ?? computed.fatTarget,
  };

  const [trainerCodeInput, setTrainerCodeInput] = useState(pendingCoachParam || '');
  const [resolvedTrainer, setResolvedTrainer] = useState<TrainerCodeEntry | null>(null);
  const [loadedInvite, setLoadedInvite] = useState<PendingInvite | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [shareFood, setShareFood] = useState(true);
  const [shareWorkouts, setShareWorkouts] = useState(true);
  const [shareWeight, setShareWeight] = useState(true);
  const [sharePhotos, setSharePhotos] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');

  useEffect(() => {
    if (pendingCoachParam && !trainerCodeInput) {
      setTrainerCodeInput(pendingCoachParam);
    }
  }, [pendingCoachParam]);

  useEffect(() => {
    if (!pendingInviteId) {
      setLoadedInvite(null);
      return;
    }
    let active = true;
    fetchPendingInvite(pendingInviteId).then((inv) => {
      if (!active || !inv) return;
      setLoadedInvite(inv);
      if (inv.referralCode) setTrainerCodeInput(inv.referralCode);
      const today = todayDateIso();
      if (inv.status === 'accepted') {
        setInviteError('This invite link has already been accepted.');
      } else if (inv.status === 'cancelled') {
        setInviteError('This invite link was cancelled by the trainer.');
      } else if (inv.expiresAt && inv.expiresAt < today) {
        setInviteError(`This invite expired on ${inv.expiresAt}. Ask your trainer for a fresh link.`);
      } else {
        setInviteError('');
      }
    });
    return () => {
      active = false;
    };
  }, [pendingInviteId]);

  useEffect(() => {
    const clean = trainerCodeInput.trim().toUpperCase();
    if (clean.length < 3) {
      setResolvedTrainer(null);
      return;
    }
    let active = true;
    setLookupLoading(true);
    const timer = setTimeout(() => {
      lookupTrainerByCode(clean)
        .then((entry) => {
          if (active) setResolvedTrainer(entry);
        })
        .finally(() => {
          if (active) setLookupLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trainerCodeInput]);

  const bmi = useMemo(() => {
    const m = heightCm / 100;
    return m > 0 ? (weightKg / (m * m)).toFixed(1) : '0.0';
  }, [weightKg, heightCm]);

  const finishClientOnboarding = async (skipTrainer: boolean) => {
    if (!firebaseUser) return;
    setSaving(true);
    try {
      await updateUserProfile(firebaseUser.uid, {
        role: 'client',
        activeMode: 'client',
        goal,
        units,
        birthYear,
        sex,
        weightKg,
        targetWeightKg,
        heightCm,
        dietType,
        trainingPlace,
        trainingDaysPerWeek: trainingDays,
        injuries,
        ...finalTargets,
        onboardingCompleted: true,
      });

      await createProgressLog({
        userId: firebaseUser.uid,
        logDate: todayDateIso(),
        weightKg,
      });

      if (!skipTrainer && trainerCodeInput.trim()) {
        await connectClientToTrainerCode({
          clientUid: firebaseUser.uid,
          clientName: profile?.displayName || firebaseUser.displayName || 'Client',
          clientGoal: goal.replace('_', ' '),
          code: trainerCodeInput.trim(),
          inviteId: pendingInviteId || undefined,
          sharing: { shareFood, shareWorkouts, shareWeight, sharePhotos },
        });
        clearPendingInviteContext();
        showToast('Connected to your trainer!', 'success');
      } else {
        showToast('Daily plan saved!', 'success');
      }
      trackEvent('onboarding_complete', { role: 'client', goal });
      setCurrentView('client_home');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to finish setup.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (currentView === 'welcome') {
    const requirePreSignInConsent = () => {
      if (!preAuthConsentAccepted) {
        showToast('Please tick the DPDP data consent checkbox above before signing in.', 'error');
        return false;
      }
      return true;
    };

    const handleEmailSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!requirePreSignInConsent()) return;
      if (!authEmail.trim() || !authPassword) return;
      setAuthBusy(true);
      try {
        if (emailMode === 'signup') {
          await signUpWithEmail(authName, authEmail, authPassword);
        } else {
          await signInWithEmail(authEmail, authPassword);
        }
      } catch {
        // Toast already shown
      } finally {
        setAuthBusy(false);
      }
    };

    const handleSendOtp = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!requirePreSignInConsent()) return;
      if (!phoneNumber.trim()) return;
      setAuthBusy(true);
      try {
        await startPhoneOtp(phoneNumber, 'calotrix-recaptcha-container');
        setOtpSent(true);
      } catch {
        // Toast already shown
      } finally {
        setAuthBusy(false);
      }
    };

    const handleVerifyOtp = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!requirePreSignInConsent()) return;
      if (!otpCode.trim()) return;
      setAuthBusy(true);
      try {
        await confirmPhoneOtp(otpCode);
      } catch {
        // Toast already shown
      } finally {
        setAuthBusy(false);
      }
    };

    return (
      <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-4">
        <header className="flex items-center justify-between">
          <CalotrixLogo variant="lockup" className="h-7" />
          <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">v1.0</span>
        </header>

        <main className="flex-1 flex flex-col items-center justify-center gap-gutter-lg py-gutter-sm">
          <div className="w-full aspect-[4/3] max-h-[300px] rounded-xl overflow-hidden border border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface relative flex flex-col items-center justify-center p-6 text-center gap-4">
            <CalotrixLogo variant="icon" className="w-24 h-24 shadow-lg" />
            <div className="grid grid-cols-3 gap-3 w-full max-w-xs">
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 text-center">
                <p className="font-headline text-title-md tabular-nums">1,420</p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">kcal left</p>
              </div>
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 text-center">
                <p className="font-headline text-title-md text-light-protein dark:text-dark-protein tabular-nums">140 g</p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Protein</p>
              </div>
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 text-center">
                <p className="font-headline text-title-md text-light-success dark:text-dark-success tabular-nums">45m</p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Push day</p>
              </div>
            </div>
          </div>

          <div className="w-full flex flex-col gap-gutter-sm text-center">
            <h1 className="font-display text-display-lg text-balance">
              Eat smart. Train right. See progress.
            </h1>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary text-pretty">
              Calm, fast nutrition and workout tracking built for serious results.
            </p>
          </div>
        </main>

        <footer className="flex flex-col gap-gutter-sm">
          <div id="calotrix-recaptcha-container" />
          {emailVerificationPending && firebaseUser ? (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3">
              <div>
                <h2 className="font-headline text-title-md">Verify your email</h2>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                  We sent a verification link to <strong>{firebaseUser.email}</strong>. Click the link, then continue below.
                </p>
              </div>
              <button
                type="button"
                onClick={reloadFirebaseUser}
                className="w-full min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
              >
                I&apos;ve verified — Continue
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={resendEmailVerification}
                  className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  Resend link
                </button>
                <button
                  type="button"
                  onClick={signOutUser}
                  className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <>
              <label
                className={`rounded-lg bg-light-surface dark:bg-dark-surface border p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                  preAuthConsentAccepted
                    ? 'border-light-primary/60 dark:border-dark-primary/60'
                    : 'border-light-border dark:border-dark-border'
                }`}
              >
                <input
                  type="checkbox"
                  checked={preAuthConsentAccepted}
                  onChange={(e) => setPreAuthConsentAccepted(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-[#C6F24E] shrink-0"
                />
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  I consent to Calotrix collecting my profile, body metrics, meals, workouts, and optional photos for fitness tracking &amp; AI estimates (Not medical advice).{' '}
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.preventDefault();
                      openLegalView('privacy_policy', 'welcome');
                    }}
                    className="underline text-light-primary-text dark:text-dark-primary-text font-medium"
                  >
                    Privacy Policy
                  </button>{' '}
                  ·{' '}
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.preventDefault();
                      openLegalView('terms_of_service', 'welcome');
                    }}
                    className="underline text-light-primary-text dark:text-dark-primary-text font-medium"
                  >
                    Terms
                  </button>
                </span>
              </label>

              <button
                type="button"
                onClick={() => {
                  if (requirePreSignInConsent()) signInWithGoogle();
                }}
                className="w-full min-h-[48px] px-gutter-lg py-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-body font-semibold text-body-md inline-flex items-center justify-center gap-2 active:scale-[0.98]"
              >
                <Icon name="login" />
                <span>Continue with Google</span>
              </button>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (requirePreSignInConsent()) signInWithApple();
                  }}
                  className="min-h-[42px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Icon name="phone_iphone" className="text-[18px]" />
                  <span>Apple</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (requirePreSignInConsent()) setAuthPanel((p) => (p === 'phone' ? 'none' : 'phone'));
                  }}
                  className={`min-h-[42px] rounded-md border text-label-md font-medium inline-flex items-center justify-center gap-1.5 ${
                    authPanel === 'phone'
                      ? 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-primary dark:border-dark-primary'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  <Icon name="sms" className="text-[18px]" />
                  <span>Phone</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (requirePreSignInConsent()) setAuthPanel((p) => (p === 'email' ? 'none' : 'email'));
                  }}
                  className={`min-h-[42px] rounded-md border text-label-md font-medium inline-flex items-center justify-center gap-1.5 ${
                    authPanel === 'email'
                      ? 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-primary dark:border-dark-primary'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  <Icon name="mail" className="text-[18px]" />
                  <span>Email</span>
                </button>
              </div>

              {authPanel === 'email' && (
                <form
                  onSubmit={handleEmailSubmit}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
                >
                  <div className="flex gap-2 text-label-sm">
                    <button
                      type="button"
                      onClick={() => setEmailMode('signin')}
                      className={`flex-1 py-1.5 rounded-sm font-semibold ${
                        emailMode === 'signin'
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised'
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmailMode('signup')}
                      className={`flex-1 py-1.5 rounded-sm font-semibold ${
                        emailMode === 'signup'
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised'
                      }`}
                    >
                      Create account
                    </button>
                  </div>
                  {emailMode === 'signup' && (
                    <input
                      type="text"
                      required
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      placeholder="Your name"
                      className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                    />
                  )}
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="Email address"
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Password (min 6 chars)"
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="flex-1 min-h-[42px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
                    >
                      {authBusy ? 'Please wait...' : emailMode === 'signup' ? 'Sign up' : 'Sign in'}
                    </button>
                    {emailMode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => sendPasswordReset(authEmail)}
                        className="px-2 py-2 text-label-sm text-light-primary-text dark:text-dark-primary-text font-medium"
                      >
                        Forgot?
                      </button>
                    )}
                  </div>
                </form>
              )}

              {authPanel === 'phone' && (
                <form
                  onSubmit={otpSent ? handleVerifyOtp : handleSendOtp}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
                >
                  <input
                    type="tel"
                    required
                    disabled={otpSent}
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+919876543210"
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md tabular-nums"
                  />
                  {otpSent && (
                    <input
                      type="text"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="6-digit OTP code"
                      className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md tabular-nums"
                    />
                  )}
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="flex-1 min-h-[42px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
                    >
                      {authBusy ? 'Verifying...' : otpSent ? 'Verify OTP' : 'Send OTP'}
                    </button>
                    {otpSent && (
                      <button
                        type="button"
                        onClick={() => {
                          setOtpSent(false);
                          setOtpCode('');
                        }}
                        className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          )}

          <p className="text-center text-label-sm text-light-text-secondary dark:text-dark-text-secondary pt-1">
            By continuing you agree to our{' '}
            <button
              type="button"
              onClick={() => openLegalView('privacy_policy', 'welcome')}
              className="underline text-light-primary-text dark:text-dark-primary-text"
            >
              Privacy Policy
            </button>{' '}
            &amp;{' '}
            <button
              type="button"
              onClick={() => openLegalView('terms_of_service', 'welcome')}
              className="underline text-light-primary-text dark:text-dark-primary-text"
            >
              Terms
            </button>
            . Have a trainer? Connect later.
          </p>
        </footer>
      </div>
    );
  }

  if (currentView === 'role_choice') {
    return (
      <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6">
        <header className="flex flex-col gap-2">
          <CalotrixLogo variant="lockup" className="h-6 self-start mb-1" />
          <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text uppercase tracking-wider">
            Step 1 of 5
          </span>
          <h1 className="font-display text-display-lg">How will you use Calotrix?</h1>
          <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
            You can switch between personal and trainer mode anytime in Settings.
          </p>
        </header>

        <main className="flex-1 flex flex-col gap-3 justify-center">
          <button
            type="button"
            onClick={() => setRole('client')}
            className={`p-5 rounded-lg border text-left flex items-start gap-4 transition-colors ${
              role === 'client'
                ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
            }`}
          >
            <div className="w-12 h-12 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
              <Icon name="person" className="text-[24px]" />
            </div>
            <div>
              <p className="font-headline text-title-md">I want to track myself</p>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                Track Indian meals, workouts, AI plate photos, or connect to a personal coach.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setRole('trainer')}
            className={`p-5 rounded-lg border text-left flex items-start gap-4 transition-colors ${
              role === 'trainer'
                ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
            }`}
          >
            <div className="w-12 h-12 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0">
              <Icon name="sports" className="text-[24px]" />
            </div>
            <div>
              <p className="font-headline text-title-md">I am a trainer</p>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                Manage clients, build diet & workout plans, import WhatsApp plans with AI, and track payouts.
              </p>
            </div>
          </button>
        </main>

        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            if (!firebaseUser) return;
            if (role === 'trainer') {
              setSaving(true);
              try {
                const code =
                  profile?.referralCode ||
                  `${(profile?.displayName || 'COACH').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)}-${firebaseUser.uid.slice(0, 4).toUpperCase()}`;
                await updateUserProfile(firebaseUser.uid, {
                  role: 'trainer',
                  activeMode: 'trainer',
                  referralCode: code,
                  onboardingCompleted: true,
                });
                await publishTrainerCode({
                  code,
                  trainerUid: firebaseUser.uid,
                  trainerName: profile?.displayName || 'Coach',
                  trainerPhotoUrl: profile?.photoUrl,
                });
                trackEvent('onboarding_complete', { role: 'trainer' });
                setCurrentView('trainer_today');
                showToast(`Trainer workspace ready! Your code: ${code}`, 'success');
              } catch {
                showToast('Could not set up trainer workspace.', 'error');
              } finally {
                setSaving(false);
              }
            } else {
              setCurrentView('onboarding_goal');
            }
          }}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          {saving ? 'Setting up...' : 'Continue'}
        </button>
      </div>
    );
  }

  if (currentView === 'onboarding_goal') {
    const goals: Array<{ id: FitnessGoal; label: string; desc: string; icon: string }> = [
      { id: 'lose_fat', label: 'Lose fat', desc: 'Steady calorie deficit with high protein', icon: 'local_fire_department' },
      { id: 'build_muscle', label: 'Build muscle', desc: 'Progressive overload & lean surplus', icon: 'fitness_center' },
      { id: 'stay_fit', label: 'Stay fit', desc: 'Maintain weight and build consistency', icon: 'directions_run' },
      { id: 'eat_better', label: 'Eat better', desc: 'Cleaner everyday nutrition habits', icon: 'eco' },
    ];

    return (
      <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setCurrentView('role_choice')} aria-label="Back">
              <Icon name="arrow_back" className="text-[22px]" />
            </button>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Step 2 of 5</span>
          </div>
          <h1 className="font-display text-display-lg mt-2">What is your main goal?</h1>
        </header>

        <main className="flex-1 flex flex-col gap-3">
          {goals.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGoal(g.id)}
              className={`p-4 rounded-lg border text-left flex items-center gap-4 ${
                goal === g.id
                  ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              <div
                className={`w-11 h-11 rounded-md flex items-center justify-center shrink-0 ${
                  goal === g.id
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'bg-light-surface-raised dark:bg-dark-surface-raised'
                }`}
              >
                <Icon name={g.icon} />
              </div>
              <div>
                <p className="font-headline text-title-md">{g.label}</p>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">{g.desc}</p>
              </div>
            </button>
          ))}
        </main>

        <button
          type="button"
          onClick={() => setCurrentView('onboarding_your_body')}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Continue
        </button>
      </div>
    );
  }

  if (currentView === 'onboarding_your_body') {
    const displayWeight = units === 'metric' ? `${weightKg} kg` : `${Math.round(weightKg * 2.205)} lb`;
    const displayHeight =
      units === 'metric'
        ? `${heightCm} cm`
        : `${Math.floor(heightCm / 30.48)}' ${Math.round((heightCm % 30.48) / 2.54)}"`;
    const computedAge = calculateAgeFromBirthYear(birthYear);
    const isMinorLoseFat = computedAge !== null && computedAge < 18 && goal === 'lose_fat';

    return (
      <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setCurrentView('onboarding_goal')} aria-label="Back">
              <Icon name="arrow_back" className="text-[22px]" />
            </button>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Step 3 of 5</span>
          </div>
          <h1 className="font-display text-display-lg mt-2">Your body</h1>
          <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border mt-2">
            <button
              type="button"
              onClick={() => setUnits('metric')}
              className={`py-2 rounded-sm text-label-md font-semibold ${
                units === 'metric' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
              }`}
            >
              kg / cm
            </button>
            <button
              type="button"
              onClick={() => setUnits('imperial')}
              className={`py-2 rounded-sm text-label-md font-semibold ${
                units === 'imperial' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
              }`}
            >
              lb / ft
            </button>
          </div>
        </header>

        <main className="flex-1 flex flex-col gap-3.5">
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2.5">
            <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Biological sex (for safe calorie floors)
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'female', label: 'Female' },
                  { id: 'male', label: 'Male' },
                  { id: 'other', label: 'Other' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSex(s.id)}
                  className={`min-h-[40px] rounded-md border text-label-md font-medium ${
                    sex === s.id
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-4">
            <div>
              <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Birth year</span>
              {computedAge !== null && (
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  Age {computedAge}
                </p>
              )}
            </div>
            <input
              type="number"
              min={1920}
              max={2020}
              value={birthYear}
              onChange={(e) => setBirthYear(Number(e.target.value) || 1998)}
              className="w-28 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-center font-headline text-title-md tabular-nums"
            />
          </div>

          {isMinorLoseFat && (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-warning/60 dark:border-dark-warning/60 p-3.5 flex items-start gap-2.5">
              <Icon name="shield" className="text-[20px] text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Weight-loss calorie deficits are disabled for users under 18. Your daily plan will use balanced maintenance fuel.
              </p>
            </div>
          )}

          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex justify-between items-baseline">
              <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Current weight</span>
              <span className="font-headline text-headline-lg tabular-nums">{displayWeight}</span>
            </div>
            <input
              type="range"
              min={40}
              max={150}
              value={weightKg}
              onChange={(e) => setWeightKg(Number(e.target.value))}
              className="w-full accent-[#C6F24E]"
            />
          </div>

          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex justify-between items-baseline">
              <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Height</span>
              <span className="font-headline text-headline-lg tabular-nums">{displayHeight}</span>
            </div>
            <input
              type="range"
              min={140}
              max={210}
              value={heightCm}
              onChange={(e) => setHeightCm(Number(e.target.value))}
              className="w-full accent-[#C6F24E]"
            />
          </div>

          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-4">
            <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Target weight (kg)</span>
            <input
              type="number"
              value={targetWeightKg}
              onChange={(e) => setTargetWeightKg(Number(e.target.value) || 65)}
              className="w-24 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-center font-headline text-title-md tabular-nums"
            />
          </div>

          <div className="rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-4 flex items-center justify-between">
            <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Estimated BMI</span>
            <span className="font-headline text-title-md tabular-nums">{bmi}</span>
          </div>
        </main>

        <button
          type="button"
          onClick={() => {
            if (birthYear < 1920 || birthYear > 2020) {
              showToast('Please enter a valid birth year between 1920 and 2020.', 'error');
              return;
            }
            setCurrentView('onboarding_preferences');
          }}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Continue
        </button>
      </div>
    );
  }

  if (currentView === 'onboarding_preferences') {
    return (
      <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-5">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setCurrentView('onboarding_your_body')} aria-label="Back">
              <Icon name="arrow_back" className="text-[22px]" />
            </button>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Step 4 of 5</span>
          </div>
          <h1 className="font-display text-display-lg mt-2">Preferences</h1>
        </header>

        <main className="flex-1 flex flex-col gap-5">
          <div>
            <p className="text-label-md font-semibold mb-2">Diet preference</p>
            <div className="grid grid-cols-2 gap-2">
              {['Vegetarian', 'Eggetarian', 'Non-veg', 'Vegan'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDietType(d)}
                  className={`min-h-[44px] rounded-md border text-label-md font-medium ${
                    dietType === d
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-label-md font-semibold mb-2">Where do you train?</p>
            <div className="grid grid-cols-3 gap-2">
              {['Gym', 'Home', 'No equipment'].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setTrainingPlace(p)}
                  className={`min-h-[44px] rounded-md border text-label-md font-medium ${
                    trainingPlace === p
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-label-md font-semibold mb-2">Workouts per week</p>
            <div className="grid grid-cols-5 gap-2">
              {[2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setTrainingDays(n)}
                  className={`min-h-[44px] rounded-md border font-headline text-title-md tabular-nums ${
                    trainingDays === n
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-label-md font-semibold">Any injuries or notes? (optional)</span>
            <input
              type="text"
              value={injuries}
              onChange={(e) => setInjuries(e.target.value)}
              placeholder="e.g. Mild lower back stiffness"
              className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2.5 text-body-md"
            />
          </label>
        </main>

        <button
          type="button"
          onClick={() => setCurrentView('onboarding_daily_plan')}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Build my daily plan
        </button>
      </div>
    );
  }

  if (currentView === 'onboarding_daily_plan') {
    return (
      <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-5">
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setCurrentView('onboarding_preferences')} aria-label="Back">
              <Icon name="arrow_back" className="text-[22px]" />
            </button>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Step 5 of 5</span>
          </div>
          <h1 className="font-display text-display-lg mt-2">Your daily plan</h1>
          <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
            Tailored for {weightKg} kg · {goal.replace('_', ' ')} · {trainingDays} days/week
          </p>
        </header>

        <main className="flex-1 flex flex-col gap-4">
          <div className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center flex flex-col gap-2">
            <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
              Daily calorie target (min {computed.calorieFloorApplied.toLocaleString()} kcal)
            </span>
            {editingTargets ? (
              <input
                type="number"
                min={computed.calorieFloorApplied}
                value={finalTargets.calorieTarget}
                onChange={(e) => {
                  const val = Number(e.target.value) || computed.calorieFloorApplied;
                  setCustomKcal(Math.max(computed.calorieFloorApplied, val));
                }}
                className="w-36 mx-auto rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary px-3 py-2 text-center font-display text-display-lg tabular-nums"
              />
            ) : (
              <p className="font-display text-[36px] leading-none font-bold tabular-nums">
                {finalTargets.calorieTarget.toLocaleString()} kcal
              </p>
            )}
          </div>

          {computed.safetyNote && (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-warning/60 dark:border-dark-warning/60 p-3.5 flex items-start gap-2.5">
              <Icon name="shield" className="text-[20px] text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                {computed.safetyNote}
              </p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 text-center">
              <p className="text-label-sm text-light-protein dark:text-dark-protein">Protein</p>
              {editingTargets ? (
                <input
                  type="number"
                  value={finalTargets.proteinTarget}
                  onChange={(e) => setCustomProtein(Number(e.target.value) || 120)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1 py-1 text-center font-headline text-title-md tabular-nums"
                />
              ) : (
                <p className="font-headline text-title-md tabular-nums mt-1">{finalTargets.proteinTarget} g</p>
              )}
            </div>
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 text-center">
              <p className="text-label-sm text-light-carbs dark:text-dark-carbs">Carbs</p>
              {editingTargets ? (
                <input
                  type="number"
                  value={finalTargets.carbsTarget}
                  onChange={(e) => setCustomCarbs(Number(e.target.value) || 200)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1 py-1 text-center font-headline text-title-md tabular-nums"
                />
              ) : (
                <p className="font-headline text-title-md tabular-nums mt-1">{finalTargets.carbsTarget} g</p>
              )}
            </div>
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 text-center">
              <p className="text-label-sm text-light-fat dark:text-dark-fat">Fat</p>
              {editingTargets ? (
                <input
                  type="number"
                  value={finalTargets.fatTarget}
                  onChange={(e) => setCustomFat(Number(e.target.value) || 60)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1 py-1 text-center font-headline text-title-md tabular-nums"
                />
              ) : (
                <p className="font-headline text-title-md tabular-nums mt-1">{finalTargets.fatTarget} g</p>
              )}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingTargets((v) => !v)}
              className="flex-1 min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              {editingTargets ? 'Done editing' : 'Edit targets'}
            </button>
            <button
              type="button"
              onClick={() => setShowWhy((v) => !v)}
              className="flex-1 min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Why this target?
            </button>
          </div>

          {showWhy && (
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Estimated from your basal metabolic rate ({weightKg} kg, {heightCm} cm, {sex}) adjusted for {trainingDays} training sessions/week and a protein-anchored split (~1.8–2.0 g/kg). Safe daily floor: {computed.calorieFloorApplied} kcal.
            </div>
          )}

          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex items-start gap-2.5">
            <Icon name="medical_information" className="text-[18px] text-light-text-secondary dark:text-dark-text-secondary shrink-0 mt-0.5" />
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Not medical advice. Calorie and macro targets are informational estimates—consult a healthcare professional for medical guidance.
            </p>
          </div>
        </main>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setCurrentView('connect_trainer')}
            className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
          >
            Continue
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => finishClientOnboarding(true)}
            className="w-full min-h-[44px] rounded-md text-label-md text-light-text-secondary dark:text-dark-text-secondary font-medium"
          >
            Start tracking right away
          </button>
        </div>
      </div>
    );
  }

  // connect_trainer
  const isSelfReferral = Boolean(resolvedTrainer && firebaseUser && resolvedTrainer.trainerUid === firebaseUser.uid);
  const trainerDisplayName = resolvedTrainer?.trainerName || loadedInvite?.trainerName || 'this trainer';

  return (
    <div className="min-h-screen w-full max-w-[430px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6">
      <header className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => {
            clearPendingInviteContext();
            setCurrentView(profile?.onboardingCompleted ? 'client_settings' : 'onboarding_daily_plan');
          }}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-display text-display-lg mt-2">
          {resolvedTrainer ? `Connect with ${trainerDisplayName}?` : 'Connect a trainer'}
        </h1>
        <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
          {resolvedTrainer
            ? 'Review exactly what your coach will see before confirming.'
            : "Enter your trainer's invite code (for example RAVI-FIT) to receive workout & diet plans."}
        </p>
      </header>

      <main className="flex-1 flex flex-col gap-4">
        <label className="flex flex-col gap-2">
          <span className="text-label-md font-semibold">Trainer referral code</span>
          <input
            type="text"
            value={trainerCodeInput}
            onChange={(e) => setTrainerCodeInput(e.target.value.toUpperCase())}
            placeholder="e.g. RAVI-FIT"
            className="min-h-[52px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 font-headline text-title-md tracking-wider uppercase"
          />
        </label>

        {inviteError && (
          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-error dark:border-dark-error p-3 text-label-md text-light-error dark:text-dark-error">
            {inviteError}
          </div>
        )}

        {isSelfReferral && (
          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-error dark:border-dark-error p-3 text-label-md text-light-error dark:text-dark-error">
            You cannot connect using your own trainer invite code.
          </div>
        )}

        {activeLink && resolvedTrainer && activeLink.trainerId !== resolvedTrainer.trainerUid && (
          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-warning/60 dark:border-dark-warning/60 p-3 flex items-start gap-2.5">
            <Icon name="swap_horiz" className="text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              You are currently connected to <strong>{activeLink.trainerName}</strong>. Switching trainers preserves all your meal, workout, and weight history.
            </p>
          </div>
        )}

        {lookupLoading && (
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Looking up trainer...
          </p>
        )}

        {resolvedTrainer && !isSelfReferral && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/50 p-4 flex flex-col gap-3">
            <div>
              <p className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text font-semibold">
                Coach details
              </p>
              <p className="font-headline text-title-md">{trainerDisplayName}</p>
              {resolvedTrainer.specialty && (
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {resolvedTrainer.specialty}
                </p>
              )}
              {loadedInvite?.expiresAt && (
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                  Invite valid until {loadedInvite.expiresAt}
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2">
              <p className="text-label-md font-semibold">What {trainerDisplayName} will see:</p>
              {(
                [
                  {
                    key: 'food',
                    label: 'Food logs & protein adherence',
                    desc: 'Meals you log and whether daily targets were hit',
                    val: shareFood,
                    set: setShareFood,
                  },
                  {
                    key: 'workouts',
                    label: 'Completed workouts',
                    desc: 'Exercise sets, volume, and completion status',
                    val: shareWorkouts,
                    set: setShareWorkouts,
                  },
                  {
                    key: 'weight',
                    label: 'Body weight & measurements',
                    desc: 'Weight, waist, chest, and arms trend',
                    val: shareWeight,
                    set: setShareWeight,
                  },
                  {
                    key: 'photos',
                    label: 'Weekly check-in progress photos',
                    desc: 'Off by default — opt in anytime',
                    val: sharePhotos,
                    set: setSharePhotos,
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-start justify-between gap-3 py-1 cursor-pointer"
                >
                  <div>
                    <p className="text-label-md font-medium">{item.label}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {item.desc}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={item.val}
                    onChange={(e) => item.set(e.target.checked)}
                    className="w-5 h-5 accent-[#C6F24E] mt-0.5 shrink-0"
                  />
                </label>
              ))}
            </div>
          </section>
        )}

        {!resolvedTrainer && (
          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-start gap-3">
            <Icon name="lock" className="text-light-primary-text dark:text-dark-primary-text mt-0.5" />
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Only your trainer sees what you share. Progress photos start OFF by default and can be toggled anytime in Settings.
            </p>
          </div>
        )}
      </main>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={saving || !trainerCodeInput.trim() || Boolean(inviteError) || isSelfReferral}
          onClick={async () => {
            if (!profile?.onboardingCompleted) {
              await finishClientOnboarding(false);
            } else if (firebaseUser) {
              setSaving(true);
              try {
                await connectClientToTrainerCode({
                  clientUid: firebaseUser.uid,
                  clientName: profile.displayName,
                  clientGoal: profile.goal,
                  code: trainerCodeInput.trim(),
                  inviteId: pendingInviteId || undefined,
                  sharing: { shareFood, shareWorkouts, shareWeight, sharePhotos },
                });
                clearPendingInviteContext();
                showToast(`Connected with ${trainerDisplayName}!`, 'success');
                setCurrentView('client_settings');
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Invalid trainer code.', 'error');
              } finally {
                setSaving(false);
              }
            }
          }}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {saving ? 'Connecting...' : resolvedTrainer ? `Connect with ${trainerDisplayName}` : 'Connect trainer'}
        </button>

        {!profile?.onboardingCompleted && (
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              clearPendingInviteContext();
              finishClientOnboarding(true);
            }}
            className="w-full min-h-[48px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-body-md font-medium"
          >
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
};
