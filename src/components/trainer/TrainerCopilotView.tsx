import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  generateBulkTrainerPlansWithAI,
  runTrainerCopilotWithAI,
} from '../../services/aiService.ts';
import {
  approveAndPublishTrainerDietDraft,
  approveAndPublishTrainerWorkoutDraft,
  saveTrainerCopilotDraftAsTemplate,
  sendApprovedCopilotMessageDraft,
} from '../../services/firestoreService.ts';
import type {
  TrainerCopilotChatTurn,
  TrainerCopilotDraft,
  TrainerCopilotDraftStatus,
  TrainerEditPermission,
} from '../../types/calotrix.ts';
import { todayDateIso } from '../../utils/image.ts';
import {
  adjustDietPlanMacrosDeterministic,
  adjustWorkoutWeeklyVolumeDeterministic,
  createCopilotId,
  recalculateDietDayTotals,
  replaceIngredientInDietDraftDeterministic,
} from '../../utils/trainerCopilot.ts';
import {
  getRecoverableCopilotDrafts,
  loadTrainerCopilotState,
  PersistedTrainerCopilotState,
  saveTrainerCopilotState,
  updateTrainerCopilotDraftStatus,
  upsertTrainerCopilotDraft,
} from '../../utils/trainerCopilotStorage.ts';
import { Avatar, Icon } from '../shared/CommonUI.tsx';
import { TrainerShell } from './TrainerShell.tsx';

const QUICK_PROMPTS: Array<{ label: string; prompt: string; needsClient?: boolean }> = [
  { label: 'Analyze all clients', prompt: 'Analyze all my clients.' },
  { label: 'Who needs attention?', prompt: 'Which clients need attention today?' },
  { label: 'Analyze last 28 days', prompt: "Analyze this client's last 28 days.", needsClient: true },
  { label: 'Why not progressing?', prompt: 'Why is this client not progressing?', needsClient: true },
  { label: 'Create diet plan', prompt: 'Create a new diet plan tailored to this client.', needsClient: true },
  { label: 'Create workout plan', prompt: 'Create a personalized workout plan.', needsClient: true },
  { label: 'Update existing plan', prompt: 'Update an existing plan based on recent shared logs.', needsClient: true },
  { label: 'Compare two plans', prompt: 'Compare two workout plans and highlight weekly set shifts.', needsClient: true },
  { label: 'Exercise substitutions', prompt: 'Suggest exercise substitutions with 3D form demos.', needsClient: true },
  { label: 'Weekly client report', prompt: 'Prepare a weekly client report from shared progress.', needsClient: true },
  { label: 'Draft client message', prompt: 'Draft a personalized client message for check-in.', needsClient: true },
];

const STATUS_BADGE_TONE: Record<TrainerCopilotDraftStatus, string> = {
  pending: 'bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary',
  edited: 'bg-light-warning/15 dark:bg-dark-warning/15 border border-light-warning/40 dark:border-dark-warning/40 text-light-warning dark:text-dark-warning',
  approved: 'bg-light-success/15 dark:bg-dark-success/15 border border-light-success/40 dark:border-dark-success/40 text-light-success dark:text-dark-success',
  assigned: 'bg-light-primary/20 dark:bg-dark-primary/20 border border-light-primary/40 dark:border-dark-primary/40 text-light-primary-text dark:text-dark-primary-text',
  template_saved: 'bg-light-primary/20 dark:bg-dark-primary/20 border border-light-primary/40 dark:border-dark-primary/40 text-light-primary-text dark:text-dark-primary-text',
  rejected: 'bg-light-error/15 dark:bg-dark-error/15 border border-light-error/40 dark:border-dark-error/40 text-light-error dark:text-dark-error',
};

