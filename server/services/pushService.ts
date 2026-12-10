import crypto from 'node:crypto';
import http2 from 'node:http2';
import { isSupabaseConfigured, supabaseAdmin } from '../../src/lib/supabaseAdmin.ts';

/**
 * Native push delivery.
 *
 * - Android: FCM HTTP v1, authenticated with a Firebase service account (FIREBASE_SERVICE_ACCOUNT_JSON).
 * - iOS: APNs token auth over HTTP/2 (APNS_KEY_P8 / APNS_KEY_ID / APNS_TEAM_ID / APNS_BUNDLE_ID).
 *   @capacitor/push-notifications hands the app the raw APNs device token on iOS, so no
 *   Firebase SDK is needed in the iOS build.
 *
 * Everything is best-effort: if a provider is not configured, or the device_tokens table has not
 * been migrated yet, pushes are skipped and the in-app notification still lands.
 */

export type DevicePlatform = 'ios' | 'android' | 'web';

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

interface DeviceTokenRow {
  id: string;
  user_id: string;
  token: string;
  platform: DevicePlatform;
}

const TABLE = 'device_tokens';
const ANDROID_CHANNEL_ID = 'calotrix_default';

function isMissingTableError(message: string | undefined): boolean {
  if (!message) return false;
  return /device_tokens/.test(message) && /(does not exist|schema cache|not find)/i.test(message);
}

export function deviceTokenId(token: string): string {
  return `dt_${crypto.createHash('sha256').update(token).digest('hex').slice(0, 40)}`;
}

export function isValidDeviceToken(token: unknown): token is string {
  return typeof token === 'string' && token.length >= 20 && token.length <= 4096 && /^[A-Za-z0-9:_\-.]+$/.test(token);
}

export function normalizePlatform(value: unknown): DevicePlatform | null {
  return value === 'ios' || value === 'android' || value === 'web' ? value : null;
}

// ---------------------------------------------------------------------------
// Device registry
// ---------------------------------------------------------------------------

export async function registerDeviceToken(params: {
  uid: string;
  token: string;
  platform: DevicePlatform;
  appVersion?: string;
}): Promise<{ ok: boolean; reason?: string }> {
  if (!isSupabaseConfigured()) return { ok: false, reason: 'not_configured' };
  const nowIso = new Date().toISOString();
  const { error } = await supabaseAdmin.from(TABLE).upsert(
    {
      id: deviceTokenId(params.token),
      user_id: params.uid,
      token: params.token,
      platform: params.platform,
      app_version: params.appVersion ? params.appVersion.slice(0, 32) : null,
      last_seen_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: 'token' }
  );
  if (error) {
    return { ok: false, reason: isMissingTableError(error.message) ? 'table_missing' : 'write_failed' };
  }
  return { ok: true };
}

export async function unregisterDeviceToken(params: {
  uid: string;
  token: string;
}): Promise<{ ok: boolean; reason?: string }> {
  if (!isSupabaseConfigured()) return { ok: false, reason: 'not_configured' };
  const { error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq('token', params.token)
    .eq('user_id', params.uid);
  if (error) {
    return { ok: false, reason: isMissingTableError(error.message) ? 'table_missing' : 'write_failed' };
  }
  return { ok: true };
}

async function listDeviceTokens(uid: string): Promise<DeviceTokenRow[]> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('id,user_id,token,platform')
    .eq('user_id', uid)
    .limit(20);
  if (error || !Array.isArray(data)) return [];
  return data as DeviceTokenRow[];
}

async function deleteStaleToken(token: string): Promise<void> {
  await supabaseAdmin.from(TABLE).delete().eq('token', token).then(
    () => undefined,
    () => undefined
  );
}

