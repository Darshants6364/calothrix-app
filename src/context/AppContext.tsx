import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getCachedAuthUser,
  handleDatabaseError,
  OperationType,
  setCachedAuthUser,
  subscribeTableChange,
  supabase,
  toAppAuthUser,
  type AppAuthUser,
} from '../lib/supabase.ts';
import { apiRequest } from '../services/api/apiClient.ts';
import { getAuthRedirectUrl, isNativeApp } from '../lib/platform.ts';
import {
  DEEP_LINK_AUTH_ERROR_EVENT,
  DEEP_LINK_AUTH_SUCCESS_EVENT,
  DEEP_LINK_INVITE_EVENT,
  startNativeOAuth,
  takePendingInviteDeepLink,
  type InviteDeepLinkDetail,
} from '../lib/nativeAuth.ts';
import {
  PUSH_OPEN_EVENT,
  registerPushForUser,
  unregisterPushForUser,
  type PushOpenDetail,
} from '../lib/push.ts';
import { logOutPurchasesUser } from '../lib/purchases.ts';
import { rowToDomain } from '../shared/supabaseMappers.ts';
import { captureError, identifyUser, resetAnalyticsUser, trackEvent } from '../lib/analytics.ts';
import {
  AiAssistantLaunchConfig,
  AiAssistantThread,
  AiGeneratedDietPlan,
  AiGeneratedWorkoutPlan,
  AppearanceMode,
  AppNotification,
  AppView,
  ChatThread,
  CommissionEntry,
  DailyAdherence,
  DEFAULT_MEAL_SLOTS,
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_TRAINER_PRIORITY_CONFIG,
  DietGenerationRequestPayload,
  DietPlan,
  ExerciseDef,
  FoodFavoriteRecord,
  FoodItem,
  FoodRecentRecord,
  MealLog,
  MealSlotConfig,
  NotificationCategory,
  NutritionIntelligenceReport,
  PendingInvite,
  PlanRevisionRecord,
  ProgressLog,
  Recipe,
  SavedMeal,
  TrainerAttentionSignal,
  TrainerClientIntelligenceReport,
  TrainerCopilotDietDraftPayload,
  TrainerCopilotLaunchConfig,
  TrainerCopilotWorkoutDraftPayload,
  TrainerEditPermission,
  TrainerLink,
  TrainerNote,
  TrainerPriorityConfig,
  UserPrivateInfo,
  UserProfile,
  WaterLog,
  WeeklyAdaptationJobRecord,
  WeeklyCheckIn,
  WeeklySummaryRecord,
  WorkoutPlan,
  WorkoutSession,
} from '../types/calotrix.ts';
import type {
  WeeklyCoachingDecideRequestContract,
  WeeklyCoachingRunRequestContract,
} from '../shared/contracts/index.ts';
import {
  acceptDpdpConsent,
  acceptInvitation,
  checkIsAdmin,
  createMealLog,
  createNotification,
  createProgressLog,
  createUserDocumentsWithConsent,
  deleteAllUserAccountData,
  fetchUserDocuments,
  publishTrainerCode,
  saveDietPlan,
  saveWorkoutPlan,
  saveWorkoutSession,
  setWaterMlLog,
  updateUserProfile,
} from '../services/firestoreService.ts';
import {
  decideWeeklyAdaptiveCoachingWithAI,
  generateDietPlanWithAI,
  generateWorkoutPlanWithAI,
  runWeeklyAdaptiveCoachingWithAI,
} from '../services/aiService.ts';
import { clearWorkoutDraft, flushPendingWorkouts } from '../services/offlineWorkoutStore.ts';
import { flushOfflineFoodQueue, getPendingOfflineSyncCount } from '../services/offlineFoodQueue.ts';
import { EXERCISE_LIBRARY, SYSTEM_RECIPES, VERIFIED_INDIAN_FOODS } from '../data/catalog.ts';
import { DEFAULT_TIMEZONE, todayDateIso } from '../utils/image.ts';
import { CALCULATION_VERSION, calculateNutritionPlan } from '../utils/nutritionCalculator.ts';
import {
  analyzeNutritionIntelligence,
  resolveEffectiveDietPlan,
} from '../utils/nutritionIntelligence.ts';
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
import {
  buildTrainerAttentionQueue,
  normalizeTrainerPriorityConfig,
} from '../utils/trainerIntelligence.ts';

interface ToastState {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  undoAction?: () => Promise<void> | void;
}

interface AppContextValue {
  firebaseUser: AppAuthUser | null;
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
  coachWorkoutPlan: WorkoutPlan | null;
  personalWorkoutPlans: WorkoutPlan[];
  activePersonalWorkoutPlan: WorkoutPlan | null;
  editingWorkoutPlan: WorkoutPlan | null;
  setEditingWorkoutPlan: (plan: WorkoutPlan | null) => void;
  openPlanBuilder: (plan?: WorkoutPlan | null) => void;
  openTrainerWorkoutBuilder: (plan?: WorkoutPlan | null) => void;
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
  dietResolution: {
    activePlan: DietPlan | null;
    isTrainerAssigned: boolean;
    editPermission: TrainerEditPermission;
    trainerOverrodeIndividualPlans: boolean;
    individualPlans: DietPlan[];
  };
  nutritionReport: NutritionIntelligenceReport;
  generatingDietPlan: boolean;
  lastAiGeneratedDietPlan: AiGeneratedDietPlan | null;
  generateAndActivateAiDietPlan: (
    req: DietGenerationRequestPayload
  ) => Promise<{ plan: AiGeneratedDietPlan; savedAsDraftDueToTrainerLock: boolean } | null>;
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
  updatePassword: (newPassword: string) => Promise<void>;
  passwordRecoveryActive: boolean;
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
  foodFavorites: FoodFavoriteRecord[];
  favoriteFoodIds: string[];
  foodRecents: FoodRecentRecord[];
  isOnline: boolean;
  pendingOfflineSyncCount: number;
  flushFoodSyncQueue: () => Promise<void>;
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
  aiAssistantThreads: AiAssistantThread[];
  aiLaunchConfig: AiAssistantLaunchConfig | null;
  setAiLaunchConfig: (cfg: AiAssistantLaunchConfig | null) => void;
  openAiAssistant: (config?: AiAssistantLaunchConfig) => void;
  trainerSharedMeals: MealLog[];
  trainerSharedWorkouts: WorkoutSession[];
  trainerSharedProgress: ProgressLog[];
  trainerSharedCheckIns: WeeklyCheckIn[];
  trainerSharedAdherence: DailyAdherence[];
  trainerPriorityConfig: TrainerPriorityConfig;
  setTrainerPriorityConfig: (cfg: TrainerPriorityConfig) => void;
  trainerAttentionQueue: TrainerAttentionSignal[];
  trainerReportsByClientId: Map<string, TrainerClientIntelligenceReport>;
  getTrainerClientIntelligence: (clientId: string) => TrainerClientIntelligenceReport | null;
  notifications: AppNotification[];
  unreadNotificationCount: number;
  pendingCoachParam: string;
  pendingInviteId: string;
  clearPendingInviteContext: () => void;
  onboardingDraft: OnboardingDraft;
  updateOnboardingDraft: (patch: Partial<OnboardingDraft>) => void;
  resetOnboardingDraft: () => void;
  completeSelfOnboarding: () => Promise<void>;
  trainerCopilotLaunch: TrainerCopilotLaunchConfig | null;
  setTrainerCopilotLaunch: (cfg: TrainerCopilotLaunchConfig | null) => void;
  openTrainerCopilot: (config?: TrainerCopilotLaunchConfig) => void;
  builderDietPreset: TrainerCopilotDietDraftPayload | null;
  setBuilderDietPreset: (preset: TrainerCopilotDietDraftPayload | null) => void;
  builderWorkoutPreset: TrainerCopilotWorkoutDraftPayload | null;
  setBuilderWorkoutPreset: (preset: TrainerCopilotWorkoutDraftPayload | null) => void;
  weeklySummaries: WeeklySummaryRecord[];
  planRevisions: PlanRevisionRecord[];
  weeklyAdaptationJobs: WeeklyAdaptationJobRecord[];
  trainerSharedWeeklySummaries: WeeklySummaryRecord[];
  trainerClientPlanRevisions: PlanRevisionRecord[];
  weeklyCoachingRunning: boolean;
  weeklyCoachingDeciding: boolean;
  runWeeklyCoachingEvaluation: (
    options?: WeeklyCoachingRunRequestContract & { silent?: boolean }
  ) => Promise<{
    summary: WeeklySummaryRecord;
    draftDietPlan: DietPlan | null;
    draftWorkoutPlan: WorkoutPlan | null;
    idempotentHit: boolean;
  } | null>;
  decideWeeklyCoachingProposal: (
    params: WeeklyCoachingDecideRequestContract & { silent?: boolean }
  ) => Promise<{
    summary: WeeklySummaryRecord;
    activatedDietPlan: DietPlan | null;
    activatedWorkoutPlan: WorkoutPlan | null;
  } | null>;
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
  const [firebaseUser, setFirebaseUser] = useState<AppAuthUser | null>(null);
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

