import type { AiTaskName } from './modelConfig.ts';

export const AI_PROMPT_VERSIONS: Record<AiTaskName, string> = {
  meal_photo: 'meal_photo@2026.12.1',
  import_plan: 'import_plan@2026.12.1',
  weekly_summary: 'weekly_summary@2026.12.1',
  workout_plan: 'workout_plan@2026.12.1',
};

export function buildMealPhotoPrompt(params: {
  scanMode: 'food' | 'label';
  mealSlot?: string;
}): { promptVersion: string; text: string } {
  const promptVersion = AI_PROMPT_VERSIONS.meal_photo;
  if (params.scanMode === 'label') {
    return {
      promptVersion,
      text: `Read this packaged food Nutrition Facts / Nutritional Information label carefully. Extract the product name (or "Packaged Food Label" if brand/name isn't visible), exact serving size (e.g., "30 g", "1 bar", "200 ml"), quantity 1, calories (kcal), protein (g), carbs (g), fat (g) for one serving, and place xPercent: 50, yPercent: 50. Return a single item in items and a concise mealSummary.`,
    };
  }
  return {
    promptVersion,
    text: `Analyze this ${params.mealSlot || 'meal'} food photo (focus on Indian and global dishes). Identify each distinct food item on the plate/thali/bowl. For each item, estimate a realistic portion description (e.g., "150 g", "2 pieces", "1 katori"), integer quantity multiplier (usually 1 or 2), calories (kcal), protein (g), carbs (g), fat (g), and approximate xPercent (15-85) and yPercent (15-85) center location on the image so numbered markers match the plate.`,
  };
}

export function buildPlanImportPrompt(params: {
  planType: 'auto' | 'diet' | 'workout';
  rawText?: string;
}): { promptVersion: string; text: string } {
  return {
    promptVersion: AI_PROMPT_VERSIONS.import_plan,
    text: `Convert the provided fitness/nutrition coach plan into a clean, structured editable Calotrix plan (${params.planType === 'workout' ? 'workout plan' : params.planType === 'diet' ? 'diet plan' : 'auto-detect diet or workout'}).
If quantities are vague (like "1 bowl", "some paneer", "a handful", "less oil"), set isUncertain: true and explain briefly in uncertainReason (e.g. "Check bowl size", "Check paneer weight").
${params.rawText ? `\nPlan text:\n${params.rawText.slice(0, 12000)}` : ''}`,
  };
}

export function buildWeeklySummaryPrompt(params: {
  weekStart: string;
  weekEnd: string;
  isMinor: boolean;
  calorieFloorApplied: number;
  safeCalorieTarget: number;
  goal: string;
  proteinTarget: number;
  avgCalories: number;
  avgProtein: number;
  foodDaysLogged: number;
  proteinHitDays: number;
  workoutsCompleted: number;
  latestWeightKg?: number;
  weightDeltaKg?: number;
  checkInNotes?: string;
}): { promptVersion: string; text: string } {
  const safetyRules = params.isMinor
    ? `IMPORTANT SAFETY RULES (UNDER-18 USER):
- Do NOT suggest weight loss, calorie deficits, skipping meals, fasting, or targets below ${params.calorieFloorApplied} kcal/day.
- Focus exclusively on balanced nutrition, adequate protein, energy for sports/growth, and regular meal habits.
- Never make medical claims, diagnose conditions, or prescribe supplements/medications.`
    : `IMPORTANT SAFETY RULES:
- Never suggest targets below the low-calorie warning threshold of ${params.calorieFloorApplied} kcal/day (note: this threshold is a warning guardrail, not a guaranteed safe minimum) or rapid/extreme weight loss.
- Never make medical claims, diagnose any health condition, or recommend prescription drugs/supplements.
- Keep recommendations general-wellness only ("AI-generated, not medical advice").`;

  return {
    promptVersion: AI_PROMPT_VERSIONS.weekly_summary,
    text: `You are a concise, practical Indian fitness & nutrition progress summarizer.
${safetyRules}

Summarize this user's last 7 days (${params.weekStart} to ${params.weekEnd}) honestly and constructively:
- Goal: ${params.isMinor && params.goal === 'lose_fat' ? 'healthy strength & energy (under-18 deficit blocked)' : params.goal.slice(0, 40)}
- Calorie target: ${params.safeCalorieTarget} kcal/day (low-calorie warning threshold: ${params.calorieFloorApplied} kcal/day), ${Math.round(params.proteinTarget || 120)}g protein/day
- 7-day averages (logged days): ${Math.round(params.avgCalories || 0)} kcal/day, ${Math.round(params.avgProtein || 0)}g protein/day
- Food logged on ${Math.round(params.foodDaysLogged || 0)}/7 days; protein goal hit on ${Math.round(params.proteinHitDays || 0)}/7 days
- Workouts completed: ${Math.round(params.workoutsCompleted || 0)}
- Latest weight: ${params.latestWeightKg ?? 'not logged'} kg (change: ${params.weightDeltaKg ?? 0} kg)
- Client check-in note: ${String(params.checkInNotes || 'None').slice(0, 400)}

Return JSON with:
1) summary: 2-3 clear sentences reviewing consistency and nutrition habits without medical claims.
2) wins: 2-3 short specific wins based only on the numbers above.
3) focusAreas: 2 practical improvements for next week (e.g. protein swaps like paneer/eggs/dal/curd, or logging consistency; never below ${params.calorieFloorApplied} kcal/day).
4) coachTip: 1 crisp check-in question or habit action for the coming week.`,
  };
}

