export type UserRole = 'client' | 'trainer' | 'both';
export type ActiveMode = 'client' | 'trainer';
export type AppearanceMode = 'dark' | 'light' | 'system';
export type BiologicalSex = 'male' | 'female' | 'other';
export type FitnessGoal =
  | 'lose_fat'
  | 'build_muscle'
  | 'maintain'
  | 'recomposition'
  | 'stay_fit'
  | 'eat_better';
export type ActivityLevel =
  | 'sedentary'
  | 'lightly_active'
  | 'moderately_active'
  | 'very_active'
  | 'extremely_active';
export type ProgressRate = 'conservative' | 'moderate' | 'steady';
export type TrainingType = 'strength' | 'cardio' | 'mixed' | 'sports' | 'yoga' | 'other';
export type OnboardingSource = 'self_individual' | 'trainer_assigned' | 'trainer_self';
export type MealSlot = string;
export type MealSource =
  | 'manual'
  | 'ai_photo'
  | 'coach_plan'
  | 'food_search'
  | 'barcode'
  | 'saved_meal'
  | 'recipe';
export type MealStatus = 'planned' | 'logged' | 'eaten' | 'swapped' | 'skipped';
export type TrainerLinkStatus = 'active' | 'disconnected' | 'paused' | 'ended';
export type InviteStatus = 'pending' | 'accepted' | 'expired' | 'cancelled';
export type ExerciseDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';
export type NotificationCategory =
  | 'plans'
  | 'comments'
  | 'alerts'
  | 'checkins'
  | 'invites'
  | 'system';

export interface NotificationPrefs {
  weeklyWorkoutCheck?: boolean;
  plans: boolean;
  comments: boolean;
  alerts: boolean;
  checkins: boolean;
  invites: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  weeklyWorkoutCheck: true,
  plans: true,
  comments: true,
  alerts: true,
  checkins: true,
  invites: true,
};

export const DPDP_CONSENT_VERSION = '2026-12-01';

export const GRIEVANCE_OFFICER = {
  name: 'Calotrix Privacy Grievance Officer',
  email: 'privacy@calotrix.app',
  responseWindow: '24 hours',
  resolutionWindow: '15 days',
};

export const SAFETY_CALORIE_FLOORS: Record<BiologicalSex, number> = {
  male: 1500,
  female: 1200,
  other: 1350,
};

export const BLUEPRINT_LIMITS = {
  DISPLAY_NAME_MAX: 100,
  FOOD_NAME_MAX: 120,
  MEAL_FOOD_NAME_MAX: 150,
  RECIPE_TITLE_MAX: 140,
  CHAT_MESSAGE_MAX: 2000,
  NOTE_MAX: 2000,
  MEDIA_DATA_URL_MAX: 450000,
  REFERRAL_CODE_REGEX: /^[A-Z0-9_\-]{3,32}$/,
};

export interface MealSlotConfig {
  id: string;
  label: string;
  timeLabel: string;
}

export const DEFAULT_MEAL_SLOTS: MealSlotConfig[] = [
  { id: 'breakfast', label: 'Breakfast', timeLabel: '8:00 am' },
  { id: 'lunch', label: 'Lunch', timeLabel: '1:00 pm' },
  { id: 'snack', label: 'Snack', timeLabel: '5:00 pm' },
  { id: 'dinner', label: 'Dinner', timeLabel: '8:30 pm' },
];

export const OPTIONAL_MEAL_SLOT_PRESETS: MealSlotConfig[] = [
  { id: 'early_morning', label: 'Early Morning', timeLabel: '6:30 am' },
  { id: 'mid_morning', label: 'Mid-Morning', timeLabel: '10:30 am' },
  { id: 'pre_workout', label: 'Pre-Workout', timeLabel: '5:30 pm' },
  { id: 'post_workout', label: 'Post-Workout', timeLabel: '7:00 pm' },
  { id: 'bedtime', label: 'Bedtime', timeLabel: '10:00 pm' },
];

export const EXTRA_MEAL_SLOT_PRESETS = OPTIONAL_MEAL_SLOT_PRESETS;