  // Mirrors of the invite params for long-lived auth callbacks (they close over the first render)
  // and for native deep links that arrive after mount.
  const pendingInviteRef = useRef<{ invite: string; coach: string }>({
    invite: pendingInviteId,
    coach: pendingCoachParam,
  });
  // Set when the user lands from a password-recovery link; routing waits on the reset screen.
  const passwordRecoveryRef = useRef(false);
  const [passwordRecoveryActive, setPasswordRecoveryActive] = useState(false);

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
  const [editingWorkoutPlan, setEditingWorkoutPlan] = useState<WorkoutPlan | null>(null);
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
  const pendingPhoneRef = useRef<string>('');
  const pendingEmailRef = useRef<string>('');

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
  const [foodFavorites, setFoodFavorites] = useState<FoodFavoriteRecord[]>([]);
  const [foodRecents, setFoodRecents] = useState<FoodRecentRecord[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [pendingOfflineSyncCount, setPendingOfflineSyncCount] = useState<number>(() =>
    getPendingOfflineSyncCount()
  );
  const [firestoreSystemFoods, setFirestoreSystemFoods] = useState<FoodItem[]>([]);
  const [firestoreSystemExercises, setFirestoreSystemExercises] = useState<ExerciseDef[]>([]);
  const [userRecipes, setUserRecipes] = useState<Recipe[]>([]);
  const [bookmarkedRecipeIds, setBookmarkedRecipeIds] = useState<string[]>([]);
  const [workoutPlans, setWorkoutPlans] = useState<WorkoutPlan[]>([]);
  const [dietPlans, setDietPlans] = useState<DietPlan[]>([]);
  const [generatingDietPlan, setGeneratingDietPlan] = useState(false);
  const [lastAiGeneratedDietPlan, setLastAiGeneratedDietPlan] =
    useState<AiGeneratedDietPlan | null>(null);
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
  const [aiAssistantThreads, setAiAssistantThreads] = useState<AiAssistantThread[]>([]);
  const [aiLaunchConfig, setAiLaunchConfig] = useState<AiAssistantLaunchConfig | null>(null);
  const [trainerSharedMeals, setTrainerSharedMeals] = useState<MealLog[]>([]);
  const [trainerSharedWorkouts, setTrainerSharedWorkouts] = useState<WorkoutSession[]>([]);
  const [trainerSharedProgress, setTrainerSharedProgress] = useState<ProgressLog[]>([]);
  const [trainerSharedCheckIns, setTrainerSharedCheckIns] = useState<WeeklyCheckIn[]>([]);
  const [trainerSharedAdherence, setTrainerSharedAdherence] = useState<DailyAdherence[]>([]);
  const [trainerPriorityConfig, setTrainerPriorityConfigState] = useState<TrainerPriorityConfig>(
    () => ({ ...DEFAULT_TRAINER_PRIORITY_CONFIG })
  );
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
  const [weeklySummaries, setWeeklySummaries] = useState<WeeklySummaryRecord[]>([]);
  const [planRevisions, setPlanRevisions] = useState<PlanRevisionRecord[]>([]);
  const [weeklyAdaptationJobs, setWeeklyAdaptationJobs] = useState<WeeklyAdaptationJobRecord[]>([]);
  const [trainerSharedWeeklySummaries, setTrainerSharedWeeklySummaries] = useState<WeeklySummaryRecord[]>([]);
  const [trainerClientPlanRevisions, setTrainerClientPlanRevisions] = useState<PlanRevisionRecord[]>([]);
  const [weeklyCoachingRunning, setWeeklyCoachingRunning] = useState(false);
  const [weeklyCoachingDeciding, setWeeklyCoachingDeciding] = useState(false);

  // Invite link params initialized before auth bootstrap
  const clearPendingInviteContext = () => {
    setPendingCoachParam('');
    setPendingInviteId('');
    pendingInviteRef.current = { invite: '', coach: '' };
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

  const showToast = useCallback(
    (
      message: string,
      tone: 'info' | 'success' | 'error' = 'info',
      undoAction?: () => Promise<void> | void
    ) => {
      const id = `${Date.now()}`;
      setToast({ id, message, tone, undoAction });
      setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
      }, undoAction ? 5500 : 3500);
    },
    []
  );

  const dismissToast = useCallback(() => setToast(null), []);

