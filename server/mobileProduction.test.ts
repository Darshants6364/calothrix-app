import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { UserProfile } from '../src/types/calotrix.ts';
import {
  isRevenueCatWebhookAuthorized,
  planFromProductId,
  processRevenueCatWebhook,
  type RevenueCatStore,
} from './services/revenueCatService.ts';
import { deviceTokenId, isValidDeviceToken, normalizePlatform } from './services/pushService.ts';
import { createCorsMiddleware } from './middleware/cors.ts';

const SECRET = 'rc_test_secret_value';
const UID = 'user_abc123';

function memoryStore(initial: Record<string, Partial<UserProfile>>) {
  const users = new Map(Object.entries(initial).map(([k, v]) => [k, { ...v }]));
  const store: RevenueCatStore = {
    getUser: async (uid) => (users.has(uid) ? { ...users.get(uid)! } : null),
    updateUser: async (uid, patch) => {
      users.set(uid, { ...(users.get(uid) || {}), ...patch });
    },
  };
  return { store, users };
}

function webhook(event: Record<string, unknown>, store: RevenueCatStore, auth = `Bearer ${SECRET}`) {
  return processRevenueCatWebhook({
    authorizationHeader: auth,
    body: { api_version: '1.0', event },
    store,
    secret: SECRET,
  });
}

