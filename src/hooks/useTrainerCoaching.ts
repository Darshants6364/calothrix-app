import { useMemo } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { evaluateTrainerClientStatus } from '../utils/adherence.ts';
import { todayDateIso } from '../utils/image.ts';

export function useTrainerCoaching() {
  const {
    profile,
    clientLinks,
    trainerClientLinks,
    trainerSharedAdherence,
    trainerSharedCheckIns,
    chatThreads,
    firebaseUser,
  } = useApp();

  const activeClientLink = useMemo(
    () => clientLinks.find((l) => l.status === 'active') || null,
    [clientLinks]
  );

  const latestThread = useMemo(
    () => chatThreads.find((t) => t.clientId === firebaseUser?.uid) || null,
    [chatThreads, firebaseUser?.uid]
  );
  const clientUnreadCount = latestThread?.unreadForClient || 0;

  const activeRoster = useMemo(
    () => trainerClientLinks.filter((l) => l.status === 'active'),
    [trainerClientLinks]
  );

  const today = todayDateIso();
  const rosterStatuses = useMemo(() => {
    return activeRoster.map((link) => {
      const clientAdherence = trainerSharedAdherence.filter((d) => d.userId === link.clientId);
      const clientCheckIns = trainerSharedCheckIns.filter((c) => c.userId === link.clientId);
      const evaluation = evaluateTrainerClientStatus({
        link,
        clientAdherence,
        clientCheckIns,
        todayIso: today,
        timeZone: profile?.timezone,
      });
      return {
        link,
        ...evaluation,
      };
    });
  }, [activeRoster, trainerSharedAdherence, trainerSharedCheckIns, today, profile?.timezone]);

  return {
    activeClientLink,
    latestThread,
    clientUnreadCount,
    activeRoster,
    rosterStatuses,
  };
}
