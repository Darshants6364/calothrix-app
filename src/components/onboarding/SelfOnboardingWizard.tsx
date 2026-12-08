import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  ActivityLevel,
  BiologicalSex,
  FitnessGoal,
  ProgressRate,
  TrainingType,
  WorkoutExperienceLevel,
} from '../../types/calotrix.ts';
import {
  ACTIVITY_LEVEL_META,
  CALCULATION_VERSION,
  calculateNutritionPlan,
  cmToFeetInches,
  feetInchesToCm,
  FITNESS_GOAL_META,
  getGoalPreferenceLabel,
  GOAL_PREFERENCE_META,
  kgToLbs,
  lbsToKg,
  validateGoalPreference,
} from '../../utils/nutritionCalculator.ts';
import { EXPERIENCE_PROGRAMMING_PROFILES } from '../../utils/workoutIntelligence.ts';
import { Check, Dumbbell, Flame, RefreshCw, Scale, type LucideIcon } from 'lucide-react';
import { Icon } from '../shared/CommonUI.tsx';
import { OnboardingShell } from './OnboardingShared.tsx';

const TOTAL_SELF_STEPS = 9;

const CALCULATION_STAGES = [
  'Analyzing your body profile...',
  'Calibrating your energy needs...',
  'Balancing your daily macros...',
  'Preparing your personalized targets...',
];

const ACTIVITY_UI: Record<ActivityLevel, { icon: string; desc: string }> = {
  sedentary: {
    icon: 'chair',
    desc: 'Desk job, under ~5,000 steps/day, little structured exercise',
  },
  lightly_active: {
    icon: 'directions_walk',
    desc: '5,000–7,500 steps/day or light lifestyle + 1–3 workouts/week',
  },
  moderately_active: {
    icon: 'directions_run',
    desc: '7,500–10,000 steps/day and 3–5 regular weekly workouts',
  },
  very_active: {
    icon: 'bolt',
    desc: '10,000+ steps/day, active job, or 6–7 intense workouts',
  },
  extremely_active: {
    icon: 'fitness_center',
    desc: 'Very physical work + high-volume daily athletic training',
  },
};

const TRAINING_STYLES: Array<{
  id: TrainingType;
  label: string;
  icon: string;
}> = [
  { id: 'strength', label: 'Gym / Weights', icon: 'fitness_center' },
  { id: 'cardio', label: 'Cardio / Running', icon: 'directions_run' },
  { id: 'mixed', label: 'Mixed Training', icon: 'sync_alt' },
  { id: 'sports', label: 'Sports', icon: 'sports_tennis' },
  { id: 'yoga', label: 'Yoga / Mobility', icon: 'self_improvement' },
  { id: 'other', label: 'Other', icon: 'more_horiz' },
];

const getTrainingStyleLabel = (type: TrainingType): string => {
  return TRAINING_STYLES.find((t) => t.id === type)?.label || 'Gym / Weights';
};

const DURATION_PRESETS = [20, 30, 45, 60, 75, 90];
const STEP_PRESETS: Array<{ label: string; value: number }> = [
  { label: 'Under 5k', value: 4000 },
  { label: '5k – 7.5k', value: 6500 },
  { label: '7.5k – 10k', value: 8800 },
  { label: '10k+', value: 11500 },
];

