import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { matchFoodInCatalog, scaleFoodByGrams } from '../../data/catalog.ts';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
import { analyzeMealPhotoWithAI } from '../../services/aiService.ts';
import {
  analyzeMealApi,
  lookupBarcodeApi,
  readBarcodeImageApi,
  resolveFoodQueryAiApi,
  scanNutritionLabelApi,
} from '../../services/api/index.ts';
import {
  createCustomFood,
  createMealLog,
  createSavedMeal,
  deleteMealLog,
  deleteRecipe,
  deleteSavedMeal,
  getWaterLogStats,
  recordFoodRecentUsage,
  saveRecipe,
  softDeleteCustomFood,
  toggleFoodFavoriteRecord,
  toggleRecipeBookmark,
  updateCustomFood,
  updateSavedMeal,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import {
  getLearnedQueryAliases,
  recordFoodSearchAnalytics,
} from '../../services/foodAnalyticsService.ts';
import { makeClientRequestId } from '../../services/offlineFoodQueue.ts';
import { uploadMediaFile } from '../../services/storageService.ts';
import {
  AiDetectedFoodItem,
  BLUEPRINT_LIMITS,
  BudgetPreference,
  DEFAULT_MEAL_SLOTS,
  DietCustomizationLevel,
  EXTRA_MEAL_SLOT_PRESETS,
  FoodAllergenTag,
  FoodItem,
  FoodReliabilityLabel,
  LabelScanResult,
  MealLog,
  MealSlot,
  MealSlotConfig,
  PreparationState,
  RecipeIngredientItem,
  SavedMeal,
  SavedMealItem,
  SmartMealRecommendation,
} from '../../types/calotrix.ts';
import {
  buildPortionOptions,
  getLastUsedPortion,
  saveLastUsedPortion,
  scaleFoodWithServings,
} from '../../utils/foodPortionEngine.ts';
import { resolveFoodQueryDeterministic } from '../../utils/foodQueryEngine.ts';
import { compressImageFile, dateOffsetIso, formatReadableDate, todayDateIso } from '../../utils/image.ts';
import {
  ALL_FOOD_ALLERGENS,
  COMMON_DIET_TYPES,
  estimateFoodFiberG,
  findSmartMealSubstitutions,
  generateSmartMealRecommendations,
  inferPreparationState,
  isFoodCompatibleWithProfile,
  isTextCompatibleWithDietAndAllergies,
  rawVsCookedConversion,
  substituteSavedMeal,
  type UserNutritionPreferences,
} from '../../utils/nutritionIntelligence.ts';
import { ClientBottomNav, ConfirmDialog, Icon, MediaImage } from '../shared/CommonUI.tsx';
import { FoodDetailSheet } from './FoodDetailSheet.tsx';
import { WaterGlassIcon } from './WaterView.tsx';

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
    savedMeals,
    recipes,
    allFoods,
    mealSlotConfigs,
    waterLogs,
    dietResolution,
    nutritionReport,
    generatingDietPlan,
    generateAndActivateAiDietPlan,
    weeklySummaries,
    clientLinks,
    setSelectedMealSlot,
    setMealSwapContext,
    setSelectedRecipe,
    setCurrentView,
    openAiAssistant,
    showToast,
  } = useApp();

  const [mode, setMode] = useState<'eaten' | 'plan'>('eaten');
  const [planDayIdx, setPlanDayIdx] = useState(0);
  const [slotEditorOpen, setSlotEditorOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);
  const [dietGenOpen, setDietGenOpen] = useState(false);

  const [dietTypeDraft, setDietTypeDraft] = useState<string>(
    profile?.dietType || 'Mixed'
  );
  const [allergiesDraft, setAllergiesDraft] = useState<string[]>(profile?.foodAllergies || []);
  const [dislikedDraft, setDislikedDraft] = useState<string>(
    (profile?.dislikedFoods || []).join(', ')
  );
  const [pantryDraft, setPantryDraft] = useState<string>(
    (profile?.availableIngredients || []).join(', ')
  );
  const [budgetDraft, setBudgetDraft] = useState<BudgetPreference>(
    profile?.budgetPreference || 'balanced'
  );
  const [budgetInrDraft, setBudgetInrDraft] = useState<string>(
    profile?.dailyFoodBudgetInr ? String(profile.dailyFoodBudgetInr) : ''
  );
  const [savingPrefs, setSavingPrefs] = useState(false);

  // AI Diet Plan Generator inputs
  const [genGoal, setGenGoal] = useState<string>(profile?.goal || 'lose_fat');
  const [genMode, setGenMode] = useState<DietCustomizationLevel>('beginner');
  const [genMealsCount, setGenMealsCount] = useState<number>(
    profile?.mealsPerDayPreference || 4
  );
  const [genNotes, setGenNotes] = useState<string>('');

  const [draftSlots, setDraftSlots] = useState<MealSlotConfig[]>(mealSlotConfigs);
  const [customSlotName, setCustomSlotName] = useState('');
  const [customSlotTime, setCustomSlotTime] = useState('9:30 pm');
  const [savingSlots, setSavingSlots] = useState(false);

  const { limits } = useEntitlements();
  const today = selectedDate || todayDateIso();
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const userPrefs: UserNutritionPreferences = useMemo(
    () => ({
      dietType: profile?.dietType || 'Mixed',
      foodAllergies: profile?.foodAllergies,
      dislikedFoods: profile?.dislikedFoods,
      availableIngredients: profile?.availableIngredients,
      budgetPreference: profile?.budgetPreference,
      dailyFoodBudgetInr: profile?.dailyFoodBudgetInr,
    }),
    [profile]
  );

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

  const assignedDiet = dietResolution.activePlan;
  const dayPlan = assignedDiet?.days?.[planDayIdx] || assignedDiet?.days?.[0];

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
          fiber: Number(
            (
              acc.fiber +
              (typeof m.fiber === 'number'
                ? m.fiber
                : estimateFoodFiberG({
                    name: m.foodName,
                    servingLabel: m.servingLabel,
                    calories: m.calories,
                    protein: m.protein,
                    carbs: m.carbs,
                    fat: m.fat,
                  }))
            ).toFixed(1)
          ),
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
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
          fiber: Number(
            (
              acc.fiber +
              (typeof m.fiber === 'number'
                ? m.fiber
                : estimateFoodFiberG({
                    name: m.summary,
                    servingLabel: '1 serving',
                    calories: m.calories,
                    protein: m.protein,
                    carbs: m.carbs,
                    fat: m.fat,
                  }))
            ).toFixed(1)
          ),
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
      ),
    [dayPlan]
  );

  const shownTotals = mode === 'plan' && dayPlan ? planTotals : eatenTotals;
  const calTarget = profile?.calorieTarget || 2200;
  const fiberTarget = profile?.fiberTargetG || assignedDiet?.targetFiberG || 28;
  const waterStats = getWaterLogStats(
    waterLogs.find((w) => w.logDate === today) || null,
    profile?.waterGoalMl
  );

  const smartRecSlot: MealSlot = useMemo(() => {
    const hr = new Date().getHours();
    return hr < 11 ? 'breakfast' : hr < 15 ? 'lunch' : hr < 19 ? 'snack' : 'dinner';
  }, []);

  const smartRecommendations = useMemo(() => {
    return generateSmartMealRecommendations({
      remainingCalories: Math.max(150, calTarget - eatenTotals.calories),
      remainingProtein: Math.max(0, (profile?.proteinTarget || 140) - eatenTotals.protein),
      remainingCarbs: Math.max(0, (profile?.carbsTarget || 250) - eatenTotals.carbs),
      remainingFat: Math.max(0, (profile?.fatTarget || 70) - eatenTotals.fat),
      remainingFiber: Math.max(0, Math.round(fiberTarget - eatenTotals.fiber)),
      slot: smartRecSlot,
      catalogFoods: allFoods,
      savedMeals,
      recipes,
      mealHistory: mealLogs,
      activeDietPlan: assignedDiet,
      preferences: userPrefs,
      limit: 3,
    });
  }, [
    calTarget,
    eatenTotals,
    profile,
    fiberTarget,
    smartRecSlot,
    allFoods,
    savedMeals,
    recipes,
    mealLogs,
    assignedDiet,
    userPrefs,
  ]);

  const handleSavePreferences = async () => {
    if (!firebaseUser) return;
    setSavingPrefs(true);
    try {
      const cleanList = (txt: string) =>
        txt
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      const parsedBudget = budgetInrDraft.trim() ? Math.max(50, Math.round(Number(budgetInrDraft) || 0)) : undefined;
      await updateUserProfile(firebaseUser.uid, {
        dietType: dietTypeDraft,
        foodAllergies: allergiesDraft,
        dislikedFoods: cleanList(dislikedDraft),
        availableIngredients: cleanList(pantryDraft),
        budgetPreference: budgetDraft,
        ...(parsedBudget ? { dailyFoodBudgetInr: parsedBudget } : {}),
      });
      setPrefsOpen(false);
      showToast('Dietary preferences & allergies updated', 'success');
    } catch {
      showToast('Could not update preferences.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleQuickLogRec = async (rec: SmartMealRecommendation) => {
    if (!firebaseUser) return;
    try {
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: today,
        mealSlot: smartRecSlot,
        matchedFoodId: rec.foodId,
        foodName: rec.name,
        servingLabel: rec.servingLabel,
        quantity: 1,
        calories: rec.calories,
        protein: rec.protein,
        carbs: rec.carbs,
        fat: rec.fat,
        fiber: rec.fiber,
        preparationState: rec.preparationState,
        reliabilityLabel: rec.reliabilityLabel,
        isEstimate: rec.isEstimate,
        source: rec.kind === 'saved_meal' ? 'saved_meal' : rec.kind === 'recipe' ? 'recipe' : 'manual',
        status: 'logged',
      });
      showToast(`Logged ${rec.name} (${rec.calories} kcal)`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not log meal.', 'error');
    }
  };

  const handleDeleteLog = async (item: MealLog) => {
    try {
      await deleteMealLog(item.id);
      showToast(`Removed ${item.foodName}`, 'info', async () => {
        if (!firebaseUser) return;
        try {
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
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not restore meal.', 'error');
        }
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete meal.', 'error');
    }
  };

  const handleSaveSlots = async () => {
    if (!firebaseUser) return;
    setSavingSlots(true);
    try {
      const cleaned = draftSlots.slice(0, 10).map((s) => ({
        id: toSlotSlug(s.id || s.label),
        label: s.label.trim().slice(0, 40) || 'Meal',
        timeLabel: s.timeLabel.trim().slice(0, 20) || '12:00 pm',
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
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-headline-lg truncate">Nutrition</h1>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary truncate">
              {formatReadableDate(today)}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                openAiAssistant({
                  topic: 'nutrition',
                  initialPrompt: 'What should I eat today to hit my calorie and protein targets?',
                })
              }
              aria-label="Ask AI nutrition coach"
              className="min-h-[44px] px-2.5 sm:px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="psychology" className="text-[18px] shrink-0" />
              <span>AI</span>
              <span className="hidden min-[390px]:inline">Coach</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedRecipe(null);
                setCurrentView('client_create_recipe');
              }}
              aria-label="Create recipe"
              className="min-h-[44px] w-11 sm:w-auto sm:px-3 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="menu_book" className="text-[18px] shrink-0" />
              <span className="hidden sm:inline">Recipe</span>
            </button>
            <button
              type="button"
              onClick={() => setCurrentView('client_ai_photo')}
              className="min-h-[44px] px-3 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Icon name="photo_camera" className="text-[18px] shrink-0" />
              <span>Snap</span>
            </button>
          </div>
        </div>

        {/* Plan vs Eaten Toggle */}
        <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
          <button
            type="button"
            onClick={() => setMode('eaten')}
            className={`min-h-[40px] py-2 px-2 rounded-sm text-label-md font-semibold whitespace-nowrap truncate ${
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
            className={`min-h-[40px] py-2 px-2 rounded-sm text-label-md font-semibold whitespace-nowrap truncate ${
              mode === 'plan'
                ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                : 'text-light-text-secondary dark:text-dark-text-secondary'
            }`}
          >
            Plan {dayPlan ? '' : '(Coach)'}
          </button>
        </div>

        {/* 7-day Date Strip */}
        <div className="grid grid-cols-7 gap-1 min-[390px]:gap-1.5">
          {weekDates.map((d) => {
            const active = d.iso === today;
            return (
              <button
                key={d.iso}
                type="button"
                onClick={() => setSelectedDate(d.iso)}
                className={`min-w-0 py-2 rounded-md border flex flex-col items-center gap-0.5 ${
                  active
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                    : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                }`}
              >
                <span className="text-[11px] leading-tight truncate">{d.dayShort}</span>
                <span className="font-headline text-label-md tabular-nums">{d.dateNum}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="px-page-margin pb-28 flex-1 flex flex-col gap-gutter-md">
        {(() => {
          const pendingDietAdaptive = weeklySummaries.find(
            (w) => w.approvalStatus === 'pending' && w.proposedDietPlanId
          );
          if (!pendingDietAdaptive) return null;
          return (
            <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/50 dark:border-dark-primary/50 p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
                  Weekly adaptive diet draft ({pendingDietAdaptive.nutritionAdaptation.targetKcal} kcal · P{' '}
                  {pendingDietAdaptive.nutritionAdaptation.targetProtein}g)
                </p>
                <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  Current active targets stay untouched until reviewed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCurrentView('client_progress')}
                className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
              >
                Review
              </button>
            </section>
          );
        })()}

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

          <div className="grid grid-cols-4 gap-2 pt-2 border-t border-light-border dark:border-dark-border">
            <div>
              <span className="text-label-sm text-light-protein dark:text-dark-protein">Protein</span>
              <p className="font-headline text-label-md tabular-nums">
                {shownTotals.protein}/{profile?.proteinTarget || 140}g
              </p>
            </div>
            <div>
              <span className="text-label-sm text-light-carbs dark:text-dark-carbs">Carbs</span>
              <p className="font-headline text-label-md tabular-nums">
                {shownTotals.carbs}/{profile?.carbsTarget || 250}g
              </p>
            </div>
            <div>
              <span className="text-label-sm text-light-fat dark:text-dark-fat">Fat</span>
              <p className="font-headline text-label-md tabular-nums">
                {shownTotals.fat}/{profile?.fatTarget || 70}g
              </p>
            </div>
            <div>
              <span className="text-label-sm text-light-success dark:text-dark-success">Fiber</span>
              <p className="font-headline text-label-md tabular-nums">
                {Math.round(shownTotals.fiber)}/{fiberTarget}g
              </p>
            </div>
          </div>
        </section>

        {/* Meal slot, Preferences & Intelligence controls */}
        <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDietTypeDraft(profile?.dietType || 'Mixed');
                setAllergiesDraft(profile?.foodAllergies || []);
                setDislikedDraft((profile?.dislikedFoods || []).join(', '));
                setPantryDraft((profile?.availableIngredients || []).join(', '));
                setBudgetDraft(profile?.budgetPreference || 'balanced');
                setBudgetInrDraft(profile?.dailyFoodBudgetInr ? String(profile.dailyFoodBudgetInr) : '');
                setPrefsOpen((v) => !v);
              }}
              className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-1"
            >
              <Icon name="tune" className="text-[16px]" />
              <span>
                {userPrefs.dietType}
                {userPrefs.foodAllergies?.length ? ` · ${userPrefs.foodAllergies.length} allergy` : ''}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setIntelOpen((v) => !v)}
              className="text-label-sm font-medium text-light-text-secondary dark:text-dark-text-secondary inline-flex items-center gap-1"
            >
              <Icon name="insights" className="text-[16px]" />
              <span>Insights ({nutritionReport.insights.length})</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setDraftSlots(mealSlotConfigs);
              setSlotEditorOpen((v) => !v);
            }}
            className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text inline-flex items-center gap-1"
          >
            <Icon name="schedule" className="text-[16px]" />
            <span>{slotEditorOpen ? 'Close slots' : 'Edit slots'}</span>
          </button>
        </div>

        {/* Inline Dietary Preferences, Allergies, Pantry & Budget */}
        {prefsOpen && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-title-md min-w-0 truncate">Dietary prefs, allergies &amp; kitchen</h2>
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                aria-label="Close preferences"
                className="w-9 h-9 flex items-center justify-center shrink-0 rounded-md"
              >
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
            <label className="min-w-0 flex flex-col gap-1 text-label-sm">
              Dietary preference
              <select
                value={dietTypeDraft}
                onChange={(e) => setDietTypeDraft(e.target.value)}
                className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              >
                {COMMON_DIET_TYPES.map((dt) => (
                  <option key={dt.id} value={dt.label}>
                    {dt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Food allergies / intolerances (strictly excluded)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_FOOD_ALLERGENS.map((alg) => {
                  const selected = allergiesDraft.includes(alg.id);
                  return (
                    <button
                      key={alg.id}
                      type="button"
                      onClick={() =>
                        setAllergiesDraft((prev) =>
                          prev.includes(alg.id)
                            ? prev.filter((a) => a !== alg.id)
                            : [...prev, alg.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-sm text-label-sm border ${
                        selected
                          ? 'bg-light-error/15 dark:bg-dark-error/15 border-light-error dark:border-dark-error text-light-error dark:text-dark-error font-semibold'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                      }`}
                    >
                      {alg.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0 flex flex-col gap-1 text-label-sm">
                Affordability priority
                <select
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value as BudgetPreference)}
                  className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-2 text-label-sm"
                >
                  <option value="budget_friendly">Budget-friendly</option>
                  <option value="balanced">Balanced</option>
                  <option value="flexible">Flexible</option>
                </select>
              </label>
              <label className="min-w-0 flex flex-col gap-1 text-label-sm">
                Daily budget ₹ (optional)
                <input
                  type="number"
                  min={50}
                  value={budgetInrDraft}
                  onChange={(e) => setBudgetInrDraft(e.target.value)}
                  placeholder="e.g. 250"
                  className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm tabular-nums"
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-label-sm">
              Available kitchen ingredients (comma-separated)
              <input
                type="text"
                value={pantryDraft}
                onChange={(e) => setPantryDraft(e.target.value)}
                placeholder="e.g. moong dal, curd, oats, banana, paneer"
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
              />
            </label>
            <label className="flex flex-col gap-1 text-label-sm">
              Disliked foods to avoid (comma-separated)
              <input
                type="text"
                value={dislikedDraft}
                onChange={(e) => setDislikedDraft(e.target.value)}
                placeholder="e.g. karela, mushrooms"
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
              />
            </label>
            <button
              type="button"
              disabled={savingPrefs}
              onClick={handleSavePreferences}
              className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              {savingPrefs ? 'Saving...' : 'Save food preferences'}
            </button>
          </section>
        )}

        {/* Nutrition Intelligence Card */}
        {intelOpen && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-headline text-title-md">Nutrition Intelligence</h2>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  {nutritionReport.wellLoggedDays} full days · {nutritionReport.sparseLoggedDays} partial days · Reliability:{' '}
                  {nutritionReport.loggingReliability}
                </p>
              </div>
              <button type="button" onClick={() => setIntelOpen(false)} aria-label="Close insights">
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
            {nutritionReport.insights.map((ins) => (
              <div
                key={ins.id}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-label-md font-semibold">{ins.title}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-sm text-[11px] font-semibold shrink-0 ${
                      ins.isLoggingArtifact
                        ? 'bg-light-fat/15 dark:bg-dark-fat/15 text-light-fat dark:text-dark-fat'
                        : ins.severity === 'warning'
                          ? 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                          : 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                    }`}
                  >
                    {ins.isLoggingArtifact
                      ? 'Logging note'
                      : ins.severity === 'warning'
                        ? 'Nutrition signal'
                        : 'On track'}
                  </span>
                </div>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {ins.detail}
                </p>
                <p className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-medium">
                  Next: {ins.actionHint}
                </p>
              </div>
            ))}
          </section>
        )}

        {/* Smart Meal Recommendations for Remaining Targets (Eaten mode) */}
        {mode === 'eaten' && smartRecommendations.length > 0 && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-label-md font-semibold">
                Smart picks for remaining targets
              </span>
              <span className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                Need {Math.max(0, (profile?.proteinTarget || 140) - eatenTotals.protein)}g P ·{' '}
                {Math.max(0, Math.round(fiberTarget - eatenTotals.fiber))}g fib
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {smartRecommendations.map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-label-md font-semibold truncate">{rec.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${
                          rec.verified
                            ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                            : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                        }`}
                      >
                        {rec.verified ? 'Verified' : 'Estimate'}
                      </span>
                    </div>
                    <p className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary truncate">
                      {rec.servingLabel} · {rec.calories} kcal · P {rec.protein}g · Fib {rec.fiber}g
                    </p>
                    <p className="text-[11px] text-light-text-muted dark:text-dark-text-muted truncate">
                      {rec.reasons.join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleQuickLogRec(rec)}
                    className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                  >
                    + Log
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Plan Mode: Trainer Authority Banner + AI Diet Plan Generator */}
        {mode === 'plan' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-headline text-title-md truncate">
                  {assignedDiet ? assignedDiet.title : 'No active diet plan yet'}
                </p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  {dietResolution.isTrainerAssigned
                    ? `Coach plan active (overrides personal AI plans) · ${
                        dietResolution.editPermission === 'locked'
                          ? 'Locked by coach'
                          : dietResolution.editPermission === 'swaps_only'
                            ? 'Swaps allowed'
                            : 'Editable'
                      }`
                    : assignedDiet?.intelligenceMeta
                      ? `${assignedDiet.intelligenceMeta.customizationLevel} mode · ${assignedDiet.intelligenceMeta.dietType}`
                      : 'Generate an AI diet plan tailored to your goals & allergies'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDietGenOpen((v) => !v)}
                className="min-h-[40px] px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold whitespace-nowrap shrink-0"
              >
                {dietGenOpen ? 'Close' : 'AI Diet Plan'}
              </button>
            </div>

            {assignedDiet && assignedDiet.days.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto">
                {assignedDiet.days.map((d, dIdx) => (
                  <button
                    key={dIdx}
                    type="button"
                    onClick={() => setPlanDayIdx(dIdx)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-sm text-label-sm border whitespace-nowrap shrink-0 ${
                      planDayIdx === dIdx
                        ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                        : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            )}

            {dietGenOpen && (
              <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2.5">
                {dietResolution.isTrainerAssigned && (
                  <p className="rounded-sm bg-light-fat/15 dark:bg-dark-fat/15 px-2.5 py-1.5 text-label-sm">
                    Your coach&apos;s plan stays active and prioritized. Generating an AI plan saves it as a draft for coach review.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="min-w-0 text-label-sm flex flex-col gap-1">
                    Goal
                    <select
                      value={genGoal}
                      onChange={(e) => setGenGoal(e.target.value)}
                      className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                    >
                      <option value="lose_fat">Fat Loss</option>
                      <option value="build_muscle">Muscle Gain</option>
                      <option value="maintain">Maintenance</option>
                      <option value="recomposition">Body Recomposition</option>
                    </select>
                  </label>
                  <label className="min-w-0 text-label-sm flex flex-col gap-1">
                    Detail level
                    <select
                      value={genMode}
                      onChange={(e) => setGenMode(e.target.value as DietCustomizationLevel)}
                      className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                    >
                      <option value="beginner">Beginner-friendly staples</option>
                      <option value="advanced">Advanced macro &amp; timing</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="min-w-0 text-label-sm flex flex-col gap-1">
                    Meals per day
                    <select
                      value={genMealsCount}
                      onChange={(e) => setGenMealsCount(Number(e.target.value))}
                      className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                    >
                      <option value={3}>3 meals</option>
                      <option value={4}>4 meals</option>
                      <option value={5}>5 meals</option>
                      <option value={6}>6 meals</option>
                    </select>
                  </label>
                  <label className="min-w-0 text-label-sm flex flex-col gap-1">
                    Notes (optional)
                    <input
                      type="text"
                      value={genNotes}
                      onChange={(e) => setGenNotes(e.target.value)}
                      placeholder="e.g. South Indian, quick cook"
                      className="w-full min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={generatingDietPlan}
                  onClick={async () => {
                    await generateAndActivateAiDietPlan({
                      goal: genGoal,
                      customizationLevel: genMode,
                      dietType: userPrefs.dietType,
                      calorieTarget: calTarget,
                      proteinTarget: profile?.proteinTarget || 140,
                      carbsTarget: profile?.carbsTarget || 220,
                      fatTarget: profile?.fatTarget || 65,
                      fiberTargetG: fiberTarget,
                      mealsPerDay: genMealsCount,
                      foodAllergies: userPrefs.foodAllergies,
                      dislikedFoods: userPrefs.dislikedFoods,
                      availableIngredients: userPrefs.availableIngredients,
                      budgetPreference: userPrefs.budgetPreference,
                      dailyFoodBudgetInr: userPrefs.dailyFoodBudgetInr,
                      customNotes: genNotes.trim() || undefined,
                    });
                    setDietGenOpen(false);
                  }}
                  className="min-h-[42px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50"
                >
                  {generatingDietPlan
                    ? 'Generating personalized plan...'
                    : dietResolution.isTrainerAssigned
                      ? 'Generate Draft for Coach Review'
                      : 'Generate & Activate Diet Plan'}
                </button>
              </div>
            )}
          </section>
        )}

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
                    className="flex-1 min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                  />
                  <input
                    type="text"
                    value={slotItem.timeLabel}
                    onChange={(e) =>
                      setDraftSlots((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, timeLabel: e.target.value } : s))
                      )
                    }
                    className="w-20 min-[390px]:w-24 shrink-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                  />
                  {draftSlots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setDraftSlots((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Remove ${slotItem.label}`}
                      className="w-9 h-9 flex items-center justify-center shrink-0 text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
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
                  className="px-2.5 py-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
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
                className="flex-1 min-w-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
              />
              <input
                type="text"
                value={customSlotTime}
                onChange={(e) => setCustomSlotTime(e.target.value)}
                placeholder="5:30 pm"
                className="w-20 min-[390px]:w-24 shrink-0 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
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
                className="px-3 py-1.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold shrink-0 whitespace-nowrap"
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
                          try {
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
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : 'Could not log planned meal.', 'error');
                          }
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold shrink-0"
                      >
                        Log
                      </button>
                    </div>

                    {dietResolution.isTrainerAssigned && dietResolution.editPermission === 'locked' ? (
                      <div className="flex items-center justify-between text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        <span>Swaps locked by coach on this plan</span>
                        {activeLink && (
                          <button
                            type="button"
                            onClick={() => setCurrentView('client_coach_chat')}
                            className="font-semibold text-light-primary-text dark:text-dark-primary-text"
                          >
                            Ask coach →
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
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
                                  try {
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
                                      fiber:
                                        plannedMeal.fiber ??
                                        estimateFoodFiberG({
                                          name: alt,
                                          servingLabel: '1 serving',
                                          calories: plannedMeal.calories,
                                          protein: plannedMeal.protein,
                                          carbs: plannedMeal.carbs,
                                          fat: plannedMeal.fat,
                                        }),
                                      source: 'coach_plan',
                                      status: 'swapped',
                                      isEstimate: true,
                                      reliabilityLabel: 'ai_estimate',
                                      replacedPlannedFood: plannedMeal.summary,
                                    });
                                    showToast(`Swapped ${slotMeta.label} to ${alt}`, 'success');
                                  } catch (err) {
                                    showToast(err instanceof Error ? err.message : 'Could not log swap.', 'error');
                                  }
                                }}
                                className="px-2.5 py-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm hover:border-light-primary dark:hover:border-dark-primary"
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
                          Find smart swap / Ate something else →
                        </button>
                      </>
                    )}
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
                        <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary/35 dark:border-dark-primary/35 px-2.5 py-1.5 text-label-sm">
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
            onClick={() => setCurrentView('client_water')}
            aria-label="Open water tracker to add water"
            className="min-h-[44px] px-3.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-fat/60 dark:hover:border-dark-fat/60 text-label-md font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap active:scale-95 transition-transform"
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
    profile,
    firebaseUser,
    selectedDate,
    selectedMealSlot,
    mealSwapContext,
    setMealSwapContext,
    mealSlotConfigs,
    savedMeals,
    allFoods,
    customFoods,
    favoriteFoodIds,
    foodRecents,
    isOnline,
    pendingOfflineSyncCount,
    flushFoodSyncQueue,
    mealLogs,
    recipes,
    dietResolution,
    clientLinks,
    setSelectedRecipe,
    setCurrentView,
    showToast,
  } = useApp();

  const [queryText, setQueryText] = useState('');
  const [tab, setTab] = useState<'all' | 'recent' | 'favorites' | 'saved' | 'recipes' | 'my_foods'>('all');
  const [slot, setSlot] = useState<MealSlot>(
    mealSwapContext?.slot || selectedMealSlot || mealSlotConfigs[0]?.id || 'lunch'
  );
  const [showCustomForm, setShowCustomForm] = useState(false);

  // Detail sheet & duplicate tap guard
  const [detailFood, setDetailFood] = useState<FoodItem | null>(null);
  const [detailInitGrams, setDetailInitGrams] = useState<number | undefined>(undefined);
  const [detailInitLabel, setDetailInitLabel] = useState<string | undefined>(undefined);
  const [quickLoggingId, setQuickLoggingId] = useState<string | null>(null);

  // Voice & Quick Text meal logging state
  const [textMealOpen, setTextMealOpen] = useState(false);
  const [textMealInput, setTextMealInput] = useState('');
  const [analyzingMealText, setAnalyzingMealText] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const [parsedMealItems, setParsedMealItems] = useState<AiDetectedFoodItem[]>([]);
  const [parsedMealSummary, setParsedMealSummary] = useState('');
  const [loggingParsedMeal, setLoggingParsedMeal] = useState(false);

  // AI food query fallback state
  const [aiQueryLoading, setAiQueryLoading] = useState(false);
  const [aiQueryMatches, setAiQueryMatches] = useState<
    Array<{ food: FoodItem; score: number; reasons: string[]; matchedVia?: string }>
  >([]);

  const userPrefs: UserNutritionPreferences = useMemo(
    () => ({
      dietType: profile?.dietType || 'Mixed',
      foodAllergies: profile?.foodAllergies,
      dislikedFoods: profile?.dislikedFoods,
      availableIngredients: profile?.availableIngredients,
      budgetPreference: profile?.budgetPreference,
      dailyFoodBudgetInr: profile?.dailyFoodBudgetInr,
    }),
    [profile]
  );
  const [safeOnlyFilter, setSafeOnlyFilter] = useState<boolean>(
    Boolean(
      (profile?.dietType && !/mixed/i.test(profile.dietType)) ||
        (profile?.foodAllergies && profile.foodAllergies.length > 0)
    )
  );

  // Saved Meal creation & delete confirmation state
  const [savedBuilderOpen, setSavedBuilderOpen] = useState(false);
  const [savedMealName, setSavedMealName] = useState('');
  const [savedDraftItems, setSavedDraftItems] = useState<SavedMealItem[]>([]);
  const [savingMealPreset, setSavingMealPreset] = useState(false);
  const [savedMealPendingDelete, setSavedMealPendingDelete] = useState<SavedMeal | null>(null);
  const [deletingSavedMeal, setDeletingSavedMeal] = useState(false);

  // Custom food create / edit / delete state
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [customEntryMode, setCustomEntryMode] = useState<'serving' | 'per100g'>('serving');
  const [cName, setCName] = useState('');
  const [cServing, setCServing] = useState('1 bowl (150 g)');
  const [cGrams, setCGrams] = useState('150');
  const [cCal, setCCal] = useState('200');
  const [cPro, setCPro] = useState('10');
  const [cCarbs, setCCarbs] = useState('25');
  const [cFat, setCFat] = useState('6');
  const [savingCustom, setSavingCustom] = useState(false);
  const [customFoodPendingDelete, setCustomFoodPendingDelete] = useState<FoodItem | null>(null);
  const [deletingCustomFood, setDeletingCustomFood] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const currentSlotMeta = mealSlotConfigs.find((s) => s.id === slot);

  // Clear stale AI results when query changes
  useEffect(() => {
    setAiQueryMatches([]);
  }, [queryText]);

  const recentFoodIds = useMemo(() => {
    const ids = foodRecents.map((r) => r.foodId);
    for (const m of mealLogs) {
      if (m.matchedFoodId && !ids.includes(m.matchedFoodId)) ids.push(m.matchedFoodId);
    }
    return ids.slice(0, 20);
  }, [foodRecents, mealLogs]);

  const recentQueries = useMemo(
    () => Array.from(new Set(mealLogs.slice(0, 10).map((m) => m.foodName))),
    [mealLogs]
  );

  const recentFoodItems = useMemo(() => {
    const foodMap = new Map(allFoods.map((f) => [f.id, f]));
    const rows: Array<{
      key: string;
      food?: FoodItem;
      foodName: string;
      servingLabel: string;
      grams?: number;
      calories: number;
      protein: number;
      carbs: number;
      fat: number;
      isEstimate?: boolean;
      matchedFoodId?: string;
    }> = [];
    const seenKeys = new Set<string>();

    for (const rec of foodRecents) {
      const f = foodMap.get(rec.foodId);
      if (!f) continue;
      seenKeys.add(f.id);
      const g = rec.lastGrams || f.servingGrams || 100;
      const scaled = scaleFoodByGrams(f, g);
      rows.push({
        key: `rec_${f.id}`,
        food: f,
        matchedFoodId: f.id,
        foodName: f.name,
        servingLabel: rec.lastPortionLabel || f.servingLabel,
        grams: g,
        calories: scaled.calories,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
        isEstimate: !f.verified,
      });
      if (rows.length >= 20) return rows;
    }

    for (const m of mealLogs) {
      const dedupeKey = m.matchedFoodId || m.foodName.toLowerCase();
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      rows.push({
        key: `log_${m.id}`,
        food: m.matchedFoodId ? foodMap.get(m.matchedFoodId) : undefined,
        matchedFoodId: m.matchedFoodId,
        foodName: m.foodName,
        servingLabel: m.servingLabel || '1 serving',
        grams: m.grams,
        calories: m.calories,
        protein: m.protein,
        carbs: m.carbs,
        fat: m.fat,
        isEstimate: m.isEstimate,
      });
      if (rows.length >= 20) break;
    }
    return rows;
  }, [foodRecents, mealLogs, allFoods]);

  const learnedAliases = useMemo(
    () => getLearnedQueryAliases(firebaseUser?.uid),
    [firebaseUser?.uid]
  );

  const searchBaseFoods = useMemo(() => {
    let base = allFoods;
    if (tab === 'favorites') {
      base = allFoods.filter((f) => Boolean(f.isFavorite) || favoriteFoodIds.includes(f.id));
    } else if (tab === 'my_foods') {
      base = customFoods;
    }
    if (safeOnlyFilter && tab !== 'my_foods' && tab !== 'favorites') {
      base = base.filter((f) => isFoodCompatibleWithProfile(f, userPrefs).compatible);
    }
    return base;
  }, [allFoods, customFoods, favoriteFoodIds, tab, safeOnlyFilter, userPrefs]);

  const queryResolution = useMemo(() => {
    const q = queryText.trim();
    if (!q) return null;
    return resolveFoodQueryDeterministic(q, searchBaseFoods, {
      limit: 60,
      recentFoodIds,
      recentQueries,
      mealSlot: slot,
      learnedAliases,
      allowFuzzy: true,
    });
  }, [queryText, searchBaseFoods, recentFoodIds, recentQueries, slot, learnedAliases]);

  const filteredFoods = useMemo(() => {
    if (!queryText.trim()) return searchBaseFoods;
    return (queryResolution?.matches || []).map((m) => m.food);
  }, [queryText, searchBaseFoods, queryResolution]);

  const displayedFoods = useMemo(() => filteredFoods.slice(0, 60), [filteredFoods]);

  const todayLogs = useMemo(
    () =>
      mealLogs.filter(
        (m) => m.logDate === (selectedDate || todayDateIso()) && m.status !== 'planned'
      ),
    [mealLogs, selectedDate]
  );

  const todaySlotLogs = useMemo(
    () => todayLogs.filter((m) => m.mealSlot === slot),
    [todayLogs, slot]
  );

  const smartSwapCandidates = useMemo(() => {
    if (!mealSwapContext) return [];
    const plannedMeal = dietResolution.activePlan?.days?.[0]?.meals.find(
      (m) =>
        m.summary.toLowerCase() === mealSwapContext.plannedFood.toLowerCase() ||
        m.slot === mealSwapContext.slot
    );
    return findSmartMealSubstitutions({
      sourceName: mealSwapContext.plannedFood,
      targetCalories: plannedMeal?.calories || 380,
      targetProtein: plannedMeal?.protein || 22,
      targetCarbs: plannedMeal?.carbs,
      targetFat: plannedMeal?.fat,
      targetFiber: plannedMeal?.fiber,
      slot,
      catalogFoods: allFoods,
      preferences: userPrefs,
      limit: 4,
    });
  }, [mealSwapContext, dietResolution.activePlan, slot, allFoods, userPrefs]);

  const smartSlotSuggestions = useMemo(() => {
    if (mealSwapContext || queryText.trim()) return [];
    const eatenKcal = todayLogs.reduce((s, l) => s + l.calories, 0);
    const eatenProtein = todayLogs.reduce((s, l) => s + l.protein, 0);
    const eatenCarbs = todayLogs.reduce((s, l) => s + l.carbs, 0);
    const eatenFat = todayLogs.reduce((s, l) => s + l.fat, 0);
    const eatenFiber = todayLogs.reduce(
      (s, l) =>
        s +
        (typeof l.fiber === 'number'
          ? l.fiber
          : estimateFoodFiberG({
              name: l.foodName,
              servingLabel: l.servingLabel,
              calories: l.calories,
              protein: l.protein,
              carbs: l.carbs,
              fat: l.fat,
            })),
      0
    );
    return generateSmartMealRecommendations({
      remainingCalories: Math.max(150, (profile?.calorieTarget || 2200) - eatenKcal),
      remainingProtein: Math.max(0, (profile?.proteinTarget || 140) - eatenProtein),
      remainingCarbs: Math.max(0, (profile?.carbsTarget || 250) - eatenCarbs),
      remainingFat: Math.max(0, (profile?.fatTarget || 70) - eatenFat),
      remainingFiber: Math.max(0, Math.round((profile?.fiberTargetG || 28) - eatenFiber)),
      slot,
      catalogFoods: allFoods,
      savedMeals,
      recipes,
      mealHistory: mealLogs,
      activeDietPlan: dietResolution.activePlan,
      preferences: userPrefs,
      limit: 3,
    });
  }, [
    mealSwapContext,
    queryText,
    todayLogs,
    profile,
    slot,
    allFoods,
    savedMeals,
    recipes,
    mealLogs,
    dietResolution.activePlan,
    userPrefs,
  ]);

  const handleLogFood = async (
    food: Pick<FoodItem, 'name' | 'servingLabel' | 'calories' | 'protein' | 'carbs' | 'fat'> & {
      id?: string;
      grams?: number;
      fiber?: number;
      preparationState?: PreparationState;
      reliabilityLabel?: FoodReliabilityLabel;
      isEstimate?: boolean;
      source?: MealLog['source'];
    }
  ) => {
    if (!firebaseUser) return;
    const tapKey = food.id || food.name;
    if (quickLoggingId === tapKey) return;
    setQuickLoggingId(tapKey);
    try {
      const isSwap = Boolean(mealSwapContext && mealSwapContext.slot === slot);
      const fiberVal =
        typeof food.fiber === 'number'
          ? food.fiber
          : estimateFoodFiberG({
              name: food.name,
              servingLabel: food.servingLabel,
              servingGrams: food.grams || 100,
              calories: food.calories,
              protein: food.protein,
              carbs: food.carbs,
              fat: food.fat,
            });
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
        ...(food.grams !== undefined ? { grams: food.grams } : {}),
        quantity: 1,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs,
        fat: food.fat,
        fiber: fiberVal,
        preparationState: food.preparationState || inferPreparationState(food.name),
        reliabilityLabel:
          food.reliabilityLabel || (food.isEstimate ? 'ai_estimate' : 'verified_catalog'),
        source: food.source || 'manual',
        status: isSwap ? 'swapped' : 'logged',
        clientRequestId: makeClientRequestId('meal'),
        ...(food.isEstimate !== undefined ? { isEstimate: food.isEstimate } : {}),
        ...(food.id ? { matchedFoodId: food.id } : {}),
        ...(isSwap && mealSwapContext ? { replacedPlannedFood: mealSwapContext.plannedFood } : {}),
      });
      if (food.id) {
        saveLastUsedPortion(firebaseUser.uid, food.id, {
          label: food.servingLabel,
          grams: food.grams || 100,
          servings: 1,
        });
        recordFoodRecentUsage({
          userId: firebaseUser.uid,
          foodId: food.id,
          lastPortionLabel: food.servingLabel,
          lastGrams: food.grams || 100,
        }).catch(() => {});
        if (queryText.trim()) {
          recordFoodSearchAnalytics({
            userId: firebaseUser.uid,
            rawQuery: queryText.trim(),
            resolvedFoodId: food.id,
            resolutionLayer: queryResolution?.topMatch?.layer || 'exact_canonical',
            confidence: queryResolution?.topMatch?.score,
            confirmedByUser: true,
            latencyMs: queryResolution?.latencyMs,
          }).catch(() => {});
        }
      }
      if (isSwap) setMealSwapContext(null);
      showToast(`Added ${food.name} to ${currentSlotMeta?.label || slot}`, 'success');
      setCurrentView('client_nutrition');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not log food.', 'error');
    } finally {
      setQuickLoggingId(null);
    }
  };

  const handleLogSavedMeal = async (meal: SavedMeal) => {
    if (!firebaseUser || meal.items.length === 0) return;
    try {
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
            ...(it.grams !== undefined ? { grams: it.grams } : {}),
            quantity: it.quantity || 1,
            calories: it.calories,
            protein: it.protein,
            carbs: it.carbs,
            fat: it.fat,
            source: 'saved_meal',
            status: isSwap ? 'swapped' : 'logged',
            clientRequestId: makeClientRequestId('saved_meal'),
            ...(it.foodId ? { matchedFoodId: it.foodId } : {}),
            ...(isSwap && mealSwapContext ? { replacedPlannedFood: mealSwapContext.plannedFood } : {}),
          })
        )
      );
      if (isSwap) setMealSwapContext(null);
      showToast(`Logged saved meal "${meal.name}" (${meal.totalCalories} kcal)`, 'success');
      setCurrentView('client_nutrition');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not log saved meal.', 'error');
    }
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
    try {
      const currentlyStarred = Boolean(food.isFavorite) || favoriteFoodIds.includes(food.id);
      await toggleFoodFavoriteRecord({
        userId: firebaseUser.uid,
        foodId: food.id,
        isFavorite: !currentlyStarred,
        preferredPortionLabel: food.servingLabel,
        preferredGrams: food.servingGrams,
        isCustomOwned: food.ownerId === firebaseUser.uid,
      });
      showToast(currentlyStarred ? 'Removed from favorites' : `Saved ${food.name} to favorites`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update favorites.', 'error');
    }
  };

  const openCustomFoodEditor = (food?: FoodItem) => {
    if (food) {
      setEditingCustomId(food.id);
      setCustomEntryMode('serving');
      setCName(food.name);
      setCServing(food.servingLabel || '1 serving');
      setCGrams(String(food.servingGrams || 100));
      setCCal(String(food.calories));
      setCPro(String(food.protein));
      setCCarbs(String(food.carbs));
      setCFat(String(food.fat));
    } else {
      setEditingCustomId(null);
      setCustomEntryMode('serving');
      setCName(queryText.trim());
      setCServing('1 bowl (150 g)');
      setCGrams('150');
      setCCal('200');
      setCPro('10');
      setCCarbs('25');
      setCFat('6');
    }
    setShowCustomForm(true);
  };

  const handleSaveCustomFood = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !cName.trim()) return;
    setSavingCustom(true);
    try {
      const rawGrams = Math.max(1, Number(cGrams) || 100);
      const rawCal = Math.max(0, Number(cCal) || 0);
      const rawPro = Math.max(0, Number(cPro) || 0);
      const rawCarbs = Math.max(0, Number(cCarbs) || 0);
      const rawFat = Math.max(0, Number(cFat) || 0);

      const per100g =
        customEntryMode === 'per100g'
          ? {
              calories: Math.round(rawCal),
              protein: Number(rawPro.toFixed(1)),
              carbs: Number(rawCarbs.toFixed(1)),
              fat: Number(rawFat.toFixed(1)),
            }
          : {
              calories: Math.round((rawCal * 100) / rawGrams),
              protein: Number(((rawPro * 100) / rawGrams).toFixed(1)),
              carbs: Number(((rawCarbs * 100) / rawGrams).toFixed(1)),
              fat: Number(((rawFat * 100) / rawGrams).toFixed(1)),
            };

      const servingMacros =
        customEntryMode === 'per100g'
          ? {
              calories: Math.round((rawCal * rawGrams) / 100),
              protein: Math.round((rawPro * rawGrams) / 100),
              carbs: Math.round((rawCarbs * rawGrams) / 100),
              fat: Math.round((rawFat * rawGrams) / 100),
            }
          : {
              calories: Math.round(rawCal),
              protein: Math.round(rawPro),
              carbs: Math.round(rawCarbs),
              fat: Math.round(rawFat),
            };

      if (editingCustomId) {
        await updateCustomFood(editingCustomId, firebaseUser.uid, {
          name: cName.trim(),
          servingLabel: cServing.trim() || `${rawGrams} g`,
          servingGrams: rawGrams,
          ...servingMacros,
          per100g,
        });
        showToast(`Updated "${cName.trim()}"`, 'success');
        setEditingCustomId(null);
        setShowCustomForm(false);
      } else {
        const item = {
          ownerId: firebaseUser.uid,
          name: cName.trim(),
          servingLabel: cServing.trim() || `${rawGrams} g`,
          servingGrams: rawGrams,
          ...servingMacros,
          per100g,
          category: 'My Food',
          isFavorite: true,
        };
        const newId = await createCustomFood(item);
        setShowCustomForm(false);
        await handleLogFood({ ...item, id: newId, isEstimate: true });
      }
    } catch {
      showToast('Could not save custom food.', 'error');
    } finally {
      setSavingCustom(false);
    }
  };

  const handleAnalyzeMealText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textMealInput.trim() || analyzingMealText) return;
    setAnalyzingMealText(true);
    try {
      const res = await analyzeMealApi({
        mode: 'text',
        mealSlot: slot,
        text: textMealInput.trim(),
      });
      setParsedMealSummary(res.mealSummary);
      setParsedMealItems(res.items || []);
      if (!res.items?.length) {
        showToast('Could not identify foods in that description. Try adding amounts.', 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not parse meal text.', 'error');
    } finally {
      setAnalyzingMealText(false);
    }
  };

  const handleToggleVoiceRecord = async () => {
    if (recordingVoice && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingVoice(false);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setTextMealOpen(true);
      showToast('Voice recording unavailable on this browser — type your meal below.', 'info');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      voiceChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        if (blob.size < 200) return;
        setAnalyzingMealText(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
            reader.onerror = () => reject(new Error('Audio read error'));
            reader.readAsDataURL(blob);
          });
          const res = await analyzeMealApi({
            mode: 'voice',
            mealSlot: slot,
            audioBase64: base64,
            mimeType,
          });
          setTextMealOpen(true);
          if (res.transcript) setTextMealInput(res.transcript);
          setParsedMealSummary(res.mealSummary);
          setParsedMealItems(res.items || []);
          if (!res.items?.length) {
            showToast('No meal items detected from voice note.', 'info');
          }
        } catch (err) {
          setTextMealOpen(true);
          showToast(err instanceof Error ? err.message : 'Voice logging unavailable right now.', 'error');
        } finally {
          setAnalyzingMealText(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingVoice(true);
      showToast('Listening... tap mic again when done', 'info');
    } catch {
      setTextMealOpen(true);
      showToast('Microphone permission denied — type your meal below.', 'info');
    }
  };

  const handleLogParsedMealItems = async () => {
    if (!firebaseUser || parsedMealItems.length === 0 || loggingParsedMeal) return;
    setLoggingParsedMeal(true);
    try {
      await Promise.all(
        parsedMealItems.map((it) =>
          createMealLog({
            userId: firebaseUser.uid,
            trainerId: activeLink?.trainerId || '',
            sharedWithTrainer: Boolean(activeLink?.shareFood),
            logDate: selectedDate || todayDateIso(),
            mealSlot: slot,
            slotLabel: currentSlotMeta?.label,
            mealTime: currentSlotMeta?.timeLabel,
            foodName: it.matchedFoodName || it.name,
            servingLabel: `${it.quantity} × ${it.servingLabel}`,
            grams: it.grams ? Math.round(it.grams * it.quantity) : undefined,
            quantity: it.quantity,
            calories: Math.round(it.calories * it.quantity),
            protein: Math.round(it.protein * it.quantity),
            carbs: Math.round(it.carbs * it.quantity),
            fat: Math.round(it.fat * it.quantity),
            fiber: it.fiber !== undefined ? Number((it.fiber * it.quantity).toFixed(1)) : undefined,
            source: 'manual',
            status: 'logged',
            isEstimate: Boolean(it.isEstimate),
            ...(it.matchedFoodId ? { matchedFoodId: it.matchedFoodId } : {}),
            clientRequestId: makeClientRequestId('text_meal'),
          })
        )
      );
      showToast(`Logged ${parsedMealItems.length} item(s)`, 'success');
      setParsedMealItems([]);
      setTextMealInput('');
      setTextMealOpen(false);
      setCurrentView('client_nutrition');
    } catch {
      showToast('Could not log parsed meal.', 'error');
    } finally {
      setLoggingParsedMeal(false);
    }
  };

  const handleAskAiFoodInterpret = async () => {
    const q = queryText.trim();
    if (!q || aiQueryLoading) return;
    setAiQueryLoading(true);
    try {
      const res = await resolveFoodQueryAiApi({
        query: q,
        mealSlot: slot,
        recentQueries,
      });
      setAiQueryMatches(
        (res.matches || []).map((m) => ({
          food: m.food,
          score: m.score,
          reasons: m.reasons,
          matchedVia: m.matchedVia,
        }))
      );
      if (firebaseUser) {
        recordFoodSearchAnalytics({
          userId: firebaseUser.uid,
          rawQuery: q,
          resolvedFoodId: res.topMatch?.food.id,
          resolutionLayer: res.topMatch?.layer || 'ai_assisted',
          confidence: res.topMatch?.score,
          wasAiFallback: true,
          latencyMs: res.latencyMs,
        }).catch(() => {});
      }
      if (!res.matches?.length) {
        showToast('No verified food match found for that query.', 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI interpretation unavailable.', 'error');
    } finally {
      setAiQueryLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="sticky top-0 z-20 bg-light-background/95 dark:bg-dark-background/95 backdrop-blur-md px-page-margin pt-gutter-lg pb-gutter-sm flex flex-col gap-2.5 border-b border-light-border/60 dark:border-dark-border/60">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCurrentView('client_nutrition')}
            aria-label="Back to nutrition"
            className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
          >
            <Icon name="arrow_back" />
          </button>
          <h1 className="font-headline text-title-md min-w-0 flex-1 text-center truncate">Add food</h1>
          <select
            value={slot}
            onChange={(e) => setSlot(e.target.value as MealSlot)}
            aria-label="Select meal slot"
            className="min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md font-medium max-w-[140px] shrink-0"
          >
            {mealSlotConfigs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {(!isOnline || pendingOfflineSyncCount > 0) && (
          <div className="rounded-md bg-light-warning/15 dark:bg-dark-warning/15 border border-light-warning/35 dark:border-dark-warning/35 px-3 py-1.5 flex items-center justify-between gap-2 text-label-sm">
            <span className="font-medium text-light-warning dark:text-dark-warning">
              {!isOnline
                ? `Offline mode · Search works locally${pendingOfflineSyncCount > 0 ? ` · Sync queued (${pendingOfflineSyncCount})` : ''}`
                : `Sync queued (${pendingOfflineSyncCount} item${pendingOfflineSyncCount > 1 ? 's' : ''})`}
            </span>
            {isOnline && pendingOfflineSyncCount > 0 && (
              <button
                type="button"
                onClick={() => flushFoodSyncQueue()}
                className="font-semibold text-light-primary-text dark:text-dark-primary-text"
              >
                Sync now
              </button>
            )}
          </div>
        )}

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

        <div className="flex gap-1.5">
          <div className="flex-1 flex items-center gap-1.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5">
            <Icon name="search" className="text-light-text-secondary dark:text-dark-text-secondary shrink-0" />
            <input
              type="text"
              inputMode="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={`Search ${allFoods.length} foods (English / regional)...`}
              className="w-full py-2.5 bg-transparent text-body-md focus:outline-none min-w-0"
            />
            {queryText && (
              <button
                type="button"
                onClick={() => setQueryText('')}
                aria-label="Clear search"
                className="w-7 h-7 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary shrink-0"
              >
                <Icon name="close" className="text-[16px]" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleToggleVoiceRecord}
            aria-label={recordingVoice ? 'Stop voice note' : 'Voice log meal'}
            className={`w-11 h-11 rounded-md border flex items-center justify-center shrink-0 ${
              recordingVoice
                ? 'bg-light-error/15 dark:bg-dark-error/15 border-light-error dark:border-dark-error text-light-error dark:text-dark-error animate-pulse'
                : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
            }`}
          >
            <Icon name={recordingVoice ? 'stop_circle' : 'mic'} />
          </button>
          <button
            type="button"
            onClick={() => setTextMealOpen((v) => !v)}
            aria-label="Quick text meal log"
            className={`w-11 h-11 rounded-md border flex items-center justify-center shrink-0 ${
              textMealOpen
                ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text'
                : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
            }`}
          >
            <Icon name="edit_note" />
          </button>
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

        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {[
            { id: 'all', label: 'All foods' },
            { id: 'recent', label: 'Recent' },
            { id: 'favorites', label: `Favorites (${favoriteFoodIds.length})` },
            { id: 'saved', label: `Saved meals (${savedMeals.length})` },
            { id: 'recipes', label: 'Recipes' },
            { id: 'my_foods', label: `My Foods (${customFoods.length})` },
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
            onClick={() => {
              if (showCustomForm && !editingCustomId) {
                setShowCustomForm(false);
              } else {
                openCustomFoodEditor();
              }
            }}
            className="px-3 py-1.5 rounded-full text-label-md whitespace-nowrap bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium"
          >
            + Custom food
          </button>
        </div>
      </header>

      <main className="px-page-margin pt-3 pb-10 flex-1 flex flex-col gap-3">
        {/* Voice & Quick Text Multi-Item Meal Card */}
        {textMealOpen && (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-label-md font-semibold">Quick text or voice meal log</span>
              <button
                type="button"
                onClick={() => {
                  setTextMealOpen(false);
                  setParsedMealItems([]);
                }}
                aria-label="Close text meal log"
              >
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
            <form onSubmit={handleAnalyzeMealText} className="flex gap-2">
              <input
                type="text"
                value={textMealInput}
                onChange={(e) => setTextMealInput(e.target.value)}
                placeholder="e.g. 2 chapatis and 1 bowl toor dal"
                className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
              />
              <button
                type="submit"
                disabled={analyzingMealText || !textMealInput.trim()}
                className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50"
              >
                {analyzingMealText ? 'Parsing...' : 'Parse'}
              </button>
            </form>

            {parsedMealItems.length > 0 && (
              <div className="flex flex-col gap-2 pt-2 border-t border-light-border dark:border-dark-border">
                <p className="text-label-sm font-medium text-light-text-secondary dark:text-dark-text-secondary">
                  {parsedMealSummary}
                </p>
                {parsedMealItems.map((it) => (
                  <div
                    key={it.id}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-label-md font-semibold truncate">{it.matchedFoodName || it.name}</p>
                        <span
                          className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${
                            it.matchedFoodId
                              ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                              : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                          }`}
                        >
                          {it.matchedFoodId ? 'Verified match' : 'Estimate'}
                        </span>
                      </div>
                      <p className="text-[11px] tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                        {it.servingLabel} · {Math.round(it.calories * it.quantity)} kcal · P {Math.round(it.protein * it.quantity)}g
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setParsedMealItems((prev) =>
                            prev
                              .map((p) => (p.id === it.id ? { ...p, quantity: Math.max(0, p.quantity - 0.5) } : p))
                              .filter((p) => p.quantity > 0)
                          )
                        }
                        className="w-7 h-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border"
                      >
                        -
                      </button>
                      <span className="text-label-sm tabular-nums w-8 text-center">{it.quantity}×</span>
                      <button
                        type="button"
                        onClick={() =>
                          setParsedMealItems((prev) =>
                            prev.map((p) => (p.id === it.id ? { ...p, quantity: p.quantity + 0.5 } : p))
                          )
                        }
                        className="w-7 h-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={loggingParsedMeal}
                  onClick={handleLogParsedMealItems}
                  className="min-h-[42px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  {loggingParsedMeal
                    ? 'Logging...'
                    : `Log ${parsedMealItems.length} item(s) (${Math.round(
                        parsedMealItems.reduce((s, it) => s + it.calories * it.quantity, 0)
                      )} kcal)`}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Create / Edit Custom Food Form */}
        {showCustomForm && (
          <form
            onSubmit={handleSaveCustomFood}
            className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-title-md">
                {editingCustomId ? 'Edit My Food' : 'Create custom food'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowCustomForm(false);
                  setEditingCustomId(null);
                }}
                aria-label="Close custom food form"
              >
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
            <input
              type="text"
              required
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              placeholder="Food name (e.g. Besan Chilla)"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
            />
            <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
              <button
                type="button"
                onClick={() => setCustomEntryMode('serving')}
                className={`py-1.5 rounded-sm text-label-sm font-semibold ${
                  customEntryMode === 'serving'
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : ''
                }`}
              >
                Macros per serving
              </button>
              <button
                type="button"
                onClick={() => setCustomEntryMode('per100g')}
                className={`py-1.5 rounded-sm text-label-sm font-semibold ${
                  customEntryMode === 'per100g'
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : ''
                }`}
              >
                Macros per 100 g
              </button>
            </div>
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
                kcal ({customEntryMode === 'per100g' ? '100g' : 'srv'})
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
                  step="0.1"
                  value={cPro}
                  onChange={(e) => setCPro(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                C (g)
                <input
                  type="number"
                  step="0.1"
                  value={cCarbs}
                  onChange={(e) => setCCarbs(e.target.value)}
                  className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                />
              </label>
              <label className="text-label-sm">
                F (g)
                <input
                  type="number"
                  step="0.1"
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
              {savingCustom ? 'Saving...' : editingCustomId ? 'Save changes' : 'Save & Log'}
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
                        grams: l.grams,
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
                  {allFoods.slice(0, 20).map((f) => (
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
              savedMeals.map((m) => {
                const subCheck = substituteSavedMeal({
                  savedMeal: m,
                  catalogFoods: allFoods,
                  preferences: userPrefs,
                });
                return (
                  <div
                    key={m.id}
                    className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-body-md font-medium truncate">{m.name}</p>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums truncate">
                          {m.items.length} items · {m.totalCalories} kcal · P {m.totalProtein}g · C {m.totalCarbs}g · F {m.totalFat}g
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSavedMealPendingDelete(m)}
                        aria-label={`Delete ${m.name}`}
                        className="w-10 h-10 rounded-md flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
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
                    {!subCheck.compatibleOriginal && subCheck.replacedCount > 0 && (
                      <div className="rounded-md bg-light-warning/10 dark:bg-dark-warning/10 border border-light-warning/35 dark:border-dark-warning/35 p-2.5 flex flex-col gap-1.5">
                        <span className="text-label-sm font-semibold text-light-warning dark:text-dark-warning">
                          Diet / allergy swap available ({subCheck.replacedCount} item{subCheck.replacedCount > 1 ? 's' : ''})
                        </span>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                          {subCheck.items
                            .filter((it) => it.wasReplaced)
                            .map((it) => `${it.originalName} → ${it.replacementName}`)
                            .join(', ')}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!firebaseUser) return;
                              try {
                                await Promise.all(
                                  subCheck.items.map((it) =>
                                    createMealLog({
                                      userId: firebaseUser.uid,
                                      trainerId: activeLink?.trainerId || '',
                                      sharedWithTrainer: Boolean(activeLink?.shareFood),
                                      logDate: selectedDate || todayDateIso(),
                                      mealSlot: slot,
                                      slotLabel: currentSlotMeta?.label,
                                      mealTime: currentSlotMeta?.timeLabel,
                                      matchedFoodId: it.foodId,
                                      foodName: it.replacementName,
                                      servingLabel: it.servingLabel,
                                      quantity: 1,
                                      calories: it.calories,
                                      protein: it.protein,
                                      carbs: it.carbs,
                                      fat: it.fat,
                                      fiber: it.fiber,
                                      source: 'saved_meal',
                                      status: 'swapped',
                                      clientRequestId: makeClientRequestId('swap_meal'),
                                      ...(it.wasReplaced ? { replacedPlannedFood: it.originalName } : {}),
                                    })
                                  )
                                );
                                showToast(`Logged allergy-safe swap for "${m.name}"`, 'success');
                                setCurrentView('client_nutrition');
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Could not log swap.', 'error');
                              }
                            }}
                            className="px-2.5 py-1 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                          >
                            Log safe swap ({subCheck.totalCalories} kcal)
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await updateSavedMeal(m.id, {
                                  name: m.name,
                                  defaultSlot: m.defaultSlot,
                                  items: subCheck.items.map((it) => ({
                                    foodId: it.foodId,
                                    foodName: it.replacementName,
                                    servingLabel: it.servingLabel,
                                    grams: it.grams,
                                    quantity: 1,
                                    calories: it.calories,
                                    protein: it.protein,
                                    carbs: it.carbs,
                                    fat: it.fat,
                                    fiber: it.fiber,
                                  })),
                                  totalCalories: subCheck.totalCalories,
                                  totalProtein: subCheck.totalProtein,
                                  totalCarbs: subCheck.totalCarbs,
                                  totalFat: subCheck.totalFat,
                                  totalFiber: subCheck.totalFiber,
                                });
                                showToast(`Updated "${m.name}" with safe ingredients`, 'success');
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Could not update preset.', 'error');
                              }
                            }}
                            className="px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                          >
                            Update preset
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : tab === 'recent' && !queryText.trim() ? (
          recentFoodItems.length === 0 ? (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Your recently logged foods will appear here.
            </div>
          ) : (
            recentFoodItems.map((m) => (
              <div
                key={m.key}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (m.food) {
                      setDetailFood(m.food);
                      setDetailInitGrams(m.grams);
                      setDetailInitLabel(m.servingLabel);
                    }
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-body-md font-medium truncate">{m.foodName}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {m.servingLabel} · {m.calories} kcal · P {m.protein}g
                  </p>
                </button>
                <button
                  type="button"
                  disabled={quickLoggingId === (m.matchedFoodId || m.foodName)}
                  onClick={() =>
                    handleLogFood({
                      id: m.matchedFoodId,
                      name: m.foodName,
                      servingLabel: m.servingLabel,
                      grams: m.grams,
                      calories: m.calories,
                      protein: m.protein,
                      carbs: m.carbs,
                      fat: m.fat,
                      isEstimate: m.isEstimate,
                    })
                  }
                  className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            ))
          )
        ) : tab === 'recipes' ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                {recipes.length} recipes
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedRecipe(null);
                  setCurrentView('client_create_recipe');
                }}
                className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
              >
                + Create recipe
              </button>
            </div>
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
                    {typeof r.fiber === 'number' ? ` · Fib ${r.fiber}g` : ''}
                  </p>
                </button>
                <button
                  type="button"
                  disabled={quickLoggingId === r.title}
                  onClick={() =>
                    handleLogFood({
                      name: r.title,
                      servingLabel: '1 serving',
                      grams:
                        r.cookedTotalGrams && r.servings
                          ? Math.round(r.cookedTotalGrams / Math.max(1, r.servings))
                          : undefined,
                      calories: r.calories,
                      protein: r.protein,
                      carbs: r.carbs,
                      fat: r.fat,
                      fiber: r.fiber,
                      source: 'recipe',
                    })
                  }
                  className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            ))}
          </div>
        ) : filteredFoods.length === 0 && aiQueryMatches.length === 0 ? (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 text-center flex flex-col gap-3">
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              {tab === 'favorites'
                ? 'No favorite foods yet. Tap the star icon on any food to save it here.'
                : tab === 'my_foods'
                  ? 'No custom foods yet. Create one for homemade dishes or scanned labels.'
                  : 'No deterministic match found for that query.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {queryText.trim() && isOnline && (
                <button
                  type="button"
                  disabled={aiQueryLoading}
                  onClick={handleAskAiFoodInterpret}
                  className="px-4 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary text-light-primary-text dark:text-dark-primary-text text-label-md font-semibold disabled:opacity-50"
                >
                  {aiQueryLoading ? 'Asking AI...' : `Ask AI to interpret "${queryText.trim()}"`}
                </button>
              )}
              <button
                type="button"
                onClick={() => openCustomFoodEditor()}
                className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
              >
                Add &ldquo;{queryText.trim() || 'custom food'}&rdquo;
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 px-1 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              <span>
                Showing {displayedFoods.length} of {filteredFoods.length} foods
                {queryResolution ? ` · ${queryResolution.latencyMs} ms` : ''}
              </span>
              {tab === 'all' && (
                <button
                  type="button"
                  onClick={() => setSafeOnlyFilter((v) => !v)}
                  className={`px-2 py-0.5 rounded-sm border text-[11px] font-semibold ${
                    safeOnlyFilter
                      ? 'bg-light-success/15 dark:bg-dark-success/15 border-light-success/40 dark:border-dark-success/40 text-light-success dark:text-dark-success'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  {safeOnlyFilter ? `Diet filter ON (${userPrefs.dietType})` : 'Show all diets'}
                </button>
              )}
            </div>

            {/* Ambiguity Clarification + Optional AI Interpretation Banner */}
            {queryText.trim() && (queryResolution?.needsClarification || queryResolution?.shouldInvokeAi) && (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-label-sm font-medium text-light-text-secondary dark:text-dark-text-secondary">
                    {queryResolution.clarificationPrompt || 'Want AI help interpreting regional or informal names?'}
                  </p>
                  {isOnline && (
                    <button
                      type="button"
                      disabled={aiQueryLoading}
                      onClick={handleAskAiFoodInterpret}
                      className="px-2.5 py-1 rounded-sm bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text text-label-sm font-semibold shrink-0 disabled:opacity-50"
                    >
                      {aiQueryLoading ? 'Thinking...' : 'Ask AI'}
                    </button>
                  )}
                </div>
                {queryResolution.matches.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {queryResolution.matches.slice(0, 3).map((m) => (
                      <button
                        key={m.food.id}
                        type="button"
                        onClick={() => {
                          setDetailFood(m.food);
                          setDetailInitGrams(undefined);
                          setDetailInitLabel(undefined);
                        }}
                        className="px-2.5 py-1 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                      >
                        {m.food.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Verified AI Interpretation Candidates */}
            {aiQueryMatches.length > 0 && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/55 dark:border-dark-primary/55 p-3 flex flex-col gap-2">
                <span className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text">
                  AI-interpreted canonical matches (verified database)
                </span>
                {aiQueryMatches.map((m) => (
                  <div
                    key={m.food.id}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDetailFood(m.food);
                        setDetailInitGrams(undefined);
                        setDetailInitLabel(undefined);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-label-md font-semibold truncate">{m.food.name}</p>
                      <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums truncate">
                        {m.food.servingLabel} · {m.food.calories} kcal · {m.reasons[0] || m.matchedVia}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleLogFood({
                          id: m.food.id,
                          name: m.food.name,
                          servingLabel: m.food.servingLabel,
                          grams: m.food.servingGrams,
                          calories: m.food.calories,
                          protein: m.food.protein,
                          carbs: m.food.carbs,
                          fat: m.food.fat,
                          fiber: estimateFoodFiberG(m.food),
                          preparationState: m.food.preparationState,
                          reliabilityLabel: m.food.reliabilityLabel,
                          isEstimate: !m.food.verified,
                        })
                      }
                      className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                    >
                      Log
                    </button>
                  </div>
                ))}
              </section>
            )}

            {smartSwapCandidates.length > 0 && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary/45 dark:border-dark-primary/45 p-3 flex flex-col gap-2">
                <span className="text-label-md font-semibold">
                  Smart substitutes for &ldquo;{mealSwapContext?.plannedFood}&rdquo;
                </span>
                {smartSwapCandidates.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-label-md font-semibold truncate">
                        {sub.name}{' '}
                        <span className="text-light-primary-text dark:text-dark-primary-text tabular-nums">
                          ({sub.similarityScore}% match)
                        </span>
                      </p>
                      <p className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                        {sub.servingLabel} · {sub.calories} kcal · P {sub.protein}g · Fib {sub.fiber}g
                      </p>
                      <p className="text-[11px] text-light-text-muted dark:text-dark-text-muted truncate">
                        {sub.macroDeltaSummary} {sub.reasons[0] ? `· ${sub.reasons[0]}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleLogFood({
                          id: sub.foodId,
                          name: sub.name,
                          servingLabel: sub.servingLabel,
                          grams: sub.grams,
                          calories: sub.calories,
                          protein: sub.protein,
                          carbs: sub.carbs,
                          fat: sub.fat,
                          fiber: sub.fiber,
                          preparationState: sub.preparationState,
                          reliabilityLabel: sub.reliabilityLabel,
                          isEstimate: sub.isEstimate,
                        })
                      }
                      className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                    >
                      Swap
                    </button>
                  </div>
                ))}
              </section>
            )}

            {smartSlotSuggestions.length > 0 && tab === 'all' && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
                <span className="text-label-md font-semibold">
                  Recommended for {currentSlotMeta?.label || slot}
                </span>
                {smartSlotSuggestions.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-label-md font-semibold truncate">{rec.name}</p>
                      <p className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                        {rec.servingLabel} · {rec.calories} kcal · P {rec.protein}g · Fib {rec.fiber}g
                      </p>
                      <p className="text-[11px] text-light-text-muted dark:text-dark-text-muted truncate">
                        {rec.reasons.join(' · ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleLogFood({
                          id: rec.foodId,
                          name: rec.name,
                          servingLabel: rec.servingLabel,
                          grams: rec.grams,
                          calories: rec.calories,
                          protein: rec.protein,
                          carbs: rec.carbs,
                          fat: rec.fat,
                          fiber: rec.fiber,
                          preparationState: rec.preparationState,
                          reliabilityLabel: rec.reliabilityLabel,
                          isEstimate: rec.isEstimate,
                          source: rec.kind === 'saved_meal' ? 'saved_meal' : rec.kind === 'recipe' ? 'recipe' : 'manual',
                        })
                      }
                      className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                    >
                      + Log
                    </button>
                  </div>
                ))}
              </section>
            )}

            {displayedFoods.map((food) => {
              const starred = Boolean(food.isFavorite) || favoriteFoodIds.includes(food.id);
              const isOwnedCustom = Boolean(firebaseUser?.uid && food.ownerId === firebaseUser.uid);
              const lastPortion = getLastUsedPortion(firebaseUser?.uid, food.id);
              const quickGrams = lastPortion?.grams || food.servingGrams || 100;
              const quickLabel = lastPortion?.label || food.servingLabel || `${quickGrams} g`;
              const quickScaled = scaleFoodWithServings(food, quickGrams, 1);
              const compat = isFoodCompatibleWithProfile(food, userPrefs);
              const prepState = food.preparationState || inferPreparationState(food.name, food.category);

              return (
                <div
                  key={food.id}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDetailFood(food);
                      setDetailInitGrams(undefined);
                      setDetailInitLabel(undefined);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-body-md font-medium truncate">{food.name}</p>
                      {isOwnedCustom ? (
                        <span className="px-1.5 py-0.5 rounded-sm text-label-sm font-semibold bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text shrink-0">
                          My Food
                        </span>
                      ) : (
                        <span
                          className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold shrink-0 ${
                            food.verified
                              ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                              : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                          }`}
                        >
                          {food.verified ? 'Verified' : 'Estimate'}
                        </span>
                      )}
                      {!compat.compatible && (
                        <span className="px-1.5 py-0.5 rounded-sm text-[11px] font-semibold bg-light-error/15 dark:bg-dark-error/15 text-light-error dark:text-dark-error shrink-0">
                          {compat.reasons[0]}
                        </span>
                      )}
                    </div>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                      {quickLabel} · {quickScaled.calories} kcal · P {quickScaled.protein}g · C {quickScaled.carbs}g · F {quickScaled.fat}g · Fib {quickScaled.fiber}g
                    </p>
                    <p className="text-[11px] text-light-text-muted dark:text-dark-text-muted tabular-nums">
                      {food.per100g ? `Per 100g: ${food.per100g.calories} kcal · ` : ''}
                      Tap for portions &amp; micronutrients
                    </p>
                  </button>

                  {isOwnedCustom && tab === 'my_foods' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openCustomFoodEditor(food)}
                        aria-label={`Edit ${food.name}`}
                        className="w-9 h-9 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary shrink-0"
                      >
                        <Icon name="edit" className="text-[18px]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomFoodPendingDelete(food)}
                        aria-label={`Delete ${food.name}`}
                        className="w-9 h-9 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error shrink-0"
                      >
                        <Icon name="delete_outline" className="text-[18px]" />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => handleStarFood(food)}
                    aria-label="Toggle favorite"
                    className="w-9 h-9 rounded-full flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary shrink-0"
                  >
                    <Icon
                      name={starred ? 'star' : 'star_outline'}
                      filled={starred}
                      className={starred ? 'text-light-warning dark:text-dark-warning' : ''}
                    />
                  </button>

                  <button
                    type="button"
                    disabled={quickLoggingId === food.id}
                    onClick={() =>
                      handleLogFood({
                        id: food.id,
                        name: food.name,
                        servingLabel: quickLabel,
                        grams: quickGrams,
                        calories: quickScaled.calories,
                        protein: quickScaled.protein,
                        carbs: quickScaled.carbs,
                        fat: quickScaled.fat,
                        fiber: quickScaled.fiber,
                        preparationState: prepState,
                        reliabilityLabel: food.verified ? 'verified_catalog' : 'ai_estimate',
                        isEstimate: !food.verified,
                      })
                    }
                    className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold shrink-0 disabled:opacity-50"
                  >
                    {quickLoggingId === food.id ? '...' : 'Log'}
                  </button>
                </div>
              );
            })}
          </>
        )}
      </main>

      <FoodDetailSheet
        food={detailFood}
        mealSlot={slot}
        slotLabel={currentSlotMeta?.label}
        mealTime={currentSlotMeta?.timeLabel}
        logDate={selectedDate || todayDateIso()}
        swapContext={mealSwapContext}
        initialGrams={detailInitGrams}
        initialLabel={detailInitLabel}
        queryText={queryText}
        onClose={() => setDetailFood(null)}
        onLogged={() => setCurrentView('client_nutrition')}
      />

      <ConfirmDialog
        open={Boolean(savedMealPendingDelete)}
        title="Delete saved meal?"
        description={
          savedMealPendingDelete
            ? `Remove "${savedMealPendingDelete.name}" from your saved meals? Logged meals on past days will stay intact.`
            : ''
        }
        confirmLabel="Delete"
        busy={deletingSavedMeal}
        onCancel={() => setSavedMealPendingDelete(null)}
        onConfirm={async () => {
          if (!savedMealPendingDelete) return;
          setDeletingSavedMeal(true);
          try {
            await deleteSavedMeal(savedMealPendingDelete.id);
            showToast(`Removed "${savedMealPendingDelete.name}"`, 'info');
            setSavedMealPendingDelete(null);
          } catch {
            showToast('Could not delete saved meal.', 'error');
          } finally {
            setDeletingSavedMeal(false);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(customFoodPendingDelete)}
        title="Delete custom food?"
        description={
          customFoodPendingDelete
            ? `Remove "${customFoodPendingDelete.name}" from My Foods? Past meal logs remain unchanged.`
            : ''
        }
        confirmLabel="Delete"
        busy={deletingCustomFood}
        onCancel={() => setCustomFoodPendingDelete(null)}
        onConfirm={async () => {
          if (!customFoodPendingDelete || !firebaseUser) return;
          setDeletingCustomFood(true);
          try {
            await softDeleteCustomFood(customFoodPendingDelete.id, firebaseUser.uid);
            showToast(`Removed "${customFoodPendingDelete.name}"`, 'info');
            setCustomFoodPendingDelete(null);
          } catch {
            showToast('Could not delete custom food.', 'error');
          } finally {
            setDeletingCustomFood(false);
          }
        }}
      />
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
  const [labelResult, setLabelResult] = useState<LabelScanResult | null>(null);
  const [labelSaveToFoods, setLabelSaveToFoods] = useState(true);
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

    const barcodeCandidates = Array.from(
      new Set(
        [
          cleanCode,
          cleanCode.length === 12 && /^\d+$/.test(cleanCode) ? `0${cleanCode}` : '',
          cleanCode.length === 13 && cleanCode.startsWith('0') ? cleanCode.slice(1) : '',
        ].filter(Boolean)
      )
    );

    const localMatch = allFoods.find(
      (f) => f.barcode && barcodeCandidates.includes(f.barcode)
    );
    if (localMatch && firebaseUser) {
      try {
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
          grams: localMatch.servingGrams || 100,
          quantity: 1,
          calories: localMatch.calories,
          protein: localMatch.protein,
          carbs: localMatch.carbs,
          fat: localMatch.fat,
          fiber: localMatch.fiber,
          preparationState: localMatch.preparationState,
          reliabilityLabel: localMatch.reliabilityLabel,
          source: 'barcode',
          status: 'logged',
          matchedFoodId: localMatch.id,
          isEstimate: !localMatch.verified,
          clientRequestId: makeClientRequestId('barcode'),
        });
        void recordFoodRecentUsage({
          userId: firebaseUser.uid,
          foodId: localMatch.id,
          lastPortionLabel: localMatch.servingLabel,
          lastGrams: localMatch.servingGrams || 100,
        });
        showToast(`Scanned & logged ${localMatch.name}`, 'success');
        setCurrentView('client_nutrition');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not log scanned food.', 'error');
      }
      return;
    }

    try {
      const data = await lookupBarcodeApi(cleanCode);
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
          grams: data.product.servingGrams || 100,
          quantity: 1,
          calories: data.product.calories,
          protein: data.product.protein,
          carbs: data.product.carbs,
          fat: data.product.fat,
          fiber: data.product.fiber,
          reliabilityLabel: data.product.verified ? 'verified_catalog' : 'deterministic_estimate',
          source: 'barcode',
          status: 'logged',
          isEstimate: !data.product.verified,
          clientRequestId: makeClientRequestId('barcode'),
        });
        showToast(`Scanned ${data.product.name} (${data.product.calories} kcal)`, 'success');
        setCurrentView('client_nutrition');
        return;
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
    const effectiveMode = modeOverride || (scanMode === 'label' ? 'label' : 'food');
    setAnalyzing(true);
    setPreviewDataUrl(dataUrl);
    setLabelResult(null);
    try {
      if (effectiveMode === 'label') {
        const [uploadedUri, scannedLabel] = await Promise.all([
          uploadMediaFile({
            ownerId: firebaseUser.uid,
            trainerId: activeLink?.trainerId || '',
            sharedWithTrainer: Boolean(activeLink?.shareFood),
            category: 'meal',
            mimeType,
            dataUrl,
          }),
          scanNutritionLabelApi({
            imageBase64: dataUrl,
            mimeType,
          }),
        ]);
        setMediaUri(uploadedUri);
        setMealSummary(scannedLabel.productName || 'Scanned nutrition label');
        setItems([]);
        setLabelResult(scannedLabel);
      } else {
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
            scanMode: 'food',
            catalogFoods: allFoods,
          }),
        ]);
        setMediaUri(uploadedUri);
        setMealSummary(aiResult.mealSummary);
        setItems(aiResult.items);
      }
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
            // Fall through to OCR barcode read or modal
          }
        }

        // Fallback: capture frame and read barcode digits via vision OCR backend
        if (videoRef.current.videoWidth > 0) {
          try {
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
              const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
              showToast('Reading barcode digits...', 'info');
              const ocrRes = await readBarcodeImageApi({
                imageBase64: dataUrl,
                mimeType: 'image/jpeg',
              });
              if (ocrRes.found && ocrRes.product && firebaseUser) {
                await createMealLog({
                  userId: firebaseUser.uid,
                  trainerId: activeLink?.trainerId || '',
                  sharedWithTrainer: Boolean(activeLink?.shareFood),
                  logDate: selectedDate || todayDateIso(),
                  mealSlot,
                  slotLabel: activeSlotMeta?.label,
                  mealTime: activeSlotMeta?.timeLabel,
                  foodName: ocrRes.product.name,
                  servingLabel: ocrRes.product.servingLabel,
                  grams: ocrRes.product.servingGrams || 100,
                  quantity: 1,
                  calories: ocrRes.product.calories,
                  protein: ocrRes.product.protein,
                  carbs: ocrRes.product.carbs,
                  fat: ocrRes.product.fat,
                  fiber: ocrRes.product.fiber,
                  reliabilityLabel: ocrRes.product.verified
                    ? 'verified_catalog'
                    : 'deterministic_estimate',
                  source: 'barcode',
                  status: 'logged',
                  isEstimate: !ocrRes.product.verified,
                  clientRequestId: makeClientRequestId('barcode'),
                });
                showToast(`Scanned ${ocrRes.product.name} (${ocrRes.product.calories} kcal)`, 'success');
                setCurrentView('client_nutrition');
                return;
              }
              if (ocrRes.barcode || ocrRes.ocrBarcode) {
                await handleDetectedBarcode((ocrRes.barcode || ocrRes.ocrBarcode)!);
                return;
              }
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
    setLabelResult(null);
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
              fiber:
                it.fiber ??
                estimateFoodFiberG({
                  name: it.name,
                  servingLabel: it.servingLabel,
                  calories: it.calories,
                  protein: it.protein,
                  carbs: it.carbs,
                  fat: it.fat,
                }),
              verified: false,
              reliabilityLabel: 'ai_estimate',
              preparationState: it.preparationState || inferPreparationState(it.name),
              category: 'AI Estimate',
              isFavorite: false,
            });
            resolvedFoodIds.set(it.id, createdId);
          }
        }
      }

      const requestId = makeClientRequestId('photo');
      await Promise.all(
        items.map((it, idx) => {
          const matchedId = it.matchedFoodId || resolvedFoodIds.get(it.id);
          const itemFiber =
            typeof it.fiber === 'number'
              ? Number((it.fiber * it.quantity).toFixed(1))
              : Number(
                  (
                    estimateFoodFiberG({
                      name: it.name,
                      servingLabel: it.servingLabel,
                      calories: it.calories,
                      protein: it.protein,
                      carbs: it.carbs,
                      fat: it.fat,
                    }) * it.quantity
                  ).toFixed(1)
                );
          if (matchedId) {
            void recordFoodRecentUsage({
              userId: firebaseUser.uid,
              foodId: matchedId,
              lastPortionLabel: it.servingLabel,
              lastGrams: 100,
            });
          }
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
            grams: Math.round(100 * it.quantity),
            quantity: it.quantity,
            calories: Math.round(it.calories * it.quantity),
            protein: Math.round(it.protein * it.quantity),
            carbs: Math.round(it.carbs * it.quantity),
            fat: Math.round(it.fat * it.quantity),
            fiber: itemFiber,
            preparationState: it.preparationState || inferPreparationState(it.name),
            reliabilityLabel:
              it.reliabilityLabel || (it.isEstimate ? 'ai_estimate' : 'verified_catalog'),
            source: 'ai_photo',
            status: 'logged',
            isEstimate: Boolean(it.isEstimate),
            ...(matchedId ? { matchedFoodId: matchedId } : {}),
            photoUrl,
            clientRequestId: `${requestId}_${idx}`,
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

  const handleSaveAndLogLabel = async () => {
    if (!firebaseUser || !labelResult) return;
    setSaving(true);
    try {
      const srvG = Math.max(1, Math.round(labelResult.servingGrams || 100));
      const kcal = Math.max(0, Math.round(labelResult.perServing.calories || 0));
      const p = Math.max(0, Math.round(labelResult.perServing.protein || 0));
      const c = Math.max(0, Math.round(labelResult.perServing.carbs || 0));
      const f = Math.max(0, Math.round(labelResult.perServing.fat || 0));
      const fib = Math.max(0, Number((labelResult.perServing.fiber || 0).toFixed(1)));
      const factor = 100 / srvG;
      const per100g = {
        calories: Math.round(kcal * factor),
        protein: Number((p * factor).toFixed(1)),
        carbs: Number((c * factor).toFixed(1)),
        fat: Number((f * factor).toFixed(1)),
        fiber: Number((fib * factor).toFixed(1)),
      };

      let savedFoodId: string | undefined;
      if (labelSaveToFoods) {
        savedFoodId = await createCustomFood({
          ownerId: firebaseUser.uid,
          name: labelResult.productName.trim() || 'Scanned Label Food',
          brand: labelResult.brand?.trim() || 'Scanned Label',
          source: 'label_scan',
          qualityStatus: 'pending_validation',
          defaultUnit: 'g',
          servingLabel: labelResult.servingLabel.trim() || `${srvG} g`,
          servingGrams: srvG,
          calories: kcal,
          protein: p,
          carbs: c,
          fat: f,
          fiber: fib,
          per100g,
          householdMeasures: [
            { label: labelResult.servingLabel.trim() || '1 serving', grams: srvG, isDefault: true },
          ],
          verified: false,
          reliabilityLabel: 'deterministic_estimate',
          preparationState: 'cooked',
          category: 'Packaged & Labels',
          isFavorite: false,
        });
      }

      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: selectedDate || todayDateIso(),
        mealSlot,
        slotLabel: activeSlotMeta?.label,
        mealTime: activeSlotMeta?.timeLabel,
        foodName: labelResult.productName.trim() || 'Scanned Label Food',
        servingLabel: labelResult.servingLabel.trim() || `${srvG} g`,
        grams: srvG,
        quantity: 1,
        calories: kcal,
        protein: p,
        carbs: c,
        fat: f,
        fiber: fib,
        reliabilityLabel: 'deterministic_estimate',
        source: 'ai_photo',
        status: 'logged',
        isEstimate: false,
        ...(savedFoodId ? { matchedFoodId: savedFoodId } : {}),
        photoUrl: mediaUri || '',
        clientRequestId: makeClientRequestId('label'),
      });
      if (savedFoodId) {
        void recordFoodRecentUsage({
          userId: firebaseUser.uid,
          foodId: savedFoodId,
          lastPortionLabel: labelResult.servingLabel.trim() || `${srvG} g`,
          lastGrams: srvG,
        });
      }
      showToast(
        `Logged ${labelResult.productName || 'label'} (${kcal} kcal)${labelSaveToFoods ? ' & saved to My Foods' : ''}`,
        'success'
      );
      setCurrentView('client_nutrition');
    } catch {
      showToast('Could not save nutrition label.', 'error');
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
          <header className="relative z-20 px-4 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('client_nutrition')}
              aria-label="Close camera"
              className="w-11 h-11 rounded-full bg-black/35 backdrop-blur-md text-white flex items-center justify-center active:scale-95 transition-transform shrink-0"
            >
              <Icon name="close" className="text-[22px]" />
            </button>

            <div className="flex flex-col items-center min-w-0">
              <span className="font-display text-[22px] font-bold tracking-tight text-white drop-shadow-sm truncate">
                Calothrix
              </span>
              <span className="text-label-sm text-white/75 truncate max-w-full">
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
            <div className="grid grid-cols-4 gap-1.5 min-[390px]:gap-2">
              <button
                type="button"
                onClick={() => setScanMode('food')}
                className={`min-h-[70px] rounded-xl px-1 py-2.5 backdrop-blur-md flex flex-col items-center justify-center gap-1.5 transition-all min-w-0 ${
                  scanMode === 'food'
                    ? 'bg-white/20 border-2 border-white text-white shadow-md'
                    : 'bg-black/45 border border-white/20 text-white/85 hover:bg-black/60'
                }`}
              >
                <Icon name="center_focus_weak" className="text-[22px]" />
                <span className="text-[11px] min-[390px]:text-label-sm font-medium whitespace-nowrap truncate max-w-full">Food Scan</span>
              </button>

              <button
                type="button"
                onClick={() => setScanMode('label')}
                className={`min-h-[70px] rounded-xl px-1 py-2.5 backdrop-blur-md flex flex-col items-center justify-center gap-1.5 transition-all min-w-0 ${
                  scanMode === 'label'
                    ? 'bg-white/20 border-2 border-white text-white shadow-md'
                    : 'bg-black/45 border border-white/20 text-white/85 hover:bg-black/60'
                }`}
              >
                <Icon name="dehaze" className="text-[22px]" />
                <span className="text-[11px] min-[390px]:text-label-sm font-medium whitespace-nowrap truncate max-w-full">Label</span>
              </button>

              <button
                type="button"
                onClick={() => setScanMode('barcode')}
                className={`min-h-[70px] rounded-xl px-1 py-2.5 backdrop-blur-md flex flex-col items-center justify-center gap-1.5 transition-all min-w-0 ${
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
                <span className="text-[11px] min-[390px]:text-label-sm font-medium whitespace-nowrap truncate max-w-full">Barcode</span>
              </button>

              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="min-h-[70px] rounded-xl px-1 py-2.5 backdrop-blur-md bg-black/45 border border-white/20 text-white/85 hover:bg-black/60 flex flex-col items-center justify-center gap-1.5 transition-all min-w-0"
              >
                <Icon name="photo_library" className="text-[22px]" />
                <span className="text-[11px] min-[390px]:text-label-sm font-medium whitespace-nowrap truncate max-w-full">Photos</span>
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
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md min-w-0 flex-1 text-center truncate">
          {scanMode === 'label' ? 'Nutrition label review' : 'Snap a meal'}
        </h1>
        <select
          value={mealSlot}
          onChange={(e) => setMealSlot(e.target.value as MealSlot)}
          className="min-h-[44px] rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md max-w-[140px] shrink-0"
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

            {labelResult && scanMode === 'label' && (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-label-md font-semibold">Extracted Label Values</span>
                  <span className="px-2 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                    User generated · Pending validation
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="text-label-sm flex flex-col gap-1 col-span-2">
                    <span>Product name</span>
                    <input
                      type="text"
                      value={labelResult.productName}
                      onChange={(e) =>
                        setLabelResult((prev) => (prev ? { ...prev, productName: e.target.value } : prev))
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                    />
                  </label>
                  <label className="text-label-sm flex flex-col gap-1">
                    <span>Brand</span>
                    <input
                      type="text"
                      value={labelResult.brand || ''}
                      onChange={(e) =>
                        setLabelResult((prev) => (prev ? { ...prev, brand: e.target.value } : prev))
                      }
                      placeholder="Optional"
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                    />
                  </label>
                  <label className="text-label-sm flex flex-col gap-1">
                    <span>Serving label</span>
                    <input
                      type="text"
                      value={labelResult.servingLabel}
                      onChange={(e) =>
                        setLabelResult((prev) => (prev ? { ...prev, servingLabel: e.target.value } : prev))
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  <label className="text-[11px] flex flex-col gap-1">
                    <span>Srv (g)</span>
                    <input
                      type="number"
                      min={1}
                      value={labelResult.servingGrams}
                      onChange={(e) =>
                        setLabelResult((prev) =>
                          prev ? { ...prev, servingGrams: Math.max(1, Number(e.target.value) || 1) } : prev
                        )
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1.5 text-label-sm tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] flex flex-col gap-1">
                    <span>kcal</span>
                    <input
                      type="number"
                      min={0}
                      value={labelResult.perServing.calories}
                      onChange={(e) =>
                        setLabelResult((prev) =>
                          prev
                            ? {
                                ...prev,
                                perServing: { ...prev.perServing, calories: Math.max(0, Number(e.target.value) || 0) },
                              }
                            : prev
                        )
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1.5 text-label-sm tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] flex flex-col gap-1">
                    <span>P (g)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={labelResult.perServing.protein}
                      onChange={(e) =>
                        setLabelResult((prev) =>
                          prev
                            ? {
                                ...prev,
                                perServing: { ...prev.perServing, protein: Math.max(0, Number(e.target.value) || 0) },
                              }
                            : prev
                        )
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1.5 text-label-sm tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] flex flex-col gap-1">
                    <span>C (g)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={labelResult.perServing.carbs}
                      onChange={(e) =>
                        setLabelResult((prev) =>
                          prev
                            ? {
                                ...prev,
                                perServing: { ...prev.perServing, carbs: Math.max(0, Number(e.target.value) || 0) },
                              }
                            : prev
                        )
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1.5 text-label-sm tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] flex flex-col gap-1">
                    <span>F (g)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={labelResult.perServing.fat}
                      onChange={(e) =>
                        setLabelResult((prev) =>
                          prev
                            ? {
                                ...prev,
                                perServing: { ...prev.perServing, fat: Math.max(0, Number(e.target.value) || 0) },
                              }
                            : prev
                        )
                      }
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-1.5 py-1.5 text-label-sm tabular-nums"
                    />
                  </label>
                </div>

                <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised px-3 py-2 flex items-center justify-between text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  <span>Per 100 g normalized:</span>
                  <span>
                    {Math.round(
                      (labelResult.perServing.calories * 100) / Math.max(1, labelResult.servingGrams || 100)
                    )}{' '}
                    kcal · P{' '}
                    {((labelResult.perServing.protein * 100) / Math.max(1, labelResult.servingGrams || 100)).toFixed(1)}
                    g · C{' '}
                    {((labelResult.perServing.carbs * 100) / Math.max(1, labelResult.servingGrams || 100)).toFixed(1)}g
                    · F{' '}
                    {((labelResult.perServing.fat * 100) / Math.max(1, labelResult.servingGrams || 100)).toFixed(1)}g
                  </span>
                </div>

                <label className="flex items-center gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  <input
                    type="checkbox"
                    checked={labelSaveToFoods}
                    onChange={(e) => setLabelSaveToFoods(e.target.checked)}
                    className="accent-light-primary dark:accent-dark-primary"
                  />
                  <span>Save product to My Foods</span>
                </label>

                <button
                  type="button"
                  disabled={saving || analyzing}
                  onClick={handleSaveAndLogLabel}
                  className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
                >
                  {saving
                    ? 'Saving...'
                    : `Save & Log Label (${Math.round(labelResult.perServing.calories)} kcal)`}
                </button>
              </div>
            )}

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
    profile,
    firebaseUser,
    selectedDate,
    dietResolution,
    allFoods,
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
  const assignedDiet = dietResolution.activePlan;
  const editPermission = dietResolution.editPermission;
  const todayDay = assignedDiet?.days?.[0];

  const userPrefs: UserNutritionPreferences = useMemo(
    () => ({
      dietType: profile?.dietType || 'Mixed',
      foodAllergies: profile?.foodAllergies,
      dislikedFoods: profile?.dislikedFoods,
      availableIngredients: profile?.availableIngredients,
      budgetPreference: profile?.budgetPreference,
      dailyFoodBudgetInr: profile?.dailyFoodBudgetInr,
    }),
    [profile]
  );

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center gap-3">
        <button
          type="button"
          onClick={() => setCurrentView('client_home')}
          aria-label="Back"
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="arrow_back" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="font-headline text-headline-lg truncate">Today&apos;s meals from coach</h1>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary truncate">
            {activeLink ? `Plan by ${activeLink.trainerName}` : assignedDiet?.title || 'Coach nutrition plan'}
            {dietResolution.isTrainerAssigned
              ? ` · ${
                  editPermission === 'locked'
                    ? 'Swaps locked by coach'
                    : editPermission === 'swaps_only'
                      ? 'Smart swaps allowed'
                      : 'Editable'
                }`
              : ''}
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
          todayDay.meals.map((meal, idx) => {
            const smartSubs =
              ateOtherIdx === idx
                ? findSmartMealSubstitutions({
                    sourceName: meal.summary,
                    targetCalories: meal.calories,
                    targetProtein: meal.protein,
                    targetCarbs: meal.carbs,
                    targetFat: meal.fat,
                    targetFiber: meal.fiber,
                    slot: meal.slot,
                    catalogFoods: allFoods,
                    preferences: userPrefs,
                    limit: 3,
                  })
                : [];
            const isLocked = dietResolution.isTrainerAssigned && editPermission === 'locked';

            return (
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
                      {typeof meal.fiber === 'number' ? ` · Fib ${meal.fiber}g` : ''}
                    </p>
                  </div>
                </div>

                {meal.coachNote && (
                  <p className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised px-3 py-2 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    Coach note: {meal.coachNote}
                  </p>
                )}

                {!isLocked && meal.alternatives && meal.alternatives.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      Swap options:
                    </span>
                    {meal.alternatives.map((alt, ai) => {
                      const altSafe = isTextCompatibleWithDietAndAllergies(alt, undefined, userPrefs);
                      return (
                        <button
                          key={ai}
                          type="button"
                          onClick={async () => {
                            if (!firebaseUser) return;
                            try {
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
                                fiber:
                                  meal.fiber ??
                                  estimateFoodFiberG({
                                    name: alt,
                                    servingLabel: '1 serving',
                                    calories: meal.calories,
                                    protein: meal.protein,
                                    carbs: meal.carbs,
                                    fat: meal.fat,
                                  }),
                                source: 'coach_plan',
                                status: 'swapped',
                                isEstimate: true,
                                reliabilityLabel: 'ai_estimate',
                                replacedPlannedFood: meal.summary,
                              });
                              showToast(`Logged alternative: ${alt}`, 'success');
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Could not log alternative.', 'error');
                            }
                          }}
                          className={`px-2.5 py-1 rounded-full border text-label-sm ${
                            altSafe.compatible
                              ? 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border hover:border-light-primary dark:hover:border-dark-primary'
                              : 'bg-light-error/10 dark:bg-dark-error/10 border-light-error/40 dark:border-dark-error/40 text-light-error dark:text-dark-error'
                          }`}
                        >
                          {alt}{!altSafe.compatible ? ' (!)' : ''}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!firebaseUser) return;
                      try {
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
                          fiber:
                            meal.fiber ??
                            estimateFoodFiberG({
                              name: meal.summary,
                              servingLabel: '1 serving',
                              calories: meal.calories,
                              protein: meal.protein,
                              carbs: meal.carbs,
                              fat: meal.fat,
                            }),
                          source: 'coach_plan',
                          status: 'eaten',
                        });
                        showToast(`Logged ${meal.slotLabel || meal.slot} as eaten`, 'success');
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Could not log meal.', 'error');
                      }
                    }}
                    className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                  >
                    Log eaten
                  </button>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => {
                      setAteOtherIdx(ateOtherIdx === idx ? null : idx);
                      setOtherFoodName('');
                      setOtherCalories(String(meal.calories));
                    }}
                    className="min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium disabled:opacity-50"
                  >
                    {isLocked ? 'Locked' : 'Smart swap'}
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

                {!isLocked && ateOtherIdx === idx && (
                  <div className="pt-2 border-t border-light-border dark:border-dark-border flex flex-col gap-2">
                    {smartSubs.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-label-sm font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                          Smart macro-matched substitutes ({userPrefs.dietType})
                        </span>
                        {smartSubs.map((sub) => (
                          <div
                            key={sub.id}
                            className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised p-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-label-md font-medium truncate">
                                {sub.name}{' '}
                                <span className="text-light-primary-text dark:text-dark-primary-text text-[11px] tabular-nums">
                                  ({sub.similarityScore}%)
                                </span>
                              </p>
                              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums truncate">
                                {sub.servingLabel} · {sub.calories} kcal · P {sub.protein}g · Fib {sub.fiber}g ·{' '}
                                {sub.macroDeltaSummary}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!firebaseUser) return;
                                try {
                                  await createMealLog({
                                    userId: firebaseUser.uid,
                                    trainerId: activeLink?.trainerId || '',
                                    sharedWithTrainer: Boolean(activeLink?.shareFood),
                                    logDate: selectedDate || todayDateIso(),
                                    mealSlot: meal.slot,
                                    slotLabel: meal.slotLabel,
                                    mealTime: meal.timeLabel,
                                    foodName: sub.name,
                                    servingLabel: sub.servingLabel,
                                    quantity: 1,
                                    calories: sub.calories,
                                    protein: sub.protein,
                                    carbs: sub.carbs,
                                    fat: sub.fat,
                                    fiber: sub.fiber,
                                    preparationState: sub.preparationState,
                                    reliabilityLabel: sub.reliabilityLabel,
                                    isEstimate: sub.isEstimate,
                                    matchedFoodId: sub.foodId,
                                    source: 'coach_plan',
                                    status: 'swapped',
                                    replacedPlannedFood: meal.summary,
                                  });
                                  setAteOtherIdx(null);
                                  showToast(`Swapped to ${sub.name} (${sub.calories} kcal)`, 'success');
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : 'Could not log swap.', 'error');
                                }
                              }}
                              className="px-2.5 py-1 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                            >
                              Swap
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={otherFoodName}
                        onChange={(e) => setOtherFoodName(e.target.value)}
                        placeholder="Or enter custom replacement..."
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
                          try {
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
                              reliabilityLabel: 'ai_estimate',
                              replacedPlannedFood: meal.summary,
                            });
                            setAteOtherIdx(null);
                            showToast(`Logged swap for ${meal.slotLabel || meal.slot}`, 'success');
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : 'Could not save swap.', 'error');
                          }
                        }}
                        className="flex-1 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                      >
                        Save custom swap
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
            );
          })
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
    setSelectedRecipe,
    setCurrentView,
    showToast,
  } = useApp();

  const recipe = selectedRecipe || recipes[0];
  const [servings, setServings] = useState(1);
  const [tab, setTab] = useState<'ingredients' | 'steps'>('ingredients');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const activeLink = clientLinks.find((l) => l.status === 'active');

  if (!recipe) {
    return null;
  }

  const isOwner = Boolean(firebaseUser?.uid && recipe.ownerId === firebaseUser.uid);
  const isBookmarked = bookmarkedRecipeIds.includes(recipe.id);
  const ratio = servings / Math.max(1, recipe.servings || 1);
  const isEstimated = Boolean(recipe.isEstimatedNutrition || recipe.mode === 'calculated');
  const scaledFiber =
    typeof recipe.fiber === 'number' ? Number((recipe.fiber * ratio).toFixed(1)) : undefined;

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <div className="relative h-56 bg-light-surface-raised dark:bg-dark-surface-raised">
        <MediaImage src={recipe.photoUrl} alt={recipe.title} className="w-full h-full object-cover" />
        <div className="absolute top-[max(1rem,env(safe-area-inset-top,0px))] left-4 right-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCurrentView('client_nutrition')}
            aria-label="Back"
            className="w-11 h-11 rounded-full bg-black/60 text-white flex items-center justify-center shrink-0"
          >
            <Icon name="arrow_back" />
          </button>
          <div className="flex items-center gap-2">
            {isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRecipe(recipe);
                    setCurrentView('client_create_recipe');
                  }}
                  aria-label="Edit recipe"
                  className="w-11 h-11 rounded-full bg-black/60 text-white flex items-center justify-center shrink-0"
                >
                  <Icon name="edit" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(true)}
                  aria-label="Delete recipe"
                  className="w-11 h-11 rounded-full bg-black/60 text-white flex items-center justify-center shrink-0"
                >
                  <Icon name="delete" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => firebaseUser && toggleRecipeBookmark(firebaseUser.uid, recipe.id, !isBookmarked)}
              aria-label="Bookmark recipe"
              className="w-11 h-11 rounded-full bg-black/60 text-white flex items-center justify-center shrink-0"
            >
              <Icon name={isBookmarked ? 'bookmark' : 'bookmark_border'} filled={isBookmarked} />
            </button>
          </div>
        </div>
      </div>

      <main className="px-page-margin py-5 flex-1 flex flex-col gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display text-headline-lg">{recipe.title}</h1>
            {isEstimated && (
              <span className="px-2 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                Estimated recipe nutrition
              </span>
            )}
          </div>
          <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary mt-1 tabular-nums">
            Prep {recipe.prepMin || 5}m · Cook {recipe.cookMin || 10}m · {Math.round(recipe.calories * ratio)} kcal
            {recipe.mode === 'calculated' ? ' · Calculated' : ''}
            {recipe.yieldFactor && recipe.yieldFactor !== 1 ? ` · Yield ${recipe.yieldFactor}×` : ''}
            {recipe.cookedTotalGrams ? ` · ${recipe.cookedTotalGrams} g batch` : ''}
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

        {(scaledFiber !== undefined || recipe.retentionMode) && (
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums px-1">
            {scaledFiber !== undefined ? `Fiber ${scaledFiber} g` : ''}
            {scaledFiber !== undefined && recipe.retentionMode ? ' · ' : ''}
            {recipe.retentionMode ? `Cooking retention: ${recipe.retentionMode}` : ''}
          </p>
        )}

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
            try {
              const servingGrams = recipe.cookedTotalGrams
                ? Math.round((recipe.cookedTotalGrams / Math.max(1, recipe.servings || 1)) * servings)
                : undefined;
              await createMealLog({
                userId: firebaseUser.uid,
                trainerId: activeLink?.trainerId || '',
                sharedWithTrainer: Boolean(activeLink?.shareFood),
                logDate: selectedDate || todayDateIso(),
                mealSlot: 'lunch',
                foodName: recipe.title,
                servingLabel: `${servings} serving(s)`,
                ...(servingGrams ? { grams: servingGrams } : {}),
                quantity: servings,
                calories: Math.round(recipe.calories * ratio),
                protein: Math.round(recipe.protein * ratio),
                carbs: Math.round(recipe.carbs * ratio),
                fat: Math.round(recipe.fat * ratio),
                ...(scaledFiber !== undefined ? { fiber: scaledFiber } : {}),
                isEstimate: isEstimated,
                reliabilityLabel: isEstimated ? 'deterministic_estimate' : 'verified_catalog',
                source: 'recipe',
                status: 'logged',
                photoUrl: recipe.photoUrl,
                clientRequestId: makeClientRequestId('recipe'),
              });
              showToast(`Added ${recipe.title} to your meals`, 'success');
              setCurrentView('client_nutrition');
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Could not log recipe.', 'error');
            }
          }}
          className="mt-auto w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
        >
          Add to my meals ({Math.round(recipe.calories * ratio)} kcal)
        </button>
      </main>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete recipe?"
        description={`Remove "${recipe.title}" from your recipes? Existing meal logs remain unchanged.`}
        confirmLabel={deleting ? 'Deleting...' : 'Delete'}
        tone="danger"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          setDeleting(true);
          try {
            await deleteRecipe(recipe.id);
            setConfirmDeleteOpen(false);
            setSelectedRecipe(null);
            showToast('Recipe deleted', 'success');
            setCurrentView('client_nutrition');
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Could not delete recipe.', 'error');
          } finally {
            setDeleting(false);
          }
        }}
      />
    </div>
  );
};

