import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { ALL_EXERCISE_CATEGORIES } from '../../data/exercises.ts';
import {
  adminBulkVerifyFoods,
  adminSaveExercise,
  adminSaveFood,
} from '../../services/firestoreService.ts';
import type {
  ExerciseCategory,
  ExerciseDef,
  ExerciseDifficulty,
  ExerciseVerificationStatus,
  FoodItem,
  MovementPattern,
} from '../../types/calotrix.ts';
import { Icon } from '../shared/CommonUI.tsx';

export const AdminFoodDbPanel: React.FC<{
  mergedFoods: FoodItem[];
  filteredFoods: FoodItem[];
  verifiedFoodCount: number;
  unverifiedFoodCount: number;
  foodQuery: string;
  setFoodQuery: (q: string) => void;
  foodFilter: 'all' | 'verified' | 'unverified';
  setFoodFilter: (f: 'all' | 'verified' | 'unverified') => void;
  editingFood: FoodItem | null;
  setEditingFood: (food: FoodItem | null) => void;
  loadAdminData: () => Promise<void>;
  showToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}> = ({
  mergedFoods,
  filteredFoods,
  verifiedFoodCount,
  unverifiedFoodCount,
  foodQuery,
  setFoodQuery,
  foodFilter,
  setFoodFilter,
  editingFood,
  setEditingFood,
  loadAdminData,
  showToast,
}) => {
  const [selectedFoodIds, setSelectedFoodIds] = useState<string[]>([]);
  const [savingFood, setSavingFood] = useState(false);

  return (
    <section className="flex flex-col gap-3">
      <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-headline text-title-md">Food DB Editor</h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              Verified: {verifiedFoodCount} · Estimate-quality: {unverifiedFoodCount} · Total:{' '}
              {mergedFoods.length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedFoodIds.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  const targets = mergedFoods.filter((f) => selectedFoodIds.includes(f.id));
                  const count = await adminBulkVerifyFoods(targets, true);
                  setSelectedFoodIds([]);
                  await loadAdminData();
                  showToast(`Verified ${count} foods`, 'success');
                }}
                className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
              >
                Bulk verify ({selectedFoodIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const visibleSlice = filteredFoods.filter((f) => !f.verified).slice(0, 25);
                setSelectedFoodIds(visibleSlice.map((f) => f.id));
              }}
              className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
            >
              Select next 25 unverified
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={foodQuery}
            onChange={(e) => setFoodQuery(e.target.value)}
            placeholder="Filter foods by name, category, brand..."
            className="flex-1 min-w-[200px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
          />
          <select
            value={foodFilter}
            onChange={(e) => setFoodFilter(e.target.value as typeof foodFilter)}
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
          >
            <option value="all">All ({mergedFoods.length})</option>
            <option value="verified">Verified ({verifiedFoodCount})</option>
            <option value="unverified">Unverified / Estimate ({unverifiedFoodCount})</option>
          </select>
        </div>
      </div>

      {editingFood && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingFood(true);
            try {
              await adminSaveFood(editingFood);
              setEditingFood(null);
              await loadAdminData();
              showToast('Food updated in Firestore', 'success');
            } finally {
              setSavingFood(false);
            }
          }}
          className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-headline text-title-md">Edit food: {editingFood.name}</h3>
            <button type="button" onClick={() => setEditingFood(null)}>
              <Icon name="close" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={editingFood.name}
              onChange={(e) => setEditingFood({ ...editingFood, name: e.target.value })}
              placeholder="Food name"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
            <input
              type="text"
              value={editingFood.servingLabel}
              onChange={(e) => setEditingFood({ ...editingFood, servingLabel: e.target.value })}
              placeholder="Serving label"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
            <input
              type="text"
              value={editingFood.category || ''}
              onChange={(e) => setEditingFood({ ...editingFood, category: e.target.value })}
              placeholder="Category"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <label className="text-label-sm">
              kcal
              <input
                type="number"
                value={editingFood.calories}
                onChange={(e) => setEditingFood({ ...editingFood, calories: Number(e.target.value) })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
              />
            </label>
            <label className="text-label-sm">
              Protein (g)
              <input
                type="number"
                step="0.1"
                value={editingFood.protein}
                onChange={(e) => setEditingFood({ ...editingFood, protein: Number(e.target.value) })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
              />
            </label>
            <label className="text-label-sm">
              Carbs (g)
              <input
                type="number"
                step="0.1"
                value={editingFood.carbs}
                onChange={(e) => setEditingFood({ ...editingFood, carbs: Number(e.target.value) })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
              />
            </label>
            <label className="text-label-sm">
              Fat (g)
              <input
                type="number"
                step="0.1"
                value={editingFood.fat}
                onChange={(e) => setEditingFood({ ...editingFood, fat: Number(e.target.value) })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums"
              />
            </label>
            <label className="flex items-center gap-2 text-label-md pt-4 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editingFood.verified)}
                onChange={(e) => setEditingFood({ ...editingFood, verified: e.target.checked })}
                className="w-4 h-4 accent-[#C6F24E]"
              />
              <span>Verified</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={savingFood}
            className="self-start min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            {savingFood ? 'Saving...' : 'Save food'}
          </button>
        </form>
      )}

      <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border divide-y divide-light-border dark:divide-dark-border">
        {filteredFoods.slice(0, 60).map((f) => {
          const checked = selectedFoodIds.includes(f.id);
          return (
            <div key={f.id} className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    setSelectedFoodIds((prev) =>
                      e.target.checked ? [...prev, f.id] : prev.filter((id) => id !== f.id)
                    );
                  }}
                  aria-label={`Select ${f.name}`}
                  className="w-4 h-4 accent-[#C6F24E]"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-body-md truncate">{f.name}</p>
                    <span
                      className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold ${
                        f.verified
                          ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                          : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                      }`}
                    >
                      {f.verified ? 'Verified' : 'Estimate-quality'}
                    </span>
                  </div>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                    {f.category || 'Indian'} · {f.servingLabel} · {f.calories} kcal · P {f.protein}g
                    · C {f.carbs}g · F {f.fat}g
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    await adminSaveFood({ ...f, verified: !f.verified });
                    await loadAdminData();
                    showToast(f.verified ? 'Marked estimate-quality' : 'Food verified', 'success');
                  }}
                  className="px-2.5 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                >
                  {f.verified ? 'Unverify' : 'Verify'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingFood(f)}
                  className="px-2.5 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                >
                  Edit
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

const MOVEMENT_PATTERN_OPTIONS: MovementPattern[] = [
  'horizontal_push',
  'horizontal_pull',
  'vertical_push',
  'vertical_pull',
  'hinge',
  'squat',
  'lunge',
  'isolation_arm',
  'core',
  'conditioning',
  'carry',
  'mobility',
  'full_body',
];

export const AdminExerciseCatalogPanel: React.FC<{
  mergedExercises: ExerciseDef[];
  filteredExercises: ExerciseDef[];
  exQuery: string;
  setExQuery: (q: string) => void;
  loadAdminData: () => Promise<void>;
  showToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}> = ({
  mergedExercises,
  filteredExercises,
  exQuery,
  setExQuery,
  loadAdminData,
  showToast,
}) => {
  const { firebaseUser } = useApp();
  const [qcFilter, setQcFilter] = useState<'all' | ExerciseVerificationStatus>('all');
  const [editingEx, setEditingEx] = useState<ExerciseDef | null>(null);
  const [aliasesDraft, setAliasesDraft] = useState('');
  const [targetMusclesDraft, setTargetMusclesDraft] = useState('');
  const [secondaryMusclesDraft, setSecondaryMusclesDraft] = useState('');
  const [instructionsDraft, setInstructionsDraft] = useState('');
  const [mistakesDraft, setMistakesDraft] = useState('');
  const [alternativesDraft, setAlternativesDraft] = useState('');
  const [savingEx, setSavingEx] = useState(false);

  const qcCounts = useMemo(() => {
    let verified = 0;
    let pending = 0;
    let rejected = 0;
    for (const ex of mergedExercises) {
      const status = ex.verificationStatus || 'verified';
      if (status === 'verified') verified += 1;
      else if (status === 'rejected') rejected += 1;
      else pending += 1;
    }
    return { verified, pending, rejected };
  }, [mergedExercises]);

  const visibleExercises = useMemo(() => {
    return filteredExercises.filter((ex) => {
      if (qcFilter === 'all') return true;
      const status = ex.verificationStatus || 'verified';
      return status === qcFilter;
    });
  }, [filteredExercises, qcFilter]);

  const openEditor = (ex: ExerciseDef) => {
    setEditingEx({
      ...ex,
      category: ex.category || 'Chest',
      primaryMuscle: ex.primaryMuscle || ex.targetMuscles[0] || ex.muscleGroup,
      verificationStatus: ex.verificationStatus || 'pending_review',
      anatomyAccurateVerified: Boolean(ex.anatomyAccurateVerified),
      movementAccurateVerified: Boolean(ex.movementAccurateVerified),
    });
    setAliasesDraft((ex.aliases || []).join(', '));
    setTargetMusclesDraft(ex.targetMuscles.join(', '));
    setSecondaryMusclesDraft((ex.secondaryMuscleList || []).join(', ') || ex.secondaryMuscles || '');
    setInstructionsDraft((ex.instructions || []).join('\n'));
    setMistakesDraft((ex.commonMistakes || []).join('\n'));
    setAlternativesDraft((ex.alternatives || []).join(', '));
  };

  const handleCreateNewExercise = () => {
    const newId = `ex-custom-${Date.now().toString(36)}`;
    openEditor({
      id: newId,
      name: '',
      aliases: [],
      muscleGroup: 'Chest',
      category: 'Chest',
      primaryMuscle: 'Mid Chest',
      targetMuscles: ['Mid Chest'],
      difficulty: 'Intermediate',
      secondaryMuscles: 'Triceps, Front Delts',
      secondaryMuscleList: ['Triceps', 'Front Delts'],
      equipment: 'Dumbbell',
      movementPattern: 'horizontal_push',
      startingPosition: '',
      instructions: [],
      breathingGuidance: '',
      commonMistakes: [],
      safetyGuidance: '',
      alternatives: [],
      verificationStatus: 'pending_review',
      anatomyAccurateVerified: false,
      movementAccurateVerified: false,
    });
  };

  const canMarkVerified = Boolean(
    editingEx?.anatomyAccurateVerified && editingEx?.movementAccurateVerified
  );

  return (
    <section className="flex flex-col gap-3">
      <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="font-headline text-title-md">Exercise Catalog &amp; 3D QC Editor</h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
              Total: {mergedExercises.length} · Verified: {qcCounts.verified} · Pending QC:{' '}
              {qcCounts.pending} · Rejected: {qcCounts.rejected}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCreateNewExercise}
            className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
          >
            + New exercise
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={exQuery}
            onChange={(e) => setExQuery(e.target.value)}
            placeholder="Search name, alias, category, clip ID, or muscle..."
            className="flex-1 min-w-[200px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
          />
          <select
            value={qcFilter}
            onChange={(e) => setQcFilter(e.target.value as typeof qcFilter)}
            aria-label="Filter by QC status"
            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
          >
            <option value="all">All QC statuses ({mergedExercises.length})</option>
            <option value="pending_review">Pending QC ({qcCounts.pending})</option>
            <option value="verified">Verified ({qcCounts.verified})</option>
            <option value="rejected">Rejected ({qcCounts.rejected})</option>
          </select>
        </div>
      </div>

      {editingEx && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingEx.name.trim()) {
              showToast('Exercise name is required.', 'error');
              return;
            }
            if (editingEx.verificationStatus === 'verified' && !canMarkVerified) {
              showToast(
                'Confirm both anatomy accuracy and movement accuracy before marking Verified.',
                'error'
              );
              return;
            }
            setSavingEx(true);
            try {
              const aliases = aliasesDraft
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const targetMuscles = targetMusclesDraft
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const secondaryList = secondaryMusclesDraft
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const instructions = instructionsDraft
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
              const commonMistakes = mistakesDraft
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
              const alternatives = alternativesDraft
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);

              await adminSaveExercise({
                ...editingEx,
                aliases,
                targetMuscles: targetMuscles.length > 0 ? targetMuscles : editingEx.targetMuscles,
                secondaryMuscleList: secondaryList,
                secondaryMuscles: secondaryList.join(', '),
                instructions: instructions.length > 0 ? instructions : editingEx.instructions,
                commonMistakes: commonMistakes.length > 0 ? commonMistakes : editingEx.commonMistakes,
                alternatives,
                reviewedBy: firebaseUser?.email || firebaseUser?.uid || 'admin',
                reviewedAt: new Date().toISOString(),
              });
              setEditingEx(null);
              await loadAdminData();
              showToast('Exercise metadata & QC review saved', 'success');
            } catch (err) {
              showToast(
                err instanceof Error ? err.message : 'Could not save exercise to Firestore.',
                'error'
              );
            } finally {
              setSavingEx(false);
            }
          }}
          className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-primary dark:border-dark-primary p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-headline text-title-md">
              {editingEx.name ? `Edit: ${editingEx.name}` : 'Create exercise'}
            </h3>
            <button type="button" onClick={() => setEditingEx(null)}>
              <Icon name="close" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="text-label-sm">
              Exercise name
              <input
                type="text"
                required
                value={editingEx.name}
                onChange={(e) => setEditingEx({ ...editingEx, name: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Aliases (comma-separated)
              <input
                type="text"
                value={aliasesDraft}
                onChange={(e) => setAliasesDraft(e.target.value)}
                placeholder="e.g. Flat Bench, BB Bench"
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Training category (14 groups)
              <select
                value={editingEx.category || 'Chest'}
                onChange={(e) =>
                  setEditingEx({
                    ...editingEx,
                    category: e.target.value as ExerciseCategory,
                  })
                }
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              >
                {ALL_EXERCISE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <label className="text-label-sm">
              Primary muscle
              <input
                type="text"
                value={editingEx.primaryMuscle || ''}
                onChange={(e) => setEditingEx({ ...editingEx, primaryMuscle: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Legacy muscle group
              <input
                type="text"
                value={editingEx.muscleGroup}
                onChange={(e) => setEditingEx({ ...editingEx, muscleGroup: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Difficulty
              <select
                value={editingEx.difficulty}
                onChange={(e) =>
                  setEditingEx({
                    ...editingEx,
                    difficulty: e.target.value as ExerciseDifficulty,
                  })
                }
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              >
                <option value="Beginner">Beginner</option>
                <option value="Intermediate">Intermediate</option>
                <option value="Advanced">Advanced</option>
              </select>
            </label>
            <label className="text-label-sm">
              Movement pattern
              <select
                value={editingEx.movementPattern || 'horizontal_push'}
                onChange={(e) =>
                  setEditingEx({
                    ...editingEx,
                    movementPattern: e.target.value as MovementPattern,
                  })
                }
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              >
                {MOVEMENT_PATTERN_OPTIONS.map((mp) => (
                  <option key={mp} value={mp}>
                    {mp.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="text-label-sm">
              Target muscles (comma-separated)
              <input
                type="text"
                value={targetMusclesDraft}
                onChange={(e) => setTargetMusclesDraft(e.target.value)}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Secondary muscles (comma-separated)
              <input
                type="text"
                value={secondaryMusclesDraft}
                onChange={(e) => setSecondaryMusclesDraft(e.target.value)}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Equipment
              <input
                type="text"
                value={editingEx.equipment}
                onChange={(e) => setEditingEx({ ...editingEx, equipment: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-label-sm">
              Starting position
              <textarea
                rows={2}
                value={editingEx.startingPosition || ''}
                onChange={(e) => setEditingEx({ ...editingEx, startingPosition: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Breathing guidance
              <textarea
                rows={2}
                value={editingEx.breathingGuidance || ''}
                onChange={(e) => setEditingEx({ ...editingEx, breathingGuidance: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-label-sm">
              Execution instructions (one step per line)
              <textarea
                rows={3}
                value={instructionsDraft}
                onChange={(e) => setInstructionsDraft(e.target.value)}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Common mistakes (one per line)
              <textarea
                rows={3}
                value={mistakesDraft}
                onChange={(e) => setMistakesDraft(e.target.value)}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-label-sm">
              Safety guidance
              <input
                type="text"
                value={editingEx.safetyGuidance || ''}
                onChange={(e) => setEditingEx({ ...editingEx, safetyGuidance: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Exercise alternatives (IDs comma-separated)
              <input
                type="text"
                value={alternativesDraft}
                onChange={(e) => setAlternativesDraft(e.target.value)}
                placeholder="ex-incline-db, ex-pushups"
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="text-label-sm">
              Media clip ID
              <input
                type="text"
                value={editingEx.clipId || ''}
                onChange={(e) => setEditingEx({ ...editingEx, clipId: e.target.value })}
                placeholder="bench-press"
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Male 3D video ref (clipId / https / storage://)
              <input
                type="text"
                value={editingEx.maleVideoRef || ''}
                onChange={(e) => setEditingEx({ ...editingEx, maleVideoRef: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Female 3D video ref
              <input
                type="text"
                value={editingEx.femaleVideoRef || ''}
                onChange={(e) => setEditingEx({ ...editingEx, femaleVideoRef: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="text-label-sm">
              Front view video ref
              <input
                type="text"
                value={editingEx.frontViewRef || ''}
                onChange={(e) => setEditingEx({ ...editingEx, frontViewRef: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Side view video ref
              <input
                type="text"
                value={editingEx.sideViewRef || ''}
                onChange={(e) => setEditingEx({ ...editingEx, sideViewRef: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
            <label className="text-label-sm">
              Trainer fallback video URL
              <input
                type="text"
                value={editingEx.trainerVideoUrl || ''}
                onChange={(e) => setEditingEx({ ...editingEx, trainerVideoUrl: e.target.value })}
                className="w-full mt-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-2 text-label-md"
              />
            </label>
          </div>

          {/* Human Quality Control Verification Gate */}
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2">
            <p className="font-headline text-label-md">Human Quality Control Review</p>
            <label className="flex items-center gap-2 text-label-md cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editingEx.anatomyAccurateVerified)}
                onChange={(e) => {
                  const nextAnatomy = e.target.checked;
                  setEditingEx({
                    ...editingEx,
                    anatomyAccurateVerified: nextAnatomy,
                    verificationStatus:
                      !nextAnatomy && editingEx.verificationStatus === 'verified'
                        ? 'pending_review'
                        : editingEx.verificationStatus,
                  });
                }}
                className="w-4 h-4 accent-[#C6F24E]"
              />
              <span>Anatomy accurate verified (primary &amp; secondary muscle mapping checked)</span>
            </label>
            <label className="flex items-center gap-2 text-label-md cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editingEx.movementAccurateVerified)}
                onChange={(e) => {
                  const nextMovement = e.target.checked;
                  setEditingEx({
                    ...editingEx,
                    movementAccurateVerified: nextMovement,
                    verificationStatus:
                      !nextMovement && editingEx.verificationStatus === 'verified'
                        ? 'pending_review'
                        : editingEx.verificationStatus,
                  });
                }}
                className="w-4 h-4 accent-[#C6F24E]"
              />
              <span>Movement accurate verified (joint path, depth, tempo &amp; safety checked)</span>
            </label>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="text-label-sm flex items-center gap-2">
                <span>QC Status</span>
                <select
                  value={editingEx.verificationStatus || 'pending_review'}
                  onChange={(e) =>
                    setEditingEx({
                      ...editingEx,
                      verificationStatus: e.target.value as ExerciseVerificationStatus,
                    })
                  }
                  className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                >
                  <option value="pending_review">Pending review</option>
                  <option value="verified" disabled={!canMarkVerified}>
                    Verified (requires both QC checks)
                  </option>
                  <option value="rejected">Rejected</option>
                </select>
              </label>
              {editingEx.reviewedBy && (
                <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Last reviewed by {editingEx.reviewedBy}
                </span>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={savingEx}
            className="self-start min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            {savingEx ? 'Saving...' : 'Save exercise'}
          </button>
        </form>
      )}

      <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border divide-y divide-light-border dark:divide-dark-border">
        {visibleExercises.slice(0, 60).map((ex) => {
          const qcStatus = ex.verificationStatus || 'verified';
          const videoFlags = [
            ex.maleVideoRef || ex.clipId ? 'Male 3D' : null,
            ex.femaleVideoRef ? 'Female 3D' : null,
            ex.frontViewRef || ex.sideViewRef ? 'Multi-angle' : null,
            ex.trainerVideoUrl ? 'Trainer' : null,
          ]
            .filter(Boolean)
            .join(', ');
          return (
            <div key={ex.id} className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-medium text-body-md truncate">{ex.name}</p>
                  <span
                    className={`px-1.5 py-0.5 rounded-sm text-label-sm font-semibold ${
                      qcStatus === 'verified'
                        ? 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success'
                        : qcStatus === 'rejected'
                          ? 'bg-light-error/15 dark:bg-dark-error/15 text-light-error dark:text-dark-error'
                          : 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning'
                    }`}
                  >
                    {qcStatus === 'verified'
                      ? 'Verified'
                      : qcStatus === 'rejected'
                        ? 'Rejected'
                        : 'Pending QC'}
                  </span>
                </div>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                  {ex.category || ex.muscleGroup} · {ex.equipment} · {ex.primaryMuscle || ex.targetMuscles[0] || ex.muscleGroup}
                  {videoFlags ? ` · Video: ${videoFlags}` : ' · No video yet'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openEditor(ex)}
                className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium shrink-0"
              >
                Edit / QC
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export const AdminUnmatchedFoodsPanel: React.FC<{
  unmatchedReport: Array<{ name: string; count: number; lastDate: string }>;
  onAddFood: (draft: FoodItem) => void;
}> = ({ unmatchedReport, onAddFood }) => (
  <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
    <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between flex-wrap gap-2">
      <h2 className="font-headline text-title-md">Unmatched foods from AI meal scans</h2>
      <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
        Derived from ai_scans.unmatchedFoods
      </span>
    </div>
    {unmatchedReport.length === 0 ? (
      <p className="p-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
        No unmatched AI foods reported yet. Dishes scanned without a catalog match appear here
        automatically.
      </p>
    ) : (
      <div className="divide-y divide-light-border dark:divide-dark-border">
        {unmatchedReport.map((item) => (
          <div key={item.name} className="px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <p className="font-medium text-body-md">{item.name}</p>
              <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                Reported {item.count}× · Last seen {item.lastDate}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onAddFood({
                  id: `sys-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
                  ownerId: 'system',
                  name: item.name,
                  brand: 'Calotrix',
                  category: 'Indian Staples',
                  servingLabel: '1 serving (150 g)',
                  servingGrams: 150,
                  calories: 220,
                  protein: 8,
                  carbs: 28,
                  fat: 8,
                  verified: true,
                })
              }
              className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold shrink-0"
            >
              + Add to Food DB
            </button>
          </div>
        ))}
      </div>
    )}
  </section>
);
