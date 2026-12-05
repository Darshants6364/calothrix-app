import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { matchFoodInCatalog, scaleFoodByGrams } from '../../data/catalog.ts';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
import { analyzeMealPhotoWithAI } from '../../services/aiService.ts';
import {
  createCustomFood,
  createMealLog,
  createSavedMeal,
  deleteMealLog,
  deleteSavedMeal,
  getWaterLogStats,
  saveRecipe,
  setWaterMlLog,
  toggleFoodFavorite,
  toggleRecipeBookmark,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import { uploadMediaFile } from '../../services/storageService.ts';
import {
  AiDetectedFoodItem,
  BLUEPRINT_LIMITS,
  DEFAULT_MEAL_SLOTS,
  EXTRA_MEAL_SLOT_PRESETS,
  FoodItem,
  MealLog,
  MealSlot,
  MealSlotConfig,
  RecipeIngredientItem,
  SavedMeal,
  SavedMealItem,
} from '../../types/calotrix.ts';
import { compressImageFile, dateOffsetIso, formatReadableDate, todayDateIso } from '../../utils/image.ts';
import { ClientBottomNav, Icon, MediaImage } from '../shared/CommonUI.tsx';
import { QUICK_WATER_SIP_ML, WaterGlassIcon } from './WaterView.tsx';

function toSlotSlug(label: string): string {
  const clean = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return clean || `meal_${Date.now().toString().slice(-4)}`;
}

// 1. Client Nutrition Screen
export const ClientNutritionView: React.FC<{
  onOpenBarcodeModal?: () => void;
}> = () => {
  const {
    profile,
    firebaseUser,
    selectedDate,
    setSelectedDate,
    mealLogs,
    mealSlotConfigs,
    waterLogs,
    dietPlans,
    clientLinks,
    setSelectedMealSlot,
    setMealSwapContext,
    setCurrentView,
    showToast,
  } = useApp();

  const [mode, setMode] = useState<'eaten' | 'plan'>('eaten');
  const [slotEditorOpen, setSlotEditorOpen] = useState(false);
  const [draftSlots, setDraftSlots] = useState<MealSlotConfig[]>(mealSlotConfigs);
  const [customSlotName, setCustomSlotName] = useState('');
  const [customSlotTime, setCustomSlotTime] = useState('9:30 pm');
  const [savingSlots, setSavingSlots] = useState(false);

  const { limits } = useEntitlements();
  const today = selectedDate || todayDateIso();
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const weekDates = useMemo(() => {
    return [-3, -2, -1, 0, 1, 2, 3].map((offset) => {
      const iso = dateOffsetIso(offset);
      const d = new Date(`${iso}T12:00:00`);
      return {
        iso,
        dayShort: d.toLocaleDateString('en-IN', { weekday: 'short' }),
        dateNum: d.getDate(),
      };
    });
  }, []);

  const historyCutoff =
    typeof limits.freeHistoryDays === 'number' && limits.freeHistoryDays > 0
      ? dateOffsetIso(-limits.freeHistoryDays)
      : null;

  const dayLogs = useMemo(
    () =>
      mealLogs.filter(
        (m) =>
          m.logDate === today &&
          m.status !== 'planned' &&
          (!historyCutoff || m.logDate >= historyCutoff)
      ),
    [mealLogs, today, historyCutoff]
  );

  const assignedDiet = dietPlans.find((d) => !d.isTemplate && d.status === 'active');
  const dayPlan = assignedDiet?.days?.[0];

  const effectiveSlots = useMemo<MealSlotConfig[]>(() => {
    const map = new Map<string, MealSlotConfig>();
    mealSlotConfigs.forEach((s) => map.set(s.id, s));
    dayPlan?.meals?.forEach((m) => {
      if (!map.has(m.slot)) {
        map.set(m.slot, {
          id: m.slot,
          label: m.slotLabel || m.slot.replace(/_/g, ' '),
          timeLabel: m.timeLabel || '12:00 pm',
        });
      }
    });
    dayLogs.forEach((l) => {
      if (!map.has(l.mealSlot)) {
        map.set(l.mealSlot, {
          id: l.mealSlot,
          label: l.slotLabel || l.mealSlot.replace(/_/g, ' '),
          timeLabel: l.mealTime || 'Anytime',
        });
      }
    });
    return Array.from(map.values());
  }, [mealSlotConfigs, dayPlan, dayLogs]);

  const eatenTotals = useMemo(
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

  const planTotals = useMemo(
    () =>
      (dayPlan?.meals || []).reduce(
        (acc, m) => ({
          calories: acc.calories + m.calories,
          protein: acc.protein + m.protein,
          carbs: acc.carbs + m.carbs,
          fat: acc.fat + m.fat,
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      ),
    [dayPlan]
  );

  const shownTotals = mode === 'plan' && dayPlan ? planTotals : eatenTotals;
  const calTarget = profile?.calorieTarget || 2200;
  const waterStats = getWaterLogStats(
    waterLogs.find((w) => w.logDate === today) || null,
    profile?.waterGoalMl
  );

  const handleDeleteLog = async (item: MealLog) => {
    await deleteMealLog(item.id);
    showToast(`Removed ${item.foodName}`, 'info', async () => {
      if (!firebaseUser) return;
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: item.trainerId || '',
        sharedWithTrainer: Boolean(item.sharedWithTrainer),
        logDate: item.logDate,
        mealSlot: item.mealSlot,
        slotLabel: item.slotLabel,
        mealTime: item.mealTime,
        foodName: item.foodName,
        servingLabel: item.servingLabel,
        quantity: item.quantity,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        source: item.source,
        status: item.status,
        isEstimate: item.isEstimate,
        matchedFoodId: item.matchedFoodId,
        replacedPlannedFood: item.replacedPlannedFood,
        photoUrl: item.photoUrl,
      });
    });
  };

  const handleSaveSlots = async () => {
    if (!firebaseUser) return;
    setSavingSlots(true);
    try {
      const cleaned = draftSlots.slice(0, 10).map((s) => ({
        id: toSlotSlug(s.id || s.label),
        label: s.label.trim().slice(0, 40) || 'Meal',
        timeLabel: s.timeLabel.trim().slice(0, 24) || '12:00 pm',
      }));
      await updateUserProfile(firebaseUser.uid, { mealSlots: cleaned });
      setSlotEditorOpen(false);
      showToast('Meal slots & times saved', 'success');
    } catch {
      showToast('Could not save meal slots.', 'error');
    } finally {
      setSavingSlots(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="font-display text-headline-lg">Nutrition</h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              {formatReadableDate(today)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('client_create_recipe')}
              className="min-h-[40px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1"
            >
              <Icon name="menu_book" className="text-[18px]" />
              <span>Recipe</span>
            </button>
            <button
              type="button"
              onClick={() => setCurrentView('client_ai_photo')}
              className="min-h-[40px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold inline-flex items-center gap-1"
            >
              <Icon name="photo_camera" className="text-[18px]" />
              <span>Snap</span>
            </button>
          </div>
        </div>

        {/* Plan vs Eaten Toggle */}
        <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => setMode('eaten')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              mode === 'eaten'
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-text-secondary dark:text-dark-text-secondary'
            }`}
          >
            Eaten
          </button>
          <button
            type="button"
            onClick={() => setMode('plan')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              mode === 'plan'
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-text-secondary dark:text-dark-text-secondary'
            }`}
          >
            Plan {dayPlan ? '' : '(Coach)'}
          </button>
        </div>

        {/* 7-day Date Strip */}
        <div className="grid grid-cols-7 gap-1.5">
          {weekDates.map((d) => {
            const active = d.iso === today;
            return (
              <button
                key={d.iso}
                type="button"
                onClick={() => setSelectedDate(d.iso)}
                className={`py-2 rounded-md border flex flex-col items-center gap-0.5 ${
                  active
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                    : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                <span className="text-label-sm">{d.dayShort}</span>
                <span className="font-headline text-label-md tabular-nums">{d.dateNum}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="px-page-margin pb-28 flex-1 flex flex-col gap-gutter-md">
        {/* Daily Summary Strip */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <div>
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary uppercase tracking-wider">
                {mode === 'plan'
                  ? `Planned total${assignedDiet?.startDate ? ` · Starts ${assignedDiet.startDate}` : ''}`
                  : 'Logged today'}
              </span>
              <p className="font-display text-display-lg tabular-nums">
                {shownTotals.calories.toLocaleString()}{' '}
                <span className="text-body-md font-normal text-light-text-secondary dark:text-dark-text-secondary">
                  / {calTarget.toLocaleString()} kcal
                </span>
              </p>
            </div>
            <span className="text-label-md font-semibold text-light-primary-text dark:text-dark-primary-text tabular-nums">
              {Math.max(0, calTarget - shownTotals.calories)} left
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-light-border dark:border-dark-border">
            <div>
              <span className="text-label-sm text-light-protein dark:text-dark-protein">Protein</span>
              <p className="font-headline text-title-md tabular-nums">
                {shownTotals.protein} / {profile?.proteinTarget || 140} g
              </p>
            </div>
            <div>
              <span className="text-label-sm text-light-carbs dark:text-dark-carbs">Carbs</span>
              <p className="font-headline text-title-md tabular-nums">
                {shownTotals.carbs} / {profile?.carbsTarget || 250} g
              </p>
            </div>
            <div>
              <span className="text-label-sm text-light-fat dark:text-dark-fat">Fat</span>
              <p className="font-headline text-title-md tabular-nums">
                {shownTotals.fat} / {profile?.fatTarget || 70} g
              </p>
            </div>
          </div>
        </section>

        {/* Meal slot controls */}
        <div className="flex items-center justify-between px-1">
          <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            {effectiveSlots.length} meal slots
          </span>
          <button
            type="button"
            onClick={() => {
              setDraftSlots(mealSlotConfigs);
              setSlotEditorOpen((v) => !v);
            }}
            className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-1"
          >
            <Icon name="schedule" className="text-[16px]" />
            <span>{slotEditorOpen ? 'Close slots' : 'Edit slots & times'}</span>
          </button>
        </div>

        {slotEditorOpen && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">Meal slots &amp; times</h2>
              <button
                type="button"
                onClick={() => setDraftSlots(DEFAULT_MEAL_SLOTS)}
                className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
              >
                Reset default
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {draftSlots.map((slotItem, idx) => (
                <div key={`${slotItem.id}-${idx}`} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={slotItem.label}
                    onChange={(e) =>
                      setDraftSlots((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, label: e.target.value } : s))
                      )
                    }
                    className="flex-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                  />
                  <input
                    type="text"
                    value={slotItem.timeLabel}
                    onChange={(e) =>
                      setDraftSlots((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, timeLabel: e.target.value } : s))
                      )
                    }
                    className="w-24 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm tabular-nums"
                  />
                  {draftSlots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setDraftSlots((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${slotItem.label}`}
                      className="text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                    >
                      <Icon name="close" className="text-[18px]" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {EXTRA_MEAL_SLOT_PRESETS.filter((p) => !draftSlots.some((d) => d.id === p.id)).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDraftSlots((prev) => [...prev, preset])}
                  className="px-2.5 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
                >
                  + {preset.label} ({preset.timeLabel})
                </button>
              ))}
            </div>

            <div className="flex gap-2 pt-1 border-t border-light-border dark:border-dark-border">
              <input
                type="text"
                value={customSlotName}
                onChange={(e) => setCustomSlotName(e.target.value)}
                placeholder="Custom slot (e.g. Tea)"
                className="flex-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
              />
              <input
                type="text"
                value={customSlotTime}
                onChange={(e) => setCustomSlotTime(e.target.value)}
                placeholder="5:30 pm"
                className="w-24 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
              />
              <button
                type="button"
                onClick={() => {
                  if (!customSlotName.trim()) return;
                  const id = toSlotSlug(customSlotName);
                  if (!draftSlots.some((s) => s.id === id)) {
                    setDraftSlots((prev) => [
                      ...prev,
                      { id, label: customSlotName.trim(), timeLabel: customSlotTime.trim() || '5:30 pm' },
                    ]);
                  }
                  setCustomSlotName('');
                }}
                className="px-3 py-1.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold"
              >
                Add
              </button>
            </div>

            <button
              type="button"
              disabled={savingSlots}
              onClick={handleSaveSlots}
              className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              {savingSlots ? 'Saving...' : 'Save meal slots'}
            </button>
          </section>
        )}

        {/* Meal Slots */}
        {effectiveSlots.map((slotMeta) => {
          const items = dayLogs.filter((m) => m.mealSlot === slotMeta.id);
          const plannedMeal = dayPlan?.meals.find((m) => m.slot === slotMeta.id);
          const slotKcal =
            mode === 'plan' && plannedMeal
              ? plannedMeal.calories
              : items.reduce((s, m) => s + m.calories, 0);

          return (
            <section
              key={slotMeta.id}
              className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline text-title-md">{slotMeta.label}</h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {plannedMeal?.timeLabel || slotMeta.timeLabel} · {slotKcal} kcal
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMealSlot(slotMeta.id);
                    setMealSwapContext(null);
                    setCurrentView('client_food_search');
                  }}
                  className="min-h-[36px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1"
                >
                  <Icon name="add" className="text-[18px]" />
                  <span>Add food</span>
                </button>
              </div>

              {mode === 'plan' ? (
                plannedMeal ? (
                  <div className="flex flex-col gap-2">
                    <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-body-md font-medium">{plannedMeal.summary}</p>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                          {plannedMeal.calories} kcal · P {plannedMeal.protein}g · C {plannedMeal.carbs}g · F {plannedMeal.fat}g
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!firebaseUser) return;
                          await createMealLog({
                            userId: firebaseUser.uid,
                            trainerId: activeLink?.trainerId || '',
                            sharedWithTrainer: Boolean(activeLink?.shareFood),
                            logDate: today,
                            mealSlot: slotMeta.id,
                            slotLabel: slotMeta.label,
                            mealTime: plannedMeal.timeLabel || slotMeta.timeLabel,
                            foodName: plannedMeal.summary,
                            servingLabel: 'Coach plan',
                            quantity: 1,
                            calories: plannedMeal.calories,
                            protein: plannedMeal.protein,
                            carbs: plannedMeal.carbs,
                            fat: plannedMeal.fat,
                            source: 'coach_plan',
                            status: 'eaten',
                          });
                          showToast(`Logged ${slotMeta.label} from plan`, 'success');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold shrink-0"
                      >
                        Log
                      </button>
                    </div>

                    {plannedMeal.alternatives && plannedMeal.alternatives.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                          Alternatives:
                        </span>
                        {plannedMeal.alternatives.map((alt, ai) => (
                          <button
                            key={ai}
                            type="button"
                            onClick={async () => {
                              if (!firebaseUser) return;
                              await createMealLog({
                                userId: firebaseUser.uid,
                                trainerId: activeLink?.trainerId || '',
                                sharedWithTrainer: Boolean(activeLink?.shareFood),
                                logDate: today,
                                mealSlot: slotMeta.id,
                                slotLabel: slotMeta.label,
                                mealTime: plannedMeal.timeLabel || slotMeta.timeLabel,
                                foodName: alt,
                                servingLabel: 'Coach alternative',
                                quantity: 1,
                                calories: plannedMeal.calories,
                                protein: plannedMeal.protein,
                                carbs: plannedMeal.carbs,
                                fat: plannedMeal.fat,
                                source: 'coach_plan',
                                status: 'swapped',
                                isEstimate: true,
                                replacedPlannedFood: plannedMeal.summary,
                              });
                              showToast(`Swapped ${slotMeta.label} to ${alt}`, 'success');
                            }}
                            className="px-2.5 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm hover:border-light-primary dark:hover:border-dark-primary"
                          >
                            {alt}
                          </button>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMealSlot(slotMeta.id);
                        setMealSwapContext({ slot: slotMeta.id, plannedFood: plannedMeal.summary });
                        setCurrentView('client_food_search');
                      }}
                      className="self-start text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                    >
                      Ate something else →
                    </button>
                  </div>
                ) : (
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    No coach meal planned for {slotMeta.label.toLowerCase()}.
                  </p>
                )
              ) : items.length === 0 ? (
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  Nothing logged yet for {slotMeta.label.toLowerCase()}.
                </p>
              ) : (
                <ul className="divide-y divide-light-border dark:divide-dark-border">
                  {items.map((item) => (
                    <li key={item.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {item.photoUrl && (
                            <div className="w-10 h-10 rounded-sm overflow-hidden shrink-0 border border-light-border dark:border-dark-border">
                              <MediaImage src={item.photoUrl} alt={item.foodName} />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-body-md font-medium truncate">{item.foodName}</p>
                              {item.isEstimate && (
                                <span className="px-1.5 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold shrink-0">
                                  Estimate-quality
                                </span>
                              )}
                            </div>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums truncate">
                              {item.servingLabel || '1 serving'} · {item.calories} kcal · P {item.protein}g
                              {item.replacedPlannedFood ? ` · Replaced: ${item.replacedPlannedFood}` : ''}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteLog(item)}
                          aria-label={`Remove ${item.foodName}`}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error shrink-0"
                        >
                          <Icon name="delete_outline" className="text-[20px]" />
                        </button>
                      </div>
                      {item.trainerComment && (
                        <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border-l-2 border-light-primary dark:border-dark-primary px-2.5 py-1.5 text-label-sm">
                          <span className="font-semibold text-light-primary-text dark:text-dark-primary-text">Coach comment: </span>
                          {item.trainerComment}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}

        {/* Water Quick Card */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setCurrentView('client_water')}
            className="flex-1 min-w-0 flex items-center gap-3 text-left"
          >
            <div className="w-12 h-12 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0">
              <WaterGlassIcon fillPct={waterStats.pct} className="w-7 h-7" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-headline text-title-md">Water</p>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {waterStats.consumedMl} ml / {(waterStats.goalMl / 1000).toFixed(1)} L
              </p>
              <div className="mt-1 h-1.5 w-full max-w-[160px] rounded-full bg-light-surface-raised dark:bg-dark-surface-raised overflow-hidden">
                <div
                  className="h-full rounded-full bg-light-fat dark:bg-dark-fat transition-all duration-300"
                  style={{ width: `${Math.min(100, waterStats.pct)}%` }}
                />
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!firebaseUser) return;
              const prevMl = waterStats.consumedMl;
              const nextMl = Math.min(10000, prevMl + QUICK_WATER_SIP_ML);
              await setWaterMlLog({
                userId: firebaseUser.uid,
                logDate: today,
                amountMl: nextMl,
                goalMl: waterStats.goalMl,
                lastAddedMl: QUICK_WATER_SIP_ML,
              });
              showToast(`Added ${QUICK_WATER_SIP_ML} ml water (${nextMl} ml)`, 'success', async () => {
                await setWaterMlLog({
                  userId: firebaseUser.uid,
                  logDate: today,
                  amountMl: prevMl,
                  goalMl: waterStats.goalMl,
                  lastAddedMl: 0,
                });
              });
            }}
            className="min-h-[44px] px-3.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
          >
            <Icon name="add" className="text-[18px]" />
            <span>Add</span>
          </button>
        </section>
      </main>

      <ClientBottomNav active="client_nutrition" />
    </div>
  );
};

// 2. Food Search Screen
export const ClientFoodSearchView: React.FC<{
  onOpenBarcodeModal?: () => void;
}> = ({ onOpenBarcodeModal }) => {
  const {
    firebaseUser,
    selectedDate,
    selectedMealSlot,
    mealSwapContext,
    setMealSwapContext,
    mealSlotConfigs,
    savedMeals,
    allFoods,
    customFoods,
    mealLogs,
    recipes,
    clientLinks,
    setSelectedRecipe,
    setCurrentView,
    showToast,
  } = useApp();

  const [queryText, setQueryText] = useState('');
  const [tab, setTab] = useState<'all' | 'recent' | 'favorites' | 'saved' | 'recipes'>('all');
  const [slot, setSlot] = useState<MealSlot>(
    mealSwapContext?.slot || selectedMealSlot || mealSlotConfigs[0]?.id || 'lunch'
  );
  const [showCustomForm, setShowCustomForm] = useState(false);

  // Household measure / grams scaler state for expanded food
  const [expandedFoodId, setExpandedFoodId] = useState<string | null>(null);
  const [portionGrams, setPortionGrams] = useState<number>(100);
  const [portionLabel, setPortionLabel] = useState<string>('100 g');

  // Saved Meal creation state
  const [savedBuilderOpen, setSavedBuilderOpen] = useState(false);
  const [savedMealName, setSavedMealName] = useState('');
  const [savedDraftItems, setSavedDraftItems] = useState<SavedMealItem[]>([]);
  const [savingMealPreset, setSavingMealPreset] = useState(false);

  // Custom food fields
  const [cName, setCName] = useState('');
  const [cServing, setCServing] = useState('1 bowl (150 g)');
  const [cGrams, setCGrams] = useState('150');
  const [cCal, setCCal] = useState('200');
  const [cPro, setCPro] = useState('10');
  const [cCarbs, setCCarbs] = useState('25');
  const [cFat, setCFat] = useState('6');
  const [savingCustom, setSavingCustom] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const currentSlotMeta = mealSlotConfigs.find((s) => s.id === slot);

  const recentFoodNames = useMemo(() => {
    const seen = new Set<string>();
    const list: MealLog[] = [];
    for (const m of mealLogs) {
      if (!seen.has(m.foodName)) {
        seen.add(m.foodName);
        list.push(m);
      }
      if (list.length >= 16) break;
    }
    return list;
  }, [mealLogs]);

  const filteredFoods = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    let base = allFoods;
    if (tab === 'favorites') {
      base = customFoods.filter((f) => f.isFavorite);
    }
    if (!q) return base;
    return base.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        (f.brand || '').toLowerCase().includes(q) ||
        (f.category || '').toLowerCase().includes(q)
    );
  }, [allFoods, customFoods, queryText, tab]);

  const displayedFoods = useMemo(() => filteredFoods.slice(0, 60), [filteredFoods]);

  const todaySlotLogs = useMemo(
    () =>
      mealLogs.filter(
        (m) => m.logDate === (selectedDate || todayDateIso()) && m.mealSlot === slot && m.status !== 'planned'
      ),
    [mealLogs, selectedDate, slot]
  );

  const handleLogFood = async (
    food: Pick<FoodItem, 'name' | 'servingLabel' | 'calories' | 'protein' | 'carbs' | 'fat'> & {
      id?: string;
      isEstimate?: boolean;
      source?: MealLog['source'];
    }
  ) => {
    if (!firebaseUser) return;
    const isSwap = Boolean(mealSwapContext && mealSwapContext.slot === slot);
    await createMealLog({
      userId: firebaseUser.uid,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(activeLink?.shareFood),
      logDate: selectedDate || todayDateIso(),
      mealSlot: slot,
      slotLabel: currentSlotMeta?.label,
      mealTime: currentSlotMeta?.timeLabel,
      foodName: food.name,
      servingLabel: food.servingLabel,
      quantity: 1,
      calories: food.calories,
      protein: food.protein,
      carbs: food.carbs,
      fat: food.fat,
      source: food.source || 'manual',
      status: isSwap ? 'swapped' : 'logged',
      ...(food.isEstimate !== undefined ? { isEstimate: food.isEstimate } : {}),
      ...(food.id ? { matchedFoodId: food.id } : {}),
      ...(isSwap && mealSwapContext ? { replacedPlannedFood: mealSwapContext.plannedFood } : {}),
    });
    if (isSwap) setMealSwapContext(null);
    showToast(`Added ${food.name} to ${currentSlotMeta?.label || slot}`, 'success');
    setCurrentView('client_nutrition');
  };

  const handleLogSavedMeal = async (meal: SavedMeal) => {
    if (!firebaseUser || meal.items.length === 0) return;
    const isSwap = Boolean(mealSwapContext && mealSwapContext.slot === slot);
    await Promise.all(
      meal.items.map((it) =>
        createMealLog({
          userId: firebaseUser.uid,
          trainerId: activeLink?.trainerId || '',
          sharedWithTrainer: Boolean(activeLink?.shareFood),
          logDate: selectedDate || todayDateIso(),
          mealSlot: slot,
          slotLabel: currentSlotMeta?.label,
          mealTime: currentSlotMeta?.timeLabel,
          foodName: it.foodName,
          servingLabel: it.servingLabel,
          quantity: it.quantity || 1,
          calories: it.calories,
          protein: it.protein,
          carbs: it.carbs,
          fat: it.fat,
          source: 'saved_meal',
          status: isSwap ? 'swapped' : 'logged',
          ...(it.foodId ? { matchedFoodId: it.foodId } : {}),
          ...(isSwap && mealSwapContext ? { replacedPlannedFood: mealSwapContext.plannedFood } : {}),
        })
      )
    );
    if (isSwap) setMealSwapContext(null);
    showToast(`Logged saved meal "${meal.name}" (${meal.totalCalories} kcal)`, 'success');
    setCurrentView('client_nutrition');
  };

  const handleSaveNewPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !savedMealName.trim() || savedDraftItems.length === 0) return;
    setSavingMealPreset(true);
    try {
      const totals = savedDraftItems.reduce(
        (acc, it) => ({
          calories: acc.calories + it.calories,
          protein: acc.protein + it.protein,
          carbs: acc.carbs + it.carbs,
          fat: acc.fat + it.fat,
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      );
      await createSavedMeal({
        userId: firebaseUser.uid,
        name: savedMealName.trim(),
        defaultSlot: slot,
        items: savedDraftItems,
        totalCalories: totals.calories,
        totalProtein: totals.protein,
        totalCarbs: totals.carbs,
        totalFat: totals.fat,
      });
      setSavedMealName('');
      setSavedDraftItems([]);
      setSavedBuilderOpen(false);
      showToast('Saved meal preset created!', 'success');
    } catch {
      showToast('Could not save meal preset.', 'error');
    } finally {
      setSavingMealPreset(false);
    }
  };

  const handleStarFood = async (food: FoodItem) => {
    if (!firebaseUser) return;
    if (food.ownerId === firebaseUser.uid) {
      await toggleFoodFavorite(food.id, !food.isFavorite);
      showToast(food.isFavorite ? 'Removed from favorites' : 'Saved to favorites', 'info');
      return;
    }
    const existingCustom = customFoods.find(
      (f) => f.name.toLowerCase() === food.name.toLowerCase()
    );
    if (existingCustom) {
      await toggleFoodFavorite(existingCustom.id, !existingCustom.isFavorite);
    } else {
      await createCustomFood({
        ownerId: firebaseUser.uid,
        name: food.name,
        brand: food.brand,
        servingLabel: food.servingLabel,
        servingGrams: food.servingGrams,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs,
        fat: food.fat,
        per100g: food.per100g,
        householdMeasures: food.householdMeasures,
        category: food.category,
        barcode: food.barcode,
        isFavorite: true,
      });
    }
    showToast(`Saved ${food.name} to favorites`, 'success');
  };

  const handleCreateCustomFood = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !cName.trim()) return;
    setSavingCustom(true);
    try {
      const item = {
        ownerId: firebaseUser.uid,
        name: cName.trim(),
        servingLabel: cServing.trim() || '1 serving',
        servingGrams: Math.max(1, Number(cGrams) || 100),
        calories: Number(cCal) || 0,
        protein: Number(cPro) || 0,
        carbs: Number(cCarbs) || 0,
        fat: Number(cFat) || 0,
        category: 'Custom',
        isFavorite: true,
      };
      const newId = await createCustomFood(item);
      await handleLogFood({ ...item, id: newId, isEstimate: true });
    } catch {
      showToast('Could not save custom food.', 'error');
    } finally {
      setSavingCustom(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCurrentView('client_nutrition')}
            aria-label="Back to nutrition"
            className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
          >
            <Icon name="arrow_back" />
          </button>
          <h1 className="font-headline text-title-md">Add food</h1>
          <select
            value={slot}
            onChange={(e) => setSlot(e.target.value as MealSlot)}
            aria-label="Select meal slot"
            className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md font-medium max-w-[140px]"
          >
            {mealSlotConfigs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {mealSwapContext && (
          <div className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Replacing planned &ldquo;{mealSwapContext.plannedFood}&rdquo;
            </span>
            <button
              type="button"
              onClick={() => setMealSwapContext(null)}
              className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
            >
              Cancel swap
            </button>
          </div>
        )}

        <div className="flex gap-2">
          <div className="flex-1 flex items-center gap-2 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3">
            <Icon name="search" className="text-light-text-secondary dark:text-dark-text-secondary" />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={`Search ${allFoods.length} Indian & staple foods...`}
              className="w-full py-2.5 bg-transparent text-body-md focus:outline-none"
            />
          </div>
          {onOpenBarcodeModal && (
            <button
              type="button"
              onClick={onOpenBarcodeModal}
              aria-label="Scan barcode"
              className="w-11 h-11 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
            >
              <Icon name="qr_code_scanner" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCurrentView('client_ai_photo')}
            aria-label="Snap a meal"
            className="w-11 h-11 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shrink-0"
          >
            <Icon name="photo_camera" />
          </button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'all', label: 'All foods' },
            { id: 'saved', label: `Saved meals (${savedMeals.length})` },
            { id: 'recent', label: 'Recent' },
            { id: 'favorites', label: 'Favorites' },
            { id: 'recipes', label: 'Recipes' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 rounded-full text-label-md whitespace-nowrap border ${
                tab === t.id
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowCustomForm((v) => !v)}
            className="px-3 py-1.5 rounded-full text-label-md whitespace-nowrap bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium"
          >
            + Custom food
          </button>
        </div>
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-3">
        {showCustomForm && (
          <form
            onSubmit={handleCreateCustomFood}
            className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
          >
            <h2 className="font-headline text-title-md">Create custom food</h2>
            <input
              type="text"
              required
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              placeholder="Food name (e.g. Besan Chilla)"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={cServing}
                onChange={(e) => setCServing(e.target.value)}
                placeholder="Serving (e.g. 2 pcs)"
                className="col-span-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
              />
              <input
                type="number"
                min={1}
                value={cGrams}
                onChange={(e) => setCGrams(e.target.value)}
                placeholder="Grams"
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md tabular-nums"
              />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <label className="text-label-sm">
                kcal
                <input
                  type="number"
                  value={cCal}
                  onChange={(e) => setCCal(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                P (g)
                <input
                  type="number"
                  value={cPro}
                  onChange={(e) => setCPro(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                C (g)
                <input
                  type="number"
                  value={cCarbs}
                  onChange={(e) => setCCarbs(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                F (g)
                <input
                  type="number"
                  value={cFat}
                  onChange={(e) => setCFat(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={savingCustom}
              className="min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
            >
              {savingCustom ? 'Saving...' : 'Save & Log'}
            </button>
          </form>
        )}

        {tab === 'saved' ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSavedBuilderOpen((v) => !v)}
                className="min-h-[40px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
              >
                {savedBuilderOpen ? 'Close builder' : '+ New saved meal'}
              </button>
              {todaySlotLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSavedBuilderOpen(true);
                    setSavedMealName(`My ${currentSlotMeta?.label || slot}`);
                    setSavedDraftItems(
                      todaySlotLogs.map((l) => ({
                        foodId: l.matchedFoodId,
                        foodName: l.foodName,
                        servingLabel: l.servingLabel || '1 serving',
                        quantity: l.quantity || 1,
                        calories: l.calories,
                        protein: l.protein,
                        carbs: l.carbs,
                        fat: l.fat,
                      }))
                    );
                  }}
                  className="min-h-[40px] px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                >
                  Import today&apos;s {currentSlotMeta?.label || slot}
                </button>
              )}
            </div>

            {savedBuilderOpen && (
              <form
                onSubmit={handleSaveNewPreset}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
              >
                <input
                  type="text"
                  required
                  value={savedMealName}
                  onChange={(e) => setSavedMealName(e.target.value)}
                  placeholder="Saved meal name (e.g. Post-Workout Shake)"
                  className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                />

                {savedDraftItems.length > 0 && (
                  <ul className="flex flex-col gap-1.5">
                    {savedDraftItems.map((it, idx) => (
                      <li
                        key={idx}
                        className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised px-2.5 py-1.5 flex items-center justify-between text-label-sm"
                      >
                        <span className="truncate">
                          {it.foodName} ({it.servingLabel}) · {it.calories} kcal
                        </span>
                        <button
                          type="button"
                          onClick={() => setSavedDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Icon name="close" className="text-[16px]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Tap foods below to add to this saved meal ({savedDraftItems.length} selected):
                </p>
                <div className="max-h-40 overflow-y-auto flex flex-col gap-1">
                  {filteredFoods.slice(0, 20).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        setSavedDraftItems((prev) => [
                          ...prev,
                          {
                            foodId: f.id,
                            foodName: f.name,
                            servingLabel: f.servingLabel,
                            grams: f.servingGrams,
                            quantity: 1,
                            calories: f.calories,
                            protein: f.protein,
                            carbs: f.carbs,
                            fat: f.fat,
                          },
                        ])
                      }
                      className="px-2.5 py-1.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left text-label-sm flex justify-between"
                    >
                      <span className="truncate">{f.name}</span>
                      <span className="tabular-nums shrink-0">+ {f.calories} kcal</span>
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={savingMealPreset || savedDraftItems.length === 0}
                  className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
                >
                  {savingMealPreset ? 'Saving...' : 'Save meal preset'}
                </button>
              </form>
            )}

            {savedMeals.length === 0 ? (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                No saved meals yet. Save recurring combos like &ldquo;Dal + Rice + Curd&rdquo; for 1-tap logging.
              </div>
            ) : (
              savedMeals.map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-body-md font-medium truncate">{m.name}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums truncate">
                      {m.items.length} items · {m.totalCalories} kcal · P {m.totalProtein}g · C {m.totalCarbs}g · F {m.totalFat}g
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSavedMeal(m.id)}
                    aria-label={`Delete ${m.name}`}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                  >
                    <Icon name="delete_outline" className="text-[18px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLogSavedMeal(m)}
                    className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                  >
                    Log
                  </button>
                </div>
              ))
            )}
          </div>
        ) : tab === 'recent' ? (
          recentFoodNames.length === 0 ? (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Your recently logged foods will appear here.
            </div>
          ) : (
            recentFoodNames.map((m) => (
              <div
                key={m.id}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-body-md font-medium truncate">{m.foodName}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {m.servingLabel || '1 serving'} · {m.calories} kcal · P {m.protein}g
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleLogFood({
                      id: m.matchedFoodId,
                      name: m.foodName,
                      servingLabel: m.servingLabel || '1 serving',
                      calories: m.calories,
                      protein: m.protein,
                      carbs: m.carbs,
                      fat: m.fat,
                      isEstimate: m.isEstimate,
                    })
                  }
                  className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                >
                  Add
                </button>
              </div>
            ))
          )
        ) : tab === 'recipes' ? (
          <div className="flex flex-col gap-2">
            {recipes.map((r) => (
              <div
                key={r.id}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRecipe(r);
                    setCurrentView('client_recipe_detail');
                  }}
                  className="text-left min-w-0 flex-1"
                >
                  <p className="text-body-md font-medium truncate">{r.title}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {r.calories} kcal / serving · P {r.protein}g
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleLogFood({
                      name: r.title,
                      servingLabel: '1 serving',
                      calories: r.calories,
                      protein: r.protein,
                      carbs: r.carbs,
                      fat: r.fat,
                      source: 'recipe',
                    })
                  }
                  className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                >
                  Add
                </button>
              </div>
            ))}
          </div>
        ) : filteredFoods.length === 0 ? (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center flex flex-col gap-3">
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              No matching foods found.
            </p>
            <button
              type="button"
              onClick={() => {
                setCName(queryText.trim());
                setShowCustomForm(true);
              }}
              className="mx-auto px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              Add &ldquo;{queryText || 'custom food'}&rdquo;
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-1 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              <span>
                Showing {displayedFoods.length} of {filteredFoods.length} foods
              </span>
              <span className="tabular-nums">
                Verified: {allFoods.filter((f) => f.verified === true).length} · Estimate:{' '}
                {allFoods.filter((f) => f.verified !== true).length}
              </span>
            </div>
            {displayedFoods.map((food) => {
              const starred =
                food.isFavorite ||
                customFoods.some((cf) => cf.name.toLowerCase() === food.name.toLowerCase() && cf.isFavorite);
              const isExpanded = expandedFoodId === food.id;
              const measures = food.householdMeasures?.length
                ? food.householdMeasures
                : [
                    { label: food.servingLabel || '1 serving', grams: food.servingGrams || 100 },
                    { label: '100 g', grams: 100 },
                  ];
              const scaled = isExpanded ? scaleFoodByGrams(food, portionGrams) : food;

              return (
                <div
                  key={food.id}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (isExpanded) {
                          setExpandedFoodId(null);
                        } else {
                          setExpandedFoodId(food.id);
                          setPortionGrams(food.servingGrams || 100);
                          setPortionLabel(food.servingLabel || '100 g');
                        }
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-body-md font-medium truncate">{food.name}</p>
                        <span
                          className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold shrink-0 ${
                            food.verified
                              ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                              : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                          }`}
                        >
                          {food.verified ? 'Verified' : 'Estimate-quality'}
                        </span>
                      </div>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        {food.servingLabel} · {food.calories} kcal · P {food.protein}g · C {food.carbs}g · F {food.fat}g
                      </p>
                      {food.per100g && (
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                          Per 100g: {food.per100g.calories} kcal · Tap to adjust portion
                        </p>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStarFood(food)}
                      aria-label="Toggle favorite"
                      className="w-9 h-9 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary"
                    >
                      <Icon
                        name={starred ? 'star' : 'star_outline'}
                        filled={starred}
                        className={starred ? 'text-light-warning dark:text-dark-warning' : ''}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLogFood({ ...food, isEstimate: !food.verified })}
                      className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                    >
                      Log
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {measures.map((m, mi) => (
                          <button
                            key={mi}
                            type="button"
                            onClick={() => {
                              setPortionGrams(m.grams);
                              setPortionLabel(m.label);
                            }}
                            className={`px-2.5 py-1 rounded-full text-label-sm border ${
                              portionLabel === m.label && portionGrams === m.grams
                                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                                : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-label-sm">
                          <span>Grams:</span>
                          <input
                            type="number"
                            min={1}
                            max={2000}
                            value={portionGrams}
                            onChange={(e) => {
                              const g = Math.max(1, Number(e.target.value) || 1);
                              setPortionGrams(g);
                              setPortionLabel(`${g} g`);
                            }}
                            className="w-20 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1 text-label-md tabular-nums"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            handleLogFood({
                              id: food.id,
                              name: food.name,
                              servingLabel: portionLabel,
                              calories: scaled.calories,
                              protein: scaled.protein,
                              carbs: scaled.carbs,
                              fat: scaled.fat,
                              isEstimate: !food.verified,
                            })
                          }
                          className="ml-auto px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold tabular-nums"
                        >
                          Log {scaled.calories} kcal (P {scaled.protein}g)
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </main>
    </div>
  );
};

// 3. AI Meal Photo & Camera Scanner Screen
type CameraScanMode = 'food' | 'label' | 'barcode';

type BrowserBarcodeDetector = {
  detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
};

export const ClientAiMealPhotoView: React.FC<{
  onOpenBarcodeModal?: () => void;
}> = ({ onOpenBarcodeModal }) => {
  const {
    firebaseUser,
    selectedDate,
    selectedMealSlot,
    mealSlotConfigs,
    allFoods,
    clientLinks,
    setCurrentView,
    showToast,
  } = useApp();
  const { canUseAiScan } = useEntitlements();

  const galleryInputRef = useRef<HTMLInputElement>(null);
  const captureInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [mealSlot, setMealSlot] = useState<MealSlot>(
    selectedMealSlot || mealSlotConfigs[0]?.id || 'lunch'
  );
  const [scanMode, setScanMode] = useState<CameraScanMode>('food');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchOn, setTorchOn] = useState(false);
  const [slotPickerOpen, setSlotPickerOpen] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<'initializing' | 'ready' | 'unavailable'>('initializing');
  const [cameraRetryTick, setCameraRetryTick] = useState(0);

  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [mediaUri, setMediaUri] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [mealSummary, setMealSummary] = useState('');
  const [items, setItems] = useState<AiDetectedFoodItem[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saveUnmatchedToFoods, setSaveUnmatchedToFoods] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const activeSlotMeta = mealSlotConfigs.find((s) => s.id === mealSlot);

  // Start / stop live camera stream whenever in camera capture view
  useEffect(() => {
    if (previewDataUrl) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      return;
    }

    let cancelled = false;
    setCameraStatus('initializing');
    setTorchOn(false);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unavailable');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        setCameraStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setCameraStatus('unavailable');
        }
      });

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [previewDataUrl, facingMode, cameraRetryTick]);

  // Live barcode scanner polling when in Barcode mode & browser supports BarcodeDetector
  useEffect(() => {
    if (previewDataUrl || scanMode !== 'barcode' || cameraStatus !== 'ready') return;
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => BrowserBarcodeDetector;
      }
    ).BarcodeDetector;
    if (!DetectorCtor) return;

    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const detector = new DetectorCtor({
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'],
    });

    const scanFrame = async () => {
      if (!active || !videoRef.current) return;
      try {
        if (videoRef.current.readyState >= 2) {
          const found = await detector.detect(videoRef.current);
          const rawCode = found.find((b) => Boolean(b.rawValue))?.rawValue?.trim();
          if (rawCode && active) {
            await handleDetectedBarcode(rawCode);
            return;
          }
        }
      } catch {
        // Continue polling silently
      }
      if (active) {
        timer = setTimeout(scanFrame, 550);
      }
    };

    timer = setTimeout(scanFrame, 450);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [previewDataUrl, scanMode, cameraStatus]);

  const handleDetectedBarcode = async (rawCode: string) => {
    const cleanCode = rawCode.replace(/[^0-9A-Za-z]/g, '');
    if (!cleanCode) return;

    const localMatch = allFoods.find((f) => f.barcode === cleanCode);
    if (localMatch && firebaseUser) {
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: selectedDate || todayDateIso(),
        mealSlot,
        slotLabel: activeSlotMeta?.label,
        mealTime: activeSlotMeta?.timeLabel,
        foodName: localMatch.name,
        servingLabel: localMatch.servingLabel,
        quantity: 1,
        calories: localMatch.calories,
        protein: localMatch.protein,
        carbs: localMatch.carbs,
        fat: localMatch.fat,
        source: 'barcode',
        status: 'logged',
        matchedFoodId: localMatch.id,
        isEstimate: !localMatch.verified,
      });
      showToast(`Scanned & logged ${localMatch.name}`, 'success');
      setCurrentView('client_nutrition');
      return;
    }

    try {
      const res = await fetch(`/api/barcode/${encodeURIComponent(cleanCode)}`);
      if (res.ok) {
        const data = (await res.json()) as {
          found?: boolean;
          product?: {
            barcode: string;
            name: string;
            brand: string;
            servingLabel: string;
            calories: number;
            protein: number;
            carbs: number;
            fat: number;
          };
        };
        if (data.found && data.product && firebaseUser) {
          await createMealLog({
            userId: firebaseUser.uid,
            trainerId: activeLink?.trainerId || '',
            sharedWithTrainer: Boolean(activeLink?.shareFood),
            logDate: selectedDate || todayDateIso(),
            mealSlot,
            slotLabel: activeSlotMeta?.label,
            mealTime: activeSlotMeta?.timeLabel,
            foodName: data.product.name,
            servingLabel: data.product.servingLabel,
            quantity: 1,
            calories: data.product.calories,
            protein: data.product.protein,
            carbs: data.product.carbs,
            fat: data.product.fat,
            source: 'barcode',
            status: 'logged',
            isEstimate: true,
          });
          showToast(`Scanned ${data.product.name} (${data.product.calories} kcal)`, 'success');
          setCurrentView('client_nutrition');
          return;
        }
      }
    } catch {
      // Fallback to modal below
    }

    showToast(`Barcode ${cleanCode} not found — enter details manually`, 'info');
    onOpenBarcodeModal?.();
  };

  const runPhotoAnalysis = async (dataUrl: string, mimeType: string, modeOverride?: 'food' | 'label') => {
    if (!firebaseUser) return;
    if (!canUseAiScan) {
      showToast('AI scan limit reached for this period.', 'error');
      return;
    }
    setAnalyzing(true);
    setPreviewDataUrl(dataUrl);
    try {
      const [uploadedUri, aiResult] = await Promise.all([
        uploadMediaFile({
          ownerId: firebaseUser.uid,
          trainerId: activeLink?.trainerId || '',
          sharedWithTrainer: Boolean(activeLink?.shareFood),
          category: 'meal',
          mimeType,
          dataUrl,
        }),
        analyzeMealPhotoWithAI({
          imageBase64: dataUrl,
          mimeType,
          mealSlot,
          scanMode: modeOverride || (scanMode === 'label' ? 'label' : 'food'),
          catalogFoods: allFoods,
        }),
      ]);
      setMediaUri(uploadedUri);
      setMealSummary(aiResult.mealSummary);
      setItems(aiResult.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not analyze meal photo.', 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSelectPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !firebaseUser) return;
    try {
      const compressed = await compressImageFile(file, 960, 0.8);
      await runPhotoAnalysis(compressed.dataUrl, compressed.mimeType);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read selected photo.', 'error');
    }
  };

  const handleShutterTap = async () => {
    if (scanMode === 'barcode') {
      if (cameraStatus === 'ready' && videoRef.current) {
        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => BrowserBarcodeDetector;
          }
        ).BarcodeDetector;
        if (DetectorCtor) {
          try {
            const detector = new DetectorCtor({
              formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'],
            });
            const found = await detector.detect(videoRef.current);
            const rawCode = found.find((b) => Boolean(b.rawValue))?.rawValue?.trim();
            if (rawCode) {
              await handleDetectedBarcode(rawCode);
              return;
            }
          } catch {
            // Fall through to barcode modal
          }
        }
      }
      onOpenBarcodeModal?.();
      return;
    }

    if (cameraStatus === 'ready' && videoRef.current && videoRef.current.videoWidth > 0) {
      const vid = videoRef.current;
      const scale = vid.videoWidth > 900 ? 900 / vid.videoWidth : 1;
      const width = Math.max(1, Math.round(vid.videoWidth * scale));
      const height = Math.max(1, Math.round(vid.videoHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(vid, 0, 0, width, height);
        let dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        if (dataUrl.length > BLUEPRINT_LIMITS.MEDIA_DATA_URL_MAX) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.55);
        }
        await runPhotoAnalysis(dataUrl, 'image/jpeg');
        return;
      }
    }

    captureInputRef.current?.click();
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    const next = !torchOn;
    if (track) {
      try {
        await track.applyConstraints({
          advanced: [{ torch: next } as MediaTrackConstraintSet],
        });
        setTorchOn(next);
        return;
      } catch {
        // Torch unsupported on this camera/browser
      }
    }
    showToast('Camera flash is not supported on this device/browser.', 'info');
  };

  const handleRetake = () => {
    setPreviewDataUrl(null);
    setMediaUri('');
    setMealSummary('');
    setItems([]);
    setEditingId(null);
  };

  const totalKcal = items.reduce((s, it) => s + it.calories * it.quantity, 0);
  const totalProtein = items.reduce((s, it) => s + it.protein * it.quantity, 0);
  const unmatchedCount = items.filter((it) => it.isEstimate).length;

  const handleLogAll = async () => {
    if (!firebaseUser || items.length === 0) return;
    setSaving(true);
    try {
      const photoUrl = mediaUri || '';
      const resolvedFoodIds = new Map<string, string>();
      if (saveUnmatchedToFoods) {
        for (const it of items) {
          if (it.isEstimate && !it.matchedFoodId) {
            const createdId = await createCustomFood({
              ownerId: firebaseUser.uid,
              name: it.name,
              servingLabel: it.servingLabel || '1 serving',
              servingGrams: 100,
              calories: it.calories,
              protein: it.protein,
              carbs: it.carbs,
              fat: it.fat,
              category: 'AI Estimate',
              isFavorite: false,
            });
            resolvedFoodIds.set(it.id, createdId);
          }
        }
      }

      await Promise.all(
        items.map((it) => {
          const matchedId = it.matchedFoodId || resolvedFoodIds.get(it.id);
          return createMealLog({
            userId: firebaseUser.uid,
            trainerId: activeLink?.trainerId || '',
            sharedWithTrainer: Boolean(activeLink?.shareFood),
            logDate: selectedDate || todayDateIso(),
            mealSlot,
            slotLabel: activeSlotMeta?.label,
            mealTime: activeSlotMeta?.timeLabel,
            foodName: it.name,
            servingLabel: `${it.quantity} × ${it.servingLabel}`,
            quantity: it.quantity,
            calories: it.calories * it.quantity,
            protein: it.protein * it.quantity,
            carbs: it.carbs * it.quantity,
            fat: it.fat * it.quantity,
            source: 'ai_photo',
            status: 'logged',
            isEstimate: Boolean(it.isEstimate),
            ...(matchedId ? { matchedFoodId: matchedId } : {}),
            photoUrl,
          });
        })
      );
      showToast(`Logged ${items.length} items (${totalKcal} kcal)`, 'success');
      setCurrentView('client_nutrition');
    } catch {
      showToast('Could not save meal items.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!previewDataUrl) {
    return (
      <div className="min-h-[100dvh] w-full max-w-[430px] md:max-w-[540px] mx-auto bg-black text-white flex flex-col relative overflow-hidden">
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          onChange={handleSelectPhoto}
          className="hidden"
        />
        <input
          ref={captureInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleSelectPhoto}
          className="hidden"
        />

        {/* Viewfinder Container */}
        <div className="relative flex-1 flex flex-col justify-between bg-[#0E1116] overflow-hidden">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover ${
              facingMode === 'user' ? '-scale-x-100' : ''
            } ${cameraStatus === 'ready' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Top & Bottom Scrims for Contrast */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/75" />

          {/* Top Bar */}
          <header className="relative z-20 px-4 pt-4 pb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setCurrentView('client_nutrition')}
              aria-label="Close camera"
              className="w-11 h-11 rounded-full bg-black/35 backdrop-blur-md text-white flex items-center justify-center active:scale-95 transition-transform"
            >
              <Icon name="close" className="text-[22px]" />
            </button>

            <div className="flex flex-col items-center">
              <span className="font-display text-[22px] font-bold tracking-tight text-white drop-shadow-sm">
                Calotrix
              </span>
              <span className="text-label-sm text-white/75">
                {activeSlotMeta?.label || 'Meal'}
              </span>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setSlotPickerOpen((prev) => !prev)}
                aria-label="Choose meal slot"
                aria-expanded={slotPickerOpen}
                className="w-11 h-11 rounded-full bg-white/15 backdrop-blur-md border border-white/15 text-white flex items-center justify-center active:scale-95 transition-transform"
              >
                <Icon name="layers" className="text-[20px]" />
              </button>

              {slotPickerOpen && (
                <div className="absolute right-0 top-full mt-2 w-48 rounded-lg bg-[#171B22]/95 backdrop-blur-md border border-white/15 shadow-2xl py-1.5 z-30">
                  <p className="px-3 py-1 text-label-sm uppercase tracking-wider text-white/55">
                    Log to slot
                  </p>
                  {mealSlotConfigs.map((slot) => {
                    const selected = slot.id === mealSlot;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => {
                          setMealSlot(slot.id);
                          setSlotPickerOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-label-md flex items-center justify-between ${
                          selected ? 'text-dark-primary font-semibold bg-white/10' : 'text-white/90 hover:bg-white/5'
                        }`}
                      >
                        <span className="truncate">{slot.label}</span>
                        {selected && <Icon name="check" className="text-[16px]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </header>

          {/* Center Viewfinder Corner Brackets / Fallback */}
          <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-8">
            <div
              className={`relative w-full max-w-[295px] transition-all duration-200 ${
                scanMode === 'barcode' ? 'h-[175px]' : 'aspect-[4/4.3]'
              }`}
            >
              <span className="absolute top-0 left-0 w-9 h-9 border-t-[3px] border-l-[3px] border-white rounded-tl-xl" />
              <span className="absolute top-0 right-0 w-9 h-9 border-t-[3px] border-r-[3px] border-white rounded-tr-xl" />
              <span className="absolute bottom-0 left-0 w-9 h-9 border-b-[3px] border-l-[3px] border-white rounded-bl-xl" />
              <span className="absolute bottom-0 right-0 w-9 h-9 border-b-[3px] border-r-[3px] border-white rounded-br-xl" />

              {scanMode === 'barcode' && (
                <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 h-0.5 bg-dark-primary/85 shadow-[0_0_12px_rgba(198,242,78,0.85)]" />
              )}

              {cameraStatus !== 'ready' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4 gap-3">
                  <Icon
                    name={cameraStatus === 'initializing' ? 'photo_camera' : 'no_photography'}
                    className="text-[36px] text-white/75"
                  />
                  <p className="text-label-md text-white/85">
                    {cameraStatus === 'initializing'
                      ? 'Starting camera...'
                      : 'Camera unavailable or permission blocked'}
                  </p>
                  {cameraStatus === 'unavailable' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-md bg-dark-primary text-dark-on-primary text-label-sm font-semibold"
                      >
                        Upload photo
                      </button>
                      <button
                        type="button"
                        onClick={() => setCameraRetryTick((n) => n + 1)}
                        className="px-3 py-2 rounded-md bg-white/15 border border-white/25 text-white text-label-sm font-semibold"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {scanMode === 'barcode' && (
              <button
                type="button"
                onClick={() => onOpenBarcodeModal?.()}
                className="mt-4 px-4 py-2 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-label-md font-medium text-white hover:border-dark-primary transition-colors"
              >
                Enter barcode manually
              </button>
            )}

            {scanMode === 'label' && (
              <span className="mt-4 px-3.5 py-1.5 rounded-full bg-black/50 backdrop-blur-md text-label-sm text-white/90">
                Align Nutrition Facts label inside frame
              </span>
            )}
          </div>

          {/* Floating 4-Card Mode Selector Row (Food Scan | Label | Barcode | Photos) */}
          <div className="relative z-20 px-3 pb-4">
            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setScanMode('food')}
                className={`min-h-[70px] rounded-xl px-1.5 py-2.5 backdrop-blur-md flex flex-col items-center justify-center gap-1.5 transition-all ${
                  scanMode === 'food'
                    ? 'bg-white/20 border-2 border-white text-white shadow-md'
                    : 'bg-black/45 border border-white/20 text-white/85 hover:bg-black/60'
                }`}
              >
                <Icon name="center_focus_weak" className="text-[22px]" />
                <span className="text-label-sm font-medium whitespace-nowrap">Food Scan</span>
              </button>

              <button
                type="button"
                onClick={() => setScanMode('label')}
                className={`min-h-[70px] rounded-xl px-1.5 py-2.5 backdrop-blur-md flex flex-col items-center justify-center gap-1.5 transition-all ${
                  scanMode === 'label'
                    ? 'bg-white/20 border-2 border-white text-white shadow-md'
                    : 'bg-black/45 border border-white/20 text-white/85 hover:bg-black/60'
                }`}
              >
                <Icon name="dehaze" className="text-[22px]" />
                <span className="text-label-sm font-medium whitespace-nowrap">Label</span>
              </button>

              <button
                type="button"
                onClick={() => setScanMode('barcode')}
                className={`min-h-[70px] rounded-xl px-1.5 py-2.5 backdrop-blur-md flex flex-col items-center justify-center gap-1.5 transition-all ${
                  scanMode === 'barcode'
                    ? 'bg-white/20 border-2 border-white text-white shadow-md'
                    : 'bg-black/45 border border-white/20 text-white/85 hover:bg-black/60'
                }`}
              >
                <svg viewBox="0 0 24 20" className="w-[22px] h-[20px]" fill="none" aria-hidden="true">
                  <path
                    d="M3 3V17M7 3V17M11 3V17M15 3V17M19 3V17"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
                <span className="text-label-sm font-medium whitespace-nowrap">Barcode</span>
              </button>

              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="min-h-[70px] rounded-xl px-1.5 py-2.5 backdrop-blur-md bg-black/45 border border-white/20 text-white/85 hover:bg-black/60 flex flex-col items-center justify-center gap-1.5 transition-all"
              >
                <Icon name="photo_library" className="text-[22px]" />
                <span className="text-label-sm font-medium whitespace-nowrap">Photos</span>
              </button>
            </div>
          </div>
        </div>

        {/* Black Bottom Shutter Footer */}
        <footer className="relative z-20 bg-black px-6 pt-5 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] flex items-center justify-between">
          <div className="w-12 flex items-center justify-start">
            <button
              type="button"
              onClick={handleToggleTorch}
              aria-label="Toggle flash"
              className={`w-11 h-11 rounded-full flex items-center justify-center active:scale-95 transition-transform ${
                torchOn ? 'text-dark-primary bg-white/10' : 'text-white/90 hover:bg-white/10'
              }`}
            >
              <Icon name={torchOn ? 'flash_on' : 'bolt'} className="text-[24px]" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleShutterTap}
            aria-label={scanMode === 'barcode' ? 'Scan barcode' : 'Capture photo'}
            className="w-[74px] h-[74px] rounded-full border-[3px] border-white p-1 flex items-center justify-center active:scale-90 transition-transform"
          >
            <span className="w-full h-full rounded-full bg-white" />
          </button>

          <div className="w-12 flex items-center justify-end">
            <button
              type="button"
              onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
              aria-label="Switch camera"
              className="w-11 h-11 rounded-full text-white/80 hover:bg-white/10 flex items-center justify-center active:scale-95 transition-transform"
            >
              <Icon name="cameraswitch" className="text-[22px]" />
            </button>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleRetake}
          aria-label="Retake photo"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">
          {scanMode === 'label' ? 'Nutrition label review' : 'Snap a meal'}
        </h1>
        <select
          value={mealSlot}
          onChange={(e) => setMealSlot(e.target.value as MealSlot)}
          className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md max-w-[140px]"
        >
          {mealSlotConfigs.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          onChange={handleSelectPhoto}
          className="hidden"
        />

        <div className="relative rounded-xl overflow-hidden border border-light-border dark:border-dark-border bg-black aspect-[4/3]">
            <img src={previewDataUrl} alt="Meal preview" className="w-full h-full object-cover" />
            {items.map((it, idx) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setEditingId(it.id)}
                style={{ left: `${it.xPercent}%`, top: `${it.yPercent}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-headline text-label-md font-bold shadow-md border-2 border-white dark:border-dark-background"
              >
                {idx + 1}
              </button>
            ))}
            {analyzing && (
              <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2 text-white">
                <Icon name="auto_awesome" className="text-[32px] animate-pulse text-dark-primary" />
                <p className="font-headline text-title-md">
                  {scanMode === 'label'
                    ? 'Reading nutrition label...'
                    : 'Identifying foods & portions...'}
                </p>
              </div>
            )}
          </div>

          {mealSummary && (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-headline text-title-md truncate">{mealSummary}</p>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  {totalKcal} kcal · {totalProtein} g protein
                </p>
              </div>
              <button
                type="button"
                onClick={handleRetake}
                className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md shrink-0"
              >
                Retake
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2">
            {items.map((it, idx) => {
              const isEditing = editingId === it.id;
              const catalogSuggestions = isEditing
                ? allFoods
                    .filter((f) => f.name.toLowerCase().includes(it.name.trim().toLowerCase().split(' ')[0] || ''))
                    .slice(0, 4)
                : [];

                return (
                  <div
                    key={it.id}
                    className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-body-md font-medium truncate">{it.name}</p>
                            {it.isEstimate ? (
                              <span className="px-1.5 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                                Estimate-quality
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded-sm bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success text-label-sm font-semibold">
                                Verified match
                              </span>
                            )}
                          </div>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {it.servingLabel} · {it.calories * it.quantity} kcal · P {it.protein * it.quantity}g
                            {it.matchedFoodName && it.matchedFoodName !== it.name ? ` · ${it.matchedFoodName}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setItems((prev) =>
                              prev
                                .map((p) => (p.id === it.id ? { ...p, quantity: Math.max(0, p.quantity - 1) } : p))
                                .filter((p) => p.quantity > 0)
                            )
                          }
                          className="w-8 h-8 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
                        >
                          -
                        </button>
                        <span className="w-6 text-center text-label-md font-semibold tabular-nums">{it.quantity}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setItems((prev) =>
                              prev.map((p) => (p.id === it.id ? { ...p, quantity: p.quantity + 1 } : p))
                            )
                          }
                          className="w-8 h-8 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(isEditing ? null : it.id)}
                          className="px-2 py-1 text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                        >
                          {isEditing ? 'Done' : 'Edit'}
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="flex flex-col gap-2 pt-2 border-t border-light-border dark:border-dark-border">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={it.name}
                            onChange={(e) => {
                              const nextName = e.target.value;
                              const m = matchFoodInCatalog(nextName, allFoods);
                              setItems((prev) =>
                                prev.map((p) =>
                                  p.id === it.id
                                    ? {
                                        ...p,
                                        name: nextName,
                                        matchedFoodId: m.food?.id,
                                        matchedFoodName: m.food?.name,
                                        isEstimate: !(m.food && m.confidence >= 0.7),
                                      }
                                    : p
                                )
                              );
                            }}
                            className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-md"
                          />
                          <input
                            type="number"
                            value={it.calories}
                            onChange={(e) =>
                              setItems((prev) =>
                                prev.map((p) =>
                                  p.id === it.id
                                    ? { ...p, calories: Number(e.target.value) || 0, isEstimate: true }
                                    : p
                                )
                              )
                            }
                            className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-md tabular-nums"
                          />
                        </div>
                        {catalogSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {catalogSuggestions.map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() =>
                                  setItems((prev) =>
                                    prev.map((p) =>
                                      p.id === it.id
                                        ? {
                                            ...p,
                                            name: f.name,
                                            servingLabel: f.servingLabel,
                                            calories: f.calories,
                                            protein: f.protein,
                                            carbs: f.carbs,
                                            fat: f.fat,
                                            matchedFoodId: f.id,
                                            matchedFoodName: f.name,
                                            isEstimate: !f.verified,
                                          }
                                        : p
                                    )
                                  )
                                }
                                className="px-2 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
                              >
                                Match: {f.name} ({f.calories} kcal)
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {unmatchedCount > 0 && (
              <label className="flex items-center gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary px-1">
                <input
                  type="checkbox"
                  checked={saveUnmatchedToFoods}
                  onChange={(e) => setSaveUnmatchedToFoods(e.target.checked)}
                  className="accent-light-primary dark:accent-dark-primary"
                />
                <span>Also save {unmatchedCount} unmatched estimate(s) to My Foods</span>
              </label>
            )}

            {items.length > 0 && (
              <button
                type="button"
                disabled={saving || analyzing}
                onClick={handleLogAll}
                className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
              >
                {saving ? 'Logging...' : `Log ${items.length} items (${totalKcal} kcal)`}
              </button>
            )}
      </main>
    </div>
  );
};

// 4. Today's Meals from Coach
export const ClientCoachMealsView: React.FC = () => {
  const {
    firebaseUser,
    selectedDate,
    dietPlans,
    recipes,
    clientLinks,
    setSelectedMealSlot,
    setMealSwapContext,
    setSelectedRecipe,
    setCurrentView,
    showToast,
  } = useApp();

  const [ateOtherIdx, setAteOtherIdx] = useState<number | null>(null);
  const [otherFoodName, setOtherFoodName] = useState('');
  const [otherCalories, setOtherCalories] = useState('');

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const assignedDiet = dietPlans.find((d) => !d.isTemplate && d.status === 'active');
  const todayDay = assignedDiet?.days?.[0];

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3">
        <button
          type="button"
          onClick={() => setCurrentView('client_home')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <div>
          <h1 className="font-headline text-headline-lg">Today&apos;s meals from coach</h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            {activeLink ? `Plan by ${activeLink.trainerName}` : assignedDiet?.title || 'Coach nutrition plan'}
          </p>
        </div>
      </header>

      <main className="px-page-margin pb-12 flex-1 flex flex-col gap-3">
        {!todayDay ? (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center flex flex-col gap-3">
            <p className="text-body-md">No coach diet plan assigned yet.</p>
            <button
              type="button"
              onClick={() => setCurrentView('client_nutrition')}
              className="mx-auto px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
            >
              Go to Nutrition log
            </button>
          </div>
        ) : (
          todayDay.meals.map((meal, idx) => (
            <article
              key={`${meal.slot}-${idx}`}
              className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                    {meal.slotLabel || meal.slot} · {meal.timeLabel}
                  </span>
                  <h2 className="font-headline text-title-md mt-0.5">{meal.summary}</h2>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums mt-0.5">
                    {meal.calories} kcal · P {meal.protein}g · C {meal.carbs}g · F {meal.fat}g
                  </p>
                </div>
              </div>

              {meal.coachNote && (
                <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised px-3 py-2 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  Coach note: {meal.coachNote}
                </p>
              )}

              {meal.alternatives && meal.alternatives.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Swap options:
                  </span>
                  {meal.alternatives.map((alt, ai) => (
                    <button
                      key={ai}
                      type="button"
                      onClick={async () => {
                        if (!firebaseUser) return;
                        await createMealLog({
                          userId: firebaseUser.uid,
                          trainerId: activeLink?.trainerId || '',
                          sharedWithTrainer: Boolean(activeLink?.shareFood),
                          logDate: selectedDate || todayDateIso(),
                          mealSlot: meal.slot,
                          slotLabel: meal.slotLabel,
                          mealTime: meal.timeLabel,
                          foodName: alt,
                          servingLabel: 'Coach alternative',
                          quantity: 1,
                          calories: meal.calories,
                          protein: meal.protein,
                          carbs: meal.carbs,
                          fat: meal.fat,
                          source: 'coach_plan',
                          status: 'swapped',
                          isEstimate: true,
                          replacedPlannedFood: meal.summary,
                        });
                        showToast(`Logged alternative: ${alt}`, 'success');
                      }}
                      className="px-2.5 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm hover:border-light-primary dark:hover:border-dark-primary"
                    >
                      {alt}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (!firebaseUser) return;
                    await createMealLog({
                      userId: firebaseUser.uid,
                      trainerId: activeLink?.trainerId || '',
                      sharedWithTrainer: Boolean(activeLink?.shareFood),
                      logDate: selectedDate || todayDateIso(),
                      mealSlot: meal.slot,
                      slotLabel: meal.slotLabel,
                      mealTime: meal.timeLabel,
                      foodName: meal.summary,
                      servingLabel: 'Coach meal',
                      quantity: 1,
                      calories: meal.calories,
                      protein: meal.protein,
                      carbs: meal.carbs,
                      fat: meal.fat,
                      source: 'coach_plan',
                      status: 'eaten',
                    });
                    showToast(`Logged ${meal.slotLabel || meal.slot} as eaten`, 'success');
                  }}
                  className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  Log eaten
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAteOtherIdx(ateOtherIdx === idx ? null : idx);
                    setOtherFoodName('');
                    setOtherCalories(String(meal.calories));
                  }}
                  className="min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  Ate other
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (activeLink) {
                      setCurrentView('client_coach_chat');
                    } else {
                      const match = recipes[idx % Math.max(1, recipes.length)] || recipes[0];
                      if (match) {
                        setSelectedRecipe(match);
                        setCurrentView('client_recipe_detail');
                      }
                    }
                  }}
                  className="min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  {activeLink ? 'Ask coach' : 'Recipe'}
                </button>
              </div>

              {ateOtherIdx === idx && (
                <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={otherFoodName}
                      onChange={(e) => setOtherFoodName(e.target.value)}
                      placeholder="What did you eat instead?"
                      className="flex-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                    />
                    <input
                      type="number"
                      value={otherCalories}
                      onChange={(e) => setOtherCalories(e.target.value)}
                      placeholder="kcal"
                      className="w-20 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-md tabular-nums"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!firebaseUser || !otherFoodName.trim()) return;
                        await createMealLog({
                          userId: firebaseUser.uid,
                          trainerId: activeLink?.trainerId || '',
                          sharedWithTrainer: Boolean(activeLink?.shareFood),
                          logDate: selectedDate || todayDateIso(),
                          mealSlot: meal.slot,
                          slotLabel: meal.slotLabel,
                          mealTime: meal.timeLabel,
                          foodName: otherFoodName.trim(),
                          servingLabel: '1 serving',
                          quantity: 1,
                          calories: Number(otherCalories) || meal.calories,
                          protein: meal.protein,
                          carbs: meal.carbs,
                          fat: meal.fat,
                          source: 'manual',
                          status: 'swapped',
                          isEstimate: true,
                          replacedPlannedFood: meal.summary,
                        });
                        setAteOtherIdx(null);
                        showToast(`Logged swap for ${meal.slotLabel || meal.slot}`, 'success');
                      }}
                      className="flex-1 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                    >
                      Save replacement
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMealSlot(meal.slot);
                        setMealSwapContext({ slot: meal.slot, plannedFood: meal.summary });
                        setCurrentView('client_food_search');
                      }}
                      className="px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                    >
                      Search foods
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))
        )}
      </main>
    </div>
  );
};

// 5. Recipe Detail Screen
export const ClientRecipeDetailView: React.FC = () => {
  const {
    firebaseUser,
    selectedDate,
    selectedRecipe,
    recipes,
    bookmarkedRecipeIds,
    clientLinks,
    setCurrentView,
    showToast,
  } = useApp();

  const recipe = selectedRecipe || recipes[0];
  const [servings, setServings] = useState(1);
  const [tab, setTab] = useState<'ingredients' | 'steps'>('ingredients');
  const activeLink = clientLinks.find((l) => l.status === 'active');

  if (!recipe) {
    return null;
  }

  const isBookmarked = bookmarkedRecipeIds.includes(recipe.id);
  const ratio = servings / Math.max(1, recipe.servings || 1);

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <div className="relative h-56 bg-light-surface-raised dark:bg-dark-surface-raised">
        <MediaImage src={recipe.photoUrl} alt={recipe.title} className="w-full h-full object-cover" />
        <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setCurrentView('client_nutrition')}
            aria-label="Back"
            className="w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center"
          >
            <Icon name="arrow_back" />
          </button>
          <button
            type="button"
            onClick={() => firebaseUser && toggleRecipeBookmark(firebaseUser.uid, recipe.id, !isBookmarked)}
            aria-label="Bookmark recipe"
            className="w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center"
          >
            <Icon name={isBookmarked ? 'bookmark' : 'bookmark_border'} filled={isBookmarked} />
          </button>
        </div>
      </div>

      <main className="px-page-margin py-5 flex-1 flex flex-col gap-4">
        <div>
          <h1 className="font-display text-headline-lg">{recipe.title}</h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1 tabular-nums">
            Prep {recipe.prepMin || 5}m · Cook {recipe.cookMin || 10}m · {Math.round(recipe.calories * ratio)} kcal
            {recipe.mode === 'calculated' ? ' · Calculated' : ''}
          </p>
        </div>

        <div className="grid grid-cols-4 gap-2 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 text-center">
          <div>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Calories</p>
            <p className="font-headline text-title-md tabular-nums">{Math.round(recipe.calories * ratio)}</p>
          </div>
          <div>
            <p className="text-label-sm text-light-protein dark:text-dark-protein">Protein</p>
            <p className="font-headline text-title-md tabular-nums">{Math.round(recipe.protein * ratio)} g</p>
          </div>
          <div>
            <p className="text-label-sm text-light-carbs dark:text-dark-carbs">Carbs</p>
            <p className="font-headline text-title-md tabular-nums">{Math.round(recipe.carbs * ratio)} g</p>
          </div>
          <div>
            <p className="text-label-sm text-light-fat dark:text-dark-fat">Fat</p>
            <p className="font-headline text-title-md tabular-nums">{Math.round(recipe.fat * ratio)} g</p>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 py-2.5">
          <span className="text-label-md font-medium">Servings</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setServings((s) => Math.max(1, s - 1))}
              className="w-8 h-8 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
            >
              -
            </button>
            <span className="font-headline text-title-md tabular-nums">{servings}</span>
            <button
              type="button"
              onClick={() => setServings((s) => Math.min(8, s + 1))}
              className="w-8 h-8 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
            >
              +
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => setTab('ingredients')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              tab === 'ingredients' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
            }`}
          >
            Ingredients ({recipe.ingredients.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('steps')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              tab === 'steps' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary' : ''
            }`}
          >
            Steps ({recipe.steps.length})
          </button>
        </div>

        {tab === 'ingredients' ? (
          <ul className="flex flex-col gap-2">
            {recipe.ingredients.map((ing, i) => (
              <li
                key={i}
                className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 text-body-md"
              >
                {ing}
              </li>
            ))}
          </ul>
        ) : (
          <ol className="flex flex-col gap-2">
            {recipe.steps.map((st, i) => (
              <li
                key={i}
                className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex gap-3"
              >
                <span className="w-6 h-6 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-bold flex items-center justify-center shrink-0">
                  {i + 1}
                </span>
                <p className="text-body-md">{st}</p>
              </li>
            ))}
          </ol>
        )}

        <button
          type="button"
          onClick={async () => {
            if (!firebaseUser) return;
            await createMealLog({
              userId: firebaseUser.uid,
              trainerId: activeLink?.trainerId || '',
              sharedWithTrainer: Boolean(activeLink?.shareFood),
              logDate: selectedDate || todayDateIso(),
              mealSlot: 'lunch',
              foodName: recipe.title,
              servingLabel: `${servings} serving(s)`,
              quantity: servings,
              calories: Math.round(recipe.calories * ratio),
              protein: Math.round(recipe.protein * ratio),
              carbs: Math.round(recipe.carbs * ratio),
              fat: Math.round(recipe.fat * ratio),
              source: 'recipe',
              status: 'logged',
              photoUrl: recipe.photoUrl,
            });
            showToast(`Added ${recipe.title} to your meals`, 'success');
            setCurrentView('client_nutrition');
          }}
          className="mt-auto w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Add to my meals ({Math.round(recipe.calories * ratio)} kcal)
        </button>
      </main>
    </div>
  );
};

// 6. Create Recipe Screen (Calculated from ingredients OR Manual macros)
export const ClientCreateRecipeView: React.FC = () => {
  const { firebaseUser, allFoods, setSelectedRecipe, setCurrentView, showToast } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState('');
  const [servings, setServings] = useState(2);
  const [prepMin, setPrepMin] = useState(10);
  const [cookMin, setCookMin] = useState(15);
  const [recipeMode, setRecipeMode] = useState<'calculated' | 'manual'>('calculated');

  // Calculated ingredients state
  const [ingSearch, setIngSearch] = useState('');
  const [ingredientItems, setIngredientItems] = useState<RecipeIngredientItem[]>([]);

  // Manual macros & freeform ingredients state
  const [calories, setCalories] = useState('310');
  const [protein, setProtein] = useState('22');
  const [carbs, setCarbs] = useState('28');
  const [fat, setFat] = useState('10');
  const [ingredients, setIngredients] = useState(['150 g paneer', '1 tsp olive oil']);

  const [steps, setSteps] = useState(['Chop and saute ingredients for 8 minutes.']);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [photoMediaUrl, setPhotoMediaUrl] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const [saving, setSaving] = useState(false);

  const ingMatches = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    const list = q
      ? allFoods.filter((f) => f.name.toLowerCase().includes(q) || (f.category || '').toLowerCase().includes(q))
      : allFoods;
    return list.slice(0, 12);
  }, [allFoods, ingSearch]);

  const calculatedTotals = useMemo(() => {
    const sums = ingredientItems.reduce(
      (acc, it) => ({
        calories: acc.calories + it.calories,
        protein: acc.protein + it.protein,
        carbs: acc.carbs + it.carbs,
        fat: acc.fat + it.fat,
      }),
      { calories: 0, protein: 0, carbs: 0, fat: 0 }
    );
    const srv = Math.max(1, servings);
    return {
      totalCalories: sums.calories,
      perServing: {
        calories: Math.round(sums.calories / srv),
        protein: Math.round(sums.protein / srv),
        carbs: Math.round(sums.carbs / srv),
        fat: Math.round(sums.fat / srv),
      },
    };
  }, [ingredientItems, servings]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    try {
      const compressed = await compressImageFile(file, 800, 0.75);
      setPhotoPreview(compressed.dataUrl);
      const uri = await uploadMediaFile({
        ownerId: firebaseUser.uid,
        category: 'recipe',
        mimeType: compressed.mimeType,
        dataUrl: compressed.dataUrl,
      });
      setPhotoMediaUrl(uri);
      showToast('Recipe photo attached', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not process image.', 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !title.trim()) return;
    if (recipeMode === 'calculated' && ingredientItems.length === 0) {
      showToast('Add at least one food ingredient or switch to Manual macros.', 'error');
      return;
    }
    setSaving(true);
    try {
      const cleanIngredients =
        recipeMode === 'calculated'
          ? ingredientItems.map((it) => `${it.grams} g ${it.name} (${it.calories} kcal)`)
          : ingredients.map((s) => s.trim()).filter(Boolean);
      const cleanSteps = steps.map((s) => s.trim()).filter(Boolean);
      const macros =
        recipeMode === 'calculated'
          ? calculatedTotals.perServing
          : {
              calories: Number(calories) || 0,
              protein: Number(protein) || 0,
              carbs: Number(carbs) || 0,
              fat: Number(fat) || 0,
            };

      const payload = {
        ownerId: firebaseUser.uid,
        title: title.trim(),
        photoUrl: photoMediaUrl,
        servings,
        prepMin,
        cookMin,
        mode: recipeMode,
        calories: macros.calories,
        protein: macros.protein,
        carbs: macros.carbs,
        fat: macros.fat,
        ingredients: cleanIngredients.length ? cleanIngredients : ['1 serving base ingredients'],
        ...(recipeMode === 'calculated' ? { ingredientItems } : {}),
        steps: cleanSteps.length ? cleanSteps : ['Cook and serve hot.'],
        youtubeUrl: youtubeUrl.trim(),
        tags: ['Custom'],
        isPublic: false,
      };
      const id = await saveRecipe(payload);
      setSelectedRecipe({ id, ...payload });
      showToast('Recipe saved!', 'success');
      setCurrentView('client_recipe_detail');
    } catch {
      showToast('Could not save recipe.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between">
        <button
          type="button"
          onClick={() => setCurrentView('client_nutrition')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">Create recipe</h1>
        <div className="w-10" />
      </header>

      <form onSubmit={handleSave} className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <input ref={fileRef} type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="h-36 rounded-lg border border-dashed border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface overflow-hidden flex flex-col items-center justify-center gap-1"
        >
          {photoPreview ? (
            <img src={photoPreview} alt="Recipe upload" className="w-full h-full object-cover" />
          ) : (
            <>
              <Icon name="add_a_photo" className="text-[28px] text-light-text-secondary dark:text-dark-text-secondary" />
              <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Upload dish photo (optional)
              </span>
            </>
          )}
        </button>

        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Recipe name (e.g. High-protein Rajma Bowl)"
          className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3.5 py-2.5 text-body-md"
        />

        <div className="grid grid-cols-3 gap-2">
          <label className="text-label-sm">
            Servings
            <input
              type="number"
              min={1}
              value={servings}
              onChange={(e) => setServings(Math.max(1, Number(e.target.value)))}
              className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 tabular-nums"
            />
          </label>
          <label className="text-label-sm">
            Prep (min)
            <input
              type="number"
              min={0}
              value={prepMin}
              onChange={(e) => setPrepMin(Number(e.target.value) || 0)}
              className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 tabular-nums"
            />
          </label>
          <label className="text-label-sm">
            Cook (min)
            <input
              type="number"
              min={0}
              value={cookMin}
              onChange={(e) => setCookMin(Number(e.target.value) || 0)}
              className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 tabular-nums"
            />
          </label>
        </div>

        {/* Recipe Mode Switch */}
        <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => setRecipeMode('calculated')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              recipeMode === 'calculated'
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-text-secondary dark:text-dark-text-secondary'
            }`}
          >
            Calculated macros
          </button>
          <button
            type="button"
            onClick={() => setRecipeMode('manual')}
            className={`py-2 rounded-sm text-label-md font-semibold ${
              recipeMode === 'manual'
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-text-secondary dark:text-dark-text-secondary'
            }`}
          >
            Manual macros
          </button>
        </div>

        {recipeMode === 'calculated' ? (
          <div className="flex flex-col gap-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
            <div className="grid grid-cols-4 gap-2 text-center pb-2 border-b border-light-border dark:border-dark-border">
              <div>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">kcal / srv</p>
                <p className="font-headline text-title-md tabular-nums">{calculatedTotals.perServing.calories}</p>
              </div>
              <div>
                <p className="text-label-sm text-light-protein dark:text-dark-protein">Protein</p>
                <p className="font-headline text-title-md tabular-nums">{calculatedTotals.perServing.protein}g</p>
              </div>
              <div>
                <p className="text-label-sm text-light-carbs dark:text-dark-carbs">Carbs</p>
                <p className="font-headline text-title-md tabular-nums">{calculatedTotals.perServing.carbs}g</p>
              </div>
              <div>
                <p className="text-label-sm text-light-fat dark:text-dark-fat">Fat</p>
                <p className="font-headline text-title-md tabular-nums">{calculatedTotals.perServing.fat}g</p>
              </div>
            </div>

            {ingredientItems.length > 0 && (
              <ul className="flex flex-col gap-1.5">
                {ingredientItems.map((it, idx) => (
                  <li
                    key={`${it.foodId}-${idx}`}
                    className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised px-2.5 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-label-md font-medium truncate">{it.name}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        {it.calories} kcal · P {it.protein}g
                      </p>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={it.grams}
                      onChange={(e) => {
                        const nextG = Math.max(1, Number(e.target.value) || 1);
                        const sourceFood = allFoods.find((f) => f.id === it.foodId);
                        const scaled = sourceFood
                          ? scaleFoodByGrams(sourceFood, nextG)
                          : {
                              calories: Math.round((it.calories * nextG) / Math.max(1, it.grams)),
                              protein: Math.round((it.protein * nextG) / Math.max(1, it.grams)),
                              carbs: Math.round((it.carbs * nextG) / Math.max(1, it.grams)),
                              fat: Math.round((it.fat * nextG) / Math.max(1, it.grams)),
                            };
                        setIngredientItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, grams: nextG, ...scaled } : row))
                        );
                      }}
                      aria-label={`${it.name} grams`}
                      className="w-16 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-1.5 py-1 text-label-sm tabular-nums text-center"
                    />
                    <span className="text-label-sm">g</span>
                    <button
                      type="button"
                      onClick={() => setIngredientItems((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${it.name}`}
                    >
                      <Icon name="close" className="text-[16px]" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <input
              type="search"
              value={ingSearch}
              onChange={(e) => setIngSearch(e.target.value)}
              placeholder="Search foods to add as ingredients..."
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
            <div className="max-h-36 overflow-y-auto flex flex-col gap-1">
              {ingMatches.map((food) => {
                const defaultG = food.servingGrams || 100;
                const scaled = scaleFoodByGrams(food, defaultG);
                return (
                  <button
                    key={food.id}
                    type="button"
                    onClick={() =>
                      setIngredientItems((prev) => [
                        ...prev,
                        {
                          foodId: food.id,
                          name: food.name,
                          grams: defaultG,
                          measureLabel: food.servingLabel,
                          ...scaled,
                        },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left text-label-sm flex justify-between gap-2"
                  >
                    <span className="truncate">{food.name}</span>
                    <span className="tabular-nums shrink-0">
                      + {defaultG}g ({scaled.calories} kcal)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2">
              <label className="text-label-sm">
                kcal / srv
                <input
                  type="number"
                  value={calories}
                  onChange={(e) => setCalories(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-2 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                P (g)
                <input
                  type="number"
                  value={protein}
                  onChange={(e) => setProtein(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-2 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                C (g)
                <input
                  type="number"
                  value={carbs}
                  onChange={(e) => setCarbs(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-2 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                F (g)
                <input
                  type="number"
                  value={fat}
                  onChange={(e) => setFat(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-2 tabular-nums"
                />
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-label-md font-semibold">Ingredients</span>
                <button
                  type="button"
                  onClick={() => setIngredients((prev) => [...prev, ''])}
                  className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                >
                  + Add row
                </button>
              </div>
              {ingredients.map((ing, i) => (
                <input
                  key={i}
                  type="text"
                  value={ing}
                  onChange={(e) =>
                    setIngredients((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))
                  }
                  placeholder={`Ingredient ${i + 1}`}
                  className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
                />
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-label-md font-semibold">Steps</span>
            <button
              type="button"
              onClick={() => setSteps((prev) => [...prev, ''])}
              className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
            >
              + Add step
            </button>
          </div>
          {steps.map((st, i) => (
            <input
              key={i}
              type="text"
              value={st}
              onChange={(e) => setSteps((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))}
              placeholder={`Step ${i + 1}`}
              className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
          ))}
        </div>

        <input
          type="url"
          value={youtubeUrl}
          onChange={(e) => setYoutubeUrl(e.target.value)}
          placeholder="YouTube video URL (optional)"
          className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2.5 text-label-md"
        />

        <button
          type="submit"
          disabled={saving}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save recipe'}
        </button>
      </form>
    </div>
  );
};
