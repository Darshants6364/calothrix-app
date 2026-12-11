import type { MealLog } from '../types/calotrix.ts';

export type OfflineQueueItem =
  | {
      id: string;
      kind: 'meal_log';
      createdAt: string;
      payload: Omit<MealLog, 'id' | 'createdAt' | 'updatedAt'> & { clientRequestId: string };
    }
  | {
      id: string;
      kind: 'water_ml';
      createdAt: string;
      payload: {
        userId: string;
        logDate: string;
        amountMl: number;
        goalMl?: number;
        lastAddedMl?: number;
      };
    };

const OFFLINE_QUEUE_KEY = 'calothrix_offline_food_queue_v1';

export function makeClientRequestId(prefix = 'req'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function readOfflineQueue(): OfflineQueueItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: OfflineQueueItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items.slice(-200)));
  } catch {
    // Ignore quota errors
  }
}

export function enqueueOfflineMealLog(
  payload: Omit<MealLog, 'id' | 'createdAt' | 'updatedAt'> & { clientRequestId?: string }
): OfflineQueueItem {
  const clientRequestId = payload.clientRequestId || makeClientRequestId('meal');
  const queue = readOfflineQueue();
  const existing = queue.find(
    (item) => item.kind === 'meal_log' && item.payload.clientRequestId === clientRequestId
  );
  if (existing) return existing;

  const entry: OfflineQueueItem = {
    id: clientRequestId,
    kind: 'meal_log',
    createdAt: new Date().toISOString(),
    payload: { ...payload, clientRequestId },
  };
  writeOfflineQueue([...queue, entry]);
  return entry;
}

export function enqueueOfflineWaterLog(payload: {
  userId: string;
  logDate: string;
  amountMl: number;
  goalMl?: number;
  lastAddedMl?: number;
}): OfflineQueueItem {
  const queue = readOfflineQueue();
  const entry: OfflineQueueItem = {
    id: makeClientRequestId('water'),
    kind: 'water_ml',
    createdAt: new Date().toISOString(),
    payload,
  };
  writeOfflineQueue([...queue, entry]);
  return entry;
}

export function removeOfflineQueueItem(itemId: string): void {
  const next = readOfflineQueue().filter((it) => it.id !== itemId);
  writeOfflineQueue(next);
}

export function getPendingOfflineSyncCount(): number {
  return readOfflineQueue().length;
}

export function isLikelyNetworkOffline(err?: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!err) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('offline')
  );
}

export async function flushOfflineFoodQueue(handlers: {
  syncMealLog: (payload: Omit<MealLog, 'id' | 'createdAt' | 'updatedAt'> & { clientRequestId?: string }) => Promise<unknown>;
  syncWaterLog: (payload: {
    userId: string;
    logDate: string;
    amountMl: number;
    goalMl?: number;
    lastAddedMl?: number;
  }) => Promise<unknown>;
}): Promise<{ synced: number; remaining: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { synced: 0, remaining: readOfflineQueue().length };
  }
  const queue = readOfflineQueue();
  if (queue.length === 0) return { synced: 0, remaining: 0 };

  let synced = 0;
  const remaining: OfflineQueueItem[] = [];
  for (const item of queue) {
    try {
      if (item.kind === 'meal_log') {
        await handlers.syncMealLog(item.payload);
      } else if (item.kind === 'water_ml') {
        await handlers.syncWaterLog(item.payload);
      }
      synced += 1;
    } catch (err) {
      if (isLikelyNetworkOffline(err)) {
        remaining.push(item);
      } else {
        // Drop permanent validation errors so queue doesn't wedge forever
        console.warn('Dropped unrecoverable offline queue item:', item.id, err);
      }
    }
  }
  writeOfflineQueue(remaining);
  return { synced, remaining: remaining.length };
}
