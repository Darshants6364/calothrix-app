import React, { useMemo } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { createMealLog, getWaterLogStats, setWaterMlLog, updateMealLogStatus } from '../../services/firestoreService.ts';
import { MealLog, MealSlot } from '../../types/calotrix.ts';
import { formatReadableDate, todayDateIso } from '../../utils/image.ts';
import { Avatar, CalotrixLogo, ClientBottomNav, Icon, NotificationBellButton } from '../shared/CommonUI.tsx';
import { QUICK_WATER_SIP_ML, WaterGlassIcon } from './WaterView.tsx';

export const ClientHome: React.FC = () => {
  const {
    profile,
    firebaseUser,
    selectedDate,
    mealLogs,
    mealSlotConfigs,
    waterLogs,
    activeWorkoutPlan,
    dietPlans,
    clientLinks,
    chatThreads,
    setSelectedMealSlot,
    setCurrentView,
    showToast,
  } = useApp();

  const today = selectedDate || todayDateIso();
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const dayLogs = useMemo(
    () => mealLogs.filter((m) => m.logDate === today && m.status !== 'planned'),
    [mealLogs, today]
  );

  const totals = useMemo(
    () =>
      dayLogs.reduce(
        (acc, m) => ({
          calories: acc.calories + m.calories,
          protein: acc.protein + m.protein,
          carbs: acc.carbs + m.carbs,
          fat: acc.fat + m.fat,
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      ),
    [dayLogs]
  );

  const calTarget = profile?.calorieTarget || 2200;
  const calLeft = Math.max(0, calTarget - totals.calories);
  const progressPct = Math.min(1, totals.calories / Math.max(1, calTarget));
  const circumference = 314.16;
  const strokeDashoffset = circumference * (1 - progressPct);

  const proteinTarget = profile?.proteinTarget || 140;
  const carbsTarget = profile?.carbsTarget || 250;
  const fatTarget = profile?.fatTarget || 70;

  const todayWaterLog = waterLogs.find((w) => w.logDate === today) || null;
  const { consumedMl: waterConsumedMl, goalMl: waterGoalMl, pct: waterPct } = getWaterLogStats(
    todayWaterLog,
    profile?.waterGoalMl
  );
  const latestThread = chatThreads.find((t) => t.clientId === firebaseUser?.uid);
  const unreadCount = latestThread?.unreadForClient || 0;

  const assignedDiet = dietPlans.find((d) => !d.isTemplate && d.status === 'active');
  const todayDietDay = assignedDiet?.days?.[0];

  const todayWorkoutDay = activeWorkoutPlan?.days?.[0];

  const handleToggleSlot = async (slot: MealSlot) => {
    if (!firebaseUser) return;
    const existing = dayLogs.find((m) => m.mealSlot === slot);
    if (existing) {
      await updateMealLogStatus(existing.id, existing.status === 'eaten' ? 'logged' : 'eaten');
      return;
    }
    const slotMeta = mealSlotConfigs.find((s) => s.id === slot);
    const coachMeal = todayDietDay?.meals.find((m) => m.slot === slot);
    if (coachMeal) {
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: today,
        mealSlot: slot,
        slotLabel: slotMeta?.label,
        mealTime: slotMeta?.timeLabel || coachMeal.timeLabel,
        foodName: coachMeal.summary,
        servingLabel: 'Coach plan',
        quantity: 1,
        calories: coachMeal.calories,
        protein: coachMeal.protein,
        carbs: coachMeal.carbs,
        fat: coachMeal.fat,
        source: 'coach_plan',
        status: 'eaten',
      });
      showToast(`Logged ${slotMeta?.label || slot} from coach plan`, 'success');
    } else {
      setSelectedMealSlot(slot);
      setCurrentView('client_food_search');
    }
  };

  const firstName = (profile?.displayName || 'there').split(' ')[0];

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      {/* Top Header */}
      <header className="px-page-margin pt-gutter-lg pb-gutter-md flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-gutter-sm">
          <CalotrixLogo
            variant="lockup"
            className="h-6 sm:h-7"
            wrapperClassName="px-3 py-2 min-h-[44px]"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCurrentView('client_progress')}
              className="min-h-[36px] px-2.5 py-1.5 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md inline-flex items-center gap-1"
            >
              <Icon
                name="local_fire_department"
                className="text-[18px] text-light-warning dark:text-dark-warning"
                filled
              />
              <span className="tabular-nums">{profile?.streakDays ?? 1}d</span>
            </button>

            <NotificationBellButton settingsView="client_settings" />

            <button
              type="button"
              onClick={() => setCurrentView('client_coach_chat')}
              aria-label="Coach messages"
              className="relative w-10 h-10 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center"
            >
              <Icon name="chat_bubble_outline" className="text-[20px]" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-light-primary dark:bg-dark-primary ring-2 ring-light-surface-raised dark:ring-dark-surface-raised" />
              )}
            </button>

            <button type="button" onClick={() => setCurrentView('client_settings')} aria-label="Profile settings">
              <Avatar name={profile?.displayName || 'User'} photoUrl={profile?.photoUrl} />
            </button>
          </div>
        </div>

        <span className="mt-1 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
          {formatReadableDate(today)}
        </span>

        <h1 className="font-headline text-headline-lg text-balance">
          Good day, {firstName}
        </h1>
      </header>

      <main className="px-page-margin pb-28 flex-1 flex flex-col gap-gutter-md">
        {/* Hero Card: Calorie Ring + Macro Bars */}
        <section
          aria-label="Daily calorie and macro summary"
          className="w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-gutter-lg"
        >
          <div className="flex items-center justify-between gap-gutter-md">
            <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
              <svg className="w-32 h-32 -rotate-90" viewBox="0 0 120 120" aria-hidden="true">
                <circle
                  cx="60"
                  cy="60"
                  r="50"
                  fill="none"
                  strokeWidth="10"
                  className="stroke-light-surface-raised dark:stroke-dark-surface-raised"
                />
                <circle
                  cx="60"
                  cy="60"
                  r="50"
                  fill="none"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  className="stroke-light-primary dark:stroke-dark-primary transition-all duration-300"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-display text-display-lg tabular-nums">{calLeft.toLocaleString()}</span>
                <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  kcal left
                </span>
              </div>
            </div>

            <div className="flex-1 flex flex-col gap-gutter-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Target</span>
                <span className="font-headline text-title-md tabular-nums">{calTarget.toLocaleString()} kcal</span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Eaten</span>
                <span className="font-headline text-title-md tabular-nums">{totals.calories.toLocaleString()} kcal</span>
              </div>
              <div className="pt-gutter-xs border-t border-light-border dark:border-dark-border flex items-center gap-1.5">
                <Icon
                  name={totals.calories <= calTarget + 100 ? 'check_circle' : 'info'}
                  className={`text-[18px] ${
                    totals.calories <= calTarget + 100
                      ? 'text-light-success dark:text-dark-success'
                      : 'text-light-warning dark:text-dark-warning'
                  }`}
                />
                <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  {totals.calories === 0
                    ? 'Ready to log first meal'
                    : totals.calories <= calTarget + 100
                    ? 'On track today'
                    : 'Above target'}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-gutter-sm">
            <div className="flex flex-col gap-1.5">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Protein</span>
              <div className="h-2 w-full rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                <div
                  className="h-full rounded-full bg-light-protein dark:bg-dark-protein transition-all"
                  style={{ width: `${Math.min(100, Math.round((totals.protein / Math.max(1, proteinTarget)) * 100))}%` }}
                />
              </div>
              <span className="text-label-md tabular-nums">
                {totals.protein} / {proteinTarget} g
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Carbs</span>
              <div className="h-2 w-full rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                <div
                  className="h-full rounded-full bg-light-carbs dark:bg-dark-carbs transition-all"
                  style={{ width: `${Math.min(100, Math.round((totals.carbs / Math.max(1, carbsTarget)) * 100))}%` }}
                />
              </div>
              <span className="text-label-md tabular-nums">
                {totals.carbs} / {carbsTarget} g
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Fat</span>
              <div className="h-2 w-full rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                <div
                  className="h-full rounded-full bg-light-fat dark:bg-dark-fat transition-all"
                  style={{ width: `${Math.min(100, Math.round((totals.fat / Math.max(1, fatTarget)) * 100))}%` }}
                />
              </div>
              <span className="text-label-md tabular-nums">
                {totals.fat} / {fatTarget} g
              </span>
            </div>
          </div>

          {profile?.fiberTargetG ? (
            <div className="pt-2 border-t border-light-border dark:border-dark-border flex items-center justify-between text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              <span>Daily fiber target</span>
              <span className="tabular-nums font-semibold text-light-text dark:text-dark-text">
                {profile.fiberTargetG} g
              </span>
            </div>
          ) : null}
        </section>

        {/* Card 2: Today's Workout */}
        <article className="w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-md min-w-0">
            <div className="w-16 h-16 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0">
              <Icon name="fitness_center" className="text-[28px] text-light-primary-text dark:text-dark-primary-text" />
            </div>
            <div className="flex flex-col gap-1 min-w-0">
              <span className="text-label-sm text-light-primary-text dark:text-dark-primary-text uppercase tracking-wider">
                Today&apos;s workout
              </span>
              <h2 className="font-headline text-title-md truncate">
                {todayWorkoutDay?.label || activeWorkoutPlan?.title || 'Upper Push'}
              </h2>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary truncate">
                {todayWorkoutDay
                  ? `${todayWorkoutDay.focus} · ${todayWorkoutDay.durationMin} min`
                  : 'Chest, shoulders, triceps · 45 min'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCurrentView('client_workout_player')}
            className="min-h-[48px] px-gutter-lg py-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md shrink-0"
          >
            Start
          </button>
        </article>

        {/* Card 3: Today's Meals */}
        <section className="w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-md">Today&apos;s meals</h2>
            <button
              type="button"
              onClick={() => setCurrentView(assignedDiet ? 'client_coach_meals' : 'client_nutrition')}
              className="px-2.5 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
            >
              {assignedDiet ? 'Coach plan' : 'View log'}
            </button>
          </header>

          <ul className="flex flex-col divide-y divide-light-border dark:divide-dark-border">
            {mealSlotConfigs.map((slotObj) => {
              const slotLogs: MealLog[] = dayLogs.filter((m) => m.mealSlot === slotObj.id);
              const coachPlanned = todayDietDay?.meals.find((m) => m.slot === slotObj.id);
              const isChecked = slotLogs.length > 0;
              const slotKcal = slotLogs.reduce((s, m) => s + m.calories, 0);
              const summaryText = slotLogs.length
                ? `${slotLogs.map((l) => l.foodName).join(', ')} · ${slotKcal} kcal`
                : coachPlanned
                ? `${coachPlanned.summary} · ${coachPlanned.calories} kcal`
                : 'Tap to log food';

              return (
                <li key={slotObj.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMealSlot(slotObj.id);
                      setCurrentView('client_nutrition');
                    }}
                    className="flex items-center gap-gutter-md min-w-0 text-left flex-1"
                  >
                    <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums w-16 shrink-0">
                      {coachPlanned?.timeLabel || slotObj.timeLabel}
                    </span>
                    <div className="min-w-0">
                      <p className="text-body-md font-medium">{slotObj.label}</p>
                      <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary truncate">
                        {summaryText}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-label={`Log or toggle ${slotObj.label}`}
                    onClick={() => handleToggleSlot(slotObj.id)}
                    className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
                  >
                    <Icon
                      name={isChecked ? 'check_circle' : 'radio_button_unchecked'}
                      filled={isChecked}
                      className={`text-[24px] ${
                        isChecked
                          ? 'text-light-success dark:text-dark-success'
                          : 'text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Card 4: Message from Trainer */}
        <article className="w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-gutter-sm">
              <Icon name="sports" className="text-[18px] text-light-primary-text dark:text-dark-primary-text" />
              <span className="text-label-md font-semibold">
                {activeLink ? activeLink.trainerName : 'Personal Coach'}
              </span>
            </div>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary truncate">
              {latestThread?.lastMessage ||
                (activeLink
                  ? 'Tap Reply to message your coach anytime.'
                  : 'Connect a trainer with an invite code to share plans and progress.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCurrentView(activeLink ? 'client_coach_chat' : 'connect_trainer')}
            className="min-h-[44px] px-gutter-md py-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium text-label-md shrink-0"
          >
            {activeLink ? 'Reply' : 'Connect'}
          </button>
        </article>

        {/* Water Tracker */}
        <section
          aria-label="Water tracker"
          className="w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-md flex items-center justify-between gap-gutter-md"
        >
          <button
            type="button"
            onClick={() => setCurrentView('client_water')}
            className="flex-1 min-w-0 flex items-center gap-gutter-md text-left rounded-md group focus:outline-none"
          >
            <div className="w-14 h-14 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0 group-hover:border-light-fat/50 dark:group-hover:border-dark-fat/50 transition-colors">
              <WaterGlassIcon fillPct={waterPct} className="w-8 h-8" />
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <h2 className="font-headline text-title-md leading-tight">Water</h2>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {waterConsumedMl} ml / {(waterGoalMl / 1000).toFixed(1)} L
              </p>
              <div className="mt-1 h-1.5 w-full max-w-[175px] rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                <div
                  className="h-full rounded-full bg-light-fat dark:bg-dark-fat transition-all duration-300"
                  style={{ width: `${Math.min(100, waterPct)}%` }}
                />
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={async () => {
              if (!firebaseUser) return;
              const prevMl = waterConsumedMl;
              const nextMl = Math.min(10000, prevMl + QUICK_WATER_SIP_ML);
              try {
                await setWaterMlLog({
                  userId: firebaseUser.uid,
                  logDate: today,
                  amountMl: nextMl,
                  goalMl: waterGoalMl,
                  lastAddedMl: QUICK_WATER_SIP_ML,
                });
                showToast(
                  `Added ${QUICK_WATER_SIP_ML} ml water (${nextMl} ml today)`,
                  'success',
                  async () => {
                    await setWaterMlLog({
                      userId: firebaseUser.uid,
                      logDate: today,
                      amountMl: prevMl,
                      goalMl: waterGoalMl,
                      lastAddedMl: 0,
                    });
                  }
                );
              } catch {
                showToast('Could not log water.', 'error');
              }
            }}
            aria-label={`Add ${QUICK_WATER_SIP_ML} ml water`}
            className="min-h-[44px] px-4 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-fat/60 dark:hover:border-dark-fat/60 font-semibold text-label-md text-light-text dark:text-dark-text inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap active:scale-95 transition-transform"
          >
            <Icon name="add" className="text-[18px]" />
            <span>Add</span>
          </button>
        </section>
      </main>

      <ClientBottomNav active="client_home" />
    </div>
  );
};
