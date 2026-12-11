import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  createMealLog,
  recordFoodRecentUsage,
  toggleFoodFavoriteRecord,
} from '../../services/firestoreService.ts';
import { recordFoodSearchAnalytics } from '../../services/foodAnalyticsService.ts';
import { makeClientRequestId } from '../../services/offlineFoodQueue.ts';
import type { FoodItem, MealSlot, PreparationState } from '../../types/calotrix.ts';
import {
  buildPortionOptions,
  convertGramsToMl,
  convertMlToGrams,
  getLastUsedPortion,
  isLiquidFood,
  saveLastUsedPortion,
  scaleFoodWithServings,
} from '../../utils/foodPortionEngine.ts';
import {
  inferPreparationState,
  isFoodCompatibleWithProfile,
  rawVsCookedConversion,
} from '../../utils/nutritionIntelligence.ts';
import { Icon } from '../shared/CommonUI.tsx';

export interface FoodDetailSheetProps {
  food: FoodItem | null;
  mealSlot: MealSlot;
  slotLabel?: string;
  mealTime?: string;
  logDate: string;
  swapContext?: { slot: string; plannedFood: string } | null;
  initialGrams?: number;
  initialLabel?: string;
  queryText?: string;
  onClose: () => void;
  onLogged?: () => void;
}

const MICRONUTRIENT_META: Array<{ key: keyof NonNullable<FoodItem['micronutrients']>; label: string; unit: string }> = [
  { key: 'calciumMg', label: 'Calcium', unit: 'mg' },
  { key: 'ironMg', label: 'Iron', unit: 'mg' },
  { key: 'zincMg', label: 'Zinc', unit: 'mg' },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
  { key: 'potassiumMg', label: 'Potassium', unit: 'mg' },
  { key: 'magnesiumMg', label: 'Magnesium', unit: 'mg' },
  { key: 'vitaminAUg', label: 'Vitamin A', unit: 'µg' },
  { key: 'vitaminCMg', label: 'Vitamin C', unit: 'mg' },
  { key: 'vitaminDUg', label: 'Vitamin D', unit: 'µg' },
  { key: 'folateUg', label: 'Folate', unit: 'µg' },
  { key: 'freeSugarG', label: 'Free Sugar', unit: 'g' },
  { key: 'saturatedFatG', label: 'Sat. Fat', unit: 'g' },
  { key: 'cholesterolMg', label: 'Cholesterol', unit: 'mg' },
];