  // Sync theme to document root (with live OS theme listener in 'system' mode)
  useEffect(() => {
    const mode = profile?.appearance || 'dark';
    const root = document.documentElement;
    if (mode === 'light') {
      root.classList.remove('dark');
      return;
    }
    if (mode === 'dark') {
      root.classList.add('dark');
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => root.classList.toggle('dark', mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [profile?.appearance]);

  const openLegalView = useCallback(
    (view: 'privacy_policy' | 'terms_of_service', returnTo?: AppView) => {
      setLegalReturnView(returnTo || currentView);
      setCurrentView(view);
    },
    [currentView]
  );

  const closeLegalView = useCallback(() => {
    setCurrentView(legalReturnView || (firebaseUser ? 'client_settings' : 'welcome'));
  }, [legalReturnView, firebaseUser]);

  const [trainerCopilotLaunch, setTrainerCopilotLaunch] = useState<TrainerCopilotLaunchConfig | null>(
    null
  );
  const [builderDietPreset, setBuilderDietPreset] =
    useState<TrainerCopilotDietDraftPayload | null>(null);
  const [builderWorkoutPreset, setBuilderWorkoutPreset] =
    useState<TrainerCopilotWorkoutDraftPayload | null>(null);

  const openAiAssistant = useCallback((config?: AiAssistantLaunchConfig) => {
    setAiLaunchConfig(config || { topic: 'general' });
    setCurrentView('client_ai_assistant');
  }, []);

  const openTrainerCopilot = useCallback(
    (config?: TrainerCopilotLaunchConfig) => {
      if (config?.clientId) {
        const matched = trainerClientLinks.find(
          (l) => l.status === 'active' && l.clientId === config.clientId
        );
        if (matched) setSelectedClientLink(matched);
      }
      setTrainerCopilotLaunch(config || { sourceScreen: 'copilot' });
      setCurrentView('trainer_copilot');
    },
    [trainerClientLinks]
  );

  const openPlanBuilder = useCallback(
    (plan?: WorkoutPlan | null) => {
      if (
        plan &&
        plan.trainerId &&
        firebaseUser?.uid &&
        plan.trainerId !== firebaseUser.uid
      ) {
        showToast('Coach-assigned plans are managed by your trainer. You can create a personal plan instead.', 'info');
        return;
      }
      setEditingWorkoutPlan(plan || null);
      setCurrentView('client_plan_builder');
    },
    [firebaseUser?.uid, showToast]
  );

  const openTrainerWorkoutBuilder = useCallback((plan?: WorkoutPlan | null) => {
    setEditingWorkoutPlan(plan || null);
    setCurrentView('trainer_workout_builder');
  }, []);

  const isAdminPathRequested = (): boolean =>
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');

  const routeAfterProfileLoad = (p: UserProfile, adminFlag = isAdmin) => {
    if (passwordRecoveryRef.current) {
      setCurrentView('auth_reset_password');
    } else if (isAdminPathRequested()) {
      setCurrentView('admin_dashboard');
    } else if (!p.dpdpConsentAt) {
      setCurrentView('dpdp_consent');
    } else if (!p.onboardingCompleted) {
      setCurrentView('onboarding_entry');
    } else if (
      pendingInviteId ||
      pendingCoachParam ||
      pendingInviteRef.current.invite ||
      pendingInviteRef.current.coach
    ) {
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
    user: AppAuthUser,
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
        experienceLevel: draft.experienceLevel || 'beginner',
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

  const isUnverifiedEmailUser = (user: AppAuthUser | null): boolean =>
    Boolean(user && user.providerData.some((p) => p.providerId === 'password') && !user.emailVerified);

  const bootstrapAuthenticatedUser = async (user: AppAuthUser) => {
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

    // Do NOT create users or user_private_info rows until consent is accepted
    setProfile(existing.profile);
    setPrivateInfo(existing.privateInfo);
    if (isAdminPathRequested()) {
      setCurrentView('admin_dashboard');
    } else {
      setCurrentView('dpdp_consent');
    }
  };

  // Listen to Supabase Auth state
  useEffect(() => {
    let cancelled = false;
    let activeUid: string | null = null;

    const handleSessionUser = async (rawUser: import('@supabase/supabase-js').User | null) => {
      if (cancelled) return;
      const user = toAppAuthUser(rawUser);
      setCachedAuthUser(user);
      setFirebaseUser(user);

      if (!user) {
        activeUid = null;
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
        setAiAssistantThreads([]);
        setAiLaunchConfig(null);
        setTrainerCopilotLaunch(null);
        setBuilderDietPreset(null);
        setBuilderWorkoutPreset(null);
        setTrainerSharedMeals([]);
        setTrainerSharedWorkouts([]);
        setTrainerSharedProgress([]);
        setTrainerSharedCheckIns([]);
        setTrainerSharedAdherence([]);
        setRawNotifications([]);
        setOwnWorkoutPlansLoaded(false);
        setEditingWorkoutPlan(null);
        setLastAiGeneratedWorkoutPlan(null);
        setLastWeeklyCheckResult(null);
        setWeeklySummaries([]);
        setPlanRevisions([]);
        setWeeklyAdaptationJobs([]);
        setTrainerSharedWeeklySummaries([]);
        setTrainerClientPlanRevisions([]);
        autoTriggeredWeekRef.current = '';
        resetAnalyticsUser();
        const hasInviteParams =
          Boolean(pendingInviteRef.current.invite || pendingInviteRef.current.coach) ||
          (typeof window !== 'undefined' &&
            (window.location.search.includes('invite=') || window.location.search.includes('coach=')));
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
        if (user.email) pendingEmailRef.current = user.email;
        setProfile(null);
        setPrivateInfo(null);
        const draft = loadOnboardingDraft();
        setCurrentView(draft.trainerAuthIntent ? 'trainer_auth' : 'auth_account');
        setAuthLoading(false);
        return;
      }

      setEmailVerificationPending(false);
      // Avoid redundant full bootstrap on silent token refresh for the same verified user if profile is loaded
      if (activeUid === user.uid && profile?.uid === user.uid) {
        setAuthLoading(false);
        return;
      }
      activeUid = user.uid;
      try {
        await bootstrapAuthenticatedUser(user);
      } catch (err) {
        console.error(err);
        captureError(err, { scope: 'auth_bootstrap' });
        showToast('Could not load your profile. Please refresh.', 'error');
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    };

    supabase.auth
      .getSession()
      .then(({ data }) => handleSessionUser(data.session?.user ?? null))
      .catch(() => {
        if (!cancelled) setAuthLoading(false);
      });

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryRef.current = true;
        setPasswordRecoveryActive(true);
        setCurrentView('auth_reset_password');
      }
      if (event === 'TOKEN_REFRESHED' && activeUid && session?.user?.id === activeUid) {
        const mapped = toAppAuthUser(session.user);
        setCachedAuthUser(mapped);
        setFirebaseUser(mapped);
        return;
      }
      void handleSessionUser(session?.user ?? null);
    });

    return () => {
      cancelled = true;
      authSub.subscription.unsubscribe();
    };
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

  // Native deep links: trainer invites, auth callback results (OAuth / email confirm / recovery)
  useEffect(() => {
    const applyInvite = (detail: InviteDeepLinkDetail | null) => {
      if (!detail || (!detail.invite && !detail.coach)) return;
      pendingInviteRef.current = { invite: detail.invite, coach: detail.coach };
      setPendingInviteId(detail.invite);
      setPendingCoachParam(detail.coach);
      setCurrentView(getCachedAuthUser() ? 'connect_trainer' : 'trainer_invite');
    };
    const onInvite = (e: Event) => applyInvite((e as CustomEvent<InviteDeepLinkDetail>).detail);
    const onAuthError = (e: Event) => {
      const message = (e as CustomEvent<{ message?: string }>).detail?.message;
      showToast(message || 'That sign-in link could not be used. Please try again.', 'error');
    };
    const onAuthSuccess = (e: Event) => {
      const type = (e as CustomEvent<{ type?: string }>).detail?.type;
      if (type === 'signup' || type === 'email') showToast('Email verified. Welcome to Calotrix!', 'success');
    };
    const onPushOpen = (e: Event) => {
      const target = (e as CustomEvent<PushOpenDetail>).detail?.targetView || '';
      if (!getCachedAuthUser()) return;
      if (/^(client|trainer)_[a-z_]+$/.test(target)) setCurrentView(target as AppView);
    };
    applyInvite(takePendingInviteDeepLink());
    window.addEventListener(PUSH_OPEN_EVENT, onPushOpen);
    window.addEventListener(DEEP_LINK_INVITE_EVENT, onInvite);
    window.addEventListener(DEEP_LINK_AUTH_ERROR_EVENT, onAuthError);
    window.addEventListener(DEEP_LINK_AUTH_SUCCESS_EVENT, onAuthSuccess);
    return () => {
      window.removeEventListener(PUSH_OPEN_EVENT, onPushOpen);
      window.removeEventListener(DEEP_LINK_INVITE_EVENT, onInvite);
      window.removeEventListener(DEEP_LINK_AUTH_ERROR_EVENT, onAuthError);
      window.removeEventListener(DEEP_LINK_AUTH_SUCCESS_EVENT, onAuthSuccess);
    };
  }, [showToast]);

  // Native push: register this device once the user is signed in and has consented.
  useEffect(() => {
    if (!firebaseUser || emailVerificationPending || !profile?.dpdpConsentAt) return;
    void registerPushForUser().catch((err) => captureError(err, { scope: 'push_register' }));
  }, [firebaseUser?.uid, emailVerificationPending, Boolean(profile?.dpdpConsentAt)]);

  const isTrainerActive = Boolean(
    profile?.role === 'trainer' || profile?.role === 'both' || profile?.activeMode === 'trainer'
  );

  // Attach Supabase queries, Realtime channels, and local mutation subscriptions ONLY when authenticated, verified, AND DPDP consent accepted
  useEffect(() => {
    if (!firebaseUser || emailVerificationPending || !profile?.dpdpConsentAt) return;
    const uid = firebaseUser.uid;
    let cancelled = false;
    const bySecDesc = (a: { createdAt?: unknown }, b: { createdAt?: unknown }) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    };
    const byUpdatedDesc = (a: { updatedAt?: unknown }, b: { updatedAt?: unknown }) => {
      const ta = (a.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    };

    // Session-cached system catalog fetches (avoid permanent listeners on static catalogs)
    const winCache = window as unknown as {
      __calotrixSystemFoods?: FoodItem[];
      __calotrixSystemExercises?: ExerciseDef[];
    };
    if (winCache.__calotrixSystemFoods) {
      setFirestoreSystemFoods(winCache.__calotrixSystemFoods);
    } else {
      void Promise.resolve(
        supabase.from('foods').select('*').eq('owner_id', 'system').limit(500)
      )
        .then(({ data }) => {
          const items = (data || []).map((r) => rowToDomain<FoodItem>('foods', r as Record<string, unknown>));
          winCache.__calotrixSystemFoods = items;
          if (!cancelled) setFirestoreSystemFoods(items);
        })
        .catch(() => {});
    }

    if (winCache.__calotrixSystemExercises) {
      setFirestoreSystemExercises(winCache.__calotrixSystemExercises);
    } else {
      void Promise.resolve(
        supabase.from('exercises').select('*').eq('owner_id', 'system').limit(500)
      )
        .then(({ data }) => {
          const items = (data || []).map((r) =>
            rowToDomain<ExerciseDef>('exercises', r as Record<string, unknown>)
          );
          winCache.__calotrixSystemExercises = items;
          if (!cancelled) setFirestoreSystemExercises(items);
        })
        .catch(() => {});
    }

    const reloaders = new Map<string, () => Promise<void>>();
    const registerTable = (table: string, loader: () => Promise<void>) => {
      reloaders.set(table, loader);
      void loader();
    };

    registerTable('users', async () => {
      const { data, error } = await supabase.from('users').select('*').eq('uid', uid).maybeSingle();
      if (error) {
        try {
          handleDatabaseError(error, OperationType.GET, `users/${uid}`);
        } catch {
          return;
        }
      }
      if (!cancelled && data) setProfile(rowToDomain<UserProfile>('users', data as Record<string, unknown>));
    });

    registerTable('user_private_info', async () => {
      const { data, error } = await supabase
        .from('user_private_info')
        .select('*')
        .eq('uid', uid)
        .maybeSingle();
      if (error) {
        try {
          handleDatabaseError(error, OperationType.GET, `user_private_info/${uid}`);
        } catch {
          return;
        }
      }
      if (!cancelled && data) {
        setPrivateInfo(rowToDomain<UserPrivateInfo>('user_private_info', data as Record<string, unknown>));
      }
    });

    registerTable('meal_logs', async () => {
      const { data, error } = await supabase.from('meal_logs').select('*').eq('user_id', uid).limit(250);
      if (error || cancelled) return;
      setMealLogs(
        (data || []).map((r) => rowToDomain<MealLog>('meal_logs', r as Record<string, unknown>)).sort(bySecDesc)
      );
    });

    registerTable('saved_meals', async () => {
      const { data, error } = await supabase.from('saved_meals').select('*').eq('user_id', uid).limit(100);
      if (error || cancelled) return;
      setSavedMeals(
        (data || []).map((r) => rowToDomain<SavedMeal>('saved_meals', r as Record<string, unknown>)).sort(bySecDesc)
      );
    });

    registerTable('water_logs', async () => {
      const { data, error } = await supabase.from('water_logs').select('*').eq('user_id', uid).limit(180);
      if (error || cancelled) return;
      setWaterLogs((data || []).map((r) => rowToDomain<WaterLog>('water_logs', r as Record<string, unknown>)));
    });

    registerTable('foods', async () => {
      const { data, error } = await supabase
        .from('foods')
        .select('*')
        .eq('owner_id', uid)
        .is('deleted_at', null)
        .limit(200);
      if (error || cancelled) return;
      setCustomFoods(
        (data || [])
          .map((r) => rowToDomain<FoodItem>('foods', r as Record<string, unknown>))
          .filter((f) => !f.deletedAt)
      );
    });

    registerTable('food_favorites', async () => {
      const { data, error } = await supabase
        .from('food_favorites')
        .select('*')
        .eq('user_id', uid)
        .limit(250);
      if (error || cancelled) return;
      setFoodFavorites(
        (data || []).map((r) => rowToDomain<FoodFavoriteRecord>('food_favorites', r as Record<string, unknown>))
      );
    });

    registerTable('food_recents', async () => {
      const { data, error } = await supabase
        .from('food_recents')
        .select('*')
        .eq('user_id', uid)
        .order('last_used_at', { ascending: false })
        .limit(120);
      if (error || cancelled) return;
      setFoodRecents(
        (data || []).map((r) => rowToDomain<FoodRecentRecord>('food_recents', r as Record<string, unknown>))
      );
    });

    registerTable('recipes', async () => {
      const { data, error } = await supabase.from('recipes').select('*').eq('owner_id', uid).limit(120);
      if (error || cancelled) return;
      setUserRecipes((data || []).map((r) => rowToDomain<Recipe>('recipes', r as Record<string, unknown>)));
    });

    registerTable('recipe_bookmarks', async () => {
      const { data, error } = await supabase
        .from('recipe_bookmarks')
        .select('*')
        .eq('user_id', uid)
        .limit(120);
      if (error || cancelled) return;
      setBookmarkedRecipeIds(
        (data || []).map((r) => String((r as Record<string, unknown>).recipe_id ?? ''))
      );
    });

    registerTable('workout_plans', async () => {
      const { data, error } = await supabase
        .from('workout_plans')
        .select('*')
        .or(`owner_id.eq.${uid},client_id.eq.${uid}`)
        .limit(120);
      if (error || cancelled) return;
      setWorkoutPlans(
        (data || []).map((r) => rowToDomain<WorkoutPlan>('workout_plans', r as Record<string, unknown>))
      );
      setOwnWorkoutPlansLoaded(true);
    });

    registerTable('diet_plans', async () => {
      const { data, error } = await supabase
        .from('diet_plans')
        .select('*')
        .or(`owner_id.eq.${uid},client_id.eq.${uid}`)
        .limit(120);
      if (error || cancelled) return;
      setDietPlans((data || []).map((r) => rowToDomain<DietPlan>('diet_plans', r as Record<string, unknown>)));
    });

    registerTable('workout_sessions', async () => {
      const { data, error } = await supabase
        .from('workout_sessions')
        .select('*')
        .eq('user_id', uid)
        .limit(120);
      if (error || cancelled) return;
      setWorkoutSessions(
        (data || [])
          .map((r) => rowToDomain<WorkoutSession>('workout_sessions', r as Record<string, unknown>))
          .sort(bySecDesc)
      );
    });

    registerTable('progress_logs', async () => {
      const { data, error } = await supabase
        .from('progress_logs')
        .select('*')
        .eq('user_id', uid)
        .order('log_date', { ascending: false })
        .limit(365);
      if (error || cancelled) return;
      setProgressLogs(
        (data || [])
          .map((r) => rowToDomain<ProgressLog>('progress_logs', r as Record<string, unknown>))
          .sort((a, b) => a.logDate.localeCompare(b.logDate))
      );
    });

    registerTable('weekly_check_ins', async () => {
      const { data, error } = await supabase
        .from('weekly_check_ins')
        .select('*')
        .eq('user_id', uid)
        .limit(60);
      if (error || cancelled) return;
      setWeeklyCheckIns(
        (data || [])
          .map((r) => rowToDomain<WeeklyCheckIn>('weekly_check_ins', r as Record<string, unknown>))
          .sort(bySecDesc)
      );
    });

    registerTable('trainer_links', async () => {
      const [clientRes, trainerRes] = await Promise.all([
        supabase.from('trainer_links').select('*').eq('client_id', uid).limit(20),
        isTrainerActive
          ? supabase.from('trainer_links').select('*').eq('trainer_id', uid).limit(120)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (cancelled) return;
      if (!clientRes.error) {
        setClientLinks(
          (clientRes.data || []).map((r) =>
            rowToDomain<TrainerLink>('trainer_links', r as Record<string, unknown>)
          )
        );
      }
      if (isTrainerActive) {
        if (!trainerRes.error) {
          setTrainerClientLinks(
            (trainerRes.data || []).map((r) =>
              rowToDomain<TrainerLink>('trainer_links', r as Record<string, unknown>)
            )
          );
        }
      } else {
        setTrainerClientLinks([]);
      }
    });

    registerTable('chat_threads', async () => {
      const { data, error } = await supabase
        .from('chat_threads')
        .select('*')
        .or(`client_id.eq.${uid},trainer_id.eq.${uid}`)
        .limit(120);
      if (error || cancelled) return;
      setChatThreads(
        (data || []).map((r) => rowToDomain<ChatThread>('chat_threads', r as Record<string, unknown>))
      );
    });

    registerTable('daily_adherence', async () => {
      const { data, error } = await supabase
        .from('daily_adherence')
        .select('*')
        .eq('user_id', uid)
        .limit(120);
      if (error || cancelled) return;
      setDailyAdherenceLogs(
        (data || []).map((r) => rowToDomain<DailyAdherence>('daily_adherence', r as Record<string, unknown>))
      );
    });

    registerTable('notifications', async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', uid)
        .limit(60);
      if (error || cancelled) return;
      setRawNotifications(
        (data || [])
          .map((r) => rowToDomain<AppNotification>('notifications', r as Record<string, unknown>))
          .sort(bySecDesc)
      );
    });

    registerTable('ai_assistant_threads', async () => {
      const { data, error } = await supabase
        .from('ai_assistant_threads')
        .select('*')
        .eq('user_id', uid)
        .limit(30);
      if (error || cancelled) return;
      setAiAssistantThreads(
        (data || [])
          .map((r) => rowToDomain<AiAssistantThread>('ai_assistant_threads', r as Record<string, unknown>))
          .sort(byUpdatedDesc)
      );
    });

    registerTable('weekly_summaries', async () => {
      const { data, error } = await supabase
        .from('weekly_summaries')
        .select('*')
        .eq('user_id', uid)
        .limit(40);
      if (error || cancelled) return;
      setWeeklySummaries(
        (data || [])
          .map((r) => rowToDomain<WeeklySummaryRecord>('weekly_summaries', r as Record<string, unknown>))
          .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
      );
    });

    registerTable('plan_revisions', async () => {
      const { data, error } = await supabase
        .from('plan_revisions')
        .select('*')
        .eq('user_id', uid)
        .limit(60);
      if (error || cancelled) return;
      setPlanRevisions(
        (data || [])
          .map((r) => rowToDomain<PlanRevisionRecord>('plan_revisions', r as Record<string, unknown>))
          .sort(bySecDesc)
      );
    });

    registerTable('weekly_adaptation_jobs', async () => {
      const { data, error } = await supabase
        .from('weekly_adaptation_jobs')
        .select('*')
        .eq('user_id', uid)
        .limit(24);
      if (error || cancelled) return;
      setWeeklyAdaptationJobs(
        (data || [])
          .map((r) =>
            rowToDomain<WeeklyAdaptationJobRecord>('weekly_adaptation_jobs', r as Record<string, unknown>)
          )
          .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
      );
    });

    if (isTrainerActive) {
      registerTable('trainer_notes', async () => {
        const { data, error } = await supabase
          .from('trainer_notes')
          .select('*')
          .eq('trainer_id', uid)
          .limit(200);
        if (error || cancelled) return;
        setTrainerNotes(
          (data || [])
            .map((r) => rowToDomain<TrainerNote>('trainer_notes', r as Record<string, unknown>))
            .sort(bySecDesc)
        );
      });

      registerTable('pending_invites', async () => {
        const { data, error } = await supabase
          .from('pending_invites')
          .select('*')
          .eq('trainer_id', uid)
          .limit(80);
        if (error || cancelled) return;
        setPendingInvites(
          (data || []).map((r) => rowToDomain<PendingInvite>('pending_invites', r as Record<string, unknown>))
        );
      });

      registerTable('commission_ledger', async () => {
        const { data, error } = await supabase
          .from('commission_ledger')
          .select('*')
          .eq('trainer_id', uid)
          .limit(120);
        if (error || cancelled) return;
        setCommissionEntries(
          (data || []).map((r) =>
            rowToDomain<CommissionEntry>('commission_ledger', r as Record<string, unknown>)
          )
        );
      });
    } else {
      setTrainerNotes([]);
      setPendingInvites([]);
      setCommissionEntries([]);
    }

    const unsubs: Array<() => void> = [];
    for (const [table, reload] of reloaders.entries()) {
      unsubs.push(
        subscribeTableChange(table, () => {
          void reload();
        })
      );
    }

    const channel = supabase.channel(`calotrix-user-${uid}-${isTrainerActive ? 'trainer' : 'client'}`);
    for (const [table, reload] of reloaders.entries()) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => {
          void reload();
        }
      );
    }
    channel.subscribe();

    return () => {
      cancelled = true;
      setOwnWorkoutPlansLoaded(false);
      unsubs.forEach((u) => u());
      void supabase.removeChannel(channel);
    };
  }, [firebaseUser, emailVerificationPending, verifiedTick, Boolean(profile?.dpdpConsentAt), isTrainerActive]);

  const activeLinkedClientIds = useMemo(
    () =>
      trainerClientLinks
        .filter((l) => l.status === 'active')
        .map((l) => l.clientId)
        .sort()
        .join(','),
    [trainerClientLinks]
  );

  // Attach trainer-shared queries ONLY when the signed-in user has active linked clients
  useEffect(() => {
    if (!firebaseUser || emailVerificationPending || !profile?.dpdpConsentAt) return;
    if (!activeLinkedClientIds) {
      setTrainerSharedMeals([]);
      setTrainerSharedWorkouts([]);
      setTrainerSharedProgress([]);
      setTrainerSharedCheckIns([]);
      setTrainerSharedAdherence([]);
      setTrainerSharedWeeklySummaries([]);
      setTrainerClientPlanRevisions([]);
      return;
    }

    let cancelled = false;
    const uid = firebaseUser.uid;
    const activeSet = new Set(activeLinkedClientIds.split(',').filter(Boolean));
    const byRevDesc = (a: { createdAt?: unknown }, b: { createdAt?: unknown }) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    };

    const reloadSharedTable = new Map<string, () => Promise<void>>();
    const registerShared = (table: string, loader: () => Promise<void>) => {
      reloadSharedTable.set(table, loader);
      void loader();
    };

    registerShared('meal_logs', async () => {
      const { data, error } = await supabase
        .from('meal_logs')
        .select('*')
        .eq('trainer_id', uid)
        .eq('shared_with_trainer', true)
        .limit(300);
      if (error || cancelled) return;
      setTrainerSharedMeals(
        (data || [])
          .map((r) => rowToDomain<MealLog>('meal_logs', r as Record<string, unknown>))
          .filter((m) => activeSet.has(m.userId))
      );
    });

    registerShared('workout_sessions', async () => {
      const { data, error } = await supabase
        .from('workout_sessions')
        .select('*')
        .eq('trainer_id', uid)
        .eq('shared_with_trainer', true)
        .limit(250);
      if (error || cancelled) return;
      setTrainerSharedWorkouts(
        (data || [])
          .map((r) => rowToDomain<WorkoutSession>('workout_sessions', r as Record<string, unknown>))
          .filter((w) => activeSet.has(w.userId))
      );
    });

    registerShared('progress_logs', async () => {
      const { data, error } = await supabase
        .from('progress_logs')
        .select('*')
        .eq('trainer_id', uid)
        .eq('shared_with_trainer', true)
        .limit(250);
      if (error || cancelled) return;
      setTrainerSharedProgress(
        (data || [])
          .map((r) => rowToDomain<ProgressLog>('progress_logs', r as Record<string, unknown>))
          .filter((p) => activeSet.has(p.userId))
      );
    });

    registerShared('weekly_check_ins', async () => {
      const { data, error } = await supabase
        .from('weekly_check_ins')
        .select('*')
        .eq('trainer_id', uid)
        .eq('shared_with_trainer', true)
        .limit(120);
      if (error || cancelled) return;
      setTrainerSharedCheckIns(
        (data || [])
          .map((r) => rowToDomain<WeeklyCheckIn>('weekly_check_ins', r as Record<string, unknown>))
          .filter((c) => activeSet.has(c.userId))
      );
    });

    registerShared('daily_adherence', async () => {
      const { data, error } = await supabase
        .from('daily_adherence')
        .select('*')
        .eq('trainer_id', uid)
        .eq('shared_with_trainer', true)
        .limit(250);
      if (error || cancelled) return;
      setTrainerSharedAdherence(
        (data || [])
          .map((r) => rowToDomain<DailyAdherence>('daily_adherence', r as Record<string, unknown>))
          .filter((a) => activeSet.has(a.userId))
      );
    });

    registerShared('weekly_summaries', async () => {
      const { data, error } = await supabase
        .from('weekly_summaries')
        .select('*')
        .eq('trainer_id', uid)
        .eq('shared_with_trainer', true)
        .limit(120);
      if (error || cancelled) return;
      setTrainerSharedWeeklySummaries(
        (data || [])
          .map((r) => rowToDomain<WeeklySummaryRecord>('weekly_summaries', r as Record<string, unknown>))
          .filter((w) => activeSet.has(w.userId))
          .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
      );
    });

    registerShared('plan_revisions', async () => {
      const { data, error } = await supabase
        .from('plan_revisions')
        .select('*')
        .eq('trainer_id', uid)
        .limit(120);
      if (error || cancelled) return;
      setTrainerClientPlanRevisions(
        (data || [])
          .map((r) => rowToDomain<PlanRevisionRecord>('plan_revisions', r as Record<string, unknown>))
          .filter((r) => activeSet.has(r.userId))
          .sort(byRevDesc)
      );
    });

    const unsubs: Array<() => void> = [];
    for (const [table, reload] of reloadSharedTable.entries()) {
      unsubs.push(
        subscribeTableChange(table, () => {
          void reload();
        })
      );
    }

    const channel = supabase.channel(`calotrix-trainer-shared-${uid}`);
    for (const [table, reload] of reloadSharedTable.entries()) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `trainer_id=eq.${uid}` },
        () => {
          void reload();
        }
      );
    }
    channel.subscribe();

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
      void supabase.removeChannel(channel);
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

  const signInWithOAuthProvider = async (provider: 'google' | 'apple') => {
    if (!ensurePreAuthConsent()) return;
    if (isNativeApp()) {
      try {
        await startNativeOAuth(provider);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Sign-in could not be started.', 'error');
      }
      return;
    }
    const isInIframe = (() => {
      try {
        return typeof window !== 'undefined' && window.self !== window.top;
      } catch {
        return true;
      }
    })();

    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: window.location.origin,
          skipBrowserRedirect: isInIframe,
        },
      });
      if (error) throw error;
      if (isInIframe && data?.url) {
        const popup = window.open(data.url, '_blank', 'width=520,height=640');
        if (!popup) {
          window.location.href = data.url;
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : provider === 'apple'
            ? 'Apple sign-in could not be completed.'
            : 'Sign-in was cancelled or failed.';
      showToast(msg, 'error');
    }
  };

