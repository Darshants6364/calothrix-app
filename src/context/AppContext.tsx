import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ConfirmationResult,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  RecaptchaVerifier,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  appleAuthProvider,
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase.ts';
import { captureError, identifyUser, resetAnalyticsUser, trackEvent } from '../lib/analytics.ts';
import {
  AiGeneratedWorkoutPlan,
  AppearanceMode,
  AppNotification,
  AppView,
  ChatThread,
  CommissionEntry,
  DailyAdherence,
  DEFAULT_MEAL_SLOTS,
  DEFAULT_NOTIFICATION_PREFS,
  DietPlan,
  ExerciseDef,
  FoodItem,
  MealLog,
  MealSlotConfig,
  NotificationCategory,
  PendingInvite,
  ProgressLog,
  Recipe,
  SavedMeal,
  TrainerLink,
  TrainerNote,
  UserPrivateInfo,
  UserProfile,
  WaterLog,
  WeeklyCheckIn,
  WorkoutPlan,
  WorkoutSession,
} from '../types/calotrix.ts';
import {
  acceptDpdpConsent,
  acceptInvitation,
  checkIsAdmin,
  createNotification,
  createProgressLog,
  createUserDocumentsWithConsent,
  deleteAllUserAccountData,
  fetchUserDocuments,
  publishTrainerCode,
  saveWorkoutPlan,
  saveWorkoutSession,
  updateUserProfile,
} from '../services/firestoreService.ts';
import { generateWorkoutPlanWithAI } from '../services/aiService.ts';
import { clearWorkoutDraft, flushPendingWorkouts } from '../services/offlineWorkoutStore.ts';
import { EXERCISE_LIBRARY, SYSTEM_RECIPES, VERIFIED_INDIAN_FOODS } from '../data/catalog.ts';
import { DEFAULT_TIMEZONE, todayDateIso } from '../utils/image.ts';
import { CALCULATION_VERSION, calculateNutritionPlan } from '../utils/nutritionCalculator.ts';
import {
  clearOnboardingDraft,
  loadOnboardingDraft,
  OnboardingDraft,
  saveOnboardingDraft,
} from '../utils/onboardingStorage.ts';
import {
  buildWorkoutProgressSnapshot,
  deriveDefaultTrainingPlace,
  getWeeklyWorkoutPlanStatus,
} from '../utils/workoutProgress.ts';

interface ToastState {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  undoAction?: () => Promise<void> | void;
}

interface AppContextValue {
  firebaseUser: User | null;
  authLoading: boolean;
  emailVerificationPending: boolean;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  isAdmin: boolean;
  currentView: AppView;
  setCurrentView: (view: AppView) => void;
  openLegalView: (view: 'privacy_policy' | 'terms_of_service', returnTo?: AppView) => void;
  closeLegalView: () => void;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  selectedMealSlot: string;
  setSelectedMealSlot: (slot: string) => void;
  mealSwapContext: { slot: string; plannedFood: string } | null;
  setMealSwapContext: (ctx: { slot: string; plannedFood: string } | null) => void;
  selectedRecipe: Recipe | null;
  setSelectedRecipe: (r: Recipe | null) => void;
  selectedExercise: ExerciseDef | null;
  setSelectedExercise: (e: ExerciseDef | null) => void;
  activeWorkoutPlan: WorkoutPlan | null;
  selectedPlanDayIndex: number;
  setSelectedPlanDayIndex: (idx: number) => void;
  autoGeneratingWorkoutPlan: boolean;
  lastAiGeneratedWorkoutPlan: AiGeneratedWorkoutPlan | null;
  lastWeeklyCheckResult: {
    weekKey: string;
    action: 'update' | 'continue';
    note: string;
    weekNumber: number;
  } | null;
  generateAndActivateWeeklyAiPlan: (options?: {
    forceNextWeek?: boolean;
    silent?: boolean;
    checkMode?: 'initial' | 'sunday_check' | 'manual_refresh';
  }) => Promise<AiGeneratedWorkoutPlan | null>;
  selectedClientLink: TrainerLink | null;
  setSelectedClientLink: (link: TrainerLink | null) => void;
  importedDraftText: string;
  setImportedDraftText: (txt: string) => void;
  importedPlanDraft: import('../types/calotrix.ts').AiImportedPlanDraft | null;
  setImportedPlanDraft: (d: import('../types/calotrix.ts').AiImportedPlanDraft | null) => void;
  quickAddOpen: boolean;
  setQuickAddOpen: (open: boolean) => void;
  toast: ToastState | null;
  showToast: (message: string, tone?: 'info' | 'success' | 'error', undoAction?: () => Promise<void> | void) => void;
  dismissToast: () => void;
  preAuthConsentAccepted: boolean;
  setPreAuthConsentAccepted: (accepted: boolean) => void;
  signInWithGoogle: () => Promise<void>;
  signInWithApple: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendEmailVerification: () => Promise<void>;
  reloadFirebaseUser: () => Promise<void>;
  startPhoneOtp: (phoneE164: string, containerId: string) => Promise<void>;
  confirmPhoneOtp: (code: string) => Promise<void>;
  acceptConsent: () => Promise<void>;
  signOutUser: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  setAppearance: (mode: AppearanceMode) => Promise<void>;
  switchWorkspaceMode: (mode: 'client' | 'trainer') => Promise<void>;

