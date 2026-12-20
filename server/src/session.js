import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { config } from './config.js';
import { pool } from './db.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const SESSION_COOKIE_NAME = 'refectory.sid';

export const SESSION_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'strict',
  secure: false,
};

const PgStore = connectPgSimple(session);

const store = new PgStore({
  pool,
  tableName: 'session',
  createTableIfMissing: false,
  pruneSessionInterval: config.isTest ? false : undefined,
});

export const sessionMiddleware = session({
  name: SESSION_COOKIE_NAME,
  secret: config.sessionSecret,
  store,
  resave: false,
  saveUninitialized: false,
  cookie: { ...SESSION_COOKIE_OPTIONS, maxAge: SEVEN_DAYS_MS },
});
