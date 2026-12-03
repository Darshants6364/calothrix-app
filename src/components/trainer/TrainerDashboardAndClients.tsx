import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  commentOnClientLog,
  copyDietPlanToClient,
  copyWorkoutPlanToClient,
  deleteTrainerNote,
  dismissTrainerAlert,
  ensureChatThread,
  markCheckInReviewed,
  markThreadRead,
  saveTrainerNote,
  sendChatMessage,
  subscribeChatMessages,
} from '../../services/firestoreService.ts';
import { ChatMessage, TrainerLink } from '../../types/calotrix.ts';
import {
  build28DayAdherenceMatrix,
  evaluateTrainerClientStatus,
  TrainerClientChip,
} from '../../utils/adherence.ts';
import { todayDateIso } from '../../utils/image.ts';
import { exportPlanAsPdf, exportPlanAsPng } from '../../utils/planExport.ts';
import { Avatar, Icon, MediaImage } from '../shared/CommonUI.tsx';
import { TrainerShell } from './TrainerShell.tsx';

// 1. Trainer Today Dashboard
export const TrainerTodayView: React.FC = () => {
  const {
    trainerClientLinks,
    trainerSharedAdherence,
    trainerSharedWorkouts,
    trainerSharedCheckIns,
    setSelectedClientLink,
    setCurrentView,
    showToast,
  } = useApp();

  const activeClients = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active'),
    [trainerClientLinks]
  );

  const today = todayDateIso();

  const clientEvaluations = useMemo(() => {
    return activeClients.map((link) => {
      const clientAdherence = trainerSharedAdherence.filter((a) => a.userId === link.clientId);
      const clientCheckIns = trainerSharedCheckIns.filter((ci) => ci.userId === link.clientId);
      return {
        link,
        eval: evaluateTrainerClientStatus({ link, clientAdherence, clientCheckIns, todayIso: today }),
      };
    });
  }, [activeClients, trainerSharedAdherence, trainerSharedCheckIns, today]);

  const trainedTodayCount = clientEvaluations.filter((x) =>
    x.eval.chips.includes('Trained today')
  ).length;
  const loggedTodayCount = clientEvaluations.filter(
    (x) =>
      x.link.shareFood &&
      trainerSharedAdherence.some(
        (a) => a.userId === x.link.clientId && a.date === today && a.foodLogged
      )
  ).length;
  const dueCheckIns = trainerSharedCheckIns.filter((c) => !c.reviewedByTrainer);

  // TODO(fcm-push): Send Firebase Cloud Messaging push notification to trainer for high-priority adherence alerts once Blaze/IAM project is linked.
  const attentionQueue = useMemo(() => {
    return clientEvaluations.flatMap(({ link, eval: ev }) =>
      ev.alerts.map((alert) => ({ link, alert }))
    );
  }, [clientEvaluations]);

  const recentStream = useMemo(() => {
    const events: Array<{ id: string; title: string; subtitle: string; icon: string }> = [];
    trainerSharedWorkouts.slice(0, 4).forEach((w) => {
      const client = activeClients.find((c) => c.clientId === w.userId);
      events.push({
        id: `w-${w.id}`,
        title: `${client?.clientName || 'Client'} completed ${w.title}`,
        subtitle: `${w.totalVolumeKg.toLocaleString()} kg volume · ${w.sessionDate}`,
        icon: 'fitness_center',
      });
    });
    trainerSharedCheckIns.slice(0, 4).forEach((ci) => {
      const client = activeClients.find((c) => c.clientId === ci.userId);
      events.push({
        id: `c-${ci.id}`,
        title: `${client?.clientName || 'Client'} submitted Week ${ci.weekNumber} check-in`,
        subtitle: `${ci.weightKg} kg · Mood: ${ci.mood}`,
        icon: 'fact_check',
      });
    });
    return events.slice(0, 6);
  }, [trainerSharedWorkouts, trainerSharedCheckIns, activeClients]);

  return (
    <TrainerShell activeView="trainer_today" title="Today">
      <div className="max-w-6xl mx-auto flex flex-col gap-6">
        {/* Stat Row */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Active clients', value: activeClients.length, icon: 'groups' },
            { label: 'Trained / logged today', value: `${trainedTodayCount} / ${loggedTodayCount}`, icon: 'bolt' },
            { label: 'Needs attention', value: attentionQueue.length, icon: 'warning' },
            { label: 'Check-ins due', value: dueCheckIns.length, icon: 'fact_check' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">{stat.label}</p>
                <p className="font-display text-display-lg tabular-nums mt-1">{stat.value}</p>
              </div>
              <div className="w-11 h-11 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex items-center justify-center">
                <Icon name={stat.icon} className="text-[22px] text-light-primary-text dark:text-dark-primary-text" />
              </div>
            </div>
          ))}
        </section>

        {/* Quick Actions */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'Build workout plan', view: 'trainer_workout_builder' as const, icon: 'fitness_center' },
            { label: 'Build diet plan', view: 'trainer_diet_builder' as const, icon: 'restaurant_menu' },
            { label: 'Import plan with AI', view: 'trainer_import_plan' as const, icon: 'auto_awesome' },
            { label: 'Invite client', view: 'trainer_invite_client' as const, icon: 'person_add' },
          ].map((qa) => (
            <button
              key={qa.view}
              type="button"
              onClick={() => setCurrentView(qa.view)}
              className="p-3.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border hover:border-light-primary dark:hover:border-dark-primary flex items-center gap-2.5 text-left"
            >
              <Icon name={qa.icon} className="text-light-primary-text dark:text-dark-primary-text" />
              <span className="text-label-md font-semibold">{qa.label}</span>
            </button>
          ))}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Needs Attention Queue */}
          <section className="lg:col-span-2 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md">Needs attention ({attentionQueue.length})</h2>
              <button
                type="button"
                onClick={() => setCurrentView('trainer_clients')}
                className="text-label-md text-light-primary-text dark:text-dark-primary-text font-semibold"
              >
                All clients →
              </button>
            </div>

            {activeClients.length === 0 ? (
              <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-6 text-center flex flex-col gap-3">
                <p className="font-headline text-title-md">Invite your first client</p>
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  Share your referral code so clients link to your studio and share their meals, workouts, and check-ins.
                </p>
                <button
                  type="button"
                  onClick={() => setCurrentView('trainer_invite_client')}
                  className="mx-auto px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  Open invite card
                </button>
              </div>
            ) : attentionQueue.length === 0 && dueCheckIns.length === 0 ? (
              <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary py-4">
                All active clients are on track today.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {attentionQueue.map(({ link, alert }) => (
                  <div
                    key={`${link.id}-${alert.id}`}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar name={link.clientName} />
                      <div>
                        <p className="font-headline text-title-md">{link.clientName}</p>
                        <p className="text-label-sm text-light-warning dark:text-dark-warning">
                          {alert.title}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClientLink(link);
                          setCurrentView('trainer_messages');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
                      >
                        Message
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClientLink(link);
                          setCurrentView('trainer_client_detail');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await dismissTrainerAlert(link.id, alert.id);
                          showToast(`Dismissed alert for ${link.clientName}`, 'success');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent Activity Stream */}
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
            <h2 className="font-headline text-title-md">Recent activity</h2>
            {recentStream.length === 0 ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Shared workouts and weekly check-ins will appear here in real time.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {recentStream.map((ev) => (
                  <li key={ev.id} className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex items-center justify-center shrink-0">
                      <Icon name={ev.icon} className="text-[18px] text-light-primary-text dark:text-dark-primary-text" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-label-md font-medium">{ev.title}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        {ev.subtitle}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </TrainerShell>
  );
};

// 2. Trainer Clients List + Right Quick Preview Drawer
export const TrainerClientsView: React.FC = () => {
  const {
    trainerClientLinks,
    trainerSharedAdherence,
    trainerSharedCheckIns,
    setSelectedClientLink,
    setCurrentView,
  } = useApp();

  const [filter, setFilter] = useState<'all' | TrainerClientChip>('all');
  const [search, setSearch] = useState('');
  const [previewClient, setPreviewClient] = useState<TrainerLink | null>(null);

  const today = todayDateIso();
  const activeClients = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active'),
    [trainerClientLinks]
  );

  const clientStatusMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateTrainerClientStatus>>();
    activeClients.forEach((link) => {
      const clientAdherence = trainerSharedAdherence.filter((a) => a.userId === link.clientId);
      const clientCheckIns = trainerSharedCheckIns.filter((ci) => ci.userId === link.clientId);
      map.set(
        link.clientId,
        evaluateTrainerClientStatus({ link, clientAdherence, clientCheckIns, todayIso: today })
      );
    });
    return map;
  }, [activeClients, trainerSharedAdherence, trainerSharedCheckIns, today]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeClients.filter((c) => {
      if (q && !c.clientName.toLowerCase().includes(q) && !(c.clientGoal || '').toLowerCase().includes(q)) {
        return false;
      }
      if (filter === 'all') return true;
      const st = clientStatusMap.get(c.clientId);
      return Boolean(st?.chips.includes(filter));
    });
  }, [activeClients, filter, search, clientStatusMap]);

  const chipTone = (chip: TrainerClientChip) => {
    if (chip === 'Trained today') {
      return 'bg-light-success/15 dark:bg-dark-success/15 text-light-success dark:text-dark-success';
    }
    if (chip === 'Missed 2+ days') {
      return 'bg-light-error/15 dark:bg-dark-error/15 text-light-error dark:text-dark-error';
    }
    return 'bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning';
  };

  return (
    <TrainerShell activeView="trainer_clients" title="Clients">
      <div className="max-w-6xl mx-auto flex flex-col lg:flex-row gap-6">
        <div className="flex-1 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: `All (${activeClients.length})` },
                  { id: 'Trained today', label: 'Trained today' },
                  { id: 'Missed 2+ days', label: 'Missed 2+ days' },
                  { id: "Hasn't logged food", label: "Hasn't logged food" },
                  { id: 'Check-in due', label: 'Check-in due' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`px-3 py-1.5 rounded-full text-label-md border ${
                    filter === f.id
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                      : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search clients..."
                className="rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-3 py-2 text-label-md"
              />
              <button
                type="button"
                onClick={() => setCurrentView('trainer_invite_client')}
                className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
              >
                + Invite
              </button>
            </div>
          </div>

          {filteredClients.length === 0 ? (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-8 text-center flex flex-col gap-3">
              <p className="font-headline text-title-md">No clients match this filter</p>
              <button
                type="button"
                onClick={() => setCurrentView('trainer_invite_client')}
                className="mx-auto px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
              >
                Invite a client
              </button>
            </div>
          ) : (
            <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead className="border-b border-light-border dark:border-dark-border text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  <tr>
                    <th className="py-3 px-4">Client</th>
                    <th className="py-3 px-4 hidden sm:table-cell">Status</th>
                    <th className="py-3 px-4 hidden md:table-cell">Shared permissions</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {filteredClients.map((c) => {
                    const st = clientStatusMap.get(c.clientId);
                    return (
                      <tr
                        key={c.id}
                        onClick={() => setPreviewClient(c)}
                        className="cursor-pointer hover:bg-light-surface-raised/60 dark:hover:bg-dark-surface-raised/60"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <Avatar name={c.clientName} />
                            <div>
                              <p className="font-medium text-body-md">{c.clientName}</p>
                              <p className="text-label-sm capitalize text-light-text-secondary dark:text-dark-text-secondary">
                                {c.clientGoal || 'General fitness'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 hidden sm:table-cell">
                          <div className="flex flex-wrap gap-1">
                            {st && st.chips.length > 0 ? (
                              st.chips.map((chip) => (
                                <span
                                  key={chip}
                                  className={`px-2 py-0.5 rounded-sm text-label-sm font-semibold ${chipTone(chip)}`}
                                >
                                  {chip}
                                </span>
                              ))
                            ) : (
                              <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                                On track
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 hidden md:table-cell text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                          {[
                            c.shareFood && 'Food',
                            c.shareWorkouts && 'Workouts',
                            c.shareWeight && 'Weight',
                            c.sharePhotos && 'Photos',
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'Private'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedClientLink(c);
                              setCurrentView('trainer_client_detail');
                            }}
                            className="px-3 py-1.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Quick Preview Side Panel */}
        {previewClient && (
          <aside className="w-full lg:w-80 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4 h-fit">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Avatar name={previewClient.clientName} />
                <div>
                  <h2 className="font-headline text-title-md">{previewClient.clientName}</h2>
                  <p className="text-label-sm capitalize text-light-text-secondary dark:text-dark-text-secondary">
                    {previewClient.clientGoal}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setPreviewClient(null)}>
                <Icon name="close" />
              </button>
            </div>
            {(clientStatusMap.get(previewClient.clientId)?.chips.length || 0) > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {clientStatusMap.get(previewClient.clientId)?.chips.map((chip) => (
                  <span key={chip} className={`px-2 py-0.5 rounded-sm text-label-sm font-semibold ${chipTone(chip)}`}>
                    {chip}
                  </span>
                ))}
              </div>
            )}
            <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 text-label-md flex flex-col gap-1">
              <span>Food sharing: {previewClient.shareFood ? 'Enabled' : 'Hidden'}</span>
              <span>Workouts: {previewClient.shareWorkouts ? 'Enabled' : 'Hidden'}</span>
              <span>Weight: {previewClient.shareWeight ? 'Enabled' : 'Hidden'}</span>
              <span>Photos: {previewClient.sharePhotos ? 'Enabled' : 'Hidden'}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedClientLink(previewClient);
                setCurrentView('trainer_client_detail');
              }}
              className="w-full min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
            >
              Open full profile
            </button>
          </aside>
        )}
      </div>
    </TrainerShell>
  );
};

// 3. Client Detail View (7 Tabs)
export const TrainerClientDetailView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    selectedClientLink,
    trainerClientLinks,
    trainerSharedMeals,
    trainerSharedWorkouts,
    trainerSharedProgress,
    trainerSharedCheckIns,
    trainerSharedAdherence,
    trainerNotes,
    workoutPlans,
    dietPlans,
    setCurrentView,
    showToast,
  } = useApp();

  const client = selectedClientLink || trainerClientLinks.find((l) => l.status === 'active') || null;
  const [tab, setTab] = useState<'overview' | 'workouts' | 'food' | 'progress' | 'photos' | 'notes' | 'chat'>('overview');
  const [noteInput, setNoteInput] = useState('');
  const [threadId, setThreadId] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [copyTargets, setCopyTargets] = useState<Record<string, string>>({});

  const cMeals = useMemo(
    () => (client?.shareFood ? trainerSharedMeals.filter((m) => m.userId === client.clientId) : []),
    [trainerSharedMeals, client]
  );
  const cWorkouts = useMemo(
    () => (client?.shareWorkouts ? trainerSharedWorkouts.filter((w) => w.userId === client.clientId) : []),
    [trainerSharedWorkouts, client]
  );
  const cProgress = useMemo(
    () => (client?.shareWeight ? trainerSharedProgress.filter((p) => p.userId === client.clientId) : []),
    [trainerSharedProgress, client]
  );
  const cCheckIns = useMemo(
    () => (client?.sharePhotos ? trainerSharedCheckIns.filter((ci) => ci.userId === client.clientId) : []),
    [trainerSharedCheckIns, client]
  );
  const cAdherence = useMemo(
    () => (client ? trainerSharedAdherence.filter((a) => a.userId === client.clientId) : []),
    [trainerSharedAdherence, client]
  );
  const cNotes = useMemo(
    () => (client ? trainerNotes.filter((n) => n.clientId === client.clientId) : []),
    [trainerNotes, client]
  );
  const cWorkoutPlans = useMemo(
    () => (client ? workoutPlans.filter((p) => p.clientId === client.clientId) : []),
    [workoutPlans, client]
  );
  const cDietPlans = useMemo(
    () => (client ? dietPlans.filter((p) => p.clientId === client.clientId) : []),
    [dietPlans, client]
  );

  const otherActiveClients = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active' && l.clientId !== client?.clientId),
    [trainerClientLinks, client?.clientId]
  );

  const today = todayDateIso();
  const matrix28 = useMemo(
    () =>
      client
        ? build28DayAdherenceMatrix(cAdherence, today, client.shareFood, client.shareWorkouts)
        : [],
    [client, cAdherence, today]
  );

  const proteinAdherencePct = useMemo(() => {
    if (!client?.shareFood) return null;
    const recent28 = matrix28.filter((d) => d.foodLogged);
    if (recent28.length === 0) return 0;
    const hitCount = recent28.filter((d) => d.proteinHit).length;
    return Math.round((hitCount / recent28.length) * 100);
  }, [client?.shareFood, matrix28]);

  const handleSendComment = async (
    col: 'mealLogs' | 'workoutSessions' | 'weeklyCheckIns',
    docId: string
  ) => {
    if (!firebaseUser || !client) return;
    const text = (commentDrafts[docId] || '').trim();
    if (!text) return;
    await commentOnClientLog({
      collection: col,
      docId,
      trainerId: firebaseUser.uid,
      clientId: client.clientId,
      comment: text,
    });
    setCommentDrafts((prev) => ({ ...prev, [docId]: '' }));
    showToast('Coach comment sent to client', 'success');
  };

  useEffect(() => {
    if (tab !== 'chat' || !firebaseUser || !client || !profile) return;
    let unsub: (() => void) | undefined;
    ensureChatThread({
      trainerId: firebaseUser.uid,
      clientId: client.clientId,
      trainerName: profile.displayName,
      clientName: client.clientName,
    }).then((tid) => {
      setThreadId(tid);
      markThreadRead(tid, 'trainer');
      unsub = subscribeChatMessages(tid, setMessages);
    });
    return () => unsub?.();
  }, [tab, firebaseUser, client?.clientId]);

  if (!client) {
    return (
      <TrainerShell activeView="trainer_client_detail" title="Client Detail">
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-8 text-center">
          <p className="text-body-md">Select a client from the Clients list first.</p>
          <button
            type="button"
            onClick={() => setCurrentView('trainer_clients')}
            className="mt-4 px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            Go to Clients
          </button>
        </div>
      </TrainerShell>
    );
  }

  const orderedProgress = [...cProgress].sort((a, b) => a.logDate.localeCompare(b.logDate));
  const firstWeight = orderedProgress[0]?.weightKg;
  const latestWeight = orderedProgress[orderedProgress.length - 1]?.weightKg;
  const weightDelta =
    firstWeight !== undefined && latestWeight !== undefined
      ? Number((latestWeight - firstWeight).toFixed(1))
      : null;

  return (
    <TrainerShell activeView="trainer_client_detail" title={client.clientName}>
      <div className="max-w-5xl mx-auto flex flex-col gap-5">
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Avatar name={client.clientName} sizeClass="w-12 h-12" />
            <div>
              <h2 className="font-headline text-headline-lg">{client.clientName}</h2>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary capitalize">
                Goal: {client.clientGoal || 'General fitness'}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCurrentView('trainer_workout_builder')}
              className="px-3.5 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Assign workout
            </button>
            <button
              type="button"
              onClick={() => setCurrentView('trainer_diet_builder')}
              className="px-3.5 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
            >
              Assign diet
            </button>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'workouts', label: 'Workouts' },
              { id: 'food', label: 'Food' },
              { id: 'progress', label: 'Progress' },
              { id: 'photos', label: 'Check-ins & Photos' },
              { id: 'notes', label: 'Coach notes' },
              { id: 'chat', label: 'Chat' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-md text-label-md whitespace-nowrap border ${
                tab === t.id
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                  : 'bg-light-surface dark:bg-dark-surface border-light-border dark:border-dark-border'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4">
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Assigned plans</p>
                <p className="font-headline text-title-md mt-1">
                  {cWorkoutPlans.length} workout · {cDietPlans.length} diet
                </p>
              </div>
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4">
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Shared workouts</p>
                <p className="font-headline text-title-md mt-1 tabular-nums">
                  {client.shareWorkouts ? `${cWorkouts.length} sessions` : 'Hidden by client'}
                </p>
              </div>
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4">
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Shared meal logs</p>
                <p className="font-headline text-title-md mt-1 tabular-nums">
                  {client.shareFood ? `${cMeals.length} entries` : 'Hidden by client'}
                </p>
              </div>
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4">
                <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Protein adherence</p>
                <p className="font-headline text-title-md mt-1 tabular-nums">
                  {client.shareFood ? `${proteinAdherencePct ?? 0}% on logged days` : 'Hidden by client'}
                </p>
              </div>
            </div>

            {/* 4-week adherence matrix */}
            <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="font-headline text-title-md">4-week adherence</h3>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                    Last 28 days respecting active sharing toggles
                  </p>
                </div>
                <div className="flex items-center gap-3 text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-light-primary dark:bg-dark-primary inline-block" /> Full day
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-light-warning dark:bg-dark-warning inline-block" /> Partial
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-block" /> None
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-7 gap-2">
                {matrix28.map((d) => {
                  const full = d.workoutDone && d.foodLogged;
                  const partial = !full && (d.workoutDone || d.foodLogged || d.calorieHit || d.proteinHit);
                  return (
                    <div
                      key={d.date}
                      title={`${d.date} · Workout: ${d.workoutDone ? 'Yes' : 'No'} · Food: ${d.foodLogged ? 'Yes' : 'No'} · Protein hit: ${d.proteinHit ? 'Yes' : 'No'}`}
                      className={`rounded-sm p-2 text-center border text-label-sm tabular-nums ${
                        full
                          ? 'bg-light-primary/25 dark:bg-dark-primary/25 border-light-primary dark:border-dark-primary font-semibold'
                          : partial
                          ? 'bg-light-warning/15 dark:bg-dark-warning/15 border-light-warning/50 dark:border-dark-warning/50'
                          : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border text-light-text-secondary dark:text-dark-text-secondary'
                      }`}
                    >
                      <div>{d.date.slice(5)}</div>
                      <div className="text-[10px]">
                        {d.workoutDone ? 'W' : '·'} {d.foodLogged ? 'F' : '·'} {d.proteinHit ? 'P' : '·'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Assigned Plans + Copy / Export */}
            {(cWorkoutPlans.length > 0 || cDietPlans.length > 0) && (
              <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
                <h3 className="font-headline text-title-md">Assigned plans</h3>
                {[
                  ...cWorkoutPlans.map((p) => ({ kind: 'workout' as const, plan: p })),
                  ...cDietPlans.map((p) => ({ kind: 'diet' as const, plan: p })),
                ].map(({ kind, plan }) => (
                  <div
                    key={plan.id}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <span className="text-label-sm uppercase tracking-wider text-light-primary-text dark:text-dark-primary-text font-semibold">
                        {kind} {plan.startDate ? `· Starts ${plan.startDate}` : ''}
                      </span>
                      <p className="font-medium text-body-md">{plan.title}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => exportPlanAsPng(plan, kind)}
                        className="px-2.5 py-1.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                      >
                        Export PNG
                      </button>
                      <button
                        type="button"
                        onClick={() => exportPlanAsPdf(plan, kind)}
                        className="px-2.5 py-1.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-sm font-medium"
                      >
                        Export PDF
                      </button>
                      {otherActiveClients.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={copyTargets[plan.id] || ''}
                            onChange={(e) => setCopyTargets((prev) => ({ ...prev, [plan.id]: e.target.value }))}
                            aria-label="Copy plan to client"
                            className="rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2 py-1 text-label-sm"
                          >
                            <option value="">Copy to client...</option>
                            {otherActiveClients.map((oc) => (
                              <option key={oc.id} value={oc.clientId}>
                                {oc.clientName}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!copyTargets[plan.id]}
                            onClick={async () => {
                              if (!firebaseUser || !copyTargets[plan.id]) return;
                              if (kind === 'workout') {
                                await copyWorkoutPlanToClient({
                                  sourcePlan: plan,
                                  targetClientId: copyTargets[plan.id],
                                  trainerId: firebaseUser.uid,
                                  startDate: today,
                                });
                              } else {
                                await copyDietPlanToClient({
                                  sourcePlan: plan,
                                  targetClientId: copyTargets[plan.id],
                                  trainerId: firebaseUser.uid,
                                  startDate: today,
                                });
                              }
                              const targetName =
                                otherActiveClients.find((oc) => oc.clientId === copyTargets[plan.id])?.clientName ||
                                'client';
                              showToast(`Copied "${plan.title}" to ${targetName}`, 'success');
                            }}
                            className="px-2.5 py-1 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold disabled:opacity-40"
                          >
                            Copy
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}

        {tab === 'workouts' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
            {!client.shareWorkouts ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Client has paused workout sharing in Settings.
              </p>
            ) : cWorkouts.length === 0 ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                No completed workout sessions shared yet.
              </p>
            ) : (
              cWorkouts.map((w) => (
                <div key={w.id} className="p-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex flex-col gap-2">
                  <div className="flex justify-between">
                    <div>
                      <p className="font-medium text-body-md">{w.title}</p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">{w.sessionDate}</p>
                    </div>
                    <span className="font-headline tabular-nums">{w.totalVolumeKg.toLocaleString()} kg</span>
                  </div>
                  {w.trainerComment && (
                    <p className="text-label-sm rounded-sm bg-light-surface dark:bg-dark-surface border-l-2 border-light-primary dark:border-dark-primary px-2.5 py-1.5">
                      Coach comment: {w.trainerComment}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={commentDrafts[w.id] || ''}
                      onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [w.id]: e.target.value }))}
                      placeholder="Add coach comment on workout..."
                      className="flex-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleSendComment('workoutSessions', w.id)}
                      className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                    >
                      Comment
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'food' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-2.5">
            {!client.shareFood ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Client has paused food log sharing in Settings.
              </p>
            ) : cMeals.length === 0 ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                No shared meals logged yet.
              </p>
            ) : (
              cMeals.map((m) => (
                <div key={m.id} className="p-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex flex-col gap-2">
                  <div className="flex justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-medium text-body-md">{m.foodName}</p>
                        {m.isEstimate && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-label-sm font-semibold">
                            Estimate-quality
                          </span>
                        )}
                      </div>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                        {m.logDate} · {m.mealSlot} · P {m.protein}g
                      </p>
                    </div>
                    <span className="font-headline tabular-nums">{m.calories} kcal</span>
                  </div>
                  {m.trainerComment && (
                    <p className="text-label-sm rounded-sm bg-light-surface dark:bg-dark-surface border-l-2 border-light-primary dark:border-dark-primary px-2.5 py-1.5">
                      Coach comment: {m.trainerComment}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={commentDrafts[m.id] || ''}
                      onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))}
                      placeholder="Comment on this meal..."
                      className="flex-1 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleSendComment('mealLogs', m.id)}
                      className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                    >
                      Comment
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'progress' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
            {!client.shareWeight ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Client has paused body weight sharing.
              </p>
            ) : cProgress.length === 0 ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                No shared weight entries yet.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3">
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Latest weight</p>
                    <p className="font-headline text-title-md tabular-nums">{latestWeight} kg</p>
                  </div>
                  <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3">
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Trend delta</p>
                    <p className="font-headline text-title-md tabular-nums">
                      {weightDelta !== null ? `${weightDelta > 0 ? '+' : ''}${weightDelta} kg` : '—'}
                    </p>
                  </div>
                  <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3">
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">Checkpoints</p>
                    <p className="font-headline text-title-md tabular-nums">{cProgress.length}</p>
                  </div>
                </div>
                {cProgress.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>{p.logDate}</span>
                    <div className="flex items-center gap-3 text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
                      {p.waistCm ? <span>Waist {p.waistCm} cm</span> : null}
                      {p.chestCm ? <span>Chest {p.chestCm} cm</span> : null}
                      {p.armsCm ? <span>Arms {p.armsCm} cm</span> : null}
                      <span className="font-headline text-body-md text-light-text dark:text-dark-text">
                        {p.weightKg} kg
                      </span>
                    </div>
                  </div>
                ))}
              </>
            )}
          </section>
        )}

        {tab === 'photos' && (
          <section className="flex flex-col gap-4">
            {!client.sharePhotos ? (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5">
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  Client has progress photo sharing disabled.
                </p>
              </div>
            ) : cCheckIns.length === 0 ? (
              <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5">
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                  No weekly check-ins shared yet.
                </p>
              </div>
            ) : (
              cCheckIns.map((ci) => (
                <div
                  key={ci.id}
                  className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-headline text-title-md">
                        Week {ci.weekNumber} · {ci.weightKg} kg
                      </p>
                      <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        Energy {ci.energyLevel}/10 · {ci.mood}
                      </p>
                    </div>
                    {!ci.reviewedByTrainer ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await markCheckInReviewed(ci.id);
                          showToast('Check-in marked reviewed', 'success');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                      >
                        Mark reviewed
                      </button>
                    ) : (
                      <span className="text-label-sm text-light-success dark:text-dark-success font-semibold">
                        Reviewed
                      </span>
                    )}
                  </div>
                  {ci.note && <p className="text-body-md">{ci.note}</p>}
                  <div className="grid grid-cols-3 gap-2">
                    {[ci.frontPhotoId, ci.sidePhotoId, ci.backPhotoId].map((pid, idx) =>
                      pid ? (
                        <div key={`${ci.id}-${idx}`} className="h-32 w-full rounded-md overflow-hidden">
                          <MediaImage
                            src={pid}
                            alt={`Angle ${idx + 1}`}
                            className="h-32 w-full object-cover rounded-md"
                            fallbackIcon="photo"
                          />
                        </div>
                      ) : null
                    )}
                  </div>
                  {ci.trainerComment && (
                    <p className="text-label-sm rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border-l-2 border-light-primary dark:border-dark-primary px-2.5 py-1.5">
                      Coach comment: {ci.trainerComment}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={commentDrafts[ci.id] || ''}
                      onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [ci.id]: e.target.value }))}
                      placeholder="Reply with check-in feedback..."
                      className="flex-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-2.5 py-1.5 text-label-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleSendComment('weeklyCheckIns', ci.id)}
                      className="px-3 py-1.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-sm font-semibold"
                    >
                      Send feedback
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'notes' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Private coach note (client cannot see)..."
                className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!firebaseUser || !noteInput.trim()) return;
                  await saveTrainerNote({
                    trainerId: firebaseUser.uid,
                    clientId: client.clientId,
                    content: noteInput.trim(),
                  });
                  setNoteInput('');
                  showToast('Private note saved', 'success');
                }}
                className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
              >
                Save
              </button>
            </div>
            {cNotes.map((n) => (
              <div
                key={n.id}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 flex items-center justify-between gap-2"
              >
                <p className="text-body-md">{n.content}</p>
                <button
                  type="button"
                  onClick={() => deleteTrainerNote(n.id)}
                  className="text-light-text-secondary dark:text-dark-text-secondary hover:text-light-error dark:hover:text-dark-error"
                >
                  <Icon name="delete_outline" />
                </button>
              </div>
            ))}
          </section>
        )}

        {tab === 'chat' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-3">
            <div className="h-72 overflow-y-auto flex flex-col gap-2">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-[75%] rounded-lg px-3 py-2 text-body-md ${
                    m.senderId === firebaseUser?.uid
                      ? 'self-end bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                      : 'self-start bg-light-surface-raised dark:bg-dark-surface-raised'
                  }`}
                >
                  {m.attachmentType === 'photo' && m.attachmentMeta && (
                    <div className="w-44 h-32 rounded-md overflow-hidden mb-1.5">
                      <MediaImage src={m.attachmentMeta} alt="Chat photo" />
                    </div>
                  )}
                  {m.attachmentType !== 'none' && m.attachmentType !== 'photo' && m.attachmentLabel && (
                    <p className="text-label-sm font-semibold opacity-80 mb-1">[{m.attachmentLabel}]</p>
                  )}
                  <p>{m.content}</p>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder={`Reply to ${client.clientName}...`}
                className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!firebaseUser || !threadId || !chatDraft.trim()) return;
                  await sendChatMessage({
                    threadId,
                    trainerId: firebaseUser.uid,
                    clientId: client.clientId,
                    senderId: firebaseUser.uid,
                    content: chatDraft.trim(),
                  });
                  setChatDraft('');
                }}
                className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
              >
                Send
              </button>
            </div>
          </section>
        )}
      </div>
    </TrainerShell>
  );
};
