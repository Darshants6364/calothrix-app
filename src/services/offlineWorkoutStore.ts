import type { SessionExerciseLog, WorkoutSession } from '../types/calotrix.ts';

export interface WorkoutDraftState {
  planId: string;
  title: string;
  exIndex: number;
  elapsedSec: number;
  exLogs: SessionExerciseLog[];
  savedAt: number;
}

export type PendingWorkoutSession = Omit<WorkoutSession, 'id' | 'createdAt'> & {
  localQueueId: string;
  queuedAt: number;
};

const draftKey = (uid: string) => `calotrix_workout_draft_${uid}`;
const queueKey = (uid: string) => `calotrix_workout_pending_${uid}`;

export function loadWorkoutDraft(uid: string): WorkoutDraftState | null {
  try {
    const raw = localStorage.getItem(draftKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkoutDraftState;
    if (!Array.isArray(parsed.exLogs) || parsed.exLogs.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveWorkoutDraft(uid: string, draft: WorkoutDraftState): void {
  try {
    localStorage.setItem(draftKey(uid), JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearWorkoutDraft(uid: string): void {
  try {
    localStorage.removeItem(draftKey(uid));
  } catch {
    // Ignore
  }
}

export function getPendingWorkouts(uid: string): PendingWorkoutSession[] {
  try {
    const raw = localStorage.getItem(queueKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingWorkoutSession[]) : [];
  } catch {
    return [];
  }
}

export function enqueuePendingWorkout(
  uid: string,
  session: Omit<WorkoutSession, 'id' | 'createdAt'>
): PendingWorkoutSession {
  const entry: PendingWorkoutSession = {
    ...session,
    localQueueId: `pw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    queuedAt: Date.now(),
  };
  const current = getPendingWorkouts(uid);
  try {
    localStorage.setItem(queueKey(uid), JSON.stringify([...current, entry]));
  } catch {
    // Ignore
  }
  return entry;
}

export async function flushPendingWorkouts(
  uid: string,
  saveFn: (input: Omit<WorkoutSession, 'id' | 'createdAt'>) => Promise<string>
): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  const pending = getPendingWorkouts(uid);
  if (pending.length === 0) return 0;

  const remaining: PendingWorkoutSession[] = [];
  let synced = 0;
  for (const item of pending) {
    try {
      const { localQueueId: _lqi, queuedAt: _qa, ...payload } = item;
      await saveFn(payload);
      synced += 1;
    } catch {
      remaining.push(item);
    }
  }
  try {
    if (remaining.length === 0) {
      localStorage.removeItem(queueKey(uid));
    } else {
      localStorage.setItem(queueKey(uid), JSON.stringify(remaining));
    }
  } catch {
    // Ignore
  }
  return synced;
}
