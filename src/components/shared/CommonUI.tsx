import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { VERIFIED_INDIAN_FOODS } from '../../data/catalog.ts';
import { auth } from '../../lib/firebase.ts';
import {
  createCustomFood,
  createMealLog,
  createProgressLog,
  getWaterLogStats,
  markAllNotificationsRead,
  markNotificationRead,
  setWaterMlLog,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import { resolveMediaSrc } from '../../services/storageService.ts';
import { AppView, FoodItem, MealSlot } from '../../types/calotrix.ts';
import { todayDateIso } from '../../utils/image.ts';

export const CALOTRIX_ICON_SRC = '/assets/aistudio/calotrix-macro-c-app-icon_1x_1e4fec73.png';
export const CALOTRIX_LOCKUP_SRC = '/assets/aistudio/calotrix-macro-c-lockup-on-dark_1x_f9e2156e.png';

export const CalotrixLogo: React.FC<{
  variant?: 'icon' | 'lockup';
  className?: string;
  wrapperClassName?: string;
}> = ({ variant = 'lockup', className, wrapperClassName }) => {
  if (variant === 'icon') {
    return (
      <img
        src={CALOTRIX_ICON_SRC}
        alt="Calotrix"
        className={`object-contain rounded-[22%] shrink-0 ${className || 'w-9 h-9'}`}
      />
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-md bg-[#0E1116] border border-light-border/40 dark:border-transparent shrink-0 ${
        wrapperClassName || 'px-2.5 py-1'
      }`}
    >
      <img
        src={CALOTRIX_LOCKUP_SRC}
        alt="Calotrix"
        className={`w-auto object-contain ${className || 'h-6'}`}
      />
    </span>
  );
};

export const Icon: React.FC<{ name: string; className?: string; filled?: boolean }> = ({
  name,
  className = 'text-[20px]',
  filled = false,
}) => (
  <span
    className={`material-symbols-outlined ${className}`}
    style={filled ? { fontVariationSettings: "'FILL' 1" } : undefined}
    aria-hidden="true"
  >
    {name}
  </span>
);

export const MediaImage: React.FC<{
  src?: string;
  alt: string;
  className?: string;
  fallbackIcon?: string;
}> = ({ src, alt, className = 'w-full h-full object-cover', fallbackIcon = 'restaurant' }) => {
  const isDirect = Boolean(
    src && (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:'))
  );
  const [resolved, setResolved] = useState<string | null>(isDirect && src ? src : null);

  useEffect(() => {
    let active = true;
    if (!src) {
      setResolved(null);
      return;
    }
    if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:')) {
      setResolved(src);
      return;
    }
    resolveMediaSrc(src)
      .then((url) => {
        if (active) setResolved(url);
      })
      .catch(() => {
        if (active) setResolved(null);
      });
    return () => {
      active = false;
    };
  }, [src]);

  if (!resolved) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-light-surface-raised dark:bg-dark-surface-raised text-light-text-secondary dark:text-dark-text-secondary">
        <Icon name={fallbackIcon} className="text-[28px]" />
      </div>
    );
  }

  return <img src={resolved} alt={alt} referrerPolicy="no-referrer" className={className} />;
};

export const Avatar: React.FC<{
  name: string;
  photoUrl?: string;
  sizeClass?: string;
}> = ({ name, photoUrl, sizeClass = 'w-11 h-11' }) => {
  const [imgError, setImgError] = useState(false);
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || 'C';

  if (photoUrl && !imgError) {
    return (
      <div
        className={`${sizeClass} rounded-full overflow-hidden border border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised shrink-0`}
      >
        <img
          src={photoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full border border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised text-light-text dark:text-dark-text font-headline text-label-md flex items-center justify-center shrink-0`}
    >
      {initials}
    </div>
  );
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
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md pointer-events-auto">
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
  onOpenWeightModal: () => void;
  onOpenBarcodeModal: () => void;
}> = ({ onOpenWeightModal, onOpenBarcodeModal }) => {
  const {
    quickAddOpen,
    setQuickAddOpen,
    setCurrentView,
    profile,
    firebaseUser,
    selectedDate,
    waterLogs,
    clientLinks,
    showToast,
  } = useApp();

  if (!quickAddOpen) return null;

  const activeLink = clientLinks.find((l) => l.status === 'active');
  const todayWaterStats = getWaterLogStats(
    waterLogs.find((w) => w.logDate === selectedDate) || null,
    profile?.waterGoalMl
  );

  const handleQuickLogRecent = async (foodName: string) => {
    if (!firebaseUser) return;
    const match =
      VERIFIED_INDIAN_FOODS.find((f) => f.name.toLowerCase().includes(foodName.toLowerCase())) ||
      VERIFIED_INDIAN_FOODS[0];
    const hour = new Date().getHours();
    const slot: MealSlot = hour < 11 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 19 ? 'snack' : 'dinner';
    try {
      await createMealLog({
        userId: firebaseUser.uid,
        trainerId: activeLink?.trainerId || '',
        sharedWithTrainer: Boolean(activeLink?.shareFood),
        logDate: selectedDate,
        mealSlot: slot,
        foodName: match.name,
        servingLabel: match.servingLabel,
        quantity: 1,
        calories: match.calories,
        protein: match.protein,
        carbs: match.carbs,
        fat: match.fat,
        source: 'manual',
        status: 'logged',
      });
      setQuickAddOpen(false);
      showToast(`Logged ${match.name} (${match.calories} kcal)`, 'success');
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
        className="w-full max-w-[430px] rounded-t-xl bg-light-surface dark:bg-dark-surface border-t border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-gutter-md"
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
            onClick={async () => {
              if (!firebaseUser) return;
              const prevMl = todayWaterStats.consumedMl;
              const nextMl = Math.min(10000, prevMl + 250);
              await setWaterMlLog({
                userId: firebaseUser.uid,
                logDate: selectedDate,
                amountMl: nextMl,
                goalMl: todayWaterStats.goalMl,
                lastAddedMl: 250,
              });
              setQuickAddOpen(false);
              showToast(`Added 250 ml water (${nextMl} ml)`, 'success', async () => {
                await setWaterMlLog({
                  userId: firebaseUser.uid,
                  logDate: selectedDate,
                  amountMl: prevMl,
                  goalMl: todayWaterStats.goalMl,
                  lastAddedMl: 0,
                });
              });
            }}
            className="min-h-[88px] p-3 rounded-lg bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex flex-col items-center justify-center gap-2"
          >
            <Icon name="water_drop" className="text-[24px] text-light-fat dark:text-dark-fat" />
            <span className="text-label-md text-center">Log water</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              onOpenWeightModal();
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
          <span className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
            Quick log Indian staples
          </span>
          <div className="flex flex-wrap gap-gutter-sm">
            {['Poha', 'Toor Dal', 'Roti', 'Banana', 'Curd', 'Paneer'].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleQuickLogRecent(chip)}
                className="min-h-[36px] px-gutter-md py-1.5 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md hover:border-light-primary dark:hover:border-dark-primary"
              >
                + {chip}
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

  const [mName, setMName] = useState('');
  const [mServing, setMServing] = useState('1 pack (50 g)');
  const [mGrams, setMGrams] = useState('50');
  const [mCal, setMCal] = useState('');
  const [mPro, setMPro] = useState('');
  const [mCarbs, setMCarbs] = useState('');
  const [mFat, setMFat] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const cleanCode = code.trim().replace(/[^0-9]/g, '');
  const localMatched = cleanCode
    ? allFoods.find((f) => f.barcode && f.barcode.includes(cleanCode))
    : null;

  const packagedSamples = VERIFIED_INDIAN_FOODS.filter((f) => f.barcode).slice(0, 4);
  const activeLink = clientLinks.find((l) => l.status === 'active');
  const activeSlotMeta = mealSlotConfigs.find((s) => s.id === slot);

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
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      const res = await fetch(`/api/barcode/${encodeURIComponent(cleanCode)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.status === 429) {
        showToast('Barcode lookup rate limit reached. Try again in a minute.', 'error');
        setShowManual(true);
        return;
      }
      if (res.status === 401) {
        showToast('Sign in required for online barcode lookup.', 'error');
        setShowManual(true);
        return;
      }
      const data = (await res.json()) as { found?: boolean; product?: OffBarcodeProduct & { verified?: boolean } };
      if (res.ok && data.found && data.product) {
        setOffProduct(data.product);
      } else {
        setShowManual(true);
      }
    } catch {
      setShowManual(true);
    } finally {
      setSearching(false);
    }
  };

  const handleLogFood = async (
    food: Pick<
      FoodItem,
      'name' | 'brand' | 'servingLabel' | 'servingGrams' | 'calories' | 'protein' | 'carbs' | 'fat' | 'per100g' | 'householdMeasures' | 'barcode' | 'verified'
    > & { id?: string; isEstimate?: boolean },
    shouldSaveCustom = false
  ) => {
    if (!firebaseUser) return;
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
        quantity: 1,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs,
        fat: food.fat,
        source: 'barcode',
        status: 'logged',
        ...(matchedFoodId ? { matchedFoodId } : {}),
        isEstimate: isEst,
      });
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

        {localMatched ? (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary p-3 flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="font-semibold text-body-md">{localMatched.name}</p>
                <span
                  className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold ${
                    localMatched.verified
                      ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                      : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                  }`}
                >
                  {localMatched.verified ? 'Verified' : 'Estimate-quality'}
                </span>
              </div>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {localMatched.servingLabel} · {localMatched.calories} kcal · P {localMatched.protein}g
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleLogFood(localMatched, false)}
              className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              Log
            </button>
          </div>
        ) : offProduct ? (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary p-3 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text">
                    Open Food Facts · {offProduct.brand}
                  </span>
                  <span className="px-1.5 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                    Estimate-quality
                  </span>
                </div>
                <p className="font-semibold text-body-md">{offProduct.name}</p>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                  {offProduct.servingLabel} · {offProduct.calories} kcal · P {offProduct.protein}g · C {offProduct.carbs}g · F {offProduct.fat}g
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              <input
                type="checkbox"
                checked={saveToMyFoods}
                onChange={(e) => setSaveToMyFoods(e.target.checked)}
                className="accent-light-primary dark:accent-dark-primary"
              />
              <span>Save product to My Foods</span>
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleLogFood({ ...offProduct, id: `off-${offProduct.barcode}`, verified: false, isEstimate: true }, saveToMyFoods)}
              className="min-h-[40px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              {saving ? 'Logging...' : 'Log product'}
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

export const NotificationBellButton: React.FC<{ settingsView?: AppView }> = ({ settingsView }) => {
  const {
    firebaseUser,
    notifications,
    unreadNotificationCount,
    profile,
    setCurrentView,
  } = useApp();
  const [open, setOpen] = useState(false);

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
        className="relative w-10 h-10 rounded-full bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center justify-center"
      >
        <Icon name="notifications" className="text-[20px]" />
        {unreadNotificationCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shadow-xl z-50 flex flex-col overflow-hidden">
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
                        <span className="w-2 h-2 rounded-full bg-light-primary dark:bg-dark-primary shrink-0" />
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
              className="px-3.5 py-2 border-t border-light-border dark:border-dark-border bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm text-light-text-secondary dark:text-dark-text-secondary text-center hover:text-light-text dark:hover:text-dark-text"
            >
              In-app notifications · Manage categories in Settings
            </button>
          </div>
        </>
      )}
    </div>
  );
};