export interface FoodHouseholdMeasure {
  label: string;
  grams: number;
}

export type AppView =
  | 'welcome'
  | 'onboarding_entry'
  | 'onboarding_goal'
  | 'onboarding_age'
  | 'onboarding_sex'
  | 'onboarding_height'
  | 'onboarding_weight'
  | 'onboarding_body_fat'
  | 'onboarding_activity'
  | 'onboarding_training'
  | 'onboarding_movement'
  | 'onboarding_review'
  | 'onboarding_results'
  | 'onboarding_about_you'
  | 'trainer_invite'
  | 'auth_account'
  | 'auth_signin'
  | 'trainer_auth'
  | 'role_choice'
  | 'onboarding_your_body'
  | 'onboarding_preferences'
  | 'onboarding_daily_plan'
  | 'connect_trainer'
  | 'dpdp_consent'
  | 'privacy_policy'
  | 'terms_of_service'
  | 'client_home'
  | 'client_water'
  | 'client_nutrition'
  | 'client_food_search'
  | 'client_ai_photo'
  | 'client_coach_meals'
  | 'client_recipe_detail'
  | 'client_create_recipe'
  | 'client_workout'
  | 'client_workout_player'
  | 'client_exercise_detail'
  | 'client_plan_builder'
  | 'client_progress'
  | 'client_weekly_checkin'
  | 'client_coach_chat'
  | 'client_ai_assistant'
  | 'client_settings'
  | 'client_paywall'
  | 'trainer_today'
  | 'trainer_clients'
  | 'trainer_client_detail'
  | 'trainer_workout_builder'
  | 'trainer_diet_builder'
  | 'trainer_templates'
  | 'trainer_recipes'
  | 'trainer_import_plan'
  | 'trainer_import_review'
  | 'trainer_messages'
  | 'trainer_earnings'
  | 'trainer_invite_client'
  | 'trainer_settings'
  | 'admin_dashboard';

export interface UserProfile {
  uid: string;
  displayName: string;
  photoUrl?: string;
  role: UserRole;
  activeMode: ActiveMode;
  referralCode?: string;
  referralTrainerId?: string;
  trainerBio?: string;
  appearance?: AppearanceMode;
  units?: 'metric' | 'imperial';
  onboardingCompleted?: boolean;
  onboardingSource?: OnboardingSource;
  goal?: FitnessGoal;
  progressRate?: ProgressRate;
  activityLevel?: ActivityLevel;
  trainingType?: TrainingType;
  workoutDurationMin?: number;
  dailyStepsAvg?: number;
  bodyFatPct?: number;
  birthYear?: number;
  sex?: BiologicalSex;
  weightKg?: number;
  targetWeightKg?: number;
  heightCm?: number;
  dietType?: string;
  trainingPlace?: string;
  trainingDaysPerWeek?: number;
  injuries?: string;
  bmr?: number;
  tdee?: number;
  calorieTarget?: number;
  proteinTarget?: number;
  carbsTarget?: number;
  fatTarget?: number;
  fiberTargetG?: number;
  calculationVersion?: string;
  acceptedInviteId?: string;
  trainerAcceptedAt?: unknown;
  streakDays?: number;
  isPro?: boolean;
  proPlan?: 'free' | 'monthly' | 'yearly';
  coachAlerts?: boolean;
  activeTrainerId?: string;
  mealSlots?: MealSlotConfig[];
  waterGoalMl?: number;
  restTimerMuted?: boolean;
  dpdpConsentAt?: unknown;
  dpdpConsentVersion?: string;
  notificationPrefs?: NotificationPrefs;
  timezone?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  payoutUpi: string;
  phone: string;
  updatedAt?: unknown;
}

export interface TrainerCodeEntry {
  code: string;
  trainerUid: string;
  trainerName: string;
  trainerPhotoUrl?: string;
  specialty?: string;
  updatedAt?: unknown;
}

export interface InvitePreview {
  previewId: string;
  inviteId: string;
  trainerUid: string;
  trainerName: string;
  trainerPhotoUrl?: string;
  specialty?: string;
  referralCode: string;
  forRole: 'client';
  expiresAt?: string;
  status: InviteStatus;
  updatedAt?: unknown;
}

