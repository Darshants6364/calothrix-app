import crypto from 'node:crypto';
import type { UserProfile } from '../../src/types/calotrix.ts';
import { isSafeFirestoreId } from '../../src/shared/contracts/index.ts';
import { isSupabaseConfigured } from '../../src/lib/supabaseAdmin.ts';
import { getTableRowByKey, updateTableRow } from '../config/supabaseStore.ts';

/**
 * RevenueCat webhook -> users.is_pro entitlement sync for native in-app purchases.
 *
 * The app configures RevenueCat with appUserID = Supabase uid, so event.app_user_id is the uid.
 * RevenueCat sends the Authorization header value configured in its dashboard verbatim; we
 * compare it against REVENUECAT_WEBHOOK_SECRET (with or without a "Bearer " prefix).
 *
 * Only entitlements whose proPlanSource is 'revenuecat' are ever revoked here, so a Razorpay,
 * admin or trainer grant is never removed by a store event.
 */

const GRANT_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'PRODUCT_CHANGE',
  'UNCANCELLATION',
  'NON_RENEWING_PURCHASE',
  'SUBSCRIPTION_EXTENDED',
  'TEMPORARY_ENTITLEMENT_GRANT',
]);
const REVOKE_EVENTS = new Set(['EXPIRATION']);
const NO_OP_EVENTS = new Set([
  'CANCELLATION',
  'BILLING_ISSUE',
  'SUBSCRIBER_ALIAS',
  'SUBSCRIPTION_PAUSED',
  'TEST',
  'INVOICE_ISSUANCE',
  'REFUND_REVERSED',
  'VIRTUAL_CURRENCY_TRANSACTION',
]);

export interface RevenueCatEvent {
  type?: string;
  id?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  product_id?: string;
  new_product_id?: string;
  transaction_id?: string;
  original_transaction_id?: string;
  expiration_at_ms?: number | null;
  transferred_from?: string[];
  transferred_to?: string[];
  environment?: string;
}

export interface WebhookResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export interface RevenueCatStore {
  getUser(uid: string): Promise<Partial<UserProfile> | null>;
  updateUser(uid: string, patch: Partial<UserProfile>): Promise<void>;
}

const defaultStore: RevenueCatStore = {
  getUser: (uid) => getTableRowByKey<UserProfile>('users', uid),
  updateUser: (uid, patch) => updateTableRow('users', uid, patch as Record<string, unknown>),
};

export function isRevenueCatWebhookAuthorized(
  header: string | undefined,
  secret: string | undefined = process.env.REVENUECAT_WEBHOOK_SECRET
): boolean {
  const expected = (secret || '').trim();
  if (!expected || !header) return false;
  const candidates = [header.trim(), header.trim().replace(/^Bearer\s+/i, '')];
  const expectedBare = expected.replace(/^Bearer\s+/i, '');
  return candidates.some((candidate) => {
    const a = Buffer.from(candidate);
    for (const target of [expected, expectedBare]) {
      const b = Buffer.from(target);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    }
    return false;
  });
}

export function planFromProductId(productId: string | undefined): 'monthly' | 'yearly' {
  const id = (productId || '').toLowerCase();
  return /year|annual|12m|p1y/.test(id) ? 'yearly' : 'monthly';
}

function isUsableUid(value: unknown): value is string {
  return typeof value === 'string' && !value.startsWith('$RCAnonymousID') && isSafeFirestoreId(value);
}

function resolveUid(event: RevenueCatEvent): string | null {
  if (isUsableUid(event.app_user_id)) return event.app_user_id;
  if (isUsableUid(event.original_app_user_id)) return event.original_app_user_id;
  for (const alias of event.aliases || []) {
    if (isUsableUid(alias)) return alias;
  }
  return null;
}

