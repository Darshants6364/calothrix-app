import React, { useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { DPDP_CONSENT_VERSION, GRIEVANCE_OFFICER } from '../../types/calotrix.ts';
import { CalotrixLogo, Icon } from './CommonUI.tsx';

export const DpdpConsentView: React.FC = () => {
  const { firebaseUser, acceptConsent, signOutUser, openLegalView } = useApp();
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleAccept = async () => {
    if (!agreed) return;
    setSaving(true);
    try {
      await acceptConsent();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col justify-between px-page-margin py-gutter-xl gap-6">
      <header className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <CalotrixLogo variant="lockup" className="h-6" />
          <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Consent v{DPDP_CONSENT_VERSION}
          </span>
        </div>
        <h1 className="font-display text-display-lg">Your data &amp; privacy choices</h1>
        <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
          Under India&apos;s Digital Personal Data Protection (DPDP) Act, Calotrix asks for your explicit consent before processing your health and fitness data.
        </p>
      </header>

      <main className="flex-1 flex flex-col gap-3">
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <h2 className="font-headline text-title-md">What we collect &amp; why</h2>
          <ul className="flex flex-col gap-2.5 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            <li className="flex items-start gap-2.5">
              <Icon name="person" className="text-[18px] text-light-primary-text dark:text-dark-primary-text shrink-0 mt-0.5" />
              <span>
                <strong className="text-light-text dark:text-dark-text">Account &amp; body profile:</strong>{' '}
                name, email/phone{firebaseUser?.email ? ` (${firebaseUser.email})` : ''}, birth year, sex, height, and weight to compute safe calorie &amp; macro targets.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Icon name="restaurant" className="text-[18px] text-light-primary-text dark:text-dark-primary-text shrink-0 mt-0.5" />
              <span>
                <strong className="text-light-text dark:text-dark-text">Nutrition, workouts &amp; check-in photos:</strong>{' '}
                stored privately in your account. Progress &amp; meal photos are kept in private storage and shared with a trainer only when you enable sharing toggles.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Icon name="auto_awesome" className="text-[18px] text-light-primary-text dark:text-dark-primary-text shrink-0 mt-0.5" />
              <span>
                <strong className="text-light-text dark:text-dark-text">AI photo &amp; plan analysis:</strong>{' '}
                when you snap a meal or import a plan, the image or text is processed to estimate portions and macros.
              </span>
            </li>
          </ul>
        </div>

        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-start gap-3">
          <Icon name="medical_information" className="text-[20px] text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            <strong className="text-light-text dark:text-dark-text">Not medical advice:</strong>{' '}
            Calotrix is a fitness and nutrition tracker, not a medical service. Consult a qualified doctor or dietitian for medical conditions.
          </p>
        </div>

        <div className="flex items-center gap-4 text-label-md">
          <button
            type="button"
            onClick={() => openLegalView('privacy_policy', 'dpdp_consent')}
            className="text-light-primary-text dark:text-dark-primary-text font-semibold underline underline-offset-2"
          >
            Read Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => openLegalView('terms_of_service', 'dpdp_consent')}
            className="text-light-primary-text dark:text-dark-primary-text font-semibold underline underline-offset-2"
          >
            Read Terms of Service
          </button>
        </div>

        <label className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="w-5 h-5 mt-0.5 accent-[#C6F24E] shrink-0"
          />
          <span className="text-body-md">
            I consent to Calotrix collecting and processing my profile, nutrition, workout, and check-in data as described in the Privacy Policy and Terms of Service.
          </span>
        </label>
      </main>

      <footer className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!agreed || saving}
          onClick={handleAccept}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {saving ? 'Saving consent...' : 'Agree & continue'}
        </button>
        <button
          type="button"
          onClick={signOutUser}
          className="w-full min-h-[44px] rounded-md text-label-md text-light-text-secondary dark:text-dark-text-secondary font-medium"
        >
          Decline &amp; sign out
        </button>
      </footer>
    </div>
  );
};

