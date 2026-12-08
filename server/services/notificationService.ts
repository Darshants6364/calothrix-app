import type { NotificationCategory, NotificationPrefs } from '../../src/types/calotrix.ts';
import { clampString, isSafeFirestoreId } from '../../src/shared/contracts/index.ts';
import {
  commitFirestoreWritesRest,
  fetchFirestoreDocRest,
  firestoreDocResourceName,
  parseFirestoreBool,
  parseFirestoreInt,
  parseFirestoreTimestampIso,
} from '../config/firebaseRest.ts';
import { verifyTrainerClientRelationship } from './authPermissionsService.ts';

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
  authHeader: string;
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

  const recipientDoc = await fetchFirestoreDocRest('users', input.userId, authHeader).catch(() => ({
    exists: false,
    fields: {} as Record<string, Record<string, unknown>>,
  }));
  const prefsMap = (recipientDoc.fields?.notificationPrefs as { mapValue?: { fields?: Record<string, Record<string, unknown>> } } | undefined)
    ?.mapValue?.fields;
  if (prefsMap && input.category !== 'system') {
    const allowed = parseFirestoreBool(prefsMap[input.category]);
    if (allowed === false) {
      return { dispatched: false, reason: 'recipient_opted_out' };
    }
  }

  const rateDoc = await fetchFirestoreDocRest(
    'notificationRateLimits',
    input.senderId,
    authHeader
  ).catch(() => ({
    exists: false,
    fields: {} as Record<string, Record<string, unknown>>,
  }));

  let nextCount = 1;
  let resetWindow = true;
  let existingWindowStartIso = '';
  if (rateDoc.exists) {
    existingWindowStartIso = parseFirestoreTimestampIso(rateDoc.fields?.windowStart);
    const existingCount = parseFirestoreInt(rateDoc.fields?.count) || 0;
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
  const fields: Record<string, unknown> = {
    userId: { stringValue: input.userId },
    senderId: { stringValue: input.senderId },
    category: { stringValue: input.category },
    title: { stringValue: title },
    body: { stringValue: body },
    read: { booleanValue: false },
  };
  if (input.targetView) {
    fields.targetView = { stringValue: clampString(input.targetView, 60) };
  }
  if (input.relatedId && isSafeFirestoreId(input.relatedId)) {
    fields.relatedId = { stringValue: input.relatedId };
  }

  const rateFields: Record<string, unknown> = {
    senderId: { stringValue: input.senderId },
    count: { integerValue: String(nextCount) },
  };
  const rateTransforms: Array<Record<string, unknown>> = [
    { fieldPath: 'lastSentAt', setToServerValue: 'REQUEST_TIME' },
  ];
  if (resetWindow || !existingWindowStartIso) {
    rateTransforms.push({ fieldPath: 'windowStart', setToServerValue: 'REQUEST_TIME' });
  } else {
    rateFields.windowStart = { timestampValue: existingWindowStartIso };
  }

  const writes: Array<Record<string, unknown>> = [
    {
      update: {
        name: firestoreDocResourceName(`notifications/${notificationId}`),
        fields,
      },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: false },
    },
    {
      update: {
        name: firestoreDocResourceName(`notificationRateLimits/${input.senderId}`),
        fields: rateFields,
      },
      updateTransforms: rateTransforms,
      ...(rateDoc.exists ? { currentDocument: { exists: true } } : {}),
    },
  ];

  const committed = await commitFirestoreWritesRest(writes, authHeader);
  if (!committed.ok) {
    return { dispatched: false, reason: 'commit_rejected' };
  }
  return { dispatched: true, notificationId };
}
