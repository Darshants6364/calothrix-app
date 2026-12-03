import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { EXERCISE_LIBRARY, VERIFIED_INDIAN_FOODS } from '../../data/catalog.ts';
import {
  adminBulkVerifyFoods,
  adminSaveExercise,
  adminSaveFood,
  fetchAdminDashboardData,
} from '../../services/firestoreService.ts';
import {
  AiScanLog,
  ExerciseDef,
  ExerciseDifficulty,
  FoodItem,
  TrainerLink,
  UserProfile,
} from '../../types/calotrix.ts';
import { formatDateInTimeZone } from '../../utils/image.ts';
import { CalotrixLogo, Icon } from '../shared/CommonUI.tsx';

type AdminTab =
  | 'users'
  | 'trainers'
  | 'foods'
  | 'exercises'
  | 'ai_usage'
  | 'unmatched';

export const AdminDashboard: React.FC = () => {
  const { firebaseUser, isAdmin, profile, setCurrentView, showToast } = useApp();
  const [tab, setTab] = useState<AdminTab>('users');
  const [loading, setLoading] = useState(true);
  const [serverVerified, setServerVerified] = useState<boolean | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [trainerLinks, setTrainerLinks] = useState<TrainerLink[]>([]);
  const [firestoreFoods, setFirestoreFoods] = useState<FoodItem[]>([]);
  const [firestoreExercises, setFirestoreExercises] = useState<ExerciseDef[]>([]);
  const [aiScans, setAiScans] = useState<AiScanLog[]>([]);

  // Food DB Editor state
  const [foodQuery, setFoodQuery] = useState('');
  const [foodFilter, setFoodFilter] = useState<'all' | 'verified' | 'unverified'>('all');
  const [selectedFoodIds, setSelectedFoodIds] = useState<string[]>([]);
  const [editingFood, setEditingFood] = useState<FoodItem | null>(null);
  const [savingFood, setSavingFood] = useState(false);

  // Exercise Editor state
  const [exQuery, setExQuery] = useState('');
  const [editingEx, setEditingEx] = useState<ExerciseDef | null>(null);
  const [targetMusclesDraft, setTargetMusclesDraft] = useState('');
  const [savingEx, setSavingEx] = useState(false);

  const loadAdminData = async () => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await firebaseUser.getIdToken();
      const sessionRes = await fetch('/api/admin/session', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!sessionRes.ok) {
        setServerVerified(false);
        setLoading(false);
        return;
      }
      setServerVerified(true);
      const data = await fetchAdminDashboardData();
      setUsers(data.users);
      setTrainerLinks(data.trainerLinks);
      setFirestoreFoods(data.foods);
      setFirestoreExercises(data.exercises);
      setAiScans(data.aiScans);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load admin workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin && firebaseUser) {
      loadAdminData();
    } else {
      setLoading(false);
    }
  }, [isAdmin, firebaseUser?.uid]);

  // Merge catalog fallback with Firestore records so admin can edit/verify any catalog item
  const mergedFoods = useMemo(() => {
    const map = new Map<string, FoodItem>();
    VERIFIED_INDIAN_FOODS.forEach((f) => map.set(f.id, f));
    firestoreFoods.forEach((f) => map.set(f.id, f));
    return Array.from(map.values());
  }, [firestoreFoods]);

  const mergedExercises = useMemo(() => {
    const map = new Map<string, ExerciseDef>();
    EXERCISE_LIBRARY.forEach((e) => map.set(e.id, e));
    firestoreExercises.forEach((e) => map.set(e.id, e));
    return Array.from(map.values());
  }, [firestoreExercises]);

  const verifiedFoodCount = useMemo(
    () => mergedFoods.filter((f) => f.verified === true).length,
    [mergedFoods]
  );
  const unverifiedFoodCount = mergedFoods.length - verifiedFoodCount;

  const filteredFoods = useMemo(() => {
    const q = foodQuery.trim().toLowerCase();
    return mergedFoods.filter((f) => {
      if (foodFilter === 'verified' && !f.verified) return false;
      if (foodFilter === 'unverified' && f.verified) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        (f.category || '').toLowerCase().includes(q) ||
        (f.brand || '').toLowerCase().includes(q)
      );
    });
  }, [mergedFoods, foodFilter, foodQuery]);

  const filteredExercises = useMemo(() => {
    const q = exQuery.trim().toLowerCase();
    return mergedExercises.filter((e) => {
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.muscleGroup.toLowerCase().includes(q) ||
        (e.clipId || '').toLowerCase().includes(q) ||
        e.targetMuscles.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [mergedExercises, exQuery]);

  const trainersSummary = useMemo(() => {
    const activeClientCounts = new Map<string, number>();
    const totalClientCounts = new Map<string, number>();
    trainerLinks.forEach((l) => {
      totalClientCounts.set(l.trainerId, (totalClientCounts.get(l.trainerId) || 0) + 1);
      if (l.status === 'active') {
        activeClientCounts.set(l.trainerId, (activeClientCounts.get(l.trainerId) || 0) + 1);
      }
    });
    return users
      .filter((u) => u.role === 'trainer' || u.role === 'both' || u.activeMode === 'trainer' || totalClientCounts.has(u.uid))
      .map((u) => ({
        uid: u.uid,
        displayName: u.displayName,
        referralCode: u.referralCode || '—',
        activeClients: activeClientCounts.get(u.uid) || 0,
        totalClients: totalClientCounts.get(u.uid) || 0,
      }))
      .sort((a, b) => b.activeClients - a.activeClients);
  }, [users, trainerLinks]);

  const aiUsagePerUserDay = useMemo(() => {
    const userMap = new Map(users.map((u) => [u.uid, u.displayName]));
    const buckets = new Map<
      string,
      {
        key: string;
        date: string;
        userId: string;
        displayName: string;
        scans: number;
        tokens: number;
        costUsd: number;
        costInr: number;
      }
    >();

    aiScans.forEach((scan) => {
      const ts = scan.createdAt as { seconds?: number } | Date | undefined;
      const dt =
        ts && typeof (ts as { seconds?: number }).seconds === 'number'
          ? new Date((ts as { seconds: number }).seconds * 1000)
          : ts instanceof Date
          ? ts
          : new Date();
      const date = formatDateInTimeZone(dt, 'Asia/Kolkata');
      const key = `${date}_${scan.userId}`;
      const existing = buckets.get(key) || {
        key,
        date,
        userId: scan.userId,
        displayName: userMap.get(scan.userId) || scan.userId,
        scans: 0,
        tokens: 0,
        costUsd: 0,
        costInr: 0,
      };
      existing.scans += 1;
      existing.tokens += (scan.promptTokens || 0) + (scan.outputTokens || 0);
      existing.costUsd += Number(scan.estimatedCostUsd || 0);
      existing.costInr += Number(scan.estimatedCostInr || 0);
      buckets.set(key, existing);
    });

    return Array.from(buckets.values()).sort((a, b) => b.date.localeCompare(a.date) || b.costInr - a.costInr);
  }, [aiScans, users]);

  const unmatchedReport = useMemo(() => {
    const freq = new Map<string, { name: string; count: number; lastDate: string }>();
    aiScans.forEach((scan) => {
      const ts = scan.createdAt as { seconds?: number } | Date | undefined;
      const dt =
        ts && typeof (ts as { seconds?: number }).seconds === 'number'
          ? new Date((ts as { seconds: number }).seconds * 1000)
          : new Date();
      const date = formatDateInTimeZone(dt, 'Asia/Kolkata');
      (scan.unmatchedFoods || []).forEach((raw) => {
        const clean = raw.trim();
        if (!clean) return;
        const k = clean.toLowerCase();
        const prev = freq.get(k);
        if (!prev) {
          freq.set(k, { name: clean, count: 1, lastDate: date });
        } else {
          prev.count += 1;
          if (date > prev.lastDate) prev.lastDate = date;
        }
      });
    });
    return Array.from(freq.values()).sort((a, b) => b.count - a.count);
  }, [aiScans]);

  const navigateHome = () => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      window.history.replaceState({}, '', '/');
    }
    if (!firebaseUser) {
      setCurrentView('welcome');
    } else if (profile?.activeMode === 'trainer') {
      setCurrentView('trainer_today');
    } else {
      setCurrentView('client_home');
    }
  };

  if (!firebaseUser || !isAdmin || serverVerified === false) {
    return (
      <div className="min-h-screen w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <CalotrixLogo variant="lockup" className="h-6" />
            <span className="px-2 py-0.5 rounded-sm bg-light-error/15 dark:bg-dark-error/15 text-light-error dark:text-dark-error text-label-sm font-semibold">
              Admin restricted
            </span>
          </div>
          <h1 className="font-headline text-headline-lg">Admin authorization required</h1>
          <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
            {!firebaseUser
              ? 'Sign in with an authorized administrator account first.'
              : 'This route requires a matching admins/{uid} document in Firestore and verification via /api/admin/session.'}
          </p>
          {firebaseUser && (
            <p className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-2.5 text-label-sm font-mono break-all">
              Signed in UID: {firebaseUser.uid}
            </p>
          )}
          <button
            type="button"
            onClick={navigateHome}
            className="min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
          >
            Back to Calotrix
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex flex-col">
      <header className="sticky top-0 z-20 bg-light-surface/95 dark:bg-dark-surface/95 backdrop-blur-md border-b border-light-border dark:border-dark-border px-4 lg:px-6 py-3 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <CalotrixLogo variant="lockup" className="h-6" />
          <span className="px-2.5 py-0.5 rounded-sm bg-light-primary/20 dark:bg-dark-primary/20 text-light-primary-text dark:text-dark-primary-text text-label-sm font-semibold">
            Admin Console
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadAdminData}
            className="min-h-[38px] px-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium inline-flex items-center gap-1.5"
          >
            <Icon name="refresh" className="text-[18px]" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={navigateHome}
            className="min-h-[38px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
          >
            Exit admin
          </button>
        </div>
      </header>

      <div className="max-w-6xl w-full mx-auto px-4 lg:px-6 py-5 flex flex-col gap-5 flex-1">
        {/* Narrow Privacy Scope Notice */}
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
          <span>
            Privacy boundary active: Admin queries read only non-PII profiles, trainer counts, Food/Exercise catalogs, and ai_scans usage. Progress photos &amp; private chats are inaccessible.
          </span>
          <span className="tabular-nums font-semibold text-light-text dark:text-dark-text">
            {users.length} users · {trainersSummary.length} trainers · {verifiedFoodCount}/{mergedFoods.length} verified foods
          </span>
        </div>

        {/* Navigation Tabs (Subscriptions, Commission, Payouts intentionally omitted) */}
        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Admin sections">
          {(
            [
              { id: 'users', label: `Users (${users.length})`, icon: 'group' },
              { id: 'trainers', label: `Trainers (${trainersSummary.length})`, icon: 'sports' },
              { id: 'foods', label: `Food DB (${mergedFoods.length})`, icon: 'restaurant' },
              { id: 'exercises', label: `Exercises (${mergedExercises.length})`, icon: 'fitness_center' },
              { id: 'ai_usage', label: `AI Usage & Cost (${aiScans.length})`, icon: 'analytics' },
              { id: 'unmatched', label: `Unmatched Foods (${unmatchedReport.length})`, icon: 'report' },
            ] as Array<{ id: AdminTab; label: string; icon: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-md border text-label-md font-semibold whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === t.id
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              <Icon name={t.icon} className="text-[18px]" />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        {errorMsg && (
          <div className="rounded-md bg-light-error/15 dark:bg-dark-error/15 border border-light-error dark:border-dark-error p-3 text-label-md text-light-error dark:text-dark-error">
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-8 text-center text-body-md text-light-text-secondary dark:text-dark-text-secondary">
            Loading admin workspace...
          </div>
        ) : (
          <>
            {/* 1. USERS */}
            {tab === 'users' && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
                <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between">
                  <h2 className="font-headline text-title-md">Registered users (metadata only)</h2>
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    No private PII or chat content shown
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-label-md">
                    <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
                      <tr>
                        <th className="px-4 py-2.5">Display Name</th>
                        <th className="px-4 py-2.5">Role / Mode</th>
                        <th className="px-4 py-2.5">Goal</th>
                        <th className="px-4 py-2.5">Daily Target</th>
                        <th className="px-4 py-2.5">Timezone</th>
                        <th className="px-4 py-2.5">Tier</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-border dark:divide-dark-border">
                      {users.map((u) => (
                        <tr key={u.uid}>
                          <td className="px-4 py-2.5 font-medium">
                            {u.displayName}
                            <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary font-mono">
                              {u.uid.slice(0, 12)}…
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            {u.role} / {u.activeMode}
                          </td>
                          <td className="px-4 py-2.5">{u.goal || '—'}</td>
                          <td className="px-4 py-2.5 tabular-nums">
                            {u.calorieTarget || 0} kcal · {u.proteinTarget || 0}g P
                          </td>
                          <td className="px-4 py-2.5">{u.timezone || 'Asia/Kolkata'}</td>
                          <td className="px-4 py-2.5">{u.isPro ? 'Pro' : 'Free'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* 2. TRAINERS */}
            {tab === 'trainers' && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
                <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between">
                  <h2 className="font-headline text-title-md">Trainers &amp; active client counts</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-label-md">
                    <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
                      <tr>
                        <th className="px-4 py-2.5">Trainer</th>
                        <th className="px-4 py-2.5">Referral Code</th>
                        <th className="px-4 py-2.5">Active Clients</th>
                        <th className="px-4 py-2.5">Total Links</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-border dark:divide-dark-border">
                      {trainersSummary.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-light-text-secondary dark:text-dark-text-secondary">
                            No trainer profiles found yet.
                          </td>
                        </tr>
                      ) : (
                        trainersSummary.map((t) => (
                          <tr key={t.uid}>
                            <td className="px-4 py-2.5 font-medium">{t.displayName}</td>
                            <td className="px-4 py-2.5 font-mono text-label-sm">{t.referralCode}</td>
                            <td className="px-4 py-2.5 tabular-nums font-semibold text-light-primary-text dark:text-dark-primary-text">
                              {t.activeClients}
                            </td>
                            <td className="px-4 py-2.5 tabular-nums">{t.totalClients}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* 3. FOOD DB EDITOR */}
            {tab === 'foods' && (
              <section className="flex flex-col gap-3">
                <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-headline text-title-md">Food DB Editor</h2>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        Verified: {verifiedFoodCount} · Estimate-quality: {unverifiedFoodCount} · Total: {mergedFoods.length}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedFoodIds.length > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            const targets = mergedFoods.filter((f) => selectedFoodIds.includes(f.id));
                            const count = await adminBulkVerifyFoods(targets, true);
                            setSelectedFoodIds([]);
                            await loadAdminData();
                            showToast(`Verified ${count} foods`, 'success');
                          }}
                          className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                        >
                          Bulk verify ({selectedFoodIds.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const visibleSlice = filteredFoods.filter((f) => !f.verified).slice(0, 25);
                          setSelectedFoodIds(visibleSlice.map((f) => f.id));
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
                      >
                        Select next 25 unverified
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <input
                      type="search"
                      value={foodQuery}
                      onChange={(e) => setFoodQuery(e.target.value)}
                      placeholder="Filter foods by name, category, brand..."
                      className="flex-1 min-w-[200px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                    />
                    <select
                      value={foodFilter}
                      onChange={(e) => setFoodFilter(e.target.value as typeof foodFilter)}
                      className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
                    >
                      <option value="all">All ({mergedFoods.length})</option>
                      <option value="verified">Verified ({verifiedFoodCount})</option>
                      <option value="unverified">Unverified / Estimate ({unverifiedFoodCount})</option>
                    </select>
                  </div>
                </div>

                {editingFood && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSavingFood(true);
                      try {
                        await adminSaveFood(editingFood);
                        setEditingFood(null);
                        await loadAdminData();
                        showToast('Food updated in Firestore', 'success');
                      } finally {
                        setSavingFood(false);
                      }
                    }}
                    className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-headline text-title-md">Edit food: {editingFood.name}</h3>
                      <button type="button" onClick={() => setEditingFood(null)}>
                        <Icon name="close" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        required
                        value={editingFood.name}
                        onChange={(e) => setEditingFood({ ...editingFood, name: e.target.value })}
                        placeholder="Food name"
                        className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
                      />
                      <input
                        type="text"
                        value={editingFood.servingLabel}
                        onChange={(e) => setEditingFood({ ...editingFood, servingLabel: e.target.value })}
                        placeholder="Serving label"
                        className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
                      />
                      <input
                        type="text"
                        value={editingFood.category || ''}
                        onChange={(e) => setEditingFood({ ...editingFood, category: e.target.value })}
                        placeholder="Category"
                        className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <label className="text-label-sm">
                        kcal
                        <input
                          type="number"
                          value={editingFood.calories}
                          onChange={(e) => setEditingFood({ ...editingFood, calories: Number(e.target.value) })}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                        />
                      </label>
                      <label className="text-label-sm">
                        Protein (g)
                        <input
                          type="number"
                          step="0.1"
                          value={editingFood.protein}
                          onChange={(e) => setEditingFood({ ...editingFood, protein: Number(e.target.value) })}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                        />
                      </label>
                      <label className="text-label-sm">
                        Carbs (g)
                        <input
                          type="number"
                          step="0.1"
                          value={editingFood.carbs}
                          onChange={(e) => setEditingFood({ ...editingFood, carbs: Number(e.target.value) })}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                        />
                      </label>
                      <label className="text-label-sm">
                        Fat (g)
                        <input
                          type="number"
                          step="0.1"
                          value={editingFood.fat}
                          onChange={(e) => setEditingFood({ ...editingFood, fat: Number(e.target.value) })}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-label-md pt-4 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(editingFood.verified)}
                          onChange={(e) => setEditingFood({ ...editingFood, verified: e.target.checked })}
                          className="w-4 h-4 accent-[#C6F24E]"
                        />
                        <span>Verified</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={savingFood}
                      className="self-start min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                    >
                      {savingFood ? 'Saving...' : 'Save food'}
                    </button>
                  </form>
                )}

                <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border divide-y divide-light-border dark:divide-dark-border">
                  {filteredFoods.slice(0, 60).map((f) => {
                    const checked = selectedFoodIds.includes(f.id);
                    return (
                      <div key={f.id} className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedFoodIds((prev) =>
                                e.target.checked ? [...prev, f.id] : prev.filter((id) => id !== f.id)
                              );
                            }}
                            aria-label={`Select ${f.name}`}
                            className="w-4 h-4 accent-[#C6F24E]"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-medium text-body-md truncate">{f.name}</p>
                              <span
                                className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold ${
                                  f.verified
                                    ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                                    : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                                }`}
                              >
                                {f.verified ? 'Verified' : 'Estimate-quality'}
                              </span>
                            </div>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                              {f.category || 'Indian'} · {f.servingLabel} · {f.calories} kcal · P {f.protein}g · C {f.carbs}g · F {f.fat}g
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              await adminSaveFood({ ...f, verified: !f.verified });
                              await loadAdminData();
                              showToast(f.verified ? 'Marked estimate-quality' : 'Food verified', 'success');
                            }}
                            className="px-2.5 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                          >
                            {f.verified ? 'Unverify' : 'Verify'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFood(f)}
                            className="px-2.5 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 4. EXERCISE EDITOR */}
            {tab === 'exercises' && (
              <section className="flex flex-col gap-3">
                <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h2 className="font-headline text-title-md">Exercise Catalog Editor</h2>
                    <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                      {mergedExercises.length} exercises
                    </span>
                  </div>
                  <input
                    type="search"
                    value={exQuery}
                    onChange={(e) => setExQuery(e.target.value)}
                    placeholder="Search exercises, muscle groups, clip IDs..."
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                  />
                </div>

                {editingEx && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSavingEx(true);
                      try {
                        const targetMuscles = targetMusclesDraft
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean);
                        await adminSaveExercise({
                          ...editingEx,
                          targetMuscles: targetMuscles.length > 0 ? targetMuscles : editingEx.targetMuscles,
                        });
                        setEditingEx(null);
                        await loadAdminData();
                        showToast('Exercise updated', 'success');
                      } finally {
                        setSavingEx(false);
                      }
                    }}
                    className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-headline text-title-md">Edit exercise: {editingEx.name}</h3>
                      <button type="button" onClick={() => setEditingEx(null)}>
                        <Icon name="close" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="text-label-sm">
                        Media clip ID
                        <input
                          type="text"
                          value={editingEx.clipId || ''}
                          onChange={(e) => setEditingEx({ ...editingEx, clipId: e.target.value })}
                          placeholder="e.g. bench-press or incline-db-press"
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
                        />
                      </label>
                      <label className="text-label-sm">
                        Primary muscle group
                        <input
                          type="text"
                          value={editingEx.muscleGroup}
                          onChange={(e) => setEditingEx({ ...editingEx, muscleGroup: e.target.value })}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
                        />
                      </label>
                      <label className="text-label-sm">
                        Difficulty
                        <select
                          value={editingEx.difficulty}
                          onChange={(e) =>
                            setEditingEx({ ...editingEx, difficulty: e.target.value as ExerciseDifficulty })
                          }
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
                        >
                          <option value="Beginner">Beginner</option>
                          <option value="Intermediate">Intermediate</option>
                          <option value="Advanced">Advanced</option>
                        </select>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="text-label-sm">
                        Target muscles (comma-separated)
                        <input
                          type="text"
                          value={targetMusclesDraft}
                          onChange={(e) => setTargetMusclesDraft(e.target.value)}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
                        />
                      </label>
                      <label className="text-label-sm">
                        Equipment
                        <input
                          type="text"
                          value={editingEx.equipment}
                          onChange={(e) => setEditingEx({ ...editingEx, equipment: e.target.value })}
                          className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
                        />
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={savingEx}
                      className="self-start min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                    >
                      {savingEx ? 'Saving...' : 'Save exercise'}
                    </button>
                  </form>
                )}

                <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border divide-y divide-light-border dark:divide-dark-border">
                  {filteredExercises.slice(0, 60).map((ex) => (
                    <div key={ex.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-body-md truncate">{ex.name}</p>
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                          {ex.muscleGroup} · {ex.targetMuscles.join(', ')} · Clip: {ex.clipId || 'none'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingEx(ex);
                          setTargetMusclesDraft(ex.targetMuscles.join(', '));
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium shrink-0"
                      >
                        Edit
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 5. AI USAGE & COST (PER USER PER DAY) */}
            {tab === 'ai_usage' && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
                <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between flex-wrap gap-2">
                  <h2 className="font-headline text-title-md">AI Usage &amp; Cost (per user per day)</h2>
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    Total INR {aiScans.reduce((s, a) => s + (a.estimatedCostInr || 0), 0).toFixed(2)} ·{' '}
                    {aiScans.length} scans
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-label-md">
                    <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
                      <tr>
                        <th className="px-4 py-2.5">Date (IST)</th>
                        <th className="px-4 py-2.5">User</th>
                        <th className="px-4 py-2.5">Scans</th>
                        <th className="px-4 py-2.5">Tokens</th>
                        <th className="px-4 py-2.5">Cost (INR)</th>
                        <th className="px-4 py-2.5">Cost (USD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-border dark:divide-dark-border">
                      {aiUsagePerUserDay.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-light-text-secondary dark:text-dark-text-secondary">
                            No AI scan events logged yet.
                          </td>
                        </tr>
                      ) : (
                        aiUsagePerUserDay.map((row) => (
                          <tr key={row.key}>
                            <td className="px-4 py-2.5 tabular-nums">{row.date}</td>
                            <td className="px-4 py-2.5">{row.displayName}</td>
                            <td className="px-4 py-2.5 tabular-nums">{row.scans}</td>
                            <td className="px-4 py-2.5 tabular-nums">{row.tokens.toLocaleString()}</td>
                            <td className="px-4 py-2.5 tabular-nums">₹{row.costInr.toFixed(3)}</td>
                            <td className="px-4 py-2.5 tabular-nums">${row.costUsd.toFixed(5)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* 6. UNMATCHED FOODS REPORT */}
            {tab === 'unmatched' && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
                <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between flex-wrap gap-2">
                  <h2 className="font-headline text-title-md">Unmatched foods from AI meal scans</h2>
                  <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Derived from ai_scans.unmatchedFoods
                  </span>
                </div>
                {unmatchedReport.length === 0 ? (
                  <p className="p-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    No unmatched AI foods reported yet. Dishes scanned without a catalog match appear here automatically.
                  </p>
                ) : (
                  <div className="divide-y divide-light-border dark:divide-dark-border">
                    {unmatchedReport.map((item) => (
                      <div key={item.name} className="px-4 py-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-body-md">{item.name}</p>
                          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            Reported {item.count}× · Last seen {item.lastDate}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setTab('foods');
                            setEditingFood({
                              id: `sys-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
                              ownerId: 'system',
                              name: item.name,
                              brand: 'Calotrix',
                              category: 'Indian Staples',
                              servingLabel: '1 serving (150 g)',
                              servingGrams: 150,
                              calories: 220,
                              protein: 8,
                              carbs: 28,
                              fat: 8,
                              verified: true,
                            });
                          }}
                          className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
                        >
                          + Add to Food DB
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
};
