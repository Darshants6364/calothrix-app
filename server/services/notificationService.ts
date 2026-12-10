import type { NotificationCategory, NotificationPrefs, UserProfile } from '../../src/types/calotrix.ts';
import { clampString, isSafeFirestoreId } from '../../src/shared/contracts/index.ts';
import {
  getTableRowByKey,
  insertTableRow,
  upsertTableRow,
} from '../config/supabaseStore.ts';
import { verifyTrainerClientRelationship } from './authPermissionsService.ts';
import { sendPushToUser } from './pushService.ts';

export interface NotificationDispatchInput {
  userId: string;
  senderId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  targetView?: string;
  relatedId?: string;
}

export function isCategoryAllowedByPrefs(
  prefs: Partial<NotificationPrefs> | undefined,
  category: NotificationCategory
): boolean {
  if (!prefs || category === 'system') return true;
  const val = prefs[category as keyof NotificationPrefs];
  return val !== false;
}

export async function dispatchInAppNotificationRest(params: {
  authHeader?: string;
  input: NotificationDispatchInput;
}): Promise<{ dispatched: boolean; notificationId?: string; reason?: string }> {
  const { authHeader, input } = params;
  if (!isSafeFirestoreId(input.userId) || !isSafeFirestoreId(input.senderId)) {
    return { dispatched: false, reason: 'invalid_ids' };
  }

  const title = clampString(input.title, 120);
  const body = clampString(input.body, 400);
  if (!title || !body) {
    return { dispatched: false, reason: 'empty_payload' };
  }

  if (input.userId !== input.senderId) {
    const asTrainer = await verifyTrainerClientRelationship({
      trainerId: input.senderId,
      clientId: input.userId,
      authHeader,
    });
    const asClient = asTrainer.allowed
      ? { allowed: false }
      : await verifyTrainerClientRelationship({
          trainerId: input.userId,
          clientId: input.senderId,
          authHeader,
        });
    if (!asTrainer.allowed && !asClient.allowed) {
      return { dispatched: false, reason: 'not_linked' };
    }
  }

  const recipient = await getTableRowByKey<UserProfile>('users', input.userId).catch(() => null);
  if (recipient?.notificationPrefs && !isCategoryAllowedByPrefs(recipient.notificationPrefs, input.category)) {
    return { dispatched: false, reason: 'recipient_opted_out' };
  }

  const rateDoc = await getTableRowByKey<{
    senderId?: string;
    windowStart?: string;
    count?: number;
  }>('notification_rate_limits', input.senderId).catch(() => null);

  let nextCount = 1;
  let resetWindow = true;
  let existingWindowStartIso = '';
  if (rateDoc) {
    existingWindowStartIso = typeof rateDoc.windowStart === 'string' ? rateDoc.windowStart : '';
    const existingCount = typeof rateDoc.count === 'number' ? rateDoc.count : 0;
    const wsMs = existingWindowStartIso ? Date.parse(existingWindowStartIso) : 0;
    if (wsMs > 0 && Date.now() - wsMs < 55_000) {
      resetWindow = false;
      nextCount = existingCount + 1;
    }
  }
  if (nextCount > 15) {
    return { dispatched: false, reason: 'rate_limited' };
  }

  const notificationId = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();
  const notifRow: Record<string, unknown> = {
    userId: input.userId,
    senderId: input.senderId,
    category: input.category,
    title,
    body,
    read: false,
    ...(input.targetView ? { targetView: clampString(input.targetView, 60) } : {}),
    ...(input.relatedId && isSafeFirestoreId(input.relatedId) ? { relatedId: input.relatedId } : {}),
  };

  const windowStartToSave =
    !resetWindow && existingWindowStartIso ? existingWindowStartIso : nowIso;

  try {
    await insertTableRow('notifications', notifRow, notificationId);
    await upsertTableRow(
      'notification_rate_limits',
      {
        senderId: input.senderId,
        windowStart: windowStartToSave,
        count: nextCount,
      },
      input.senderId
    );
  } catch {
    return { dispatched: false, reason: 'commit_rejected' };
  }

  // Native push is best-effort and never blocks or fails the in-app notification.
  void sendPushToUser(input.userId, {
    title,
    body,
    data: {
      notificationId,
      ...(typeof notifRow.targetView === 'string' ? { targetView: notifRow.targetView } : {}),
      ...(typeof notifRow.relatedId === 'string' ? { relatedId: notifRow.relatedId } : {}),
    },
  }).catch(() => {});

  return { dispatched: true, notificationId };
}
