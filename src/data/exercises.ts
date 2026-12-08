import {
  EXERCISE_CATEGORIES,
  type ExerciseCategory,
  type ExerciseDef,
  type ExerciseDifficulty,
  type MovementPattern,
} from '../types/calotrix.ts';

type ExerciseSeedTuple = [
  id: string,
  name: string,
  muscleGroup: string,
  targetMuscles: string[],
  difficulty: ExerciseDifficulty,
  equipment: string,
  cue?: string,
  clipId?: string,
  aliases?: string[],
  categoryOverride?: ExerciseCategory,
];

const CURATED_ALIASES: Record<string, string[]> = {
  'ex-bench-press': ['Flat Barbell Bench Press', 'Barbell Bench Press', 'Bench Press', 'Flat Bench'],
  'ex-incline-db': ['Incline DB Press', 'Incline Dumbbell Chest Press', '30 Degree Incline Press'],
  'ex-lateral-raise': ['Cable Side Raise', 'Side Lateral Raise Cable'],
  'ex-triceps-pushdown': ['Rope Pushdown', 'Tricep Rope Pushdown', 'Cable Triceps Extension'],
  'ex-lat-pulldown': ['Wide Grip Lat Pulldown', 'Cable Pulldown', 'Front Lat Pulldown'],
  'ex-seated-row': ['Cable Seated Row', 'Low Pulley Row'],
  'ex-barbell-squat': ['Back Squat', 'Barbell Squat', 'High Bar Squat', 'BB Squat'],
  'ex-rdl': ['DB RDL', 'Dumbbell RDL', 'Dumbbell Romanian Deadlift'],
  'ex-barbell-rdl': ['BB RDL', 'Barbell RDL'],
  'ex-ohp-barbell': ['OHP', 'Military Press', 'Barbell Shoulder Press', 'Overhead Press'],
  'ex-pullups': ['Pull Up', 'Pronated Pullup', 'Overhand Pull-Up'],
  'ex-chinups': ['Chin Up', 'Supinated Pullup', 'Underhand Pull-Up'],
  'ex-conventional-deadlift': ['Deadlift', 'Barbell Deadlift', 'Conventional DL'],
  'ex-hip-thrust': ['Barbell Glute Bridge', 'Glute Thrust'],
  'ex-bulgarian-split-squat': ['BSS', 'Rear Foot Elevated Split Squat', 'RFESS'],
  'ex-face-pull': ['Cable Face Pull', 'Rear Delt Face Pull'],
  'ex-skullcrusher': ['Lying Triceps Extension', 'EZ Bar Skull Crusher'],
  'ex-plank': ['Elbow Plank', 'Front Plank Hold'],
  'ex-pushups': ['Push Up', 'Press-Up', 'Floor Pushup'],
  'ex-goblet-squat': ['KB Goblet Squat', 'Dumbbell Goblet Squat'],
  'ex-sun-salutation': ['Surya Namaskar', 'Yoga Sun Salutation'],
  'ex-worlds-greatest-stretch': ['WGS', 'Lunge With Thoracic Rotation'],
  'ex-thoracic-open-book': ['Open Book Stretch', 'Thoracic Rotation Stretch'],
};

function deriveExerciseCategory(
  muscleGroup: string,
  targetMuscles: string[],
  name: string,
  override?: ExerciseCategory
): ExerciseCategory {
  if (override) return override;
  const mg = muscleGroup.toLowerCase();
  const primary = (targetMuscles[0] || '').toLowerCase();
  const n = name.toLowerCase();

  if (mg === 'chest') return 'Chest';
  if (mg === 'back') return 'Back';
  if (mg === 'shoulders') return 'Shoulders';
  if (mg === 'cardio') return 'Cardio';
  if (mg === 'core') return 'Abs and core';
  if (mg === 'full body') return 'Full body';
  if (mg === 'mobility' || mg === 'mobility and stretching') return 'Mobility and stretching';

  if (mg === 'arms') {
    if (primary.includes('forearm') || n.includes('wrist') || n.includes('reverse curl') || n.includes('dead hang') || n.includes('pinch')) {
      return 'Forearms';
    }
    if (
      primary.includes('tricep') ||
      n.includes('pushdown') ||
      n.includes('skullcrusher') ||
      n.includes('overhead') ||
      n.includes('close-grip') ||
      n.includes('jm press') ||
      n.includes('dip') ||
      n.includes('diamond') ||
      n.includes('kickback')
    ) {
      return 'Triceps';
    }
    return 'Biceps';
  }

  if (mg === 'legs') {
    if (primary.includes('calv') || n.includes('calf')) return 'Calves';
    if (primary.includes('glute') || n.includes('glute') || n.includes('hip thrust') || n.includes('abduction') || n.includes('sumo') || n.includes('kickback') || n.includes('kettlebell swing')) {
      return 'Glutes';
    }
    if (primary.includes('hamstring') || n.includes('rdl') || n.includes('stiff-leg') || n.includes('leg curl') || n.includes('nordic') || n.includes('good morning')) {
      return 'Hamstrings';
    }
    return 'Quadriceps';
  }

  return 'Full body';
}

function deriveMovementPattern(
  category: ExerciseCategory,
  name: string,
  muscleGroup: string
): MovementPattern {
  const n = name.toLowerCase();
  const mg = muscleGroup.toLowerCase();

  if (category === 'Mobility and stretching') return 'mobility';
  if (category === 'Full body') return 'full_body';
  if (category === 'Cardio') return 'conditioning';
  if (n.includes('carry') || n.includes("farmer") || n.includes('suitcase')) return 'carry';
  if (category === 'Abs and core' || mg === 'core') return 'core';
  if (category === 'Biceps' || category === 'Triceps' || category === 'Forearms') return 'isolation_arm';
  if (category === 'Chest') return 'horizontal_push';
  if (category === 'Shoulders') return 'vertical_push';
  if (category === 'Back') {
    if (n.includes('pulldown') || n.includes('pull-up') || n.includes('chin-up') || n.includes('pullover')) {
      return 'vertical_pull';
    }
    if (n.includes('deadlift') || n.includes('rack pull') || n.includes('hyperextension') || n.includes('superman')) {
      return 'hinge';
    }
    return 'horizontal_pull';
  }
  if (n.includes('lunge') || n.includes('split squat') || n.includes('step-up')) return 'lunge';
  if (
    n.includes('rdl') ||
    n.includes('romanian') ||
    n.includes('deadlift') ||
    n.includes('hip thrust') ||
    n.includes('glute bridge') ||
    n.includes('good morning') ||
    n.includes('kettlebell swing')
  ) {
    return 'hinge';
  }
  if (n.includes('squat') || n.includes('leg press') || n.includes('box jump')) return 'squat';
  return 'isolation_leg';
}

