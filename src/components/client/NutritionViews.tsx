import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useEntitlements } from '../../hooks/useEntitlements.ts';
import { analyzeMealPhotoWithAI } from '../../services/aiService.ts';
import {
  createCustomFood,
  createMealLog,
  deleteMealLog,
  saveRecipe,
  setWaterLog,
  toggleFoodFavorite,
  toggleRecipeBookmark,
} from '../../services/firestoreService.ts';
import { uploadMediaFile } from '../../services/storageService.ts';
import { AiDetectedFoodItem, FoodItem, MealLog, MealSlot } from '../../types/calotrix.ts';
import { compressImageFile, dateOffsetIso, formatReadableDate, todayDateIso } from '../../utils/image.ts';
import { ClientBottomNav, Icon, MediaImage } from '../shared/CommonUI.tsx';

const SLOT_ORDER: Array<{ slot: MealSlot; label: string; time: string }> = [
  { slot: 'breakfast', label: 'Breakfast', time: '8:00 am' },
  { slot: 'lunch', label: 'Lunch', time: '1:00 pm' },
  { slot: 'snack', label: 'Snack', time: '4:30 pm' },
  { slot: 'dinner', label: 'Dinner', time: '8:00 pm' },
];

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
    waterLogs,
    dietPlans,
    clientLinks,
    setCurrentView,
    showToast,
  } = useApp();

  const [mode, setMode] = useState<'eaten' | 'plan'>('eaten');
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
  const waterGlasses = waterLogs.find((w) => w.logDate === today)?.glasses ?? 0;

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
        foodName: item.foodName,
        servingLabel: item.servingLabel,
        quantity: item.quantity,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        source: item.source,
        status: item.status,
        photoUrl: item.photoUrl,
      });
    });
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
                {mode === 'plan' ? 'Planned total' : 'Logged today'}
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

        {/* Meal Slots */}
        {SLOT_ORDER.map((slotMeta) => {
          const items = dayLogs.filter((m) => m.mealSlot === slotMeta.slot);
          const plannedMeal = dayPlan?.meals.find((m) => m.slot === slotMeta.slot);
          const slotKcal =
            mode === 'plan' && plannedMeal
              ? plannedMeal.calories
              : items.reduce((s, m) => s + m.calories, 0);

          return (
            <section
              key={slotMeta.slot}
              className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline text-title-md">{slotMeta.label}</h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {slotMeta.time} · {slotKcal} kcal
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCurrentView('client_food_search')}
                  className="min-h-[36px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1"
                >
                  <Icon name="add" className="text-[18px]" />
                  <span>Add food</span>
                </button>
              </div>

              {mode === 'plan' ? (
                plannedMeal ? (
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
                          mealSlot: slotMeta.slot,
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
                    <li key={item.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {item.photoUrl && (
                          <div className="w-10 h-10 rounded-sm overflow-hidden shrink-0 border border-light-border dark:border-dark-border">
                            <MediaImage src={item.photoUrl} alt={item.foodName} />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-body-md font-medium truncate">{item.foodName}</p>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {item.servingLabel || '1 serving'} · {item.calories} kcal · P {item.protein}g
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
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}

        {/* Water Quick Card */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-light-fat/15 dark:bg-dark-fat/15 text-light-fat dark:text-dark-fat flex items-center justify-center">
              <Icon name="water_drop" filled />
            </div>
            <div>
              <p className="font-headline text-title-md">Water intake</p>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {waterGlasses} of 8 glasses ({waterGlasses * 250} ml)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (!firebaseUser) return;
              const next = Math.min(8, waterGlasses + 1);
              await setWaterLog(firebaseUser.uid, today, next);
              showToast(`Water updated to ${next} glasses`, 'success');
            }}
            className="min-h-[40px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold"
          >
            +1 glass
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
  const [tab, setTab] = useState<'all' | 'recent' | 'favorites' | 'recipes'>('all');
  const [slot, setSlot] = useState<MealSlot>('lunch');
  const [showCustomForm, setShowCustomForm] = useState(false);

  const [cName, setCName] = useState('');
  const [cServing, setCServing] = useState('1 bowl (150 g)');
  const [cCal, setCCal] = useState('200');
  const [cPro, setCPro] = useState('10');
  const [cCarbs, setCCarbs] = useState('25');
  const [cFat, setCFat] = useState('6');
  const [savingCustom, setSavingCustom] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');

  const recentFoodNames = useMemo(() => {
    const seen = new Set<string>();
    const list: MealLog[] = [];
    for (const m of mealLogs) {
      if (!seen.has(m.foodName)) {
        seen.add(m.foodName);
        list.push(m);
      }
      if (list.length >= 12) break;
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

  const handleLogFood = async (food: Pick<FoodItem, 'name' | 'servingLabel' | 'calories' | 'protein' | 'carbs' | 'fat'>) => {
    if (!firebaseUser) return;
    await createMealLog({
      userId: firebaseUser.uid,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(activeLink?.shareFood),
      logDate: selectedDate || todayDateIso(),
      mealSlot: slot,
      foodName: food.name,
      servingLabel: food.servingLabel,
      quantity: 1,
      calories: food.calories,
      protein: food.protein,
      carbs: food.carbs,
      fat: food.fat,
      source: 'manual',
      status: 'logged',
    });
    showToast(`Added ${food.name} to ${slot}`, 'success');
    setCurrentView('client_nutrition');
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
        calories: Number(cCal) || 0,
        protein: Number(cPro) || 0,
        carbs: Number(cCarbs) || 0,
        fat: Number(cFat) || 0,
        category: 'Custom',
        isFavorite: true,
      };
      await createCustomFood(item);
      await handleLogFood(item);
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
            className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md font-medium"
          >
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="snack">Snack</option>
            <option value="dinner">Dinner</option>
          </select>
        </div>

        <div className="flex gap-2">
          <div className="flex-1 flex items-center gap-2 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3">
            <Icon name="search" className="text-light-text-secondary dark:text-dark-text-secondary" />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search poha, roti, dal, paneer..."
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
            <input
              type="text"
              required
              value={cServing}
              onChange={(e) => setCServing(e.target.value)}
              placeholder="Serving size (e.g. 2 pieces)"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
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

        {tab === 'recent' ? (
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
                      name: m.foodName,
                      servingLabel: m.servingLabel || '1 serving',
                      calories: m.calories,
                      protein: m.protein,
                      carbs: m.carbs,
                      fat: m.fat,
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
              onClick={() => setShowCustomForm(true)}
              className="mx-auto px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              Add &ldquo;{queryText || 'custom food'}&rdquo;
            </button>
          </div>
        ) : (
          filteredFoods.map((food) => {
            const starred =
              food.isFavorite ||
              customFoods.some((cf) => cf.name.toLowerCase() === food.name.toLowerCase() && cf.isFavorite);
            return (
              <div
                key={food.id}
                className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-body-md font-medium truncate">{food.name}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {food.servingLabel} · {food.calories} kcal · P {food.protein}g · C {food.carbs}g · F {food.fat}g
                  </p>
                </div>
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
                  onClick={() => handleLogFood(food)}
                  className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                >
                  Log
                </button>
              </div>
            );
          })
        )}
      </main>
    </div>
  );
};

// 3. AI Meal Photo Review Screen
export const ClientAiMealPhotoView: React.FC = () => {
  const { firebaseUser, selectedDate, clientLinks, setCurrentView, showToast } = useApp();
  const { canUseAiScan, limits } = useEntitlements();
  const fileRef = useRef<HTMLInputElement>(null);

  const [mealSlot, setMealSlot] = useState<MealSlot>('lunch');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [mediaUri, setMediaUri] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [mealSummary, setMealSummary] = useState('');
  const [items, setItems] = useState<AiDetectedFoodItem[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeLink = clientLinks.find((l) => l.status === 'active');

  const handleSelectPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    if (!canUseAiScan) {
      showToast('AI scan limit reached for this period.', 'error');
      return;
    }
    setAnalyzing(true);
    try {
      const compressed = await compressImageFile(file, 960, 0.8);
      setPreviewDataUrl(compressed.dataUrl);
      const [uploadedUri, aiResult] = await Promise.all([
        uploadMediaFile({
          ownerId: firebaseUser.uid,
          trainerId: activeLink?.trainerId || '',
          sharedWithTrainer: Boolean(activeLink?.shareFood),
          category: 'meal',
          mimeType: compressed.mimeType,
          dataUrl: compressed.dataUrl,
        }),
        analyzeMealPhotoWithAI({
          imageBase64: compressed.dataUrl,
          mimeType: compressed.mimeType,
          mealSlot,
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

  const totalKcal = items.reduce((s, it) => s + it.calories * it.quantity, 0);
  const totalProtein = items.reduce((s, it) => s + it.protein * it.quantity, 0);

  const handleLogAll = async () => {
    if (!firebaseUser || items.length === 0) return;
    setSaving(true);
    try {
      const photoUrl = mediaUri || '';
      await Promise.all(
        items.map((it) =>
          createMealLog({
            userId: firebaseUser.uid,
            trainerId: activeLink?.trainerId || '',
            sharedWithTrainer: Boolean(activeLink?.shareFood),
            logDate: selectedDate || todayDateIso(),
            mealSlot,
            foodName: it.name,
            servingLabel: `${it.quantity} × ${it.servingLabel}`,
            quantity: it.quantity,
            calories: it.calories * it.quantity,
            protein: it.protein * it.quantity,
            carbs: it.carbs * it.quantity,
            fat: it.fat * it.quantity,
            source: 'ai_photo',
            status: 'logged',
            photoUrl,
          })
        )
      );
      showToast(`Logged ${items.length} items (${totalKcal} kcal)`, 'success');
      setCurrentView('client_nutrition');
    } catch {
      showToast('Could not save meal items.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-[430px] md:max-w-[540px] mx-auto bg-light-background dark:bg-dark-background flex flex-col">
      <header className="px-page-margin pt-gutter-lg pb-gutter-sm flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCurrentView('client_nutrition')}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center"
        >
          <Icon name="arrow_back" />
        </button>
        <h1 className="font-headline text-title-md">Snap a meal</h1>
        <select
          value={mealSlot}
          onChange={(e) => setMealSlot(e.target.value as MealSlot)}
          className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
        >
          <option value="breakfast">Breakfast</option>
          <option value="lunch">Lunch</option>
          <option value="snack">Snack</option>
          <option value="dinner">Dinner</option>
        </select>
      </header>

      <main className="px-page-margin pb-10 flex-1 flex flex-col gap-4">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleSelectPhoto}
          className="hidden"
        />

        {!previewDataUrl ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex-1 min-h-[300px] rounded-xl border-2 border-dashed border-light-border dark:border-dark-border bg-light-surface dark:bg-dark-surface flex flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <div className="w-16 h-16 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center">
              <Icon name="photo_camera" className="text-[32px]" />
            </div>
            <p className="font-headline text-headline-lg">Take or upload plate photo</p>
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary max-w-xs">
              AI detects each dish on your thali, bowl, or plate and lets you adjust portions before logging.
            </p>
          </button>
        ) : (
          <>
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
                  <p className="font-headline text-title-md">Identifying foods &amp; portions...</p>
                </div>
              )}
            </div>

            {mealSummary && (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between">
                <div>
                  <p className="font-headline text-title-md">{mealSummary}</p>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {totalKcal} kcal · {totalProtein} g protein
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md"
                >
                  Retake
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2">
              {items.map((it, idx) => {
                const isEditing = editingId === it.id;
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
                          <p className="text-body-md font-medium truncate">{it.name}</p>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {it.servingLabel} · {it.calories * it.quantity} kcal · P {it.protein * it.quantity}g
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
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-light-border dark:border-dark-border">
                        <input
                          type="text"
                          value={it.name}
                          onChange={(e) =>
                            setItems((prev) => prev.map((p) => (p.id === it.id ? { ...p, name: e.target.value } : p)))
                          }
                          className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-md"
                        />
                        <input
                          type="number"
                          value={it.calories}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((p) => (p.id === it.id ? { ...p, calories: Number(e.target.value) || 0 } : p))
                            )
                          }
                          className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 text-label-md tabular-nums"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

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
          </>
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
    setSelectedRecipe,
    setCurrentView,
    showToast,
  } = useApp();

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
                    {meal.slot} · {meal.timeLabel}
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
                    showToast(`Logged ${meal.slot} as eaten`, 'success');
                  }}
                  className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  Log eaten
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const match = recipes[idx % Math.max(1, recipes.length)] || recipes[0];
                    if (match) {
                      setSelectedRecipe(match);
                      setCurrentView('client_recipe_detail');
                    }
                  }}
                  className="min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  Recipe
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentView(activeLink ? 'client_coach_chat' : 'client_food_search')}
                  className="min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                >
                  {activeLink ? 'Ask coach' : 'Swap'}
                </button>
              </div>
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

// 6. Create Recipe Screen
export const ClientCreateRecipeView: React.FC = () => {
  const { firebaseUser, setSelectedRecipe, setCurrentView, showToast } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState('');
  const [servings, setServings] = useState(2);
  const [prepMin, setPrepMin] = useState(10);
  const [cookMin, setCookMin] = useState(15);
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
    setSaving(true);
    try {
      const cleanIngredients = ingredients.map((s) => s.trim()).filter(Boolean);
      const cleanSteps = steps.map((s) => s.trim()).filter(Boolean);
      const payload = {
        ownerId: firebaseUser.uid,
        title: title.trim(),
        photoUrl: photoMediaUrl,
        servings,
        prepMin,
        cookMin,
        calories: Number(calories) || 0,
        protein: Number(protein) || 0,
        carbs: Number(carbs) || 0,
        fat: Number(fat) || 0,
        ingredients: cleanIngredients.length ? cleanIngredients : ['1 serving base ingredients'],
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
