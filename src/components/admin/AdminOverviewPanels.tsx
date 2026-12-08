import React, { useMemo } from 'react';
import type {
  AdminAiTelemetrySummary,
  AdminSystemHealthPayload,
} from '../../services/api/index.ts';
import type { AiScanLog, UserProfile } from '../../types/calotrix.ts';

export interface TrainerSummaryRow {
  uid: string;
  displayName: string;
  referralCode: string;
  activeClients: number;
  totalClients: number;
}

export interface AiUsagePerUserDayRow {
  key: string;
  date: string;
  userId: string;
  displayName: string;
  scans: number;
  tokens: number;
  costUsd: number;
  costInr: number;
}

export const AdminUsersPanel: React.FC<{ users: UserProfile[] }> = ({ users }) => (
  <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
    <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between">
      <h2 className="font-headline text-title-md">Registered users (metadata only)</h2>
      <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
        No private PII or chat content shown
      </span>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-label-md">
        <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
          <tr>
            <th className="px-4 py-2.5">Display Name</th>
            <th className="px-4 py-2.5">Role / Mode</th>
            <th className="px-4 py-2.5">Goal</th>
            <th className="px-4 py-2.5">Daily Target</th>
            <th className="px-4 py-2.5">Timezone</th>
            <th className="px-4 py-2.5">Tier</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-light-border dark:divide-dark-border">
          {users.map((u) => (
            <tr key={u.uid}>
              <td className="px-4 py-2.5 font-medium">
                {u.displayName}
                <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary font-mono">
                  {u.uid.slice(0, 12)}…
                </div>
              </td>
              <td className="px-4 py-2.5">
                {u.role} / {u.activeMode}
              </td>
              <td className="px-4 py-2.5">{u.goal || '—'}</td>
              <td className="px-4 py-2.5 tabular-nums">
                {u.calorieTarget || 0} kcal · {u.proteinTarget || 0}g P
              </td>
              <td className="px-4 py-2.5">{u.timezone || 'Asia/Kolkata'}</td>
              <td className="px-4 py-2.5">{u.isPro ? 'Pro' : 'Free'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

export const AdminTrainersPanel: React.FC<{ trainersSummary: TrainerSummaryRow[] }> = ({
  trainersSummary,
}) => (
  <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
    <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between">
      <h2 className="font-headline text-title-md">Trainers &amp; active client counts</h2>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left text-label-md">
        <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
          <tr>
            <th className="px-4 py-2.5">Trainer</th>
            <th className="px-4 py-2.5">Referral Code</th>
            <th className="px-4 py-2.5">Active Clients</th>
            <th className="px-4 py-2.5">Total Links</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-light-border dark:divide-dark-border">
          {trainersSummary.length === 0 ? (
            <tr>
              <td
                colSpan={4}
                className="px-4 py-6 text-center text-light-text-secondary dark:text-dark-text-secondary"
              >
                No trainer profiles found yet.
              </td>
            </tr>
          ) : (
            trainersSummary.map((t) => (
              <tr key={t.uid}>
                <td className="px-4 py-2.5 font-medium">{t.displayName}</td>
                <td className="px-4 py-2.5 font-mono text-label-sm">{t.referralCode}</td>
                <td className="px-4 py-2.5 tabular-nums font-semibold text-light-primary-text dark:text-dark-primary-text">
                  {t.activeClients}
                </td>
                <td className="px-4 py-2.5 tabular-nums">{t.totalClients}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  </section>
);

export const AdminAiUsagePanel: React.FC<{
  aiScans: AiScanLog[];
  aiUsagePerUserDay: AiUsagePerUserDayRow[];
  serverTelemetry?: AdminAiTelemetrySummary | null;
  systemHealth?: AdminSystemHealthPayload | null;
}> = ({ aiScans, aiUsagePerUserDay, serverTelemetry, systemHealth }) => {
  const firestoreSummary = useMemo(() => {
    const total = aiScans.length;
    const failures = aiScans.filter((s) => s.status === 'failure').length;
    const latencies = aiScans
      .map((s) => s.latencyMs)
      .filter((v): v is number => typeof v === 'number' && v >= 0);
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((sum, x) => sum + x, 0) / latencies.length)
        : 0;
    const quotaCount = aiScans.filter((s) => s.quotaConsumed).length;
    const totalTokens = aiScans.reduce(
      (sum, s) => sum + (s.promptTokens || 0) + (s.outputTokens || 0),
      0
    );
    const totalInr = aiScans.reduce((sum, s) => sum + (s.estimatedCostInr || 0), 0);
    const byModelMap = new Map<string, { requests: number; tokens: number; costInr: number }>();
    const byTaskMap = new Map<string, { requests: number; tokens: number; costInr: number }>();

    for (const s of aiScans) {
      const mKey = s.model || 'unknown';
      const mPrev = byModelMap.get(mKey) || { requests: 0, tokens: 0, costInr: 0 };
      mPrev.requests += 1;
      mPrev.tokens += (s.promptTokens || 0) + (s.outputTokens || 0);
      mPrev.costInr += Number(s.estimatedCostInr || 0);
      byModelMap.set(mKey, mPrev);

      const tKey = s.scanType || 'unknown';
      const tPrev = byTaskMap.get(tKey) || { requests: 0, tokens: 0, costInr: 0 };
      tPrev.requests += 1;
      tPrev.tokens += (s.promptTokens || 0) + (s.outputTokens || 0);
      tPrev.costInr += Number(s.estimatedCostInr || 0);
      byTaskMap.set(tKey, tPrev);
    }

    return {
      total,
      failures,
      avgLatencyMs,
      quotaCount,
      totalTokens,
      totalInr,
      byModel: Array.from(byModelMap.entries()).map(([model, v]) => ({ model, ...v })),
      byTask: Array.from(byTaskMap.entries()).map(([task, v]) => ({ task, ...v })),
    };
  }, [aiScans]);

  const effectiveTotal = serverTelemetry?.totalRequests || firestoreSummary.total;
  const effectiveFailures = serverTelemetry?.failureCount ?? firestoreSummary.failures;
  const effectiveAvgLatency = serverTelemetry?.avgLatencyMs || firestoreSummary.avgLatencyMs;
  const effectiveQuota = serverTelemetry?.quotaConsumedCount ?? firestoreSummary.quotaCount;

  return (
    <div className="flex flex-col gap-4">
      {systemHealth && (
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-title-md">Backend Runtime &amp; Integrations</h2>
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
              Status: {systemHealth.status.toUpperCase()} · Uptime {Math.round(systemHealth.uptimeSec / 60)}m · Recent AI errors: {systemHealth.recentErrorCount}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 text-label-sm">
            <span>Gemini API: {systemHealth.aiConfigured ? 'Configured' : 'Missing key'}</span>
            <span>Razorpay Gateway: {systemHealth.razorpayConfigured ? 'Configured' : 'Trial-only'}</span>
            <span>Cron Secret: {systemHealth.weeklyCronSecretConfigured ? 'Configured' : 'Not set'}</span>
          </div>
        </section>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Tracked AI Calls
          </div>
          <div className="font-headline text-headline-md tabular-nums mt-0.5">
            {effectiveTotal}
          </div>
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            {effectiveFailures} failures ({serverTelemetry ? `${serverTelemetry.failureRatePct}%` : 'logged'})
          </div>
        </div>
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Avg / P95 Latency
          </div>
          <div className="font-headline text-headline-md tabular-nums mt-0.5">
            {effectiveAvgLatency} ms
          </div>
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            P95: {serverTelemetry?.p95LatencyMs || 0} ms
          </div>
        </div>
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Quota-Counted Calls
          </div>
          <div className="font-headline text-headline-md tabular-nums mt-0.5">
            {effectiveQuota}
          </div>
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Tokens: {(serverTelemetry?.totalTokens || firestoreSummary.totalTokens).toLocaleString()}
          </div>
        </div>
        <div className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border p-3.5">
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            Estimated AI Spend
          </div>
          <div className="font-headline text-headline-md tabular-nums mt-0.5">
            ₹{(firestoreSummary.totalInr || serverTelemetry?.totalCostInr || 0).toFixed(2)}
          </div>
          <div className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary">
            {aiScans.length} persisted scan records
          </div>
        </div>
      </div>

      {serverTelemetry && (serverTelemetry.byModel.length > 0 || serverTelemetry.byTask.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
            <div className="px-4 py-3 border-b border-light-border dark:border-dark-border">
              <h3 className="font-headline text-title-md">Runtime Breakdown by Model</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-label-md">
                <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
                  <tr>
                    <th className="px-3 py-2">Model</th>
                    <th className="px-3 py-2">Req</th>
                    <th className="px-3 py-2">Fail</th>
                    <th className="px-3 py-2">Avg ms</th>
                    <th className="px-3 py-2">INR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {serverTelemetry.byModel.map((m) => (
                    <tr key={m.model}>
                      <td className="px-3 py-2 font-mono text-label-sm">{m.model}</td>
                      <td className="px-3 py-2 tabular-nums">{m.requests}</td>
                      <td className="px-3 py-2 tabular-nums">{m.failures}</td>
                      <td className="px-3 py-2 tabular-nums">{m.avgLatencyMs}</td>
                      <td className="px-3 py-2 tabular-nums">₹{m.costInr.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
            <div className="px-4 py-3 border-b border-light-border dark:border-dark-border">
              <h3 className="font-headline text-title-md">Runtime Breakdown by AI Task</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-label-md">
                <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
                  <tr>
                    <th className="px-3 py-2">Task</th>
                    <th className="px-3 py-2">Req</th>
                    <th className="px-3 py-2">Fail</th>
                    <th className="px-3 py-2">Avg ms</th>
                    <th className="px-3 py-2">INR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-border dark:divide-dark-border">
                  {serverTelemetry.byTask.map((t) => (
                    <tr key={t.task}>
                      <td className="px-3 py-2 font-mono text-label-sm">{t.task}</td>
                      <td className="px-3 py-2 tabular-nums">{t.requests}</td>
                      <td className="px-3 py-2 tabular-nums">{t.failures}</td>
                      <td className="px-3 py-2 tabular-nums">{t.avgLatencyMs}</td>
                      <td className="px-3 py-2 tabular-nums">₹{t.costInr.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {serverTelemetry && serverTelemetry.byTrainer.length > 0 && (
        <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
          <div className="px-4 py-3 border-b border-light-border dark:border-dark-border">
            <h3 className="font-headline text-title-md">Trainer AI Telemetry Attribution</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-label-md">
              <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
                <tr>
                  <th className="px-4 py-2">Trainer UID</th>
                  <th className="px-4 py-2">Requests</th>
                  <th className="px-4 py-2">Failures</th>
                  <th className="px-4 py-2">Tokens</th>
                  <th className="px-4 py-2">Cost (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-border dark:divide-dark-border">
                {serverTelemetry.byTrainer.map((tr) => (
                  <tr key={tr.trainerId}>
                    <td className="px-4 py-2 font-mono text-label-sm">{tr.trainerId}</td>
                    <td className="px-4 py-2 tabular-nums">{tr.requests}</td>
                    <td className="px-4 py-2 tabular-nums">{tr.failures}</td>
                    <td className="px-4 py-2 tabular-nums">{tr.tokens.toLocaleString()}</td>
                    <td className="px-4 py-2 tabular-nums">₹{tr.costInr.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
        <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-headline text-title-md">AI Usage &amp; Cost (per user per day)</h2>
          <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
            Total INR {firestoreSummary.totalInr.toFixed(2)} · {aiScans.length} scans
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-label-md">
            <thead className="bg-light-surface-raised dark:bg-dark-surface-raised text-label-sm uppercase text-light-text-secondary dark:text-dark-text-secondary">
              <tr>
                <th className="px-4 py-2.5">Date (IST)</th>
                <th className="px-4 py-2.5">User</th>
                <th className="px-4 py-2.5">Scans</th>
                <th className="px-4 py-2.5">Tokens</th>
                <th className="px-4 py-2.5">Cost (INR)</th>
                <th className="px-4 py-2.5">Cost (USD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-border dark:divide-dark-border">
              {aiUsagePerUserDay.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-6 text-center text-light-text-secondary dark:text-dark-text-secondary"
                  >
                    No AI scan events logged yet.
                  </td>
                </tr>
              ) : (
                aiUsagePerUserDay.map((row) => (
                  <tr key={row.key}>
                    <td className="px-4 py-2.5 tabular-nums">{row.date}</td>
                    <td className="px-4 py-2.5">{row.displayName}</td>
                    <td className="px-4 py-2.5 tabular-nums">{row.scans}</td>
                    <td className="px-4 py-2.5 tabular-nums">{row.tokens.toLocaleString()}</td>
                    <td className="px-4 py-2.5 tabular-nums">₹{row.costInr.toFixed(3)}</td>
                    <td className="px-4 py-2.5 tabular-nums">${row.costUsd.toFixed(5)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
