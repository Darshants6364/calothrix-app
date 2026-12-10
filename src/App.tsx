/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useEffect, useRef, useState } from 'react';
import type { AppView } from './types/calotrix.ts';
import { AppErrorBoundary, AppProvider, useApp } from './context/AppContext.tsx';
import { ClientHome } from './components/client/ClientHome.tsx';
import {
  BarcodeScannerModal,
  CalotrixLogo,
  LogWeightModal,
  PageLoadingSkeleton,
  QuickAddSheet,
  ToastBanner,
} from './components/shared/CommonUI.tsx';
import { OfflineIndicator, PWAInstallBanner } from './components/shared/PWAComponents.tsx';

const OnboardingFlow = React.lazy(() =>
  import('./components/onboarding/OnboardingFlow.tsx').then((m) => ({ default: m.OnboardingFlow }))
);
const ClientAiAssistantView = React.lazy(() =>
  import('./components/client/AiAssistantView.tsx').then((m) => ({
    default: m.ClientAiAssistantView,
  }))
);
const ClientWaterView = React.lazy(() =>
  import('./components/client/WaterView.tsx').then((m) => ({ default: m.ClientWaterView }))
);
const ClientAiMealPhotoView = React.lazy(() =>
  import('./components/client/NutritionViews.tsx').then((m) => ({
    default: m.ClientAiMealPhotoView,
  }))
);
const ClientCoachMealsView = React.lazy(() =>
  import('./components/client/NutritionViews.tsx').then((m) => ({
    default: m.ClientCoachMealsView,
  }))
);
const ClientCreateRecipeView = React.lazy(() =>
  import('./components/client/NutritionViews.tsx').then((m) => ({
    default: m.ClientCreateRecipeView,
  }))
);
const ClientFoodSearchView = React.lazy(() =>
  import('./components/client/NutritionViews.tsx').then((m) => ({
    default: m.ClientFoodSearchView,
  }))
);
const ClientNutritionView = React.lazy(() =>
  import('./components/client/NutritionViews.tsx').then((m) => ({
    default: m.ClientNutritionView,
  }))
);
const ClientRecipeDetailView = React.lazy(() =>
  import('./components/client/NutritionViews.tsx').then((m) => ({
    default: m.ClientRecipeDetailView,
  }))
);
const ClientCoachChatView = React.lazy(() =>
  import('./components/client/ProgressAndProfileViews.tsx').then((m) => ({
    default: m.ClientCoachChatView,
  }))
);
const ClientPaywallView = React.lazy(() =>
  import('./components/client/ProgressAndProfileViews.tsx').then((m) => ({
    default: m.ClientPaywallView,
  }))
);
const ClientProgressView = React.lazy(() =>
  import('./components/client/ProgressAndProfileViews.tsx').then((m) => ({
    default: m.ClientProgressView,
  }))
);
const ClientSettingsView = React.lazy(() =>
  import('./components/client/ProgressAndProfileViews.tsx').then((m) => ({
    default: m.ClientSettingsView,
  }))
);
const ClientWeeklyCheckInView = React.lazy(() =>
  import('./components/client/ProgressAndProfileViews.tsx').then((m) => ({
    default: m.ClientWeeklyCheckInView,
  }))
);
const ClientExerciseDetailView = React.lazy(() =>
  import('./components/client/WorkoutViews.tsx').then((m) => ({
    default: m.ClientExerciseDetailView,
  }))
);
const ClientPlanBuilderView = React.lazy(() =>
  import('./components/client/WorkoutViews.tsx').then((m) => ({
    default: m.ClientPlanBuilderView,
  }))
);
const ClientWorkoutPlayerView = React.lazy(() =>
  import('./components/client/WorkoutViews.tsx').then((m) => ({
    default: m.ClientWorkoutPlayerView,
  }))
);
const ClientWorkoutView = React.lazy(() =>
  import('./components/client/WorkoutViews.tsx').then((m) => ({
    default: m.ClientWorkoutView,
  }))
);
const DpdpConsentView = React.lazy(() =>
  import('./components/shared/LegalViews.tsx').then((m) => ({ default: m.DpdpConsentView }))
);
const PrivacyPolicyView = React.lazy(() =>
  import('./components/shared/LegalViews.tsx').then((m) => ({ default: m.PrivacyPolicyView }))
);
const TermsOfServiceView = React.lazy(() =>
  import('./components/shared/LegalViews.tsx').then((m) => ({ default: m.TermsOfServiceView }))
);
const TrainerDietBuilderView = React.lazy(() =>
  import('./components/trainer/TrainerBuilders.tsx').then((m) => ({
    default: m.TrainerDietBuilderView,
  }))
);
const TrainerImportPlanView = React.lazy(() =>
  import('./components/trainer/TrainerBuilders.tsx').then((m) => ({
    default: m.TrainerImportPlanView,
  }))
);
const TrainerImportReviewView = React.lazy(() =>
  import('./components/trainer/TrainerBuilders.tsx').then((m) => ({
    default: m.TrainerImportReviewView,
  }))
);
const TrainerRecipesView = React.lazy(() =>
  import('./components/trainer/TrainerBuilders.tsx').then((m) => ({
    default: m.TrainerRecipesView,
  }))
);
const TrainerTemplatesView = React.lazy(() =>
  import('./components/trainer/TrainerBuilders.tsx').then((m) => ({
    default: m.TrainerTemplatesView,
  }))
);
const TrainerWorkoutBuilderView = React.lazy(() =>
  import('./components/trainer/TrainerBuilders.tsx').then((m) => ({
    default: m.TrainerWorkoutBuilderView,
  }))
);
const TrainerEarningsView = React.lazy(() =>
  import('./components/trainer/TrainerCommsAndOps.tsx').then((m) => ({
    default: m.TrainerEarningsView,
  }))
);
const TrainerInviteClientView = React.lazy(() =>
  import('./components/trainer/TrainerCommsAndOps.tsx').then((m) => ({
    default: m.TrainerInviteClientView,
  }))
);
const TrainerMessagesView = React.lazy(() =>
  import('./components/trainer/TrainerCommsAndOps.tsx').then((m) => ({
    default: m.TrainerMessagesView,
  }))
);
const TrainerSettingsView = React.lazy(() =>
  import('./components/trainer/TrainerCommsAndOps.tsx').then((m) => ({
    default: m.TrainerSettingsView,
  }))
);
const TrainerClientDetailView = React.lazy(() =>
  import('./components/trainer/TrainerDashboardAndClients.tsx').then((m) => ({
    default: m.TrainerClientDetailView,
  }))
);
const TrainerClientsView = React.lazy(() =>
  import('./components/trainer/TrainerDashboardAndClients.tsx').then((m) => ({
    default: m.TrainerClientsView,
  }))
);
const TrainerTodayView = React.lazy(() =>
  import('./components/trainer/TrainerDashboardAndClients.tsx').then((m) => ({
    default: m.TrainerTodayView,
  }))
);
const TrainerCopilotView = React.lazy(() =>
  import('./components/trainer/TrainerCopilotView.tsx').then((m) => ({
    default: m.TrainerCopilotView,
  }))
);
const AdminDashboard = React.lazy(() =>
  import('./components/admin/AdminDashboard.tsx').then((m) => ({ default: m.AdminDashboard }))
);