export const FoodDetailSheet: React.FC<FoodDetailSheetProps> = ({
  food,
  mealSlot,
  slotLabel,
  mealTime,
  logDate,
  swapContext,
  initialGrams,
  initialLabel,
  queryText,
  onClose,
  onLogged,
}) => {
  const {
    profile,
    firebaseUser,
    clientLinks,
    favoriteFoodIds,
    setMealSwapContext,
    showToast,
  } = useApp();

  const [unitGrams, setUnitGrams] = useState<number>(100);
  const [unitLabel, setUnitLabel] = useState<string>('100 g');
  const [servings, setServings] = useState<number>(1);
  const [inputMode, setInputMode] = useState<'g' | 'ml'>('g');
  const [showMicros, setShowMicros] = useState(false);
  const [rawFrom, setRawFrom] = useState<PreparationState>('dry');
  const [rawTo, setRawTo] = useState<PreparationState>('cooked');
  const [submitting, setSubmitting] = useState(false);
  const [togglingFav, setTogglingFav] = useState(false);
  const clientRequestIdRef = useRef<string>(makeClientRequestId('meal'));

  const portionOptions = useMemo(() => (food ? buildPortionOptions(food) : []), [food]);
  const liquid = useMemo(() => (food ? isLiquidFood(food) : false), [food]);

  useEffect(() => {
    if (!food) return;
    clientRequestIdRef.current = makeClientRequestId('meal');
    const lastPref = getLastUsedPortion(firebaseUser?.uid, food.id);
    const startGrams = initialGrams || lastPref?.grams || food.servingGrams || 100;
    const startLabel = initialLabel || lastPref?.label || food.servingLabel || `${startGrams} g`;
    const startServings = lastPref?.servings && !initialGrams ? lastPref.servings : 1;

    setUnitGrams(Math.max(1, Math.round(startGrams)));
    setUnitLabel(startLabel);
    setServings(Math.max(0.25, Math.min(10, startServings)));
    setInputMode('g');
    setShowMicros(false);

    const prep = food.preparationState || inferPreparationState(food.name, food.category);
    setRawFrom(prep === 'cooked' ? 'cooked' : 'dry');
    setRawTo(prep === 'cooked' ? 'dry' : 'cooked');
  }, [food, firebaseUser?.uid, initialGrams, initialLabel]);

  useEffect(() => {
    if (!food) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [food, onClose]);

  const scaled = useMemo(() => {
    if (!food) return null;
    return scaleFoodWithServings(food, unitGrams, servings);
  }, [food, unitGrams, servings]);

  if (!food || !scaled) return null;

  const isOwnedCustom = Boolean(firebaseUser?.uid && food.ownerId === firebaseUser.uid);
  const isStarred = Boolean(food.isFavorite || favoriteFoodIds.includes(food.id));
  const prepState = food.preparationState || inferPreparationState(food.name, food.category);
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const compat = isFoodCompatibleWithProfile(food, {
    dietType: profile?.dietType || 'Mixed',
    foodAllergies: profile?.foodAllergies,
    dislikedFoods: profile?.dislikedFoods,
    availableIngredients: profile?.availableIngredients,
    budgetPreference: profile?.budgetPreference,
    dailyFoodBudgetInr: profile?.dailyFoodBudgetInr,
  });

  const rawConv = rawVsCookedConversion({
    foodName: food.name,
    category: food.category,
    grams: scaled.grams,
    fromState: rawFrom,
    toState: rawTo,
  });

  const availableMicros = MICRONUTRIENT_META.filter(
    (m) => scaled.micronutrients && typeof scaled.micronutrients[m.key] === 'number'
  );

  const sourceBadge = isOwnedCustom
    ? 'My Food'
    : food.verified
      ? `Verified · ${food.source || 'Catalog'}`
      : 'Estimate-quality';

  const displayAmountValue =
    inputMode === 'ml' && liquid ? convertGramsToMl(unitGrams, food) : unitGrams;

  const handleToggleFavorite = async () => {
    if (!firebaseUser || togglingFav) return;
    setTogglingFav(true);
    try {
      await toggleFoodFavoriteRecord({
        userId: firebaseUser.uid,
        foodId: food.id,
        isFavorite: !isStarred,
        preferredPortionLabel: unitLabel,
        preferredGrams: scaled.grams,
        isCustomOwned: isOwnedCustom,
      });
      showToast(!isStarred ? `Saved "${food.name}" to favorites` : `Removed from favorites`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update favorite.', 'error');
    } finally {
      setTogglingFav(false);
    }
  };

  const handleAddLog = async () => {
    if (!firebaseUser || submitting) return;
    setSubmitting(true);
    try {
      const isSwap = Boolean(swapContext && swapContext.slot === mealSlot);
      const finalServingLabel =
        servings === 1 ? unitLabel : `${servings} × ${unitLabel} (${scaled.grams} g)`;

      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate,
        mealSlot,
        slotLabel,
        mealTime,
        foodName: food.name,
        servingLabel: finalServingLabel,
        grams: scaled.grams,
        quantity: servings,
        calories: scaled.calories,
        protein: scaled.protein,
        carbs: scaled.carbs,
        fat: scaled.fat,
        fiber: scaled.fiber,
        preparationState: prepState,
        reliabilityLabel: food.verified ? 'verified_catalog' : 'ai_estimate',
        source: 'manual',
        status: isSwap ? 'swapped' : 'logged',
        isEstimate: !food.verified,
        matchedFoodId: food.id,
        clientRequestId: clientRequestIdRef.current,
        ...(isSwap && swapContext ? { replacedPlannedFood: swapContext.plannedFood } : {}),
      });

      saveLastUsedPortion(firebaseUser.uid, food.id, {
        label: unitLabel,
        grams: unitGrams,
        servings,
      });
      recordFoodRecentUsage({
        userId: firebaseUser.uid,
        foodId: food.id,
        lastPortionLabel: unitLabel,
        lastGrams: scaled.grams,
      }).catch(() => {});

      if (queryText?.trim()) {
        recordFoodSearchAnalytics({
          userId: firebaseUser.uid,
          rawQuery: queryText.trim(),
          resolvedFoodId: food.id,
          resolutionLayer: 'exact_canonical',
          confirmedByUser: true,
        }).catch(() => {});
      }

      if (isSwap) setMealSwapContext(null);
      showToast(`Added ${food.name} (${scaled.calories} kcal)`, 'success');
      onLogged?.();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not log food.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={food.name}
        className="w-full max-w-[460px] max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] flex flex-col gap-3.5 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span
                className={`px-2 py-0.5 rounded-sm text-[11px] font-semibold ${
                  isOwnedCustom
                    ? 'bg-light-primary/15 dark:bg-dark-primary/15 text-light-primary-text dark:text-dark-primary-text'
                    : food.verified
                      ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                      : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                }`}
              >
                {sourceBadge}
              </span>
              {food.category && (
                <span className="px-2 py-0.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                  {food.category}
                </span>
              )}
              {!compat.compatible && (
                <span className="px-2 py-0.5 rounded-sm bg-light-error/15 dark:bg-dark-error/15 text-light-error dark:text-dark-error text-[11px] font-semibold">
                  {compat.reasons[0]}
                </span>
              )}
            </div>
            <h2 className="font-headline text-title-lg leading-snug">{food.name}</h2>
            {food.description && (
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary mt-0.5 line-clamp-2">
                {food.description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={togglingFav}
              onClick={handleToggleFavorite}
              aria-label={isStarred ? 'Remove from favorites' : 'Save to favorites'}
              className="w-10 h-10 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center"
            >
              <Icon
                name={isStarred ? 'star' : 'star_outline'}
                filled={isStarred}
                className={isStarred ? 'text-light-warning dark:text-dark-warning' : ''}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close food details"
              className="w-10 h-10 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center"
            >
              <Icon name="close" />
            </button>
          </div>
        </div>

        {/* Live Macro Summary Grid */}
        <div className="grid grid-cols-5 gap-1.5 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 text-center">
          <div>
            <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">Calories</p>
            <p className="font-headline text-title-md tabular-nums">{scaled.calories}</p>
          </div>
          <div>
            <p className="text-[11px] text-light-protein dark:text-dark-protein">Protein</p>
            <p className="font-headline text-title-md tabular-nums">{scaled.protein}g</p>
          </div>
          <div>
            <p className="text-[11px] text-light-carbs dark:text-dark-carbs">Carbs</p>
            <p className="font-headline text-title-md tabular-nums">{scaled.carbs}g</p>
          </div>
          <div>
            <p className="text-[11px] text-light-fat dark:text-dark-fat">Fat</p>
            <p className="font-headline text-title-md tabular-nums">{scaled.fat}g</p>
          </div>
          <div>
            <p className="text-[11px] text-light-success dark:text-dark-success">Fiber</p>
            <p className="font-headline text-title-md tabular-nums">{scaled.fiber}g</p>
          </div>
        </div>

        {/* Household Portion Chips */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-label-md font-semibold">Portion size</span>
            <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              Total: {scaled.grams} g
              {liquid ? ` (${convertGramsToMl(scaled.grams, food)} ml)` : ''}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {portionOptions.map((opt) => {
              const selected = unitGrams === opt.grams && unitLabel === opt.label;
              return (
                <button
                  key={`${opt.label}_${opt.grams}`}
                  type="button"
                  onClick={() => {
                    setUnitGrams(opt.grams);
                    setUnitLabel(opt.label);
                    setServings(1);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-label-sm border transition-colors ${
                    selected
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Servings Multiplier + Custom Grams / ml Control */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 flex flex-col gap-1">
            <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
              Servings
            </span>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setServings((s) => Math.max(0.25, Number((s - 0.5).toFixed(2))))}
                aria-label="Decrease servings"
                className="w-7 h-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center font-semibold"
              >
                -
              </button>
              <span className="font-headline text-title-md tabular-nums">{servings}×</span>
              <button
                type="button"
                onClick={() => setServings((s) => Math.min(10, Number((s + 0.5).toFixed(2))))}
                aria-label="Increase servings"
                className="w-7 h-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex items-center justify-center font-semibold"
              >
                +
              </button>
            </div>
          </div>

          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary">
                Custom {inputMode === 'ml' ? 'ml' : 'grams'}
              </span>
              {liquid && (
                <button
                  type="button"
                  onClick={() => setInputMode((m) => (m === 'g' ? 'ml' : 'g'))}
                  className="text-[11px] font-semibold text-light-primary-text dark:text-dark-primary-text"
                >
                  Switch to {inputMode === 'g' ? 'ml' : 'g'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={3000}
                value={displayAmountValue}
                onChange={(e) => {
                  const val = Math.max(1, Number(e.target.value) || 1);
                  if (inputMode === 'ml' && liquid) {
                    const g = convertMlToGrams(val, food);
                    setUnitGrams(g);
                    setUnitLabel(`${val} ml`);
                  } else {
                    setUnitGrams(val);
                    setUnitLabel(`${val} g`);
                  }
                }}
                aria-label="Custom portion amount"
                className="w-full rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 text-label-md tabular-nums"
              />
              <span className="text-label-sm font-medium">{inputMode}</span>
            </div>
          </div>
        </div>

        {/* Raw vs Cooked Converter */}
        {rawConv.conversionFactor !== 1 && (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 flex items-center justify-between gap-2 text-label-sm">
            <span className="text-light-text-secondary dark:text-dark-text-secondary">
              {rawConv.explanation}
            </span>
            <button
              type="button"
              onClick={() => {
                const prev = rawFrom;
                setRawFrom(rawTo);
                setRawTo(prev);
              }}
              className="font-semibold text-light-primary-text dark:text-dark-primary-text shrink-0"
            >
              Flip {rawFrom}↔{rawTo}
            </button>
          </div>
        )}

        {/* Expandable Micronutrients */}
        {availableMicros.length > 0 && (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setShowMicros((v) => !v)}
              className="flex items-center justify-between text-label-md font-semibold"
            >
              <span>Micronutrients ({availableMicros.length})</span>
              <Icon name={showMicros ? 'expand_less' : 'expand_more'} />
            </button>
            {showMicros && (
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 border-t border-light-border dark:border-dark-border">
                {availableMicros.map((meta) => (
                  <div key={meta.key} className="flex items-center justify-between text-label-sm">
                    <span className="text-light-text-secondary dark:text-dark-text-secondary">
                      {meta.label}
                    </span>
                    <span className="tabular-nums font-medium">
                      {scaled.micronutrients?.[meta.key]} {meta.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Primary Add CTA */}
        <button
          type="button"
          disabled={submitting}
          onClick={handleAddLog}
          className="w-full min-h-[48px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md disabled:opacity-50"
        >
          {submitting
            ? 'Logging...'
            : `Add to ${slotLabel || mealSlot} · ${scaled.calories} kcal (${scaled.grams} g)`}
        </button>
      </div>
    </div>
  );
};