// ---------------------------------------------------------------------------
// JWT helpers
// ---------------------------------------------------------------------------

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function signJwt(
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  privateKeyPem: string,
  alg: 'RS256' | 'ES256'
): string {
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature =
    alg === 'RS256'
      ? crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKeyPem)
      : crypto.sign('sha256', Buffer.from(unsigned), { key: privateKeyPem, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${base64url(signature)}`;
}

function normalizePem(value: string): string {
  return value.includes('\\n') ? value.replace(/\\n/g, '\n') : value;
}

// ---------------------------------------------------------------------------
// FCM HTTP v1 (Android)
// ---------------------------------------------------------------------------

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cachedServiceAccount: FirebaseServiceAccount | null | undefined;
let cachedFcmToken: { token: string; expiresAt: number } | null = null;

function readServiceAccount(): FirebaseServiceAccount | null {
  if (cachedServiceAccount !== undefined) return cachedServiceAccount;
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) {
    cachedServiceAccount = null;
    return null;
  }
  try {
    const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as Partial<FirebaseServiceAccount>;
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      cachedServiceAccount = {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: normalizePem(parsed.private_key),
      };
      return cachedServiceAccount;
    }
  } catch {
    // fall through
  }
  console.error('FIREBASE_SERVICE_ACCOUNT_JSON is set but is not a valid service account JSON.');
  cachedServiceAccount = null;
  return null;
}

export function isFcmConfigured(): boolean {
  return readServiceAccount() !== null;
}

async function getFcmAccessToken(sa: FirebaseServiceAccount): Promise<string> {
  if (cachedFcmToken && cachedFcmToken.expiresAt - 60_000 > Date.now()) return cachedFcmToken.token;
  const nowSec = Math.floor(Date.now() / 1000);
  const assertion = signJwt(
    { alg: 'RS256', typ: 'JWT' },
    {
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    },
    sa.private_key,
    'RS256'
  );
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) {
    throw new Error(`FCM OAuth token exchange failed (${res.status}).`);
  }
  cachedFcmToken = {
    token: json.access_token,
    expiresAt: Date.now() + (json.expires_in || 3600) * 1000,
  };
  return json.access_token;
}

/** Returns 'stale' when FCM reports the token is no longer valid. */
async function sendFcm(token: string, message: PushMessage): Promise<'sent' | 'stale' | 'failed'> {
  const sa = readServiceAccount();
  if (!sa) return 'failed';
  const accessToken = await getFcmAccessToken(sa);
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: message.title, body: message.body },
          data: message.data || {},
          android: {
            priority: 'HIGH',
            notification: { channel_id: ANDROID_CHANNEL_ID, sound: 'default' },
          },
        },
      }),
    }
  );
  if (res.ok) return 'sent';
  const text = await res.text().catch(() => '');
  if (res.status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(text)) return 'stale';
  if (res.status === 400 && /INVALID_ARGUMENT/.test(text) && /token/i.test(text)) return 'stale';
  return 'failed';
}

// ---------------------------------------------------------------------------
// APNs (iOS)
// ---------------------------------------------------------------------------

interface ApnsConfig {
  keyP8: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  production: boolean;
}

let cachedApnsJwt: { token: string; issuedAt: number } | null = null;

function readApnsConfig(): ApnsConfig | null {
  const keyRaw = (process.env.APNS_KEY_P8 || '').trim();
  const keyId = (process.env.APNS_KEY_ID || '').trim();
  const teamId = (process.env.APNS_TEAM_ID || '').trim();
  if (!keyRaw || !keyId || !teamId) return null;
  const keyP8 = keyRaw.includes('BEGIN PRIVATE KEY')
    ? normalizePem(keyRaw)
    : Buffer.from(keyRaw, 'base64').toString('utf8');
  return {
    keyP8,
    keyId,
    teamId,
    bundleId: (process.env.APNS_BUNDLE_ID || 'app.calotrix.fitness').trim(),
    production: String(process.env.APNS_PRODUCTION || '').toLowerCase() === 'true',
  };
}

export function isApnsConfigured(): boolean {
  return readApnsConfig() !== null;
}

function getApnsJwt(cfg: ApnsConfig): string {
  // Apple accepts provider tokens for up to 60 minutes and rejects refreshes faster than 20.
  if (cachedApnsJwt && Date.now() - cachedApnsJwt.issuedAt < 40 * 60_000) return cachedApnsJwt.token;
  const token = signJwt(
    { alg: 'ES256', kid: cfg.keyId },
    { iss: cfg.teamId, iat: Math.floor(Date.now() / 1000) },
    cfg.keyP8,
    'ES256'
  );
  cachedApnsJwt = { token, issuedAt: Date.now() };
  return token;
}

function sendApns(token: string, message: PushMessage): Promise<'sent' | 'stale' | 'failed'> {
  const cfg = readApnsConfig();
  if (!cfg) return Promise.resolve('failed');
  const host = cfg.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
  const payload = JSON.stringify({
    aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
    ...(message.data || {}),
  });

  return new Promise((resolve) => {
    let settled = false;
    const done = (result: 'sent' | 'stale' | 'failed') => {
      if (settled) return;
      settled = true;
      try {
        client.close();
      } catch {
        // ignore
      }
      resolve(result);
    };
    const client = http2.connect(host);
    client.on('error', () => done('failed'));
    client.setTimeout(10_000, () => done('failed'));

    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      authorization: `bearer ${getApnsJwt(cfg)}`,
      'apns-topic': cfg.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    });
    let status = 0;
    let body = '';
    req.setEncoding('utf8');
    req.on('response', (headers) => {
      status = Number(headers[':status'] || 0);
    });
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      if (status === 200) done('sent');
      else if (status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(body)) done('stale');
      else done('failed');
    });
    req.on('error', () => done('failed'));
    req.end(payload);
  });
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function sendPushToUser(
  uid: string,
  message: PushMessage
): Promise<{ attempted: number; sent: number; removed: number }> {
  const summary = { attempted: 0, sent: 0, removed: 0 };
  if (!isSupabaseConfigured() || (!isFcmConfigured() && !isApnsConfigured())) return summary;

  const devices = await listDeviceTokens(uid);
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(message.data || {})) {
    if (typeof v === 'string' && v) data[k] = v;
  }
  const normalized: PushMessage = { ...message, data };

  await Promise.all(
    devices.map(async (device) => {
      let result: 'sent' | 'stale' | 'failed' = 'failed';
      try {
        if (device.platform === 'android' && isFcmConfigured()) {
          summary.attempted += 1;
          result = await sendFcm(device.token, normalized);
        } else if (device.platform === 'ios' && isApnsConfigured()) {
          summary.attempted += 1;
          result = await sendApns(device.token, normalized);
        } else {
          return;
        }
      } catch (err) {
        console.error('Push delivery error:', err instanceof Error ? err.message : err);
        return;
      }
      if (result === 'sent') summary.sent += 1;
      if (result === 'stale') {
        summary.removed += 1;
        await deleteStaleToken(device.token);
      }
    })
  );
  return summary;
}
