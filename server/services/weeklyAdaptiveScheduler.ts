import crypto from 'node:crypto';
import type {
  NotificationCategory,
  WeeklyAdaptationJobRecord,
} from '../../src/types/calotrix.ts';
import {
  isWeeklyRunDueInTimezone,
} from '../../src/utils/weeklyAdaptiveEngine.ts';
import {
  getTableRowByKey,
  insertTableRow,
  queryTableRows,
  updateTableRow,
} from '../config/supabaseStore.ts';
import { dispatchInAppNotificationRest } from './notificationService.ts';
import {
  createRestWeeklyAdaptiveRepository,
  runWeeklyAdaptiveCoaching,
  type WeeklyAdaptiveRepository,
  type WeeklyAdaptiveServiceDeps,
} from './weeklyAdaptiveService.ts';

export interface ScheduledUserTarget {
  userId: string;
  trainerId?: string;
  timezone: string;
  isPro?: boolean;
  completedWeekKeys?: string[];
  authHeader?: string;
}

export interface WeeklyJobStore {
  getJob(jobId: string, authHeader?: string): Promise<WeeklyAdaptationJobRecord | null>;
  saveJob(job: WeeklyAdaptationJobRecord, isNew: boolean, authHeader?: string): Promise<void>;
  listJobsForUser(userId: string, authHeader?: string): Promise<WeeklyAdaptationJobRecord[]>;
  sendFailureNotification(
    params: {
      userId: string;
      senderId: string;
      category: NotificationCategory;
      title: string;
      body: string;
      targetView?: string;
      relatedId?: string;
    },
    authHeader?: string
  ): Promise<void>;
}

export function createSupabaseWeeklyJobStore(): WeeklyJobStore {
  return {
    async getJob(jobId) {
      return getTableRowByKey<WeeklyAdaptationJobRecord>('weekly_adaptation_jobs', jobId).catch(
        () => null
      );
    },

    async saveJob(job, isNew) {
      const clean: Record<string, unknown> = { ...job };
      delete clean.id;
      delete clean.createdAt;
      delete clean.updatedAt;

      const IMMUTABLE_JOB_FIELDS = new Set(['jobId', 'userId', 'weekKey']);
      if (isNew) {
        await insertTableRow('weekly_adaptation_jobs', clean, job.jobId);
      } else {
        const patch = Object.fromEntries(
          Object.entries(clean).filter(([k]) => !IMMUTABLE_JOB_FIELDS.has(k))
        );
        await updateTableRow('weekly_adaptation_jobs', job.jobId, patch);
      }
    },

    async listJobsForUser(userId) {
      try {
        return await queryTableRows<WeeklyAdaptationJobRecord>(
          'weekly_adaptation_jobs',
          [{ col: 'userId', op: 'eq', val: userId }],
          12
        );
      } catch {
        return [];
      }
    },

    async sendFailureNotification(params, authHeader) {
      await dispatchInAppNotificationRest({ authHeader, input: params }).catch(() => {});
    },
  };
}

export const createRestWeeklyJobStore = createSupabaseWeeklyJobStore;