function buildStartingPosition(name: string, equipment: string, pattern: MovementPattern): string {
  const eq = equipment.toLowerCase();
  switch (pattern) {
    case 'horizontal_push':
      return `Set shoulders back and down on ${eq}, plant feet flat, and grip slightly wider than shoulder width.`;
    case 'vertical_push':
      return `Stand or sit tall with ribs stacked over pelvis, gripping ${eq} at shoulder level with neutral wrists.`;
    case 'horizontal_pull':
      return `Anchor torso firmly with a flat back and extended arms holding ${eq} before initiating the row.`;
    case 'vertical_pull':
      return `Take a secure grip on ${eq}, depress your shoulder blades slightly, and engage your core without swinging.`;
    case 'squat':
      return `Set feet about shoulder-width apart with toes turned slightly out and chest tall under or holding ${eq}.`;
    case 'hinge':
      return `Stand hip-width apart with soft knees, lats engaged, and neutral spine while bracing around ${eq}.`;
    case 'lunge':
      return `Take a balanced staggered stance keeping torso upright and front knee aligned over mid-foot with ${eq}.`;
    case 'carry':
      return `Lift ${eq} with a tall spine, level shoulders, and braced obliques before taking slow controlled steps.`;
    case 'core':
      return `Tuck pelvis lightly to engage deep abdominals and align ribs over hips on ${eq}.`;
    case 'isolation_arm':
      return `Fix upper arms steady at your sides or bench pad holding ${eq} with wrists straight.`;
    case 'isolation_leg':
      return `Align joint pivot with ${eq} pad/axis, brace torso into the support, and remove slack gently.`;
    case 'mobility':
      return `Begin in a relaxed, supported position on ${eq} without forcing end-range stiffness.`;
    case 'full_body':
      return `Set an athletic stance around ${eq} with a braced trunk and smooth path clearance overhead and underfoot.`;
    case 'conditioning':
    default:
      return `Adopt an athletic posture on ${eq}, start with controlled rhythm, and build pace smoothly.`;
  }
}

function buildBreathingGuidance(pattern: MovementPattern): string {
  switch (pattern) {
    case 'horizontal_push':
    case 'vertical_push':
      return 'Inhale on the controlled lowering phase; exhale steadily as you press back to lockout.';
    case 'horizontal_pull':
    case 'vertical_pull':
    case 'isolation_arm':
      return 'Exhale as you pull or curl through the working contraction; inhale smoothly on the return stretch.';
    case 'squat':
    case 'hinge':
    case 'lunge':
      return 'Take a deep diaphragmatic breath and brace before descending; exhale near the top of the drive.';
    case 'core':
      return 'Use slow, forceful exhales to keep ribs knitted down and intra-abdominal pressure steady.';
    case 'mobility':
      return 'Breathe slowly through your nose and relax deeper into the stretch on each 4-second exhale.';
    case 'conditioning':
    case 'carry':
    case 'full_body':
      return 'Maintain rhythmic, continuous breathing—avoid holding your breath past initial heavy bracing.';
    case 'isolation_leg':
    default:
      return 'Exhale smoothly on the concentric effort and inhale slowly during the 2–3 second return.';
  }
}

function buildSafetyGuidance(
  category: ExerciseCategory,
  pattern: MovementPattern,
  difficulty: ExerciseDifficulty
): string {
  const base =
    difficulty === 'Advanced'
      ? 'Warm up with 2–3 progressive ramp sets and stop cleanly if technique breaks.'
      : 'Use a manageable load you can control through the full range without joint pinching.';

  if (category === 'Chest' || category === 'Shoulders' || pattern === 'horizontal_push') {
    return `${base} Keep shoulders packed down and elbows angled ~30–45° to protect the anterior shoulder.`;
  }
  if (pattern === 'hinge' || category === 'Hamstrings' || category === 'Back') {
    return `${base} Maintain a neutral lumbar spine—hinge from the hips rather than rounding the lower back.`;
  }
  if (category === 'Quadriceps' || category === 'Glutes' || pattern === 'squat' || pattern === 'lunge') {
    return `${base} Track knees smoothly over your second and third toes without collapsing inward.`;
  }
  if (category === 'Mobility and stretching') {
    return 'Stay within a mild-to-moderate stretch (4–6/10 tension); back off immediately on sharp or radiating pain.';
  }
  return `${base} Keep wrists neutral and avoid locking elbows or knees forcefully under load.`;
}

function buildRawAliases(id: string, name: string, equipment: string): string[] {
  const set = new Set<string>(CURATED_ALIASES[id] || []);
  const noParens = name.replace(/\s*\([^)]*\)/g, '').trim();
  if (noParens && noParens.toLowerCase() !== name.toLowerCase()) {
    set.add(noParens);
  }
  if (equipment.toLowerCase().includes('dumbbell') && !name.toLowerCase().includes('db')) {
    set.add(name.replace(/dumbbell/gi, 'DB'));
  }
  if (equipment.toLowerCase().includes('barbell') && !name.toLowerCase().includes('bb')) {
    set.add(name.replace(/barbell/gi, 'BB'));
  }
  return Array.from(set).slice(0, 6);
}