export interface InviteValidationResult {
  valid: boolean;
  errorCode?: 'invalid' | 'expired' | 'already_accepted' | 'cancelled' | 'self_referral' | 'rate_limited';
  errorMessage?: string;
  type?: 'personal_invite' | 'trainer_code';
  inviteId?: string;
  referralCode: string;
  trainerUid: string;
  trainerName: string;
  trainerPhotoUrl?: string;
  specialty?: string;
  expiresAt?: string;
}

export interface FoodItem {
  id: string;
  ownerId: string;
  name: string;
  brand?: string;
  servingLabel: string;
  servingGrams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  per100g?: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
  };
  householdMeasures?: FoodHouseholdMeasure[];
  verified?: boolean;
  category?: string;
  barcode?: string;
  isFavorite?: boolean;
  createdAt?: unknown;
}

export interface SavedMealItem {
  foodId?: string;
  foodName: string;
  servingLabel: string;
  grams?: number;
  quantity: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface SavedMeal {
  id: string;
  userId: string;
  name: string;
  defaultSlot: MealSlot;
  items: SavedMealItem[];
  totalCalories: number;
  totalProtein: number;
  totalCarbs: number;
  totalFat: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MealLog {
  id: string;
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  logDate: string; // YYYY-MM-DD
  mealSlot: MealSlot;
  slotLabel?: string;
  mealTime?: string;
  foodName: string;
  servingLabel?: string;
  quantity?: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  source: MealSource;
  status: MealStatus;
  isEstimate?: boolean;
  matchedFoodId?: string;
  replacedPlannedFood?: string;
  photoUrl?: string;
  coachNote?: string;
  trainerComment?: string;
  trainerCommentAt?: unknown;
  trainerCommentBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WaterLog {
  id: string;
  userId: string;
  logDate: string;
  glasses: number;
  amountMl?: number;
  goalMl?: number;
  lastAddedMl?: number;
  updatedAt?: unknown;
}

export interface RecipeIngredientItem {
  foodId: string;
  name: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface Recipe {
  id: string;
  ownerId: string;
  title: string;
  photoUrl?: string;
  servings: number;
  prepMin?: number;
  cookMin?: number;
  mode?: 'calculated' | 'manual';
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  ingredients: string[];
  ingredientItems?: RecipeIngredientItem[];
  steps: string[];
  youtubeUrl?: string;
  tags?: string[];
  isPublic: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlanExercise {
  exerciseId?: string;
  name: string;
  muscleGroup: string;
  sets: number;
  reps: string;
  restSec: number;
  notes?: string;
  videoUrl?: string;
  videoSource?: 'calotrix_3d' | 'trainer';
}

export interface WorkoutPlanDay {
  dayIndex: number;
  label: string;
  focus: string;
  durationMin: number;
  exercises: PlanExercise[];
}

export type WorkoutDay = WorkoutPlanDay;

export type PlanApprovalStatus = 'pending' | 'approved' | 'needs_revision' | 'auto_applied';

export interface PlanVersionMetadata {
  version: number;
  parentPlanId?: string;
  source: 'ai_coach' | 'trainer' | 'client_custom' | 'imported';
  approvalStatus: PlanApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  changeSummary?: string;
}

export interface PlanApprovalRecord {
  planId: string;
  planType: 'workout' | 'diet';
  version: number;
  status: PlanApprovalStatus;
  reviewerId?: string;
  reviewerRole?: 'trainer' | 'client' | 'ai';
  comment?: string;
  decidedAt?: string;
}

export interface WorkoutPlan {
  id: string;
  ownerId: string;
  trainerId?: string;
  clientId?: string;
  title: string;
  folder?: string;
  goalTag?: string;
  level?: string;
  weeksCount: number;
  startDate?: string;
  isTemplate: boolean;
  status: 'active' | 'draft' | 'archived';
  days: WorkoutPlanDay[];
  versionMeta?: PlanVersionMetadata;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SessionSetLog {
  setNumber: number;
  previousLabel?: string;
  weightKg: number;
  reps: number;
  rpe?: number;
  completed: boolean;
}

export interface SessionExerciseLog {
  name: string;
  muscleGroup?: string;
  note?: string;
  sets: SessionSetLog[];
}

export interface WorkoutSession {
  id: string;
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  planId?: string;
  title: string;
  sessionDate: string;
  durationSec: number;
  totalVolumeKg: number;
  prsCount: number;
  exercises: SessionExerciseLog[];
  notes?: string;
  trainerComment?: string;
  trainerCommentAt?: unknown;
  trainerCommentBy?: string;
  createdAt?: unknown;
}

export interface DietMealSlotItem {
  slot: MealSlot;
  slotLabel?: string;
  timeLabel: string;
  summary: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  alternatives?: string[];
  coachNote?: string;
}

export type DietMealItem = DietMealSlotItem;

export interface DietPlanDay {
  dayIndex: number;
  label: string;
  meals: DietMealSlotItem[];
}

export type DietDay = DietPlanDay;

export interface DietPlan {
  id: string;
  ownerId: string;
  trainerId?: string;
  clientId?: string;
  title: string;
  targetKcal: number;
  targetProtein?: number;
  targetCarbs?: number;
  targetFat?: number;
  isVegetarian?: boolean;
  folder?: string;
  startDate?: string;
  isTemplate: boolean;
  status: 'active' | 'draft' | 'archived';
  days: DietPlanDay[];
  versionMeta?: PlanVersionMetadata;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProgressLog {
  id: string;
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  logDate: string;
  weightKg: number;
  waistCm?: number;
  chestCm?: number;
  armsCm?: number;
  notes?: string;
  createdAt?: unknown;
}

export interface WeeklyCheckIn {
  id: string;
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  weekNumber: number;
  weightKg: number;
  waistCm?: number;
  energyLevel: number;
  mood: string;
  frontPhotoId: string;
  sidePhotoId: string;
  backPhotoId: string;
  note: string;
  reviewedByTrainer?: boolean;
  trainerComment?: string;
  trainerCommentAt?: unknown;
  trainerCommentBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrainerLink {
  id: string;
  trainerId: string;
  trainerName: string;
  clientId: string;
  clientName: string;
  clientPhotoUrl?: string;
  clientGoal?: string;
  status: TrainerLinkStatus;
  shareFood: boolean;
  shareWorkouts: boolean;
  shareWeight: boolean;
  sharePhotos: boolean;
  attentionStatus?: 'none' | 'needs_attention' | 'done';
  attentionReason?: string;
  dismissedAlerts?: string[];
  adherencePct?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatThread {
  id: string;
  trainerId: string;
  clientId: string;
  trainerName: string;
  clientName: string;
  lastMessage: string;
  lastMessageAt?: unknown;
  unreadForTrainer: number;
  unreadForClient: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  trainerId?: string;
  clientId?: string;
  senderId: string;
  content: string;
  attachmentType: 'none' | 'meal' | 'workout' | 'photo';
  attachmentLabel?: string;
  attachmentMeta?: string;
  createdAt?: unknown;
}

export interface PendingInvite {
  id: string;
  trainerId: string;
  trainerName?: string;
  clientName: string;
  contact: string;
  referralCode: string;
  inviteToken?: string;
  expiresAt?: string; // YYYY-MM-DD
  acceptedBy?: string;
  acceptedAt?: unknown;
  status: InviteStatus;
  createdAt?: unknown;
}

export interface TrainerNote {
  id: string;
  trainerId: string;
  clientId: string;
  content: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommissionEntry {
  id: string;
  trainerId: string;
  clientName: string;
  joinedLabel: string;
  planName: string;
  amountInr: number;
  commissionInr: number;
  status: 'Paid' | 'Active';
  monthLabel: string;
  createdAt?: unknown;
}

export interface DailyAdherence {
  id: string; // `${userId}_${date}`
  userId: string;
  date: string; // YYYY-MM-DD
  workoutDone: boolean;
  calorieHit: boolean;
  proteinHit: boolean;
  foodLogged: boolean;
  weightLogged?: boolean;
  caloriesConsumed?: number;
  proteinConsumed?: number;
  lastActive?: unknown;
  trainerId: string;
  sharedWithTrainer: boolean;
  updatedAt?: unknown;
}

export interface AppNotification {
  id: string;
  userId: string;
  senderId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  read: boolean;
  targetView?: string;
  relatedId?: string;
  createdAt?: unknown;
}

export interface WeeklyAiSummaryResult {
  isAiGenerated: true;
  disclaimer?: string;
  calorieFloorApplied?: number;
  isMinor?: boolean;
  weekStart: string;
  weekEnd: string;
  summary: string;
  wins: string[];
  focusAreas: string[];
  coachTip: string;
  generatedAt: string;
}

export interface AiDetectedFoodItem {
  id: string;
  name: string;
  servingLabel: string;
  quantity: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  xPercent: number;
  yPercent: number;
  matchedFoodId?: string;
  matchedFoodName?: string;
  matchConfidence?: number;
  isEstimate?: boolean;
}

export interface AiImportedPlanDraft {
  detectedType: 'diet' | 'workout';
  title: string;
  targetKcal: number;
  meals: {
    slot: MealSlot;
    timeLabel: string;
    summary: string;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    isUncertain: boolean;
    uncertainReason?: string;
  }[];
  workoutDays: {
    dayLabel: string;
    focus: string;
    durationMin: number;
    exercises: {
      name: string;
      sets: number;
      reps: string;
      restSec: number;
      isUncertain: boolean;
    }[];
  }[];
}

export type AiParsedPlanResult = AiImportedPlanDraft;

export interface ExerciseDef {
  id: string;
  ownerId?: string;
  name: string;
  muscleGroup: string;
  targetMuscles: string[];
  difficulty: ExerciseDifficulty;
  secondaryMuscles: string;
  equipment: string;
  instructions: string[];
  commonMistakes: string[];
  clipId?: string;
  trainerVideoUrl?: string;
}

export interface AppLimitsConfig {
  freeAiScansPerWeek: number | null;
  freeHistoryDays: number | null;
  freePlanCount: number | null;
  updatedAt?: unknown;
}

export interface WorkoutProgressContextPayload {
  weekNumber: number;
  checkMode?: 'initial' | 'sunday_check' | 'manual_refresh';
  sessionsLast7Days: number;
  sessionsLast14Days: number;
  totalVolumeLast7DaysKg: number;
  avgDurationMin: number;
  recentExerciseHighlights: string[];
  latestWeightKg?: number;
  weightChangeKg?: number;
  latestCheckIn?: {
    weekNumber: number;
    energyLevel: number;
    mood: string;
    note?: string;
  };
  avgCalories7d?: number;
  avgProtein7d?: number;
  foodDaysLogged7d?: number;
  previousPlanTitle?: string;
  previousPlanFocuses?: string[];
  hasProgressData: boolean;
}

export interface AiGeneratedWorkoutPlan {
  isAiGenerated: true;
  disclaimer: string;
  isMinor?: boolean;
  weekNumber?: number;
  planAction?: 'update' | 'continue';
  adaptationNote?: string;
  title: string;
  goalTag: string;
  level: string;
  weeksCount: number;
  coachSummary: string;
  days: WorkoutPlanDay[];
}

export interface AiScanLog {
  id: string;
  userId: string;
  scanType: 'meal_photo' | 'import_plan' | 'weekly_summary' | 'assistant_chat';
  model: string;
  itemCount: number;
  unmatchedFoods?: string[];
  promptTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  estimatedCostInr: number;
  createdAt?: unknown;
}

export type AiAssistantTopicFocus = 'general' | 'nutrition' | 'workout' | 'progress';

export type AiAssistantDraftType =
  | 'diet_plan'
  | 'workout_plan'
  | 'meal_suggestion'
  | 'exercise_substitution'
  | 'goal_adjustment'
  | 'weekly_action_plan';

export type AiAssistantDraftStatus = 'pending' | 'approved' | 'dismissed' | 'edited';

export interface AiAssistantDietPlanPayload {
  title: string;
  targetKcal: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  isVegetarian: boolean;
  days: DietPlanDay[];
}

export interface AiAssistantWorkoutPlanPayload {
  title: string;
  goalTag: string;
  level: string;
  weeksCount: number;
  days: WorkoutPlanDay[];
}

export interface AiAssistantMealSuggestionPayload {
  slot: MealSlot;
  slotLabel: string;
  foodName: string;
  servingLabel: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  isEstimate: boolean;
}

export interface AiAssistantExerciseSubstitutionPayload {
  targetExerciseName: string;
  dayIndex: number;
  reason: string;
  selectedAlternativeIndex?: number;
  alternatives: PlanExercise[];
}

export interface AiAssistantGoalAdjustmentPayload {
  recommendedGoal: FitnessGoal;
  recommendedRate: ProgressRate;
  proposedWeightTargetKg?: number;
  calorieTarget: number;
  proteinTarget: number;
  carbsTarget: number;
  fatTarget: number;
  fiberTargetG: number;
  bmr: number;
  tdee: number;
  calorieFloorApplied: number;
  isMinorBlocked?: boolean;
  safetyNote: string;
  requiresReview?: boolean;
}

export interface AiAssistantWeeklyActionPlanPayload {
  weekLabel: string;
  focusAreas: string[];
  dailyHabits: string[];
  targetSessions: number;
  proteinTargetG: number;
  calorieTarget: number;
}

export type AiAssistantDraft =
  | {
      id: string;
      draftType: 'diet_plan';
      title: string;
      summary: string;
      rationale: string;
      requiresConfirmation: true;
      status: AiAssistantDraftStatus;
      payload: AiAssistantDietPlanPayload;
    }
  | {
      id: string;
      draftType: 'workout_plan';
      title: string;
      summary: string;
      rationale: string;
      requiresConfirmation: true;
      status: AiAssistantDraftStatus;
      payload: AiAssistantWorkoutPlanPayload;
    }
  | {
      id: string;
      draftType: 'meal_suggestion';
      title: string;
      summary: string;
      rationale: string;
      requiresConfirmation: true;
      status: AiAssistantDraftStatus;
      payload: AiAssistantMealSuggestionPayload;
    }
  | {
      id: string;
      draftType: 'exercise_substitution';
      title: string;
      summary: string;
      rationale: string;
      requiresConfirmation: true;
      status: AiAssistantDraftStatus;
      payload: AiAssistantExerciseSubstitutionPayload;
    }
  | {
      id: string;
      draftType: 'goal_adjustment';
      title: string;
      summary: string;
      rationale: string;
      requiresConfirmation: true;
      status: AiAssistantDraftStatus;
      payload: AiAssistantGoalAdjustmentPayload;
    }
  | {
      id: string;
      draftType: 'weekly_action_plan';
      title: string;
      summary: string;
      rationale: string;
      requiresConfirmation: true;
      status: AiAssistantDraftStatus;
      payload: AiAssistantWeeklyActionPlanPayload;
    };

export interface AiAssistantContextSummary {
  goalLabel: string;
  calorieTarget: number;
  proteinTarget: number;
  todayCalories: number;
  todayProtein: number;
  remainingCalories: number;
  remainingProtein: number;
  workoutsLast7Days: number;
  foodDaysLogged7d: number;
  latestWeightKg?: number;
  weightDeltaKg?: number;
  activeWorkoutTitle?: string;
  activeDietTitle?: string;
  missingFields: string[];
}

export interface AiAssistantMessage {
  id: string;
  threadId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  topicFocus?: AiAssistantTopicFocus;
  knownFactsUsed?: string[];
  estimatesNote?: string;
  missingInfoQuestions?: string[];
  suggestedFollowUps?: string[];
  draft?: AiAssistantDraft | null;
  draftStatus?: AiAssistantDraftStatus;
  createdAt?: unknown;
}

export interface AiAssistantThread {
  id: string;
  userId: string;
  title: string;
  topicFocus: AiAssistantTopicFocus;
  lastMessage: string;
  messageCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AiAssistantLaunchConfig {
  topic?: AiAssistantTopicFocus;
  initialPrompt?: string;
  contextExerciseName?: string;
  contextDayIndex?: number;
}

