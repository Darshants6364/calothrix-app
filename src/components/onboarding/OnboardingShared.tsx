import React, { useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { AppView } from '../../types/calotrix.ts';
import { CalotrixLogo, Icon } from '../shared/CommonUI.tsx';

interface OnboardingShellProps {
  stepIndex?: number;
  totalSteps?: number;
  onBack?: () => void;
  rightSlot?: React.ReactNode;
  showBrandLogo?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const OnboardingShell: React.FC<OnboardingShellProps> = ({
  stepIndex,
  totalSteps = 10,
  onBack,
  rightSlot,
  showBrandLogo = false,
  children,
  footer,
}) => {
  const progressPct =
    typeof stepIndex === 'number' && totalSteps > 0
      ? Math.max(6, Math.min(100, Math.round((stepIndex / totalSteps) * 100)))
      : null;

  return (
    <div className="h-[100dvh] w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex flex-col overflow-hidden safe-top">
      <div className="w-full max-w-[460px] md:max-w-[520px] mx-auto flex-1 min-h-0 flex flex-col px-5 sm:px-6">
        {(onBack || showBrandLogo || progressPct !== null || rightSlot) && (
          <header className="shrink-0 pt-3 pb-1.5 flex items-center justify-between gap-3 min-h-[52px]">
            <div className="flex items-center gap-2 min-w-[44px]">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Go back"
                  className="w-10 h-10 rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border inline-flex items-center justify-center hover:border-light-primary/50 dark:hover:border-dark-primary/50 active:scale-95 transition-all duration-150"
                >
                  <Icon name="arrow_back" className="text-[20px]" />
                </button>
              ) : showBrandLogo ? (
                <CalotrixLogo variant="lockup" className="h-5 sm:h-6" />
              ) : null}
            </div>

            {progressPct !== null && (
              <div className="flex-1 max-w-[170px] mx-1">
                <div
                  className="w-full h-1.5 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden"
                  role="progressbar"
                  aria-valuenow={stepIndex}
                  aria-valuemin={1}
                  aria-valuemax={totalSteps}
                >
                  <div
                    className="h-full rounded-full bg-light-primary dark:bg-dark-primary transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 min-w-[44px]">
              {rightSlot ? (
                rightSlot
              ) : typeof stepIndex === 'number' ? (
                <span className="text-label-md font-semibold text-light-text-secondary dark:text-dark-text-secondary tabular-nums whitespace-nowrap">
                  {stepIndex} of {totalSteps}
                </span>
              ) : null}
            </div>
          </header>
        )}

        <main className="flex-1 min-h-0 overflow-y-auto flex flex-col justify-between py-2 gap-3">
          {children}
        </main>

        {footer && (
          <footer className="shrink-0 pt-2.5 pb-[max(0.9rem,env(safe-area-inset-bottom))] bg-light-background dark:bg-dark-background flex flex-col gap-1.5">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
};

export const WelcomeEcosystemVisual: React.FC = () => (
  <div className="w-full rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 sm:p-5 flex flex-col gap-3.5">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <CalotrixLogo variant="icon" className="w-10 h-10 shrink-0" />
        <div>
          <p className="font-headline text-title-md tracking-tight leading-tight">CALOTHRIX</p>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Nutrition · Training · Coaching
          </p>
        </div>
      </div>
    </div>

    <div className="grid grid-cols-12 gap-3 items-center">
      <div className="col-span-5 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised p-3.5 flex flex-col items-center justify-center text-center">
        <div className="relative w-20 h-20 flex items-center justify-center">
          <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90" aria-hidden="true">
            <circle
              cx="50"
              cy="50"
              r="40"
              fill="none"
              strokeWidth="10"
              className="stroke-light-border dark:stroke-dark-border"
            />
            <circle
              cx="50"
              cy="50"
              r="40"
              fill="none"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray="251.3"
              strokeDashoffset="62"
              className="stroke-light-primary dark:stroke-dark-primary"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
            <span className="font-display text-[13px] font-bold leading-none tracking-tight">2,140</span>
            <span className="text-[9px] font-medium text-light-text-secondary dark:text-dark-text-secondary leading-none mt-0.5">
              KCAL
            </span>
          </div>
        </div>
      </div>

      <div className="col-span-7 flex flex-col gap-2">
        <div className="rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Protein target
            </p>
            <p className="font-display text-title-md font-bold tabular-nums">148 g</p>
          </div>
          <span className="w-2 h-8 rounded-full bg-light-protein dark:bg-dark-protein shrink-0" />
        </div>

        <div className="rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Strength &amp; steps
            </p>
            <p className="font-display text-label-md sm:text-title-md font-bold tabular-nums">
              4 sessions · 8.5k
            </p>
          </div>
          <Icon
            name="monitoring"
            className="text-[20px] text-light-primary-text dark:text-dark-primary-text shrink-0"
          />
        </div>
      </div>
    </div>
  </div>
);

const GoogleLogoIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] shrink-0" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
    />
  </svg>
);

const AppleLogoIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-current shrink-0" aria-hidden="true">
    <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
  </svg>
);

interface AuthProvidersBlockProps {
  returnView: AppView;
  defaultEmailMode?: 'signin' | 'signup';
  primaryLabel?: string;
  isTrainerAssigned?: boolean;
}

export const AuthProvidersBlock: React.FC<AuthProvidersBlockProps> = ({
  returnView,
  defaultEmailMode = 'signup',
  primaryLabel,
  isTrainerAssigned = false,
}) => {
  const {
    firebaseUser,
    emailVerificationPending,
    preAuthConsentAccepted,
    setPreAuthConsentAccepted,
    onboardingDraft,
    updateOnboardingDraft,
    openLegalView,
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
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>(defaultEmailMode);
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('+91');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const requireConsent = () => {
    if (!preAuthConsentAccepted) {
      showToast('Please accept the Terms of Service and Privacy Policy first.', 'error');
      return false;
    }
    return true;
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireConsent()) return;
    if (!authEmail.trim() || !authPassword) return;
    setAuthBusy(true);
    try {
      if (emailMode === 'signup') {
        await signUpWithEmail(authName, authEmail, authPassword);
      } else {
        await signInWithEmail(authEmail, authPassword);
      }
    } catch {
      // Toast handled in context
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireConsent()) return;
    if (!phoneNumber.trim()) return;
    setAuthBusy(true);
    try {
      await startPhoneOtp(phoneNumber, 'calotrix-recaptcha-container');
      setOtpSent(true);
    } catch {
      // Toast handled in context
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireConsent()) return;
    if (!otpCode.trim()) return;
    setAuthBusy(true);
    try {
      await confirmPhoneOtp(otpCode);
    } catch {
      // Toast handled in context
    } finally {
      setAuthBusy(false);
    }
  };

  if (emailVerificationPending && firebaseUser) {
    return (
      <div className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3">
        <div>
          <h2 className="font-headline text-title-md">Verify your email</h2>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
            We sent a link to <strong>{firebaseUser.email}</strong>. Open it, then tap continue.
          </p>
        </div>
        <button
          type="button"
          onClick={reloadFirebaseUser}
          className="w-full min-h-[48px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          I&apos;ve verified — Continue
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={resendEmailVerification}
            className="flex-1 min-h-[44px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
          >
            Resend link
          </button>
          <button
            type="button"
            onClick={signOutUser}
            className="flex-1 min-h-[44px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
          >
            Change method
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div id="calotrix-recaptcha-container" />

      {authPanel === 'none' ? (
        <>
          <button
            type="button"
            onClick={() => {
              if (requireConsent()) signInWithGoogle();
            }}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md inline-flex items-center justify-center gap-2.5 active:scale-[0.98] transition-transform duration-150"
          >
            <GoogleLogoIcon />
            <span>{primaryLabel || 'Continue with Google'}</span>
          </button>

          <div className="flex items-center gap-3 my-0.5">
            <div className="flex-1 h-px bg-light-border dark:bg-dark-border" />
            <span className="text-[11px] font-medium text-light-text-secondary dark:text-dark-text-secondary">
              or
            </span>
            <div className="flex-1 h-px bg-light-border dark:bg-dark-border" />
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                if (requireConsent()) signInWithApple();
              }}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-semibold inline-flex items-center justify-center gap-2.5 active:scale-[0.98] transition-transform duration-150"
            >
              <AppleLogoIcon />
              <span>Continue with Apple</span>
            </button>

            <button
              type="button"
              onClick={() => setAuthPanel('phone')}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-semibold inline-flex items-center justify-center gap-2.5 active:scale-[0.98] transition-transform duration-150"
            >
              <Icon name="sms" className="text-[18px]" />
              <span>Continue with Phone</span>
            </button>

            <button
              type="button"
              onClick={() => setAuthPanel('email')}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-semibold inline-flex items-center justify-center gap-2.5 active:scale-[0.98] transition-transform duration-150"
            >
              <Icon name="mail" className="text-[18px]" />
              <span>Continue with Email</span>
            </button>
          </div>
        </>
      ) : authPanel === 'email' ? (
        <form
          onSubmit={handleEmailSubmit}
          className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setAuthPanel('none')}
              className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-1"
            >
              <Icon name="arrow_back" className="text-[16px]" />
              <span>Other sign-in options</span>
            </button>
            <div className="inline-flex p-0.5 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised">
              <button
                type="button"
                onClick={() => setEmailMode('signup')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  emailMode === 'signup'
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                Sign up
              </button>
              <button
                type="button"
                onClick={() => setEmailMode('signin')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  emailMode === 'signin'
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                Sign in
              </button>
            </div>
          </div>

          {emailMode === 'signup' && (
            <input
              type="text"
              required
              value={authName}
              onChange={(e) => setAuthName(e.target.value)}
              placeholder="Full name"
              className="min-h-[44px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 text-body-md"
            />
          )}
          <input
            type="email"
            required
            value={authEmail}
            onChange={(e) => setAuthEmail(e.target.value)}
            placeholder="Email address"
            className="min-h-[44px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 text-body-md"
          />
          <input
            type="password"
            required
            minLength={6}
            value={authPassword}
            onChange={(e) => setAuthPassword(e.target.value)}
            placeholder="Password (min 6 characters)"
            className="min-h-[44px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 text-body-md"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="submit"
              disabled={authBusy}
              className="flex-1 min-h-[46px] rounded-xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
            >
              {authBusy ? 'Please wait...' : emailMode === 'signup' ? 'Create Account' : 'Sign In'}
            </button>
            {emailMode === 'signin' && (
              <button
                type="button"
                onClick={() => sendPasswordReset(authEmail)}
                className="px-2.5 min-h-[44px] text-label-sm text-light-primary-text dark:text-dark-primary-text font-medium"
              >
                Forgot?
              </button>
            )}
          </div>
        </form>
      ) : (
        <form
          onSubmit={otpSent ? handleVerifyOtp : handleSendOtp}
          className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
        >
          <button
            type="button"
            onClick={() => setAuthPanel('none')}
            className="self-start text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-1"
          >
            <Icon name="arrow_back" className="text-[16px]" />
            <span>Other sign-in options</span>
          </button>

          <input
            type="tel"
            required
            disabled={otpSent}
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder="+919876543210"
            className="min-h-[46px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 text-body-md tabular-nums"
          />
          {otpSent && (
            <input
              type="text"
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              placeholder="Enter 6-digit OTP"
              className="min-h-[46px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 text-body-md tabular-nums"
            />
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={authBusy}
              className="flex-1 min-h-[46px] rounded-xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
            >
              {authBusy ? 'Verifying...' : otpSent ? 'Verify & Continue' : 'Send OTP'}
            </button>
            {otpSent && (
              <button
                type="button"
                onClick={() => {
                  setOtpSent(false);
                  setOtpCode('');
                }}
                className="px-3.5 min-h-[46px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
              >
                Edit
              </button>
            )}
          </div>
        </form>
      )}

      {/* Separated Required Legal Consent & Optional Fitness Data Consent */}
      <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={preAuthConsentAccepted}
            onChange={(e) => setPreAuthConsentAccepted(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-[#C6F24E] shrink-0 rounded"
          />
          <span className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary leading-snug">
            <strong className="text-light-text dark:text-dark-text font-medium">Required:</strong> I accept the{' '}
            <button
              type="button"
              onClick={(ev) => {
                ev.preventDefault();
                openLegalView('terms_of_service', returnView);
              }}
              className="underline text-light-primary-text dark:text-dark-primary-text font-medium"
            >
              Terms of Service
            </button>{' '}
            and{' '}
            <button
              type="button"
              onClick={(ev) => {
                ev.preventDefault();
                openLegalView('privacy_policy', returnView);
              }}
              className="underline text-light-primary-text dark:text-dark-primary-text font-medium"
            >
              Privacy Policy
            </button>
            .
          </span>
        </label>

        {defaultEmailMode === 'signup' && (
          <label className="flex items-start gap-2.5 pt-2 border-t border-light-border dark:border-dark-border cursor-pointer">
            <input
              type="checkbox"
              checked={onboardingDraft.fitnessDataConsent}
              onChange={(e) => updateOnboardingDraft({ fitnessDataConsent: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-[#C6F24E] shrink-0 rounded"
            />
            <span className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary leading-snug">
              Optional:{' '}
              {isTrainerAssigned
                ? 'Allow fitness insights and apply my selected trainer sharing preferences (editable anytime).'
                : 'Use my nutrition and workout logs for personalized fitness insights.'}
            </span>
          </label>
        )}
      </div>
    </div>
  );
};
