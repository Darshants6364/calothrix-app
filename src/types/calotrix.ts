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
  isDefault?: boolean;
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
  | 'auth_reset_password'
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
  | 'trainer_copilot'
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
  proTrialUsed?: boolean;
  proTrialExpiresAt?: unknown;
  proPaymentRef?: string;
  proPlanSource?: 'trial' | 'razorpay' | 'admin' | 'trainer_perks' | 'revenuecat';
  coachAlerts?: boolean;
  activeTrainerId?: string;
  mealSlots?: MealSlotConfig[];
  waterGoalMl?: number;
  restTimerMuted?: boolean;
  dpdpConsentAt?: unknown;
  dpdpConsentVersion?: string;
  notificationPrefs?: NotificationPrefs;
  timezone?: string;
  experienceLevel?: WorkoutExperienceLevel;
  equipmentProfile?: EquipmentProfile;
  preferredWorkoutDays?: string[];
  musclePriorities?: string[];
  foodAllergies?: string[];
  dislikedFoods?: string[];
  availableIngredients?: string[];
  budgetPreference?: BudgetPreference;
  dailyFoodBudgetInr?: number;
  nutritionExperienceLevel?: DietCustomizationLevel;
  mealsPerDayPreference?: number;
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

export type FoodQualityStatus =
  | 'verified'
  | 'pending_validation'
  | 'needs_review'
  | 'rejected'
  | 'user_generated';

export interface FoodMicronutrients {
  calciumMg?: number;
  ironMg?: number;
  zincMg?: number;
  sodiumMg?: number;
  potassiumMg?: number;
  magnesiumMg?: number;
  vitaminAUg?: number;
  vitaminCMg?: number;
  vitaminDUg?: number;
  folateUg?: number;
  freeSugarG?: number;
  saturatedFatG?: number;
  cholesterolMg?: number;
}