  // Real-time Collections
  mealLogs: MealLog[];
  savedMeals: SavedMeal[];
  mealSlotConfigs: MealSlotConfig[];
  waterLogs: WaterLog[];
  customFoods: FoodItem[];
  allFoods: FoodItem[];
  allExercises: ExerciseDef[];
  recipes: Recipe[];
  bookmarkedRecipeIds: string[];
  workoutPlans: WorkoutPlan[];
  dietPlans: DietPlan[];
  workoutSessions: WorkoutSession[];
  progressLogs: ProgressLog[];
  weeklyCheckIns: WeeklyCheckIn[];
  dailyAdherenceLogs: DailyAdherence[];
  clientLinks: TrainerLink[];
  trainerClientLinks: TrainerLink[];
  trainerNotes: TrainerNote[];
  chatThreads: ChatThread[];
  pendingInvites: PendingInvite[];
  commissionEntries: CommissionEntry[];
  trainerSharedMeals: MealLog[];
  trainerSharedWorkouts: WorkoutSession[];
  trainerSharedProgress: ProgressLog[];
  trainerSharedCheckIns: WeeklyCheckIn[];
  trainerSharedAdherence: DailyAdherence[];
  notifications: AppNotification[];
  unreadNotificationCount: number;
  pendingCoachParam: string;
  pendingInviteId: string;
  clearPendingInviteContext: () => void;
  onboardingDraft: OnboardingDraft;
  updateOnboardingDraft: (patch: Partial<OnboardingDraft>) => void;
  resetOnboardingDraft: () => void;
  completeSelfOnboarding: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col gap-4">
            <h1 className="font-headline text-headline-lg">Something went wrong</h1>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
              {this.state.message || 'An unexpected application error occurred.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-body-md"
            >
              Reload Calotrix
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [emailVerificationPending, setEmailVerificationPending] = useState(false);
  const [verifiedTick, setVerifiedTick] = useState(0);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [onboardingDraft, setOnboardingDraft] = useState<OnboardingDraft>(() => loadOnboardingDraft());
  const updateOnboardingDraft = (patch: Partial<OnboardingDraft>) => {
    setOnboardingDraft(saveOnboardingDraft(patch));
  };
  const resetOnboardingDraft = () => {
    clearOnboardingDraft();
    setOnboardingDraft(loadOnboardingDraft());
  };

  const [pendingCoachParam, setPendingCoachParam] = useState<string>(() => {
    try {
      if (typeof window === 'undefined') return '';
      const sp = new URLSearchParams(window.location.search);
      return (sp.get('coach') || '').trim().toUpperCase();
    } catch {
      return '';
    }
  });
  const [pendingInviteId, setPendingInviteId] = useState<string>(() => {
    try {
      if (typeof window === 'undefined') return '';
      const sp = new URLSearchParams(window.location.search);
      return (sp.get('invite') || '').trim();
    } catch {
      return '';
    }
  });

  const [currentView, setCurrentView] = useState<AppView>(() => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      return 'admin_dashboard';
    }
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('invite') || sp.get('coach')) {
        return 'trainer_invite';
      }
    }
    return 'welcome';
  });
  const [legalReturnView, setLegalReturnView] = useState<AppView>('welcome');
  const [selectedDate, setSelectedDate] = useState<string>(todayDateIso(DEFAULT_TIMEZONE));
  const [selectedMealSlot, setSelectedMealSlot] = useState<string>('lunch');
  const [mealSwapContext, setMealSwapContext] = useState<{ slot: string; plannedFood: string } | null>(null);
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [selectedExercise, setSelectedExercise] = useState<ExerciseDef | null>(EXERCISE_LIBRARY[0]);
  const [selectedPlanDayIndex, setSelectedPlanDayIndex] = useState<number>(0);
  const [selectedClientLink, setSelectedClientLink] = useState<TrainerLink | null>(null);
  const [importedDraftText, setImportedDraftText] = useState('');
  const [importedPlanDraft, setImportedPlanDraft] =
    useState<import('../types/calotrix.ts').AiImportedPlanDraft | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [preAuthConsentAccepted, setPreAuthConsentAcceptedState] = useState<boolean>(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('calotrix_preauth_consent') === '1';
    } catch {
      return false;
    }
  });
  const phoneConfirmRef = useRef<ConfirmationResult | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  const setPreAuthConsentAccepted = (accepted: boolean) => {
    setPreAuthConsentAcceptedState(accepted);
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (accepted) sessionStorage.setItem('calotrix_preauth_consent', '1');
        else sessionStorage.removeItem('calotrix_preauth_consent');
      }
    } catch {
      // Ignore storage error
    }
  };

  const [mealLogs, setMealLogs] = useState<MealLog[]>([]);
  const [savedMeals, setSavedMeals] = useState<SavedMeal[]>([]);
  const [waterLogs, setWaterLogs] = useState<WaterLog[]>([]);
  const [customFoods, setCustomFoods] = useState<FoodItem[]>([]);
  const [firestoreSystemFoods, setFirestoreSystemFoods] = useState<FoodItem[]>([]);
  const [firestoreSystemExercises, setFirestoreSystemExercises] = useState<ExerciseDef[]>([]);
  const [userRecipes, setUserRecipes] = useState<Recipe[]>([]);
  const [bookmarkedRecipeIds, setBookmarkedRecipeIds] = useState<string[]>([]);
  const [workoutPlans, setWorkoutPlans] = useState<WorkoutPlan[]>([]);
  const [dietPlans, setDietPlans] = useState<DietPlan[]>([]);
  const [workoutSessions, setWorkoutSessions] = useState<WorkoutSession[]>([]);
  const [progressLogs, setProgressLogs] = useState<ProgressLog[]>([]);
  const [weeklyCheckIns, setWeeklyCheckIns] = useState<WeeklyCheckIn[]>([]);
  const [dailyAdherenceLogs, setDailyAdherenceLogs] = useState<DailyAdherence[]>([]);
  const [clientLinks, setClientLinks] = useState<TrainerLink[]>([]);
  const [trainerClientLinks, setTrainerClientLinks] = useState<TrainerLink[]>([]);
  const [trainerNotes, setTrainerNotes] = useState<TrainerNote[]>([]);
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [commissionEntries, setCommissionEntries] = useState<CommissionEntry[]>([]);
  const [trainerSharedMeals, setTrainerSharedMeals] = useState<MealLog[]>([]);
  const [trainerSharedWorkouts, setTrainerSharedWorkouts] = useState<WorkoutSession[]>([]);
  const [trainerSharedProgress, setTrainerSharedProgress] = useState<ProgressLog[]>([]);
  const [trainerSharedCheckIns, setTrainerSharedCheckIns] = useState<WeeklyCheckIn[]>([]);
  const [trainerSharedAdherence, setTrainerSharedAdherence] = useState<DailyAdherence[]>([]);
  const [rawNotifications, setRawNotifications] = useState<AppNotification[]>([]);
  const [ownWorkoutPlansLoaded, setOwnWorkoutPlansLoaded] = useState(false);
  const [autoGeneratingWorkoutPlan, setAutoGeneratingWorkoutPlan] = useState(false);
  const [lastAiGeneratedWorkoutPlan, setLastAiGeneratedWorkoutPlan] =
    useState<AiGeneratedWorkoutPlan | null>(null);
  const [lastWeeklyCheckResult, setLastWeeklyCheckResult] = useState<{
    weekKey: string;
    action: 'update' | 'continue';
    note: string;
    weekNumber: number;
  } | null>(null);
  const weeklyPlanInFlightRef = useRef<Promise<AiGeneratedWorkoutPlan | null> | null>(null);
  const autoTriggeredWeekRef = useRef<string>('');

  // Invite link params initialized before auth bootstrap
  const clearPendingInviteContext = () => {
    setPendingCoachParam('');
    setPendingInviteId('');
    try {
      if (typeof window !== 'undefined' && window.location.search) {
        const url = new URL(window.location.href);
        url.searchParams.delete('coach');
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history errors
    }
  };

  const showToast = (
    message: string,
    tone: 'info' | 'success' | 'error' = 'info',
    undoAction?: () => Promise<void> | void
  ) => {
    const id = `${Date.now()}`;
    setToast({ id, message, tone, undoAction });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, undoAction ? 5500 : 3500);
  };

  const dismissToast = () => setToast(null);

  // Sync theme to document root
  useEffect(() => {
    const mode = profile?.appearance || 'dark';
    const root = document.documentElement;
    if (mode === 'light') {
      root.classList.remove('dark');
    } else if (mode === 'dark') {
      root.classList.add('dark');
    } else {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      root.classList.toggle('dark', prefersDark);
    }
  }, [profile?.appearance]);

  const openLegalView = (view: 'privacy_policy' | 'terms_of_service', returnTo?: AppView) => {
    setLegalReturnView(returnTo || currentView);
    setCurrentView(view);
  };

  const closeLegalView = () => {
    setCurrentView(legalReturnView || (firebaseUser ? 'client_settings' : 'welcome'));
  };

  const isAdminPathRequested = (): boolean =>
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');

  const routeAfterProfileLoad = (p: UserProfile, adminFlag = isAdmin) => {
    if (isAdminPathRequested()) {
      setCurrentView('admin_dashboard');
    } else if (!p.dpdpConsentAt) {
      setCurrentView('dpdp_consent');
    } else if (!p.onboardingCompleted) {
      setCurrentView('onboarding_entry');
    } else if (pendingInviteId || pendingCoachParam) {
      setCurrentView('connect_trainer');
    } else if (p.activeMode === 'trainer') {
      setCurrentView('trainer_today');
    } else if (adminFlag && window.location.pathname === '/admin') {
      setCurrentView('admin_dashboard');
    } else {
      setCurrentView('client_home');
    }
  };

  const applyPendingOnboardingDraft = async (
    user: User,
    currentProfile: UserProfile,
    adminStatus: boolean
  ): Promise<boolean> => {
    const draft = loadOnboardingDraft();

    // Case 1: Trainer Sign In / Sign Up link
    if (draft.trainerAuthIntent) {
      if (!currentProfile.onboardingCompleted || currentProfile.role !== 'trainer') {
        const code =
          currentProfile.referralCode ||
          `${(currentProfile.displayName || 'COACH').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)}-${user.uid.slice(0, 4).toUpperCase()}`;
        await updateUserProfile(user.uid, {
          role: 'trainer',
          activeMode: 'trainer',
          referralCode: code,
          onboardingSource: 'trainer_self',
          onboardingCompleted: true,
        });
        await publishTrainerCode({
          code,
          trainerUid: user.uid,
          trainerName: currentProfile.displayName || user.displayName || 'Coach',
          trainerPhotoUrl: currentProfile.photoUrl || user.photoURL || '',
        }).catch(() => {});
        trackEvent('onboarding_complete', { role: 'trainer', source: 'trainer_self' });
      } else if (currentProfile.activeMode !== 'trainer') {
        await updateUserProfile(user.uid, { activeMode: 'trainer' }).catch(() => {});
      }
      resetOnboardingDraft();
      const refreshed = await fetchUserDocuments(user.uid).catch(() => null);
      if (refreshed?.profile) setProfile(refreshed.profile);
      setCurrentView('trainer_today');
      return true;
    }

    // Case 2: Trainer-Assigned Client Path (validated invite before account creation)
    if (draft.entryPath === 'trainer' && draft.validatedInvite?.valid && !currentProfile.onboardingCompleted) {
      try {
        const idToken = await user.getIdToken().catch(() => undefined);
        await acceptInvitation({
          idToken,
          clientUid: user.uid,
          clientName: currentProfile.displayName || user.displayName || 'Calotrix Client',
          clientGoal: currentProfile.goal || 'General fitness',
          code: draft.validatedInvite.referralCode,
          inviteId: draft.validatedInvite.inviteId,
          sharing: draft.trainerSharing,
        });
        clearPendingInviteContext();
        resetOnboardingDraft();
        trackEvent('onboarding_complete', { role: 'client', source: 'trainer_assigned' });
        const refreshed = await fetchUserDocuments(user.uid).catch(() => null);
        if (refreshed?.profile) setProfile(refreshed.profile);
        setCurrentView('client_home');
        showToast(`Connected with ${draft.validatedInvite.trainerName}!`, 'success');
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not accept trainer invitation.';
        showToast(message, 'error');
        updateOnboardingDraft({ validatedInvite: null });
        setCurrentView('trainer_invite');
        return true;
      }
    }

    // Case 3: Self Individual Path (completed onboarding before account creation)
    if (
      draft.entryPath === 'self' &&
      (draft.calculatedPlan !== null || draft.currentStep === 'auth_account' || draft.currentStep === 'onboarding_results') &&
      (!currentProfile.onboardingCompleted || draft.currentStep === 'auth_account')
    ) {
      const plan =
        (draft.calculatedPlan?.calculationVersion === CALCULATION_VERSION
          ? draft.calculatedPlan
          : null) ||
        calculateNutritionPlan({
          ageYears: draft.ageYears,
          sex: draft.sex,
          heightCm: draft.heightCm,
          weightKg: draft.weightKg,
          bodyFatPct: draft.bodyFatPct,
          goal: draft.goal,
          progressRate: draft.progressRate,
          activityLevel: draft.activityLevel,
          dailyStepsAvg: draft.dailyStepsAvg,
          workoutsPerWeek: draft.workoutsPerWeek,
          workoutDurationMin: draft.workoutDurationMin,
          trainingType: draft.trainingType,
        });

      const minAllowedCalories = plan.isUnderweight
        ? Math.max(plan.calorieFloorApplied, Math.round(plan.tdee / 10) * 10)
        : plan.calorieFloorApplied;
      const calTarget = Math.max(
        minAllowedCalories,
        Math.round(draft.customTargets?.calorieTarget ?? plan.calorieTarget)
      );
      const proTarget = Math.max(30, Math.round(draft.customTargets?.proteinTarget ?? plan.proteinTarget));
      const carbsTarget = Math.max(30, Math.round(draft.customTargets?.carbsTarget ?? plan.carbsTarget));
      const fatTarget = Math.max(20, Math.round(draft.customTargets?.fatTarget ?? plan.fatTarget));
      const birthYear = Math.max(1920, Math.min(2020, new Date().getFullYear() - Math.round(draft.ageYears)));

      await updateUserProfile(user.uid, {
        role: currentProfile.role === 'trainer' ? 'trainer' : 'client',
        activeMode: 'client',
        onboardingCompleted: true,
        onboardingSource: 'self_individual',
        goal: draft.goal,
        progressRate: draft.progressRate,
        activityLevel: draft.activityLevel,
        trainingType: draft.trainingType,
        workoutDurationMin: draft.workoutDurationMin,
        ...(draft.dailyStepsAvg ? { dailyStepsAvg: draft.dailyStepsAvg } : {}),
        ...(draft.bodyFatPct ? { bodyFatPct: draft.bodyFatPct } : {}),
        units: draft.units,
        birthYear,
        sex: draft.sex,
        weightKg: draft.weightKg,
        heightCm: draft.heightCm,
        trainingDaysPerWeek: draft.workoutsPerWeek,
        bmr: plan.bmr,
        tdee: plan.tdee,
        calorieTarget: calTarget,
        proteinTarget: proTarget,
        carbsTarget,
        fatTarget,
        fiberTargetG: plan.fiberTargetG,
        waterGoalMl: plan.waterGoalMl,
        coachAlerts: draft.fitnessDataConsent,
        calculationVersion: plan.calculationVersion,
      });

      await createProgressLog({
        userId: user.uid,
        logDate: todayDateIso(),
        weightKg: draft.weightKg,
      }).catch(() => {});

      trackEvent('onboarding_complete', {
        role: 'client',
        source: 'self_individual',
        goal: draft.goal,
      });
      autoTriggeredWeekRef.current = '';
      resetOnboardingDraft();
      const refreshed = await fetchUserDocuments(user.uid).catch(() => null);
      if (refreshed?.profile) setProfile(refreshed.profile);
      setCurrentView('client_home');
      showToast('Your personalized CALOTHRIX plan is live!', 'success');
      return true;
    }

    // Existing completed user signing back in: clear stale pre-auth onboarding draft
    if (currentProfile.onboardingCompleted) {
      resetOnboardingDraft();
      routeAfterProfileLoad(currentProfile, adminStatus);
      return true;
    }

    return false;
  };

  const completeSelfOnboarding = async () => {
    if (!firebaseUser || !profile) return;
    const syncedDraft = saveOnboardingDraft({
      entryPath: 'self',
      currentStep: 'auth_account',
    });
    setOnboardingDraft(syncedDraft);
    await applyPendingOnboardingDraft(firebaseUser, profile, isAdmin);
  };

  const isUnverifiedEmailUser = (user: User | null): boolean =>
    Boolean(user && user.providerData.some((p) => p.providerId === 'password') && !user.emailVerified);

  const bootstrapAuthenticatedUser = async (user: User) => {
    const [existing, adminStatus] = await Promise.all([
      fetchUserDocuments(user.uid),
      checkIsAdmin(user.uid),
    ]);
    setIsAdmin(adminStatus);
    const consentInSession =
      preAuthConsentAccepted ||
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('calotrix_preauth_consent') === '1');

    if (existing.profile && existing.profile.dpdpConsentAt) {
      setProfile(existing.profile);
      setPrivateInfo(existing.privateInfo);
      identifyUser(user.uid, { role: existing.profile.role });
      const handled = await applyPendingOnboardingDraft(user, existing.profile, adminStatus);
      if (!handled) {
        routeAfterProfileLoad(existing.profile, adminStatus);
      }
      return;
    }

    if (consentInSession) {
      const created = await createUserDocumentsWithConsent({
        uid: user.uid,
        email: user.email || user.phoneNumber || 'user@calotrix.app',
        displayName: user.displayName || user.email?.split('@')[0] || user.phoneNumber || 'Calotrix User',
        photoUrl: user.photoURL || '',
      });
      setProfile(created.profile);
      setPrivateInfo(created.privateInfo);
      identifyUser(user.uid, { role: created.profile.role });
      if (!existing.profile) {
        trackEvent('signup', {
          provider: user.providerData?.[0]?.providerId || 'unknown',
        });
      }
      const handled = await applyPendingOnboardingDraft(user, created.profile, adminStatus);
      if (!handled) {
        routeAfterProfileLoad(created.profile, adminStatus);
      }
      return;
    }

    // Do NOT create users/{uid} or users/{uid}/private/pii until consent is accepted
    setProfile(existing.profile);
    setPrivateInfo(existing.privateInfo);
    if (isAdminPathRequested()) {
      setCurrentView('admin_dashboard');
    } else {
      setCurrentView('dpdp_consent');
    }
  };

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setEmailVerificationPending(false);
        setProfile(null);
        setPrivateInfo(null);
        setIsAdmin(false);
        setMealLogs([]);
        setSavedMeals([]);
        setWaterLogs([]);
        setCustomFoods([]);
        setFirestoreSystemFoods([]);
        setFirestoreSystemExercises([]);
        setUserRecipes([]);
        setBookmarkedRecipeIds([]);
        setWorkoutPlans([]);
        setDietPlans([]);
        setWorkoutSessions([]);
        setProgressLogs([]);
        setWeeklyCheckIns([]);
        setDailyAdherenceLogs([]);
        setClientLinks([]);
        setTrainerClientLinks([]);
        setTrainerNotes([]);
        setChatThreads([]);
        setPendingInvites([]);
        setCommissionEntries([]);
        setTrainerSharedMeals([]);
        setTrainerSharedWorkouts([]);
        setTrainerSharedProgress([]);
        setTrainerSharedCheckIns([]);
        setTrainerSharedAdherence([]);
        setRawNotifications([]);
        setOwnWorkoutPlansLoaded(false);
        setLastAiGeneratedWorkoutPlan(null);
        setLastWeeklyCheckResult(null);
        autoTriggeredWeekRef.current = '';
        resetAnalyticsUser();
        const hasInviteParams =
          typeof window !== 'undefined' &&
          (window.location.search.includes('invite=') || window.location.search.includes('coach='));
        setCurrentView(
          isAdminPathRequested()
            ? 'admin_dashboard'
            : hasInviteParams
              ? 'trainer_invite'
              : 'welcome'
        );
        setAuthLoading(false);
        return;
      }

      if (isUnverifiedEmailUser(user)) {
        setEmailVerificationPending(true);
        setProfile(null);
        setPrivateInfo(null);
        const draft = loadOnboardingDraft();
        setCurrentView(draft.trainerAuthIntent ? 'trainer_auth' : 'auth_account');
        setAuthLoading(false);
        return;
      }

      setEmailVerificationPending(false);
      try {
        await bootstrapAuthenticatedUser(user);
      } catch (err) {
        console.error(err);
        captureError(err, { scope: 'auth_bootstrap' });
        showToast('Could not load your profile. Please refresh.', 'error');
      } finally {
        setAuthLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // Sync queued offline workouts when verified & online
  useEffect(() => {
    if (!firebaseUser || emailVerificationPending) return;
    const uid = firebaseUser.uid;
    const tryFlush = () => {
      flushPendingWorkouts(uid, saveWorkoutSession)
        .then((synced) => {
          if (synced > 0) {
            showToast(`Synced ${synced} offline workout${synced > 1 ? 's' : ''}`, 'success');
          }
        })
        .catch(() => {});
    };
    tryFlush();
    window.addEventListener('online', tryFlush);
    return () => window.removeEventListener('online', tryFlush);
  }, [firebaseUser, emailVerificationPending, verifiedTick]);

  // Attach Firestore real-time listeners ONLY when authenticated, verified, AND DPDP consent accepted
  useEffect(() => {
    if (!firebaseUser || emailVerificationPending || !profile?.dpdpConsentAt) return;
    const uid = firebaseUser.uid;
    const bySecDesc = (a: { createdAt?: unknown }, b: { createdAt?: unknown }) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    };

    const unsubs = [
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            setProfile(snap.data() as UserProfile);
          }
        },
        (e) => handleFirestoreError(e, OperationType.GET, `users/${uid}`)
      ),
      onSnapshot(
        doc(db, 'users', uid, 'private', 'pii'),
        (snap) => {
          if (snap.exists()) {
            setPrivateInfo(snap.data() as UserPrivateInfo);
          }
        },
        (e) => handleFirestoreError(e, OperationType.GET, `users/${uid}/private/pii`)
      ),
      onSnapshot(
        query(collection(db, 'mealLogs'), where('userId', '==', uid)),
        (snap) =>
          setMealLogs(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MealLog, 'id'>) })).sort(bySecDesc)
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'mealLogs')
      ),
      onSnapshot(
        query(collection(db, 'savedMeals'), where('userId', '==', uid)),
        (snap) =>
          setSavedMeals(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedMeal, 'id'>) })).sort(bySecDesc)
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'savedMeals')
      ),
      onSnapshot(
        query(collection(db, 'waterLogs'), where('userId', '==', uid)),
        (snap) => setWaterLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WaterLog, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'waterLogs')
      ),
      onSnapshot(
        query(collection(db, 'foods'), where('ownerId', '==', uid)),
        (snap) => setCustomFoods(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FoodItem, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'foods')
      ),
      onSnapshot(
        query(collection(db, 'foods'), where('ownerId', '==', 'system')),
        (snap) => setFirestoreSystemFoods(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FoodItem, 'id'>) }))),
        () => {}
      ),
      onSnapshot(
        query(collection(db, 'exercises'), where('ownerId', '==', 'system')),
        (snap) => setFirestoreSystemExercises(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExerciseDef, 'id'>) }))),
        () => {}
      ),
      onSnapshot(
        query(collection(db, 'recipes'), where('ownerId', '==', uid)),
        (snap) => setUserRecipes(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Recipe, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'recipes')
      ),
      onSnapshot(
        query(collection(db, 'recipeBookmarks'), where('userId', '==', uid)),
        (snap) => setBookmarkedRecipeIds(snap.docs.map((d) => String(d.data().recipeId))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'recipeBookmarks')
      ),
      onSnapshot(
        query(collection(db, 'workoutPlans'), where('ownerId', '==', uid)),
        (snap) => {
          const own = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkoutPlan, 'id'>) }));
          setWorkoutPlans((prev) => {
            const byId = new Map(prev.filter((p) => p.clientId === uid).map((p) => [p.id, p]));
            own.forEach((p) => byId.set(p.id, p));
            return Array.from(byId.values());
          });
          setOwnWorkoutPlansLoaded(true);
        },
        (e) => handleFirestoreError(e, OperationType.LIST, 'workoutPlans')
      ),
      onSnapshot(
        query(collection(db, 'workoutPlans'), where('clientId', '==', uid)),
        (snap) => {
          const assigned = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkoutPlan, 'id'>) }));
          setWorkoutPlans((prev) => {
            const byId = new Map(prev.filter((p) => p.ownerId === uid).map((p) => [p.id, p]));
            assigned.forEach((p) => byId.set(p.id, p));
            return Array.from(byId.values());
          });
        },
        (e) => handleFirestoreError(e, OperationType.LIST, 'workoutPlans')
      ),
      onSnapshot(
        query(collection(db, 'dietPlans'), where('ownerId', '==', uid)),
        (snap) => {
          const own = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DietPlan, 'id'>) }));
          setDietPlans((prev) => {
            const byId = new Map(prev.filter((p) => p.clientId === uid).map((p) => [p.id, p]));
            own.forEach((p) => byId.set(p.id, p));
            return Array.from(byId.values());
          });
        },
        (e) => handleFirestoreError(e, OperationType.LIST, 'dietPlans')
      ),
      onSnapshot(
        query(collection(db, 'dietPlans'), where('clientId', '==', uid)),
        (snap) => {
          const assigned = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DietPlan, 'id'>) }));
          setDietPlans((prev) => {
            const byId = new Map(prev.filter((p) => p.ownerId === uid).map((p) => [p.id, p]));
            assigned.forEach((p) => byId.set(p.id, p));
            return Array.from(byId.values());
          });
        },
        (e) => handleFirestoreError(e, OperationType.LIST, 'dietPlans')
      ),
      onSnapshot(
        query(collection(db, 'workoutSessions'), where('userId', '==', uid)),
        (snap) =>
          setWorkoutSessions(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkoutSession, 'id'>) })).sort(bySecDesc)
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'workoutSessions')
      ),
      onSnapshot(
        query(collection(db, 'progressLogs'), where('userId', '==', uid)),
        (snap) =>
          setProgressLogs(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ProgressLog, 'id'>) }))
              .sort((a, b) => a.logDate.localeCompare(b.logDate))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'progressLogs')
      ),
      onSnapshot(
        query(collection(db, 'weeklyCheckIns'), where('userId', '==', uid)),
        (snap) =>
          setWeeklyCheckIns(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyCheckIn, 'id'>) })).sort(bySecDesc)
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'weeklyCheckIns')
      ),
      onSnapshot(
        query(collection(db, 'trainerLinks'), where('clientId', '==', uid)),
        (snap) => setClientLinks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrainerLink, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'trainerLinks')
      ),
      onSnapshot(
        query(collection(db, 'trainerLinks'), where('trainerId', '==', uid)),
        (snap) => setTrainerClientLinks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrainerLink, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'trainerLinks')
      ),
      onSnapshot(
        query(collection(db, 'trainerNotes'), where('trainerId', '==', uid)),
        (snap) =>
          setTrainerNotes(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrainerNote, 'id'>) })).sort(bySecDesc)
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'trainerNotes')
      ),
      onSnapshot(
        query(collection(db, 'chatThreads'), where('clientId', '==', uid)),
        (snap) => {
          const threads = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChatThread, 'id'>) }));
          setChatThreads((prev) => {
            const map = new Map(prev.map((t) => [t.id, t]));
            threads.forEach((t) => map.set(t.id, t));
            return Array.from(map.values());
          });
        },
        (e) => handleFirestoreError(e, OperationType.LIST, 'chatThreads')
      ),
      onSnapshot(
        query(collection(db, 'chatThreads'), where('trainerId', '==', uid)),
        (snap) => {
          const threads = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChatThread, 'id'>) }));
          setChatThreads((prev) => {
            const map = new Map(prev.map((t) => [t.id, t]));
            threads.forEach((t) => map.set(t.id, t));
            return Array.from(map.values());
          });
        },
        (e) => handleFirestoreError(e, OperationType.LIST, 'chatThreads')
      ),
      onSnapshot(
        query(collection(db, 'pendingInvites'), where('trainerId', '==', uid)),
        (snap) => setPendingInvites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PendingInvite, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'pendingInvites')
      ),
      onSnapshot(
        query(collection(db, 'commissionLedger'), where('trainerId', '==', uid)),
        (snap) => setCommissionEntries(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CommissionEntry, 'id'>) }))),
        (e) => handleFirestoreError(e, OperationType.LIST, 'commissionLedger')
      ),
      onSnapshot(
        query(collection(db, 'dailyAdherence'), where('userId', '==', uid)),
        (snap) => setDailyAdherenceLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DailyAdherence, 'id'>) }))),
        () => {}
      ),
      onSnapshot(
        query(collection(db, 'notifications'), where('userId', '==', uid)),
        (snap) =>
          setRawNotifications(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) })).sort(bySecDesc)
          ),
        () => {}
      ),
    ];

    return () => {
      setOwnWorkoutPlansLoaded(false);
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, emailVerificationPending, verifiedTick, Boolean(profile?.dpdpConsentAt)]);

  const activeLinkedClientIds = useMemo(
    () =>
      trainerClientLinks
        .filter((l) => l.status === 'active')
        .map((l) => l.clientId)
        .sort()
        .join(','),
    [trainerClientLinks]
  );

  // Attach trainer-shared listeners ONLY when the signed-in user has active linked clients
  useEffect(() => {
    if (!firebaseUser || emailVerificationPending || !profile?.dpdpConsentAt) return;
    if (!activeLinkedClientIds) {
      setTrainerSharedMeals([]);
      setTrainerSharedWorkouts([]);
      setTrainerSharedProgress([]);
      setTrainerSharedCheckIns([]);
      setTrainerSharedAdherence([]);
      return;
    }

    const uid = firebaseUser.uid;
    const activeSet = new Set(activeLinkedClientIds.split(',').filter(Boolean));
    const unsubs = [
      onSnapshot(
        query(collection(db, 'mealLogs'), where('trainerId', '==', uid), where('sharedWithTrainer', '==', true)),
        (snap) =>
          setTrainerSharedMeals(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<MealLog, 'id'>) }))
              .filter((m) => activeSet.has(m.userId))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'mealLogs')
      ),
      onSnapshot(
        query(collection(db, 'workoutSessions'), where('trainerId', '==', uid), where('sharedWithTrainer', '==', true)),
        (snap) =>
          setTrainerSharedWorkouts(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkoutSession, 'id'>) }))
              .filter((w) => activeSet.has(w.userId))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'workoutSessions')
      ),
      onSnapshot(
        query(collection(db, 'progressLogs'), where('trainerId', '==', uid), where('sharedWithTrainer', '==', true)),
        (snap) =>
          setTrainerSharedProgress(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ProgressLog, 'id'>) }))
              .filter((p) => activeSet.has(p.userId))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'progressLogs')
      ),
      onSnapshot(
        query(collection(db, 'weeklyCheckIns'), where('trainerId', '==', uid), where('sharedWithTrainer', '==', true)),
        (snap) =>
          setTrainerSharedCheckIns(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyCheckIn, 'id'>) }))
              .filter((c) => activeSet.has(c.userId))
          ),
        (e) => handleFirestoreError(e, OperationType.LIST, 'weeklyCheckIns')
      ),
      onSnapshot(
        query(collection(db, 'dailyAdherence'), where('trainerId', '==', uid), where('sharedWithTrainer', '==', true)),
        (snap) =>
          setTrainerSharedAdherence(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<DailyAdherence, 'id'>) }))
              .filter((a) => activeSet.has(a.userId))
          ),
        () => {}
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, emailVerificationPending, verifiedTick, Boolean(profile?.dpdpConsentAt), activeLinkedClientIds]);

  const ensurePreAuthConsent = (): boolean => {
    const ok =
      preAuthConsentAccepted ||
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('calotrix_preauth_consent') === '1');
    if (!ok) {
      showToast('Please review and tick the DPDP privacy consent before signing in.', 'error');
      return false;
    }
    return true;
  };

  const signInWithGoogle = async () => {
    if (!ensurePreAuthConsent()) return;
    try {
      await signInWithPopup(auth, googleAuthProvider);
      showToast('Signed in to Calotrix', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was cancelled or failed.';
      showToast(msg, 'error');
    }
  };

  const signInWithApple = async () => {
    if (!ensurePreAuthConsent()) return;
    try {
      await signInWithPopup(auth, appleAuthProvider);
      showToast('Signed in with Apple', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Apple sign-in could not be completed.';
      showToast(msg, 'error');
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    if (!ensurePreAuthConsent()) return;
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      showToast('Signed in to Calotrix', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid email or password.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const signUpWithEmail = async (name: string, email: string, password: string) => {
    if (!ensurePreAuthConsent()) return;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name.trim()) {
        await updateProfile(cred.user, { displayName: name.trim() }).catch(() => {});
      }
      await sendEmailVerification(cred.user).catch(() => {});
      setEmailVerificationPending(true);
      showToast('Account created! Check your inbox to verify your email.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create account.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const sendPasswordReset = async (email: string) => {
    if (!email.trim()) {
      showToast('Enter your email address first.', 'error');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      showToast('Password reset link sent to your email.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send reset email.';
      showToast(msg, 'error');
    }
  };

  const resendEmailVerification = async () => {
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
      showToast('Verification link resent to your email.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not resend verification email.';
      showToast(msg, 'error');
    }
  };

  const reloadFirebaseUser = async () => {
    if (!auth.currentUser) return;
    try {
      await auth.currentUser.reload();
      const refreshed = auth.currentUser;
      if (refreshed.emailVerified) {
        setEmailVerificationPending(false);
        setVerifiedTick((t) => t + 1);
        await bootstrapAuthenticatedUser(refreshed);
        showToast('Email verified!', 'success');
      } else {
        showToast('Email is not verified yet. Please click the link in your inbox.', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not refresh verification status.';
      showToast(msg, 'error');
    }
  };

  const startPhoneOtp = async (phoneE164: string, containerId: string) => {
    if (!ensurePreAuthConsent()) return;
    try {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore
        }
        recaptchaRef.current = null;
      }
      const verifier = new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
      recaptchaRef.current = verifier;
      const result = await signInWithPhoneNumber(auth, phoneE164.trim(), verifier);
      phoneConfirmRef.current = result;
      showToast('OTP sent to your phone.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send phone OTP.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const confirmPhoneOtp = async (code: string) => {
    if (!phoneConfirmRef.current) {
      showToast('Request an OTP first.', 'error');
      return;
    }
    try {
      await phoneConfirmRef.current.confirm(code.trim());
      phoneConfirmRef.current = null;
      showToast('Phone verified & signed in!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid verification code.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const acceptConsent = async () => {
    if (!firebaseUser) return;
    try {
      setPreAuthConsentAccepted(true);
      const { profile: savedProfile, privateInfo: savedPii, wasCreated } = await acceptDpdpConsent({
        uid: firebaseUser.uid,
        email: firebaseUser.email || firebaseUser.phoneNumber || 'user@calotrix.app',
        displayName:
          firebaseUser.displayName ||
          firebaseUser.email?.split('@')[0] ||
          firebaseUser.phoneNumber ||
          'Calotrix User',
        photoUrl: firebaseUser.photoURL || '',
      });
      setProfile(savedProfile);
      setPrivateInfo(savedPii);
      identifyUser(firebaseUser.uid, { role: savedProfile.role });
      if (wasCreated) {
        trackEvent('signup', {
          provider: firebaseUser.providerData?.[0]?.providerId || 'unknown',
        });
      }
      const handled = await applyPendingOnboardingDraft(firebaseUser, savedProfile, isAdmin);
      if (!handled) {
        routeAfterProfileLoad(savedProfile);
      }
      showToast('Privacy consent saved', 'success');
    } catch (err) {
      captureError(err, { scope: 'dpdp_consent' });
      showToast('Could not save consent. Please try again.', 'error');
    }
  };

  const signOutUser = async () => {
    setPreAuthConsentAccepted(false);
    resetOnboardingDraft();
    await signOut(auth);
    resetAnalyticsUser();
    setCurrentView('welcome');
    showToast('Signed out', 'info');
  };

  const deleteAccount = async () => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    try {
      await deleteAllUserAccountData(uid);
      clearWorkoutDraft(uid);
      resetOnboardingDraft();
      try {
        await deleteUser(firebaseUser);
        showToast('Account and all data permanently deleted.', 'info');
      } catch (authErr) {
        await signOut(auth);
        const code = (authErr as { code?: string })?.code;
        if (code === 'auth/requires-recent-login') {
          showToast('All your Calotrix data was deleted. Re-authenticate if needed to clear your login credential.', 'info');
        } else {
          showToast('All your Calotrix data was deleted.', 'info');
        }
      }
      resetAnalyticsUser();
      setCurrentView('welcome');
    } catch (err) {
      captureError(err, { scope: 'delete_account' });
      showToast('Could not complete account deletion. Please try again.', 'error');
    }
  };

  const setAppearance = async (mode: AppearanceMode) => {
    if (!firebaseUser) return;
    await updateUserProfile(firebaseUser.uid, { appearance: mode });
  };

  const switchWorkspaceMode = async (mode: 'client' | 'trainer') => {
    if (!firebaseUser || !profile) return;
    await updateUserProfile(firebaseUser.uid, { activeMode: mode });
    if (mode === 'trainer' && profile.referralCode) {
      await publishTrainerCode({
        code: profile.referralCode,
        trainerUid: firebaseUser.uid,
        trainerName: profile.displayName,
        trainerPhotoUrl: profile.photoUrl,
        specialty: profile.trainerBio || 'Nutrition & strength coaching',
      }).catch(() => {});
    }
    setCurrentView(mode === 'trainer' ? 'trainer_today' : 'client_home');
    showToast(mode === 'trainer' ? 'Switched to trainer mode' : 'Switched to user mode', 'info');
  };

  const allFoods = useMemo(() => {
    const byId = new Map<string, FoodItem>();
    VERIFIED_INDIAN_FOODS.forEach((f) => byId.set(f.id, f));
    firestoreSystemFoods.forEach((f) => byId.set(f.id, f));
    customFoods.forEach((f) => byId.set(f.id, f));
    return [...customFoods, ...Array.from(byId.values()).filter((f) => f.ownerId === 'system')];
  }, [customFoods, firestoreSystemFoods]);

  const allExercises = useMemo(() => {
    const byId = new Map<string, ExerciseDef>();
    EXERCISE_LIBRARY.forEach((ex) => byId.set(ex.id, ex));
    firestoreSystemExercises.forEach((ex) => byId.set(ex.id, ex));
    return Array.from(byId.values());
  }, [firestoreSystemExercises]);

  const notifications = useMemo(() => {
    const prefs = { ...DEFAULT_NOTIFICATION_PREFS, ...(profile?.notificationPrefs || {}) };
    return rawNotifications.filter((n) => {
      if (n.category === 'system') return true;
      return prefs[n.category as keyof typeof prefs] !== false;
    });
  }, [rawNotifications, profile?.notificationPrefs]);

  const unreadNotificationCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const mealSlotConfigs = useMemo<MealSlotConfig[]>(() => {
    if (profile?.mealSlots && profile.mealSlots.length > 0) {
      return profile.mealSlots;
    }
    return DEFAULT_MEAL_SLOTS;
  }, [profile?.mealSlots]);

  const recipes = useMemo(() => {
    const byId = new Map<string, Recipe>();
    SYSTEM_RECIPES.forEach((r) => byId.set(r.id, r));
    userRecipes.forEach((r) => byId.set(r.id, r));
    return Array.from(byId.values());
  }, [userRecipes]);

  const activeWorkoutPlan = useMemo(
    () =>
      workoutPlans.find((p) => !p.isTemplate && p.status === 'active') ||
      workoutPlans.find((p) => !p.isTemplate) ||
      null,
    [workoutPlans]
  );

  useEffect(() => {
    if (!firebaseUser) return;
    try {
      const raw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(`calotrix_last_weekly_check_${firebaseUser.uid}`)
          : null;
      if (raw) {
        const parsed = JSON.parse(raw) as {
          weekKey?: string;
          action?: 'update' | 'continue';
          note?: string;
          weekNumber?: number;
        };
        if (parsed.weekKey && (parsed.action === 'update' || parsed.action === 'continue')) {
          setLastWeeklyCheckResult({
            weekKey: parsed.weekKey,
            action: parsed.action,
            note: parsed.note || '',
            weekNumber: parsed.weekNumber || 1,
          });
        }
      }
    } catch {
      // Ignore storage error
    }
  }, [firebaseUser]);

  const generateAndActivateWeeklyAiPlan = async (options?: {
    forceNextWeek?: boolean;
    silent?: boolean;
    checkMode?: 'initial' | 'sunday_check' | 'manual_refresh';
  }): Promise<AiGeneratedWorkoutPlan | null> => {
    if (!firebaseUser || !profile) return null;
    if (weeklyPlanInFlightRef.current) {
      return weeklyPlanInFlightRef.current;
    }

    const userTz = profile.timezone || DEFAULT_TIMEZONE;
    const weeklyStatus = getWeeklyWorkoutPlanStatus(activeWorkoutPlan, workoutPlans, userTz);
    const resolvedCheckMode =
      options?.checkMode || (activeWorkoutPlan ? 'manual_refresh' : 'initial');
    const progressContext = buildWorkoutProgressSnapshot({
      profile,
      activeWorkoutPlan,
      workoutPlans,
      workoutSessions,
      progressLogs,
      weeklyCheckIns,
      mealLogs,
      forceNextWeek: options?.forceNextWeek,
      checkMode: resolvedCheckMode,
    });
    const resolvedPlace = deriveDefaultTrainingPlace(profile.trainingType, profile.trainingPlace);
    const targetStartDate =
      resolvedCheckMode === 'sunday_check' || (resolvedCheckMode === 'initial' && weeklyStatus.isSundayToday)
        ? weeklyStatus.nextMondayIso
        : weeklyStatus.currentWeekKey;

    const run = (async () => {
      setAutoGeneratingWorkoutPlan(true);
      try {
        const plan = await generateWorkoutPlanWithAI({
          goal: profile.goal || 'maintain',
          progressRate: profile.progressRate || 'moderate',
          activityLevel: profile.activityLevel || 'moderately_active',
          trainingType: profile.trainingType || 'strength',
          trainingDaysPerWeek: profile.trainingDaysPerWeek || 4,
          workoutDurationMin: profile.workoutDurationMin || 45,
          weightKg: profile.weightKg || 70,
          heightCm: profile.heightCm || 170,
          bodyFatPct: profile.bodyFatPct,
          trainingPlace: resolvedPlace,
          injuries: profile.injuries,
          progressContext,
        });

        const weekNum = plan.weekNumber || progressContext.weekNumber;
        const shouldContinue =
          resolvedCheckMode === 'sunday_check' &&
          plan.planAction === 'continue' &&
          Boolean(activeWorkoutPlan) &&
          !activeWorkoutPlan?.trainerId &&
          activeWorkoutPlan?.ownerId === firebaseUser.uid;

        if (shouldContinue && activeWorkoutPlan) {
          await saveWorkoutPlan(
            { ...activeWorkoutPlan, startDate: targetStartDate },
            activeWorkoutPlan.id
          );
        } else {
          await Promise.all(
            workoutPlans
              .filter((p) => !p.isTemplate && p.ownerId === firebaseUser.uid && p.status === 'active')
              .map((p) => saveWorkoutPlan({ ...p, status: 'draft' }, p.id))
          );

          await saveWorkoutPlan({
            ownerId: firebaseUser.uid,
            title: plan.title,
            goalTag: plan.goalTag,
            level: plan.level,
            weeksCount: plan.weeksCount,
            startDate: targetStartDate,
            folder: 'AI Plans',
            isTemplate: false,
            status: 'active',
            days: plan.days,
          });
          setSelectedPlanDayIndex(0);
        }

        const checkRecord = {
          weekKey: targetStartDate,
          action: (shouldContinue ? 'continue' : 'update') as 'update' | 'continue',
          note: plan.adaptationNote || plan.coachSummary || '',
          weekNumber: weekNum,
        };
        setLastWeeklyCheckResult(checkRecord);
        setLastAiGeneratedWorkoutPlan(plan);

        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(
              `calotrix_ai_plan_auto_${firebaseUser.uid}_${targetStartDate}_w${weekNum}`,
              '1'
            );
            localStorage.setItem(
              `calotrix_last_weekly_check_${firebaseUser.uid}`,
              JSON.stringify(checkRecord)
            );
          }
        } catch {
          // Ignore storage error
        }

        if (
          resolvedCheckMode === 'sunday_check' &&
          profile.notificationPrefs?.weeklyWorkoutCheck !== false &&
          profile.notificationPrefs?.plans !== false
        ) {
          createNotification({
            userId: firebaseUser.uid,
            senderId: firebaseUser.uid,
            category: 'plans',
            title: `Sunday Progress Check · Week ${weekNum}`,
            body: shouldContinue
              ? plan.adaptationNote ||
                'Your Mon–Sun progress is steady — continuing your current split for next week.'
              : plan.adaptationNote ||
                `AI updated your Mon–Sun workout split for Week ${weekNum} based on your progress.`,
            targetView: 'client_workout',
          }).catch(() => {});
        }

        if (!options?.silent) {
          showToast(
            shouldContinue
              ? `Sunday check complete — continuing your Mon–Sun split`
              : `Week ${weekNum} AI workout plan updated!`,
            'success'
          );
        }
        return plan;
      } catch (err) {
        if (!options?.silent) {
          const msg = err instanceof Error ? err.message : 'Could not update your workout plan.';
          showToast(msg, 'error');
        }
        throw err;
      } finally {
        weeklyPlanInFlightRef.current = null;
        setAutoGeneratingWorkoutPlan(false);
      }
    })();

    weeklyPlanInFlightRef.current = run;
    return run;
  };

  // Mon-Sun cycle: prepare Week 1 after onboarding and automatically run Sunday 1-week progress check every weekend
  useEffect(() => {
    if (
      !firebaseUser ||
      emailVerificationPending ||
      !profile?.dpdpConsentAt ||
      !profile?.onboardingCompleted ||
      profile.activeMode !== 'client' ||
      !ownWorkoutPlansLoaded ||
      profile.activeTrainerId ||
      activeWorkoutPlan?.trainerId
    ) {
      return;
    }

    const userTz = profile.timezone || DEFAULT_TIMEZONE;
    const ownNonTemplatePlans = workoutPlans.filter((p) => !p.isTemplate);
    const weeklyStatus = getWeeklyWorkoutPlanStatus(activeWorkoutPlan, workoutPlans, userTz);
    const needsInitialPlan = ownNonTemplatePlans.length === 0;
    const needsWeeklyCheck =
      activeWorkoutPlan?.folder === 'AI Plans' &&
      (weeklyStatus.isSundayCheckDue || weeklyStatus.isNewWeekDue);

    if (!needsInitialPlan && !needsWeeklyCheck) return;
    if (weeklyPlanInFlightRef.current) return;

    const resolvedAttemptDate =
      needsInitialPlan && weeklyStatus.isSundayToday
        ? weeklyStatus.nextMondayIso
        : weeklyStatus.targetStartDate;
    const attemptKey = `calotrix_ai_plan_auto_${firebaseUser.uid}_${resolvedAttemptDate}_w${weeklyStatus.weekNumber}`;
    if (autoTriggeredWeekRef.current === attemptKey) return;
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem(attemptKey) === '1') {
        return;
      }
    } catch {
      // Ignore storage error
    }

    const timer = setTimeout(() => {
      if (weeklyPlanInFlightRef.current || autoTriggeredWeekRef.current === attemptKey) return;
      autoTriggeredWeekRef.current = attemptKey;
      generateAndActivateWeeklyAiPlan({
        forceNextWeek: false,
        silent: true,
        checkMode: needsInitialPlan ? 'initial' : 'sunday_check',
      }).catch(() => {});
    }, 700);

    return () => clearTimeout(timer);
  }, [
    firebaseUser,
    emailVerificationPending,
    profile?.dpdpConsentAt,
    profile?.onboardingCompleted,
    profile?.activeMode,
    profile?.activeTrainerId,
    profile?.timezone,
    ownWorkoutPlansLoaded,
    workoutPlans,
    activeWorkoutPlan,
  ]);

  const value: AppContextValue = {
    firebaseUser,
    authLoading,
    emailVerificationPending,
    profile,
    privateInfo,
    isAdmin,
    currentView,
    setCurrentView,
    openLegalView,
    closeLegalView,
    selectedDate,
    setSelectedDate,
    selectedMealSlot,
    setSelectedMealSlot,
    mealSwapContext,
    setMealSwapContext,
    selectedRecipe,
    setSelectedRecipe,
    selectedExercise,
    setSelectedExercise,
    activeWorkoutPlan,
    selectedPlanDayIndex,
    setSelectedPlanDayIndex,
    autoGeneratingWorkoutPlan,
    lastAiGeneratedWorkoutPlan,
    lastWeeklyCheckResult,
    generateAndActivateWeeklyAiPlan,
    selectedClientLink,
    setSelectedClientLink,
    importedDraftText,
    setImportedDraftText,
    importedPlanDraft,
    setImportedPlanDraft,
    quickAddOpen,
    setQuickAddOpen,
    toast,
    showToast,
    dismissToast,
    preAuthConsentAccepted,
    setPreAuthConsentAccepted,
    signInWithGoogle,
    signInWithApple,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    resendEmailVerification,
    reloadFirebaseUser,
    startPhoneOtp,
    confirmPhoneOtp,
    acceptConsent,
    signOutUser,
    deleteAccount,
    setAppearance,
    switchWorkspaceMode,
    mealLogs,
    savedMeals,
    mealSlotConfigs,
    waterLogs,
    customFoods,
    allFoods,
    allExercises,
    recipes,
    bookmarkedRecipeIds,
    workoutPlans,
    dietPlans,
    workoutSessions,
    progressLogs,
    weeklyCheckIns,
    dailyAdherenceLogs,
    clientLinks,
    trainerClientLinks,
    trainerNotes,
    chatThreads,
    pendingInvites,
    commissionEntries,
    trainerSharedMeals,
    trainerSharedWorkouts,
    trainerSharedProgress,
    trainerSharedCheckIns,
    trainerSharedAdherence,
    notifications,
    unreadNotificationCount,
    pendingCoachParam,
    pendingInviteId,
    clearPendingInviteContext,
    onboardingDraft,
    updateOnboardingDraft,
    resetOnboardingDraft,
    completeSelfOnboarding,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