export const TrainerCopilotView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    trainerClientLinks,
    selectedClientLink,
    setSelectedClientLink,
    workoutPlans,
    dietPlans,
    allFoods,
    trainerCopilotLaunch,
    setTrainerCopilotLaunch,
    setBuilderDietPreset,
    setBuilderWorkoutPreset,
    setCurrentView,
    showToast,
  } = useApp();

  const trainerId = firebaseUser?.uid || '';
  const today = todayDateIso();

  const activeClients = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active'),
    [trainerClientLinks]
  );

  const [persistedState, setPersistedState] = useState<PersistedTrainerCopilotState>(() =>
    loadTrainerCopilotState(trainerId)
  );
  const [workspaceTab, setWorkspaceTab] = useState<'assistant' | 'bulk'>('assistant');
  const [contextClientId, setContextClientId] = useState<string>(
    () => trainerCopilotLaunch?.clientId || selectedClientLink?.clientId || ''
  );
  const [promptInput, setPromptInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [selectedDraftId, setSelectedDraftId] = useState<string>('');

  // Quick inline edit helpers for active draft
  const [replaceFrom, setReplaceFrom] = useState('');
  const [replaceTo, setReplaceTo] = useState('');
  const [assignStartDate, setAssignStartDate] = useState(today);
  const [assignClientIds, setAssignClientIds] = useState<string[]>([]);
  const [dietPerm, setDietPerm] = useState<TrainerEditPermission>('swaps_only');

  // Bulk personalized operations state
  const [bulkClientIds, setBulkClientIds] = useState<string[]>([]);
  const [bulkPlanKind, setBulkPlanKind] = useState<'diet' | 'workout'>('diet');
  const [bulkWeeksCount, setBulkWeeksCount] = useState(4);
  const [bulkMealsPerDay, setBulkMealsPerDay] = useState(4);
  const [bulkInstruction, setBulkInstruction] = useState('');
  const [bulkGenerating, setBulkGenerating] = useState(false);
  const [bulkBatchId, setBulkBatchId] = useState('');

  // Load persisted Copilot drafts/turns when trainer UID becomes ready
  useEffect(() => {
    if (!trainerId) return;
    const loaded = loadTrainerCopilotState(trainerId);
    setPersistedState(loaded);
    const recoverable = getRecoverableCopilotDrafts(loaded);
    if (recoverable.length > 0 && !selectedDraftId) {
      setSelectedDraftId(recoverable[0].id);
    } else if (loaded.drafts.length > 0 && !selectedDraftId) {
      setSelectedDraftId(loaded.drafts[0].id);
    }
    if (!contextClientId && loaded.selectedClientId) {
      const stillActive = activeClients.some((c) => c.clientId === loaded.selectedClientId);
      if (stillActive) setContextClientId(loaded.selectedClientId);
    }
  }, [trainerId]);

  // Apply launch config when opened from another trainer screen
  useEffect(() => {
    if (!trainerCopilotLaunch) return;
    if (trainerCopilotLaunch.clientId !== undefined) {
      setContextClientId(trainerCopilotLaunch.clientId);
    }
    if (trainerCopilotLaunch.initialPrompt) {
      setPromptInput(trainerCopilotLaunch.initialPrompt);
      setWorkspaceTab('assistant');
    }
    setTrainerCopilotLaunch(null);
  }, [trainerCopilotLaunch, setTrainerCopilotLaunch]);

  // Keep assignClientIds synced with active context client or draft client
  const activeContextClient = useMemo(
    () => activeClients.find((c) => c.clientId === contextClientId) || null,
    [activeClients, contextClientId]
  );

  const selectedDraft = useMemo(
    () =>
      persistedState.drafts.find((d) => d.id === selectedDraftId) ||
      persistedState.drafts[0] ||
      null,
    [persistedState.drafts, selectedDraftId]
  );

  useEffect(() => {
    if (selectedDraft?.clientId) {
      setAssignClientIds([selectedDraft.clientId]);
    } else if (contextClientId) {
      setAssignClientIds([contextClientId]);
    } else {
      setAssignClientIds([]);
    }
  }, [selectedDraft?.id, selectedDraft?.clientId, contextClientId]);

  const recoverableDrafts = useMemo(
    () => getRecoverableCopilotDrafts(persistedState),
    [persistedState]
  );

  const activeClientPlans = useMemo(() => {
    if (!activeContextClient) return { workout: null, diet: null, previousWorkouts: [] as typeof workoutPlans };
    const wList = workoutPlans.filter(
      (p) => !p.isTemplate && p.clientId === activeContextClient.clientId
    );
    const dList = dietPlans.filter(
      (p) => !p.isTemplate && p.clientId === activeContextClient.clientId
    );
    return {
      workout: wList.find((p) => p.status === 'active') || wList[0] || null,
      diet: dList.find((p) => p.status === 'active') || dList[0] || null,
      previousWorkouts: wList,
    };
  }, [activeContextClient, workoutPlans, dietPlans]);

  const bulkDrafts = useMemo(() => {
    const planDraftsWithBatch = persistedState.drafts.filter(
      (
        d
      ): d is Extract<TrainerCopilotDraft, { draftType: 'diet_plan' | 'workout_plan' }> =>
        (d.draftType === 'diet_plan' || d.draftType === 'workout_plan') && Boolean(d.bulkBatchId)
    );
    if (bulkBatchId) {
      return planDraftsWithBatch.filter((d) => d.bulkBatchId === bulkBatchId);
    }
    return planDraftsWithBatch;
  }, [persistedState.drafts, bulkBatchId]);

  const commitState = (next: PersistedTrainerCopilotState) => {
    setPersistedState(next);
    saveTrainerCopilotState(next);
  };

  const handleSelectContextClient = (clientId: string) => {
    setContextClientId(clientId);
    const found = activeClients.find((c) => c.clientId === clientId) || null;
    if (found) setSelectedClientLink(found);
    commitState({
      ...persistedState,
      selectedClientId: clientId || undefined,
    });
  };

  const updateSelectedDraft = (updater: (draft: TrainerCopilotDraft) => TrainerCopilotDraft) => {
    if (!selectedDraft) return;
    const updated = updater({
      ...selectedDraft,
      status: selectedDraft.status === 'rejected' ? 'edited' : selectedDraft.status === 'pending' ? 'edited' : selectedDraft.status,
      updatedAtIso: new Date().toISOString(),
    });
    const nextState = upsertTrainerCopilotDraft(persistedState, updated);
    setPersistedState(nextState);
  };

  const handleSendPrompt = async (
    overridePrompt?: string,
    explicitIntent?: Parameters<typeof runTrainerCopilotWithAI>[0]['intent'],
    extraSectionTarget?: Parameters<typeof runTrainerCopilotWithAI>[0]['sectionTarget']
  ) => {
    const rawPrompt = (overridePrompt ?? promptInput).trim();
    if (!rawPrompt || !trainerId) return;

    setLoading(true);
    if (!overridePrompt) setPromptInput('');

    const trainerTurn: TrainerCopilotChatTurn = {
      id: createCopilotId('turn'),
      role: 'trainer',
      content: rawPrompt,
      ...(activeContextClient
        ? { clientId: activeContextClient.clientId, clientName: activeContextClient.clientName }
        : {}),
      screenContext: 'copilot',
      createdAtIso: new Date().toISOString(),
    };

    try {
      const compareA = activeClientPlans.previousWorkouts[1];
      const compareB = activeClientPlans.previousWorkouts[0];
      const response = await runTrainerCopilotWithAI({
        prompt: rawPrompt,
        ...(explicitIntent ? { intent: explicitIntent } : {}),
        ...(activeContextClient ? { clientId: activeContextClient.clientId } : {}),
        screenContext: trainerCopilotLaunch?.sourceScreen || 'copilot',
        localDate: today,
        history: persistedState.turns.slice(-6).map((t) => ({ role: t.role, content: t.content })),
        ...(extraSectionTarget ? { sectionTarget: extraSectionTarget } : {}),
        ...(selectedDraft?.draftType === 'diet_plan'
          ? { currentDietDraft: selectedDraft.payload }
          : activeClientPlans.diet
            ? { currentDietDraft: activeClientPlans.diet }
            : {}),
        ...(selectedDraft?.draftType === 'workout_plan'
          ? { currentWorkoutDraft: selectedDraft.payload }
          : activeClientPlans.workout
            ? { currentWorkoutDraft: activeClientPlans.workout }
            : {}),
        ...(compareA && compareB
          ? {
              comparePlanA: { title: compareA.title, days: compareA.days },
              comparePlanB: { title: compareB.title, days: compareB.days },
            }
          : {}),
      });

      const copilotTurn: TrainerCopilotChatTurn = {
        id: createCopilotId('turn'),
        role: 'copilot',
        content: response.reply,
        ...(response.clientId ? { clientId: response.clientId } : {}),
        ...(response.clientName ? { clientName: response.clientName } : {}),
        screenContext: 'copilot',
        knownFactsUsed: response.knownFactsUsed,
        ...(response.hiddenScopesNotice ? { hiddenScopesNotice: response.hiddenScopesNotice } : {}),
        suggestedFollowUps: response.suggestedFollowUps,
        ...(response.draft ? { draftId: response.draft.id } : {}),
        createdAtIso: new Date().toISOString(),
      };

      let nextState: PersistedTrainerCopilotState = {
        ...persistedState,
        turns: [...persistedState.turns, trainerTurn, copilotTurn].slice(-40),
        updatedAtIso: new Date().toISOString(),
      };
      if (response.draft) {
        nextState = upsertTrainerCopilotDraft(nextState, response.draft);
        setSelectedDraftId(response.draft.id);
      } else {
        saveTrainerCopilotState(nextState);
      }
      setPersistedState(nextState);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Trainer Copilot could not complete request.';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleApproveAndAssign = async (draft: TrainerCopilotDraft, targetClientIds?: string[]) => {
    if (!trainerId) return;
    const verifiedIds = activeClients.map((c) => c.clientId);
    const targets = (targetClientIds || assignClientIds).filter((id) => verifiedIds.includes(id));

    if (draft.draftType === 'client_message') {
      setPublishing(true);
      try {
        await sendApprovedCopilotMessageDraft({
          trainerId,
          trainerName: profile?.displayName || 'Coach',
          clientId: draft.payload.clientId,
          clientName: draft.payload.clientName,
          messageText: draft.payload.messageText,
        });
        const next = updateTrainerCopilotDraftStatus(persistedState, {
          draftId: draft.id,
          status: 'assigned',
          approvedAtIso: new Date().toISOString(),
        });
        setPersistedState(next);
        showToast(`Sent approved message to ${draft.payload.clientName}`, 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not send message.', 'error');
      } finally {
        setPublishing(false);
      }
      return;
    }

    if (targets.length === 0) {
      showToast('Select at least one active client to assign this draft.', 'error');
      return;
    }

    setPublishing(true);
    try {
      if (draft.draftType === 'diet_plan') {
        const res = await approveAndPublishTrainerDietDraft({
          trainerId,
          draft,
          clientIds: targets,
          startDate: assignStartDate,
          clientPermission: dietPerm,
          verifiedActiveClientIds: verifiedIds,
        });
        const next = updateTrainerCopilotDraftStatus(persistedState, {
          draftId: draft.id,
          status: 'assigned',
          approvedAtIso: res.approvedAtIso,
          assignedPlanId: res.planIds[0],
        });
        setPersistedState(next);
        showToast(`Approved & assigned diet plan to ${targets.length} client(s).`, 'success');
      } else if (draft.draftType === 'workout_plan') {
        const res = await approveAndPublishTrainerWorkoutDraft({
          trainerId,
          draft,
          clientIds: targets,
          startDate: assignStartDate,
          verifiedActiveClientIds: verifiedIds,
        });
        const next = updateTrainerCopilotDraftStatus(persistedState, {
          draftId: draft.id,
          status: 'assigned',
          approvedAtIso: res.approvedAtIso,
          assignedPlanId: res.planIds[0],
        });
        setPersistedState(next);
        showToast(`Approved & assigned workout plan to ${targets.length} client(s).`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval publish failed.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleSaveAsTemplate = async (draft: TrainerCopilotDraft) => {
    if (!trainerId) return;
    setPublishing(true);
    try {
      const tplId = await saveTrainerCopilotDraftAsTemplate({
        trainerId,
        draft,
        startDate: assignStartDate,
      });
      const next = updateTrainerCopilotDraftStatus(persistedState, {
        draftId: draft.id,
        status: 'template_saved',
        approvedAtIso: new Date().toISOString(),
        assignedPlanId: tplId,
      });
      setPersistedState(next);
      showToast('Draft approved and saved to Templates library.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save template.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleOpenInBuilder = (draft: TrainerCopilotDraft) => {
    if (draft.clientId) {
      const link = activeClients.find((c) => c.clientId === draft.clientId);
      if (link) setSelectedClientLink(link);
    }
    if (draft.draftType === 'diet_plan') {
      setBuilderDietPreset(draft.payload);
      setCurrentView('trainer_diet_builder');
    } else if (draft.draftType === 'workout_plan') {
      setBuilderWorkoutPreset(draft.payload);
      setCurrentView('trainer_workout_builder');
    }
  };

  const handleGenerateBulk = async () => {
    if (bulkClientIds.length === 0) {
      showToast('Select at least one active client first.', 'error');
      return;
    }
    setBulkGenerating(true);
    try {
      const res = await generateBulkTrainerPlansWithAI({
        planKind: bulkPlanKind,
        clientIds: bulkClientIds,
        ...(bulkInstruction.trim() ? { instruction: bulkInstruction.trim() } : {}),
        ...(bulkPlanKind === 'workout' ? { weeksCount: bulkWeeksCount } : { mealsPerDay: bulkMealsPerDay }),
        localDate: today,
      });
      let nextState = persistedState;
      for (const d of res.drafts) {
        nextState = upsertTrainerCopilotDraft(nextState, d);
      }
      setPersistedState(nextState);
      setBulkBatchId(res.batchId);
      if (res.drafts[0]) setSelectedDraftId(res.drafts[0].id);
      showToast(
        `Generated ${res.drafts.length} individually personalized ${bulkPlanKind} drafts (awaiting your approval).`,
        'success'
      );
      if (res.errors.length > 0) {
        showToast(`${res.errors.length} client(s) could not be generated.`, 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bulk generation failed.', 'error');
    } finally {
      setBulkGenerating(false);
    }
  };

  const handleAssignApprovedBulkDrafts = async () => {
    const approvedList = bulkDrafts.filter(
      (d) =>
        d.status === 'approved' &&
        d.clientId &&
        activeClients.some((c) => c.clientId === d.clientId) &&
        (d.draftType === 'diet_plan' || d.draftType === 'workout_plan')
    );
    if (approvedList.length === 0) {
      showToast('Approve at least one individual draft below before assigning.', 'error');
      return;
    }
    setPublishing(true);
    try {
      const verifiedIds = activeClients.map((c) => c.clientId);
      let nextState = persistedState;
      for (const d of approvedList) {
        if (!d.clientId) continue;
        if (d.draftType === 'diet_plan') {
          const res = await approveAndPublishTrainerDietDraft({
            trainerId,
            draft: d,
            clientIds: [d.clientId],
            startDate: assignStartDate,
            clientPermission: dietPerm,
            verifiedActiveClientIds: verifiedIds,
          });
          nextState = updateTrainerCopilotDraftStatus(nextState, {
            draftId: d.id,
            status: 'assigned',
            approvedAtIso: res.approvedAtIso,
            assignedPlanId: res.planIds[0],
          });
        } else if (d.draftType === 'workout_plan') {
          const res = await approveAndPublishTrainerWorkoutDraft({
            trainerId,
            draft: d,
            clientIds: [d.clientId],
            startDate: assignStartDate,
            verifiedActiveClientIds: verifiedIds,
          });
          nextState = updateTrainerCopilotDraftStatus(nextState, {
            draftId: d.id,
            status: 'assigned',
            approvedAtIso: res.approvedAtIso,
            assignedPlanId: res.planIds[0],
          });
        }
      }
      setPersistedState(nextState);
      showToast(`Assigned ${approvedList.length} approved personalized plan(s).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bulk assign failed.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <TrainerShell activeView="trainer_copilot" title="Trainer AI Copilot">
      <div className="max-w-7xl mx-auto flex flex-col gap-5">
        {/* Context & Privacy Header */}
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex flex-col gap-1 text-label-sm">
              <span className="text-light-text-secondary dark:text-dark-text-secondary">
                Coaching context
              </span>
              <select
                value={contextClientId}
                onChange={(e) => handleSelectContextClient(e.target.value)}
                aria-label="Select coaching context client"
                className="min-w-[220px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-label-md font-semibold"
              >
                <option value="">All active clients (Roster overview)</option>
                {activeClients.map((c) => (
                  <option key={c.clientId} value={c.clientId}>
                    {c.clientName} · {c.clientGoal || 'Fitness'}
                  </option>
                ))}
              </select>
            </label>

            {activeContextClient ? (
              <div className="flex flex-col gap-1 text-label-sm">
                <span className="text-light-text-secondary dark:text-dark-text-secondary">
                  Shared permissions (private notes excluded)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { k: 'Food', ok: activeContextClient.shareFood },
                    { k: 'Workouts', ok: activeContextClient.shareWorkouts },
                    { k: 'Weight', ok: activeContextClient.shareWeight },
                    { k: 'Photos', ok: activeContextClient.sharePhotos },
                  ].map((s) => (
                    <span
                      key={s.k}
                      className={`px-2 py-0.5 rounded-sm border text-label-sm ${
                        s.ok
                          ? 'bg-light-success/10 dark:bg-dark-success/10 border-light-success/30 dark:border-dark-success/30 text-light-success dark:text-dark-success font-medium'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      {s.k}: {s.ok ? 'Shared' : 'Hidden'}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                Respects each client&apos;s sharing toggles · Private coach notes never enter AI context
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {recoverableDrafts.length > 0 && (
              <span className="px-2.5 py-1 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 border border-light-warning/40 dark:border-dark-warning/40 text-light-warning dark:text-dark-warning text-label-sm font-semibold tabular-nums">
                Recoverable drafts: {recoverableDrafts.length}
              </span>
            )}
            <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
              <button
                type="button"
                onClick={() => setWorkspaceTab('assistant')}
                className={`px-3 py-1.5 rounded-sm text-label-sm font-semibold ${
                  workspaceTab === 'assistant'
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : ''
                }`}
              >
                Assistant &amp; Drafts
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceTab('bulk')}
                className={`px-3 py-1.5 rounded-sm text-label-sm font-semibold ${
                  workspaceTab === 'bulk'
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : ''
                }`}
              >
                Bulk Personalized
              </button>
            </div>
          </div>
        </section>

        {workspaceTab === 'assistant' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Conversation Pane */}
            <section className="lg:col-span-6 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline text-title-md">Coaching Copilot</h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Drafts remain editable and unapplied until you explicitly approve.
                  </p>
                </div>
                {persistedState.turns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => commitState({ ...persistedState, turns: [] })}
                    className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
                  >
                    Clear chat
                  </button>
                )}
              </div>

              {/* Quick Coaching Prompts */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    disabled={loading || (qp.needsClient && !activeContextClient)}
                    onClick={() => handleSendPrompt(qp.prompt)}
                    className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border hover:border-light-primary dark:hover:border-dark-primary text-label-sm font-medium disabled:opacity-40"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>

              {/* Conversation Feed */}
              <div className="min-h-[300px] max-h-[460px] overflow-y-auto rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-3">
                {persistedState.turns.length === 0 ? (
                  <div className="py-10 text-center flex flex-col gap-2">
                    <Icon
                      name="smart_toy"
                      className="text-[32px] mx-auto text-light-primary-text dark:text-dark-primary-text"
                    />
                    <p className="font-headline text-title-md">Ready to assist your coaching workflow</p>
                    <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary max-w-md mx-auto">
                      Ask about client adherence, compare plans, draft personalized Indian diets or multi-week workouts, or prepare client messages.
                    </p>
                  </div>
                ) : (
                  persistedState.turns.map((turn) => (
                    <div
                      key={turn.id}
                      className={`rounded-md p-3 flex flex-col gap-2 ${
                        turn.role === 'trainer'
                          ? 'bg-light-primary/15 dark:bg-dark-primary/15 border border-light-primary/30 dark:border-dark-primary/30 ml-6'
                          : 'bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border mr-4'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        <span className="font-semibold">
                          {turn.role === 'trainer' ? 'You (Coach)' : 'CALOTHRIX AI Copilot'}
                          {turn.clientName ? ` · ${turn.clientName}` : ''}
                        </span>
                        {turn.draftId && (
                          <button
                            type="button"
                            onClick={() => setSelectedDraftId(turn.draftId || '')}
                            className="text-light-primary-text dark:text-dark-primary-text font-semibold"
                          >
                            Open draft →
                          </button>
                        )}
                      </div>
                      <p className="text-body-md whitespace-pre-line">{turn.content}</p>
                      {turn.hiddenScopesNotice && (
                        <p className="text-label-sm text-light-warning dark:text-dark-warning">
                          {turn.hiddenScopesNotice}
                        </p>
                      )}
                      {turn.knownFactsUsed && turn.knownFactsUsed.length > 0 && (
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                          Evidence: {turn.knownFactsUsed.join(' · ')}
                        </p>
                      )}
                      {turn.suggestedFollowUps && turn.suggestedFollowUps.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {turn.suggestedFollowUps.map((fu) => (
                            <button
                              key={fu}
                              type="button"
                              disabled={loading}
                              onClick={() => handleSendPrompt(fu)}
                              className="px-2 py-0.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm hover:border-light-primary"
                            >
                              {fu}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendPrompt();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  placeholder={
                    activeContextClient
                      ? `Ask Copilot about ${activeContextClient.clientName} or build a plan...`
                      : 'Ask Copilot to analyze your roster or select a client above...'
                  }
                  className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2.5 text-body-md"
                />
                <button
                  type="submit"
                  disabled={loading || !promptInput.trim()}
                  className="px-4 min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
                >
                  {loading ? 'Thinking...' : 'Ask AI'}
                </button>
              </form>
            </section>

            {/* Right Draft Preview, Edit & Approval Pane */}
            <section className="lg:col-span-6 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline text-title-md">Draft Review &amp; Approval</h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Preview, edit, regenerate sections, or approve before publishing to clients.
                  </p>
                </div>
                {persistedState.drafts.length > 0 && (
                  <select
                    aria-label="Switch recoverable draft"
                    value={selectedDraft?.id || ''}
                    onChange={(e) => setSelectedDraftId(e.target.value)}
                    className="max-w-[230px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm font-medium"
                  >
                    {persistedState.drafts.map((d) => (
                      <option key={d.id} value={d.id}>
                        [{d.status.toUpperCase()}] {d.title}
                        {d.clientName ? ` · ${d.clientName}` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {!selectedDraft ? (
                <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-8 text-center flex flex-col gap-2">
                  <p className="font-headline text-title-md">No draft selected yet</p>
                  <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    Generate a diet plan, workout plan, substitution, comparison, report, or message from the left pane. Your pending drafts automatically persist across reloads.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {/* Draft Meta Header */}
                  <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-headline text-title-md">{selectedDraft.title}</span>
                      <span
                        className={`px-2 py-0.5 rounded-sm text-label-sm font-semibold uppercase ${STATUS_BADGE_TONE[selectedDraft.status]}`}
                      >
                        {selectedDraft.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {selectedDraft.summary}
                    </p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      Advisory rationale: {selectedDraft.rationale}
                    </p>
                  </div>

                  {/* Draft Payload Specific Editor */}
                  {selectedDraft.draftType === 'diet_plan' && (
                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <label className="col-span-2 sm:col-span-5 text-label-sm flex flex-col gap-1">
                          Plan title
                          <input
                            type="text"
                            value={selectedDraft.payload.title}
                            onChange={(e) =>
                              updateSelectedDraft((d) =>
                                d.draftType === 'diet_plan'
                                  ? { ...d, title: e.target.value, payload: { ...d.payload, title: e.target.value } }
                                  : d
                              )
                            }
                            className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md font-medium"
                          />
                        </label>
                        {(
                          [
                            { key: 'targetKcal', label: 'kcal' },
                            { key: 'targetProtein', label: 'Protein (g)' },
                            { key: 'targetCarbs', label: 'Carbs (g)' },
                            { key: 'targetFat', label: 'Fat (g)' },
                            { key: 'targetFiberG', label: 'Fiber (g)' },
                          ] as const
                        ).map((field) => (
                          <label key={field.key} className="text-label-sm flex flex-col gap-1">
                            {field.label}
                            <input
                              type="number"
                              value={selectedDraft.payload[field.key]}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                updateSelectedDraft((d) =>
                                  d.draftType === 'diet_plan'
                                    ? {
                                        ...d,
                                        payload: {
                                          ...d.payload,
                                          [field.key]: val,
                                        },
                                      }
                                    : d
                                );
                              }}
                              className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2 py-1.5 tabular-nums text-label-md"
                            />
                          </label>
                        ))}
                      </div>

                      {/* Deterministic Diet Adjustments */}
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedDraft((d) => {
                              if (d.draftType !== 'diet_plan') return d;
                              const adj = adjustDietPlanMacrosDeterministic({
                                days: d.payload.days,
                                currentTargets: d.payload,
                                nextTargets: { targetProtein: d.payload.targetProtein + 20 },
                              });
                              return {
                                ...d,
                                payload: { ...d.payload, ...adj },
                              };
                            })
                          }
                          className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                        >
                          +20g Protein (rebalance)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedDraft((d) => {
                              if (d.draftType !== 'diet_plan') return d;
                              const adj = adjustDietPlanMacrosDeterministic({
                                days: d.payload.days,
                                currentTargets: d.payload,
                                nextTargets: { targetKcal: Math.max(1350, d.payload.targetKcal - 200) },
                              });
                              return {
                                ...d,
                                payload: { ...d.payload, ...adj },
                              };
                            })
                          }
                          className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                        >
                          -200 kcal (scale portions)
                        </button>
                      </div>

                      {/* Quick Replace Ingredient */}
                      <div className="flex flex-wrap gap-2 items-center">
                        <input
                          type="text"
                          value={replaceFrom}
                          onChange={(e) => setReplaceFrom(e.target.value)}
                          placeholder="Replace ingredient (e.g. Paneer)"
                          className="flex-1 min-w-[140px] rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                        />
                        <input
                          type="text"
                          value={replaceTo}
                          onChange={(e) => setReplaceTo(e.target.value)}
                          placeholder="With catalog food (optional)"
                          className="flex-1 min-w-[140px] rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!replaceFrom.trim()) return;
                            updateSelectedDraft((d) => {
                              if (d.draftType !== 'diet_plan') return d;
                              const res = replaceIngredientInDietDraftDeterministic({
                                days: d.payload.days,
                                dayIndex: 0,
                                replaceFrom: replaceFrom.trim(),
                                ...(replaceTo.trim() ? { replaceTo: replaceTo.trim() } : {}),
                                preferences: { dietType: d.payload.dietType },
                                catalogFoods: allFoods,
                              });
                              showToast(
                                res.replacedCount > 0
                                  ? `Replaced ${res.replacedCount} meal item(s) with ${res.replacementName}`
                                  : `No matching "${replaceFrom}" found in Day 1.`,
                                res.replacedCount > 0 ? 'success' : 'info'
                              );
                              return { ...d, payload: { ...d.payload, days: res.days } };
                            });
                          }}
                          className="px-3 py-1.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold"
                        >
                          Replace ingredient
                        </button>
                      </div>

                      {/* Meal Slots List + Section Regeneration */}
                      <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto">
                        {(selectedDraft.payload.days[0]?.meals || []).map((meal, mIdx) => (
                          <div
                            key={`${meal.slot}-${mIdx}`}
                            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 flex flex-col gap-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-label-sm font-semibold uppercase text-light-primary-text dark:text-dark-primary-text">
                                {meal.slotLabel || meal.slot} · {meal.timeLabel}
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={loading}
                                  onClick={() =>
                                    handleSendPrompt(
                                      `Regenerate ${meal.slotLabel || meal.slot} meal only`,
                                      'diet_section_regen',
                                      { dayIndex: 0, mealIndex: mIdx, mealSlot: meal.slot }
                                    )
                                  }
                                  className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                                >
                                  Regenerate slot
                                </button>
                                <button
                                  type="button"
                                  disabled={loading}
                                  onClick={() =>
                                    handleSendPrompt(
                                      `Suggest meal alternatives for ${meal.summary}`,
                                      'diet_meal_alternatives',
                                      { dayIndex: 0, mealIndex: mIdx, mealSlot: meal.slot }
                                    )
                                  }
                                  className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary font-medium"
                                >
                                  Alternatives
                                </button>
                              </div>
                            </div>
                            <input
                              type="text"
                              value={meal.summary}
                              onChange={(e) =>
                                updateSelectedDraft((d) => {
                                  if (d.draftType !== 'diet_plan') return d;
                                  const nextDays = d.payload.days.map((dayItem, dI) =>
                                    dI === 0
                                      ? {
                                          ...dayItem,
                                          meals: dayItem.meals.map((m, idx) =>
                                            idx === mIdx ? { ...m, summary: e.target.value } : m
                                          ),
                                        }
                                      : dayItem
                                  );
                                  return { ...d, payload: { ...d.payload, days: nextDays } };
                                })
                              }
                              className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 text-body-md"
                            />
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                              {meal.calories} kcal · P {meal.protein}g · C {meal.carbs}g · F {meal.fat}g
                            </p>
                          </div>
                        ))}
                      </div>
                      {selectedDraft.payload.days[0] && (
                        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                          Day 1 Sum:{' '}
                          {(() => {
                            const t = recalculateDietDayTotals(selectedDraft.payload.days[0]);
                            return `${t.calories} kcal · P ${t.protein}g · C ${t.carbs}g · F ${t.fat}g · Fiber ${t.fiber}g`;
                          })()}
                        </p>
                      )}
                    </div>
                  )}

                  {selectedDraft.draftType === 'workout_plan' && (
                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <label className="sm:col-span-2 text-label-sm flex flex-col gap-1">
                          Plan title
                          <input
                            type="text"
                            value={selectedDraft.payload.title}
                            onChange={(e) =>
                              updateSelectedDraft((d) =>
                                d.draftType === 'workout_plan'
                                  ? { ...d, title: e.target.value, payload: { ...d.payload, title: e.target.value } }
                                  : d
                              )
                            }
                            className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md font-medium"
                          />
                        </label>
                        <label className="text-label-sm flex flex-col gap-1">
                          Duration (weeks)
                          <input
                            type="number"
                            min={1}
                            max={16}
                            value={selectedDraft.payload.weeksCount}
                            onChange={(e) =>
                              updateSelectedDraft((d) =>
                                d.draftType === 'workout_plan'
                                  ? {
                                      ...d,
                                      payload: {
                                        ...d.payload,
                                        weeksCount: Math.max(1, Math.min(16, Number(e.target.value) || 4)),
                                      },
                                    }
                                  : d
                              )
                            }
                            className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 tabular-nums text-label-md"
                          />
                        </label>
                      </div>

                      {/* Weekly Volume Controls */}
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedDraft((d) => {
                              if (d.draftType !== 'workout_plan') return d;
                              const vol = adjustWorkoutWeeklyVolumeDeterministic({
                                days: d.payload.days,
                                deltaPct: 15,
                              });
                              showToast(vol.summaryNote, 'info');
                              return {
                                ...d,
                                payload: { ...d.payload, days: vol.days, weeklyVolumeNote: vol.summaryNote },
                              };
                            })
                          }
                          className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                        >
                          +15% weekly volume
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedDraft((d) => {
                              if (d.draftType !== 'workout_plan') return d;
                              const vol = adjustWorkoutWeeklyVolumeDeterministic({
                                days: d.payload.days,
                                deltaPct: -20,
                              });
                              showToast(vol.summaryNote, 'info');
                              return {
                                ...d,
                                payload: { ...d.payload, days: vol.days, weeklyVolumeNote: vol.summaryNote },
                              };
                            })
                          }
                          className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium"
                        >
                          -20% deload volume
                        </button>
                      </div>

                      <div className="flex flex-col gap-2 max-h-[300px] overflow-y-auto">
                        {selectedDraft.payload.days.map((dayItem, dIdx) => (
                          <div
                            key={`${dayItem.label}-${dIdx}`}
                            className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 flex flex-col gap-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-headline text-label-md">
                                {dayItem.label} · {dayItem.focus}
                              </p>
                              <button
                                type="button"
                                disabled={loading}
                                onClick={() =>
                                  handleSendPrompt(
                                    `Regenerate workout day ${dIdx + 1} (${dayItem.label})`,
                                    'workout_section_regen',
                                    { dayIndex: dIdx }
                                  )
                                }
                                className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                              >
                                Regenerate day
                              </button>
                            </div>
                            {dayItem.exercises.map((ex, exIdx) => (
                              <div
                                key={`${ex.name}-${exIdx}`}
                                className="flex flex-wrap items-center justify-between gap-2 text-label-sm py-1 border-t border-light-border/60 dark:border-dark-border/60"
                              >
                                <span className="font-medium">
                                  {ex.name}{' '}
                                  {ex.videoSource === 'calotrix_3d' && (
                                    <span className="text-light-primary-text dark:text-dark-primary-text">
                                      [3D demo]
                                    </span>
                                  )}
                                </span>
                                <div className="flex items-center gap-1.5 tabular-nums">
                                  <input
                                    type="number"
                                    min={1}
                                    max={10}
                                    value={ex.sets}
                                    onChange={(e) =>
                                      updateSelectedDraft((d) => {
                                        if (d.draftType !== 'workout_plan') return d;
                                        const nextDays = d.payload.days.map((dy, di) =>
                                          di === dIdx
                                            ? {
                                                ...dy,
                                                exercises: dy.exercises.map((item, ei) =>
                                                  ei === exIdx
                                                    ? { ...item, sets: Math.max(1, Number(e.target.value) || 3) }
                                                    : item
                                                ),
                                              }
                                            : dy
                                        );
                                        return { ...d, payload: { ...d.payload, days: nextDays } };
                                      })
                                    }
                                    className="w-12 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-1.5 py-0.5 text-center"
                                  />
                                  <span>× {ex.reps}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedDraft.draftType === 'client_message' && (
                    <div className="flex flex-col gap-2.5">
                      <label className="text-label-sm flex flex-col gap-1">
                        Subject
                        <input
                          type="text"
                          value={selectedDraft.payload.subject}
                          onChange={(e) =>
                            updateSelectedDraft((d) =>
                              d.draftType === 'client_message'
                                ? { ...d, payload: { ...d.payload, subject: e.target.value } }
                                : d
                            )
                          }
                          className="rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-md"
                        />
                      </label>
                      <label className="text-label-sm flex flex-col gap-1">
                        Message to {selectedDraft.payload.clientName}
                        <textarea
                          rows={5}
                          value={selectedDraft.payload.messageText}
                          onChange={(e) =>
                            updateSelectedDraft((d) =>
                              d.draftType === 'client_message'
                                ? { ...d, payload: { ...d.payload, messageText: e.target.value } }
                                : d
                            )
                          }
                          className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 text-body-md"
                        />
                      </label>
                    </div>
                  )}

                  {selectedDraft.draftType === 'weekly_report' && (
                    <div className="flex flex-col gap-2.5">
                      <label className="text-label-sm flex flex-col gap-1">
                        Report summary
                        <textarea
                          rows={4}
                          value={selectedDraft.payload.summary}
                          onChange={(e) =>
                            updateSelectedDraft((d) =>
                              d.draftType === 'weekly_report'
                                ? { ...d, payload: { ...d.payload, summary: e.target.value } }
                                : d
                            )
                          }
                          className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 text-body-md"
                        />
                      </label>
                      <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 text-label-sm flex flex-col gap-1">
                        <p className="font-semibold">Wins: {selectedDraft.payload.wins.join(' · ')}</p>
                        <p>Watch: {selectedDraft.payload.watchItems.join(' · ')}</p>
                        <p>Next week: {selectedDraft.payload.nextWeekPlan.join(' · ')}</p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard
                            .writeText(selectedDraft.payload.shareableSummaryText)
                            .catch(() => {});
                          showToast('Copied shareable weekly report', 'success');
                        }}
                        className="self-start px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold"
                      >
                        Copy report text
                      </button>
                    </div>
                  )}

                  {selectedDraft.draftType === 'plan_comparison' && (
                    <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2 text-label-sm">
                      <p className="font-semibold">
                        {selectedDraft.payload.planATitle} vs {selectedDraft.payload.planBTitle}
                      </p>
                      <p className="tabular-nums">{selectedDraft.payload.daysCompare}</p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                        {selectedDraft.payload.muscleGroupDelta.map((row) => (
                          <div
                            key={row.muscleGroup}
                            className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 tabular-nums"
                          >
                            <span className="font-semibold">{row.muscleGroup}:</span> {row.planASets} →{' '}
                            {row.planBSets} ({row.deltaSets >= 0 ? '+' : ''}
                            {row.deltaSets})
                          </div>
                        ))}
                      </div>
                      {selectedDraft.payload.recommendations.map((rec, i) => (
                        <p key={i} className="text-light-text-secondary dark:text-dark-text-secondary">
                          • {rec}
                        </p>
                      ))}
                    </div>
                  )}

                  {selectedDraft.draftType === 'exercise_substitution' && (
                    <div className="flex flex-col gap-2">
                      <p className="text-label-sm">
                        Replacing <strong>{selectedDraft.payload.targetExerciseName}</strong>:
                      </p>
                      {selectedDraft.payload.alternatives.map((alt, i) => (
                        <label
                          key={`${alt.name}-${i}`}
                          className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 flex items-center justify-between gap-2 cursor-pointer text-label-sm"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="radio"
                              name="copilot-ex-sub"
                              checked={selectedDraft.payload.selectedAlternativeIndex === i}
                              onChange={() =>
                                updateSelectedDraft((d) =>
                                  d.draftType === 'exercise_substitution'
                                    ? {
                                        ...d,
                                        payload: { ...d.payload, selectedAlternativeIndex: i },
                                      }
                                    : d
                                )
                              }
                            />
                            <span className="font-semibold">{alt.name}</span> ({alt.muscleGroup})
                          </span>
                          <span className="text-light-primary-text dark:text-dark-primary-text">
                            {alt.videoSource === 'calotrix_3d' ? '3D demo' : 'Custom'}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}

                  {selectedDraft.draftType === 'diet_alternatives' && (
                    <div className="flex flex-col gap-2">
                      <p className="text-label-sm">
                        Catalog alternatives for <strong>{selectedDraft.payload.sourceMealSummary}</strong>:
                      </p>
                      {selectedDraft.payload.alternatives.map((alt, i) => (
                        <div
                          key={`${alt.name}-${i}`}
                          className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 text-label-sm"
                        >
                          <p className="font-semibold">{alt.name} ({alt.servingLabel})</p>
                          <p className="text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                            {alt.calories} kcal · P {alt.protein}g · C {alt.carbs}g · F {alt.fat}g ·{' '}
                            {(alt.reasons || []).join(' · ') || alt.macroDeltaSummary}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Assignment Target & Explicit Approval Action Bar */}
                  {(selectedDraft.draftType === 'diet_plan' || selectedDraft.draftType === 'workout_plan') && (
                    <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-col gap-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="text-label-sm flex flex-col gap-1">
                          Assign start date
                          <input
                            type="date"
                            value={assignStartDate}
                            onChange={(e) => setAssignStartDate(e.target.value)}
                            className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                          />
                        </label>
                        {selectedDraft.draftType === 'diet_plan' && (
                          <label className="text-label-sm flex flex-col gap-1">
                            Client permission
                            <select
                              value={dietPerm}
                              onChange={(e) => setDietPerm(e.target.value as TrainerEditPermission)}
                              className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                            >
                              <option value="swaps_only">Swaps allowed</option>
                              <option value="locked">Locked by coach</option>
                              <option value="editable">Editable</option>
                            </select>
                          </label>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {activeClients.map((c) => (
                          <label key={c.clientId} className="inline-flex items-center gap-1.5 text-label-sm cursor-pointer">
                            <input
                              type="checkbox"
                              checked={assignClientIds.includes(c.clientId)}
                              onChange={() =>
                                setAssignClientIds((prev) =>
                                  prev.includes(c.clientId)
                                    ? prev.filter((id) => id !== c.clientId)
                                    : [...prev, c.clientId]
                                )
                              }
                              className="accent-[#C6F24E]"
                            />
                            <span>{c.clientName}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Explicit Human Approval Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {(selectedDraft.draftType === 'diet_plan' ||
                      selectedDraft.draftType === 'workout_plan' ||
                      selectedDraft.draftType === 'client_message') && (
                      <button
                        type="button"
                        disabled={publishing || selectedDraft.status === 'rejected'}
                        onClick={() => handleApproveAndAssign(selectedDraft)}
                        className="min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
                      >
                        {selectedDraft.draftType === 'client_message'
                          ? 'Approve & Send Message'
                          : 'Approve & Assign'}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={selectedDraft.status === 'rejected'}
                      onClick={() => {
                        const next = updateTrainerCopilotDraftStatus(persistedState, {
                          draftId: selectedDraft.id,
                          status: 'approved',
                          approvedAtIso: new Date().toISOString(),
                        });
                        setPersistedState(next);
                        showToast('Draft marked approved.', 'success');
                      }}
                      className="min-h-[40px] px-3.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-semibold disabled:opacity-50"
                    >
                      Approve
                    </button>

                    {(selectedDraft.draftType === 'diet_plan' || selectedDraft.draftType === 'workout_plan') && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenInBuilder(selectedDraft)}
                          className="min-h-[40px] px-3.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                        >
                          Open in Builder
                        </button>
                        <button
                          type="button"
                          disabled={publishing || selectedDraft.status === 'rejected'}
                          onClick={() => handleSaveAsTemplate(selectedDraft)}
                          className="min-h-[40px] px-3.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium disabled:opacity-50"
                        >
                          Save as Template
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const next = updateTrainerCopilotDraftStatus(persistedState, {
                          draftId: selectedDraft.id,
                          status: 'rejected',
                        });
                        setPersistedState(next);
                        showToast('Draft rejected and kept unapplied.', 'info');
                      }}
                      className="min-h-[40px] px-3.5 rounded-md border border-light-error/40 dark:border-dark-error/40 text-light-error dark:text-dark-error text-label-md font-medium"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Bulk Personalized Operations Tab */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <aside className="lg:col-span-4 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4 h-fit">
              <div>
                <h2 className="font-headline text-title-md">Bulk Personalized Generator</h2>
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  Generates individually tailored plans per client from each client&apos;s shared goals and history — never identical clones.
                </p>
              </div>

              <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border">
                <button
                  type="button"
                  onClick={() => setBulkPlanKind('diet')}
                  className={`py-1.5 rounded-sm text-label-sm font-semibold ${
                    bulkPlanKind === 'diet'
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : ''
                  }`}
                >
                  Diet Plans
                </button>
                <button
                  type="button"
                  onClick={() => setBulkPlanKind('workout')}
                  className={`py-1.5 rounded-sm text-label-sm font-semibold ${
                    bulkPlanKind === 'workout'
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : ''
                  }`}
                >
                  Workout Plans
                </button>
              </div>

              {bulkPlanKind === 'workout' ? (
                <label className="text-label-sm flex flex-col gap-1">
                  Block length (weeks)
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={bulkWeeksCount}
                    onChange={(e) => setBulkWeeksCount(Math.max(1, Math.min(16, Number(e.target.value) || 4)))}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 tabular-nums"
                  />
                </label>
              ) : (
                <label className="text-label-sm flex flex-col gap-1">
                  Meals per day
                  <input
                    type="number"
                    min={3}
                    max={6}
                    value={bulkMealsPerDay}
                    onChange={(e) => setBulkMealsPerDay(Math.max(3, Math.min(6, Number(e.target.value) || 4)))}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 tabular-nums"
                  />
                </label>
              )}

              <label className="text-label-sm flex flex-col gap-1">
                Coaching direction (optional)
                <textarea
                  rows={3}
                  value={bulkInstruction}
                  onChange={(e) => setBulkInstruction(e.target.value)}
                  placeholder="e.g. Prioritize high-protein Indian vegetarian swaps or progressive 4-week overload"
                  className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 text-body-md"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-label-sm font-medium">
                    Select active clients ({bulkClientIds.length})
                  </span>
                  {activeClients.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBulkClientIds(
                          bulkClientIds.length === activeClients.length
                            ? []
                            : activeClients.map((c) => c.clientId)
                        )
                      }
                      className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold"
                    >
                      {bulkClientIds.length === activeClients.length ? 'Clear' : 'Select all'}
                    </button>
                  )}
                </div>
                <div className="max-h-52 overflow-y-auto rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-2.5 flex flex-col gap-1.5">
                  {activeClients.map((c) => (
                    <label key={c.clientId} className="flex items-center gap-2 text-label-md cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkClientIds.includes(c.clientId)}
                        onChange={() =>
                          setBulkClientIds((prev) =>
                            prev.includes(c.clientId)
                              ? prev.filter((id) => id !== c.clientId)
                              : [...prev, c.clientId]
                          )
                        }
                        className="accent-[#C6F24E]"
                      />
                      <span className="truncate">{c.clientName}</span>
                      <span className="ml-auto text-label-sm text-light-text-secondary dark:text-dark-text-secondary capitalize">
                        {c.clientGoal || 'Fitness'}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={bulkGenerating || bulkClientIds.length === 0}
                onClick={handleGenerateBulk}
                className="w-full min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
              >
                {bulkGenerating
                  ? 'Generating personalized drafts...'
                  : `Generate ${bulkClientIds.length || ''} Personalized Drafts`}
              </button>
            </aside>

            <section className="lg:col-span-8 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-headline text-title-md">
                    Individual Client Draft Review ({bulkDrafts.length})
                  </h2>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Review and approve each personalized draft before bulk assignment.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={publishing || bulkDrafts.filter((d) => d.status === 'approved').length === 0}
                  onClick={handleAssignApprovedBulkDrafts}
                  className="min-h-[40px] px-4 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md disabled:opacity-50"
                >
                  Assign Approved Plans ({bulkDrafts.filter((d) => d.status === 'approved').length})
                </button>
              </div>

              {bulkDrafts.length === 0 ? (
                <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-8 text-center">
                  <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
                    Select multiple clients on the left to generate personalized diet or workout drafts.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {bulkDrafts.map((d) => (
                    <div
                      key={d.id}
                      className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 flex flex-col gap-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={d.clientName || 'Client'} sizeClass="w-9 h-9" />
                          <div>
                            <p className="font-headline text-title-md">{d.clientName || 'Client'}</p>
                            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                              {d.title} · {d.summary}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-sm text-label-sm font-semibold uppercase ${STATUS_BADGE_TONE[d.status]}`}
                        >
                          {d.status.replace('_', ' ')}
                        </span>
                      </div>

                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        Personalization: {d.rationale}
                      </p>

                      {d.draftType === 'diet_plan' && (
                        <p className="text-label-sm tabular-nums font-medium">
                          {d.payload.targetKcal} kcal · P {d.payload.targetProtein}g · C{' '}
                          {d.payload.targetCarbs}g · F {d.payload.targetFat}g ·{' '}
                          {d.payload.isVegetarian ? 'Vegetarian' : d.payload.dietType}
                        </p>
                      )}
                      {d.draftType === 'workout_plan' && (
                        <p className="text-label-sm tabular-nums font-medium">
                          {d.payload.days.length} days/wk · {d.payload.weeksCount} weeks ·{' '}
                          {d.payload.level} · {d.payload.goalTag}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={d.status === 'rejected' || d.status === 'assigned'}
                          onClick={() => {
                            const next = updateTrainerCopilotDraftStatus(persistedState, {
                              draftId: d.id,
                              status: 'approved',
                              approvedAtIso: new Date().toISOString(),
                            });
                            setPersistedState(next);
                          }}
                          className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-50"
                        >
                          {d.status === 'approved' ? 'Approved ✓' : 'Approve Draft'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDraftId(d.id);
                            setWorkspaceTab('assistant');
                          }}
                          className="px-3 py-1.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                        >
                          Preview &amp; Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenInBuilder(d)}
                          className="px-3 py-1.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                        >
                          Open in Builder
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = updateTrainerCopilotDraftStatus(persistedState, {
                              draftId: d.id,
                              status: 'rejected',
                            });
                            setPersistedState(next);
                          }}
                          className="px-3 py-1.5 rounded-sm border border-light-error/40 text-light-error dark:text-dark-error text-label-sm font-medium"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </TrainerShell>
  );
};
