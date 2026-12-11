import crypto from 'node:crypto';
import express from 'express';
import { createApiRouter } from './routes/apiRouter.ts';
import { createCorsMiddleware } from './middleware/cors.ts';

export interface ApiRequestWithMeta extends express.Request {
  requestId?: string;
  rawBody?: string;
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((req: ApiRequestWithMeta, res, next) => {
    const startedAt = Date.now();
    const incomingId =
      typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
        ? req.headers['x-request-id'].trim().slice(0, 64)
        : crypto.randomUUID();
    req.requestId = incomingId;
    res.setHeader('X-Request-Id', incomingId);

    // Iframe-safe HTTP hardening headers (X-Frame-Options intentionally omitted for preview compatibility)
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');

    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      if (res.statusCode >= 500 || durationMs >= 3000) {
        console.error(
          JSON.stringify({
            level: res.statusCode >= 500 ? 'error' : 'warn',
            event: 'http_request_alert',
            timestamp: new Date().toISOString(),
            requestId: incomingId,
            method: req.method,
            path: req.originalUrl || req.url,
            statusCode: res.statusCode,
            durationMs,
          })
        );
      }
    });

    next();
  });

  app.use('/api', createCorsMiddleware());

  app.use(
    express.json({
      limit: '8mb',
      verify: (req: ApiRequestWithMeta, _res, buf) => {
        if ((req.originalUrl || req.url || '').includes('/billing/webhook')) {
          req.rawBody = buf.toString('utf8');
        }
      },
    })
  );

  app.use('/api', createApiRouter());

  app.use(
    (
      err: unknown,
      req: ApiRequestWithMeta,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        status === 413
          ? 'Payload exceeds 8 MB request limit.'
          : status === 400
            ? 'Malformed JSON request payload.'
            : 'Internal server error.';
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'unhandled_express_error',
          timestamp: new Date().toISOString(),
          requestId: req.requestId || 'n/a',
          method: req.method,
          path: req.originalUrl || req.url,
          statusCode: status,
          message: err instanceof Error ? err.message : String(err),
        })
      );
      if (!res.headersSent) {
        res.status(status).json({ error: message, requestId: req.requestId });
      }
    }
  );

  return app;
}
