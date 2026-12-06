import express from 'express';
import { createApiRouter } from './routes/apiRouter.ts';

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', createApiRouter());
  return app;
}
