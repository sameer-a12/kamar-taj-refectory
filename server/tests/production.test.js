import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { createUser, loginAgent, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const HTTPS_PROXY = { 'X-Forwarded-Proto': 'https' };
const NOT_LOGGED_IN = { error: 'Not logged in' };
const BUILT_PAGE = '<!DOCTYPE html><title>Built page</title>';

let studentId;
let clientDir;

beforeEach(async () => {
  await resetDb();
  studentId = await createUser({ username: 'student1', password: PASSWORD });
  clientDir = await mkdtemp(path.join(tmpdir(), 'refectory-client-'));
  await writeFile(path.join(clientDir, 'index.html'), BUILT_PAGE);
  await mkdir(path.join(clientDir, 'api'));
  await writeFile(path.join(clientDir, 'api', 'health'), 'a file, not the API');
  await writeFile(path.join(clientDir, 'api', 'page.html'), 'a file, not the API');
});

afterEach(async () => {
  await rm(clientDir, { recursive: true, force: true });
});

afterAll(async () => {
  await pool.end();
});

function sessionCookie(res) {
  const header = res.headers['set-cookie'] ?? [];
  return header.find((value) => value.startsWith('refectory.sid='));
}

function cookiePair(setCookie) {
  return setCookie.split(';')[0];
}

describe('production mode', () => {
  it('gives a secure session cookie behind an https proxy and accepts it on the next request', async () => {
    const app = createApp({ production: true, clientDir });

    const login = await request(app)
      .post('/api/auth/login')
      .set(HTTPS_PROXY)
      .send({ username: 'student1', password: PASSWORD });
    expect(login.status).toBe(200);
    const cookie = sessionCookie(login);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/;\s*Secure/);
    expect(cookie).toMatch(/;\s*HttpOnly/);
    expect(cookie).toMatch(/;\s*SameSite=Strict/);

    const me = await request(app).get('/api/auth/me').set(HTTPS_PROXY).set('Cookie', cookiePair(cookie));
    expect(me.status).toBe(200);
    expect(me.body.id).toBe(studentId);

    const logout = await request(app)
      .post('/api/auth/logout')
      .set(HTTPS_PROXY)
      .set('Cookie', cookiePair(cookie));
    expect(logout.status).toBe(204);
    const cleared = sessionCookie(logout);
    expect(cleared).toMatch(/^refectory\.sid=;/);
    expect(cleared).toMatch(/;\s*Secure/);

    const after = await request(app).get('/api/auth/me').set(HTTPS_PROXY).set('Cookie', cookiePair(cookie));
    expect(after.status).toBe(401);
  });

  it('keeps the session cookie without Secure outside production', async () => {
    const login = await request(createApp({ production: false, clientDir }))
      .post('/api/auth/login')
      .send({ username: 'student1', password: PASSWORD });

    expect(login.status).toBe(200);
    const cookie = sessionCookie(login);
    expect(cookie).toBeDefined();
    expect(cookie).not.toMatch(/;\s*Secure/i);
  });
});

describe('built pages and API replies', () => {
  it('serves the built pages without no-store, and never serves a file for an /api address', async () => {
    const app = createApp({ clientDir });

    const page = await request(app).get('/');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    expect(page.text).toBe(BUILT_PAGE);
    expect(page.headers['cache-control'] ?? '').not.toMatch(/no-store/);

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', db: 'ok' });
    expect(health.headers['cache-control']).toBe('no-store');

    for (const address of ['/api/page.html', '/API/page.html', '/api/unknown']) {
      const res = await request(app).get(address);
      expect(res.status, address).toBe(401);
      expect(res.headers['content-type'], address).toMatch(/application\/json/);
      expect(res.body, address).toEqual(NOT_LOGGED_IN);
      expect(res.headers['cache-control'], address).toBe('no-store');
    }

    const agent = await loginAgent(app, 'student1', PASSWORD);
    for (const address of ['/api/page.html', '/api/unknown']) {
      const res = await agent.get(address);
      expect(res.status, address).toBe(404);
      expect(res.headers['content-type'], address).toMatch(/application\/json/);
      expect(res.body, address).toEqual({ error: 'Not found' });
      expect(res.headers['cache-control'], address).toBe('no-store');
    }

    const refused = await request(app).post('/api/auth/login').send({ username: 'student1', password: 'wrong' });
    expect(refused.status).toBe(401);
    expect(refused.headers['cache-control']).toBe('no-store');
  });

  it('keeps the API working when the built pages are missing', async () => {
    const app = createApp({ clientDir: path.join(clientDir, 'missing') });

    const page = await request(app).get('/');
    expect(page.status).toBe(404);

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', db: 'ok' });

    const agent = await loginAgent(app, 'student1', PASSWORD);
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.id).toBe(studentId);
  });
});
