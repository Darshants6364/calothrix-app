import type express from 'express';

/**
 * Strict CORS for the API.
 * Native Capacitor WebViews load the bundle from these origins:
 *   - Android: https://localhost
 *   - iOS:     capacitor://localhost
 * Web is served same-origin by this server, so no CORS is needed there unless the
 * web client is hosted on a separate domain — add it via CORS_ALLOWED_ORIGINS
 * (comma-separated, e.g. "https://app.calotrix.fitness,https://calotrix.vercel.app").
 */
const NATIVE_ORIGINS = ['https://localhost', 'capacitor://localhost', 'http://localhost'];

export function resolveAllowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const extra = String(env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return new Set([...NATIVE_ORIGINS, ...extra]);
}

export function createCorsMiddleware(allowed: Set<string> = resolveAllowedOrigins()): express.RequestHandler {
  return (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (origin && allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization,Content-Type,X-Request-Id'
      );
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(origin && allowed.has(origin) ? 204 : 403).end();
      return;
    }
    next();
  };
}