describe('RevenueCat webhook', () => {
  it('rejects missing or wrong authorization', async () => {
    const { store } = memoryStore({ [UID]: {} });
    expect((await webhook({ type: 'INITIAL_PURCHASE', app_user_id: UID }, store, '')).statusCode).toBe(401);
    expect((await webhook({ type: 'INITIAL_PURCHASE', app_user_id: UID }, store, 'Bearer nope')).statusCode).toBe(401);
  });

  it('returns 503 when the secret is not configured', async () => {
    const { store } = memoryStore({});
    const res = await processRevenueCatWebhook({ authorizationHeader: 'x', body: {}, store, secret: '' });
    expect(res.statusCode).toBe(503);
  });

  it('accepts the secret with or without Bearer prefix', () => {
    expect(isRevenueCatWebhookAuthorized(SECRET, SECRET)).toBe(true);
    expect(isRevenueCatWebhookAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(isRevenueCatWebhookAuthorized(SECRET, `Bearer ${SECRET}`)).toBe(true);
    expect(isRevenueCatWebhookAuthorized(`${SECRET}x`, SECRET)).toBe(false);
  });

  it('grants Pro on INITIAL_PURCHASE with the right plan', async () => {
    const { store, users } = memoryStore({ [UID]: { isPro: false } });
    const res = await webhook(
      {
        type: 'INITIAL_PURCHASE',
        app_user_id: UID,
        product_id: 'calotrix_pro_annual',
        transaction_id: 'tx_1',
        expiration_at_ms: Date.now() + 86_400_000,
      },
      store
    );
    expect(res.statusCode).toBe(200);
    expect(users.get(UID)).toMatchObject({
      isPro: true,
      proPlan: 'yearly',
      proPaymentRef: 'rc_tx_1',
      proPlanSource: 'revenuecat',
    });
  });

  it('uses new_product_id on PRODUCT_CHANGE', async () => {
    const { store, users } = memoryStore({ [UID]: {} });
    await webhook(
      { type: 'PRODUCT_CHANGE', app_user_id: UID, product_id: 'pro_monthly', new_product_id: 'pro_yearly', transaction_id: 't' },
      store
    );
    expect(users.get(UID)?.proPlan).toBe('yearly');
  });

  it('revokes on EXPIRATION only for RevenueCat-sourced Pro', async () => {
    const { store, users } = memoryStore({
      [UID]: { isPro: true, proPlanSource: 'revenuecat', proPlan: 'monthly' },
      user_razor1: { isPro: true, proPlanSource: 'razorpay', proPlan: 'monthly' },
    });
    await webhook({ type: 'EXPIRATION', app_user_id: UID }, store);
    await webhook({ type: 'EXPIRATION', app_user_id: 'user_razor1' }, store);
    expect(users.get(UID)?.isPro).toBe(false);
    expect(users.get('user_razor1')?.isPro).toBe(true);
  });

  it('does not change entitlement on CANCELLATION or BILLING_ISSUE', async () => {
    const { store, users } = memoryStore({ [UID]: { isPro: true, proPlanSource: 'revenuecat' } });
    await webhook({ type: 'CANCELLATION', app_user_id: UID }, store);
    await webhook({ type: 'BILLING_ISSUE', app_user_id: UID }, store);
    expect(users.get(UID)?.isPro).toBe(true);
  });

  it('ignores anonymous ids and already-expired grants', async () => {
    const { store, users } = memoryStore({ [UID]: { isPro: false } });
    const anon = await webhook({ type: 'INITIAL_PURCHASE', app_user_id: '$RCAnonymousID:abc' }, store);
    expect(anon.body.handled).toBe('no_user');
    await webhook({ type: 'RENEWAL', app_user_id: UID, expiration_at_ms: Date.now() - 1000 }, store);
    expect(users.get(UID)?.isPro).toBe(false);
  });

  it('moves the entitlement on TRANSFER', async () => {
    const { store, users } = memoryStore({
      user_old11: { isPro: true, proPlanSource: 'revenuecat', proPlan: 'yearly' },
      user_new22: { isPro: false },
    });
    await webhook(
      { type: 'TRANSFER', transferred_from: ['user_old11'], transferred_to: ['user_new22'], transaction_id: 'tx9' },
      store
    );
    expect(users.get('user_old11')?.isPro).toBe(false);
    expect(users.get('user_new22')).toMatchObject({ isPro: true, proPlan: 'yearly', proPlanSource: 'revenuecat' });
  });

  it('maps product ids to plans', () => {
    expect(planFromProductId('pro_monthly')).toBe('monthly');
    expect(planFromProductId('pro.yearly')).toBe('yearly');
    expect(planFromProductId('calotrix_annual:p1y')).toBe('yearly');
    expect(planFromProductId(undefined)).toBe('monthly');
  });
});

describe('push device helpers', () => {
  it('validates tokens and platforms', () => {
    expect(isValidDeviceToken('a'.repeat(64))).toBe(true);
    expect(isValidDeviceToken('fcm:APA91b-token_value.abc123')).toBe(true);
    expect(isValidDeviceToken('short')).toBe(false);
    expect(isValidDeviceToken('bad token with spaces and more chars')).toBe(false);
    expect(isValidDeviceToken(42)).toBe(false);
    expect(normalizePlatform('ios')).toBe('ios');
    expect(normalizePlatform('android')).toBe('android');
    expect(normalizePlatform('windows')).toBeNull();
  });

  it('derives a stable id from the token', () => {
    const token = crypto.randomBytes(32).toString('hex');
    expect(deviceTokenId(token)).toBe(deviceTokenId(token));
    expect(deviceTokenId(token)).toMatch(/^dt_[a-f0-9]{40}$/);
  });
});

describe('CORS middleware for native shells', () => {
  function run(origin: string, method = 'OPTIONS') {
    const headers: Record<string, string> = {};
    let status = 0;
    let nextCalled = false;
    const req = { headers: { origin }, method } as never;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      status(code: number) {
        status = code;
        return this;
      },
      end() {
        return this;
      },
      json() {
        return this;
      },
      sendStatus(code: number) {
        status = code;
        return this;
      },
    } as never;
    createCorsMiddleware()(req, res, () => {
      nextCalled = true;
    });
    return { headers, status, nextCalled };
  }

  it('allows Capacitor origins', () => {
    for (const origin of ['https://localhost', 'capacitor://localhost']) {
      const r = run(origin);
      expect(r.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('does not allow unknown origins', () => {
    const r = run('https://evil.example.com');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('push JWT signing', () => {
  it('produces verifiable ES256 (APNs) and RS256 (FCM) tokens', async () => {
    const { signJwt } = await import('./services/pushService.ts');
    const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const ecPem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const es = signJwt({ alg: 'ES256', kid: 'K' }, { iss: 'T', iat: 1 }, ecPem, 'ES256').split('.');
    expect(
      crypto.verify('sha256', Buffer.from(`${es[0]}.${es[1]}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(es[2], 'base64url'))
    ).toBe(true);

    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const rs = signJwt({ alg: 'RS256', typ: 'JWT' }, { iss: 'x' }, rsaPem, 'RS256').split('.');
    expect(crypto.verify('RSA-SHA256', Buffer.from(`${rs[0]}.${rs[1]}`), rsa.publicKey, Buffer.from(rs[2], 'base64url'))).toBe(true);
  });
});