  const signInWithGoogle = async () => signInWithOAuthProvider('google');

  const signInWithApple = async () => signInWithOAuthProvider('apple');

  const signInWithEmail = async (email: string, password: string) => {
    if (!ensurePreAuthConsent()) return;
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      showToast('Signed in to Calotrix', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid email or password.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const signUpWithEmail = async (name: string, email: string, password: string) => {
    if (!ensurePreAuthConsent()) return;
    const normalizedEmail = email.trim();
    pendingEmailRef.current = normalizedEmail;
    try {
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: name.trim() ? { full_name: name.trim() } : undefined,
          emailRedirectTo: getAuthRedirectUrl(),
        },
      });
      if (error) throw error;
      if (!data.session) {
        setEmailVerificationPending(true);
        showToast('Account created! Check your inbox to verify your email.', 'success');
      } else {
        setEmailVerificationPending(false);
        showToast('Account created! Signed in to Calotrix.', 'success');
      }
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
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: getAuthRedirectUrl(),
      });
      if (error) throw error;
      showToast('Password reset link sent to your email.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send reset email.';
      showToast(msg, 'error');
    }
  };

  const updatePassword = async (newPassword: string) => {
    if (newPassword.length < 8) {
      showToast('Use at least 8 characters for your new password.', 'error');
      throw new Error('Password too short');
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      showToast(error.message || 'Could not update your password.', 'error');
      throw error;
    }
    passwordRecoveryRef.current = false;
    setPasswordRecoveryActive(false);
    showToast('Password updated. You are signed in.', 'success');
    if (profile) routeAfterProfileLoad(profile);
    else setCurrentView('welcome');
  };

  const resendEmailVerification = async () => {
    const email = pendingEmailRef.current || firebaseUser?.email || getCachedAuthUser()?.email || '';
    if (!email) {
      showToast('Enter your email address to resend verification.', 'error');
      return;
    }
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: getAuthRedirectUrl() },
      });
      if (error) throw error;
      showToast('Verification link resent to your email.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not resend verification email.';
      showToast(msg, 'error');
    }
  };

  const reloadFirebaseUser = async () => {
    try {
      await supabase.auth.refreshSession().catch(() => {});
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      const refreshed = toAppAuthUser(data.user);
      if (refreshed) {
        setCachedAuthUser(refreshed);
        setFirebaseUser(refreshed);
      }
      if (refreshed?.emailVerified) {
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

  const startPhoneOtp = async (phoneE164: string, _containerId: string) => {
    if (!ensurePreAuthConsent()) return;
    const phone = phoneE164.trim();
    pendingPhoneRef.current = phone;
    try {
      const { error } = await supabase.auth.signInWithOtp({ phone });
      if (error) throw error;
      showToast('OTP sent to your phone.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send phone OTP.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const confirmPhoneOtp = async (code: string) => {
    const phone = pendingPhoneRef.current;
    if (!phone) {
      showToast('Request an OTP first.', 'error');
      return;
    }
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone,
        token: code.trim(),
        type: 'sms',
      });
      if (error) throw error;
      pendingPhoneRef.current = '';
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
    passwordRecoveryRef.current = false;
    setPasswordRecoveryActive(false);
    await unregisterPushForUser().catch(() => {});
    await logOutPurchasesUser().catch(() => {});
    await supabase.auth.signOut().catch(() => {});
    setCachedAuthUser(null);
    resetAnalyticsUser();
    setCurrentView('welcome');
    showToast('Signed out', 'info');
  };

  const deleteAccount = async () => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    try {
      let deletedOnServer = false;
      try {
        await apiRequest<{ ok: boolean }>('/api/account/delete', {
          method: 'POST',
          authMode: 'required',
        });
        deletedOnServer = true;
      } catch {
        await deleteAllUserAccountData(uid);
      }
      clearWorkoutDraft(uid);
      resetOnboardingDraft();
      await supabase.auth.signOut().catch(() => {});
      setCachedAuthUser(null);
      resetAnalyticsUser();
      setCurrentView('welcome');
      showToast(
        deletedOnServer
          ? 'Account and all data permanently deleted.'
          : 'All your Calotrix data was deleted.',
        'info'
      );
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

  const favoriteFoodIds = useMemo(() => {
    const ids = new Set<string>();
    foodFavorites.forEach((fav) => {
      if (fav.foodId) ids.add(fav.foodId);
    });
    customFoods.forEach((f) => {
      if (f.isFavorite && !f.deletedAt) ids.add(f.id);
    });
    return Array.from(ids);
  }, [foodFavorites, customFoods]);

  const flushFoodSyncQueue = useCallback(async () => {
    if (!firebaseUser?.uid) return;
    const result = await flushOfflineFoodQueue({
      syncMealLog: (payload) => createMealLog({ ...payload, skipOfflineQueue: true }),
      syncWaterLog: (payload) => setWaterMlLog({ ...payload, skipOfflineQueue: true }),
    });
    setPendingOfflineSyncCount(result.remaining);
    if (result.synced > 0) {
      showToast(`Synced ${result.synced} offline food log${result.synced > 1 ? 's' : ''}.`, 'success');
    }
  }, [firebaseUser?.uid, showToast]);

  useEffect(() => {
    const refreshQueueCount = () => setPendingOfflineSyncCount(getPendingOfflineSyncCount());
    const handleOnline = () => {
      setIsOnline(true);
      void flushFoodSyncQueue();
    };
    const handleOffline = () => {
      setIsOnline(false);
      refreshQueueCount();
    };
    const unsubMeal = subscribeTableChange('meal_logs', refreshQueueCount);
    const unsubWater = subscribeTableChange('water_logs', refreshQueueCount);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }
    if (firebaseUser?.uid && (typeof navigator === 'undefined' || navigator.onLine !== false) && getPendingOfflineSyncCount() > 0) {
      void flushFoodSyncQueue();
    }
    return () => {
      unsubMeal();
      unsubWater();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
    };
  }, [firebaseUser?.uid, flushFoodSyncQueue]);

  const allFoods = useMemo(() => {
    const favSet = new Set(favoriteFoodIds);
    const byId = new Map<string, FoodItem>();
    VERIFIED_INDIAN_FOODS.forEach((f) => byId.set(f.id, f));
    firestoreSystemFoods.forEach((f) => {
      if (!f.deletedAt) byId.set(f.id, f);
    });
    const activeCustom = customFoods.filter((f) => !f.deletedAt);
    activeCustom.forEach((f) => byId.set(f.id, f));
    return [
      ...activeCustom.map((f) => ({ ...f, isFavorite: favSet.has(f.id) || Boolean(f.isFavorite) })),
      ...Array.from(byId.values())
        .filter((f) => f.ownerId === 'system')
        .map((f) => ({ ...f, isFavorite: favSet.has(f.id) })),
    ];
  }, [customFoods, firestoreSystemFoods, favoriteFoodIds]);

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

  const coachWorkoutPlan = useMemo(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return null;
    const assigned = workoutPlans.filter(
      (p) => !p.isTemplate && p.clientId === uid && p.trainerId && p.trainerId !== uid
    );
    return assigned.find((p) => p.status === 'active') || assigned[0] || null;
  }, [workoutPlans, firebaseUser?.uid]);

  const personalWorkoutPlans = useMemo(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return [];
    return workoutPlans.filter(
      (p) => !p.isTemplate && p.ownerId === uid && (!p.trainerId || p.trainerId === '')
    );
  }, [workoutPlans, firebaseUser?.uid]);

  const activePersonalWorkoutPlan = useMemo(
    () =>
      personalWorkoutPlans.find((p) => p.status === 'active') ||
      personalWorkoutPlans[0] ||
      null,
    [personalWorkoutPlans]
  );

  const activeWorkoutPlan = useMemo(
    () =>
      coachWorkoutPlan ||
      activePersonalWorkoutPlan ||
      workoutPlans.find((p) => !p.isTemplate && p.status === 'active') ||
      workoutPlans.find((p) => !p.isTemplate) ||
      null,
    [coachWorkoutPlan, activePersonalWorkoutPlan, workoutPlans]
  );

  const dietResolution = useMemo(
    () => resolveEffectiveDietPlan(dietPlans, firebaseUser?.uid),
    [dietPlans, firebaseUser?.uid]
  );

  const nutritionReport = useMemo(
    () =>
      analyzeNutritionIntelligence({
        mealLogs,
        profile: profile || {},
        activeDietPlan: dietResolution.activePlan,
      }),
    [mealLogs, profile, dietResolution.activePlan]
  );

  useEffect(() => {
    if (!firebaseUser) return;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`calotrix_trainer_priority_${firebaseUser.uid}`);
        if (raw) {
          setTrainerPriorityConfigState(normalizeTrainerPriorityConfig(JSON.parse(raw)));
        }
      }
    } catch {
      // Ignore storage error
    }
  }, [firebaseUser]);

  const setTrainerPriorityConfig = (next: TrainerPriorityConfig) => {
    const normalized = normalizeTrainerPriorityConfig(next);
    setTrainerPriorityConfigState(normalized);
    try {
      if (typeof localStorage !== 'undefined' && firebaseUser) {
        localStorage.setItem(
          `calotrix_trainer_priority_${firebaseUser.uid}`,
          JSON.stringify(normalized)
        );
      }
    } catch {
      // Ignore storage error
    }
  };

  const trainerAttentionResult = useMemo(() => {
    const tz = profile?.timezone || DEFAULT_TIMEZONE;
    const todayIso = todayDateIso(tz);
    return buildTrainerAttentionQueue({
      links: trainerClientLinks,
      meals: trainerSharedMeals,
      workouts: trainerSharedWorkouts,
      adherence: trainerSharedAdherence,
      progressLogs: trainerSharedProgress,
      checkIns: trainerSharedCheckIns,
      workoutPlans,
      dietPlans,
      chatThreads,
      priorityConfig: trainerPriorityConfig,
      todayIso,
    });
  }, [
    profile?.timezone,
    trainerClientLinks,
    trainerSharedMeals,
    trainerSharedWorkouts,
    trainerSharedAdherence,
    trainerSharedProgress,
    trainerSharedCheckIns,
    workoutPlans,
    dietPlans,
    chatThreads,
    trainerPriorityConfig,
  ]);

  const getTrainerClientIntelligence = (clientId: string) =>
    trainerAttentionResult.reportsByClientId.get(clientId) || null;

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
          experienceLevel: profile.experienceLevel,
          equipmentProfile: profile.equipmentProfile,
          availableDays: profile.preferredWorkoutDays,
          musclePriorities: profile.musclePriorities,
          progressContext,
        });

        const weekNum = plan.weekNumber || progressContext.weekNumber;
        const hasExistingPlan = Boolean(activeWorkoutPlan);
        const shouldContinue =
          resolvedCheckMode === 'sunday_check' &&
          plan.planAction === 'continue' &&
          Boolean(activeWorkoutPlan) &&
          !activeWorkoutPlan?.trainerId &&
          activeWorkoutPlan?.ownerId === firebaseUser.uid;

        let savedAsPendingDraft = false;
        if (shouldContinue && activeWorkoutPlan) {
          // Keep current active plan untouched when Sunday evaluation says continue
        } else if (!hasExistingPlan) {
          // Initial Week 1 bootstrap with no active plan yet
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
            versionMeta: {
              version: 1,
              source: 'ai_coach',
              approvalStatus: 'auto_applied',
              changeSummary: 'Initial personalized Week 1 workout plan',
            },
            ...(plan.intelligenceMeta ? { intelligenceMeta: plan.intelligenceMeta } : {}),
          });
          setSelectedPlanDayIndex(0);
        } else {
          // Active plan already exists: save weekly adaptation strictly as draft pending explicit approval
          savedAsPendingDraft = true;
          const prevVersion = activeWorkoutPlan?.versionMeta?.version || 1;
          await saveWorkoutPlan({
            ownerId: firebaseUser.uid,
            title: `${plan.title} (Draft)`,
            goalTag: plan.goalTag,
            level: plan.level,
            weeksCount: plan.weeksCount,
            startDate: targetStartDate,
            folder: 'AI Plans',
            isTemplate: false,
            status: 'draft',
            days: plan.days,
            versionMeta: {
              version: prevVersion + 1,
              ...(activeWorkoutPlan?.id ? { parentPlanId: activeWorkoutPlan.id } : {}),
              source: 'weekly_adaptive',
              approvalStatus: 'pending',
              changeSummary: plan.adaptationNote || plan.coachSummary || `Week ${weekNum} adaptive draft`,
            },
            ...(plan.intelligenceMeta ? { intelligenceMeta: plan.intelligenceMeta } : {}),
          });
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
                `Week ${weekNum} workout draft is ready for review. Your current plan stays active until approved.`,
            targetView: 'client_workout',
          }).catch(() => {});
        }

        if (!options?.silent) {
          showToast(
            shouldContinue
              ? `Sunday check complete — continuing your current workout split`
              : savedAsPendingDraft
                ? `Saved Week ${weekNum} draft for review — your active plan stays active until approved.`
                : `Week ${weekNum} AI workout plan ready!`,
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

  const generateAndActivateAiDietPlan = async (
    req: DietGenerationRequestPayload
  ): Promise<{ plan: AiGeneratedDietPlan; savedAsDraftDueToTrainerLock: boolean } | null> => {
    if (!firebaseUser || !profile) return null;
    setGeneratingDietPlan(true);
    try {
      const plan = await generateDietPlanWithAI(req);
      setLastAiGeneratedDietPlan(plan);

      const hasTrainerActive = dietResolution.isTrainerAssigned;
      if (!hasTrainerActive) {
        await Promise.all(
          dietPlans
            .filter((d) => !d.isTemplate && d.ownerId === firebaseUser.uid && d.status === 'active')
            .map((d) => saveDietPlan({ ...d, status: 'draft' }, d.id))
        );
      }

      await saveDietPlan({
        ownerId: firebaseUser.uid,
        title: plan.title,
        targetKcal: plan.targetKcal,
        targetProtein: plan.targetProtein,
        targetCarbs: plan.targetCarbs,
        targetFat: plan.targetFat,
        targetFiberG: plan.targetFiberG,
        isVegetarian: plan.isVegetarian,
        folder: 'AI Nutrition',
        startDate: selectedDate,
        isTemplate: false,
        status: hasTrainerActive ? 'draft' : 'active',
        days: plan.days,
        versionMeta: {
          version: 1,
          source: 'ai_coach',
          approvalStatus: hasTrainerActive ? 'pending' : 'auto_applied',
        },
        intelligenceMeta: plan.intelligenceMeta,
      });

      if (!hasTrainerActive) {
        await updateUserProfile(firebaseUser.uid, {
          calorieTarget: plan.targetKcal,
          proteinTarget: plan.targetProtein,
          carbsTarget: plan.targetCarbs,
          fatTarget: plan.targetFat,
          fiberTargetG: plan.targetFiberG,
          ...(req.dietType ? { dietType: req.dietType } : {}),
          ...(req.foodAllergies ? { foodAllergies: req.foodAllergies } : {}),
          ...(req.dislikedFoods ? { dislikedFoods: req.dislikedFoods } : {}),
          ...(req.availableIngredients ? { availableIngredients: req.availableIngredients } : {}),
          ...(req.budgetPreference ? { budgetPreference: req.budgetPreference } : {}),
          ...(req.dailyFoodBudgetInr !== undefined
            ? { dailyFoodBudgetInr: req.dailyFoodBudgetInr }
            : {}),
        }).catch(() => {});
        showToast(`AI diet plan activated (${plan.targetKcal} kcal/day)`, 'success');
      } else {
        showToast(
          'Trainer plan stays active — saved AI diet plan as a draft to share with your coach.',
          'info'
        );
      }

      return { plan, savedAsDraftDueToTrainerLock: hasTrainerActive };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate AI diet plan.';
      showToast(msg, 'error');
      throw err;
    } finally {
      setGeneratingDietPlan(false);
    }
  };

  const runWeeklyCoachingEvaluation = async (
    options?: WeeklyCoachingRunRequestContract & { silent?: boolean }
  ) => {
    if (!firebaseUser) return null;
    setWeeklyCoachingRunning(true);
    try {
      const { silent, ...reqPayload } = options || {};
      const res = await runWeeklyAdaptiveCoachingWithAI({
        timezone: reqPayload.timezone || profile?.timezone || DEFAULT_TIMEZONE,
        ...reqPayload,
      });
      if (!silent) {
        if (res.summary.approvalStatus === 'pending') {
          showToast('Weekly adaptive review saved as a draft for review.', 'success');
        } else if (res.summary.decision === 'more_data_required') {
          showToast('More logged days needed before adjusting targets.', 'info');
        } else {
          showToast('Weekly adaptive review complete — staying on your current plan.', 'success');
        }
      }
      return res;
    } catch (err) {
      if (!options?.silent) {
        showToast(err instanceof Error ? err.message : 'Could not run weekly review.', 'error');
      }
      throw err;
    } finally {
      setWeeklyCoachingRunning(false);
    }
  };

  const decideWeeklyCoachingProposal = async (
    params: WeeklyCoachingDecideRequestContract & { silent?: boolean }
  ) => {
    if (!firebaseUser) return null;
    setWeeklyCoachingDeciding(true);
    try {
      const { silent, ...reqPayload } = params;
      const res = await decideWeeklyAdaptiveCoachingWithAI(reqPayload);
      if (!silent) {
        if (params.action === 'reject') {
          showToast('Proposal rejected — existing active plan kept unchanged.', 'info');
        } else if (params.action === 'edit') {
          showToast('Edits saved & adaptive update activated!', 'success');
        } else {
          showToast('Weekly adaptive update approved & activated!', 'success');
        }
      }
      return res;
    } catch (err) {
      if (!params.silent) {
        showToast(err instanceof Error ? err.message : 'Could not apply decision.', 'error');
      }
      throw err;
    } finally {
      setWeeklyCoachingDeciding(false);
    }
  };

  // Mon-Sun cycle: prepare Week 1 after onboarding and trigger non-destructive Sunday adaptive coaching review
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
      if (needsInitialPlan) {
        generateAndActivateWeeklyAiPlan({
          forceNextWeek: false,
          silent: true,
          checkMode: 'initial',
        }).catch(() => {});
      } else {
        runWeeklyCoachingEvaluation({
          triggerSource: 'scheduled',
          timezone: userTz,
          silent: true,
        }).catch(() => {});
      }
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

  const value: AppContextValue = useMemo(
    () => ({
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
      coachWorkoutPlan,
      personalWorkoutPlans,
      activePersonalWorkoutPlan,
      editingWorkoutPlan,
      setEditingWorkoutPlan,
      openPlanBuilder,
      openTrainerWorkoutBuilder,
      selectedPlanDayIndex,
      setSelectedPlanDayIndex,
      autoGeneratingWorkoutPlan,
      lastAiGeneratedWorkoutPlan,
      lastWeeklyCheckResult,
      generateAndActivateWeeklyAiPlan,
      dietResolution,
      nutritionReport,
      generatingDietPlan,
      lastAiGeneratedDietPlan,
      generateAndActivateAiDietPlan,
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
      updatePassword,
      passwordRecoveryActive,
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
      foodFavorites,
      favoriteFoodIds,
      foodRecents,
      isOnline,
      pendingOfflineSyncCount,
      flushFoodSyncQueue,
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
      aiAssistantThreads,
      aiLaunchConfig,
      setAiLaunchConfig,
      openAiAssistant,
      trainerSharedMeals,
      trainerSharedWorkouts,
      trainerSharedProgress,
      trainerSharedCheckIns,
      trainerSharedAdherence,
      trainerPriorityConfig,
      setTrainerPriorityConfig,
      trainerAttentionQueue: trainerAttentionResult.queue,
      trainerReportsByClientId: trainerAttentionResult.reportsByClientId,
      getTrainerClientIntelligence,
      notifications,
      unreadNotificationCount,
      pendingCoachParam,
      pendingInviteId,
      clearPendingInviteContext,
      onboardingDraft,
      updateOnboardingDraft,
      resetOnboardingDraft,
      completeSelfOnboarding,
      trainerCopilotLaunch,
      setTrainerCopilotLaunch,
      openTrainerCopilot,
      builderDietPreset,
      setBuilderDietPreset,
      builderWorkoutPreset,
      setBuilderWorkoutPreset,
      weeklySummaries,
      planRevisions,
      weeklyAdaptationJobs,
      trainerSharedWeeklySummaries,
      trainerClientPlanRevisions,
      weeklyCoachingRunning,
      weeklyCoachingDeciding,
      runWeeklyCoachingEvaluation,
      decideWeeklyCoachingProposal,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      firebaseUser,
      authLoading,
      emailVerificationPending,
      profile,
      privateInfo,
      isAdmin,
      currentView,
      openLegalView,
      closeLegalView,
      selectedDate,
      selectedMealSlot,
      mealSwapContext,
      selectedRecipe,
      selectedExercise,
      activeWorkoutPlan,
      coachWorkoutPlan,
      personalWorkoutPlans,
      activePersonalWorkoutPlan,
      editingWorkoutPlan,
      openPlanBuilder,
      openTrainerWorkoutBuilder,
      selectedPlanDayIndex,
      autoGeneratingWorkoutPlan,
      lastAiGeneratedWorkoutPlan,
      lastWeeklyCheckResult,
      dietResolution,
      nutritionReport,
      generatingDietPlan,
      lastAiGeneratedDietPlan,
      selectedClientLink,
      importedDraftText,
      importedPlanDraft,
      quickAddOpen,
      toast,
      showToast,
      dismissToast,
      preAuthConsentAccepted,
      mealLogs,
      savedMeals,
      mealSlotConfigs,
      waterLogs,
      customFoods,
      allFoods,
      foodFavorites,
      favoriteFoodIds,
      foodRecents,
      isOnline,
      pendingOfflineSyncCount,
      flushFoodSyncQueue,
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
      aiAssistantThreads,
      aiLaunchConfig,
      openAiAssistant,
      trainerSharedMeals,
      trainerSharedWorkouts,
      trainerSharedProgress,
      trainerSharedCheckIns,
      trainerSharedAdherence,
      trainerPriorityConfig,
      trainerAttentionResult,
      notifications,
      unreadNotificationCount,
      pendingCoachParam,
      pendingInviteId,
      onboardingDraft,
      trainerCopilotLaunch,
      openTrainerCopilot,
      builderDietPreset,
      builderWorkoutPreset,
      weeklySummaries,
      planRevisions,
      weeklyAdaptationJobs,
      trainerSharedWeeklySummaries,
      trainerClientPlanRevisions,
      weeklyCoachingRunning,
      weeklyCoachingDeciding,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