export interface FoodItem {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  brand?: string;
  source?: string;
  sourceCode?: string;
  scientificName?: string;
  qualityStatus?: FoodQualityStatus;
  defaultUnit?: string;
  servingLabel: string;
  servingGrams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  per100g?: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
  };
  micronutrients?: FoodMicronutrients;
  householdMeasures?: FoodHouseholdMeasure[];
  verified?: boolean;
  preparationState?: PreparationState;
  reliabilityLabel?: FoodReliabilityLabel;
  category?: string;
  barcode?: string;
  isFavorite?: boolean;
  deletedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FoodFavoriteRecord {
  id: string;
  userId: string;
  foodId: string;
  preferredPortionLabel?: string;
  preferredGrams?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FoodRecentRecord {
  id: string;
  userId: string;
  foodId: string;
  lastPortionLabel?: string;
  lastGrams?: number;
  useCount?: number;
  lastUsedAt?: unknown;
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
  fiber?: number;
  preparationState?: PreparationState;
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
  totalFiber?: number;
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
  grams?: number;
  quantity?: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  preparationState?: PreparationState;
  reliabilityLabel?: FoodReliabilityLabel;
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
  clientRequestId?: string;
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
  servingLabel?: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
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
  yieldFactor?: number;
  retentionMode?: 'standard' | 'boiled' | 'steamed' | 'roasted' | 'fried';
  cookedTotalGrams?: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  isEstimatedNutrition?: boolean;
  ingredients: string[];
  ingredientItems?: RecipeIngredientItem[];
  steps: string[];
  youtubeUrl?: string;
  tags?: string[];
  isPublic: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WorkoutExperienceLevel = 'beginner' | 'intermediate' | 'advanced' | 'custom';
export type EquipmentProfile =
  | 'full_gym'
  | 'home_dumbbells'
  | 'home_bodyweight'
  | 'mixed_equipment';
export type WorkoutTrainingStyle =
  | 'hypertrophy'
  | 'strength'
  | 'powerbuilding'
  | 'fat_loss_conditioning'
  | 'athletic_mixed'
  | 'mobility_core'
  | 'custom';

export type MovementPattern =
  | 'horizontal_push'
  | 'vertical_push'
  | 'horizontal_pull'
  | 'vertical_pull'
  | 'squat'
  | 'hinge'
  | 'lunge'
  | 'carry'
  | 'core'
  | 'isolation_arm'
  | 'isolation_leg'
  | 'conditioning'
  | 'mobility'
  | 'full_body';

export const EXERCISE_CATEGORIES = [
  'Chest',
  'Back',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Forearms',
  'Quadriceps',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Abs and core',
  'Full body',
  'Cardio',
  'Mobility and stretching',
] as const;

export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];
export type ExerciseVerificationStatus = 'verified' | 'pending_review' | 'rejected';

export interface RecoveryFeedbackInput {
  readiness?: 'fresh' | 'moderate' | 'fatigued';
  sorenessLevel?: number;
  sleepQuality?: 'poor' | 'average' | 'good';
  note?: string;
}

export interface WorkoutQualityCheckItem {
  id:
    | 'muscle_coverage'
    | 'training_frequency'
    | 'excessive_volume'
    | 'duplicate_exercises'
    | 'session_duration'
    | 'recovery_spacing'
    | 'beginner_suitability';
  label: string;
  status: 'pass' | 'warning';
  detail: string;
  autoFixAvailable?: boolean;
}

export interface WorkoutPlanQualityReport {
  overallStatus: 'optimal' | 'good' | 'needs_attention';
  statusLabel: string;
  estimatedAvgDurationMin: number;
  weeklySetsTotal: number;
  weeklyVolumeByMuscle: Record<string, number>;
  checks: WorkoutQualityCheckItem[];
}

export interface WorkoutPlanIntelligenceMeta {
  experienceMode: WorkoutExperienceLevel;
  equipmentProfile: EquipmentProfile;
  preferredStyle?: string;
  periodizationModel?: string;
  coachSummary?: string;
  adaptationNote?: string;
  recoveryGuidance?: string;
  deloadRecommended?: boolean;
  deloadNote?: string;
  naturalLanguagePrompt?: string;
  availableDays?: string[];
  musclePriorities?: string[];
  qualityReport?: WorkoutPlanQualityReport;
}

export interface ExercisePrRecord {
  exerciseName: string;
  muscleGroup: string;
  bestWeightKg: number;
  bestReps: number;
  estimated1RmKg: number;
  bestVolumeSetKg: number;
  achievedDate: string;
  sessionsLogged: number;
}

export interface WeeklyVolumeTrendPoint {
  weekLabel: string;
  weekStartIso: string;
  sessionsCount: number;
  totalVolumeKg: number;
  totalCompletedSets: number;
  avgRpe?: number;
}

export interface ExerciseProgressionRecommendation {
  exerciseName: string;
  muscleGroup: string;
  action:
    | 'increase_weight'
    | 'increase_reps'
    | 'add_set'
    | 'advance_variation'
    | 'maintain'
    | 'deload';
  actionLabel: string;
  reason: string;
  lastPerformance: string;
  suggestedTarget: string;
  nextVariationName?: string;
}

export interface PlateauAlert {
  exerciseName: string;
  sessionsStalled: number;
  detail: string;
  suggestedFix: string;
}

export interface DeloadRecommendation {
  recommended: boolean;
  urgency: 'none' | 'suggested' | 'strongly_recommended';
  reason: string;
  protocolSummary: string;
}

export interface WorkoutProgressionAnalysis {
  experienceMode: WorkoutExperienceLevel;
  prHistory: ExercisePrRecord[];
  volumeTrends: WeeklyVolumeTrendPoint[];
  weeklySetsByMuscle: Record<string, number>;
  exerciseProgressions: ExerciseProgressionRecommendation[];
  plateaus: PlateauAlert[];
  deloadStatus: DeloadRecommendation;
  avgRecentRpe?: number;
  totalLifetimeSessions: number;
}

export interface ExerciseSubstitutionCandidate {
  exercise: ExerciseDef;
  matchScore: number;
  movementPattern: MovementPattern;
  stimulusMatchLabel: string;
  reason: string;
  suggestedSets: number;
  suggestedReps: string;
  suggestedRestSec: number;
}

export interface PlanExercise {
  exerciseId?: string;
  name: string;
  muscleGroup: string;
  category?: ExerciseCategory;
  sets: number;
  reps: string;
  restSec: number;
  notes?: string;
  whySelected?: string;
  rpeTarget?: number;
  rirTarget?: number;
  progressionRule?: string;
  movementPattern?: MovementPattern;
  tempo?: string;
  warmUpSets?: string;
  targetWeightKg?: number;
}

export interface WorkoutPlanDay {
  dayIndex: number;
  label: string;
  focus: string;
  durationMin: number;
  estimatedDurationMin?: number;
  recoveryNote?: string;
  sessionRpeTarget?: number;
  exercises: PlanExercise[];
}

export type WorkoutDay = WorkoutPlanDay;

export type PlanApprovalStatus = 'pending' | 'approved' | 'needs_revision' | 'auto_applied' | 'rejected';

export interface PlanVersionMetadata {
  version: number;
  parentPlanId?: string;
  source: 'ai_coach' | 'trainer' | 'client_custom' | 'imported' | 'weekly_adaptive';
  approvalStatus: PlanApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  weeklySummaryId?: string;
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
  intelligenceMeta?: WorkoutPlanIntelligenceMeta;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SessionSetLog {
  setNumber: number;
  previousLabel?: string;
  targetReps?: string;
  targetWeightKg?: number;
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

export type DietaryPreference =
  | 'mixed'
  | 'vegetarian'
  | 'eggetarian'
  | 'non_vegetarian'
  | 'vegan'
  | 'jain'
  | 'pescatarian';

export type FoodAllergenTag =
  | 'dairy'
  | 'peanuts'
  | 'tree_nuts'
  | 'soy'
  | 'gluten'
  | 'eggs'
  | 'fish'
  | 'shellfish'
  | 'sesame';

export type BudgetPreference = 'budget_friendly' | 'balanced' | 'flexible';
export type PreparationState = 'raw' | 'cooked' | 'dry' | 'ready' | 'prepared' | 'packaged' | 'recipe' | 'custom';
export type DietCustomizationLevel = 'beginner' | 'advanced';
export type TrainerEditPermission = 'locked' | 'swaps_only' | 'editable';
export type FoodReliabilityLabel = 'verified_catalog' | 'deterministic_estimate' | 'ai_estimate';

export type FoodResolutionLayer =
  | 'exact'
  | 'exact_canonical'
  | 'english_normalized'
  | 'phonetic_transliteration'
  | 'context_match'
  | 'context_matched'
  | 'learned_alias'
  | 'layer4_ai_semantic'
  | 'ai_interpreted'
  | 'ambiguous';

export interface FoodQueryMatch {
  food: FoodItem;
  score: number;
  layer: FoodResolutionLayer;
  matchedVia: string;
  reasons: string[];
  confidence?: number;
  matchedTerm?: string;
  reason?: string;
}

export interface FoodQueryResolution {
  rawQuery: string;
  normalizedQuery: string;
  expandedQuery?: string;
  canonicalEnglishInterpretation?: string;
  resolutionLayer?: FoodResolutionLayer;
  confidence: number;
  detectedScript?: 'latin' | 'kannada' | 'devanagari' | 'tamil' | 'telugu' | 'malayalam' | 'bengali' | 'mixed';
  matches: FoodQueryMatch[];
  topMatch: FoodQueryMatch | null;
  bestMatch?: FoodQueryMatch | null;
  ambiguous: boolean;
  needsClarification: boolean;
  clarificationPrompt?: string;
  shouldInvokeAi: boolean;
  unresolved: boolean;
  needsAiFallback?: boolean;
  latencyMs: number;
}

export interface LabelScanResult {
  productName: string;
  brand?: string;
  servingLabel: string;
  servingGrams: number;
  perServing: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
    sugar?: number;
    saturatedFat?: number;
    sodiumMg?: number;
  };
  per100g: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
  };
  confidence: number;
  notes?: string;
  provider?: string;
}

export interface SmartMealRecommendation {
  id: string;
  kind: 'catalog_food' | 'saved_meal' | 'recipe';
  foodId?: string;
  savedMealId?: string;
  recipeId?: string;
  name: string;
  servingLabel: string;
  grams?: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  preparationState: PreparationState;
  reliabilityLabel: FoodReliabilityLabel;
  verified: boolean;
  isEstimate: boolean;
  affordabilityTier: 'budget' | 'moderate' | 'premium';
  estimatedCostInr?: number;
  score: number;
  reasons: string[];
  matchesDietPlan?: boolean;
  usesAvailableIngredients?: boolean;
}

export interface MealSubstitutionCandidate {
  id: string;
  foodId?: string;
  name: string;
  servingLabel: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  similarityScore: number;
  macroDeltaSummary: string;
  affordabilityTier: 'budget' | 'moderate' | 'premium';
  estimatedCostInr?: number;
  preparationState: PreparationState;
  reliabilityLabel: FoodReliabilityLabel;
  verified: boolean;
  isEstimate: boolean;
  reasons: string[];
}

export type NutritionInsightCategory =
  | 'incomplete_logging'
  | 'low_protein'
  | 'low_fiber'
  | 'inconsistent_calories'
  | 'poor_adherence'
  | 'excessive_deviation'
  | 'logging_pattern'
  | 'on_track';

export interface NutritionIntelligenceInsight {
  id: string;
  category: NutritionInsightCategory;
  severity: 'info' | 'warning' | 'positive';
  title: string;
  detail: string;
  actionHint: string;
  isLoggingArtifact: boolean;
}

export interface NutritionIntelligenceReport {
  analyzedDays: number;
  wellLoggedDays: number;
  sparseLoggedDays: number;
  unloggedDays: number;
  loggingReliability: 'high' | 'moderate' | 'sparse';
  avgCaloriesCompleteDays: number;
  avgProteinCompleteDays: number;
  avgFiberCompleteDays: number;
  calorieVariancePct: number;
  adherenceRatePct: number | null;
  deviationDaysCount: number;
  insights: NutritionIntelligenceInsight[];
}

export interface DietPlanIntelligenceMeta {
  customizationLevel: DietCustomizationLevel;
  dietType: string;
  goal: string;
  targetFiberG: number;
  budgetPreference?: BudgetPreference;
  dailyFoodBudgetInr?: number;
  foodAllergies?: string[];
  availableIngredients?: string[];
  coachSummary?: string;
  rawVsCookedNote?: string;
  qualityWarnings?: string[];
  verifiedItemRatioPct?: number;
}

export interface DietGenerationRequestPayload {
  goal?: string;
  customizationLevel?: DietCustomizationLevel;
  dietType?: string;
  calorieTarget?: number;
  proteinTarget?: number;
  carbsTarget?: number;
  fatTarget?: number;
  fiberTargetG?: number;
  mealsPerDay?: number;
  foodAllergies?: string[];
  dislikedFoods?: string[];
  availableIngredients?: string[];
  budgetPreference?: BudgetPreference;
  dailyFoodBudgetInr?: number;
  preferredStyle?: string;
  customNotes?: string;
}

export interface AiGeneratedDietPlan {
  isAiGenerated: true;
  disclaimer: string;
  calorieFloorApplied: number;
  isMinor?: boolean;
  title: string;
  targetKcal: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  targetFiberG: number;
  isVegetarian: boolean;
  days: DietPlanDay[];
  intelligenceMeta: DietPlanIntelligenceMeta;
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
  fiber?: number;
  matchedFoodId?: string;
  preparationState?: PreparationState;
  reliabilityLabel?: FoodReliabilityLabel;
  isEstimate?: boolean;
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
  targetFiberG?: number;
  isVegetarian?: boolean;
  folder?: string;
  startDate?: string;
  isTemplate: boolean;
  status: 'active' | 'draft' | 'archived';
  days: DietPlanDay[];
  versionMeta?: PlanVersionMetadata;
  intelligenceMeta?: DietPlanIntelligenceMeta;
  trainerPermissions?: {
    clientCanEdit: TrainerEditPermission;
  };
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
  unit?: 'kg' | 'lbs';
  waistCm?: number;
  chestCm?: number;
  armsCm?: number;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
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
  grams?: number;
  quantity: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  xPercent: number;
  yPercent: number;
  matchedFoodId?: string;
  matchedFoodName?: string;
  matchConfidence?: number;
  isEstimate?: boolean;
  preparationState?: PreparationState;
  reliabilityLabel?: FoodReliabilityLabel;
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
  aliases?: string[];
  muscleGroup: string;
  category?: ExerciseCategory;
  primaryMuscle?: string;
  targetMuscles: string[];
  difficulty: ExerciseDifficulty;
  secondaryMuscles: string;
  secondaryMuscleList?: string[];
  equipment: string;
  movementPattern?: MovementPattern;
  startingPosition?: string;
  instructions: string[];
  breathingGuidance?: string;
  commonMistakes: string[];
  safetyGuidance?: string;
  alternatives?: string[];
  clipId?: string;
  maleVideoRef?: string;
  femaleVideoRef?: string;
  frontViewRef?: string;
  sideViewRef?: string;
  trainerVideoUrl?: string;
  verificationStatus?: ExerciseVerificationStatus;
  anatomyAccurateVerified?: boolean;
  movementAccurateVerified?: boolean;
  reviewedBy?: string;
  reviewedAt?: string;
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
  intelligenceMeta?: WorkoutPlanIntelligenceMeta;
}

export interface AiScanLog {
  id: string;
  userId: string;
  trainerId?: string;
  scanType:
    | 'meal_photo'
    | 'import_plan'
    | 'weekly_summary'
    | 'weekly_adaptive'
    | 'assistant_chat'
    | 'diet_plan'
    | 'workout_plan'
    | 'trainer_client_intelligence'
    | 'trainer_copilot'
    | 'trainer_bulk_plans';
  model: string;
  itemCount: number;
  unmatchedFoods?: string[];
  promptTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  estimatedCostInr: number;
  latencyMs?: number;
  status?: 'success' | 'failure';
  quotaConsumed?: boolean;
  errorCode?: number;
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

export type TrainerAttentionCategory =
  | 'missed_workouts'
  | 'low_nutrition_adherence'
  | 'incomplete_checkins'
  | 'concerning_progress'
  | 'inactive_logging'
  | 'unanswered_messages';

export type TrainerPriorityConfig = Record<TrainerAttentionCategory, number>;

export const DEFAULT_TRAINER_PRIORITY_CONFIG: TrainerPriorityConfig = {
  unanswered_messages: 5,
  concerning_progress: 5,
  missed_workouts: 4,
  incomplete_checkins: 4,
  low_nutrition_adherence: 3,
  inactive_logging: 3,
};

export interface TrainerAttentionSignal {
  id: string;
  clientId: string;
  clientName: string;
  category: TrainerAttentionCategory;
  severity: 'high' | 'medium' | 'low';
  priorityScore: number;
  title: string;
  detail: string;
  periodLabel: string;
  supportingData: string;
  isMissingData: boolean;
  recommendedTab: 'overview' | 'workouts' | 'food' | 'progress' | 'photos' | 'chat';
}

export interface TrainerInsightSection {
  key:
    | 'current_status'
    | 'nutrition_adherence'
    | 'workout_adherence'
    | 'weight_measurement_trends'
    | 'strength_progression'
    | 'recovery_observations'
    | 'positive_developments'
    | 'potential_problems'
    | 'missing_data'
    | 'suggested_coaching_actions';
  title: string;
  status: 'positive' | 'on_track' | 'watch' | 'attention' | 'missing_data' | 'hidden';
  summary: string;
  periodLabel: string;
  supportingData: string[];
  items: string[];
}

export interface TrainerPeriodComparisonWindow {
  periodCurrentLabel: string;
  periodPreviousLabel: string;
  hasPriorBaseline: boolean;
  workoutsCurrent: number | null;
  workoutsPrevious: number | null;
  volumeCurrentKg: number | null;
  volumePreviousKg: number | null;
  foodLoggedDaysCurrent: number | null;
  foodLoggedDaysPrevious: number | null;
  wellLoggedDaysCurrent: number | null;
  wellLoggedDaysPrevious: number | null;
  avgCaloriesCurrent: number | null;
  avgCaloriesPrevious: number | null;
  avgProteinCurrent: number | null;
  avgProteinPrevious: number | null;
  adherencePctCurrent: number | null;
  adherencePctPrevious: number | null;
  weightDeltaCurrentKg: number | null;
  weightDeltaPreviousKg: number | null;
  waistDeltaCurrentCm?: number | null;
  waistDeltaPreviousCm?: number | null;
}

export interface TrainerClientComparison {
  thisWeekVsLastWeek: TrainerPeriodComparisonWindow;
  last28VsPrevious28: TrainerPeriodComparisonWindow;
  workoutPlanComparison: {
    hasCurrentPlan: boolean;
    currentPlanTitle: string;
    previousPlanTitle?: string;
    currentDaysPerWeek: number;
    previousDaysPerWeek?: number;
    currentWeeklySets: number;
    previousWeeklySets?: number;
    addedExercises: string[];
    removedExercises: string[];
    retainedExercises: string[];
    summary: string;
  };
  nutritionVsTargets: {
    scopeAvailable: boolean;
    sufficientData: boolean;
    targetSource: string;
    targetKcal?: number;
    targetProtein?: number;
    targetFiberG?: number;
    actualAvgKcal?: number;
    actualAvgProtein?: number;
    actualAvgFiberG?: number;
    calorieDeltaPct?: number;
    proteinDeltaPct?: number;
    wellLoggedDays: number;
    sparseLoggedDays: number;
    unloggedDays: number;
    periodLabel: string;
    summary: string;
  };
  weightAndMeasurements: {
    scopeAvailable: boolean;
    periodLabel: string;
    checkpointsCount: number;
    latestWeightKg?: number;
    baselineWeightKg?: number;
    weightDeltaKg?: number;
    weeklyRateKg?: number;
    waistDeltaCm?: number;
    chestDeltaCm?: number;
    armsDeltaCm?: number;
    goalAlignment: 'aligned' | 'stalled' | 'concerning' | 'insufficient_data';
    summary: string;
  };
}

export interface TrainerRecommendationItem {
  id: string;
  kind:
    | 'plan_review'
    | 'exercise_modification'
    | 'nutrition_target'
    | 'client_guidance'
    | 'followup_question';
  priority: 'high' | 'medium' | 'low';
  title: string;
  rationale: string;
  supportingData: string;
  suggestedAction: string;
  followUpMessageDraft?: string;
  advisoryOnly: true;
}

export interface TrainerClientIntelligenceReport {
  clientId: string;
  clientName: string;
  clientGoal: string;
  generatedDate: string;
  advisoryOnly: true;
  disclaimer: string;
  sharedScopes: {
    shareFood: boolean;
    shareWorkouts: boolean;
    shareWeight: boolean;
    sharePhotos: boolean;
  };
  hiddenScopes: string[];
  missingDataSummary: string[];
  attentionSignals: TrainerAttentionSignal[];
  sections: {
    currentStatus: TrainerInsightSection;
    nutritionAdherence: TrainerInsightSection;
    workoutAdherence: TrainerInsightSection;
    weightMeasurementTrends: TrainerInsightSection;
    strengthProgression: TrainerInsightSection;
    recoveryObservations: TrainerInsightSection;
    positiveDevelopments: TrainerInsightSection;
    potentialProblems: TrainerInsightSection;
    missingData: TrainerInsightSection;
    suggestedCoachingActions: TrainerInsightSection;
  };
  comparisons: TrainerClientComparison;
  recommendations: {
    planReviewNeeded: TrainerRecommendationItem;
    exerciseModifications: TrainerRecommendationItem[];
    nutritionReassessment: TrainerRecommendationItem | null;
    guidanceNeeded: TrainerRecommendationItem[];
    followUpQuestions: string[];
  };
  progressionHighlights: {
    stalledExercises: Array<{
      exerciseName: string;
      sessionsStalled: number;
      detail: string;
      suggestedFix: string;
    }>;
    deloadRecommended: boolean;
    deloadUrgency: 'none' | 'suggested' | 'strongly_recommended';
    deloadReason: string;
    topPrs: Array<{
      exerciseName: string;
      bestWeightKg: number;
      bestReps: number;
      achievedDate: string;
    }>;
  };
  nutritionReportSnapshot: NutritionIntelligenceReport | null;
}

export interface TrainerAiClientBrief {
  isAiGenerated: true;
  advisoryOnly: true;
  privateNotesExcluded: true;
  disclaimer: string;
  clientId: string;
  generatedAt: string;
  headline: string;
  executiveSummary: string;
  sharedScopesUsed: string[];
  hiddenScopes: string[];
  missingDataNotices: string[];
  keyEvidencePoints: string[];
  recommendedCoachingMoves: Array<{
    title: string;
    detail: string;
    periodAndEvidence: string;
    advisoryOnly: true;
  }>;
  suggestedFollowUpMessages: string[];
}

export type TrainerCopilotScreenContext =
  | 'copilot'
  | 'workout_builder'
  | 'diet_builder'
  | 'client_detail'
  | 'today';

export type TrainerCopilotIntent =
  | 'assistant_chat'
  | 'roster_analysis'
  | 'client_analysis'
  | 'weekly_report'
  | 'client_message'
  | 'diet_plan'
  | 'diet_section_regen'
  | 'diet_meal_modify'
  | 'diet_ingredient_replace'
  | 'diet_macro_adjust'
  | 'diet_meal_alternatives'
  | 'workout_plan'
  | 'workout_section_regen'
  | 'workout_modify'
  | 'workout_volume_adjust'
  | 'exercise_substitution'
  | 'compare_workout_plans'
  | 'bulk_diet_plans'
  | 'bulk_workout_plans';

export type TrainerCopilotDraftType =
  | 'diet_plan'
  | 'workout_plan'
  | 'client_message'
  | 'weekly_report'
  | 'exercise_substitution'
  | 'plan_comparison'
  | 'diet_alternatives';

export type TrainerCopilotDraftStatus =
  | 'pending'
  | 'edited'
  | 'approved'
  | 'rejected'
  | 'assigned'
  | 'template_saved';

export interface TrainerCopilotDietDraftPayload {
  title: string;
  goal: string;
  dietType: string;
  customizationLevel: DietCustomizationLevel;
  targetKcal: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  targetFiberG: number;
  isVegetarian: boolean;
  days: DietPlanDay[];
  coachSummary: string;
  deterministicNote: string;
  verifiedItemRatioPct?: number;
  qualityWarnings?: string[];
  basedOnPlanId?: string;
}

export interface TrainerCopilotWorkoutDraftPayload {
  title: string;
  goalTag: string;
  level: string;
  weeksCount: number;
  days: WorkoutPlanDay[];
  coachSummary: string;
  periodizationNote?: string;
  weeklyVolumeNote?: string;
  unmatchedExercises?: string[];
  basedOnPlanId?: string;
}

export interface TrainerCopilotMessageDraftPayload {
  clientId: string;
  clientName: string;
  subject: string;
  messageText: string;
  tone: 'supportive' | 'direct' | 'check_in';
}

export interface TrainerCopilotWeeklyReportPayload {
  clientId: string;
  clientName: string;
  periodLabel: string;
  headline: string;
  summary: string;
  wins: string[];
  watchItems: string[];
  missingDataNotices: string[];
  nextWeekPlan: string[];
  shareableSummaryText: string;
}

export interface TrainerCopilotExerciseSubPayload {
  targetExerciseName: string;
  dayIndex: number;
  reason: string;
  selectedAlternativeIndex: number;
  alternatives: PlanExercise[];
}

export interface TrainerCopilotPlanComparisonPayload {
  planATitle: string;
  planBTitle: string;
  summary: string;
  daysCompare: string;
  weeklyVolumeDiffSets: number;
  muscleGroupDelta: Array<{
    muscleGroup: string;
    planASets: number;
    planBSets: number;
    deltaSets: number;
  }>;
  addedExercises: string[];
  removedExercises: string[];
  recommendations: string[];
}

export interface TrainerCopilotMealAlternativesPayload {
  dayIndex: number;
  mealIndex: number;
  slot: MealSlot;
  sourceMealSummary: string;
  alternatives: MealSubstitutionCandidate[];
}

export type TrainerCopilotDraft =
  | {
      id: string;
      trainerId: string;
      clientId?: string;
      clientName?: string;
      draftType: 'diet_plan';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      assignedPlanId?: string;
      bulkBatchId?: string;
      payload: TrainerCopilotDietDraftPayload;
    }
  | {
      id: string;
      trainerId: string;
      clientId?: string;
      clientName?: string;
      draftType: 'workout_plan';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      assignedPlanId?: string;
      bulkBatchId?: string;
      payload: TrainerCopilotWorkoutDraftPayload;
    }
  | {
      id: string;
      trainerId: string;
      clientId: string;
      clientName: string;
      draftType: 'client_message';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      payload: TrainerCopilotMessageDraftPayload;
    }
  | {
      id: string;
      trainerId: string;
      clientId: string;
      clientName: string;
      draftType: 'weekly_report';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      payload: TrainerCopilotWeeklyReportPayload;
    }
  | {
      id: string;
      trainerId: string;
      clientId?: string;
      clientName?: string;
      draftType: 'exercise_substitution';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      payload: TrainerCopilotExerciseSubPayload;
    }
  | {
      id: string;
      trainerId: string;
      clientId?: string;
      clientName?: string;
      draftType: 'plan_comparison';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      payload: TrainerCopilotPlanComparisonPayload;
    }
  | {
      id: string;
      trainerId: string;
      clientId?: string;
      clientName?: string;
      draftType: 'diet_alternatives';
      title: string;
      summary: string;
      rationale: string;
      requiresApproval: true;
      status: TrainerCopilotDraftStatus;
      createdAtIso: string;
      updatedAtIso: string;
      approvedAtIso?: string;
      payload: TrainerCopilotMealAlternativesPayload;
    };

export interface TrainerCopilotChatTurn {
  id: string;
  role: 'trainer' | 'copilot';
  content: string;
  clientId?: string;
  clientName?: string;
  screenContext?: TrainerCopilotScreenContext;
  knownFactsUsed?: string[];
  hiddenScopesNotice?: string;
  suggestedFollowUps?: string[];
  draftId?: string;
  createdAtIso: string;
}

export interface TrainerCopilotLaunchConfig {
  clientId?: string;
  initialPrompt?: string;
  sourceScreen?: TrainerCopilotScreenContext;
}

export type WeeklyAdaptationDecision =
  | 'working'
  | 'more_data_required'
  | 'no_change'
  | 'nutrition_only'
  | 'workout_only'
  | 'both_revision';

export type WeeklySummaryApprovalStatus =
  | 'pending'
  | 'approved'
  | 'edited_and_approved'
  | 'rejected'
  | 'no_action_needed';

export type WeeklyNutritionAdaptationAction =
  | 'keep_current'
  | 'review_calories'
  | 'review_macros'
  | 'protein_distribution'
  | 'meal_timing'
  | 'food_substitutions'
  | 'adjust_diet_plan';

export type WeeklyWorkoutAdaptationAction =
  | 'continue'
  | 'increase_volume'
  | 'decrease_volume'
  | 'change_exercises'
  | 'adjust_sets_reps'
  | 'adjust_frequency'
  | 'recommend_deload'
  | 'modify_duration';

export type WeeklyDataReliability = 'high' | 'moderate' | 'incomplete' | 'restricted';

export interface WeeklyAdaptivePeriodMetrics {
  wellLoggedFoodDays: number;
  sparseLoggedFoodDays: number;
  unloggedFoodDays: number;
  confirmedLowAdherenceFoodDays: number;
  currentAvgCalories: number | null;
  previousAvgCalories: number | null;
  currentAvgProtein: number | null;
  previousAvgProtein: number | null;
  currentAvgCarbs: number | null;
  currentAvgFat: number | null;
  currentAvgFiber: number | null;
  calorieAdherencePct: number | null;
  proteinAdherencePct: number | null;
  dietPlanAdherencePct: number | null;
  plannedWorkoutsPerWeek: number;
  currentWorkoutsCompleted: number | null;
  previousWorkoutsCompleted: number | null;
  workoutAdherencePct: number | null;
  currentVolumeKg: number | null;
  previousVolumeKg: number | null;
  volumeDeltaPct: number | null;
  avgDurationMin: number | null;
  strengthTrend: 'improving' | 'stable' | 'declining' | 'insufficient_data' | 'hidden';
  currentWeightKg: number | null;
  previousWeightKg: number | null;
  weightDeltaKg: number | null;
  currentWaistCm: number | null;
  previousWaistCm: number | null;
  waistDeltaCm: number | null;
  latestEnergyLevel: number | null;
  previousEnergyLevel: number | null;
  recoveryStatus: 'good' | 'moderate' | 'fatigued' | 'unknown';
  hiddenScopes: string[];
}

export interface WeeklyNutritionAdaptationProposal {
  recommended: boolean;
  action: WeeklyNutritionAdaptationAction;
  previousTargetKcal: number;
  targetKcal: number;
  previousTargetProtein: number;
  targetProtein: number;
  targetCarbs: number;
  targetFat: number;
  targetFiberG: number;
  calorieFloorApplied: number;
  isMinorProtected?: boolean;
  safetyBlockedReason?: string;
  proteinDistributionNote: string;
  mealTimingNote: string;
  suggestedSubstitutions: string[];
  reasons: string[];
}

export interface WeeklyWorkoutAdaptationProposal {
  recommended: boolean;
  action: WeeklyWorkoutAdaptationAction;
  previousDaysPerWeek: number;
  targetDaysPerWeek: number;
  previousDurationMin: number;
  targetDurationMin: number;
  volumeChangePct: number;
  deloadRecommended: boolean;
  exerciseSwaps: Array<{
    from: string;
    to: string;
    reason: string;
  }>;
  reasons: string[];
}

export interface WeeklySummaryRecord {
  id: string; // `${userId}_${weekKey}`
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  weekKey: string; // YYYY-MM-DD (Sunday of evaluation cycle)
  periodStart: string;
  periodEnd: string;
  previousPeriodStart: string;
  previousPeriodEnd: string;
  timezone: string;
  decision: WeeklyAdaptationDecision;
  approvalStatus: WeeklySummaryApprovalStatus;
  triggerSource: 'scheduled' | 'manual' | 'trainer_requested';
  headline: string;
  summary: string;
  metrics: WeeklyAdaptivePeriodMetrics;
  nutritionAdaptation: WeeklyNutritionAdaptationProposal;
  workoutAdaptation: WeeklyWorkoutAdaptationProposal;
  proposedDietPlanId?: string;
  proposedWorkoutPlanId?: string;
  previousDietPlanId?: string;
  previousWorkoutPlanId?: string;
  dataReliability: WeeklyDataReliability;
  incompleteLoggingDays: number;
  missingDataNotices: string[];
  warnings: string[];
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  aiModel?: string;
  promptVersion?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlanRevisionRecord {
  id: string;
  userId: string;
  trainerId?: string;
  planType: 'workout' | 'diet';
  planId: string;
  previousPlanId?: string;
  weeklySummaryId?: string;
  version: number;
  action: 'proposed' | 'approved' | 'edited_and_approved' | 'rejected' | 'archived' | 'activated';
  actorId: string;
  actorRole: 'client' | 'trainer' | 'system';
  summary: string;
  changes: string[];
  createdAt?: unknown;
}

export type WeeklyAdaptationJobStatus =
  | 'locked'
  | 'running'
  | 'completed'
  | 'skipped_duplicate'
  | 'skipped_quota'
  | 'failed';

export interface WeeklyAdaptationJobRecord {
  id: string; // `${userId}_${weekKey}`
  jobId: string;
  userId: string;
  trainerId?: string;
  weekKey: string;
  timezone: string;
  triggerSource: 'scheduled' | 'manual' | 'trainer_requested';
  status: WeeklyAdaptationJobStatus;
  attempts: number;
  maxAttempts: number;
  lockOwner: string;
  lockExpiresAt?: string;
  nextRetryAt?: string;
  lastError?: string;
  summaryId?: string;
  failureNotified?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}




