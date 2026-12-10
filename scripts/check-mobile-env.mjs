#!/usr/bin/env node
/**
 * Fails a native (Capacitor) build early when the env vars the installed app cannot work
 * without are missing. Vite inlines VITE_* at build time, so a missing value would
 * otherwise ship silently as a broken APK/IPA.
 *
 * Usage: node scripts/check-mobile-env.mjs   (reads process.env and .env / .env.production)
 */
import fs from 'node:fs';

function loadDotenv(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const env = { ...loadDotenv('.env'), ...loadDotenv('.env.production'), ...process.env };
const errors = [];
const warnings = [];

const required = {
  VITE_SUPABASE_URL: 'Supabase project URL',
  VITE_SUPABASE_ANON_KEY: 'Supabase anon (public) key',
  VITE_API_BASE_URL: 'Public https URL of the deployed Express API (e.g. https://calotrix-api.onrender.com)',
};
for (const [key, label] of Object.entries(required)) {
  if (!String(env[key] || '').trim()) errors.push(`${key} is missing — ${label}`);
}

const api = String(env.VITE_API_BASE_URL || '').trim();
if (api && !/^https:\/\//i.test(api)) errors.push('VITE_API_BASE_URL must start with https:// (Android blocks cleartext HTTP).');
if (/localhost|127\.0\.0\.1/.test(api)) errors.push('VITE_API_BASE_URL points at localhost; a phone cannot reach it.');
if (/placeholder/.test(String(env.VITE_SUPABASE_URL || ''))) errors.push('VITE_SUPABASE_URL is a placeholder.');

if (!String(env.VITE_PUBLIC_WEB_URL || '').trim()) warnings.push('VITE_PUBLIC_WEB_URL not set — trainer invite links will use VITE_API_BASE_URL (the Express server also serves the web app).');
if (!env.VITE_REVENUECAT_ANDROID_KEY && !env.VITE_REVENUECAT_IOS_KEY) warnings.push('RevenueCat keys not set — Pro purchases are disabled in this build.');
if (env.VITE_PUSH_ENABLED !== 'true') warnings.push('VITE_PUSH_ENABLED is not "true" — push notifications are disabled in this build.');

for (const w of warnings) console.warn(`warn: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`error: ${e}`);
  process.exit(1);
}
console.log('Mobile build env OK. API:', api);