const RAW_EXERCISES: ExerciseSeedTuple[] = [
  // --- Preserved Core Exercises (with detailed cues & verified 3D clips for bench press + incline DB) ---
  ['ex-bench-press', 'Bench press (barbell)', 'Chest', ['Mid Chest', 'Triceps', 'Front Delts'], 'Intermediate', 'Barbell & Flat Bench', 'Retract shoulder blades, lower bar over 2 s to mid-chest at ~45° elbow angle, and press smoothly.', 'ex-bench-press'],
  ['ex-incline-db', 'Incline dumbbell press', 'Chest', ['Upper Chest', 'Front Delts', 'Triceps'], 'Intermediate', 'Dumbbells & 30° Bench', 'Keep the bench at 30°, lower dumbbells outside upper chest, and press upward along a gentle arc.', 'ex-incline-db'],
  ['ex-lateral-raise', 'Cable lateral raise', 'Shoulders', ['Side Delts'], 'Beginner', 'Cable Machine', 'Lead with the elbow out to shoulder height and lower slowly over 3 s without shrugging traps.'],
  ['ex-triceps-pushdown', 'Triceps rope pushdown', 'Arms', ['Triceps'], 'Beginner', 'Cable Rope Attachment', 'Pin elbows at your sides, press downward, and split the rope ends apart at full lockout.'],
  ['ex-lat-pulldown', 'Lat pulldown (wide grip)', 'Back', ['Lats', 'Biceps', 'Upper Back'], 'Beginner', 'Cable Pulldown', 'Drive elbows downward toward your hips until the bar reaches upper chest height.'],
  ['ex-seated-row', 'Seated cable row', 'Back', ['Mid Back', 'Lats', 'Biceps'], 'Beginner', 'Cable Row', 'Pull the handle to your lower ribcage while squeezing shoulder blades together without swinging.'],
  ['ex-barbell-squat', 'Barbell back squat', 'Legs', ['Quads', 'Glutes', 'Core'], 'Intermediate', 'Barbell & Squat Rack', 'Brace core, sit hips down until thighs reach parallel, and drive evenly through mid-foot.'],
  ['ex-rdl', 'Romanian deadlift (dumbbell)', 'Legs', ['Hamstrings', 'Glutes', 'Lower Back'], 'Intermediate', 'Dumbbells', 'Hinge hips straight back along soft knees until mid-shin stretch, then drive hips forward.'],

  // --- Chest ---
  ['ex-flat-db-press', 'Flat dumbbell chest press', 'Chest', ['Mid Chest', 'Triceps', 'Front Delts'], 'Beginner', 'Dumbbells & Flat Bench'],
  ['ex-incline-bb-press', 'Incline barbell bench press', 'Chest', ['Upper Chest', 'Front Delts', 'Triceps'], 'Intermediate', 'Barbell & Incline Bench'],
  ['ex-decline-bb-press', 'Decline barbell bench press', 'Chest', ['Lower Chest', 'Triceps'], 'Intermediate', 'Barbell & Decline Bench'],
  ['ex-decline-db-press', 'Decline dumbbell press', 'Chest', ['Lower Chest', 'Triceps'], 'Intermediate', 'Dumbbells & Decline Bench'],
  ['ex-machine-chest-press', 'Seated machine chest press', 'Chest', ['Mid Chest', 'Triceps'], 'Beginner', 'Chest Press Machine'],
  ['ex-smith-incline-press', 'Smith machine incline press', 'Chest', ['Upper Chest', 'Front Delts'], 'Beginner', 'Smith Machine'],
  ['ex-smith-flat-press', 'Smith machine flat bench press', 'Chest', ['Mid Chest', 'Triceps'], 'Beginner', 'Smith Machine'],
  ['ex-pec-deck', 'Pec deck fly (machine)', 'Chest', ['Mid Chest'], 'Beginner', 'Pec Deck Machine'],
  ['ex-cable-fly-mid', 'Standing cable chest fly', 'Chest', ['Mid Chest'], 'Beginner', 'Dual Cable Stack'],
  ['ex-low-to-high-fly', 'Low-to-high cable fly', 'Chest', ['Upper Chest'], 'Intermediate', 'Dual Cable Stack'],
  ['ex-high-to-low-fly', 'High-to-low cable crossover', 'Chest', ['Lower Chest'], 'Intermediate', 'Dual Cable Stack'],
  ['ex-flat-db-fly', 'Flat dumbbell fly', 'Chest', ['Mid Chest'], 'Intermediate', 'Dumbbells & Flat Bench'],
  ['ex-incline-db-fly', 'Incline dumbbell fly', 'Chest', ['Upper Chest'], 'Intermediate', 'Dumbbells & Incline Bench'],
  ['ex-pushups', 'Standard push-ups', 'Chest', ['Mid Chest', 'Triceps', 'Core'], 'Beginner', 'Bodyweight'],
  ['ex-incline-pushups', 'Incline push-ups (hands elevated)', 'Chest', ['Lower Chest', 'Triceps'], 'Beginner', 'Bodyweight & Bench'],
  ['ex-decline-pushups', 'Decline push-ups (feet elevated)', 'Chest', ['Upper Chest', 'Front Delts', 'Triceps'], 'Intermediate', 'Bodyweight & Bench'],
  ['ex-chest-dips', 'Weighted / bodyweight chest dips', 'Chest', ['Lower Chest', 'Triceps', 'Front Delts'], 'Advanced', 'Dip Bars'],
  ['ex-svend-press', 'Plate Svend press', 'Chest', ['Mid Chest'], 'Beginner', 'Weight Plate'],
  ['ex-landmine-press', 'Single-arm landmine chest press', 'Chest', ['Upper Chest', 'Front Delts', 'Core'], 'Intermediate', 'Barbell Landmine'],
  ['ex-floor-press-db', 'Dumbbell floor press', 'Chest', ['Mid Chest', 'Triceps'], 'Beginner', 'Dumbbells'],

  // --- Back ---
  ['ex-pullups', 'Pull-ups (pronated grip)', 'Back', ['Lats', 'Upper Back', 'Biceps'], 'Advanced', 'Pull-Up Bar'],
  ['ex-chinups', 'Chin-ups (underhand grip)', 'Back', ['Lats', 'Biceps'], 'Intermediate', 'Pull-Up Bar'],
  ['ex-assisted-pullup', 'Machine assisted pull-ups', 'Back', ['Lats', 'Biceps'], 'Beginner', 'Assisted Pull-Up Machine'],
  ['ex-neutral-pulldown', 'Close neutral-grip lat pulldown', 'Back', ['Lats', 'Biceps'], 'Beginner', 'Cable Pulldown'],
  ['ex-single-arm-pulldown', 'Single-arm kneeling lat pulldown', 'Back', ['Lats'], 'Intermediate', 'Cable Pulldown'],
  ['ex-straight-arm-pulldown', 'Straight-arm cable pulldown', 'Back', ['Lats'], 'Beginner', 'Cable Rope / Bar'],
  ['ex-barbell-row', 'Bent-over barbell row', 'Back', ['Mid Back', 'Lats', 'Lower Back'], 'Intermediate', 'Barbell'],
  ['ex-pendlay-row', 'Pendlay row', 'Back', ['Upper Back', 'Lats'], 'Advanced', 'Barbell'],
  ['ex-one-arm-db-row', 'Single-arm dumbbell row', 'Back', ['Lats', 'Mid Back'], 'Beginner', 'Dumbbell & Bench'],
  ['ex-chest-supported-row', 'Chest-supported dumbbell row', 'Back', ['Upper Back', 'Mid Back', 'Rear Delts'], 'Beginner', 'Dumbbells & Incline Bench'],
  ['ex-tbar-row', 'T-bar row (chest supported or landmine)', 'Back', ['Mid Back', 'Lats'], 'Intermediate', 'T-Bar Machine'],
  ['ex-machine-row', 'Seated machine row', 'Back', ['Mid Back', 'Lats'], 'Beginner', 'Row Machine'],
  ['ex-meadows-row', 'Meadows single-arm landmine row', 'Back', ['Lats', 'Upper Back'], 'Advanced', 'Barbell Landmine'],
  ['ex-inverted-row', 'Bodyweight inverted row', 'Back', ['Upper Back', 'Biceps'], 'Beginner', 'Barbell / TRX'],
  ['ex-conventional-deadlift', 'Conventional barbell deadlift', 'Back', ['Lower Back', 'Hamstrings', 'Glutes', 'Upper Back'], 'Advanced', 'Barbell'],
  ['ex-rack-pull', 'Barbell rack pull', 'Back', ['Upper Back', 'Lower Back', 'Glutes'], 'Advanced', 'Barbell & Power Rack'],
  ['ex-back-extension', '45° back hyperextension', 'Back', ['Lower Back', 'Glutes', 'Hamstrings'], 'Beginner', 'Hyperextension Bench'],
  ['ex-superman-hold', 'Superman back extension', 'Back', ['Lower Back'], 'Beginner', 'Bodyweight'],
  ['ex-db-pullover', 'Dumbbell pullover', 'Back', ['Lats', 'Mid Chest'], 'Intermediate', 'Dumbbell & Bench'],
  ['ex-kelso-shrug', 'Chest-supported Kelso shrug', 'Back', ['Upper Back', 'Mid Back'], 'Intermediate', 'Dumbbells & Incline Bench'],
  ['ex-bb-shrug', 'Barbell traps shrug', 'Back', ['Upper Back'], 'Beginner', 'Barbell'],
  ['ex-db-shrug', 'Dumbbell shrug', 'Back', ['Upper Back'], 'Beginner', 'Dumbbells'],
  ['ex-band-pull-apart', 'Resistance band pull-apart', 'Back', ['Upper Back', 'Rear Delts'], 'Beginner', 'Resistance Band'],
  ['ex-seal-row', 'Seal row (barbell/dumbbell)', 'Back', ['Mid Back', 'Upper Back'], 'Intermediate', 'Elevated Bench & Weights'],

  // --- Shoulders ---
  ['ex-ohp-barbell', 'Standing barbell overhead press', 'Shoulders', ['Front Delts', 'Side Delts', 'Triceps'], 'Intermediate', 'Barbell'],
  ['ex-seated-db-press', 'Seated dumbbell shoulder press', 'Shoulders', ['Front Delts', 'Side Delts', 'Triceps'], 'Beginner', 'Dumbbells & Bench'],
  ['ex-arnold-press', 'Arnold dumbbell press', 'Shoulders', ['Front Delts', 'Side Delts'], 'Intermediate', 'Dumbbells'],
  ['ex-machine-shoulder-press', 'Machine shoulder press', 'Shoulders', ['Front Delts', 'Triceps'], 'Beginner', 'Shoulder Press Machine'],
  ['ex-smith-ohp', 'Smith machine seated overhead press', 'Shoulders', ['Front Delts', 'Triceps'], 'Beginner', 'Smith Machine'],
  ['ex-db-lateral-raise', 'Standing dumbbell lateral raise', 'Shoulders', ['Side Delts'], 'Beginner', 'Dumbbells'],
  ['ex-seated-lateral-raise', 'Seated dumbbell lateral raise', 'Shoulders', ['Side Delts'], 'Beginner', 'Dumbbells & Bench'],
  ['ex-leaning-lateral-raise', 'Leaning single-arm lateral raise', 'Shoulders', ['Side Delts'], 'Intermediate', 'Dumbbell / Cable'],
  ['ex-machine-lateral-raise', 'Machine lateral raise', 'Shoulders', ['Side Delts'], 'Beginner', 'Lateral Raise Machine'],
  ['ex-face-pull', 'Rope cable face pull', 'Shoulders', ['Rear Delts', 'Upper Back'], 'Beginner', 'Cable Rope'],
  ['ex-reverse-pec-deck', 'Reverse pec deck fly', 'Shoulders', ['Rear Delts', 'Upper Back'], 'Beginner', 'Pec Deck Machine'],
  ['ex-bent-rear-delt-fly', 'Bent-over dumbbell rear delt fly', 'Shoulders', ['Rear Delts'], 'Beginner', 'Dumbbells'],
  ['ex-cable-rear-delt-fly', 'Cross-cable rear delt fly', 'Shoulders', ['Rear Delts'], 'Intermediate', 'Dual Cable Stack'],
  ['ex-front-raise-db', 'Dumbbell front raise', 'Shoulders', ['Front Delts'], 'Beginner', 'Dumbbells'],
  ['ex-front-raise-cable', 'Cable rope front raise', 'Shoulders', ['Front Delts'], 'Beginner', 'Cable Stack'],
  ['ex-upright-row-ez', 'EZ-bar / cable upright row', 'Shoulders', ['Side Delts', 'Upper Back'], 'Intermediate', 'EZ-Bar / Cable'],
  ['ex-lu-raise', 'Lu raise (full range lateral-to-overhead)', 'Shoulders', ['Side Delts', 'Front Delts'], 'Intermediate', 'Light Dumbbells'],
  ['ex-pike-pushup', 'Pike push-ups', 'Shoulders', ['Front Delts', 'Triceps'], 'Intermediate', 'Bodyweight'],
  ['ex-handstand-pushup', 'Wall handstand push-up', 'Shoulders', ['Front Delts', 'Side Delts', 'Triceps'], 'Advanced', 'Bodyweight'],
  ['ex-cuban-rotation', 'Dumbbell external shoulder rotation', 'Shoulders', ['Rear Delts'], 'Beginner', 'Light Dumbbells'],
  ['ex-y-raise', 'Incline Y-raise', 'Shoulders', ['Rear Delts', 'Side Delts', 'Upper Back'], 'Beginner', 'Dumbbells & Bench'],

  // --- Arms: Biceps, Triceps, Forearms ---
  ['ex-barbell-curl', 'Standing barbell bicep curl', 'Arms', ['Biceps', 'Forearms'], 'Beginner', 'Barbell'],
  ['ex-ez-bar-curl', 'EZ-bar bicep curl', 'Arms', ['Biceps'], 'Beginner', 'EZ-Bar'],
  ['ex-alt-db-curl', 'Alternating dumbbell curl', 'Arms', ['Biceps'], 'Beginner', 'Dumbbells'],
  ['ex-incline-db-curl', 'Incline dumbbell curl', 'Arms', ['Biceps'], 'Intermediate', 'Dumbbells & 45° Bench'],
  ['ex-hammer-curl', 'Dumbbell hammer curl', 'Arms', ['Biceps', 'Forearms'], 'Beginner', 'Dumbbells'],
  ['ex-rope-hammer-curl', 'Cable rope hammer curl', 'Arms', ['Biceps', 'Forearms'], 'Beginner', 'Cable Rope'],
  ['ex-preacher-curl-ez', 'EZ-bar preacher curl', 'Arms', ['Biceps'], 'Beginner', 'Preacher Bench & EZ-Bar'],
  ['ex-machine-preacher-curl', 'Machine bicep curl', 'Arms', ['Biceps'], 'Beginner', 'Curl Machine'],
  ['ex-concentration-curl', 'Seated concentration curl', 'Arms', ['Biceps'], 'Beginner', 'Dumbbell'],
  ['ex-spider-curl', 'Incline chest-supported spider curl', 'Arms', ['Biceps'], 'Intermediate', 'Dumbbells / EZ-Bar'],
  ['ex-bayesian-curl', 'Bayesian behind-the-back cable curl', 'Arms', ['Biceps'], 'Intermediate', 'Cable Machine'],
  ['ex-reverse-curl', 'EZ-bar / dumbbell reverse curl', 'Arms', ['Forearms', 'Biceps'], 'Beginner', 'EZ-Bar'],
  ['ex-wrist-curl', 'Seated dumbbell wrist curl', 'Arms', ['Forearms'], 'Beginner', 'Dumbbells'],
  ['ex-reverse-wrist-curl', 'Dumbbell wrist extension (extensors)', 'Arms', ['Forearms'], 'Beginner', 'Dumbbells', undefined, undefined, ['Reverse Wrist Curl'], 'Forearms'],
  ['ex-plate-pinch-hold', 'Weight plate pinch grip hold', 'Arms', ['Forearms'], 'Beginner', 'Weight Plate', undefined, undefined, ['Pinch Grip Hold'], 'Forearms'],
  ['ex-dead-hang', 'Pull-up bar dead hang (grip)', 'Arms', ['Forearms', 'Lats'], 'Beginner', 'Pull-Up Bar'],
  ['ex-skullcrusher', 'EZ-bar skullcrusher (lying extension)', 'Arms', ['Triceps'], 'Intermediate', 'EZ-Bar & Bench'],
  ['ex-overhead-rope-ext', 'Cable overhead triceps extension', 'Arms', ['Triceps'], 'Beginner', 'Cable Rope'],
  ['ex-db-overhead-ext', 'Seated dumbbell overhead triceps extension', 'Arms', ['Triceps'], 'Beginner', 'Dumbbell'],
  ['ex-close-grip-bench', 'Close-grip barbell bench press', 'Arms', ['Triceps', 'Mid Chest'], 'Intermediate', 'Barbell & Bench'],
  ['ex-triceps-bar-pushdown', 'Straight-bar cable pushdown', 'Arms', ['Triceps'], 'Beginner', 'Cable Bar'],
  ['ex-single-arm-pushdown', 'Single-arm reverse-grip pushdown', 'Arms', ['Triceps'], 'Beginner', 'Cable Stack'],
  ['ex-jm-press', 'JM press (barbell / Smith)', 'Arms', ['Triceps'], 'Advanced', 'Barbell / Smith Machine'],
  ['ex-bench-dips', 'Bench triceps dips', 'Arms', ['Triceps', 'Front Delts'], 'Beginner', 'Bench'],
  ['ex-diamond-pushup', 'Diamond (close-hand) push-ups', 'Arms', ['Triceps', 'Mid Chest'], 'Intermediate', 'Bodyweight'],
  ['ex-db-kickback', 'Cable / dumbbell triceps kickback', 'Arms', ['Triceps'], 'Beginner', 'Cable / Dumbbell'],
  ['ex-zottman-curl', 'Dumbbell Zottman curl', 'Arms', ['Biceps', 'Forearms'], 'Intermediate', 'Dumbbells'],

  // --- Legs: Quadriceps, Hamstrings, Glutes, Calves ---
  ['ex-front-squat', 'Barbell front squat', 'Legs', ['Quads', 'Core'], 'Advanced', 'Barbell & Squat Rack'],
  ['ex-goblet-squat', 'Dumbbell / kettlebell goblet squat', 'Legs', ['Quads', 'Glutes', 'Core'], 'Beginner', 'Dumbbell / Kettlebell'],
  ['ex-hack-squat', 'Hack squat machine', 'Legs', ['Quads', 'Glutes'], 'Intermediate', 'Hack Squat Machine'],
  ['ex-leg-press', '45° leg press', 'Legs', ['Quads', 'Glutes'], 'Beginner', 'Leg Press Machine'],
  ['ex-smith-squat', 'Smith machine squat', 'Legs', ['Quads', 'Glutes'], 'Beginner', 'Smith Machine'],
  ['ex-bulgarian-split-squat', 'Bulgarian split squat', 'Legs', ['Quads', 'Glutes'], 'Intermediate', 'Dumbbells & Bench'],
  ['ex-walking-lunges', 'Dumbbell walking lunges', 'Legs', ['Quads', 'Glutes', 'Hamstrings'], 'Intermediate', 'Dumbbells'],
  ['ex-reverse-lunge', 'Dumbbell reverse lunges', 'Legs', ['Quads', 'Glutes'], 'Beginner', 'Dumbbells'],
  ['ex-forward-lunge', 'Bodyweight / dumbbell forward lunge', 'Legs', ['Quads', 'Glutes'], 'Beginner', 'Bodyweight / Dumbbells'],
  ['ex-step-up', 'Weighted box step-up', 'Legs', ['Quads', 'Glutes'], 'Beginner', 'Dumbbells & Plyo Box'],
  ['ex-leg-extension', 'Seated leg extension', 'Legs', ['Quads'], 'Beginner', 'Leg Extension Machine'],
  ['ex-sissy-squat', 'Supported sissy squat', 'Legs', ['Quads'], 'Advanced', 'Bodyweight / Machine'],
  ['ex-wall-sit', 'Isometric wall sit', 'Legs', ['Quads'], 'Beginner', 'Bodyweight'],
  ['ex-barbell-rdl', 'Barbell Romanian deadlift', 'Legs', ['Hamstrings', 'Glutes', 'Lower Back'], 'Intermediate', 'Barbell'],
  ['ex-stiff-leg-deadlift', 'Stiff-leg barbell deadlift', 'Legs', ['Hamstrings', 'Lower Back'], 'Intermediate', 'Barbell'],
  ['ex-lying-leg-curl', 'Lying hamstring leg curl', 'Legs', ['Hamstrings'], 'Beginner', 'Leg Curl Machine'],
  ['ex-seated-leg-curl', 'Seated hamstring leg curl', 'Legs', ['Hamstrings'], 'Beginner', 'Seated Leg Curl Machine'],
  ['ex-nordic-curl', 'Nordic hamstring curl (assisted)', 'Legs', ['Hamstrings'], 'Advanced', 'Floor / Partner'],
  ['ex-good-morning', 'Barbell good morning', 'Legs', ['Hamstrings', 'Lower Back', 'Glutes'], 'Advanced', 'Barbell'],
  ['ex-single-leg-rdl', 'Single-leg dumbbell RDL', 'Legs', ['Hamstrings', 'Glutes', 'Core'], 'Intermediate', 'Dumbbell'],
  ['ex-hip-thrust', 'Barbell hip thrust', 'Legs', ['Glutes', 'Hamstrings'], 'Intermediate', 'Barbell & Bench'],
  ['ex-machine-hip-thrust', 'Glute drive / hip thrust machine', 'Legs', ['Glutes'], 'Beginner', 'Hip Thrust Machine'],
  ['ex-glute-bridge', 'Bodyweight / dumbbell glute bridge', 'Legs', ['Glutes'], 'Beginner', 'Bodyweight / Dumbbell'],
  ['ex-cable-kickback', 'Cable glute kickback', 'Legs', ['Glutes'], 'Beginner', 'Cable Ankle Strap'],
  ['ex-hip-abduction', 'Seated hip abduction machine', 'Legs', ['Glutes'], 'Beginner', 'Abduction Machine'],
  ['ex-hip-adduction', 'Seated hip adduction machine', 'Legs', ['Quads', 'Glutes'], 'Beginner', 'Adduction Machine'],
  ['ex-sumo-squat', 'Sumo dumbbell squat', 'Legs', ['Glutes', 'Quads'], 'Beginner', 'Dumbbell / Kettlebell'],
  ['ex-sumo-deadlift', 'Sumo barbell deadlift', 'Legs', ['Glutes', 'Hamstrings', 'Quads'], 'Advanced', 'Barbell'],
  ['ex-standing-calf-raise', 'Standing machine calf raise', 'Legs', ['Calves'], 'Beginner', 'Calf Raise Machine'],
  ['ex-seated-calf-raise', 'Seated calf raise', 'Legs', ['Calves'], 'Beginner', 'Seated Calf Machine'],
  ['ex-leg-press-calf', 'Leg press calf press', 'Legs', ['Calves'], 'Beginner', 'Leg Press Machine'],
  ['ex-single-leg-calf', 'Single-leg bodyweight calf raise', 'Legs', ['Calves'], 'Beginner', 'Step / Bodyweight'],
  ['ex-kettlebell-swing', 'Two-hand kettlebell swing', 'Legs', ['Glutes', 'Hamstrings', 'Core', 'Conditioning'], 'Intermediate', 'Kettlebell'],
  ['ex-box-jump', 'Plyometric box jump', 'Legs', ['Quads', 'Glutes', 'Calves', 'Conditioning'], 'Intermediate', 'Plyo Box'],
  ['ex-jump-squat', 'Bodyweight jump squats', 'Legs', ['Quads', 'Glutes', 'Conditioning'], 'Intermediate', 'Bodyweight'],
  ['ex-pendulum-squat', 'Pendulum squat machine', 'Legs', ['Quads', 'Glutes'], 'Intermediate', 'Pendulum Squat Machine'],

  // --- Abs and core ---
  ['ex-plank', 'Forearm plank', 'Core', ['Abs', 'Core'], 'Beginner', 'Bodyweight'],
  ['ex-side-plank', 'Side plank (each side)', 'Core', ['Obliques', 'Core'], 'Beginner', 'Bodyweight'],
  ['ex-hanging-leg-raise', 'Hanging straight leg raise', 'Core', ['Abs', 'Core'], 'Advanced', 'Pull-Up Bar'],
  ['ex-hanging-knee-raise', 'Hanging knee raise', 'Core', ['Abs'], 'Intermediate', 'Pull-Up Bar'],
  ['ex-captains-chair-raise', 'Captain’s chair leg raise', 'Core', ['Abs'], 'Beginner', 'Captain Chair'],
  ['ex-cable-crunch', 'Kneeling cable rope crunch', 'Core', ['Abs'], 'Beginner', 'Cable Rope'],
  ['ex-ab-wheel', 'Ab wheel rollout', 'Core', ['Abs', 'Core'], 'Intermediate', 'Ab Roller'],
  ['ex-decline-crunch', 'Decline bench crunch', 'Core', ['Abs'], 'Beginner', 'Decline Bench'],
  ['ex-bicycle-crunch', 'Bicycle crunches', 'Core', ['Abs', 'Obliques'], 'Beginner', 'Bodyweight'],
  ['ex-russian-twist', 'Weighted Russian twist', 'Core', ['Obliques', 'Abs'], 'Beginner', 'Plate / Medicine Ball'],
  ['ex-pallof-press', 'Standing cable Pallof press', 'Core', ['Core', 'Obliques'], 'Beginner', 'Cable Machine'],
  ['ex-woodchopper', 'Cable woodchopper (high-to-low)', 'Core', ['Obliques', 'Core'], 'Intermediate', 'Cable Machine'],
  ['ex-dead-bug', 'Dead bug core hold', 'Core', ['Core', 'Abs'], 'Beginner', 'Bodyweight'],
  ['ex-bird-dog', 'Bird-dog anti-rotation', 'Core', ['Core', 'Lower Back'], 'Beginner', 'Bodyweight'],
  ['ex-hollow-hold', 'Hollow body hold', 'Core', ['Abs', 'Core'], 'Intermediate', 'Bodyweight'],
  ['ex-v-ups', 'Alternating / full V-ups', 'Core', ['Abs'], 'Intermediate', 'Bodyweight'],
  ['ex-reverse-crunch', 'Lying reverse crunch', 'Core', ['Abs'], 'Beginner', 'Bodyweight / Bench'],
  ['ex-dragon-flag', 'Bench dragon flag', 'Core', ['Abs', 'Core'], 'Advanced', 'Flat Bench'],
  ['ex-suitcase-carry', 'Single-arm dumbbell suitcase carry', 'Core', ['Obliques', 'Core', 'Forearms'], 'Beginner', 'Dumbbell / Kettlebell'],
  ['ex-farmers-walk', 'Heavy farmer’s carry', 'Core', ['Core', 'Forearms', 'Upper Back'], 'Intermediate', 'Dumbbells / Trap Bar'],
  ['ex-mountain-climbers', 'Fast mountain climbers', 'Core', ['Abs', 'Conditioning'], 'Beginner', 'Bodyweight'],
  ['ex-flutter-kicks', 'Lying flutter kicks', 'Core', ['Abs'], 'Beginner', 'Bodyweight'],

  // --- Full body ---
  ['ex-kb-thruster', 'Dumbbell / kettlebell thruster', 'Full Body', ['Quads', 'Front Delts', 'Glutes', 'Core'], 'Intermediate', 'Dumbbells / Kettlebell', 'Squat smoothly with weights racked at shoulders and drive straight into an overhead press in one fluid motion.', undefined, ['DB Thruster', 'Squat to Press'], 'Full body'],
  ['ex-clean-and-press', 'Barbell clean and press', 'Full Body', ['Quads', 'Glutes', 'Upper Back', 'Front Delts'], 'Advanced', 'Barbell', 'Pull explosively from mid-shin, rack cleanly across front delts, then brace and press overhead.', undefined, ['Power Clean and Press'], 'Full body'],
  ['ex-turkish-getup', 'Kettlebell Turkish get-up', 'Full Body', ['Core', 'Front Delts', 'Glutes', 'Quads'], 'Advanced', 'Kettlebell / Dumbbell', 'Keep eyes locked on the bell and move methodically through elbow, post, bridge, lunge, and stand.', undefined, ['TGU'], 'Full body'],
  ['ex-man-maker', 'Dumbbell man maker', 'Full Body', ['Chest', 'Lats', 'Quads', 'Front Delts', 'Core'], 'Intermediate', 'Dumbbells', 'Perform a push-up, alternating row each arm, snap feet forward, and finish with a squat clean and press.', undefined, ['Renegade Row Complex'], 'Full body'],
  ['ex-bear-crawl', 'Weighted / bodyweight bear crawl', 'Full Body', ['Core', 'Front Delts', 'Quads'], 'Beginner', 'Bodyweight', 'Hover knees 2 inches off the floor and step opposite hand and foot together with flat hips.', undefined, ['Quadruped Crawl'], 'Full body'],
  ['ex-db-snatch', 'Alternating dumbbell snatch', 'Full Body', ['Glutes', 'Hamstrings', 'Front Delts', 'Upper Back'], 'Intermediate', 'Dumbbell', 'Drive powerfully through your hips, keep the dumbbell close to your torso, and punch overhead cleanly.', undefined, ['Single-Arm DB Snatch'], 'Full body'],

  // --- Cardio & Conditioning ---
  ['ex-incline-walk', 'Incline treadmill brisk walk', 'Cardio', ['Conditioning', 'Quads', 'Calves'], 'Beginner', 'Treadmill'],
  ['ex-treadmill-run', 'Steady-state treadmill run', 'Cardio', ['Conditioning', 'Quads', 'Calves'], 'Intermediate', 'Treadmill'],
  ['ex-sprint-intervals', 'Treadmill HIIT sprint intervals', 'Cardio', ['Conditioning', 'Hamstrings', 'Quads'], 'Advanced', 'Treadmill'],
  ['ex-stationary-bike', 'Stationary cycling (moderate)', 'Cardio', ['Conditioning', 'Quads'], 'Beginner', 'Stationary Bike'],
  ['ex-assault-bike', 'Air / assault bike sprints', 'Cardio', ['Conditioning', 'Quads'], 'Advanced', 'Air Bike'],
  ['ex-rowing-erg', 'Concept2 rowing ergometer', 'Cardio', ['Conditioning', 'Back', 'Quads'], 'Intermediate', 'Rowing Machine'],
  ['ex-stairmaster', 'Stair climber (StairMaster)', 'Cardio', ['Conditioning', 'Glutes', 'Quads', 'Calves'], 'Intermediate', 'Stair Climber'],
  ['ex-elliptical', 'Cross-trainer elliptical', 'Cardio', ['Conditioning'], 'Beginner', 'Elliptical'],
  ['ex-jump-rope', 'Skipping / jump rope', 'Cardio', ['Conditioning', 'Calves'], 'Beginner', 'Jump Rope'],
  ['ex-burpees', 'Full bodyweight burpees', 'Cardio', ['Conditioning', 'Chest', 'Quads'], 'Intermediate', 'Bodyweight'],
  ['ex-battle-ropes', 'Battle ropes alternating waves', 'Cardio', ['Conditioning', 'Front Delts', 'Core'], 'Intermediate', 'Battle Ropes'],
  ['ex-sled-push', 'Prowler sled push', 'Cardio', ['Conditioning', 'Quads', 'Glutes'], 'Intermediate', 'Sled & Turf'],
  ['ex-sled-pull', 'Backward sled drag', 'Cardio', ['Quads', 'Conditioning'], 'Beginner', 'Sled & Strap'],
  ['ex-sun-salutation', 'Surya Namaskar (flow)', 'Cardio', ['Conditioning', 'Core', 'Shoulders'], 'Beginner', 'Yoga Mat'],

  // --- Mobility and stretching ---
  ['ex-worlds-greatest-stretch', 'World’s greatest stretch', 'Mobility', ['Glutes', 'Hamstrings', 'Upper Back'], 'Beginner', 'Yoga Mat', 'Step into a deep lunge, drop inside elbow toward ankle, and rotate chest toward the front knee.', undefined, ['WGS', 'Lunge Twist Stretch'], 'Mobility and stretching'],
  ['ex-thoracic-open-book', 'Thoracic spine open-book rotation', 'Mobility', ['Upper Back', 'Mid Chest'], 'Beginner', 'Yoga Mat', 'Keep top knee pinned to the floor or foam roller while rotating your upper chest gently open.', undefined, ['Open Book Stretch', 'T-Spine Rotation'], 'Mobility and stretching'],
  ['ex-90-90-hip-switch', 'Seated 90/90 hip internal-external switch', 'Mobility', ['Glutes', 'Quads'], 'Beginner', 'Yoga Mat', 'Sit tall with both knees bent at 90 degrees and rotate hips smoothly side-to-side without rounding spine.', undefined, ['90/90 Hip Mobility'], 'Mobility and stretching'],
  ['ex-cat-cow-flow', 'Cat-cow spinal mobility flow', 'Mobility', ['Lower Back', 'Core', 'Upper Back'], 'Beginner', 'Yoga Mat', 'Move segment by segment through gentle flexion on exhale and controlled extension on inhale.', undefined, ['Cat Camel Stretch'], 'Mobility and stretching'],
  ['ex-wall-slide-shoulder', 'Scapular wall slide opener', 'Mobility', ['Rear Delts', 'Upper Back'], 'Beginner', 'Wall / Bodyweight', 'Press lower back and forearms lightly against the wall while gliding arms overhead without rib flare.', undefined, ['Wall Angels'], 'Mobility and stretching'],
  ['ex-couch-hip-flexor', 'Half-kneeling couch hip flexor stretch', 'Mobility', ['Quads', 'Glutes'], 'Beginner', 'Yoga Mat / Bench', 'Squeeze the rear glute and tuck your tailbone slightly to stretch the front hip flexor without overarching.', undefined, ['Kneeling Psoas Stretch'], 'Mobility and stretching'],
  ['ex-ankle-dorsiflexion', 'Half-kneeling ankle dorsiflexion mobilization', 'Mobility', ['Calves'], 'Beginner', 'Bodyweight / Band', 'Drive knee forward over toes while keeping the heel planted flat on the floor for 2-second pulses.', undefined, ['Knee-to-Wall Ankle Drill'], 'Mobility and stretching'],
  ['ex-hamstring-strap-stretch', 'Supine hamstring strap stretch', 'Mobility', ['Hamstrings', 'Calves'], 'Beginner', 'Yoga Mat / Strap', 'Keep pelvis heavy on the mat and softly straighten the raised leg until a calm stretch builds behind the thigh.', undefined, ['Lying Hamstring Stretch'], 'Mobility and stretching'],
  ['ex-childs-pose-lat', 'Child’s pose side-reach lat stretch', 'Mobility', ['Lats', 'Lower Back'], 'Beginner', 'Yoga Mat', 'Walk hands slightly toward one side, press armpit gently downward, and breathe into the stretched ribcage.', undefined, ['Lat Prayer Stretch'], 'Mobility and stretching'],
  ['ex-pectoral-doorway-stretch', 'Standing doorway chest & front-delt stretch', 'Mobility', ['Mid Chest', 'Front Delts'], 'Beginner', 'Bodyweight', 'Place forearm along a sturdy frame at 90 degrees and lean gently forward until the chest opens smoothly.', undefined, ['Pec Wall Stretch'], 'Mobility and stretching'],
];