export function isValidCronSecretHeader(providedHeader?: string): boolean {
  const configured = (process.env.WEEKLY_COACHING_CRON_SECRET || '').trim();
  if (!configured || !providedHeader) return false;
  const a = Buffer.from(configured);
  const b = Buffer.from(providedHeader.trim());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface SchedulerTickItemResult {
  userId: string;
  weekKey: string;
  jobId: string;
  outcome:
    | 'completed'
    | 'not_due'
    | 'skipped_duplicate'
    | 'skipped_quota'
    | 'retry_scheduled'
    | 'failed_notified';
  summaryId?: string;
  attempts?: number;
  nextRetryAt?: string;
  error?: string;
}

export async function runWeeklyAdaptiveSchedulerTick(params: {
  targets: ScheduledUserTarget[];
  now?: Date;
  forceRun?: boolean;
  lockOwner?: string;
  maxAttempts?: number;
  baseBackoffMs?: number;
  jobStore?: WeeklyJobStore;
  repository?: WeeklyAdaptiveRepository;
  executeCoaching?: typeof runWeeklyAdaptiveCoaching;
  serviceDeps?: WeeklyAdaptiveServiceDeps;
}): Promise<{
  evaluatedAt: string;
  processed: number;
  completed: number;
  skippedDuplicate: number;
  skippedQuota: number;
  failed: number;
  results: SchedulerTickItemResult[];
}> {
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const lockOwner = params.lockOwner || `scheduler_${process.pid}`;
  const maxAttempts = Math.max(1, Math.min(5, params.maxAttempts ?? 3));
  const baseBackoffMs =
    typeof params.baseBackoffMs === 'number'
      ? params.baseBackoffMs
      : Number(process.env.WEEKLY_COACHING_BASE_DELAY_MS || 60_000);

  const jobStore = params.jobStore || createRestWeeklyJobStore();
  const repo = params.repository || createRestWeeklyAdaptiveRepository();
  const execCoaching = params.executeCoaching || runWeeklyAdaptiveCoaching;

  const results: SchedulerTickItemResult[] = [];
  let completed = 0;
  let skippedDuplicate = 0;
  let skippedQuota = 0;
  let failed = 0;

  for (const target of params.targets) {
    const dueCheck = isWeeklyRunDueInTimezone({
      timezone: target.timezone,
      now,
      completedWeekKeys: target.completedWeekKeys,
      forceRun: params.forceRun,
    });
    const weekKey = dueCheck.weekKey;
    const jobId = `${target.userId}_${weekKey}`;

    if (!dueCheck.due) {
      if (dueCheck.reason === 'already_completed') {
        skippedDuplicate += 1;
        results.push({ userId: target.userId, weekKey, jobId, outcome: 'skipped_duplicate' });
      } else {
        results.push({ userId: target.userId, weekKey, jobId, outcome: 'not_due' });
      }
      continue;
    }

    const existingJob = await jobStore.getJob(jobId, target.authHeader);

    // Idempotency & Duplicate Prevention Guard
    if (existingJob?.status === 'completed') {
      skippedDuplicate += 1;
      results.push({
        userId: target.userId,
        weekKey,
        jobId,
        outcome: 'skipped_duplicate',
        summaryId: existingJob.summaryId,
      });
      continue;
    }

    if (
      existingJob &&
      (existingJob.status === 'locked' || existingJob.status === 'running') &&
      existingJob.lockExpiresAt &&
      Date.parse(existingJob.lockExpiresAt) > nowMs
    ) {
      skippedDuplicate += 1;
      results.push({ userId: target.userId, weekKey, jobId, outcome: 'skipped_duplicate' });
      continue;
    }

    if (
      existingJob &&
      existingJob.status === 'failed' &&
      existingJob.attempts >= (existingJob.maxAttempts || maxAttempts)
    ) {
      skippedDuplicate += 1;
      results.push({
        userId: target.userId,
        weekKey,
        jobId,
        outcome: 'skipped_duplicate',
        attempts: existingJob.attempts,
        error: existingJob.lastError,
      });
      continue;
    }

    if (
      existingJob &&
      existingJob.status === 'failed' &&
      existingJob.nextRetryAt &&
      Date.parse(existingJob.nextRetryAt) > nowMs
    ) {
      results.push({
        userId: target.userId,
        weekKey,
        jobId,
        outcome: 'retry_scheduled',
        attempts: existingJob.attempts,
        nextRetryAt: existingJob.nextRetryAt,
      });
      continue;
    }

    // AI Weekly Quota Check before acquiring costly processing work
    const quota = await repo.checkWeeklyAiQuota(
      target.userId,
      Boolean(target.isPro),
      target.authHeader
    );
    const nextAttempt = (existingJob?.attempts || 0) + 1;
    const lockExpiresAt = new Date(nowMs + 5 * 60_000).toISOString();

    if (!quota.allowed) {
      skippedQuota += 1;
      await jobStore.saveJob(
        {
          id: jobId,
          jobId,
          userId: target.userId,
          ...(target.trainerId ? { trainerId: target.trainerId } : {}),
          weekKey,
          timezone: dueCheck.timezone,
          triggerSource: 'scheduled',
          status: 'skipped_quota',
          attempts: nextAttempt,
          maxAttempts,
          lockOwner,
          lastError: `Weekly AI limit reached (${quota.used}/${quota.limit}).`,
        },
        !existingJob,
        target.authHeader
      );
      results.push({
        userId: target.userId,
        weekKey,
        jobId,
        outcome: 'skipped_quota',
        error: `Quota reached (${quota.used}/${quota.limit})`,
      });
      continue;
    }

    // Acquire duplicate-prevention lock
    await jobStore.saveJob(
      {
        id: jobId,
        jobId,
        userId: target.userId,
        ...(target.trainerId ? { trainerId: target.trainerId } : {}),
        weekKey,
        timezone: dueCheck.timezone,
        triggerSource: 'scheduled',
        status: 'running',
        attempts: nextAttempt,
        maxAttempts,
        lockOwner,
        lockExpiresAt,
      },
      !existingJob,
      target.authHeader
    );

    try {
      const callerUid = target.trainerId || target.userId;
      const runResult = await execCoaching({
        callerUid,
        authHeader: target.authHeader,
        body: {
          targetUserId: target.userId,
          triggerSource: 'scheduled',
          timezone: dueCheck.timezone,
          localDate: dueCheck.localDate,
        },
        deps: {
          repository: repo,
          now,
          ...params.serviceDeps,
        },
      });

      if (runResult.statusCode >= 400 || !('summary' in runResult.body) || !runResult.body.summary) {
        const errMsg =
          ('error' in runResult.body ? String(runResult.body.error) : '') ||
          `Weekly coaching run returned status ${runResult.statusCode}`;
        throw new Error(errMsg);
      }

      const summaryId = runResult.body.summary.id;
      await jobStore.saveJob(
        {
          id: jobId,
          jobId,
          userId: target.userId,
          ...(target.trainerId ? { trainerId: target.trainerId } : {}),
          weekKey,
          timezone: dueCheck.timezone,
          triggerSource: 'scheduled',
          status: 'completed',
          attempts: nextAttempt,
          maxAttempts,
          lockOwner,
          summaryId,
        },
        false,
        target.authHeader
      );

      completed += 1;
      results.push({
        userId: target.userId,
        weekKey,
        jobId,
        outcome: 'completed',
        summaryId,
        attempts: nextAttempt,
      });
    } catch (err) {
      failed += 1;
      const errMsg = (err instanceof Error ? err.message : 'Scheduled execution error').slice(0, 380);
      const exhausted = nextAttempt >= maxAttempts;
      const delayMs = baseBackoffMs * Math.pow(2, nextAttempt - 1);
      const nextRetryAt = exhausted ? undefined : new Date(nowMs + delayMs).toISOString();

      let failureNotified = Boolean(existingJob?.failureNotified);
      if (exhausted && !failureNotified) {
        await jobStore.sendFailureNotification(
          {
            userId: target.userId,
            senderId: target.userId,
            category: 'alerts',
            title: `Weekly review paused (${weekKey})`,
            body: 'We could not finish your automated Sunday adaptive review. Open Progress to run it manually anytime.',
            targetView: 'client_progress',
            relatedId: jobId,
          },
          target.authHeader
        );
        failureNotified = true;
      }

      await jobStore.saveJob(
        {
          id: jobId,
          jobId,
          userId: target.userId,
          ...(target.trainerId ? { trainerId: target.trainerId } : {}),
          weekKey,
          timezone: dueCheck.timezone,
          triggerSource: 'scheduled',
          status: 'failed',
          attempts: nextAttempt,
          maxAttempts,
          lockOwner,
          ...(nextRetryAt ? { nextRetryAt } : {}),
          lastError: errMsg,
          failureNotified,
        },
        false,
        target.authHeader
      );

      results.push({
        userId: target.userId,
        weekKey,
        jobId,
        outcome: exhausted ? 'failed_notified' : 'retry_scheduled',
        attempts: nextAttempt,
        ...(nextRetryAt ? { nextRetryAt } : {}),
        error: errMsg,
      });
    }
  }

  return {
    evaluatedAt: nowIso,
    processed: params.targets.length,
    completed,
    skippedDuplicate,
    skippedQuota,
    failed,
    results,
  };
}
