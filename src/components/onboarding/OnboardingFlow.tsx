import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  connectClientToTrainerCode,
  fetchPendingInvite,
  lookupTrainerByCode,
} from '../../services/firestoreService.ts';
import { PendingInvite, TrainerCodeEntry } from '../../types/calotrix.ts';
import { todayDateIso } from '../../utils/image.ts';
import { CalotrixLogo, Icon } from '../shared/CommonUI.tsx';
import {
  AuthProvidersBlock,
  OnboardingShell,
  WelcomeEcosystemVisual,
} from './OnboardingShared.tsx';
import { SelfOnboardingWizard } from './SelfOnboardingWizard.tsx';
import { TrainerInviteScreen } from './TrainerInviteScreen.tsx';
import { ResetPasswordScreen } from './ResetPasswordScreen.tsx';

export const OnboardingFlow: React.FC = () => {
  const {
    firebaseUser,
    profile,
    currentView,
    setCurrentView,
    clientLinks,
    pendingCoachParam,
    pendingInviteId,
    clearPendingInviteContext,
    onboardingDraft,
    updateOnboardingDraft,
    resetOnboardingDraft,
    showToast,
  } = useApp();

  // State for authenticated post-login "connect_trainer" view (from Settings / ClientHome)
  const [trainerCodeInput, setTrainerCodeInput] = useState(pendingCoachParam || '');
  const [resolvedTrainer, setResolvedTrainer] = useState<TrainerCodeEntry | null>(null);
  const [loadedInvite, setLoadedInvite] = useState<PendingInvite | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [shareFood, setShareFood] = useState(true);
  const [shareWorkouts, setShareWorkouts] = useState(true);
  const [shareWeight, setShareWeight] = useState(true);
  const [sharePhotos, setSharePhotos] = useState(false);
  const [savingLink, setSavingLink] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');

  useEffect(() => {
    if (pendingCoachParam && !trainerCodeInput) {
      setTrainerCodeInput(pendingCoachParam);
    }
  }, [pendingCoachParam]);

  useEffect(() => {
    if (currentView !== 'connect_trainer' || !pendingInviteId) {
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
  }, [currentView, pendingInviteId]);

  useEffect(() => {
    if (currentView !== 'connect_trainer') return;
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
  }, [currentView, trainerCodeInput]);

  // SCREEN 1: WELCOME HOMEPAGE
  if (currentView === 'welcome') {
    return (
      <OnboardingShell
        showBrandLogo
        footer={
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => {
                updateOnboardingDraft({ trainerAuthIntent: false, currentStep: 'onboarding_entry' });
                setCurrentView('onboarding_entry');
              }}
              className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
            >
              Get Started
            </button>
            <button
              type="button"
              onClick={() => {
                updateOnboardingDraft({ trainerAuthIntent: false, entryPath: null });
                setCurrentView('auth_signin');
              }}
              className="w-full min-h-[36px] text-label-md font-medium text-light-text-secondary dark:text-dark-text-secondary"
            >
              Already have an account?{' '}
              <span className="text-light-primary-text dark:text-dark-primary-text font-semibold">
                Sign In
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                updateOnboardingDraft({ trainerAuthIntent: true, currentStep: 'trainer_auth' });
                setCurrentView('trainer_auth');
              }}
              className="min-h-[30px] text-[12px] text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text transition-colors"
            >
              Are you a fitness trainer?{' '}
              <span className="underline text-light-primary-text dark:text-dark-primary-text font-medium">
                Trainer Sign In / Sign Up
              </span>
            </button>
          </div>
        }
      >
        <div className="flex-1 flex flex-col justify-center gap-5">
          <WelcomeEcosystemVisual />

          <div className="flex flex-col gap-2">
            <p className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
              Welcome to CALOTHRIX
            </p>
            <h1 className="font-display text-[26px] sm:text-[30px] leading-[1.14] font-bold tracking-tight text-balance">
              Your fitness journey. Smarter with every step.
            </h1>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary text-pretty">
              Track nutrition, discover personalized fitness plans, and make every workout count.
            </p>
          </div>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 2: CHOOSE YOUR ENTRY PATH
  if (currentView === 'onboarding_entry' || currentView === 'role_choice') {
    return (
      <OnboardingShell
        onBack={() => {
          if (!firebaseUser) setCurrentView('welcome');
        }}
      >
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
            How would you like to train with CALOTHRIX?
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Choose how you want to achieve your fitness goals.
          </p>
        </div>

        <div className="flex-1 flex flex-col justify-center pb-12 sm:pb-16 gap-3.5">
          {/* CARD 1: AI COACH (SELF INDIVIDUAL) */}
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({
                entryPath: 'self',
                trainerAuthIntent: false,
                validatedInvite: null,
                currentStep: 'onboarding_goal',
              });
              setCurrentView('onboarding_goal');
            }}
            className="w-full rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-primary/75 dark:border-dark-primary/75 p-4 text-left flex flex-col gap-3.5 active:scale-[0.99] transition-transform duration-150"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shrink-0">
                <Icon name="auto_awesome" className="text-[22px]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="font-headline text-title-md">Train with your AI Coach</h2>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-light-primary/15 dark:bg-dark-primary/15 border border-light-primary/35 dark:border-dark-primary/35 text-light-primary-text dark:text-dark-primary-text text-[11px] font-semibold leading-tight shrink-0">
                    AI Powered
                  </span>
                </div>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                  Get personalized nutrition, AI-guided workout plans, and smart fitness tracking.
                </p>
              </div>
            </div>
            <div className="w-full min-h-[44px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md inline-flex items-center justify-center gap-2">
              <span>Continue with AI Coach</span>
              <Icon name="arrow_forward" className="text-[18px]" />
            </div>
          </button>

          {/* CARD 2: PERSONAL TRAINER (TRAINER ASSIGNED) */}
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({
                entryPath: 'trainer',
                trainerAuthIntent: false,
                currentStep: 'trainer_invite',
              });
              setCurrentView('trainer_invite');
            }}
            className="w-full rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border hover:border-light-primary/60 dark:hover:border-dark-primary/60 p-4 text-left flex flex-col gap-3.5 active:scale-[0.99] transition-all duration-150"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised flex items-center justify-center shrink-0">
                <Icon
                  name="groups"
                  className="text-[22px] text-light-primary-text dark:text-dark-primary-text"
                />
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="font-headline text-title-md">Train with your Personal Trainer</h2>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                  Follow your trainer&apos;s personalized diet and workout plans while tracking your progress.
                </p>
              </div>
            </div>
            <div className="w-full min-h-[44px] rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-semibold text-label-md inline-flex items-center justify-center gap-2">
              <span>Continue with Trainer</span>
              <Icon name="arrow_forward" className="text-[18px]" />
            </div>
          </button>
        </div>
      </OnboardingShell>
    );
  }

  // SELF INDIVIDUAL ONBOARDING (10-STEP FOCUSED SEQUENCE + RESULTS)
  if (
    currentView === 'onboarding_goal' ||
    currentView === 'onboarding_age' ||
    currentView === 'onboarding_sex' ||
    currentView === 'onboarding_height' ||
    currentView === 'onboarding_weight' ||
    currentView === 'onboarding_body_fat' ||
    currentView === 'onboarding_activity' ||
    currentView === 'onboarding_training' ||
    currentView === 'onboarding_movement' ||
    currentView === 'onboarding_review' ||
    currentView === 'onboarding_results' ||
    currentView === 'onboarding_about_you' ||
    currentView === 'onboarding_your_body' ||
    currentView === 'onboarding_preferences' ||
    currentView === 'onboarding_daily_plan'
  ) {
    return <SelfOnboardingWizard />;
  }

  // TRAINER INVITATION PATH
  if (currentView === 'trainer_invite') {
    return <TrainerInviteScreen />;
  }

  // REDESIGNED ACCOUNT CREATION PAGE
  if (currentView === 'auth_account') {
    const isTrainerAssigned = onboardingDraft.entryPath === 'trainer' && Boolean(onboardingDraft.validatedInvite?.valid);
    const plan = onboardingDraft.calculatedPlan;
    const calDisplay =
      onboardingDraft.customTargets?.calorieTarget ?? plan?.calorieTarget;
    const proDisplay =
      onboardingDraft.customTargets?.proteinTarget ?? plan?.proteinTarget;

    return (
      <OnboardingShell
        onBack={() =>
          setCurrentView(isTrainerAssigned ? 'trainer_invite' : 'onboarding_results')
        }
        rightSlot={<CalotrixLogo variant="icon" className="w-8 h-8" />}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({ trainerAuthIntent: false });
              setCurrentView('auth_signin');
            }}
            className="w-full min-h-[38px] text-label-md text-light-text-secondary dark:text-dark-text-secondary"
          >
            Already have an account?{' '}
            <span className="text-light-primary-text dark:text-dark-primary-text font-semibold">
              Sign In
            </span>
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              Create your account
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Your personalized fitness journey starts here.
            </p>
          </div>

          {isTrainerAssigned && onboardingDraft.validatedInvite ? (
            <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-primary/60 dark:border-dark-primary/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Trainer invitation connected
                </p>
                <p className="font-headline text-label-md font-semibold truncate">
                  {onboardingDraft.validatedInvite.trainerName} · {onboardingDraft.validatedInvite.referralCode}
                </p>
              </div>
              <Icon name="verified" filled className="text-[20px] text-light-primary-text dark:text-dark-primary-text shrink-0" />
            </div>
          ) : calDisplay && proDisplay ? (
            <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-primary/60 dark:border-dark-primary/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Your daily nutrition plan
                </p>
                <p className="font-headline text-label-md font-bold tabular-nums">
                  {Math.round(calDisplay).toLocaleString()} kcal · {Math.round(proDisplay)} g Protein
                </p>
              </div>
              <Icon name="check_circle" filled className="text-[20px] text-light-primary-text dark:text-dark-primary-text shrink-0" />
            </div>
          ) : null}

          <AuthProvidersBlock
            returnView="auth_account"
            defaultEmailMode="signup"
            isTrainerAssigned={isTrainerAssigned}
          />
        </div>
      </OnboardingShell>
    );
  }

  if (currentView === 'auth_reset_password') {
    return <ResetPasswordScreen />;
  }

  // DEDICATED EXISTING USER SIGN IN
  if (currentView === 'auth_signin') {
    return (
      <OnboardingShell
        onBack={() => setCurrentView('welcome')}
        rightSlot={<CalotrixLogo variant="icon" className="w-8 h-8" />}
        footer={
          <button
            type="button"
            onClick={() => {
              resetOnboardingDraft();
              setCurrentView('onboarding_entry');
            }}
            className="w-full min-h-[38px] text-label-md text-light-text-secondary dark:text-dark-text-secondary"
          >
            New to CALOTHRIX?{' '}
            <span className="text-light-primary-text dark:text-dark-primary-text font-semibold">
              Get Started
            </span>
          </button>
        }
      >
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              Welcome back
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Sign in to access your meals, workouts, and progress.
            </p>
          </div>

          <AuthProvidersBlock
            returnView="auth_signin"
            defaultEmailMode="signin"
            primaryLabel="Sign in with Google"
          />
        </div>
      </OnboardingShell>
    );
  }

  // TRAINER AUTH FLOW (ACCESSED FROM WELCOME SCREEN)
  if (currentView === 'trainer_auth') {
    return (
      <OnboardingShell
        onBack={() => {
          updateOnboardingDraft({ trainerAuthIntent: false });
          setCurrentView('welcome');
        }}
        rightSlot={<CalotrixLogo variant="icon" className="w-8 h-8" />}
      >
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
              Coach Workspace
            </span>
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              Trainer Sign In / Sign Up
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Manage clients, assign nutrition &amp; workout plans, and share your invite code.
            </p>
          </div>

          <AuthProvidersBlock returnView="trainer_auth" defaultEmailMode="signin" />
        </div>
      </OnboardingShell>
    );
  }

  // AUTHENTICATED "CONNECT A TRAINER LATER" VIEW (FROM SETTINGS / CLIENT HOME)
  const isSelfReferral = Boolean(resolvedTrainer && firebaseUser && resolvedTrainer.trainerUid === firebaseUser.uid);
  const trainerDisplayName = resolvedTrainer?.trainerName || loadedInvite?.trainerName || 'this trainer';

  return (
    <OnboardingShell
      onBack={() => {
        clearPendingInviteContext();
        setCurrentView(profile?.activeMode === 'trainer' ? 'trainer_today' : 'client_settings');
      }}
      footer={
        <button
          type="button"
          disabled={savingLink || !trainerCodeInput.trim() || Boolean(inviteError) || isSelfReferral}
          onClick={async () => {
            if (!firebaseUser || !profile) return;
            setSavingLink(true);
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
              setSavingLink(false);
            }
          }}
          className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50 active:scale-[0.98] transition-transform duration-150"
        >
          {savingLink
            ? 'Connecting...'
            : resolvedTrainer
              ? `Connect with ${trainerDisplayName}`
              : 'Connect trainer'}
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[26px] leading-[1.16] font-bold">
            {resolvedTrainer ? `Connect with ${trainerDisplayName}?` : 'Connect a trainer'}
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            {resolvedTrainer
              ? 'Review what your coach can view before confirming.'
              : "Enter your trainer's invite code (for example RAVI-FIT)."}
          </p>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-label-sm font-semibold">Trainer referral code</span>
          <input
            type="text"
            value={trainerCodeInput}
            onChange={(e) => setTrainerCodeInput(e.target.value.toUpperCase())}
            placeholder="e.g. RAVI-FIT"
            className="min-h-[50px] rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 font-headline text-title-md tracking-wider uppercase"
          />
        </label>

        {inviteError && (
          <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-error dark:border-dark-error p-3 text-label-sm text-light-error dark:text-dark-error">
            {inviteError}
          </div>
        )}

        {isSelfReferral && (
          <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-error dark:border-dark-error p-3 text-label-sm text-light-error dark:text-dark-error">
            You cannot connect using your own trainer invite code.
          </div>
        )}

        {activeLink && resolvedTrainer && activeLink.trainerId !== resolvedTrainer.trainerUid && (
          <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-warning/60 dark:border-dark-warning/60 p-3 flex items-start gap-2">
            <Icon name="swap_horiz" className="text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
            <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary">
              Currently connected to <strong>{activeLink.trainerName}</strong>. Switching preserves your history.
            </p>
          </div>
        )}

        {lookupLoading && (
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Looking up trainer...
          </p>
        )}

        {resolvedTrainer && !isSelfReferral && (
          <section className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/50 p-3.5 flex flex-col gap-2.5">
            <div>
              <p className="font-headline text-title-md">{trainerDisplayName}</p>
              {resolvedTrainer.specialty && (
                <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary">
                  {resolvedTrainer.specialty}
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
              <p className="text-label-sm font-semibold">Sharing preferences</p>
              {(
                [
                  { key: 'food', label: 'Food logs & protein', val: shareFood, set: setShareFood },
                  { key: 'workouts', label: 'Completed workouts', val: shareWorkouts, set: setShareWorkouts },
                  { key: 'weight', label: 'Body weight trend', val: shareWeight, set: setShareWeight },
                  { key: 'photos', label: 'Weekly check-in photos', val: sharePhotos, set: setSharePhotos },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => item.set(!item.val)}
                  className="min-h-[38px] px-3 rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised flex items-center justify-between gap-3 text-left"
                >
                  <span className="text-label-sm">{item.label}</span>
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                      item.val
                        ? 'bg-light-primary dark:bg-dark-primary justify-end'
                        : 'bg-light-border dark:bg-dark-border justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-light-on-primary dark:bg-dark-on-primary" />
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </OnboardingShell>
  );
};