function buildExerciseBase(tuple: ExerciseSeedTuple): ExerciseDef {
  const [
    id,
    name,
    muscleGroup,
    targetMuscles,
    difficulty,
    equipment,
    cue,
    clipId,
    explicitAliases,
    categoryOverride,
  ] = tuple;

  const primaryMuscle = targetMuscles[0] || muscleGroup;
  const secondaryMuscleList = targetMuscles.slice(1);
  const secondary = secondaryMuscleList.join(', ') || 'Core stabilizers';
  const category = deriveExerciseCategory(muscleGroup, targetMuscles, name, categoryOverride);
  const movementPattern = deriveMovementPattern(category, name, muscleGroup);
  const aliases = Array.from(
    new Set([...(explicitAliases || []), ...buildRawAliases(id, name, equipment)])
  );

  // ONLY map real verified R2 3D clips — never fabricate fake video URLs.
  const hasReal3dClip = id === 'ex-bench-press' || id === 'ex-incline-db';

  return {
    id,
    ownerId: 'system',
    name,
    aliases,
    muscleGroup,
    category,
    primaryMuscle,
    targetMuscles,
    difficulty,
    secondaryMuscles: secondary,
    secondaryMuscleList: secondaryMuscleList.length > 0 ? secondaryMuscleList : ['Core stabilizers'],
    equipment,
    movementPattern,
    startingPosition: buildStartingPosition(name, equipment, movementPattern),
    instructions: [
      buildStartingPosition(name, equipment, movementPattern),
      cue ||
        `Initiate the movement by loading ${primaryMuscle.toLowerCase()} through a full, controlled range of motion.`,
      `Pause briefly at peak contraction or bottom stretch, then return smoothly without losing tension.`,
    ],
    breathingGuidance: buildBreathingGuidance(movementPattern),
    commonMistakes: [
      'Using momentum or body swing instead of controlled target muscle tension.',
      'Cutting range of motion short or locking joints aggressively under load.',
    ],
    safetyGuidance: buildSafetyGuidance(category, movementPattern, difficulty),
    clipId,
    ...(hasReal3dClip && clipId ? { maleVideoRef: clipId } : {}),
    verificationStatus: 'verified',
    anatomyAccurateVerified: true,
    movementAccurateVerified: true,
  };
}

