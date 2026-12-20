import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { BCRYPT_COST } from '../src/auth.js';
import { pool } from '../src/db.js';
import { DUMMY_HASH } from '../src/routes/auth.js';
import { createUser, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const INVALID_LOGIN = { error: 'Invalid username or password' };
const NOT_LOGGED_IN = { error: 'Not logged in' };

let studentId;

beforeEach(async () => {
  await resetDb();
  studentId = await createUser({ username: 'student1', password: PASSWORD, dietaryPref: 'veg' });
});

afterAll(async () => {
  await pool.end();
});

function sessionCookie(res) {
  const header = res.headers['set-cookie'] ?? [];
  return header.find((value) => value.startsWith('refectory.sid='));
}

async function loginAs(agent, username = 'student1', password = PASSWORD) {
  return agent.post('/api/auth/login').send({ username, password });
}

async function countSessions() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM session');
  return rows[0].n;
}

describe('POST /api/auth/login', () => {
  it('returns the user without the password hash and sets an HttpOnly, SameSite=Strict cookie', async () => {
    const res = await loginAs(request.agent(createApp()));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: studentId,
      username: 'student1',
      fullName: 'student1',
      role: 'student',
      dietaryPref: 'veg',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);

    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/;\s*HttpOnly/);
    expect(cookie).toMatch(/;\s*SameSite=Strict/);
  });

  it('stores the session in the database with the user id', async () => {
    await loginAs(request.agent(createApp()));

    const { rows } = await pool.query('SELECT sess, expire FROM session');
    expect(rows).toHaveLength(1);
    expect(rows[0].sess.userId).toBe(studentId);
    expect(rows[0].expire.getTime()).toBeGreaterThan(Date.now());
  });

  it('gives the same 401 message for a wrong password and an unknown username', async () => {
    const app = createApp();

    const wrongPassword = await loginAs(request(app), 'student1', 'not-the-password');
    const unknownUser = await loginAs(request(app), 'nobody', PASSWORD);

    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body).toEqual(INVALID_LOGIN);
    expect(unknownUser.status).toBe(401);
    expect(unknownUser.body).toEqual(INVALID_LOGIN);
    expect(sessionCookie(wrongPassword)).toBeUndefined();
    expect(sessionCookie(unknownUser)).toBeUndefined();
    expect(await countSessions()).toBe(0);
  });

  it('returns 400 when the username or password is missing, empty or not a string', async () => {
    const app = createApp();
    const badBodies = [
      {},
      { username: 'student1' },
      { password: PASSWORD },
      { username: '', password: PASSWORD },
      { username: 'student1', password: '' },
      { username: 123, password: PASSWORD },
      { username: 'student1', password: ['a', 'b'] },
    ];

    for (const body of badBodies) {
      const res = await request(app).post('/api/auth/login').send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: 'Username and password are required' });
    }

    const noBody = await request(app).post('/api/auth/login');
    expect(noBody.status).toBe(400);
    expect(noBody.body).toEqual({ error: 'Username and password are required' });
  });

  it('gives a new session cookie on a second login and keeps only one session row', async () => {
    const agent = request.agent(createApp());

    const first = await loginAs(agent);
    const second = await loginAs(agent);
    const firstCookie = sessionCookie(first).split(';')[0];
    const secondCookie = sessionCookie(second).split(';')[0];

    expect(second.status).toBe(200);
    expect(secondCookie).not.toBe(firstCookie);
    expect(await countSessions()).toBe(1);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the logged-in user, and 401 without a login', async () => {
    const app = createApp();

    const loggedOut = await request(app).get('/api/auth/me');
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    const agent = request.agent(app);
    const login = await loginAs(agent);
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toEqual(login.body);
  });

  it('returns 401 and deletes the session when the user no longer exists', async () => {
    const agent = request.agent(createApp());
    await loginAs(agent);
    expect(await countSessions()).toBe(1);

    await pool.query('DELETE FROM users WHERE id = $1', [studentId]);
    const me = await agent.get('/api/auth/me');

    expect(me.status).toBe(401);
    expect(me.body).toEqual(NOT_LOGGED_IN);
    expect(await countSessions()).toBe(0);
  });
});

describe('POST /api/auth/logout', () => {
  it('deletes the session so the old cookie no longer works', async () => {
    const app = createApp();
    const agent = request.agent(app);
    const login = await loginAs(agent);
    const oldCookie = sessionCookie(login).split(';')[0];

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    expect(sessionCookie(logout)).toMatch(/^refectory\.sid=;/);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(401);
    expect(me.body).toEqual(NOT_LOGGED_IN);
    expect(await countSessions()).toBe(0);

    const replay = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(replay.status).toBe(401);
    expect(replay.body).toEqual(NOT_LOGGED_IN);
  });
});

describe('session cookie checks', () => {
  it('returns 401 for a made-up or tampered session cookie', async () => {
    const app = createApp();
    const login = await loginAs(request.agent(app));
    const realValue = sessionCookie(login).split(';')[0];
    const lastChar = realValue.at(-1);
    const tampered = realValue.slice(0, -1) + (lastChar === 'A' ? 'B' : 'A');

    for (const cookie of ['refectory.sid=made-up-value', 'refectory.sid=s%3Afake.signature', tampered]) {
      const res = await request(app).get('/api/auth/me').set('Cookie', cookie);
      expect(res.status, cookie).toBe(401);
      expect(res.body).toEqual(NOT_LOGGED_IN);
    }
  });

  it('requires a login for every non-public /api path, but health stays public', async () => {
    const app = createApp();

    const unknownGet = await request(app).get('/api/does-not-exist');
    const unknownPost = await request(app).post('/api/meals').send({});
    const health = await request(app).get('/api/health');

    expect(unknownGet.status).toBe(401);
    expect(unknownGet.body).toEqual(NOT_LOGGED_IN);
    expect(unknownPost.status).toBe(401);
    expect(unknownPost.body).toEqual(NOT_LOGGED_IN);
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', db: 'ok' });
  });
});

describe('dummy hash for unknown usernames', () => {
  it('uses the same bcrypt cost as real passwords', () => {
    expect(BCRYPT_COST).toBe(12);
    expect(DUMMY_HASH).toMatch(/^\$2b\$12\$/);
    expect(bcrypt.getRounds(DUMMY_HASH)).toBe(BCRYPT_COST);
  });
});