const ROOT_VIEWS = new Set<AppView>(['client_home', 'trainer_today', 'welcome', 'admin_dashboard']);
const NON_RETURNABLE_VIEWS = new Set<AppView>([
  'auth_account',
  'auth_signin',
  'trainer_auth',
  'auth_reset_password',
  'dpdp_consent',
  'onboarding_results',
  'client_workout_player',
]);

const AppRouter: React.FC = () => {
  const { authLoading, currentView, setCurrentView, profile, quickAddOpen, setQuickAddOpen } = useApp();
  const [weightModalOpen, setWeightModalOpen] = useState(false);
  const [barcodeModalOpen, setBarcodeModalOpen] = useState(false);

  // Native back stack. The app routes with React state, so we keep our own history of views:
  // forward navigation pushes the previous view, hardware back pops it. Reaching a root view
  // (home / welcome) clears the stack so back from there minimizes the app.
  const viewStackRef = useRef<AppView[]>([]);
  const lastViewRef = useRef<AppView>(currentView);
  const poppingRef = useRef(false);

  useEffect(() => {
    const prev = lastViewRef.current;
    lastViewRef.current = currentView;
    if (prev === currentView) return;
    if (poppingRef.current) {
      poppingRef.current = false;
      return;
    }
    if (ROOT_VIEWS.has(currentView)) {
      viewStackRef.current = [];
      return;
    }
    // Do not allow "back" into one-shot auth/consent/recovery screens once the user moved on.
    if (!NON_RETURNABLE_VIEWS.has(prev)) {
      const stack = viewStackRef.current;
      const existing = stack.lastIndexOf(currentView);
      // Returning to a view already on the stack (e.g. via a header back button) rewinds to it.
      if (existing >= 0) stack.length = existing;
      else stack.push(prev);
      if (stack.length > 30) stack.shift();
    }
  }, [currentView]);

  useEffect(() => {
    const handleHardwareBack = (e: Event) => {
      // Let open overlays (sheets / modals) close first.
      if (weightModalOpen) {
        e.preventDefault();
        setWeightModalOpen(false);
        return;
      }
      if (barcodeModalOpen) {
        e.preventDefault();
        setBarcodeModalOpen(false);
        return;
      }
      if (quickAddOpen) {
        e.preventDefault();
        setQuickAddOpen(false);
        return;
      }
      if (ROOT_VIEWS.has(currentView)) return; // minimize
      e.preventDefault();
      const prev = viewStackRef.current.pop();
      poppingRef.current = true;
      if (prev) {
        setCurrentView(prev);
      } else {
        poppingRef.current = false;
        setCurrentView(
          !profile ? 'welcome' : profile.activeMode === 'trainer' ? 'trainer_today' : 'client_home'
        );
      }
    };
    window.addEventListener('calotrix:hardware-back', handleHardwareBack);
    return () => window.removeEventListener('calotrix:hardware-back', handleHardwareBack);
  }, [currentView, profile, setCurrentView, weightModalOpen, barcodeModalOpen, quickAddOpen, setQuickAddOpen]);

  if (authLoading) {
    return (
      <div
        role="status"
        aria-label="Loading Calotrix"
        className="min-h-screen w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex flex-col items-center justify-center gap-4 px-4"
      >
        <CalotrixLogo variant="icon" className="w-16 h-16" />
        <CalotrixLogo variant="lockup" className="h-6" />
        <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
          Preparing your workspace...
        </p>
      </div>
    );
  }

  const renderScreen = () => {
    switch (currentView) {
      case 'welcome':
      case 'onboarding_entry':
      case 'onboarding_goal':
      case 'onboarding_age':
      case 'onboarding_sex':
      case 'onboarding_height':
      case 'onboarding_weight':
      case 'onboarding_body_fat':
      case 'onboarding_activity':
      case 'onboarding_training':
      case 'onboarding_movement':
      case 'onboarding_review':
      case 'onboarding_results':
      case 'onboarding_about_you':
      case 'trainer_invite':
      case 'auth_account':
      case 'auth_signin':
      case 'auth_reset_password':
      case 'trainer_auth':
      case 'role_choice':
      case 'onboarding_your_body':
      case 'onboarding_preferences':
      case 'onboarding_daily_plan':
      case 'connect_trainer':
        return <OnboardingFlow />;
      case 'dpdp_consent':
        return <DpdpConsentView />;
      case 'privacy_policy':
        return <PrivacyPolicyView />;
      case 'terms_of_service':
        return <TermsOfServiceView />;

      case 'client_home':
        return <ClientHome />;
      case 'client_water':
        return <ClientWaterView />;
      case 'client_nutrition':
        return <ClientNutritionView onOpenBarcodeModal={() => setBarcodeModalOpen(true)} />;
      case 'client_food_search':
        return <ClientFoodSearchView onOpenBarcodeModal={() => setBarcodeModalOpen(true)} />;
      case 'client_ai_photo':
        return <ClientAiMealPhotoView onOpenBarcodeModal={() => setBarcodeModalOpen(true)} />;
      case 'client_coach_meals':
        return <ClientCoachMealsView />;
      case 'client_recipe_detail':
        return <ClientRecipeDetailView />;
      case 'client_create_recipe':
        return <ClientCreateRecipeView />;

      case 'client_workout':
        return <ClientWorkoutView />;
      case 'client_workout_player':
        return <ClientWorkoutPlayerView />;
      case 'client_exercise_detail':
        return <ClientExerciseDetailView />;
      case 'client_plan_builder':
        return <ClientPlanBuilderView />;

      case 'client_progress':
        return <ClientProgressView onOpenWeightModal={() => setWeightModalOpen(true)} />;
      case 'client_weekly_checkin':
        return <ClientWeeklyCheckInView />;
      case 'client_coach_chat':
        return <ClientCoachChatView />;
      case 'client_ai_assistant':
        return <ClientAiAssistantView />;
      case 'client_settings':
        return <ClientSettingsView />;
      case 'client_paywall':
        return <ClientPaywallView />;

      case 'trainer_today':
        return <TrainerTodayView />;
      case 'trainer_clients':
        return <TrainerClientsView />;
      case 'trainer_client_detail':
        return <TrainerClientDetailView />;
      case 'trainer_copilot':
        return <TrainerCopilotView />;
      case 'trainer_workout_builder':
        return <TrainerWorkoutBuilderView />;
      case 'trainer_diet_builder':
        return <TrainerDietBuilderView />;
      case 'trainer_templates':
        return <TrainerTemplatesView />;
      case 'trainer_recipes':
        return <TrainerRecipesView />;
      case 'trainer_import_plan':
        return <TrainerImportPlanView />;
      case 'trainer_import_review':
        return <TrainerImportReviewView />;
      case 'trainer_messages':
        return <TrainerMessagesView />;
      case 'trainer_earnings':
        return <TrainerEarningsView />;
      case 'trainer_invite_client':
        return <TrainerInviteClientView />;
      case 'trainer_settings':
        return <TrainerSettingsView />;
      case 'admin_dashboard':
        return <AdminDashboard />;
      default:
        return <OnboardingFlow />;
    }
  };

  const isOnboardingScreen = [
    'welcome',
    'onboarding_entry',
    'onboarding_goal',
    'onboarding_age',
    'onboarding_sex',
    'onboarding_height',
    'onboarding_weight',
    'onboarding_body_fat',
    'onboarding_activity',
    'onboarding_training',
    'onboarding_movement',
    'onboarding_review',
    'onboarding_results',
    'onboarding_about_you',
    'onboarding_your_body',
    'onboarding_preferences',
    'onboarding_daily_plan',
    'trainer_invite',
    'auth_account',
    'auth_signin',
    'auth_reset_password',
    'trainer_auth',
  ].includes(currentView);

  return (
    <div
      className={`${
        isOnboardingScreen ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh] safe-top'
      } w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text font-body`}
    >
      <OfflineIndicator />
      <ToastBanner />
      {currentView !== 'admin_dashboard' && !isOnboardingScreen && <PWAInstallBanner />}
      <Suspense fallback={<PageLoadingSkeleton label="Loading screen..." />}>
        {renderScreen()}
      </Suspense>
      <QuickAddSheet
        onOpenWeightModal={() => setWeightModalOpen(true)}
        onOpenBarcodeModal={() => setBarcodeModalOpen(true)}
      />
      <LogWeightModal open={weightModalOpen} onClose={() => setWeightModalOpen(false)} />
      <BarcodeScannerModal open={barcodeModalOpen} onClose={() => setBarcodeModalOpen(false)} />
    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <AppProvider>
        <AppRouter />
      </AppProvider>
    </AppErrorBoundary>
  );
}