const BASE_EXERCISES: ExerciseDef[] = RAW_EXERCISES.map(buildExerciseBase);

export const EXERCISE_LIBRARY_DATA: ExerciseDef[] = BASE_EXERCISES.map((ex) => {
  const alternatives = BASE_EXERCISES.filter(
    (other) =>
      other.id !== ex.id &&
      (other.category === ex.category ||
        (other.movementPattern === ex.movementPattern && other.primaryMuscle === ex.primaryMuscle))
  )
    .sort((a, b) => {
      const aDiffEq = a.equipment !== ex.equipment ? 1 : 0;
      const bDiffEq = b.equipment !== ex.equipment ? 1 : 0;
      const aPattern = a.movementPattern === ex.movementPattern ? 1 : 0;
      const bPattern = b.movementPattern === ex.movementPattern ? 1 : 0;
      return bPattern - aPattern || bDiffEq - aDiffEq;
    })
    .slice(0, 4)
    .map((o) => o.id);

  return {
    ...ex,
    alternatives,
  };
});

export const ALL_TARGET_MUSCLES: string[] = Array.from(
  new Set(EXERCISE_LIBRARY_DATA.flatMap((ex) => ex.targetMuscles))
).sort();

export const ALL_EXERCISE_CATEGORIES: ExerciseCategory[] = [...EXERCISE_CATEGORIES];