export const SelfOnboardingWizard: React.FC = () => {
  const {
    firebaseUser,
    emailVerificationPending,
    profile,
    currentView,
    setCurrentView,
    onboardingDraft,
    updateOnboardingDraft,
    completeSelfOnboarding,
    showToast,
  } = useApp();

  const [bodyFatVal, setBodyFatVal] = useState<number>(onboardingDraft.bodyFatPct ?? 20);
  const [bodyFatTouched, setBodyFatTouched] = useState<boolean>(
    onboardingDraft.bodyFatPct !== undefined
  );
  const [isCalculating, setIsCalculating] = useState(false);
  const [calcStageIdx, setCalcStageIdx] = useState(0);
  const [adjustSheetOpen, setAdjustSheetOpen] = useState(false);
  const [savingToAccount, setSavingToAccount] = useState(false);

  const imperialHeight = cmToFeetInches(onboardingDraft.heightCm);
  const weightLbs = kgToLbs(onboardingDraft.weightKg);

  useEffect(() => {
    if (!isCalculating) return;
    setCalcStageIdx(0);
    const interval = setInterval(() => {
      setCalcStageIdx((prev) => Math.min(CALCULATION_STAGES.length - 1, prev + 1));
    }, 310);
    const doneTimer = setTimeout(() => {
      const plan = calculateNutritionPlan({
        ageYears: onboardingDraft.ageYears,
        sex: onboardingDraft.sex,
        heightCm: onboardingDraft.heightCm,
        weightKg: onboardingDraft.weightKg,
        bodyFatPct: onboardingDraft.bodyFatPct,
        goal: onboardingDraft.goal,
        progressRate: onboardingDraft.progressRate,
        activityLevel: onboardingDraft.activityLevel,
        dailyStepsAvg: onboardingDraft.dailyStepsAvg,
        workoutsPerWeek: onboardingDraft.workoutsPerWeek,
        workoutDurationMin: onboardingDraft.workoutDurationMin,
        trainingType: onboardingDraft.trainingType,
      });
      updateOnboardingDraft({
        calculatedPlan: plan,
        customTargets: null,
        currentStep: 'onboarding_results',
      });
      setIsCalculating(false);
      setCurrentView('onboarding_results');
    }, 1300);

    return () => {
      clearInterval(interval);
      clearTimeout(doneTimer);
    };
  }, [isCalculating]);

  // SCREEN 1 OF 10: FITNESS GOAL
  if (currentView === 'onboarding_goal' || currentView === 'onboarding_preferences') {
    const goalOptions: Array<{
      id: 'lose_fat' | 'build_muscle' | 'maintain' | 'recomposition';
      title: string;
      desc: string;
      IconComponent: LucideIcon;
    }> = [
      {
        id: 'lose_fat',
        title: 'Lose Body Fat',
        desc: 'Get leaner while preserving muscle and strength.',
        IconComponent: Flame,
      },
      {
        id: 'build_muscle',
        title: 'Build Muscle',
        desc: 'Build lean muscle, strength and size.',
        IconComponent: Dumbbell,
      },
      {
        id: 'maintain',
        title: 'Maintain Weight',
        desc: 'Maintain your weight while improving fitness and energy.',
        IconComponent: Scale,
      },
      {
        id: 'recomposition',
        title: 'Body Recomposition',
        desc: 'Reduce body fat while building lean muscle.',
        IconComponent: RefreshCw,
      },
    ];

    const selectedGoalId: 'lose_fat' | 'build_muscle' | 'maintain' | 'recomposition' =
      !onboardingDraft.goalConfirmed
        ? 'maintain'
        : onboardingDraft.goal === 'lose_fat' ||
            onboardingDraft.goal === 'build_muscle' ||
            onboardingDraft.goal === 'recomposition' ||
            onboardingDraft.goal === 'maintain'
          ? onboardingDraft.goal
          : 'maintain';

    const hasGoalSelected = true;
    const defaultRateForGoal: ProgressRate =
      selectedGoalId === 'maintain' ? 'conservative' : 'moderate';
    const activePrefRate: ProgressRate =
      onboardingDraft.goalPreferences?.[selectedGoalId] ??
      (onboardingDraft.goalConfirmed ? onboardingDraft.progressRate : defaultRateForGoal);
    const prefConfig = GOAL_PREFERENCE_META[selectedGoalId];
    const isGoalStepReady = Boolean(hasGoalSelected && activePrefRate);

    const preferenceValidation =
      onboardingDraft.metricsEntered && hasGoalSelected && activePrefRate
        ? validateGoalPreference({
            ageYears: onboardingDraft.ageYears,
            sex: onboardingDraft.sex,
            heightCm: onboardingDraft.heightCm,
            weightKg: onboardingDraft.weightKg,
            bodyFatPct: onboardingDraft.bodyFatPct,
            goal: selectedGoalId,
            progressRate: activePrefRate,
            activityLevel: onboardingDraft.activityLevel,
          })
        : { suitable: true };

    const handleSelectGoal = (
      goalId: 'lose_fat' | 'build_muscle' | 'maintain' | 'recomposition'
    ) => {
      const defaultRate: ProgressRate = goalId === 'maintain' ? 'conservative' : 'moderate';
      const rememberedRate = onboardingDraft.goalPreferences?.[goalId] ?? defaultRate;
      updateOnboardingDraft({
        goal: goalId,
        goalConfirmed: true,
        progressRate: rememberedRate,
        goalPreferences: {
          ...(onboardingDraft.goalPreferences || {}),
          [goalId]: rememberedRate,
        },
      });
    };

    const handleSelectPreference = (rate: ProgressRate) => {
      updateOnboardingDraft({
        goal: selectedGoalId,
        goalConfirmed: true,
        progressRate: rate,
        goalPreferences: {
          ...(onboardingDraft.goalPreferences || {}),
          [selectedGoalId]: rate,
        },
      });
    };

    return (
      <OnboardingShell
        stepIndex={1}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => setCurrentView('onboarding_entry')}
        footer={
          <button
            type="button"
            disabled={!isGoalStepReady}
            onClick={() => {
              if (!isGoalStepReady) return;
              updateOnboardingDraft({
                goal: selectedGoalId,
                goalConfirmed: true,
                progressRate: activePrefRate,
                goalPreferences: {
                  ...(onboardingDraft.goalPreferences || {}),
                  [selectedGoalId]: activePrefRate,
                },
                currentStep: 'onboarding_age',
              });
              setCurrentView('onboarding_age');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all duration-150 disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100"
          >
            <span>Continue</span>
            <Icon name="arrow_forward" className="text-[19px]" />
          </button>
        }
      >
        <div className="flex-1 min-h-0 flex flex-col justify-between gap-2.5">
          {/* HEADER SECTION */}
          <div className="flex flex-col gap-0.5">
            <p className="text-[11px] font-semibold tracking-[0.12em] uppercase text-light-primary-text dark:text-dark-primary-text">
              YOUR FITNESS JOURNEY
            </p>
            <h1 className="font-display text-[23px] sm:text-[26px] leading-[1.14] font-bold text-balance">
              What&apos;s your main goal?
            </h1>
            <p className="text-[12.5px] sm:text-label-md text-light-text-secondary dark:text-dark-text-secondary leading-snug">
              We&apos;ll build your nutrition targets around what you want to achieve.
            </p>
          </div>

          {/* 2 x 2 VISUAL GOAL CARD GRID */}
          <div className="grid grid-cols-2 gap-3">
            {goalOptions.map((g) => {
              const active = hasGoalSelected && selectedGoalId === g.id;
              const GoalIcon = g.IconComponent;
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectGoal(g.id)}
                  className={`group relative rounded-[22px] p-3.5 sm:p-4 border text-left flex flex-col justify-between min-h-[132px] sm:min-h-[146px] transition-all duration-200 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                    active
                      ? 'bg-light-primary/[0.08] dark:bg-gradient-to-br dark:from-[#1E2618] dark:via-[#161B22] dark:to-[#13171D] border-light-primary dark:border-dark-primary shadow-[0_0_0_1px_rgba(198,242,78,0.32),0_12px_28px_-14px_rgba(198,242,78,0.42)]'
                      : 'bg-light-surface dark:bg-[#151921] border-light-border dark:border-[#242B35] hover:border-light-primary/45 dark:hover:border-dark-primary/45'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <span
                      className={`w-11 h-11 rounded-[14px] inline-flex items-center justify-center transition-all duration-200 ${
                        active
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shadow-[0_6px_16px_-6px_rgba(198,242,78,0.65)] scale-[1.03]'
                          : 'bg-light-surface-raised dark:bg-[#1E242D] border border-light-border/70 dark:border-white/[0.06] text-light-text dark:text-[#E8EDF3] group-hover:border-light-primary/35 dark:group-hover:border-dark-primary/35'
                      }`}
                    >
                      <GoalIcon className="w-[21px] h-[21px]" strokeWidth={2.1} aria-hidden="true" />
                    </span>

                    <span
                      aria-hidden="true"
                      className={`w-5 h-5 rounded-full inline-flex items-center justify-center transition-all duration-200 mt-0.5 ${
                        active
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary scale-100'
                          : 'border border-light-border dark:border-white/20 bg-transparent scale-95'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" strokeWidth={3} aria-hidden="true" />}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1 mt-3">
                    <p className="font-headline text-[14.5px] sm:text-[15.5px] font-semibold leading-[1.2] tracking-[-0.01em] text-light-text dark:text-dark-text">
                      {g.title}
                    </p>
                    <p className="text-[11.5px] sm:text-[12px] text-light-text-secondary dark:text-dark-text-secondary leading-[1.35]">
                      {g.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* DYNAMIC GOAL-SPECIFIC PREFERENCES */}
          <div className="rounded-[20px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-2.5 sm:p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] sm:text-label-sm font-semibold text-light-text dark:text-dark-text">
                {hasGoalSelected ? prefConfig.heading : 'Personalize Your Approach'}
              </span>
              {!hasGoalSelected && (
                <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Select a goal above
                </span>
              )}
            </div>

            {hasGoalSelected ? (
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                {prefConfig.options.map((opt) => {
                  const active = activePrefRate === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectPreference(opt.id)}
                      className={`min-h-[46px] px-1.5 sm:px-2 py-1.5 rounded-xl border flex flex-col items-center justify-center text-center transition-all duration-150 active:scale-[0.98] ${
                        active
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text dark:text-dark-text hover:border-light-primary/45 dark:hover:border-dark-primary/45'
                      }`}
                    >
                      <span className="text-[10.5px] sm:text-[11.5px] font-semibold leading-tight text-balance">
                        {opt.label}
                      </span>
                      {opt.sub && (
                        <span
                          className={`text-[10px] tabular-nums mt-0.5 leading-none ${
                            active ? 'opacity-90' : 'text-light-text-secondary dark:text-dark-text-secondary'
                          }`}
                        >
                          {opt.sub}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="min-h-[46px] rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-dashed border-light-border dark:border-dark-border px-3 flex items-center justify-center text-center">
                <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary">
                  Tap any fitness goal card to unlock tailored pace &amp; approach options.
                </p>
              </div>
            )}

            {!preferenceValidation.suitable && preferenceValidation.reason && (
              <div className="rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-warning/50 dark:border-dark-warning/50 px-2.5 py-2 flex items-center justify-between gap-2">
                <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary leading-snug">
                  {preferenceValidation.reason}
                </p>
                {preferenceValidation.recommendedGoal && preferenceValidation.recommendedRate && (
                  <button
                    type="button"
                    onClick={() => {
                      const recGoal = preferenceValidation.recommendedGoal!;
                      const recRate = preferenceValidation.recommendedRate!;
                      updateOnboardingDraft({
                        goal: recGoal,
                        goalConfirmed: true,
                        progressRate: recRate,
                        goalPreferences: {
                          ...(onboardingDraft.goalPreferences || {}),
                          [recGoal]: recRate,
                        },
                      });
                    }}
                    className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-[11px] font-semibold whitespace-nowrap"
                  >
                    Use safer option
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 2 OF 10: AGE
  if (currentView === 'onboarding_age' || currentView === 'onboarding_about_you' || currentView === 'onboarding_your_body') {
    const handleNext = () => {
      if (onboardingDraft.ageYears < 13 || onboardingDraft.ageYears > 100) {
        showToast('Please select an age between 13 and 100 years.', 'error');
        return;
      }
      updateOnboardingDraft({ currentStep: 'onboarding_sex' });
      setCurrentView('onboarding_sex');
    };

    return (
      <OnboardingShell
        stepIndex={2}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_goal' });
          setCurrentView('onboarding_goal');
        }}
        footer={
          <button
            type="button"
            onClick={handleNext}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
            How old are you?
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Age helps personalize your daily energy targets accurately.
          </p>
        </div>

        <div className="flex-1 flex flex-col justify-center pb-12 sm:pb-16 gap-5">
          <div className="rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col items-center gap-5">
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() =>
                  updateOnboardingDraft({ ageYears: Math.max(13, onboardingDraft.ageYears - 1) })
                }
                disabled={onboardingDraft.ageYears <= 13}
                aria-label="Decrease age"
                className="w-12 h-12 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95 disabled:opacity-35"
              >
                <Icon name="remove" className="text-[22px]" />
              </button>

              <div className="text-center min-w-[110px]">
                <input
                  type="number"
                  inputMode="numeric"
                  min={13}
                  max={100}
                  value={onboardingDraft.ageYears}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateOnboardingDraft({ ageYears: Math.max(13, Math.min(100, Math.round(val))) });
                    }
                  }}
                  aria-label="Age in years"
                  className="w-24 bg-transparent text-center font-display text-[48px] leading-none font-bold tabular-nums focus:outline-none"
                />
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1">
                  years
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  updateOnboardingDraft({ ageYears: Math.min(100, onboardingDraft.ageYears + 1) })
                }
                disabled={onboardingDraft.ageYears >= 100}
                aria-label="Increase age"
                className="w-12 h-12 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95 disabled:opacity-35"
              >
                <Icon name="add" className="text-[22px]" />
              </button>
            </div>

            <div className="w-full flex flex-col gap-1.5">
              <input
                type="range"
                min={13}
                max={90}
                value={Math.min(90, onboardingDraft.ageYears)}
                onChange={(e) => updateOnboardingDraft({ ageYears: Number(e.target.value) })}
                className="w-full calotrix-slider bg-light-surface-raised dark:bg-dark-surface-raised"
              />
              <div className="flex justify-between text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                <span>13</span>
                <span>90+</span>
              </div>
            </div>
          </div>

          {onboardingDraft.ageYears < 18 && (
            <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-warning/50 dark:border-dark-warning/50 p-3.5 flex items-start gap-2.5">
              <Icon name="shield" className="text-[18px] text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Under-18 protection active: daily targets stay at balanced maintenance to support healthy growth.
              </p>
            </div>
          )}
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 3 OF 10: SEX FOR METABOLIC ESTIMATE
  if (currentView === 'onboarding_sex') {
    const selectedSex: 'male' | 'female' =
      onboardingDraft.sex === 'female' ? 'female' : 'male';
    const sexOptions: Array<{ id: 'male' | 'female'; label: string; sub: string; icon: string }> = [
      { id: 'male', label: 'Male', sub: 'Standard male metabolic profile', icon: 'male' },
      { id: 'female', label: 'Female', sub: 'Standard female metabolic profile', icon: 'female' },
    ];

    return (
      <OnboardingShell
        stepIndex={3}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_age' });
          setCurrentView('onboarding_age');
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({ sex: selectedSex, currentStep: 'onboarding_height' });
              setCurrentView('onboarding_height');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
            Which metabolic estimate should we use?
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Used strictly to estimate resting calorie needs.
          </p>
        </div>

        <div className="flex-1 flex flex-col justify-center pb-12 sm:pb-16 gap-3">
          {sexOptions.map((option) => {
            const active = selectedSex === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => updateOnboardingDraft({ sex: option.id })}
                className={`p-4 rounded-[22px] border text-left flex items-center gap-3.5 transition-all duration-150 active:scale-[0.99] ${
                  active
                    ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                    : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                }`}
              >
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised text-light-text dark:text-dark-text'
                  }`}
                >
                  <Icon name={option.icon} className="text-[22px]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-headline text-title-md">{option.label}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    {option.sub}
                  </p>
                </div>
                {active && (
                  <Icon
                    name="check_circle"
                    filled
                    className="text-[20px] text-light-primary-text dark:text-dark-primary-text shrink-0"
                  />
                )}
              </button>
            );
          })}
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 4 OF 10: HEIGHT
  if (currentView === 'onboarding_height') {
    const totalInches = imperialHeight.feet * 12 + imperialHeight.inches;

    return (
      <OnboardingShell
        stepIndex={4}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_sex' });
          setCurrentView('onboarding_sex');
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({ currentStep: 'onboarding_weight' });
              setCurrentView('onboarding_weight');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              How tall are you?
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Slide or tap to adjust your height.
            </p>
          </div>
          <div className="inline-flex p-0.5 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shrink-0">
            {(['metric', 'imperial'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => updateOnboardingDraft({ units: u })}
                className={`px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold transition-colors ${
                  onboardingDraft.units === u
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                {u === 'metric' ? 'CM' : 'FT·IN'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 flex flex-col justify-center pb-12 sm:pb-16">
          <div className="rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col items-center gap-6">
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() =>
                  updateOnboardingDraft({ heightCm: Math.max(120, onboardingDraft.heightCm - 1) })
                }
                aria-label="Decrease height"
                className="w-12 h-12 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95"
              >
                <Icon name="remove" className="text-[22px]" />
              </button>

              <div className="text-center min-w-[140px]">
                <p className="font-display text-[44px] leading-none font-bold tabular-nums">
                  {onboardingDraft.units === 'metric'
                    ? onboardingDraft.heightCm
                    : `${imperialHeight.feet}' ${imperialHeight.inches}"`}
                </p>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1.5">
                  {onboardingDraft.units === 'metric'
                    ? `centimeters (${imperialHeight.feet}'${imperialHeight.inches}")`
                    : `feet & inches (${onboardingDraft.heightCm} cm)`}
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  updateOnboardingDraft({ heightCm: Math.min(230, onboardingDraft.heightCm + 1) })
                }
                aria-label="Increase height"
                className="w-12 h-12 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95"
              >
                <Icon name="add" className="text-[22px]" />
              </button>
            </div>

            {onboardingDraft.units === 'metric' ? (
              <div className="w-full flex flex-col gap-1.5">
                <input
                  type="range"
                  min={120}
                  max={230}
                  value={onboardingDraft.heightCm}
                  onChange={(e) => updateOnboardingDraft({ heightCm: Number(e.target.value) })}
                  className="w-full calotrix-slider bg-light-surface-raised dark:bg-dark-surface-raised"
                />
                <div className="flex justify-between text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  <span>120 cm</span>
                  <span>230 cm</span>
                </div>
              </div>
            ) : (
              <div className="w-full flex flex-col gap-1.5">
                <input
                  type="range"
                  min={48}
                  max={90}
                  value={Math.max(48, Math.min(90, totalInches))}
                  onChange={(e) => {
                    const inches = Number(e.target.value);
                    updateOnboardingDraft({
                      heightCm: feetInchesToCm(Math.floor(inches / 12), inches % 12),
                    });
                  }}
                  className="w-full calotrix-slider bg-light-surface-raised dark:bg-dark-surface-raised"
                />
                <div className="flex justify-between text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  <span>4&apos; 0&quot;</span>
                  <span>7&apos; 6&quot;</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 5 OF 9: CURRENT WEIGHT (+ OPTIONAL BODY FAT)
  if (currentView === 'onboarding_weight' || currentView === 'onboarding_body_fat') {
    const stepDisplay = onboardingDraft.units === 'metric' ? onboardingDraft.weightKg : Math.round(weightLbs);
    const bfPresets = [12, 18, 24, 30, 36];

    return (
      <OnboardingShell
        stepIndex={5}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_height' });
          setCurrentView('onboarding_height');
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({
                metricsEntered: true,
                bodyFatPct: bodyFatTouched ? bodyFatVal : undefined,
                currentStep: 'onboarding_activity',
              });
              setCurrentView('onboarding_activity');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              What&apos;s your current weight?
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              You can track progress and update this anytime.
            </p>
          </div>
          <div className="inline-flex p-0.5 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shrink-0">
            {(['metric', 'imperial'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => updateOnboardingDraft({ units: u })}
                className={`px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold transition-colors ${
                  onboardingDraft.units === u
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                {u === 'metric' ? 'KG' : 'LB'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 flex flex-col justify-center pb-12 sm:pb-16 gap-3">
          <div className="rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col items-center gap-5">
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() =>
                  onboardingDraft.units === 'metric'
                    ? updateOnboardingDraft({
                        weightKg: Math.max(35, Number((onboardingDraft.weightKg - 0.5).toFixed(1))),
                      })
                    : updateOnboardingDraft({
                        weightKg: Math.max(35, lbsToKg(Math.round(weightLbs) - 1)),
                      })
                }
                aria-label="Decrease weight"
                className="w-12 h-12 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95"
              >
                <Icon name="remove" className="text-[22px]" />
              </button>

              <div className="text-center min-w-[140px]">
                <p className="font-display text-[44px] leading-none font-bold tabular-nums">
                  {stepDisplay}
                </p>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1.5">
                  {onboardingDraft.units === 'metric'
                    ? `kilograms (${Math.round(weightLbs)} lb)`
                    : `pounds (${onboardingDraft.weightKg} kg)`}
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  onboardingDraft.units === 'metric'
                    ? updateOnboardingDraft({
                        weightKg: Math.min(200, Number((onboardingDraft.weightKg + 0.5).toFixed(1))),
                      })
                    : updateOnboardingDraft({
                        weightKg: Math.min(250, lbsToKg(Math.round(weightLbs) + 1)),
                      })
                }
                aria-label="Increase weight"
                className="w-12 h-12 rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95"
              >
                <Icon name="add" className="text-[22px]" />
              </button>
            </div>

            {onboardingDraft.units === 'metric' ? (
              <div className="w-full flex flex-col gap-1.5">
                <input
                  type="range"
                  min={35}
                  max={200}
                  step={0.5}
                  value={onboardingDraft.weightKg}
                  onChange={(e) => updateOnboardingDraft({ weightKg: Number(e.target.value) })}
                  className="w-full calotrix-slider bg-light-surface-raised dark:bg-dark-surface-raised"
                />
                <div className="flex justify-between text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  <span>35 kg</span>
                  <span>200 kg</span>
                </div>
              </div>
            ) : (
              <div className="w-full flex flex-col gap-1.5">
                <input
                  type="range"
                  min={80}
                  max={440}
                  step={1}
                  value={Math.max(80, Math.min(440, Math.round(weightLbs)))}
                  onChange={(e) =>
                    updateOnboardingDraft({
                      weightKg: Math.max(35, Math.min(250, lbsToKg(Number(e.target.value)))),
                    })
                  }
                  className="w-full calotrix-slider bg-light-surface-raised dark:bg-dark-surface-raised"
                />
                <div className="flex justify-between text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  <span>80 lb</span>
                  <span>440 lb</span>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-[20px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-[13px] font-semibold text-light-text dark:text-dark-text">
                  Body fat %
                </span>
                <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Optional
                </span>
              </div>

              <button
                type="button"
                aria-pressed={!bodyFatTouched}
                onClick={() => {
                  setBodyFatTouched(false);
                  updateOnboardingDraft({ bodyFatPct: undefined });
                }}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  !bodyFatTouched
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text dark:hover:text-dark-text'
                }`}
              >
                Weight only
              </button>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {bfPresets.map((pct) => {
                const active = bodyFatTouched && bodyFatVal === pct;
                return (
                  <button
                    key={pct}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (active) {
                        setBodyFatTouched(false);
                        updateOnboardingDraft({ bodyFatPct: undefined });
                      } else {
                        setBodyFatTouched(true);
                        setBodyFatVal(pct);
                        updateOnboardingDraft({ bodyFatPct: pct });
                      }
                    }}
                    className={`min-h-[36px] rounded-xl border text-[12px] font-semibold tabular-nums transition-colors ${
                      active
                        ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text dark:text-dark-text'
                    }`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>

            {bodyFatTouched && (
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11.5px] text-light-text-secondary dark:text-dark-text-secondary">
                  Fine-tune estimate
                </span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.max(4, Number((bodyFatVal - 1).toFixed(1)));
                      setBodyFatVal(next);
                      updateOnboardingDraft({ bodyFatPct: next });
                    }}
                    aria-label="Decrease body fat percentage"
                    className="w-7 h-7 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95"
                  >
                    <Icon name="remove" className="text-[15px]" />
                  </button>
                  <span className="min-w-[38px] text-center text-[13px] font-bold tabular-nums">
                    {bodyFatVal}%
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.min(60, Number((bodyFatVal + 1).toFixed(1)));
                      setBodyFatVal(next);
                      updateOnboardingDraft({ bodyFatPct: next });
                    }}
                    aria-label="Increase body fat percentage"
                    className="w-7 h-7 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center active:scale-95"
                  >
                    <Icon name="add" className="text-[15px]" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 6 OF 9: DAILY ACTIVITY (ONLY ACTIVITY CARDS)
  if (currentView === 'onboarding_activity') {
    const levels: ActivityLevel[] = [
      'sedentary',
      'lightly_active',
      'moderately_active',
      'very_active',
      'extremely_active',
    ];

    return (
      <OnboardingShell
        stepIndex={6}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_weight' });
          setCurrentView('onboarding_weight');
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({ currentStep: 'onboarding_training' });
              setCurrentView('onboarding_training');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[24px] sm:text-[26px] leading-[1.16] font-bold text-balance">
              How active are you throughout the day?
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Consider your daily lifestyle, steps, and structured exercise together.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {levels.map((lvl) => {
              const meta = ACTIVITY_LEVEL_META[lvl];
              const ui = ACTIVITY_UI[lvl];
              const active = onboardingDraft.activityLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => updateOnboardingDraft({ activityLevel: lvl })}
                  className={`px-3.5 py-2.5 rounded-[20px] border text-left flex items-center gap-3 transition-all duration-150 active:scale-[0.99] ${
                    active
                      ? 'bg-light-surface dark:bg-dark-surface border-light-primary dark:border-dark-primary'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised text-light-text dark:text-dark-text'
                    }`}
                  >
                    <Icon name={ui.icon} className="text-[20px]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-headline text-[15px] font-semibold leading-tight">{meta.label}</p>
                    <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary leading-snug mt-0.5 truncate">
                      {ui.desc}
                    </p>
                  </div>
                  {active && (
                    <Icon
                      name="check_circle"
                      filled
                      className="text-[20px] text-light-primary-text dark:text-dark-primary-text shrink-0"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 7 OF 9: TRAINING HABITS
  if (currentView === 'onboarding_training') {
    return (
      <OnboardingShell
        stepIndex={7}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_activity' });
          setCurrentView('onboarding_activity');
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({ currentStep: 'onboarding_movement' });
              setCurrentView('onboarding_movement');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              Tell us about your training.
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Helps shape workout recovery and daily nutrition balance.
            </p>
          </div>

          <section className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-headline text-title-md">Workouts per week</span>
              <span className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums">
                {onboardingDraft.workoutsPerWeek} {onboardingDraft.workoutsPerWeek === 1 ? 'day' : 'days'}
              </span>
            </div>
            <div className="grid grid-cols-8 gap-1.5">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => updateOnboardingDraft({ workoutsPerWeek: d })}
                  className={`min-h-[44px] rounded-xl border font-headline text-label-md tabular-nums active:scale-95 transition-all duration-150 ${
                    onboardingDraft.workoutsPerWeek === d
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-bold'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <span className="font-headline text-title-md">Primary training style</span>
            <div className="grid grid-cols-2 gap-2">
              {TRAINING_STYLES.map((tt) => {
                const active = onboardingDraft.trainingType === tt.id;
                return (
                  <button
                    key={tt.id}
                    type="button"
                    onClick={() => updateOnboardingDraft({ trainingType: tt.id })}
                    className={`min-h-[48px] px-3.5 rounded-2xl border flex items-center gap-2.5 text-left transition-all duration-150 active:scale-[0.98] ${
                      active
                        ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                    }`}
                  >
                    <Icon name={tt.icon} className="text-[19px] shrink-0" />
                    <span className="text-label-md font-semibold leading-tight">{tt.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-title-md">Workout experience level</span>
              <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
                {EXPERIENCE_PROGRAMMING_PROFILES[onboardingDraft.experienceLevel || 'beginner'].label}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(['beginner', 'intermediate', 'advanced', 'custom'] as WorkoutExperienceLevel[]).map(
                (lvl) => {
                  const active = (onboardingDraft.experienceLevel || 'beginner') === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => updateOnboardingDraft({ experienceLevel: lvl })}
                      className={`min-h-[44px] px-2 rounded-xl border text-label-sm font-semibold capitalize transition-all duration-150 ${
                        active
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                      }`}
                    >
                      {EXPERIENCE_PROGRAMMING_PROFILES[lvl].label}
                    </button>
                  );
                }
              )}
            </div>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              {EXPERIENCE_PROGRAMMING_PROFILES[onboardingDraft.experienceLevel || 'beginner'].summary}
            </p>
          </section>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 8 OF 9: WORKOUT DURATION & DAILY STEPS
  if (currentView === 'onboarding_movement') {
    return (
      <OnboardingShell
        stepIndex={8}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_training' });
          setCurrentView('onboarding_training');
        }}
        footer={
          <button
            type="button"
            onClick={() => {
              updateOnboardingDraft({ currentStep: 'onboarding_review' });
              setCurrentView('onboarding_review');
            }}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md active:scale-[0.98] transition-transform duration-150"
          >
            Continue
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              How much do you move?
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Tell us your typical session duration and everyday steps.
            </p>
          </div>

          <section className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-headline text-title-md">Average workout duration</span>
              <span className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums">
                {onboardingDraft.workoutDurationMin} min
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {DURATION_PRESETS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => updateOnboardingDraft({ workoutDurationMin: mins })}
                  className={`min-h-[44px] rounded-xl border text-label-md font-semibold tabular-nums active:scale-95 transition-all duration-150 ${
                    onboardingDraft.workoutDurationMin === mins
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                  }`}
                >
                  {mins} min
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-[22px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-headline text-title-md">
                Daily steps <span className="text-label-sm font-normal text-light-text-secondary dark:text-dark-text-secondary">(optional)</span>
              </span>
              <button
                type="button"
                onClick={() => updateOnboardingDraft({ dailyStepsAvg: undefined })}
                className={`text-label-sm font-semibold px-2.5 py-1 rounded-lg ${
                  onboardingDraft.dailyStepsAvg === undefined
                    ? 'text-light-primary-text dark:text-dark-primary-text bg-light-surface-raised dark:bg-dark-surface-raised'
                    : 'text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                Skip
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {STEP_PRESETS.map((preset) => {
                const active = onboardingDraft.dailyStepsAvg === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => updateOnboardingDraft({ dailyStepsAvg: preset.value })}
                    className={`min-h-[44px] rounded-xl border text-label-md font-semibold tabular-nums active:scale-95 transition-all duration-150 ${
                      active
                        ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 9 OF 9: REVIEW (+ CALCULATION ANIMATION)
  if (currentView === 'onboarding_review') {
    if (isCalculating) {
      return (
        <OnboardingShell stepIndex={9} totalSteps={TOTAL_SELF_STEPS}>
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-6">
            <div className="w-20 h-20 rounded-full border-4 border-light-surface-raised dark:border-dark-surface-raised border-t-light-primary dark:border-t-dark-primary animate-spin" />
            <div className="flex flex-col gap-1.5 max-w-xs">
              <h1 className="font-display text-headline-lg">Calculating your plan</h1>
              <p className="text-body-md text-light-primary-text dark:text-dark-primary-text font-medium">
                {CALCULATION_STAGES[calcStageIdx]}
              </p>
            </div>
            <div className="w-full max-w-xs flex flex-col gap-2 text-left">
              {CALCULATION_STAGES.map((stage, idx) => (
                <div
                  key={stage}
                  className={`flex items-center gap-2.5 text-label-md transition-opacity ${
                    idx <= calcStageIdx ? 'opacity-100' : 'opacity-35'
                  }`}
                >
                  <Icon
                    name={idx < calcStageIdx ? 'check_circle' : 'radio_button_checked'}
                    filled={idx < calcStageIdx}
                    className={`text-[18px] ${
                      idx <= calcStageIdx
                        ? 'text-light-primary-text dark:text-dark-primary-text'
                        : 'text-light-text-secondary dark:text-dark-text-secondary'
                    }`}
                  />
                  <span>{stage}</span>
                </div>
              ))}
            </div>
          </div>
        </OnboardingShell>
      );
    }

    const goalMeta = FITNESS_GOAL_META[onboardingDraft.goal] || FITNESS_GOAL_META.lose_fat;
    const actMeta = ACTIVITY_LEVEL_META[onboardingDraft.activityLevel] || ACTIVITY_LEVEL_META.moderately_active;

    return (
      <OnboardingShell
        stepIndex={9}
        totalSteps={TOTAL_SELF_STEPS}
        onBack={() => {
          updateOnboardingDraft({ currentStep: 'onboarding_movement' });
          setCurrentView('onboarding_movement');
        }}
        footer={
          <button
            type="button"
            onClick={() => setIsCalculating(true)}
            className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform duration-150"
          >
            <span>Calculate My Plan</span>
            <Icon name="arrow_forward" className="text-[20px]" />
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-[26px] leading-[1.16] font-bold text-balance">
              Does everything look right?
            </h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Tap any card below if you want to make a quick edit.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('onboarding_age')}
              className="w-full rounded-[20px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 py-3 text-left flex items-center justify-between gap-3 active:scale-[0.99]"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text">
                  Personal details
                </p>
                <p className="font-headline text-[15px] font-semibold tabular-nums truncate mt-0.5">
                  {onboardingDraft.ageYears} yrs ·{' '}
                  {onboardingDraft.sex === 'other'
                    ? 'Midpoint estimate'
                    : onboardingDraft.sex === 'male'
                      ? 'Male'
                      : 'Female'}{' '}
                  ·{' '}
                  {onboardingDraft.units === 'metric'
                    ? `${onboardingDraft.heightCm} cm · ${onboardingDraft.weightKg} kg`
                    : `${imperialHeight.feet}'${imperialHeight.inches}" · ${Math.round(weightLbs)} lb`}
                  {onboardingDraft.bodyFatPct ? ` · ${onboardingDraft.bodyFatPct}% BF` : ''}
                </p>
              </div>
              <Icon name="edit" className="text-[18px] text-light-text-secondary dark:text-dark-text-secondary shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setCurrentView('onboarding_goal')}
              className="w-full rounded-[20px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 py-3 text-left flex items-center justify-between gap-3 active:scale-[0.99]"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text">
                  Fitness goal
                </p>
                <p className="font-headline text-[15px] font-semibold truncate mt-0.5">
                  {goalMeta.label}
                  {onboardingDraft.ageYears >= 18 && getGoalPreferenceLabel(onboardingDraft.goal, onboardingDraft.progressRate)
                    ? ` · ${getGoalPreferenceLabel(onboardingDraft.goal, onboardingDraft.progressRate)}`
                    : ''}
                </p>
              </div>
              <Icon name="edit" className="text-[18px] text-light-text-secondary dark:text-dark-text-secondary shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setCurrentView('onboarding_activity')}
              className="w-full rounded-[20px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 py-3 text-left flex items-center justify-between gap-3 active:scale-[0.99]"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text">
                  Daily activity
                </p>
                <p className="font-headline text-[15px] font-semibold truncate mt-0.5">
                  {actMeta.label}
                </p>
              </div>
              <Icon name="edit" className="text-[18px] text-light-text-secondary dark:text-dark-text-secondary shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setCurrentView('onboarding_training')}
              className="w-full rounded-[20px] bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 py-3 text-left flex items-center justify-between gap-3 active:scale-[0.99]"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text">
                  Training habits
                </p>
                <p className="font-headline text-[15px] font-semibold tabular-nums truncate mt-0.5">
                  {onboardingDraft.workoutsPerWeek}×/week · {onboardingDraft.workoutDurationMin} min ·{' '}
                  <span>{getTrainingStyleLabel(onboardingDraft.trainingType)}</span>
                  {onboardingDraft.dailyStepsAvg ? ` · ${onboardingDraft.dailyStepsAvg.toLocaleString()} steps` : ''}
                </p>
              </div>
              <Icon name="edit" className="text-[18px] text-light-text-secondary dark:text-dark-text-secondary shrink-0" />
            </button>
          </div>
        </div>
      </OnboardingShell>
    );
  }

  // SCREEN 12: PERSONALIZED NUTRITION RESULTS
  const plan =
    (onboardingDraft.calculatedPlan?.calculationVersion === CALCULATION_VERSION
      ? onboardingDraft.calculatedPlan
      : null) ||
    calculateNutritionPlan({
      ageYears: onboardingDraft.ageYears,
      sex: onboardingDraft.sex,
      heightCm: onboardingDraft.heightCm,
      weightKg: onboardingDraft.weightKg,
      bodyFatPct: onboardingDraft.bodyFatPct,
      goal: onboardingDraft.goal,
      progressRate: onboardingDraft.progressRate,
      activityLevel: onboardingDraft.activityLevel,
      dailyStepsAvg: onboardingDraft.dailyStepsAvg,
      workoutsPerWeek: onboardingDraft.workoutsPerWeek,
      workoutDurationMin: onboardingDraft.workoutDurationMin,
      trainingType: onboardingDraft.trainingType,
    });

  const minAllowedCalories = plan.isUnderweight
    ? Math.max(plan.calorieFloorApplied, Math.round(plan.tdee / 10) * 10)
    : plan.calorieFloorApplied;
  const maxAllowedCalories = Math.max(6500, plan.calorieTarget + 500);

  const targetCalories = Math.max(
    minAllowedCalories,
    Math.round(onboardingDraft.customTargets?.calorieTarget ?? plan.calorieTarget)
  );
  const targetProtein = Math.max(
    30,
    Math.round(onboardingDraft.customTargets?.proteinTarget ?? plan.proteinTarget)
  );
  const targetCarbs = Math.max(
    30,
    Math.round(onboardingDraft.customTargets?.carbsTarget ?? plan.carbsTarget)
  );
  const targetFat = Math.max(
    20,
    Math.round(onboardingDraft.customTargets?.fatTarget ?? plan.fatTarget)
  );

  const totalMacroKcal = targetProtein * 4 + targetCarbs * 4 + targetFat * 9;
  const pPct = Math.round(((targetProtein * 4) / Math.max(1, totalMacroKcal)) * 100);
  const fPct = Math.round(((targetFat * 9) / Math.max(1, totalMacroKcal)) * 100);
  const cPct = Math.max(0, 100 - pPct - fPct);

  const updateTarget = (key: 'calorieTarget' | 'proteinTarget' | 'carbsTarget' | 'fatTarget', nextVal: number) => {
    updateOnboardingDraft({
      customTargets: {
        ...onboardingDraft.customTargets,
        [key]: nextVal,
      },
    });
  };

  return (
    <OnboardingShell
      onBack={() => {
        updateOnboardingDraft({ currentStep: 'onboarding_review' });
        setCurrentView('onboarding_review');
      }}
      rightSlot={
        <button
          type="button"
          onClick={() => setAdjustSheetOpen(true)}
          className="min-h-[36px] px-3 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-semibold inline-flex items-center gap-1"
        >
          <Icon name="tune" className="text-[16px]" />
          <span>Adjust</span>
        </button>
      }
      footer={
        <button
          type="button"
          disabled={savingToAccount}
          onClick={async () => {
            updateOnboardingDraft({
              calculatedPlan: plan,
              currentStep: 'auth_account',
            });
            if (firebaseUser && !emailVerificationPending && profile?.dpdpConsentAt) {
              setSavingToAccount(true);
              try {
                await completeSelfOnboarding();
              } finally {
                setSavingToAccount(false);
              }
            } else {
              setCurrentView('auth_account');
            }
          }}
          className="w-full min-h-[50px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-60 active:scale-[0.98] transition-transform duration-150"
        >
          {firebaseUser && !emailVerificationPending && profile?.dpdpConsentAt
            ? savingToAccount
              ? 'Saving your targets...'
              : 'Save & Go to Dashboard'
            : 'Continue to Create Account'}
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-[24px] sm:text-[26px] leading-[1.16] font-bold text-balance">
            Your nutrition plan is ready
          </h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            {plan.isMinor
              ? 'Balanced maintenance targets to support healthy growth.'
              : plan.expectedWeeklyPaceLabel}
          </p>
        </div>

        {/* Hero Target Card */}
        <section className="rounded-[24px] bg-light-surface dark:bg-dark-surface border border-light-primary/60 dark:border-dark-primary/60 p-4 flex flex-col gap-3.5">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
                Recommended daily calories
              </p>
              <p className="font-display text-[36px] leading-none font-bold tabular-nums mt-1">
                {targetCalories.toLocaleString()}{' '}
                <span className="text-label-md font-normal text-light-text-secondary dark:text-dark-text-secondary">
                  kcal
                </span>
              </p>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Maintenance
              </p>
              <p className="font-headline text-title-md font-semibold">
                {plan.tdee.toLocaleString()} kcal
              </p>
              {targetCalories !== plan.tdee && (() => {
                const delta = targetCalories - plan.tdee;
                const isMinus = delta < 0;
                return (
                  <p className="text-[11.5px] font-medium text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                    {isMinus ? '−' : '+'}
                    {Math.abs(delta).toLocaleString()} kcal
                  </p>
                );
              })()}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="w-full h-2 rounded-full overflow-hidden flex bg-light-surface-raised dark:bg-dark-surface-raised">
              <div className="bg-light-protein dark:bg-dark-protein h-full" style={{ width: `${pPct}%` }} />
              <div className="bg-light-carbs dark:bg-dark-carbs h-full" style={{ width: `${cPct}%` }} />
              <div className="bg-light-fat dark:bg-dark-fat h-full" style={{ width: `${fPct}%` }} />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 text-center">
                <p className="text-[11px] text-light-protein dark:text-dark-protein font-semibold">
                  Protein
                </p>
                <p className="font-display text-[18px] font-bold tabular-nums mt-0.5">{targetProtein} g</p>
              </div>
              <div className="rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 text-center">
                <p className="text-[11px] text-light-carbs dark:text-dark-carbs font-semibold">
                  Carbs
                </p>
                <p className="font-display text-[18px] font-bold tabular-nums mt-0.5">{targetCarbs} g</p>
              </div>
              <div className="rounded-2xl bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 text-center">
                <p className="text-[11px] text-light-fat dark:text-dark-fat font-semibold">
                  Fat
                </p>
                <p className="font-display text-[18px] font-bold tabular-nums mt-0.5">{targetFat} g</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-light-border dark:border-dark-border">
            <div className="rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised px-3 py-2 flex items-center justify-between">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Fiber
              </span>
              <span className="font-headline text-label-md font-bold tabular-nums">{plan.fiberTargetG} g</span>
            </div>
            <div className="rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised px-3 py-2 flex items-center justify-between">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Hydration
              </span>
              <span className="font-headline text-label-md font-bold tabular-nums">{plan.hydrationLiters} L</span>
            </div>
          </div>
        </section>

        {(plan.safetyNote || plan.sexAdjustmentNote) && (
          <div className="rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-warning/60 dark:border-dark-warning/60 p-3 flex items-start gap-2">
            <Icon name="shield" className="text-[18px] text-light-warning dark:text-dark-warning shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              {plan.safetyNote && (
                <p className="text-[12px] text-light-text-secondary dark:text-dark-text-secondary leading-snug">
                  {plan.safetyNote}
                </p>
              )}
              {plan.sexAdjustmentNote && (
                <p className="text-[11.5px] text-light-text-secondary dark:text-dark-text-secondary leading-snug">
                  {plan.sexAdjustmentNote}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Sheet for Adjusting Targets */}
      {adjustSheetOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center p-4"
          onClick={() => setAdjustSheetOpen(false)}
        >
          <div
            className="w-full max-w-[460px] rounded-3xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">Adjust daily targets</h2>
              <button
                type="button"
                onClick={() => updateOnboardingDraft({ customTargets: null })}
                className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
              >
                Reset
              </button>
            </div>
            {(
              [
                { key: 'calorieTarget' as const, label: 'Calories', val: targetCalories, unit: 'kcal', step: 50, min: minAllowedCalories, max: maxAllowedCalories },
                { key: 'proteinTarget' as const, label: 'Protein', val: targetProtein, unit: 'g', step: 5, min: 30, max: 350 },
                { key: 'carbsTarget' as const, label: 'Carbs', val: targetCarbs, unit: 'g', step: 5, min: 30, max: 600 },
                { key: 'fatTarget' as const, label: 'Fat', val: targetFat, unit: 'g', step: 5, min: 20, max: 200 },
              ] as const
            ).map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-2">
                <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">{row.label}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateTarget(row.key, Math.max(row.min, row.val - row.step))}
                    className="w-10 h-10 rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center"
                  >
                    <Icon name="remove" className="text-[18px]" />
                  </button>
                  <span className="w-20 text-center font-headline text-title-md tabular-nums">
                    {row.val} {row.unit}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateTarget(row.key, Math.min(row.max, row.val + row.step))}
                    className="w-10 h-10 rounded-xl bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center"
                  >
                    <Icon name="add" className="text-[18px]" />
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setAdjustSheetOpen(false)}
              className="w-full min-h-[48px] rounded-2xl bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md mt-1"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </OnboardingShell>
  );
};