export function buildWorkoutPlanPrompt(params: {
  weekNumber: number;
  daysPerWeek: number;
  workoutDurationMin: number;
  goalLabel: string;
  progressRate: string;
  trainingLabel: string;
  trainingPlace: string;
  activityLevel: string;
  derivedLevel: string;
  latestWeightKg: number;
  heightCm: number;
  bodyFatPct: number | null;
  age: number | null;
  isMinor: boolean;
  injuries: string;
  catalogIndex: string;
  hasProgressData: boolean;
  checkMode: 'initial' | 'sunday_check' | 'manual_refresh';
  sessions7: number;
  sessions14: number;
  totalVolume7: number;
  exerciseHighlights: string[];
  weightDeltaProg: number | null;
  avgCalories7d: number | null;
  calorieTarget: number | null;
  avgProtein7d: number | null;
  checkIn: { weekNumber: number; energyLevel: number; mood: string; note?: string } | null;
  previousPlanTitle: string;
  previousPlanFocuses: string[];
}): { promptVersion: string; text: string } {
  const safetyDirectives = params.isMinor
    ? `IMPORTANT SAFETY RULES (UNDER-18 USER):
- Keep training technique-focused, joint-friendly, and age-appropriate.
- Avoid heavy 1RM testing, maximal spine-loading singles, or excessive fatigue. Favor controlled sets of 8–15 reps and proper warm-up/form cues.`
    : `IMPORTANT SAFETY RULES:
- Design a realistic, joint-friendly, progressive program suitable for general fitness (not medical or physical therapy advice).
- Respect any stated injuries or limitations by substituting joint-safe alternatives.`;

  const sundayReviewDirective =
    params.checkMode === 'sunday_check' && params.previousPlanTitle
      ? `
SUNDAY PROGRESS CHECK MODE (NEXT MON-SUN WEEK):
- Decide "planAction": return "continue" if the user's current split ("${params.previousPlanTitle}") is still well-matched and no meaningful changes are needed for next Monday-Sunday (e.g., consistent steady progress, no recovery drops, or minimal change since last week).
- Return "planAction": "update" if workouts completed, strength/weight trends, energy check-ins, or progression justify refreshing exercises, sets, reps, or recovery for next Monday-Sunday.`
      : `
- Return "planAction": "update".`;

  const progressSection = params.hasProgressData
    ? `RECENT PROGRESS TELEMETRY (USE THIS TO ADAPT WEEK ${params.weekNumber}):
- Current Training Week: Week ${params.weekNumber} (Monday-Sunday cycle)
- Completed Workouts: ${params.sessions7} in last 7 days (${params.sessions14} in last 14 days), ${params.totalVolume7.toLocaleString()} kg volume in last 7 days
- Recent Best Lifts / Performance: ${params.exerciseHighlights.length ? params.exerciseHighlights.join('; ') : 'No logged sets yet'}
- Body Weight Trend: ${params.latestWeightKg} kg${params.weightDeltaProg !== null ? ` (${params.weightDeltaProg >= 0 ? '+' : ''}${params.weightDeltaProg} kg recent change)` : ''}
- Nutrition Adherence (7d avg): ${params.avgCalories7d !== null ? `${params.avgCalories7d} kcal/day (target ${params.calorieTarget || 'N/A'})` : 'not logged'}${params.avgProtein7d !== null ? `, ${params.avgProtein7d} g protein/day` : ''}
- Latest Check-In: ${params.checkIn ? `Energy ${params.checkIn.energyLevel}/10, Mood "${params.checkIn.mood}"${params.checkIn.note ? `, Note: "${params.checkIn.note}"` : ''}` : 'None yet'}
- Previous Plan: ${params.previousPlanTitle || 'None'}${params.previousPlanFocuses.length ? ` (${params.previousPlanFocuses.join(' | ')})` : ''}

ADAPTATION INSTRUCTIONS FOR WEEK ${params.weekNumber}:
- If sessions completed >= target (${params.daysPerWeek}) and energy >= 7, progress volume or intensity sensibly (e.g. slight rep/set progression or fresh exercise variations).
- If sessions completed were lower or energy <= 5, keep volume manageable, tighten session efficiency, and prioritize high-value compound movements.
- Mention specifically in "adaptationNote" (1-2 crisp sentences) how Week ${params.weekNumber} adapts to the user's progress or why continuing the current split is best.${sundayReviewDirective}`
    : `CURRENT TRAINING WEEK: Week ${params.weekNumber} (initial baseline week built directly from onboarding details for Monday-Sunday).
- In "adaptationNote", write 1 crisp sentence explaining how Week ${params.weekNumber} was calibrated to their onboarding goal, style, and weekly schedule.${sundayReviewDirective}`;

  return {
    promptVersion: AI_PROMPT_VERSIONS.workout_plan,
    text: `You are a world-class strength & conditioning coach designing Week ${params.weekNumber} of a personalized ${params.daysPerWeek}-day weekly workout plan (Monday to Sunday) for a CALOTHRIX member based strictly on their onboarding profile and recent progress.

${safetyDirectives}

USER ONBOARDING PROFILE:
- Primary Goal: ${params.goalLabel} (approach: ${params.progressRate})
- Primary Training Style: ${params.trainingLabel}
- Weekly Schedule: EXACTLY ${params.daysPerWeek} training days per week, ~${params.workoutDurationMin} minutes per session
- Training Environment: ${params.trainingPlace}
- Activity Level: ${params.activityLevel} | Suggested Level: ${params.derivedLevel}
- Body Metrics: ${params.latestWeightKg} kg, ${params.heightCm} cm${params.bodyFatPct ? `, ~${params.bodyFatPct}% body fat` : ''}${params.age ? `, age ${params.age}` : ''}
- Limitations / Notes: ${params.injuries || 'None specified'}

${progressSection}

EXERCISE CATALOG (pick exercises from this catalog using the exact id and name whenever appropriate):
${params.catalogIndex}

REQUIREMENTS:
1. Title MUST start with "Week ${params.weekNumber} · " followed by a crisp split title (e.g. "Week ${params.weekNumber} · Upper/Lower Muscle Split").
2. Return EXACTLY ${params.daysPerWeek} items in "days" (dayIndex 0 to ${params.daysPerWeek - 1}).
3. Give each day a crisp label (e.g., "Day 1 · Upper Push", "Day 2 · Conditioning & Core") and a muscle/training focus.
4. Choose ${params.workoutDurationMin <= 30 ? '4–5' : params.workoutDurationMin <= 50 ? '5–6' : '6–7'} exercises per day so the session realistically finishes within ~${params.workoutDurationMin} minutes including rest.
5. Strictly align exercises with training style "${params.trainingLabel}" and environment "${params.trainingPlace}".
6. Return valid JSON matching the schema.`,
  };
}
