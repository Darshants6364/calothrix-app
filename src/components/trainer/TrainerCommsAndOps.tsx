import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import {
  createCommissionEntry,
  createPendingInvite,
  ensureChatThread,
  markThreadRead,
  publishTrainerCode,
  sendChatMessage,
  subscribeChatMessages,
  updatePendingInviteStatus,
  updatePrivateInfo,
  updateUserProfile,
} from '../../services/firestoreService.ts';
import { uploadMediaFile } from '../../services/storageService.ts';
import {
  AppearanceMode,
  ChatMessage,
  DEFAULT_NOTIFICATION_PREFS,
  GRIEVANCE_OFFICER,
  NotificationPrefs,
} from '../../types/calotrix.ts';
import { compressImageFile, dateOffsetIso, todayDateIso } from '../../utils/image.ts';
import { Avatar, CalotrixLogo, Icon, MediaImage } from '../shared/CommonUI.tsx';
import { TrainerShell } from './TrainerShell.tsx';
import { getPublicWebOrigin } from '../../lib/platform.ts';

// 1. Trainer 3-Column Messages Inbox + Broadcast
export const TrainerMessagesView: React.FC = () => {
  const {
    firebaseUser,
    profile,
    chatThreads,
    trainerClientLinks,
    selectedClientLink,
    showToast,
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const activeClients = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active'),
    [trainerClientLinks]
  );

  // Pick initial thread
  useEffect(() => {
    if (selectedClientLink && firebaseUser && profile) {
      ensureChatThread({
        trainerId: firebaseUser.uid,
        clientId: selectedClientLink.clientId,
        trainerName: profile.displayName,
        clientName: selectedClientLink.clientName,
      }).then((tid) => setActiveThreadId(tid));
    } else if (!activeThreadId && chatThreads.length > 0) {
      setActiveThreadId(chatThreads[0].id);
    }
  }, [selectedClientLink, chatThreads.length, firebaseUser]);

  useEffect(() => {
    if (!activeThreadId) return;
    markThreadRead(activeThreadId, 'trainer');
    const unsub = subscribeChatMessages(activeThreadId, setMessages);
    return () => unsub();
  }, [activeThreadId]);

  useEffect(() => {
    if (!broadcastOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBroadcastOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [broadcastOpen]);

  const currentThread = chatThreads.find((t) => t.id === activeThreadId) || null;
  const visibleThreads = chatThreads.filter((t) =>
    filter === 'unread' ? (t.unreadForTrainer || 0) > 0 : true
  );

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile || !broadcastText.trim() || activeClients.length === 0) return;
    await Promise.all(
      activeClients.map(async (c) => {
        const tid = await ensureChatThread({
          trainerId: firebaseUser.uid,
          clientId: c.clientId,
          trainerName: profile.displayName,
          clientName: c.clientName,
        });
        await sendChatMessage({
          threadId: tid,
          trainerId: firebaseUser.uid,
          clientId: c.clientId,
          senderId: firebaseUser.uid,
          content: broadcastText.trim(),
        });
      })
    );
    setBroadcastText('');
    setBroadcastOpen(false);
    showToast(`Broadcast sent to ${activeClients.length} clients`, 'success');
  };

  return (
    <TrainerShell activeView="trainer_messages" title="Messages">
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-140px)] min-h-[520px]">
        {/* Thread List */}
        <aside
          className={`lg:col-span-4 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3 flex-col gap-3 overflow-y-auto ${
            mobileShowChat && currentThread ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-label-sm ${
                  filter === 'all' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold' : ''
                }`}
              >
                All ({chatThreads.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-label-sm ${
                  filter === 'unread' ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold' : ''
                }`}
              >
                Needs reply
              </button>
            </div>
            <button
              type="button"
              onClick={() => setBroadcastOpen(true)}
              className="min-h-[36px] px-2.5 py-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-semibold"
            >
              Broadcast
            </button>
          </div>

          {visibleThreads.length === 0 ? (
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary p-4 text-center">
              No client message threads yet.
            </p>
          ) : (
            visibleThreads.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveThreadId(t.id);
                  setMobileShowChat(true);
                }}
                className={`p-3 rounded-md text-left flex items-center gap-3 border ${
                  t.id === activeThreadId
                    ? 'border-light-primary dark:border-dark-primary bg-light-surface-raised dark:bg-dark-surface-raised'
                    : 'border-transparent hover:bg-light-surface-raised/60 dark:hover:bg-dark-surface-raised/60'
                }`}
              >
                <Avatar name={t.clientName} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between items-center gap-2">
                    <p className="font-headline text-title-md truncate">{t.clientName}</p>
                    {(t.unreadForTrainer || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded-sm bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-[10px] font-bold tabular-nums shrink-0">
                        {t.unreadForTrainer}
                      </span>
                    )}
                  </div>
                  <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary truncate">
                    {t.lastMessage || 'Connected'}
                  </p>
                </div>
              </button>
            ))
          )}
        </aside>

        {/* Active Conversation */}
        <section
          className={`lg:col-span-8 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border flex-col overflow-hidden ${
            mobileShowChat && currentThread ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!currentThread ? (
            <div className="flex-1 flex items-center justify-center p-6 text-label-md text-light-text-secondary dark:text-dark-text-secondary">
              Select a client conversation to start messaging.
            </div>
          ) : (
            <>
              <header className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileShowChat(false)}
                  aria-label="Back to thread list"
                  className="lg:hidden min-h-[40px] px-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border inline-flex items-center gap-1 text-label-sm font-medium shrink-0"
                >
                  <Icon name="arrow_back" className="text-[18px]" />
                  <span>Threads</span>
                </button>
                <Avatar name={currentThread.clientName} />
                <div>
                  <h2 className="font-headline text-title-md">{currentThread.clientName}</h2>
                  <p className="text-label-sm text-light-success dark:text-dark-success">Real-time chat</p>
                </div>
              </header>

              <div className="flex-1 p-4 overflow-y-auto flex flex-col gap-2.5">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[75%] rounded-lg px-3.5 py-2.5 text-body-md ${
                      m.senderId === firebaseUser?.uid
                        ? 'self-end bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                        : 'self-start bg-light-surface-raised dark:bg-dark-surface-raised'
                    }`}
                  >
                    {m.attachmentType === 'photo' && m.attachmentMeta && (
                      <div className="w-48 h-36 rounded-md overflow-hidden mb-2">
                        <MediaImage src={m.attachmentMeta} alt="Shared chat photo" />
                      </div>
                    )}
                    {m.attachmentType !== 'none' && m.attachmentType !== 'photo' && m.attachmentLabel && (
                      <p className="text-label-sm font-semibold opacity-80 mb-1">[{m.attachmentLabel}]</p>
                    )}
                    <p>{m.content}</p>
                  </div>
                ))}
              </div>

              <footer className="p-3 border-t border-light-border dark:border-dark-border flex gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file || !firebaseUser) return;
                    try {
                      const compressed = await compressImageFile(file, 720, 0.72);
                      const uri = await uploadMediaFile({
                        ownerId: firebaseUser.uid,
                        clientId: currentThread.clientId,
                        sharedWithClient: true,
                        category: 'chat',
                        mimeType: compressed.mimeType,
                        dataUrl: compressed.dataUrl,
                      });
                      await sendChatMessage({
                        threadId: currentThread.id,
                        trainerId: currentThread.trainerId,
                        clientId: currentThread.clientId,
                        senderId: firebaseUser.uid,
                        content: 'Sent a photo',
                        attachmentType: 'photo',
                        attachmentLabel: 'Photo attachment',
                        attachmentMeta: uri,
                      });
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Photo upload failed.', 'error');
                    }
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  aria-label="Attach photo"
                  className="w-10 h-10 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
                >
                  <Icon name="image" />
                </button>
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && firebaseUser && draft.trim()) {
                      e.preventDefault();
                      await sendChatMessage({
                        threadId: currentThread.id,
                        trainerId: currentThread.trainerId,
                        clientId: currentThread.clientId,
                        senderId: firebaseUser.uid,
                        content: draft.trim(),
                      });
                      setDraft('');
                    }
                  }}
                  placeholder={`Message ${currentThread.clientName}...`}
                  className="flex-1 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 text-body-md"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!firebaseUser || !draft.trim()) return;
                    await sendChatMessage({
                      threadId: currentThread.id,
                      trainerId: currentThread.trainerId,
                      clientId: currentThread.clientId,
                      senderId: firebaseUser.uid,
                      content: draft.trim(),
                    });
                    setDraft('');
                  }}
                  className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
                >
                  Send
                </button>
              </footer>
            </>
          )}
        </section>
      </div>

      {broadcastOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBroadcastOpen(false);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="broadcast-modal-title"
            onSubmit={handleBroadcast}
            className="w-full max-w-md rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4"
          >
            <h2 id="broadcast-modal-title" className="font-headline text-headline-lg">
              Broadcast to {activeClients.length} clients
            </h2>
            <textarea
              rows={4}
              required
              value={broadcastText}
              onChange={(e) => setBroadcastText(e.target.value)}
              placeholder="Weekly reminder: submit your check-in before Sunday evening!"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3 text-body-md"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setBroadcastOpen(false)}
                className="flex-1 min-h-[42px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold"
              >
                Send broadcast
              </button>
            </div>
          </form>
        </div>
      )}
    </TrainerShell>
  );
};

// 2. Trainer Earnings & Referral Ledger
export const TrainerEarningsView: React.FC = () => {
  const { firebaseUser, privateInfo, commissionEntries, showToast } = useApp();
  const [clientName, setClientName] = useState('');
  const [amountInr, setAmountInr] = useState('2999');

  const totalEarned = commissionEntries.reduce((s, e) => s + e.commissionInr, 0);

  const exportCsv = () => {
    const rows = [
      ['Client', 'Plan', 'Amount INR', 'Commission INR', 'Status'],
      ...commissionEntries.map((e) => [e.clientName, e.planName, e.amountInr, e.commissionInr, e.status]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calotrix-payouts-${todayDateIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded CSV statement', 'success');
  };

  return (
    <TrainerShell activeView="trainer_earnings" title="Earnings & referrals">
      <div className="max-w-5xl mx-auto flex flex-col gap-6">
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4">
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Total commissions</p>
            <p className="font-display text-display-lg tabular-nums mt-1">₹{totalEarned.toLocaleString('en-IN')}</p>
          </div>
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4">
            <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Referred clients</p>
            <p className="font-display text-display-lg tabular-nums mt-1">{commissionEntries.length}</p>
          </div>
          <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col justify-between">
            <div>
              <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary">Payout UPI</p>
              <p className="font-headline text-title-md mt-1">{privateInfo?.payoutUpi || 'Not set in Settings'}</p>
            </div>
            <button
              type="button"
              onClick={exportCsv}
              className="mt-2 text-left text-label-md text-light-primary-text dark:text-dark-primary-text font-semibold"
            >
              Download statement (CSV) →
            </button>
          </div>
        </section>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!firebaseUser || !clientName.trim()) return;
            const amt = Number(amountInr) || 2999;
            await createCommissionEntry({
              trainerId: firebaseUser.uid,
              clientName: clientName.trim(),
              joinedLabel: todayDateIso(),
              planName: 'Pro Yearly Referral',
              amountInr: amt,
              commissionInr: Math.round(amt * 0.25),
              status: 'Active',
              monthLabel: new Date().toLocaleDateString('en-IN', { month: 'short' }),
            });
            setClientName('');
            showToast('Commission entry recorded', 'success');
          }}
          className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-wrap gap-3 items-end"
        >
          <input
            type="text"
            required
            value={clientName}
            onChange={(e) => setClientName(e.target.value)}
            placeholder="Client name"
            className="flex-1 min-w-[180px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
          />
          <input
            type="number"
            value={amountInr}
            onChange={(e) => setAmountInr(e.target.value)}
            placeholder="Plan ₹"
            className="w-32 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 tabular-nums"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            + Log pending referral
          </button>
        </form>
        <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary -mt-3">
          Logged entries start in Active review status and settle to Paid once subscription payment verification completes.
        </p>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead className="border-b border-light-border dark:border-dark-border text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              <tr>
                <th className="py-3 px-4">Client</th>
                <th className="py-3 px-4">Plan</th>
                <th className="py-3 px-4">Commission (25%)</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-border dark:divide-dark-border">
              {commissionEntries.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-label-md text-light-text-secondary dark:text-dark-text-secondary">
                    No commission entries yet.
                  </td>
                </tr>
              ) : (
                commissionEntries.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4 font-medium">{c.clientName}</td>
                    <td className="py-3 px-4 text-label-md">{c.planName}</td>
                    <td className="py-3 px-4 font-headline tabular-nums">₹{c.commissionInr}</td>
                    <td className="py-3 px-4 text-label-sm font-semibold text-light-success dark:text-dark-success">
                      {c.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      </div>
    </TrainerShell>
  );
};

// 3. Invite Client Card + Pending Invites
export const TrainerInviteClientView: React.FC = () => {
  const { firebaseUser, profile, pendingInvites, showToast } = useApp();
  const [clientName, setClientName] = useState('');
  const [contact, setContact] = useState('');
  const [expiresAt, setExpiresAt] = useState(dateOffsetIso(14));

  const code = profile?.referralCode || 'COACH-FIT';
  const coachDisplayName = profile?.displayName || 'your coach';
  const inviteLink = `${getPublicWebOrigin()}/?coach=${encodeURIComponent(code)}`;
  const generalWaText = `Hey! Join me on Calotrix as your coach (${coachDisplayName}). Use invite code ${code} or open ${inviteLink}`;
  const todayIso = todayDateIso();

  return (
    <TrainerShell activeView="trainer_invite_client" title="Invite client">
      <div className="max-w-2xl mx-auto flex flex-col gap-6">
        <section className="rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-6 flex flex-col items-center text-center gap-4">
          <CalotrixLogo variant="lockup" className="h-7" />
          <div className="w-36 h-36 rounded-lg bg-white p-3 border border-light-border flex items-center justify-center">
            <svg viewBox="0 0 100 100" className="w-full h-full text-black" aria-label="Trainer invite QR">
              <rect x="8" y="8" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="6" />
              <rect x="16" y="16" width="8" height="8" fill="currentColor" />
              <rect x="68" y="8" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="6" />
              <rect x="76" y="16" width="8" height="8" fill="currentColor" />
              <rect x="8" y="68" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="6" />
              <rect x="16" y="76" width="8" height="8" fill="currentColor" />
              <rect x="42" y="16" width="16" height="8" fill="currentColor" />
              <rect x="42" y="42" width="16" height="16" fill="currentColor" />
              <rect x="68" y="48" width="24" height="12" fill="currentColor" />
              <rect x="46" y="70" width="20" height="20" fill="currentColor" />
              <rect x="74" y="74" width="14" height="14" fill="currentColor" />
            </svg>
          </div>
          <div>
            <p className="text-label-sm uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary">
              Your trainer referral code
            </p>
            <p className="font-display text-display-lg tracking-wider mt-1">{code}</p>
          </div>
          <div className="flex flex-wrap gap-2 justify-center">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(inviteLink).catch(() => {});
                showToast('Copied invite link!', 'success');
              }}
              className="px-4 py-2.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
            >
              Copy invite link
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(generalWaText)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2.5 rounded-md bg-light-success/15 dark:bg-dark-success/15 border border-light-success/40 dark:border-dark-success/40 text-light-success dark:text-dark-success font-semibold text-label-md inline-flex items-center gap-1.5"
            >
              <Icon name="chat" className="text-[18px]" />
              Share via WhatsApp
            </a>
            <a
              href={`mailto:?subject=Join%20me%20on%20Calotrix&body=${encodeURIComponent(generalWaText)}`}
              className="px-4 py-2.5 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border font-medium text-label-md"
            >
              Send via Email
            </a>
          </div>
        </section>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!firebaseUser || !clientName.trim() || !contact.trim()) return;
            await createPendingInvite({
              trainerId: firebaseUser.uid,
              trainerName: coachDisplayName,
              trainerPhotoUrl: profile?.photoUrl,
              specialty: profile?.trainerBio || 'Nutrition & Strength Coaching',
              clientName: clientName.trim(),
              contact: contact.trim(),
              referralCode: code,
              status: 'pending',
              expiresAt,
            });
            setClientName('');
            setContact('');
            setExpiresAt(dateOffsetIso(14));
            showToast('Invite created with WhatsApp share link!', 'success');
          }}
          className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3"
        >
          <h2 className="font-headline text-title-md">Create personalised client invite</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="Client full name"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
            />
            <input
              type="text"
              required
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Email or phone"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
            />
            <label className="flex flex-col gap-1 text-label-sm">
              Expires on
              <input
                type="date"
                min={todayIso}
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
              />
            </label>
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            Create invite
          </button>
        </form>

        {pendingInvites.length > 0 && (
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-col gap-2">
            <h2 className="font-headline text-title-md">Client invites ({pendingInvites.length})</h2>
            {pendingInvites.map((inv) => {
              const isExpired = inv.status === 'pending' && Boolean(inv.expiresAt && inv.expiresAt < todayIso);
              const displayStatus = isExpired ? 'expired' : inv.status;
              const directUrl = `${getPublicWebOrigin()}/?invite=${encodeURIComponent(inv.id)}&coach=${encodeURIComponent(inv.referralCode || code)}`;
              const waMsg = `Hi ${inv.clientName}, join me on Calotrix! Open this link to review sharing permissions and connect with ${coachDisplayName}: ${directUrl}`;
              return (
                <div
                  key={inv.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 border-t border-light-border dark:border-dark-border first:border-t-0"
                >
                  <div>
                    <p className="font-medium text-body-md">
                      {inv.clientName}{' '}
                      <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                        ({inv.contact})
                      </span>
                    </p>
                    <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
                      {inv.expiresAt ? `Expires ${inv.expiresAt}` : 'No expiry'}
                      {inv.acceptedBy ? ` · Accepted by ${inv.acceptedBy.slice(0, 8)}…` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-sm text-label-sm capitalize font-medium ${
                        displayStatus === 'accepted'
                          ? 'bg-light-success/15 text-light-success dark:bg-dark-success/15 dark:text-dark-success'
                          : displayStatus === 'expired' || displayStatus === 'cancelled'
                            ? 'bg-light-surface-raised text-light-text-secondary dark:bg-dark-surface-raised dark:text-dark-text-secondary'
                            : 'bg-light-warning/15 text-light-warning dark:bg-dark-warning/15 dark:text-dark-warning'
                      }`}
                    >
                      {displayStatus}
                    </span>
                    {displayStatus === 'pending' && (
                      <>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(waMsg)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-sm bg-light-success/15 text-light-success dark:bg-dark-success/15 dark:text-dark-success text-label-sm font-semibold"
                        >
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(directUrl).catch(() => {});
                            showToast('Copied personalised invite link', 'success');
                          }}
                          className="px-2.5 py-1 rounded-sm bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm"
                        >
                          Copy link
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await updatePendingInviteStatus(inv.id, 'cancelled');
                            showToast('Invite cancelled', 'info');
                          }}
                          className="px-2.5 py-1 rounded-sm text-label-sm text-light-error dark:text-dark-error"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </TrainerShell>
  );
};

