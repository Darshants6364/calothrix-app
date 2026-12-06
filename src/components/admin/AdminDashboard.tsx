import React, { useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useAdminCatalog } from '../../hooks/index.ts';
import type { FoodItem } from '../../types/calotrix.ts';
import { CalotrixLogo, Icon } from '../shared/CommonUI.tsx';
import {
  AdminExerciseCatalogPanel,
  AdminFoodDbPanel,
  AdminUnmatchedFoodsPanel,
} from './AdminCatalogPanels.tsx';
import {
  AdminAiUsagePanel,
  AdminTrainersPanel,
  AdminUsersPanel,
} from './AdminOverviewPanels.tsx';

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
  const [editingFood, setEditingFood] = useState<FoodItem | null>(null);

  const {
    loading,
    serverVerified,
    errorMsg,
    loadAdminData,
    users,
    aiScans,
    mergedFoods,
    mergedExercises,
    verifiedFoodCount,
    unverifiedFoodCount,
    foodQuery,
    setFoodQuery,
    foodFilter,
    setFoodFilter,
    filteredFoods,
    exQuery,
    setExQuery,
    filteredExercises,
    trainersSummary,
    aiUsagePerUserDay,
    unmatchedReport,
  } = useAdminCatalog();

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
            Privacy boundary active: Admin queries read only non-PII profiles, trainer counts,
            Food/Exercise catalogs, and ai_scans usage. Progress photos &amp; private chats are
            inaccessible.
          </span>
          <span className="tabular-nums font-semibold text-light-text dark:text-dark-text">
            {users.length} users · {trainersSummary.length} trainers · {verifiedFoodCount}/
            {mergedFoods.length} verified foods
          </span>
        </div>

        {/* Navigation Tabs (Subscriptions, Commission, Payouts intentionally omitted) */}
        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Admin sections">
          {(
            [
              { id: 'users', label: `Users (${users.length})`, icon: 'group' },
              { id: 'trainers', label: `Trainers (${trainersSummary.length})`, icon: 'sports' },
              { id: 'foods', label: `Food DB (${mergedFoods.length})`, icon: 'restaurant' },
              {
                id: 'exercises',
                label: `Exercises (${mergedExercises.length})`,
                icon: 'fitness_center',
              },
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
            {tab === 'users' && <AdminUsersPanel users={users} />}
            {tab === 'trainers' && <AdminTrainersPanel trainersSummary={trainersSummary} />}
            {tab === 'foods' && (
              <AdminFoodDbPanel
                mergedFoods={mergedFoods}
                filteredFoods={filteredFoods}
                verifiedFoodCount={verifiedFoodCount}
                unverifiedFoodCount={unverifiedFoodCount}
                foodQuery={foodQuery}
                setFoodQuery={setFoodQuery}
                foodFilter={foodFilter}
                setFoodFilter={setFoodFilter}
                editingFood={editingFood}
                setEditingFood={setEditingFood}
                loadAdminData={loadAdminData}
                showToast={showToast}
              />
            )}
            {tab === 'exercises' && (
              <AdminExerciseCatalogPanel
                mergedExercises={mergedExercises}
                filteredExercises={filteredExercises}
                exQuery={exQuery}
                setExQuery={setExQuery}
                loadAdminData={loadAdminData}
                showToast={showToast}
              />
            )}
            {tab === 'ai_usage' && (
              <AdminAiUsagePanel aiScans={aiScans} aiUsagePerUserDay={aiUsagePerUserDay} />
            )}
            {tab === 'unmatched' && (
              <AdminUnmatchedFoodsPanel
                unmatchedReport={unmatchedReport}
                onAddFood={(draft) => {
                  setTab('foods');
                  setEditingFood(draft);
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
};
