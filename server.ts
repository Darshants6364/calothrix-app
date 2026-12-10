import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiApp } from './server/app.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = createApiApp();
const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    // TEMPORARY DEV HOSTING: serves re-encoded 720p demo loops without bundling into dist/
    app.use(
      '/__dev-clips',
      express.static(path.resolve(__dirname, 'dev-media/exercises'), {
        maxAge: '1d',
        fallthrough: false,
      })
    );
    app.use(
      '/__dev-clips',
      (
        _err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
      ) => {
        res.status(404).json({ error: 'Exercise clip not found in temporary dev media directory.' });
      }
    );
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code.replace(
          /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
          'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
        );
        res.type('application/javascript').send(patched);
      } catch {
        next();
      }
    });
    const CLEANUP_SW_SCRIPT = [
      "self.addEventListener('install', () => self.skipWaiting());",
      "self.addEventListener('activate', (event) => {",
      '  event.waitUntil((async () => {',
      '    try {',
      '      const keys = await caches.keys();',
      '      await Promise.all(keys.map((key) => caches.delete(key)));',
      '    } catch {}',
      '    try {',
      '      await self.registration.unregister();',
      '    } catch {}',
      '    try {',
      "      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });",
      '      for (const client of clients) {',
      '        client.navigate(client.url);',
      '      }',
      '    } catch {}',
      '  })());',
      '});',
    ].join('\n');
    app.get(['/dev-sw.js', '/sw.js'], (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.type('application/javascript').send(CLEANUP_SW_SCRIPT);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Calotrix server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