export const PrivacyPolicyView: React.FC = () => {
  const { closeLegalView } = useApp();

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[680px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3 border-b border-light-border dark:border-dark-border">
        <button
          type="button"
          onClick={closeLegalView}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <div>
          <h1 className="font-headline text-headline-lg">Privacy Policy</h1>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            DPDP Act Notice · Version {DPDP_CONSENT_VERSION}
          </p>
        </div>
      </header>

      <main className="px-page-margin py-6 flex flex-col gap-4 text-body-md text-light-text-secondary dark:text-dark-text-secondary">
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">1. Data we collect</h2>
          <p>
            Calotrix collects only what is necessary to provide nutrition, workout, and coaching tools: your authentication identifier (email or phone number), display name, birth year, biological sex, body measurements, logged meals, workouts, optional progress photos, and trainer-link sharing preferences.
          </p>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">2. Purpose &amp; trainer sharing controls</h2>
          <p>
            We never sell your personal or health data or use it for third-party advertising. When you connect with a trainer, they can only see categories you explicitly allow in Settings (food logs, workouts, body weight, and progress photos). You can pause or disconnect sharing anytime.
          </p>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">3. Storage, AI processing &amp; security</h2>
          <p>
            Your records are stored in Google Cloud Firestore and Firebase Storage with strict per-user access rules and short-lived authorized media URLs. When you trigger an AI meal scan or plan import, only that image or plan text is sent over HTTPS to estimate macros or structure exercises.
          </p>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">4. Your rights (DPDP)</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li>Access &amp; portability: download a full JSON copy of your records in Settings.</li>
            <li>Correction: edit your goals, birth year, sex, measurements, or logs anytime.</li>
            <li>Withdraw consent &amp; erasure: toggle off trainer sharing or use Delete Account in Settings to permanently erase all your profile, logs, messages, and uploaded photos.</li>
          </ul>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-1.5">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">5. Grievance Officer</h2>
          <p>{GRIEVANCE_OFFICER.name}</p>
          <p>
            Email:{' '}
            <a
              href={`mailto:${GRIEVANCE_OFFICER.email}`}
              className="text-light-primary-text dark:text-dark-primary-text font-semibold underline"
            >
              {GRIEVANCE_OFFICER.email}
            </a>
          </p>
          <p className="text-label-md">
            Acknowledgement within {GRIEVANCE_OFFICER.responseWindow} · Resolution within {GRIEVANCE_OFFICER.resolutionWindow}.
          </p>
        </section>
      </main>
    </div>
  );
};

export const TermsOfServiceView: React.FC = () => {
  const { closeLegalView } = useApp();

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[680px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3 border-b border-light-border dark:border-dark-border">
        <button
          type="button"
          onClick={closeLegalView}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <div>
          <h1 className="font-headline text-headline-lg">Terms of Service</h1>
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Effective {DPDP_CONSENT_VERSION}
          </p>
        </div>
      </header>

      <main className="px-page-margin py-6 flex flex-col gap-4 text-body-md text-light-text-secondary dark:text-dark-text-secondary">
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-warning/50 dark:border-dark-warning/50 p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">
            1. Not medical advice
          </h2>
          <p>
            Calotrix provides informational nutrition estimates, AI meal approximations, and workout tracking tools. Nothing inside Calotrix—including calorie targets, trainer chat messages, or AI photo breakdowns—constitutes medical advice, diagnosis, or treatment. Always consult a licensed physician before starting a new nutrition or exercise regimen.
          </p>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">
            2. Safety guardrails &amp; age policy
          </h2>
          <p>
            To promote safe nutrition, Calotrix enforces minimum daily calorie floors (1,200 kcal for women and 1,500 kcal for men) and blocks aggressive weight-loss calorie deficits for users under 18. Users under 18 should use Calotrix only with parental or guardian awareness.
          </p>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">
            3. Coaching &amp; acceptable use
          </h2>
          <p>
            Independent trainers using Calotrix are solely responsible for the guidance they provide to connected clients. You may not attempt to bypass authentication, scrape other users&apos; records, upload unlawful content, or refer yourself with your own trainer invite code.
          </p>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
          <h2 className="font-headline text-title-md text-light-text dark:text-dark-text">
            4. Account deletion &amp; support
          </h2>
          <p>
            You may export your data or permanently delete your account at any time from Settings. For legal, privacy, or grievance inquiries, contact {GRIEVANCE_OFFICER.email}.
          </p>
        </section>
      </main>
    </div>
  );
};
