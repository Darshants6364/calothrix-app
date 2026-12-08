import type {
  TrainerCopilotChatTurn,
  TrainerCopilotDraft,
  TrainerCopilotDraftStatus,
} from '../types/calotrix.ts';

export interface CopilotStorageAdapter {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export interface PersistedTrainerCopilotState {
  trainerId: string;
  selectedClientId?: string;
  turns: TrainerCopilotChatTurn[];
  drafts: TrainerCopilotDraft[];
  updatedAtIso: string;
}

function getDefaultStorage(): CopilotStorageAdapter | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Ignore storage access errors in SSR or restricted environments
  }
  return null;
}

export function copilotStorageKey(trainerId: string): string {
  return `calotrix_trainer_copilot_state_${trainerId}`;
}

export function loadTrainerCopilotState(
  trainerId: string,
  storage?: CopilotStorageAdapter | null
): PersistedTrainerCopilotState {
  const empty: PersistedTrainerCopilotState = {
    trainerId,
    turns: [],
    drafts: [],
    updatedAtIso: new Date().toISOString(),
  };
  if (!trainerId) return empty;
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return empty;

  try {
    const raw = store.getItem(copilotStorageKey(trainerId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedTrainerCopilotState>;
    if (!parsed || parsed.trainerId !== trainerId) return empty;
    return {
      trainerId,
      ...(typeof parsed.selectedClientId === 'string'
        ? { selectedClientId: parsed.selectedClientId }
        : {}),
      turns: Array.isArray(parsed.turns) ? parsed.turns.slice(-40) : [],
      drafts: Array.isArray(parsed.drafts) ? parsed.drafts.slice(-30) : [],
      updatedAtIso:
        typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : new Date().toISOString(),
    };
  } catch {
    return empty;
  }
}

export function saveTrainerCopilotState(
  state: PersistedTrainerCopilotState,
  storage?: CopilotStorageAdapter | null
): void {
  if (!state.trainerId) return;
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;

  try {
    const trimmed: PersistedTrainerCopilotState = {
      trainerId: state.trainerId,
      ...(state.selectedClientId ? { selectedClientId: state.selectedClientId } : {}),
      turns: state.turns.slice(-40),
      drafts: state.drafts.slice(-30),
      updatedAtIso: new Date().toISOString(),
    };
    store.setItem(copilotStorageKey(state.trainerId), JSON.stringify(trimmed));
  } catch {
    // Ignore quota exceeded
  }
}

export function upsertTrainerCopilotDraft(
  state: PersistedTrainerCopilotState,
  draft: TrainerCopilotDraft,
  storage?: CopilotStorageAdapter | null
): PersistedTrainerCopilotState {
  const idx = state.drafts.findIndex((d) => d.id === draft.id);
  const nextDrafts =
    idx >= 0
      ? state.drafts.map((d, i) => (i === idx ? draft : d))
      : [draft, ...state.drafts].slice(0, 30);
  const nextState: PersistedTrainerCopilotState = {
    ...state,
    drafts: nextDrafts,
    updatedAtIso: new Date().toISOString(),
  };
  saveTrainerCopilotState(nextState, storage);
  return nextState;
}

export function updateTrainerCopilotDraftStatus(
  state: PersistedTrainerCopilotState,
  params: {
    draftId: string;
    status: TrainerCopilotDraftStatus;
    assignedPlanId?: string;
    approvedAtIso?: string;
  },
  storage?: CopilotStorageAdapter | null
): PersistedTrainerCopilotState {
  const nextDrafts = state.drafts.map((d) =>
    d.id === params.draftId
      ? {
          ...d,
          status: params.status,
          updatedAtIso: new Date().toISOString(),
          ...(params.approvedAtIso ? { approvedAtIso: params.approvedAtIso } : {}),
          ...(params.assignedPlanId && ('assignedPlanId' in d || d.draftType === 'diet_plan' || d.draftType === 'workout_plan')
            ? { assignedPlanId: params.assignedPlanId }
            : {}),
        }
      : d
  );
  const nextState: PersistedTrainerCopilotState = {
    ...state,
    drafts: nextDrafts,
    updatedAtIso: new Date().toISOString(),
  };
  saveTrainerCopilotState(nextState, storage);
  return nextState;
}

export function getRecoverableCopilotDrafts(
  state: PersistedTrainerCopilotState
): TrainerCopilotDraft[] {
  return state.drafts.filter((d) => d.status === 'pending' || d.status === 'edited');
}
