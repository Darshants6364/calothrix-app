import React, { useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { CalotrixLogo, Icon } from '../shared/CommonUI.tsx';
import { OnboardingShell } from './OnboardingShared.tsx';

const inputClass =
  'w-full min-h-[46px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3.5 pr-11 text-body-md';

/**
 * Shown after the user opens a password-recovery link (web or native deep link).
 * Supabase has already exchanged the link for a short-lived recovery session; we only need
 * to set the new password with updateUser().
 */
export const ResetPasswordScreen: React.FC = () => {
  const { updatePassword, signOutUser, firebaseUser, passwordRecoveryActive } = useApp();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit = password.length >= 8 && confirm === password && !busy;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      await updatePassword(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your password.');
    } finally {
      setBusy(false);
    }
  };

  const sessionMissing = !firebaseUser && !passwordRecoveryActive;

  return (
    <OnboardingShell
      onBack={() => void signOutUser()}
      rightSlot={<CalotrixLogo variant="icon" className="w-8 h-8" />}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
            Set a new password
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Choose a password you have not used before. You will stay signed in on this device.
          </p>
        </div>

        {sessionMissing ? (
          <div
            role="alert"
            className="rounded-[18px] border border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface p-4 text-body-md"
          >
            This reset link has expired or was already used. Go back and request a new one from the
            sign-in screen.
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-label-sm font-semibold">New password</span>
              <div className="relative">
                <input
                  type={visible ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className={inputClass}
                  aria-invalid={tooShort}
                />
                <button
                  type="button"
                  onClick={() => setVisible((v) => !v)}
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 inline-flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary"
                >
                  <Icon name={visible ? 'visibility_off' : 'visibility'} className="text-[20px]" />
                </button>
              </div>
              {tooShort && (
                <span className="text-label-sm text-light-error dark:text-dark-error">
                  Use at least 8 characters.
                </span>
              )}
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-label-sm font-semibold">Confirm password</span>
              <input
                type={visible ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Re-enter new password"
                className={inputClass}
                aria-invalid={mismatch}
              />
              {mismatch && (
                <span className="text-label-sm text-light-error dark:text-dark-error">
                  Passwords do not match.
                </span>
              )}
            </label>
            {error && (
              <p role="alert" className="text-label-sm text-light-error dark:text-dark-error">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={!canSubmit}
              className="mt-1 min-h-[48px] rounded-xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
            >
              {busy ? 'Saving...' : 'Update password'}
            </button>
          </form>
        )}
      </div>
    </OnboardingShell>
  );
};
