import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  deleteTrainerNote,
  ensureChatThread,
  markCheckInReviewed,
  markThreadRead,
  saveTrainerNote,
  sendChatMessage,
  subscribeChatMessages,
  updateTrainerLinkAttention,
} from '../../services/firestoreService.ts';
import { ChatMessage, TrainerLink } from '../../types/calotrix.ts';
import { todayDateIso } from '../../utils/image.ts';
import { Avatar, Icon, MediaImage } from '../shared/CommonUI.tsx';
import { TrainerShell } from './TrainerShell.tsx';

// 1. Trainer Today Dashboard
export const TrainerTodayView: React.FC = () => {
  const {
    trainerClientLinks,
    trainerSharedMeals,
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
  const loggedTodayIds = new Set(
    trainerSharedMeals.filter((m) => m.logDate === today).map((m) => m.userId)
  );
  const dueCheckIns = trainerSharedCheckIns.filter((c) => !c.reviewedByTrainer);
  const missedClients = activeClients.filter(
    (c) => c.attentionStatus === 'needs_attention' || (c.shareFood && !loggedTodayIds.has(c.clientId))
  );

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
            { label: 'Logged today', value: loggedTodayIds.size, icon: 'restaurant' },
            { label: 'Needs follow-up', value: missedClients.length, icon: 'warning' },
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
              <h2 className="font-headline text-title-md">Needs attention</h2>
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
            ) : missedClients.length === 0 && dueCheckIns.length === 0 ? (
              <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary py-4">
                All active clients are on track today.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {missedClients.map((client) => (
                  <div
                    key={client.id}
                    className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar name={client.clientName} />
                      <div>
                        <p className="font-headline text-title-md">{client.clientName}</p>
                        <p className="text-label-sm text-light-warning dark:text-dark-warning">
                          {client.attentionReason || 'No food log recorded yet today'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClientLink(client);
                          setCurrentView('trainer_messages');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
                      >
                        Message
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClientLink(client);
                          setCurrentView('trainer_client_detail');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border text-label-md font-medium"
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await updateTrainerLinkAttention(client.id, 'done', '');
                          showToast(`Marked ${client.clientName} as reviewed`, 'success');
                        }}
                        className="px-3 py-1.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold"
                      >
                        Done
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
    trainerSharedMeals,
    trainerSharedCheckIns,
    setSelectedClientLink,
    setCurrentView,
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'missed' | 'checkin' | 'new'>('all');
  const [search, setSearch] = useState('');
  const [previewClient, setPreviewClient] = useState<TrainerLink | null>(null);

  const today = todayDateIso();
  const activeClients = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active'),
    [trainerClientLinks]
  );

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeClients.filter((c) => {
      if (q && !c.clientName.toLowerCase().includes(q) && !(c.clientGoal || '').toLowerCase().includes(q)) {
        return false;
      }
      if (filter === 'missed') {
        const loggedToday = trainerSharedMeals.some((m) => m.userId === c.clientId && m.logDate === today);
        return !loggedToday || c.attentionStatus === 'needs_attention';
      }
      if (filter === 'checkin') {
        return trainerSharedCheckIns.some((ci) => ci.userId === c.clientId && !ci.reviewedByTrainer);
      }
      return true;
    });
  }, [activeClients, filter, search, trainerSharedMeals, trainerSharedCheckIns, today]);

  return (
    <TrainerShell activeView="trainer_clients" title="Clients">
      <div className="max-w-6xl mx-auto flex flex-col lg:flex-row gap-6">
        <div className="flex-1 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1.5 flex-wrap">
              {[
                { id: 'all', label: `All (${activeClients.length})` },
                { id: 'missed', label: 'Missed today' },
                { id: 'checkin', label: 'Due check-in' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id as typeof filter)}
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
                    <th className="py-3 px-4 hidden sm:table-cell">Goal</th>
                    <th className="py-3 px-4 hidden md:table-cell">Shared permissions</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {filteredClients.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => setPreviewClient(c)}
                      className="cursor-pointer hover:bg-light-surface-raised/60 dark:hover:bg-dark-surface-raised/60"
                    >
                      <td className="py-3 px-4 flex items-center gap-3">
                        <Avatar name={c.clientName} />
                        <span className="font-medium text-body-md">{c.clientName}</span>
                      </td>
                      <td className="py-3 px-4 hidden sm:table-cell text-label-md capitalize">
                        {c.clientGoal || 'General fitness'}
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
                  ))}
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
                <div key={w.id} className="p-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex justify-between">
                  <div>
                    <p className="font-medium text-body-md">{w.title}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">{w.sessionDate}</p>
                  </div>
                  <span className="font-headline tabular-nums">{w.totalVolumeKg.toLocaleString()} kg</span>
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'food' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-2">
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
                <div key={m.id} className="p-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex justify-between">
                  <div>
                    <p className="font-medium text-body-md">{m.foodName}</p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {m.logDate} · {m.mealSlot}
                    </p>
                  </div>
                  <span className="font-headline tabular-nums">{m.calories} kcal</span>
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'progress' && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-2">
            {!client.shareWeight ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                Client has paused body weight sharing.
              </p>
            ) : cProgress.length === 0 ? (
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                No shared weight entries yet.
              </p>
            ) : (
              cProgress.map((p) => (
                <div key={p.id} className="p-3 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised flex justify-between">
                  <span>{p.logDate}</span>
                  <span className="font-headline tabular-nums">{p.weightKg} kg</span>
                </div>
              ))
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
