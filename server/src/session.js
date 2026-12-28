import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { config } from './config.js';
import { pool } from './db.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const SESSION_COOKIE_NAME = 'refectory.sid';

export function sessionCookieOptions(secure) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure,
  };
}

const PgStore = connectPgSimple(session);

const store = new PgStore({
  pool,
  tableName: 'session',
  createTableIfMissing: false,
  pruneSessionInterval: config.isTest ? false : undefined,
});

export function createSessionMiddleware({ secure }) {
  return session({
    name: SESSION_COOKIE_NAME,
    secret: config.sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    cookie: { ...sessionCookieOptions(secure), maxAge: SEVEN_DAYS_MS },
  });
}
