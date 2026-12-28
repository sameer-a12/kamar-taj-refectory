import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config.js';
import { checkDb } from './db.js';
import { createSessionMiddleware } from './session.js';
import { requireAuth } from './auth.js';
import { authRouter, publicAuthRouter } from './routes/auth.js';
import { mealsRouter } from './routes/meals.js';
import { meRouter } from './routes/me.js';
import { checkInsRouter } from './routes/check-ins.js';
import { adminRouter } from './routes/admin.js';

const DEFAULT_CLIENT_DIR = fileURLToPath(new URL('../../client/dist', import.meta.url));

const API_PATH = /^\/api(\/|$)/i;

export function createApp({ production = config.isProduction, clientDir = DEFAULT_CLIENT_DIR } = {}) {
  const app = express();

  if (production) {
    app.set('trust proxy', 1);
  }
  app.locals.secureCookies = production;

  const servePages = express.static(clientDir);
  app.use((req, res, next) => {
    if (API_PATH.test(req.path)) {
      next();
      return;
    }
    servePages(req, res, next);
  });

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json());

  app.get('/api/health', async (req, res) => {
    try {
      await checkDb();
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  app.use(createSessionMiddleware({ secure: production }));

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
