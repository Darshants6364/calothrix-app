export type UserRole = 'client' | 'trainer';
export type AppearanceMode = 'dark' | 'light' | 'system';
export type UnitSystem = 'metric' | 'imperial';
export type FitnessGoal = 'lose_fat' | 'build_muscle' | 'stay_fit' | 'eat_better';
export type MealSlot = string;
export type BiologicalSex = 'male' | 'female' | 'other';

export interface MealSlotConfig {
  id: MealSlot;
  label: string;
  timeLabel: string;
}

export const DEFAULT_MEAL_SLOTS: MealSlotConfig[] = [
  { id: 'breakfast', label: 'Breakfast', timeLabel: '8:00 am' },
  { id: 'lunch', label: 'Lunch', timeLabel: '1:00 pm' },
  { id: 'snack', label: 'Snack', timeLabel: '4:30 pm' },
  { id: 'dinner', label: 'Dinner', timeLabel: '8:00 pm' },
];

export const EXTRA_MEAL_SLOT_PRESETS: MealSlotConfig[] = [
  { id: 'early_morning', label: 'Early Morning', timeLabel: '6:30 am' },
  { id: 'mid_morning', label: 'Mid-Morning', timeLabel: '10:30 am' },
  { id: 'pre_workout', label: 'Pre-Workout', timeLabel: '5:30 pm' },
  { id: 'post_workout', label: 'Post-Workout', timeLabel: '7:00 pm' },
  { id: 'late_night', label: 'Late Night', timeLabel: '10:00 pm' },
];

export const SAFETY_CALORIE_FLOORS: Record<BiologicalSex, number> = {
  female: 1200,
  male: 1500,
  other: 1350,
};

export const DPDP_CONSENT_VERSION = '2026-12';

export const GRIEVANCE_OFFICER = {
  name: 'Calotrix Data Protection & Grievance Officer',
  email: 'grievance@calotrix.app',
  responseWindow: '48 hours',
  resolutionWindow: '15 days',
} as const;

export const BLUEPRINT_LIMITS = {
  DISPLAY_NAME_MAX: 100,
  REFERRAL_CODE_MAX: 32,
  REFERRAL_CODE_REGEX: /^[A-Z0-9_\-]+$/,
  ID_REGEX: /^[a-zA-Z0-9_\-]+$/,
  TRAINER_BIO_MAX: 500,
  FOOD_NAME_MAX: 120,
  MEAL_FOOD_NAME_MAX: 150,
  RECIPE_TITLE_MAX: 140,
  NOTE_MAX: 2000,
  CHAT_MESSAGE_MAX: 2000,
  MEDIA_DATA_URL_MAX: 450000,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  photoUrl?: string;
  role: UserRole;
  activeMode: UserRole;
  referralCode?: string;
  referralTrainerId?: string;
  trainerBio?: string;
  appearance?: AppearanceMode;
  units?: UnitSystem;
  onboardingCompleted?: boolean;
  goal?: FitnessGoal;
  birthYear?: number;
  sex?: BiologicalSex;
  weightKg?: number;
  targetWeightKg?: number;
  heightCm?: number;
  dietType?: string;
  trainingPlace?: string;
  trainingDaysPerWeek?: number;
  injuries?: string;
  calorieTarget?: number;
  proteinTarget?: number;
  carbsTarget?: number;
  fatTarget?: number;
  streakDays?: number;
  isPro?: boolean;
  proPlan?: 'free' | 'monthly' | 'yearly';
  coachAlerts?: boolean;
  activeTrainerId?: string;
  mealSlots?: MealSlotConfig[];
  restTimerMuted?: boolean;
  dpdpConsentAt?: unknown;
  dpdpConsentVersion?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  payoutUpi?: string;
  phone?: string;
  updatedAt?: unknown;
}

export interface TrainerCodeEntry {
  code: string;
  trainerUid: string;
  trainerName: string;
  trainerPhotoUrl?: string;
  specialty?: string;
}

