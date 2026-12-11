import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { VERIFIED_INDIAN_FOODS } from '../../data/catalog.ts';
import { ApiClientError, lookupBarcodeApi } from '../../services/api/index.ts';
import {
  createCustomFood,
  createMealLog,
  createProgressLog,
  markAllNotificationsRead,
  markNotificationRead,
  recordFoodRecentUsage,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import { makeClientRequestId } from '../../services/offlineFoodQueue.ts';
import { AppView, FoodItem, MealSlot, SmartMealRecommendation } from '../../types/calotrix.ts';
import { buildPortionOptions, scaleFoodWithServings } from '../../utils/foodPortionEngine.ts';
import { todayDateIso } from '../../utils/image.ts';
import {
  estimateFoodFiberG,
  generateSmartMealRecommendations,
} from '../../utils/nutritionIntelligence.ts';
import {
  Avatar,
  CALOTRIX_ICON_SRC,
  CALOTRIX_LOCKUP_SRC,
  CalotrixLogo,
  Icon,
  MediaImage,
} from './BrandingAndIcons.tsx';

export {
  Avatar,
  CALOTRIX_ICON_SRC,
  CALOTRIX_LOCKUP_SRC,
  CalotrixLogo,
  Icon,
  MediaImage,
};

export const ToastBanner: React.FC = () => {
  const { toast, dismissToast } = useApp();
  if (!toast) return null;

  const toneClasses =
    toast.tone === 'error'
      ? 'border-light-error dark:border-dark-error text-light-error dark:text-dark-error'
      : toast.tone === 'success'
      ? 'border-light-success dark:border-dark-success text-light-success dark:text-dark-success'
      : 'border-light-border dark:border-dark-border text-light-text dark:text-dark-text';

  return (
    <div className="fixed top-[calc(1rem+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md pointer-events-auto">
      <div
        role="status"
        className={`rounded-md bg-light-surface dark:bg-dark-surface border ${toneClasses} px-4 py-3 shadow-lg flex items-center justify-between gap-3`}
      >
        <span className="text-label-md font-medium text-light-text dark:text-dark-text">{toast.message}</span>
        <div className="flex items-center gap-2 shrink-0">
          {toast.undoAction && (
            <button
              type="button"
              onClick={async () => {
                await toast.undoAction?.();
                dismissToast();
              }}
              className="px-2.5 py-1 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
            >
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="p-1 text-light-text-secondary dark:text-dark-text-secondary"
          >
            <Icon name="close" className="text-[18px]" />
          </button>
        </div>
      </div>
    </div>
  );
};

export const ClientBottomNav: React.FC<{ active: AppView }> = ({ active }) => {
  const { setCurrentView, setQuickAddOpen } = useApp();

  const items: Array<{ view: AppView; label: string; icon: string }> = [
    { view: 'client_home', label: 'Home', icon: 'home' },
    { view: 'client_nutrition', label: 'Nutrition', icon: 'restaurant' },
    { view: 'client_workout', label: 'Workout', icon: 'fitness_center' },
    { view: 'client_progress', label: 'Progress', icon: 'trending_up' },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[430px] md:max-w-[540px] z-30 bg-light-surface/95 dark:bg-dark-surface/95 backdrop-blur-md border-t border-light-border dark:border-dark-border px-2 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] rounded-t-lg md:rounded-t-xl"
    >
      <div className="grid grid-cols-5 items-end">
        {items.slice(0, 2).map((it) => {
          const isActive = active === it.view;
          return (
            <button
              key={it.view}
              type="button"
              onClick={() => setCurrentView(it.view)}
              className={`flex flex-col items-center justify-center gap-1 min-h-[48px] ${
                isActive
                  ? 'text-light-primary-text dark:text-dark-primary-text font-semibold'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
              }`}
            >
              <Icon name={it.icon} className="text-[24px]" filled={isActive} />
              <span className="text-label-sm">{it.label}</span>
            </button>
          );
        })}

        <div className="flex flex-col items-center justify-center -mt-6">
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            aria-label="Quick Add"
            className="w-14 h-14 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center shadow-lg border-4 border-light-background dark:border-dark-background transition-transform active:scale-95"
          >
            <Icon name="add" className="text-[28px]" />
          </button>
        </div>

        {items.slice(2).map((it) => {
          const isActive = active === it.view;
          return (
            <button
              key={it.view}
              type="button"
              onClick={() => setCurrentView(it.view)}
              className={`flex flex-col items-center justify-center gap-1 min-h-[48px] ${
                isActive
                  ? 'text-light-primary-text dark:text-dark-primary-text font-semibold'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
              }`}
            >
              <Icon name={it.icon} className="text-[24px]" filled={isActive} />
              <span className="text-label-sm">{it.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export const QuickAddSheet: React.FC<{
  onOpenBarcodeModal: () => void;
}> = ({ onOpenBarcodeModal }) => {
  const {
    quickAddOpen,
    setQuickAddOpen,
    setCurrentView,
    profile,
    firebaseUser,
    selectedDate,
    mealLogs,
    savedMeals,
    recipes,
    allFoods,
    dietResolution,
    clientLinks,
    mealSlotConfigs,
    showToast,
  } = useApp();

  const hour = new Date().getHours();
  const defaultSlot: MealSlot =
    hour < 11 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 19 ? 'snack' : 'dinner';
  const [slotOverride, setSlotOverride] = useState<MealSlot | null>(null);
  const activeSlot: MealSlot = slotOverride || defaultSlot;

  useEffect(() => {
    if (!quickAddOpen) {
      setSlotOverride(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickAddOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickAddOpen, setQuickAddOpen]);

  if (!quickAddOpen) return null;

  const activeLink = clientLinks.find((l) => l.status === 'active');

  const todayLogs = mealLogs.filter((l) => l.logDate === selectedDate && l.status !== 'skipped');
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

  const targetKcal = profile?.calorieTarget || 2000;
  const targetProtein = profile?.proteinTarget || 130;
  const targetCarbs = profile?.carbsTarget || 220;
  const targetFat = profile?.fatTarget || 65;
  const targetFiber = profile?.fiberTargetG || 28;

  const remKcal = Math.max(150, targetKcal - eatenKcal);
  const remProtein = Math.max(0, targetProtein - eatenProtein);
  const remCarbs = Math.max(0, targetCarbs - eatenCarbs);
  const remFat = Math.max(0, targetFat - eatenFat);
  const remFiber = Math.max(0, Math.round(targetFiber - eatenFiber));

  const smartPicks = generateSmartMealRecommendations({
    remainingCalories: remKcal,
    remainingProtein: remProtein,
    remainingCarbs: remCarbs,
    remainingFat: remFat,
    remainingFiber: remFiber,
    slot: activeSlot,
    catalogFoods: allFoods.length > 0 ? allFoods : VERIFIED_INDIAN_FOODS,
    savedMeals,
    recipes,
    mealHistory: mealLogs,
    activeDietPlan: dietResolution.activePlan,
    preferences: {
      dietType: profile?.dietType || 'Mixed',
      foodAllergies: profile?.foodAllergies,
      dislikedFoods: profile?.dislikedFoods,
      availableIngredients: profile?.availableIngredients,
      budgetPreference: profile?.budgetPreference,
      dailyFoodBudgetInr: profile?.dailyFoodBudgetInr,
    },
    limit: 4,
  });

  const handleQuickLogSmartPick = async (rec: SmartMealRecommendation) => {
    if (!firebaseUser) return;
    try {
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: selectedDate,
        mealSlot: activeSlot,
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
        source:
          rec.kind === 'saved_meal' ? 'saved_meal' : rec.kind === 'recipe' ? 'recipe' : 'manual',
        status: 'logged',
      });
      setQuickAddOpen(false);
      showToast(`Logged ${rec.name} (${rec.calories} kcal · ${rec.protein}g P)`, 'success');
    } catch {
      showToast('Could not log item.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 bg-black/60 flex items-end justify-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) setQuickAddOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-add-title"
        className="w-full max-w-[430px] max-h-[90dvh] overflow-y-auto rounded-t-xl bg-light-surface dark:bg-dark-surface border-t border-light-border dark:border-dark-border p-gutter-lg pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] flex flex-col gap-gutter-md"
      >
        <div className="w-10 h-1 rounded-full bg-light-border dark:bg-dark-border mx-auto" />
        <div className="flex items-center justify-between">
          <h2 id="quick-add-title" className="font-headline text-headline-lg">
            Add
          </h2>
          <button
            type="button"
            onClick={() => setQuickAddOpen(false)}
            aria-label="Close Quick Add"
            className="w-11 h-11 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center"
          >
            <Icon name="close" className="text-[22px]" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-gutter-sm">
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              setCurrentView('client_ai_photo');
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex flex-col items-center justify-center gap-2"
          >
            <Icon name="photo_camera" className="text-[24px]" />
            <span className="text-label-md font-semibold text-center">Snap a meal</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              setCurrentView('client_food_search');
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex flex-col items-center justify-center gap-2"
          >
            <Icon name="search" className="text-[24px]" />
            <span className="text-label-md text-center">Search food</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              onOpenBarcodeModal();
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex flex-col items-center justify-center gap-2"
          >
            <Icon name="qr_code_scanner" className="text-[24px]" />
            <span className="text-label-md text-center">Scan barcode</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              setCurrentView('client_water');
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex flex-col items-center justify-center gap-2"
          >
            <Icon name="water_drop" className="text-[24px] text-light-fat dark:text-dark-fat" />
            <span className="text-label-md text-center">Log water</span>
          </button>
          <button
            type="button"
            onClick={() => {
              try {
                window.sessionStorage.setItem('calotrix_focus_weight_widget', '1');
              } catch {
                // Ignore storage failures in restricted contexts
              }
              setQuickAddOpen(false);
              setCurrentView('client_home');
              window.dispatchEvent(new Event('calotrix:focus-weight-widget'));
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex flex-col items-center justify-center gap-2"
          >
            <Icon name="monitor_weight" className="text-[24px]" />
            <span className="text-label-md text-center">Log weight</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              setCurrentView('client_workout_player');
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex flex-col items-center justify-center gap-2"
          >
            <Icon name="fitness_center" className="text-[24px]" />
            <span className="text-label-md text-center">Start workout</span>
          </button>
        </div>

        <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-label-md font-semibold text-light-text-secondary dark:text-dark-text-secondary">
                Smart picks
              </span>
              <select
                value={activeSlot}
                onChange={(e) => setSlotOverride(e.target.value as MealSlot)}
                aria-label="Meal slot for smart picks"
                className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-0.5 text-label-sm font-medium capitalize"
              >
                {mealSlotConfigs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <span className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
              Rem {Math.max(0, targetKcal - eatenKcal)} kcal · {remProtein}g P · {remFiber}g fib
            </span>
          </div>
          <div className="grid grid-cols-2 gap-gutter-sm">
            {smartPicks.map((rec) => (
              <button
                key={rec.id}
                type="button"
                onClick={() => handleQuickLogSmartPick(rec)}
                className="text-left p-2.5 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary dark:hover:border-dark-primary flex flex-col gap-0.5"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-label-md font-semibold truncate">{rec.name}</span>
                  <span className="text-[10px] font-medium text-light-primary-text dark:text-dark-primary-text shrink-0">
                    + Log
                  </span>
                </div>
                <span className="text-label-sm tabular-nums text-light-text-secondary dark:text-dark-text-secondary">
                  {rec.calories} kcal · {rec.protein}g P · {rec.fiber}g fib
                </span>
                <span className="text-[10px] text-light-text-muted dark:text-dark-text-muted truncate">
                  {rec.reasons[0] || rec.servingLabel}
                </span>
              </button>
            ))}
          </div>
          {profile?.activeTrainerId && (
            <button
              type="button"
              onClick={() => {
                setQuickAddOpen(false);
                setCurrentView('client_coach_meals');
              }}
              className="mt-1 text-left text-label-md text-light-primary-text dark:text-dark-primary-text font-medium"
            >
              View today&apos;s meals from coach →
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const LogWeightModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { profile, firebaseUser, clientLinks, showToast } = useApp();
  const [weight, setWeight] = useState(String(profile?.weightKg || 70));
  const [waist, setWaist] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeLink = clientLinks.find((l) => l.status === 'active');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const wNum = parseFloat(weight);
    if (Number.isNaN(wNum) || wNum < 30 || wNum > 250) {
      showToast('Enter a valid weight between 30 and 250 kg.', 'error');
      return;
    }
    setSaving(true);
    try {
      await createProgressLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareWeight),
        logDate: todayDateIso(),
        weightKg: wNum,
        waistCm: waist ? parseFloat(waist) : undefined,
      });
      await updateUserProfile(firebaseUser.uid, { weightKg: wNum });
      showToast(`Logged ${wNum} kg`, 'success');
      onClose();
    } catch {
      showToast('Could not save weight.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <form
        onSubmit={handleSave}
        className="w-full max-w-sm rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-lg">Log weight</h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Current weight (kg)
          </span>
          <input
            type="number"
            step="0.1"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            required
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2.5 text-body-md tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Waist (cm, optional)
          </span>
          <input
            type="number"
            step="0.5"
            value={waist}
            onChange={(e) => setWaist(e.target.value)}
            placeholder="e.g. 82"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2.5 text-body-md tabular-nums"
          />
        </label>
        <button
          type="submit"
          disabled={saving}
          className="min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save weight'}
        </button>
      </form>
    </div>
  );
};

interface OffBarcodeProduct {
  barcode: string;
  name: string;
  brand: string;
  servingLabel: string;
  servingGrams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  per100g?: { calories: number; protein: number; carbs: number; fat: number };
  householdMeasures?: Array<{ label: string; grams: number }>;
}

export const BarcodeScannerModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { allFoods, mealSlotConfigs, firebaseUser, selectedDate, clientLinks, showToast } = useApp();
  const [code, setCode] = useState('');
  const [slot, setSlot] = useState<MealSlot>(mealSlotConfigs[0]?.id || 'snack');
  const [searching, setSearching] = useState(false);
  const [offProduct, setOffProduct] = useState<OffBarcodeProduct | null>(null);
  const [lookupAttempted, setLookupAttempted] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [saveToMyFoods, setSaveToMyFoods] = useState(true);
  const [selectedPortionGrams, setSelectedPortionGrams] = useState<number>(0);
  const [selectedPortionLabel, setSelectedPortionLabel] = useState<string>('');
  const [portionServings, setPortionServings] = useState<number>(1);

  const [mName, setMName] = useState('');
  const [mServing, setMServing] = useState('1 pack (50 g)');
  const [mGrams, setMGrams] = useState('50');
  const [mCal, setMCal] = useState('');
  const [mPro, setMPro] = useState('');
  const [mCarbs, setMCarbs] = useState('');
  const [mFat, setMFat] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const cleanCode = code.trim().replace(/[^0-9]/g, '');
  const barcodeCandidates = cleanCode
    ? Array.from(
        new Set([
          cleanCode,
          ...(cleanCode.length === 12 ? [`0${cleanCode}`] : []),
          ...(cleanCode.length === 13 && cleanCode.startsWith('0') ? [cleanCode.slice(1)] : []),
        ])
      )
    : [];

  const localMatched = cleanCode
    ? allFoods.find(
        (f) => f.barcode && barcodeCandidates.some((c) => f.barcode === c || f.barcode?.includes(c))
      )
    : null;

  const activeBarcodeFood: FoodItem | null = localMatched
    ? localMatched
    : offProduct
      ? {
          id: `off-${offProduct.barcode}`,
          ownerId: 'system',
          name: offProduct.name,
          brand: offProduct.brand,
          servingLabel: offProduct.servingLabel,
          servingGrams: offProduct.servingGrams || 100,
          calories: offProduct.calories,
          protein: offProduct.protein,
          carbs: offProduct.carbs,
          fat: offProduct.fat,
          per100g: offProduct.per100g,
          householdMeasures: offProduct.householdMeasures,
          barcode: offProduct.barcode,
          verified: false,
          category: 'Packaged',
        }
      : null;

  useEffect(() => {
    if (!activeBarcodeFood) {
      setSelectedPortionGrams(0);
      setSelectedPortionLabel('');
      setPortionServings(1);
      return;
    }
    setSelectedPortionGrams(activeBarcodeFood.servingGrams || 100);
    setSelectedPortionLabel(activeBarcodeFood.servingLabel || '1 serving');
    setPortionServings(1);
  }, [activeBarcodeFood?.id]);

  if (!open) return null;

  const packagedSamples = VERIFIED_INDIAN_FOODS.filter((f) => f.barcode).slice(0, 4);
  const activeLink = clientLinks.find((l) => l.status === 'active');
  const activeSlotMeta = mealSlotConfigs.find((s) => s.id === slot);
  const portionOptions = activeBarcodeFood ? buildPortionOptions(activeBarcodeFood) : [];
  const scaledActive =
    activeBarcodeFood && selectedPortionGrams > 0
      ? scaleFoodWithServings(activeBarcodeFood, selectedPortionGrams, portionServings)
      : null;

  const handleLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setOffProduct(null);
    setShowManual(false);
    if (!cleanCode) return;
    if (localMatched) {
      setLookupAttempted(true);
      return;
    }
    if (cleanCode.length < 6) {
      showToast('Enter at least 6 barcode digits to look up online.', 'info');
      setShowManual(true);
      return;
    }
    setSearching(true);
    setLookupAttempted(true);
    try {
      const data = await lookupBarcodeApi(cleanCode);
      if (data.found && data.product) {
        setOffProduct(data.product);
      } else {
        setShowManual(true);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 429) {
        showToast('Barcode lookup rate limit reached. Try again in a minute.', 'error');
      } else if (err instanceof ApiClientError && err.status === 401) {
        showToast('Sign in required for online barcode lookup.', 'error');
      }
      setShowManual(true);
    } finally {
      setSearching(false);
    }
  };

  const handleLogFood = async (
    food: Pick<
      FoodItem,
      'name' | 'brand' | 'servingLabel' | 'servingGrams' | 'calories' | 'protein' | 'carbs' | 'fat' | 'per100g' | 'householdMeasures' | 'barcode' | 'verified'
    > & { id?: string; isEstimate?: boolean; fiber?: number },
    shouldSaveCustom = false
  ) => {
    if (!firebaseUser || saving) return;
    setSaving(true);
    try {
      let matchedFoodId = food.id;
      if (shouldSaveCustom && (!food.id || food.id.startsWith('off-'))) {
        matchedFoodId = await createCustomFood({
          ownerId: firebaseUser.uid,
          name: food.name,
          brand: food.brand || 'Packaged Food',
          servingLabel: food.servingLabel,
          servingGrams: food.servingGrams || 100,
          calories: food.calories,
          protein: food.protein,
          carbs: food.carbs,
          fat: food.fat,
          fiber: food.fiber,
          per100g: food.per100g,
          householdMeasures: food.householdMeasures,
          category: 'Packaged',
          barcode: food.barcode || cleanCode,
          isFavorite: false,
          verified: false,
        });
      }
      const isEst = food.isEstimate !== undefined ? food.isEstimate : !food.verified;
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: selectedDate,
        mealSlot: slot,
        slotLabel: activeSlotMeta?.label,
        mealTime: activeSlotMeta?.timeLabel,
        foodName: food.name,
        servingLabel: food.servingLabel,
        grams: food.servingGrams,
        quantity: 1,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs,
        fat: food.fat,
        ...(food.fiber !== undefined ? { fiber: food.fiber } : {}),
        source: 'barcode',
        status: 'logged',
        ...(matchedFoodId ? { matchedFoodId } : {}),
        isEstimate: isEst,
        clientRequestId: makeClientRequestId('barcode'),
      });
      if (matchedFoodId && !matchedFoodId.startsWith('off-')) {
        recordFoodRecentUsage({
          userId: firebaseUser.uid,
          foodId: matchedFoodId,
          lastPortionLabel: food.servingLabel,
          lastGrams: food.servingGrams,
        }).catch(() => {});
      }
      showToast(`Logged ${food.name}`, 'success');
      onClose();
    } catch {
      showToast('Could not log barcode item.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mName.trim()) return;
    await handleLogFood(
      {
        name: mName.trim(),
        brand: 'Packaged Food',
        servingLabel: mServing.trim() || '1 serving',
        servingGrams: Number(mGrams) || 100,
        calories: Number(mCal) || 0,
        protein: Number(mPro) || 0,
        carbs: Number(mCarbs) || 0,
        fat: Number(mFat) || 0,
        barcode: cleanCode,
      },
      true
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-sm rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-4 my-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-lg">Barcode lookup</h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        <form onSubmit={handleLookup} className="flex flex-col gap-2">
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setOffProduct(null);
                setLookupAttempted(false);
              }}
              placeholder="Enter barcode (e.g. 8901491101841)"
              className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md tabular-nums"
            />
            <button
              type="submit"
              disabled={searching || !cleanCode}
              className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold disabled:opacity-50"
            >
              {searching ? '...' : 'Lookup'}
            </button>
          </div>
          <select
            value={slot}
            onChange={(e) => setSlot(e.target.value as MealSlot)}
            aria-label="Meal slot"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
          >
            {mealSlotConfigs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} ({s.timeLabel})
              </option>
            ))}
          </select>
        </form>

        {activeBarcodeFood && scaledActive ? (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary p-3 flex flex-col gap-2.5">
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {!localMatched && offProduct && (
                  <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                    {offProduct.brand}
                  </span>
                )}
                <span
                  className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold ${
                    activeBarcodeFood.verified
                      ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                      : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                  }`}
                >
                  {activeBarcodeFood.verified ? 'Verified' : 'Estimate-quality'}
                </span>
              </div>
              <p className="font-semibold text-body-md mt-0.5">{activeBarcodeFood.name}</p>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {scaledActive.grams} g · {scaledActive.calories} kcal · P {scaledActive.protein}g · C {scaledActive.carbs}g · F {scaledActive.fat}g
              </p>
            </div>

            {portionOptions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {portionOptions.slice(0, 5).map((opt) => {
                  const selected = selectedPortionGrams === opt.grams && selectedPortionLabel === opt.label;
                  return (
                    <button
                      key={`${opt.label}_${opt.grams}`}
                      type="button"
                      onClick={() => {
                        setSelectedPortionGrams(opt.grams);
                        setSelectedPortionLabel(opt.label);
                        setPortionServings(1);
                      }}
                      className={`px-2 py-1 rounded-sm text-[11px] border ${
                        selected
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                          : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-label-sm">
              <span>Servings:</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPortionServings((s) => Math.max(0.5, Number((s - 0.5).toFixed(2))))}
                  className="w-7 h-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border"
                >
                  -
                </button>
                <span className="tabular-nums font-semibold">{portionServings}×</span>
                <button
                  type="button"
                  onClick={() => setPortionServings((s) => Math.min(8, Number((s + 0.5).toFixed(2))))}
                  className="w-7 h-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border"
                >
                  +
                </button>
              </div>
            </div>

            {!localMatched && (
              <label className="flex items-center gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                <input
                  type="checkbox"
                  checked={saveToMyFoods}
                  onChange={(e) => setSaveToMyFoods(e.target.checked)}
                  className="accent-light-primary dark:accent-dark-primary"
                />
                <span>Save product to My Foods</span>
              </label>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={() =>
                handleLogFood(
                  {
                    ...activeBarcodeFood,
                    servingLabel:
                      portionServings === 1
                        ? selectedPortionLabel || activeBarcodeFood.servingLabel
                        : `${portionServings} × ${selectedPortionLabel || activeBarcodeFood.servingLabel}`,
                    servingGrams: scaledActive.grams,
                    calories: scaledActive.calories,
                    protein: scaledActive.protein,
                    carbs: scaledActive.carbs,
                    fat: scaledActive.fat,
                    fiber: scaledActive.fiber,
                    isEstimate: !activeBarcodeFood.verified,
                  },
                  !localMatched && saveToMyFoods
                )
              }
              className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              {saving ? 'Logging...' : `Log (${scaledActive.calories} kcal)`}
            </button>
          </div>
        ) : showManual ? (
          <form onSubmit={handleManualSubmit} className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <p className="text-label-md font-semibold">
                {lookupAttempted ? 'Not found in Open Food Facts — manual entry' : 'Manual barcode entry'}
              </p>
              <button
                type="button"
                onClick={() => setShowManual(false)}
                className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary"
              >
                Samples
              </button>
            </div>
            <input
              type="text"
              required
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="Product name"
              className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={mServing}
                onChange={(e) => setMServing(e.target.value)}
                placeholder="Serving (e.g. 50 g)"
                className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
              <input
                type="number"
                min={1}
                value={mGrams}
                onChange={(e) => setMGrams(e.target.value)}
                placeholder="Grams"
                className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md tabular-nums"
              />
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <input
                type="number"
                required
                min={0}
                value={mCal}
                onChange={(e) => setMCal(e.target.value)}
                placeholder="kcal"
                className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
              />
              <input
                type="number"
                min={0}
                value={mPro}
                onChange={(e) => setMPro(e.target.value)}
                placeholder="P (g)"
                className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
              />
              <input
                type="number"
                min={0}
                value={mCarbs}
                onChange={(e) => setMCarbs(e.target.value)}
                placeholder="C (g)"
                className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
              />
              <input
                type="number"
                min={0}
                value={mFat}
                onChange={(e) => setMFat(e.target.value)}
                placeholder="F (g)"
                className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1.5 text-label-sm tabular-nums"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              {saving ? 'Saving...' : 'Save food & Log'}
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Quick scan verified Indian packaged foods:
              </p>
              <button
                type="button"
                onClick={() => setShowManual(true)}
                className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
              >
                Enter manually
              </button>
            </div>
            {packagedSamples.map((food) => (
              <button
                key={food.id}
                type="button"
                onClick={() => handleLogFood(food, false)}
                className="p-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-between text-left"
              >
                <div>
                  <p className="text-label-md font-medium">{food.name}</p>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {food.barcode} · {food.calories} kcal
                  </p>
                </div>
                <Icon name="add_circle" className="text-light-primary-text dark:text-dark-primary-text" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const NotificationBellButton: React.FC<{ settingsView?: AppView; compact?: boolean }> = ({
  settingsView,
  compact = false,
}) => {
  const {
    firebaseUser,
    notifications,
    unreadNotificationCount,
    profile,
    setCurrentView,
  } = useApp();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const handleMarkAll = async () => {
    if (!firebaseUser) return;
    const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length > 0) {
      await markAllNotificationsRead(firebaseUser.uid, unreadIds);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications (${unreadNotificationCount} unread)`}
        aria-expanded={open}
        className={`relative ${
          compact ? 'w-9 h-9' : 'w-11 h-11'
        } rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center shrink-0`}
      >
        <Icon name="notifications" className={compact ? 'text-[18px]' : 'text-[20px]'} />
        {unreadNotificationCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="Notifications"
            className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shadow-xl z-50 flex flex-col overflow-hidden"
          >
            <div className="px-3.5 py-2.5 border-b border-light-border dark:border-dark-border flex items-center justify-between gap-2">
              <span className="font-headline text-title-md">Notifications</span>
              {unreadNotificationCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAll}
                  className="text-label-sm font-semibold text-light-primary-text dark:text-dark-primary-text"
                >
                  Mark all read
                </button>
              )}
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-light-border dark:divide-dark-border">
              {notifications.length === 0 ? (
                <p className="p-4 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  No in-app notifications yet.
                </p>
              ) : (
                notifications.slice(0, 20).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={async () => {
                      if (!n.read) {
                        await markNotificationRead(n.id).catch(() => {});
                      }
                      setOpen(false);
                      if (n.targetView) {
                        setCurrentView(n.targetView as AppView);
                      }
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex flex-col gap-0.5 hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised ${
                      n.read ? 'opacity-70' : 'bg-light-primary/5 dark:bg-dark-primary/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text font-semibold">
                        {n.category}
                      </span>
                      {!n.read && (
                        <span className="px-1.5 py-0.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-[10px] font-bold shrink-0">
                          New
                        </span>
                      )}
                    </div>
                    <p className="text-label-md font-semibold">{n.title}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary line-clamp-2">
                      {n.body}
                    </p>
                  </button>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCurrentView(
                  settingsView ||
                    (profile?.activeMode === 'trainer' ? 'trainer_settings' : 'client_settings')
                );
              }}
              className="px-3.5 py-2.5 border-t border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm text-light-text-secondary dark:text-dark-text-secondary text-center hover:text-light-text dark:hover:text-dark-text"
            >
              In-app notifications · Manage categories in Settings
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="w-full max-w-sm rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg shadow-xl flex flex-col gap-3"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="confirm-dialog-title" className="font-headline text-title-md">
            {title}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close dialog"
            className="min-w-[44px] min-h-[44px] -mt-2 -mr-2 rounded-md inline-flex items-center justify-center text-light-text-secondary dark:text-dark-text-secondary hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised"
          >
            <Icon name="close" className="text-[20px]" />
          </button>
        </div>
        <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
          {description}
        </p>
        <div className="grid grid-cols-2 gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[44px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm()}
            className={`min-h-[44px] rounded-md text-label-md font-semibold disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-light-error dark:bg-dark-error text-white'
                : 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
            }`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export const EmptyState: React.FC<{
  icon: string;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
}> = ({ icon, title, description, actionLabel, onAction, secondaryLabel, onSecondaryAction }) => (
  <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg text-center flex flex-col items-center gap-2.5">
    <div className="w-11 h-11 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center text-light-primary-text dark:text-dark-primary-text">
      <Icon name={icon} className="text-[22px]" />
    </div>
    <h3 className="font-headline text-title-md">{title}</h3>
    <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary max-w-sm">
      {description}
    </p>
    {(actionLabel || secondaryLabel) && (
      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="min-h-[44px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
          >
            {actionLabel}
          </button>
        )}
        {secondaryLabel && onSecondaryAction && (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="min-h-[44px] px-4 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold"
          >
            {secondaryLabel}
          </button>
        )}
      </div>
    )}
  </div>
);

export const PageLoadingSkeleton: React.FC<{ label?: string }> = ({
  label = 'Loading view...',
}) => (
  <div
    role="status"
    aria-label={label}
    className="min-h-screen bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text p-gutter-md"
  >
    <div className="max-w-3xl mx-auto flex flex-col gap-gutter-md">
      <div className="h-12 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border" />
      <div className="h-36 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
        <div className="h-28 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border" />
        <div className="h-28 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border" />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  </div>
);
