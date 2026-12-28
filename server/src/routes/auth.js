import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import { query } from '../db.js';
import { BCRYPT_COST, destroySession, toPublicUser } from '../auth.js';
import { SESSION_COOKIE_NAME, sessionCookieOptions } from '../session.js';

export const DUMMY_HASH = await bcrypt.hash(randomBytes(32).toString('hex'), BCRYPT_COST);

const INVALID_LOGIN = 'Invalid username or password';

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}

function isFilledString(value) {
  return typeof value === 'string' && value.length > 0;
}

export const publicAuthRouter = Router();

publicAuthRouter.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body ?? {};
  if (!isFilledString(username) || !isFilledString(password)) {
    res.status(400).json({ error: 'Username and password are required' });
    return;
  }

  const { rows } = await query(
    'SELECT id, username, full_name, role, dietary_pref, password_hash FROM users WHERE username = $1',
    [username],
  );
  const user = rows[0];

  const passwordMatches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordMatches) {
    res.status(401).json({ error: INVALID_LOGIN });
    return;
  }

  await regenerateSession(req);
  req.session.userId = user.id;
  await saveSession(req);

  res.json(toPublicUser(user));
});

export const authRouter = Router();

authRouter.get('/api/auth/me', (req, res) => {
  res.json(req.user);
});

authRouter.post('/api/auth/logout', async (req, res) => {
  await destroySession(req);
  res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions(req.app.locals.secureCookies === true));
  res.status(204).end();
});
