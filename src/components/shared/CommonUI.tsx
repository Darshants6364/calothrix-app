import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { VERIFIED_INDIAN_FOODS } from '../../data/catalog.ts';
import {
  createMealLog,
  createProgressLog,
  setWaterLog,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import { resolveMediaSrc } from '../../services/storageService.ts';
import { AppView, MealSlot } from '../../types/calotrix.ts';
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
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[430px] md:max-w-[540px] z-30 bg-light-surface/95 dark:bg-dark-surface/95 backdrop-blur-md border-t border-light-border dark:border-dark-border px-2 pt-2 pb-4 rounded-t-lg md:rounded-t-xl"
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
  const todayWater = waterLogs.find((w) => w.logDate === selectedDate)?.glasses ?? 0;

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
              const next = Math.min(8, todayWater + 1);
              await setWaterLog(firebaseUser.uid, selectedDate, next);
              setQuickAddOpen(false);
              showToast(`Water: ${next} of 8 glasses`, 'success');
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

export const BarcodeScannerModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { allFoods, firebaseUser, selectedDate, clientLinks, showToast } = useApp();
  const [code, setCode] = useState('');
  const [slot, setSlot] = useState<MealSlot>('snack');

  if (!open) return null;

  const matched = code.trim()
    ? allFoods.find((f) => f.barcode && f.barcode.includes(code.trim()))
    : null;

  const packagedSamples = VERIFIED_INDIAN_FOODS.filter((f) => f.barcode).slice(0, 4);
  const activeLink = clientLinks.find((l) => l.status === 'active');

  const handleLog = async (food: typeof VERIFIED_INDIAN_FOODS[number]) => {
    if (!firebaseUser) return;
    await createMealLog({
      userId: firebaseUser.uid,
      trainerId: activeLink?.trainerId || '',
      sharedWithTrainer: Boolean(activeLink?.shareFood),
      logDate: selectedDate,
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
    showToast(`Logged ${food.name}`, 'success');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-gutter-lg flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-lg">Barcode lookup</h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Enter barcode (e.g. 890126201001)"
            className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
          />
          <select
            value={slot}
            onChange={(e) => setSlot(e.target.value as MealSlot)}
            aria-label="Meal slot"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
          >
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="snack">Snack</option>
            <option value="dinner">Dinner</option>
          </select>
        </div>

        {matched ? (
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-primary dark:border-dark-primary p-3 flex items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-body-md">{matched.name}</p>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                {matched.servingLabel} · {matched.calories} kcal
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleLog(matched)}
              className="px-3 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              Log
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Quick scan verified Indian packaged foods:
            </p>
            {packagedSamples.map((food) => (
              <button
                key={food.id}
                type="button"
                onClick={() => handleLog(food)}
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
