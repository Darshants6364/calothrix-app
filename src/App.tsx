/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AppErrorBoundary, AppProvider, useApp } from './context/AppContext.tsx';
import { ClientHome } from './components/client/ClientHome.tsx';
import { ClientWaterView } from './components/client/WaterView.tsx';
import {
  ClientAiMealPhotoView,
  ClientCoachMealsView,
  ClientCreateRecipeView,
  ClientFoodSearchView,
  ClientNutritionView,
  ClientRecipeDetailView,
} from './components/client/NutritionViews.tsx';
import {
  ClientCoachChatView,
  ClientPaywallView,
  ClientProgressView,
  ClientSettingsView,
  ClientWeeklyCheckInView,
} from './components/client/ProgressAndProfileViews.tsx';
import {
  ClientExerciseDetailView,
  ClientPlanBuilderView,
  ClientWorkoutPlayerView,
  ClientWorkoutView,
} from './components/client/WorkoutViews.tsx';
import { OnboardingFlow } from './components/onboarding/OnboardingFlow.tsx';
import {
  BarcodeScannerModal,
  CalotrixLogo,
  LogWeightModal,
  QuickAddSheet,
  ToastBanner,
} from './components/shared/CommonUI.tsx';
import {
  DpdpConsentView,
  PrivacyPolicyView,
  TermsOfServiceView,
} from './components/shared/LegalViews.tsx';
import {
  TrainerDietBuilderView,
  TrainerImportPlanView,
  TrainerImportReviewView,
  TrainerRecipesView,
  TrainerTemplatesView,
  TrainerWorkoutBuilderView,
} from './components/trainer/TrainerBuilders.tsx';
import {
  TrainerEarningsView,
  TrainerInviteClientView,
  TrainerMessagesView,
  TrainerSettingsView,
} from './components/trainer/TrainerCommsAndOps.tsx';
import {
  TrainerClientDetailView,
  TrainerClientsView,
  TrainerTodayView,
} from './components/trainer/TrainerDashboardAndClients.tsx';
import { AdminDashboard } from './components/admin/AdminDashboard.tsx';
import { OfflineIndicator, PWAInstallBanner } from './components/shared/PWAComponents.tsx';

const AppRouter: React.FC = () => {
  const { authLoading, currentView, setCurrentView, profile } = useApp();
  const [weightModalOpen, setWeightModalOpen] = useState(false);
  const [barcodeModalOpen, setBarcodeModalOpen] = useState(false);

  useEffect(() => {
    const handleHardwareBack = (e: Event) => {
      if (currentView !== 'client_home' && currentView !== 'trainer_today' && currentView !== 'welcome') {
        e.preventDefault();
        setCurrentView(profile?.activeMode === 'trainer' ? 'trainer_today' : 'client_home');
      }
    };
    window.addEventListener('calotrix:hardware-back', handleHardwareBack);
    return () => window.removeEventListener('calotrix:hardware-back', handleHardwareBack);
  }, [currentView, profile?.activeMode, setCurrentView]);

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex flex-col items-center justify-center gap-4">
        <CalotrixLogo variant="icon" className="w-16 h-16 animate-pulse" />
        <CalotrixLogo variant="lockup" className="h-6" />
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
      {renderScreen()}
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