// 4. Trainer Settings
export const TrainerSettingsView: React.FC = () => {
  const {
    firebaseUser,
    isAdmin,
    profile,
    privateInfo,
    trainerClientLinks,
    setCurrentView,
    openLegalView,
    setAppearance,
    switchWorkspaceMode,
    signOutUser,
    deleteAccount,
    showToast,
  } = useApp();

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [trainerBio, setTrainerBio] = useState(profile?.trainerBio || '');
  const [referralCode, setReferralCode] = useState(profile?.referralCode || '');
  const [payoutUpi, setPayoutUpi] = useState(privateInfo?.payoutUpi || '');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const handleSaveCoachProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    try {
      const cleanCode = referralCode.trim().toUpperCase();
      await updateUserProfile(firebaseUser.uid, {
        displayName: displayName.trim() || profile?.displayName,
        trainerBio,
        referralCode: cleanCode || profile?.referralCode,
      });
      if (cleanCode.length >= 3) {
        await publishTrainerCode({
          code: cleanCode,
          trainerUid: firebaseUser.uid,
          trainerName: displayName.trim() || profile?.displayName || 'Coach',
          specialty: trainerBio,
        });
      }
      await updatePrivateInfo(firebaseUser.uid, { payoutUpi });
      showToast('Coach settings saved!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update settings.', 'error');
    }
  };

  return (
    <TrainerShell activeView="trainer_settings" title="Settings">
      <div className="max-w-3xl mx-auto flex flex-col gap-5">
        <form
          onSubmit={handleSaveCoachProfile}
          className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4"
        >
          <h2 className="font-headline text-title-md">Coach profile &amp; payouts</h2>
          <label className="flex flex-col gap-1 text-label-md">
            Display name
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-label-md">
            Coaching bio &amp; specialties
            <textarea
              rows={3}
              value={trainerBio}
              onChange={(e) => setTrainerBio(e.target.value)}
              placeholder="e.g. Certified nutrition & hypertrophy specialist"
              className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border p-3"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-label-md">
              Trainer invite code
              <input
                type="text"
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2 uppercase font-headline"
              />
            </label>
            <label className="flex flex-col gap-1 text-label-md">
              Payout UPI ID
              <input
                type="text"
                value={payoutUpi}
                onChange={(e) => setPayoutUpi(e.target.value)}
                placeholder="coach@upi"
                className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border px-3 py-2"
              />
            </label>
          </div>
          <button
            type="submit"
            className="self-start px-5 py-2.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold text-label-md"
          >
            Save changes
          </button>
        </form>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
          <h2 className="font-headline text-title-md">Appearance</h2>
          <div className="grid grid-cols-3 gap-2">
            {(['dark', 'light', 'system'] as AppearanceMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setAppearance(m)}
                className={`py-2 rounded-md border text-label-md capitalize ${
                  (profile?.appearance || 'dark') === m
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent font-semibold'
                    : 'bg-light-surface-raised dark:bg-dark-surface-raised border-light-border dark:border-dark-border'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
          <div>
            <h2 className="font-headline text-title-md">In-app notification preferences</h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Controls which categories appear in your notification bell (in-app only).
            </p>
          </div>
          {(
            [
              { key: 'alerts', label: 'Client missed-workout & adherence alerts' },
              { key: 'checkins', label: 'Client check-in submissions' },
              { key: 'invites', label: 'Client invite acceptances' },
              { key: 'comments', label: 'Log comment replies' },
              { key: 'plans', label: 'Plan updates' },
            ] as Array<{ key: keyof NotificationPrefs; label: string }>
          ).map((cat) => {
            const prefs = { ...DEFAULT_NOTIFICATION_PREFS, ...(profile?.notificationPrefs || {}) };
            return (
              <label key={cat.key} className="flex items-center justify-between py-1 cursor-pointer">
                <span className="text-body-md">{cat.label}</span>
                <input
                  type="checkbox"
                  checked={prefs[cat.key]}
                  onChange={async (e) => {
                    if (!firebaseUser) return;
                    const next = { ...prefs, [cat.key]: e.target.checked };
                    await updateUserProfile(firebaseUser.uid, { notificationPrefs: next });
                    showToast('Notification preferences updated', 'success');
                  }}
                  className="w-5 h-5 accent-[#C6F24E]"
                />
              </label>
            );
          })}
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border divide-y divide-light-border dark:divide-dark-border">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setCurrentView('admin_dashboard')}
              className="w-full p-4 flex items-center justify-between text-left"
            >
              <span className="font-medium text-light-primary-text dark:text-dark-primary-text">
                Open Admin Console
              </span>
              <Icon name="admin_panel_settings" className="text-light-primary-text dark:text-dark-primary-text" />
            </button>
          )}
          <button
            type="button"
            onClick={() => switchWorkspaceMode('client')}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium">Switch to user tracking mode</span>
            <Icon name="person" />
          </button>
          <button
            type="button"
            onClick={() => {
              const blob = new Blob([JSON.stringify({ profile, clients: trainerClientLinks }, null, 2)], {
                type: 'application/json',
              });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `calotrix-studio-export-${todayDateIso()}.json`;
              a.click();
              URL.revokeObjectURL(url);
              showToast('Exported studio data', 'success');
            }}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium">Export client roster (JSON)</span>
            <Icon name="download" />
          </button>
          <button
            type="button"
            onClick={signOutUser}
            className="w-full p-4 flex items-center justify-between text-left"
          >
            <span className="font-medium">Sign out</span>
            <Icon name="logout" />
          </button>
          <button
            type="button"
            onClick={() => setDeleteConfirmOpen(true)}
            className="w-full p-4 flex items-center justify-between text-left text-light-error dark:text-dark-error"
          >
            <span className="font-medium">Delete account</span>
            <Icon name="delete_forever" />
          </button>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-3">
          <h2 className="font-headline text-title-md">Privacy &amp; Legal (DPDP)</h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => openLegalView('privacy_policy', 'trainer_settings')}
              className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => openLegalView('terms_of_service', 'trainer_settings')}
              className="flex-1 min-h-[40px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Terms of Service
            </button>
          </div>
          <div className="rounded-md bg-light-surface-raised dark:bg-dark-surface-raised p-3 text-label-sm text-light-text-secondary dark:text-dark-text-secondary flex flex-col gap-1">
            <p className="font-semibold text-light-text dark:text-dark-text">
              {GRIEVANCE_OFFICER.name}
            </p>
            <p>Email: {GRIEVANCE_OFFICER.email}</p>
            <p>
              Response within {GRIEVANCE_OFFICER.responseWindow} · Resolution within{' '}
              {GRIEVANCE_OFFICER.resolutionWindow}
            </p>
          </div>
        </section>

        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex items-start gap-2.5">
          <Icon
            name="health_and_safety"
            className="text-[20px] text-light-text-secondary dark:text-dark-text-secondary shrink-0 mt-0.5"
          />
          <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Not medical advice: Calotrix coaching tools, meal plans, and workout logs are informational
            only and do not constitute medical diagnosis or treatment.
          </p>
        </section>
      </div>

      {deleteConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-5 flex flex-col gap-4">
            <h2 className="font-headline text-headline-lg text-light-error dark:text-dark-error">
              Delete coach account?
            </h2>
            <p className="text-body-md text-light-text-secondary dark:text-dark-text-secondary">
              This permanently removes your studio profile, templates, notes, and ledger entries.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(false)}
                className="flex-1 min-h-[42px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={deleteAccount}
                className="flex-1 min-h-[42px] rounded-md bg-light-error dark:bg-dark-error text-white font-semibold"
              >
                Delete forever
              </button>
            </div>
          </div>
        </div>
      )}
    </TrainerShell>
  );
};