// 6. Create / Edit Recipe Screen (Calculated from ingredients with yield/retention OR Manual macros)
export const ClientCreateRecipeView: React.FC = () => {
  const { firebaseUser, allFoods, selectedRecipe, setSelectedRecipe, setCurrentView, showToast } =
    useApp();
  const fileRef = useRef<HTMLInputElement>(null);

  const editingRecipe =
    selectedRecipe && firebaseUser?.uid && selectedRecipe.ownerId === firebaseUser.uid
      ? selectedRecipe
      : null;

  const [title, setTitle] = useState(editingRecipe?.title || '');
  const [servings, setServings] = useState(editingRecipe?.servings || 2);
  const [prepMin, setPrepMin] = useState(editingRecipe?.prepMin ?? 10);
  const [cookMin, setCookMin] = useState(editingRecipe?.cookMin ?? 15);
  const [recipeMode, setRecipeMode] = useState<'calculated' | 'manual'>(
    editingRecipe?.mode || 'calculated'
  );
  const [yieldFactor, setYieldFactor] = useState<number>(editingRecipe?.yieldFactor ?? 1.0);
  const [retentionMode, setRetentionMode] = useState<
    'standard' | 'boiled' | 'steamed' | 'roasted' | 'fried'
  >(editingRecipe?.retentionMode || 'standard');

  // Calculated ingredients state
  const [ingSearch, setIngSearch] = useState('');
  const [ingredientItems, setIngredientItems] = useState<RecipeIngredientItem[]>(
    editingRecipe?.ingredientItems || []
  );

  // Manual macros & freeform ingredients state
  const [calories, setCalories] = useState(String(editingRecipe?.calories ?? 310));
  const [protein, setProtein] = useState(String(editingRecipe?.protein ?? 22));
  const [carbs, setCarbs] = useState(String(editingRecipe?.carbs ?? 28));
  const [fat, setFat] = useState(String(editingRecipe?.fat ?? 10));
  const [ingredients, setIngredients] = useState<string[]>(
    editingRecipe?.ingredients?.length ? editingRecipe.ingredients : ['150 g paneer', '1 tsp olive oil']
  );

  const [steps, setSteps] = useState<string[]>(
    editingRecipe?.steps?.length ? editingRecipe.steps : ['Chop and saute ingredients for 8 minutes.']
  );
  const [youtubeUrl, setYoutubeUrl] = useState(editingRecipe?.youtubeUrl || '');
  const [photoMediaUrl, setPhotoMediaUrl] = useState(editingRecipe?.photoUrl || '');
  const [photoPreview, setPhotoPreview] = useState(editingRecipe?.photoUrl || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editingRecipe) return;
    setTitle(editingRecipe.title || '');
    setServings(editingRecipe.servings || 2);
    setPrepMin(editingRecipe.prepMin ?? 10);
    setCookMin(editingRecipe.cookMin ?? 15);
    setRecipeMode(editingRecipe.mode || 'calculated');
    setYieldFactor(editingRecipe.yieldFactor ?? 1.0);
    setRetentionMode(editingRecipe.retentionMode || 'standard');
    setIngredientItems(editingRecipe.ingredientItems || []);
    setCalories(String(editingRecipe.calories ?? 310));
    setProtein(String(editingRecipe.protein ?? 22));
    setCarbs(String(editingRecipe.carbs ?? 28));
    setFat(String(editingRecipe.fat ?? 10));
    setIngredients(
      editingRecipe.ingredients?.length ? editingRecipe.ingredients : ['150 g paneer', '1 tsp olive oil']
    );
    setSteps(
      editingRecipe.steps?.length ? editingRecipe.steps : ['Chop and saute ingredients for 8 minutes.']
    );
    setYoutubeUrl(editingRecipe.youtubeUrl || '');
    setPhotoMediaUrl(editingRecipe.photoUrl || '');
    setPhotoPreview(editingRecipe.photoUrl || '');
  }, [editingRecipe?.id]);

  const ingMatches = useMemo(() => {
    const q = ingSearch.trim();
    if (!q) return allFoods.slice(0, 12);
    return resolveFoodQueryDeterministic(q, allFoods, { limit: 15 }).matches.map((m) => m.food);
  }, [allFoods, ingSearch]);

  const calculatedTotals = useMemo(() => {
    const sums = ingredientItems.reduce(
      (acc, it) => ({
        grams: acc.grams + it.grams,
        calories: acc.calories + it.calories,
        protein: acc.protein + it.protein,
        carbs: acc.carbs + it.carbs,
        fat: acc.fat + it.fat,
        fiber: acc.fiber + (it.fiber || 0),
      }),
      { grams: 0, calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
    );
    const srv = Math.max(1, servings);
    const safeYield = Math.min(5, Math.max(0.2, Number(yieldFactor) || 1));
    const cookedTotalGrams = Math.max(1, Math.round(sums.grams * safeYield));
    return {
      rawTotalGrams: Math.round(sums.grams),
      cookedTotalGrams,
      totalCalories: sums.calories,
      perServing: {
        calories: Math.round(sums.calories / srv),
        protein: Math.round(sums.protein / srv),
        carbs: Math.round(sums.carbs / srv),
        fat: Math.round(sums.fat / srv),
        fiber: Number((sums.fiber / srv).toFixed(1)),
      },
    };
  }, [ingredientItems, servings, yieldFactor]);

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
          ? ingredientItems.map(
              (it) =>
                `${it.servingLabel ? `${it.servingLabel} (${it.grams} g)` : `${it.grams} g`} ${it.name} (${it.calories} kcal)`
            )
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
              fiber: undefined,
            };

      const payload = {
        ownerId: firebaseUser.uid,
        title: title.trim(),
        photoUrl: photoMediaUrl,
        servings,
        prepMin,
        cookMin,
        mode: recipeMode,
        yieldFactor: Number(Math.min(5, Math.max(0.2, yieldFactor)).toFixed(2)),
        retentionMode,
        ...(recipeMode === 'calculated'
          ? { cookedTotalGrams: calculatedTotals.cookedTotalGrams }
          : {}),
        calories: macros.calories,
        protein: macros.protein,
        carbs: macros.carbs,
        fat: macros.fat,
        ...(macros.fiber !== undefined ? { fiber: macros.fiber } : {}),
        isEstimatedNutrition: recipeMode === 'calculated',
        ingredients: cleanIngredients.length ? cleanIngredients : ['1 serving base ingredients'],
        ...(recipeMode === 'calculated' ? { ingredientItems } : {}),
        steps: cleanSteps.length ? cleanSteps : ['Cook and serve hot.'],
        youtubeUrl: youtubeUrl.trim(),
        tags: editingRecipe?.tags?.length ? editingRecipe.tags : ['Custom'],
        isPublic: editingRecipe?.isPublic ?? false,
      };
      const id = await saveRecipe(payload, editingRecipe?.id);
      setSelectedRecipe({ id, ...payload });
      showToast(editingRecipe ? 'Recipe updated!' : 'Recipe saved!', 'success');
      setCurrentView('client_recipe_detail');
    } catch {
      showToast('Could not save recipe.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCurrentView(editingRecipe ? 'client_recipe_detail' : 'client_nutrition')}
          aria-label="Back"
          className="w-11 h-11 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md min-w-0 flex-1 text-center truncate">
          {editingRecipe ? 'Edit recipe' : 'Create recipe'}
        </h1>
        <div className="w-11 shrink-0" />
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
            <div className="flex items-center justify-between gap-2">
              <span className="px-2 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                Estimated recipe nutrition
              </span>
              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                Raw {calculatedTotals.rawTotalGrams}g → Cooked {calculatedTotals.cookedTotalGrams}g
              </span>
            </div>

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

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary flex flex-col gap-1">
                <span>Yield / evaporation factor</span>
                <div className="flex items-center gap-1.5">
                  <select
                    value={String(yieldFactor)}
                    onChange={(e) => setYieldFactor(Number(e.target.value) || 1)}
                    className="flex-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
                  >
                    <option value="0.75">0.75× (reduced / roasted)</option>
                    <option value="0.9">0.9× (light simmer)</option>
                    <option value="1">1.0× (standard)</option>
                    <option value="1.2">1.2× (hydrated grains)</option>
                    <option value="1.5">1.5× (steamed / soaked)</option>
                  </select>
                </div>
              </label>
              <label className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary flex flex-col gap-1">
                <span>Cooking method</span>
                <select
                  value={retentionMode}
                  onChange={(e) =>
                    setRetentionMode(
                      e.target.value as 'standard' | 'boiled' | 'steamed' | 'roasted' | 'fried'
                    )
                  }
                  className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm"
                >
                  <option value="standard">Standard</option>
                  <option value="boiled">Boiled</option>
                  <option value="steamed">Steamed</option>
                  <option value="roasted">Roasted / Baked</option>
                  <option value="fried">Pan / Stir-fried</option>
                </select>
              </label>
            </div>

            {ingredientItems.length > 0 && (
              <ul className="flex flex-col gap-1.5">
                {ingredientItems.map((it, idx) => {
                  const sourceFood = allFoods.find((f) => f.id === it.foodId);
                  const portionOptions = sourceFood ? buildPortionOptions(sourceFood) : [];
                  return (
                    <li
                      key={`${it.foodId}-${idx}`}
                      className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised px-2.5 py-2 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-label-md font-medium truncate">{it.name}</p>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {it.calories} kcal · P {it.protein}g · Fib {it.fiber || 0}g
                          </p>
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          value={it.grams}
                          onChange={(e) => {
                            const nextG = Math.max(1, Number(e.target.value) || 1);
                            const scaled = sourceFood
                              ? scaleFoodByGrams(sourceFood, nextG)
                              : {
                                  calories: Math.round((it.calories * nextG) / Math.max(1, it.grams)),
                                  protein: Math.round((it.protein * nextG) / Math.max(1, it.grams)),
                                  carbs: Math.round((it.carbs * nextG) / Math.max(1, it.grams)),
                                  fat: Math.round((it.fat * nextG) / Math.max(1, it.grams)),
                                };
                            const nextFiber = sourceFood?.fiber
                              ? Number(
                                  (
                                    (sourceFood.fiber * nextG) /
                                    Math.max(1, sourceFood.servingGrams || 100)
                                  ).toFixed(1)
                                )
                              : Number((((it.fiber || 0) * nextG) / Math.max(1, it.grams)).toFixed(1));
                            setIngredientItems((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, grams: nextG, servingLabel: `${nextG} g`, ...scaled, fiber: nextFiber }
                                  : row
                              )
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
                      </div>
                      {portionOptions.length > 1 && (
                        <div className="flex flex-wrap gap-1">
                          {portionOptions.slice(0, 4).map((opt) => (
                            <button
                              key={`${opt.label}-${opt.grams}`}
                              type="button"
                              onClick={() => {
                                if (!sourceFood) return;
                                const scaled = scaleFoodByGrams(sourceFood, opt.grams);
                                const nextFiber = sourceFood.fiber
                                  ? Number(
                                      (
                                        (sourceFood.fiber * opt.grams) /
                                        Math.max(1, sourceFood.servingGrams || 100)
                                      ).toFixed(1)
                                    )
                                  : 0;
                                setIngredientItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? {
                                          ...row,
                                          grams: opt.grams,
                                          servingLabel: opt.label,
                                          ...scaled,
                                          fiber: nextFiber,
                                        }
                                      : row
                                  )
                                );
                              }}
                              className={`px-2 py-0.5 rounded-full text-[11px] border ${
                                it.grams === opt.grams
                                  ? 'bg-light-primary/15 dark:bg-dark-primary/15 border-light-primary dark:border-dark-primary font-semibold'
                                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <input
              type="search"
              value={ingSearch}
              onChange={(e) => setIngSearch(e.target.value)}
              placeholder="Search foods in English or regional name (e.g. mosaru, paneer, brown rice)..."
              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
            <div className="max-h-36 overflow-y-auto flex flex-col gap-1">
              {ingMatches.map((food) => {
                const defaultG = food.servingGrams || 100;
                const scaled = scaleFoodByGrams(food, defaultG);
                const scaledFiber = food.fiber
                  ? Number(((food.fiber * defaultG) / Math.max(1, food.servingGrams || 100)).toFixed(1))
                  : 0;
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
                          servingLabel: food.servingLabel,
                          ...scaled,
                          fiber: scaledFiber,
                        },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-left text-label-sm flex justify-between gap-2"
                  >
                    <span className="truncate">{food.name}</span>
                    <span className="tabular-nums shrink-0">
                      + {food.servingLabel || `${defaultG}g`} ({scaled.calories} kcal)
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
          {saving ? 'Saving...' : editingRecipe ? 'Update recipe' : 'Save recipe'}
        </button>
      </form>
    </div>
  );
};
