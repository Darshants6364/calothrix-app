import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { validateInvitation } from '../../services/firestoreService.ts';
import { InviteValidationResult } from '../../types/calotrix.ts';
import { Avatar, Icon } from '../shared/CommonUI.tsx';
import { OnboardingShell } from './OnboardingShared.tsx';

export const TrainerInviteScreen: React.FC = () => {
  const {
    firebaseUser,
    pendingInviteId,
    pendingCoachParam,
    clearPendingInviteContext,
    onboardingDraft,
    updateOnboardingDraft,
    setCurrentView,
    showToast,
  } = useApp();

  const [codeInput, setCodeInput] = useState<string>(() => {
    if (onboardingDraft.inviteRawInput) return onboardingDraft.inviteRawInput;
    if (pendingCoachParam) return pendingCoachParam;
    if (pendingInviteId) return pendingInviteId;
    return '';
  });

  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<InviteValidationResult | null>(
    onboardingDraft.validatedInvite
  );

  const runValidation = async (params: { rawInput?: string; inviteId?: string; code?: string }) => {
    setValidating(true);
    try {
      const res = await validateInvitation({
        ...params,
        currentUid: firebaseUser?.uid,
      });
      setValidationResult(res);
      if (res.valid) {
        updateOnboardingDraft({
          entryPath: 'trainer',
          trainerAuthIntent: false,
          inviteRawInput: params.rawInput || res.referralCode || res.inviteId || '',
          validatedInvite: res,
        });
      } else {
        updateOnboardingDraft({
          validatedInvite: null,
        });
      }
    } finally {
      setValidating(false);
    }
  };

  useEffect(() => {
    if (!pendingInviteId && !pendingCoachParam) return;
    runValidation({
      inviteId: pendingInviteId || undefined,
      code: pendingCoachParam || undefined,
      rawInput: pendingCoachParam || pendingInviteId,
    });
  }, [pendingInviteId, pendingCoachParam]);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setCodeInput(text.trim());
        await runValidation({ rawInput: text.trim() });
      } else {
        showToast('Clipboard is empty. Type or paste your trainer code.', 'info');
      }
    } catch {
      showToast('Paste directly into the code field.', 'info');
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!codeInput.trim()) {
      showToast('Enter an invitation code or paste your trainer link.', 'error');
      return;
    }
    await runValidation({ rawInput: codeInput.trim() });
  };

  const isValid = Boolean(validationResult?.valid);

  return (
    <OnboardingShell
      onBack={() => {
        clearPendingInviteContext();
        setCurrentView('onboarding_entry');
      }}
      footer={
        isValid && validationResult ? (
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => {
                updateOnboardingDraft({
                  entryPath: 'trainer',
                  trainerAuthIntent: false,
                  validatedInvite: validationResult,
                  currentStep: 'auth_account',
                });
                setCurrentView('auth_account');
              }}
              className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
            >
              Continue to Sign Up
            </button>
            <button
              type="button"
              onClick={() => {
                setValidationResult(null);
                updateOnboardingDraft({ validatedInvite: null });
              }}
              className="min-h-[36px] text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
            >
              Use a different invitation code
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              disabled={validating || !codeInput.trim()}
              onClick={() => handleSubmit()}
              className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-45 active:scale-[0.98] transition-transform duration-150"
            >
              {validating ? 'Checking invitation...' : 'Continue'}
            </button>
            <button
              type="button"
              onClick={() => {
                clearPendingInviteContext();
                updateOnboardingDraft({
                  entryPath: 'self',
                  trainerAuthIntent: false,
                  validatedInvite: null,
                  currentStep: 'onboarding_goal',
                });
                setCurrentView('onboarding_goal');
              }}
              className="w-full min-h-[38px] text-label-sm font-medium text-light-text-secondary dark:text-dark-text-secondary"
            >
              Join without a trainer instead
            </button>
          </div>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
            Trainer Invitation
          </span>
          <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
            Your trainer is waiting for you.
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Enter your coach&apos;s code or paste their invite link to connect right away.
          </p>
        </div>

        {!isValid && (
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => {
                    setCodeInput(e.target.value);
                    if (validationResult && !validationResult.valid) {
                      setValidationResult(null);
                    }
                  }}
                  placeholder="e.g. RAVI-FIT or invite link"
                  className="w-full min-h-[52px] rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border pl-4 pr-10 font-headline text-body-md tracking-wide"
                />
                {codeInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setCodeInput('');
                      setValidationResult(null);
                    }}
                    aria-label="Clear code"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full inline-flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary"
                  >
                    <Icon name="close" className="text-[18px]" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={handlePaste}
                className="px-4 min-h-[52px] rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform duration-150"
              >
                <Icon name="content_paste" className="text-[18px]" />
                <span>Paste</span>
              </button>
            </div>
          </form>
        )}

        {validationResult && !validationResult.valid && (
          <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-error/70 dark:border-dark-error/70 p-4 flex flex-col gap-2.5">
            <div className="flex items-start gap-2.5">
              <Icon name="error_outline" className="text-[20px] text-light-error dark:text-dark-error shrink-0 mt-0.5" />
              <div>
                <p className="font-headline text-title-md text-light-error dark:text-dark-error">
                  {validationResult.errorCode === 'expired'
                    ? 'Invitation expired'
                    : validationResult.errorCode === 'already_accepted'
                      ? 'Already accepted'
                      : 'Invitation invalid'}
                </p>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                  {validationResult.errorMessage}
                </p>
              </div>
            </div>

            {validationResult.errorCode === 'already_accepted' && (
              <button
                type="button"
                onClick={() => setCurrentView('auth_signin')}
                className="min-h-[44px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold"
              >
                Sign In to Your Account
              </button>
            )}
          </div>
        )}

        {isValid && validationResult && (
          <section className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3">
            <div className="flex items-center gap-2 text-light-primary-text dark:text-dark-primary-text">
              <Icon name="verified" filled className="text-[20px]" />
              <div>
                <h2 className="font-headline text-title-md">You&apos;re invited!</h2>
                <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary">
                  Ready to connect your individual account.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised p-3 flex items-center gap-3">
              <Avatar
                name={validationResult.trainerName}
                photoUrl={validationResult.trainerPhotoUrl}
                sizeClass="w-11 h-11"
              />
              <div className="min-w-0 flex-1">
                <p className="font-headline text-title-md truncate">{validationResult.trainerName}</p>
                {validationResult.specialty && (
                  <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary truncate">
                    {validationResult.specialty}
                  </p>
                )}
                <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  Code: {validationResult.referralCode}
                  {validationResult.expiresAt ? ` · Valid until ${validationResult.expiresAt}` : ''}
                </p>
              </div>
            </div>

            <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-1.5">
              <p className="text-label-sm font-semibold">What your trainer can see</p>
              {(
                [
                  {
                    key: 'shareFood' as const,
                    label: 'Meals & daily protein',
                    val: onboardingDraft.trainerSharing.shareFood,
                  },
                  {
                    key: 'shareWorkouts' as const,
                    label: 'Completed workouts',
                    val: onboardingDraft.trainerSharing.shareWorkouts,
                  },
                  {
                    key: 'shareWeight' as const,
                    label: 'Weight trend',
                    val: onboardingDraft.trainerSharing.shareWeight,
                  },
                  {
                    key: 'sharePhotos' as const,
                    label: 'Progress photos (optional)',
                    val: onboardingDraft.trainerSharing.sharePhotos,
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() =>
                    updateOnboardingDraft({
                      trainerSharing: {
                        ...onboardingDraft.trainerSharing,
                        [item.key]: !item.val,
                      },
                    })
                  }
                  className="min-h-[38px] px-3 rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised flex items-center justify-between gap-3 text-left"
                >
                  <span className="text-label-sm text-light-text dark:text-dark-text">{item.label}</span>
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
