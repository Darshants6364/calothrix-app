import React from 'react';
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
}> = ({ aiScans, aiUsagePerUserDay }) => (
  <section className="rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border overflow-hidden">
    <div className="px-4 py-3 border-b border-light-border dark:border-dark-border flex items-center justify-between flex-wrap gap-2">
      <h2 className="font-headline text-title-md">AI Usage &amp; Cost (per user per day)</h2>
      <span className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary tabular-nums">
        Total INR {aiScans.reduce((s, a) => s + (a.estimatedCostInr || 0), 0).toFixed(2)} ·{' '}
        {aiScans.length} scans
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
);