export interface TrainerLink {
  id: string;
  trainerId: string;
  clientId: string;
  clientName: string;
  trainerName: string;
  clientGoal?: string;
  status: 'active' | 'disconnected';
  shareFood: boolean;
  shareWorkouts: boolean;
  shareWeight: boolean;
  sharePhotos: boolean;
  attentionStatus?: 'none' | 'needs_attention' | 'done';
  attentionReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrainerNote {
  id: string;
  trainerId: string;
  clientId: string;
  content: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FoodMacrosPer100g {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface FoodHouseholdMeasure {
  label: string;
  grams: number;
}

export interface FoodItem {
  id: string;
  ownerId: string;
  name: string;
  brand?: string;
  servingLabel: string;
  servingGrams?: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  per100g?: FoodMacrosPer100g;
  householdMeasures?: FoodHouseholdMeasure[];
  category?: string;
  barcode?: string;
  isFavorite?: boolean;
}

export interface MealLog {
  id: string;
  userId: string;
  trainerId?: string;
  sharedWithTrainer?: boolean;
  logDate: string;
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
  source: 'manual' | 'ai_photo' | 'coach_plan' | 'recipe' | 'saved_meal' | 'barcode';
  status: 'logged' | 'planned' | 'eaten' | 'swapped';
  isEstimate?: boolean;
  matchedFoodId?: string;
  replacedPlannedFood?: string;
  photoUrl?: string;
  coachNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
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

export interface WaterLog {
  id: string;
  userId: string;
  logDate: string;
  glasses: number;
}

export interface RecipeIngredientItem {
  foodId?: string;
  name: string;
  grams: number;
  measureLabel?: string;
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
  mode?: 'manual' | 'calculated';
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  ingredients: string[];
  ingredientItems?: RecipeIngredientItem[];
  steps: string[];
  youtubeUrl?: string;
  tags?: string[];
  isPublic?: boolean;
}

export type ExerciseDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';

export interface ExerciseDef {
  id: string;
  name: string;
  muscleGroup: string;
  targetMuscles: string[];
  difficulty: ExerciseDifficulty;
  secondaryMuscles: string;
  equipment: string;
  instructions: string[];
  commonMistakes: string[];
  trainerVideoUrl?: string;
  clipId?: string;
}

export interface PlanExercise {
  exerciseId?: string;
  name: string;
  muscleGroup: string;
  sets: number;
  reps: string;
  restSec: number;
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

export interface WorkoutPlan {
  id: string;
  ownerId: string;
  trainerId?: string;
  clientId?: string;
  title: string;
  goalTag?: string;
  level?: string;
  weeksCount: number;
  folder?: string;
  isTemplate: boolean;
  days: WorkoutPlanDay[];
  status: 'active' | 'draft' | 'archived';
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
  coachNote?: string;
  alternatives?: string[];
}

export interface DietPlanDay {
  dayIndex: number;
  label: string;
  meals: DietMealSlotItem[];
}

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
  isTemplate: boolean;
  days: DietPlanDay[];
  status: 'active' | 'draft' | 'archived';
}

export interface WorkoutSetLog {
  setNumber: number;
  previousLabel: string;
  weightKg: number;
  reps: number;
  rpe?: number;
  completed: boolean;
}

export interface SessionExerciseLog {
  name: string;
  muscleGroup: string;
  note?: string;
  sets: WorkoutSetLog[];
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
  prsCount?: number;
  exercises: SessionExerciseLog[];
  notes?: string;
  createdAt?: unknown;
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
  frontPhotoId?: string;
  sidePhotoId?: string;
  backPhotoId?: string;
  note?: string;
  reviewedByTrainer: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatThread {
  id: string;
  trainerId: string;
  clientId: string;
  trainerName: string;
  clientName: string;
  lastMessage?: string;
  lastMessageAt?: unknown;
  unreadForClient?: number;
  unreadForTrainer?: number;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  trainerId: string;
  clientId: string;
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
  clientName: string;
  contact: string;
  referralCode: string;
  status: 'pending' | 'accepted';
  createdAt?: unknown;
}

export interface CommissionEntry {
  id: string;
  trainerId: string;
  clientName: string;
  joinedLabel?: string;
  planName: string;
  amountInr: number;
  commissionInr: number;
  status: 'Paid' | 'Active';
  monthLabel?: string;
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
  isEstimate?: boolean;
  grams?: number;
  householdMeasure?: string;
}

export interface AiImportedMealItem {
  slot: MealSlot;
  timeLabel: string;
  summary: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  isUncertain: boolean;
  uncertainReason?: string;
}

export interface AiImportedWorkoutDay {
  dayLabel: string;
  focus: string;
  durationMin: number;
  exercises: Array<{
    name: string;
    sets: number;
    reps: string;
    restSec: number;
    isUncertain: boolean;
    uncertainReason?: string;
  }>;
}

export interface AiImportedPlanDraft {
  detectedType: 'diet' | 'workout';
  title: string;
  targetKcal: number;
  meals: AiImportedMealItem[];
  workoutDays: AiImportedWorkoutDay[];
}

export interface AppLimitsConfig {
  freeAiScansPerWeek: number | null;
  freeHistoryDays: number | null;
  freePlanCount: number | null;
  updatedAt?: unknown;
}

export interface AiScanLog {
  id: string;
  userId: string;
  scanType: 'meal_photo' | 'import_plan';
  model: string;
  itemCount: number;
  promptTokens?: number;
  outputTokens?: number;
  estimatedCostUsd: number;
  estimatedCostInr: number;
  createdAt?: unknown;
}

export type AppView =
  | 'welcome'
  | 'dpdp_consent'
  | 'privacy_policy'
  | 'terms_of_service'
  | 'role_choice'
  | 'onboarding_goal'
  | 'onboarding_your_body'
  | 'onboarding_preferences'
  | 'onboarding_daily_plan'
  | 'connect_trainer'
  | 'client_home'
  | 'client_nutrition'
  | 'client_food_search'
  | 'client_ai_photo'
  | 'client_coach_meals'
  | 'client_workout'
  | 'client_workout_player'
  | 'client_exercise_detail'
  | 'client_plan_builder'
  | 'client_recipe_detail'
  | 'client_create_recipe'
  | 'client_progress'
  | 'client_weekly_checkin'
  | 'client_coach_chat'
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
  | 'trainer_settings';