async function grant(
  store: RevenueCatStore,
  uid: string,
  plan: 'monthly' | 'yearly',
  transactionId: string | undefined
): Promise<boolean> {
  const user = await store.getUser(uid);
  if (!user) return false;
  await store.updateUser(uid, {
    isPro: true,
    proPlan: plan,
    proPaymentRef: `rc_${(transactionId || 'unknown').slice(0, 100)}`,
    proPlanSource: 'revenuecat',
  });
  return true;
}

async function revokeIfRevenueCat(store: RevenueCatStore, uid: string): Promise<boolean> {
  const user = await store.getUser(uid);
  if (!user || user.proPlanSource !== 'revenuecat') return false;
  await store.updateUser(uid, { isPro: false, proPlan: 'free' });
  return true;
}

export async function processRevenueCatWebhook(params: {
  authorizationHeader?: string;
  body: unknown;
  store?: RevenueCatStore;
  secret?: string;
  nowMs?: number;
}): Promise<WebhookResult> {
  const secret = params.secret ?? process.env.REVENUECAT_WEBHOOK_SECRET;
  if (!(secret || '').trim()) {
    return { statusCode: 503, body: { ok: false, error: 'RevenueCat webhook is not configured.' } };
  }
  if (!isRevenueCatWebhookAuthorized(params.authorizationHeader, secret)) {
    return { statusCode: 401, body: { ok: false, error: 'Unauthorized.' } };
  }
  if (!params.store && !isSupabaseConfigured()) {
    return { statusCode: 503, body: { ok: false, error: 'Database is not configured.' } };
  }
  const store = params.store || defaultStore;
  const event = ((params.body as { event?: RevenueCatEvent } | null)?.event || null) as RevenueCatEvent | null;
  const type = String(event?.type || '').toUpperCase();
  if (!event || !type) {
    return { statusCode: 400, body: { ok: false, error: 'Missing event.' } };
  }

  const nowMs = params.nowMs ?? Date.now();

  try {
    if (type === 'TRANSFER') {
      const fromIds = (event.transferred_from || []).filter(isUsableUid);
      const toIds = (event.transferred_to || []).filter(isUsableUid);
      let plan: 'monthly' | 'yearly' = 'monthly';
      for (const fromUid of fromIds) {
        const from = await store.getUser(fromUid);
        if (from?.proPlan === 'yearly') plan = 'yearly';
        await revokeIfRevenueCat(store, fromUid);
      }
      for (const toUid of toIds) {
        await grant(store, toUid, plan, event.original_transaction_id || event.transaction_id);
      }
      return { statusCode: 200, body: { ok: true, handled: 'transfer' } };
    }

    if (NO_OP_EVENTS.has(type)) {
      return { statusCode: 200, body: { ok: true, handled: 'ignored', type } };
    }

    const uid = resolveUid(event);
    if (!uid) {
      // Anonymous purchase (before sign-in) - acknowledge so RevenueCat stops retrying.
      return { statusCode: 200, body: { ok: true, handled: 'no_user' } };
    }

    if (GRANT_EVENTS.has(type)) {
      const exp = typeof event.expiration_at_ms === 'number' ? event.expiration_at_ms : null;
      if (exp !== null && exp <= nowMs) {
        return { statusCode: 200, body: { ok: true, handled: 'already_expired' } };
      }
      const productId = type === 'PRODUCT_CHANGE' && event.new_product_id ? event.new_product_id : event.product_id;
      const applied = await grant(store, uid, planFromProductId(productId), event.transaction_id);
      return { statusCode: 200, body: { ok: true, handled: applied ? 'granted' : 'no_profile' } };
    }

    if (REVOKE_EVENTS.has(type)) {
      const applied = await revokeIfRevenueCat(store, uid);
      return { statusCode: 200, body: { ok: true, handled: applied ? 'revoked' : 'not_revenuecat' } };
    }

    return { statusCode: 200, body: { ok: true, handled: 'unknown_type', type } };
  } catch (err) {
    console.error('RevenueCat webhook processing failed:', err instanceof Error ? err.message : err);
    // 500 makes RevenueCat retry with backoff.
    return { statusCode: 500, body: { ok: false, error: 'Processing failed.' } };
  }
}