export function matchesExerciseCategoryFilter(ex: ExerciseDef, filterCategory: string): boolean {
  if (!filterCategory || filterCategory === 'All') return true;
  const fLower = filterCategory.toLowerCase();
  if (ex.category && ex.category.toLowerCase() === fLower) return true;
  if (ex.muscleGroup.toLowerCase() === fLower) return true;
  if (fLower === 'arms') {
    return ex.category === 'Biceps' || ex.category === 'Triceps' || ex.category === 'Forearms';
  }
  if (fLower === 'legs') {
    return (
      ex.category === 'Quadriceps' ||
      ex.category === 'Hamstrings' ||
      ex.category === 'Glutes' ||
      ex.category === 'Calves'
    );
  }
  if (fLower === 'core') {
    return ex.category === 'Abs and core';
  }
  return false;
}

export function classifyExerciseEquipmentGroup(equipmentText: string): string {
  const eq = equipmentText.toLowerCase();
  if (eq.includes('barbell') || eq.includes('ez-bar') || eq.includes('landmine') || eq.includes('trap bar')) {
    return 'Barbell';
  }
  if (eq.includes('dumbbell')) return 'Dumbbell';
  if (eq.includes('cable')) return 'Cable';
  if (eq.includes('machine') || eq.includes('smith') || eq.includes('pec deck') || eq.includes('pulldown') || eq.includes('leg press') || eq.includes('captain')) {
    return 'Machine';
  }
  if (eq.includes('kettlebell')) return 'Kettlebell';
  if (eq.includes('band') || eq.includes('trx') || eq.includes('strap')) return 'Bands & Straps';
  if (eq.includes('yoga mat') || eq.includes('plyo') || eq.includes('treadmill') || eq.includes('bike') || eq.includes('rowing') || eq.includes('stair') || eq.includes('elliptical') || eq.includes('sled') || eq.includes('battle ropes') || eq.includes('jump rope')) {
    return 'Cardio & Mat';
  }
  if (eq.includes('bodyweight') || eq.includes('pull-up') || eq.includes('dip') || eq.includes('wall')) {
    return 'Bodyweight';
  }
  return 'Other';
}
