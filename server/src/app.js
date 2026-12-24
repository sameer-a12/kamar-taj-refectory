import express from 'express';
import { checkDb } from './db.js';
import { sessionMiddleware } from './session.js';
import { requireAuth } from './auth.js';
import { authRouter, publicAuthRouter } from './routes/auth.js';
import { mealsRouter } from './routes/meals.js';
import { meRouter } from './routes/me.js';
import { checkInsRouter } from './routes/check-ins.js';
import { adminRouter } from './routes/admin.js';

export function createApp() {
  const app = express();

  app.use(express.json());

  app.get('/api/health', async (req, res) => {
    try {
      await checkDb();
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  app.use(sessionMiddleware);

  app.use(publicAuthRouter);

  app.use('/api', requireAuth);

  app.use(authRouter);

  app.use(mealsRouter);

  app.use(meRouter);

  app.use(checkInsRouter);

  app.use(adminRouter);

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, req, res, next) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) {
      console.error(err);
      res.status(status).json({ error: 'Internal server error' });
    } else {
      res.status(status).json({ error: err.message });
    }
  });

  return app;
}
