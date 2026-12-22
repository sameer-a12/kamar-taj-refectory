import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { tokenExpiresAtMs, verifyQrToken, windowFor } from '../src/qr.js';
import { countRows, createMeal, createUser, loginAgent, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';

let app;
let adminId;
let studentId;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentId = await createUser({ username: 'student1', password: PASSWORD });
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function databaseNowMs() {
  const { rows } = await pool.query('SELECT statement_timestamp() AS now');
  return rows[0].now.getTime();
}

describe('GET /api/meals/:mealId/qr-token', () => {
  it('gives a student a token for their own id and the meal, valid until expiresAt', async () => {
    const mealId = await createMeal({ createdBy: adminId });
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const before = await databaseNowMs();
    const res = await agent.get(`/api/meals/${mealId}/qr-token`);
    const after = await databaseNowMs();

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['expiresAt', 'token']);

    const window = Number(res.body.token.split('.')[2]);
    expect(window).toBeGreaterThanOrEqual(windowFor(before));
    expect(window).toBeLessThanOrEqual(windowFor(after));

    const expiresAtMs = tokenExpiresAtMs(window);
    expect(res.body.expiresAt).toBe(new Date(expiresAtMs).toISOString());
    expect(expiresAtMs).toBe((window + 2) * 30000);

    expect(verifyQrToken(res.body.token, expiresAtMs - 1)).toEqual({
      ok: true,
      studentId,
      mealId,
      window,
    });
    expect(verifyQrToken(res.body.token, expiresAtMs)).toEqual({ ok: false, reason: 'expired' });
    expect(await countRows('ledger')).toBe(0);
  });

  it('refuses unknown meals and bad meal ids', async () => {
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const unknown = await agent.get('/api/meals/999/qr-token');
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: 'Meal not found' });

    for (const badId of ['abc', '0', '-1', '2147483648']) {
      const res = await agent.get(`/api/meals/${badId}/qr-token`);
      expect(res.status, badId).toBe(400);
      expect(res.body, badId).toEqual({ error: 'mealId must be a positive whole number' });
    }
  });

  it('refuses tokens for logged-out users, staff and admins', async () => {
    const mealId = await createMeal({ createdBy: adminId });

    const loggedOut = await request(app).get(`/api/meals/${mealId}/qr-token`);
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual({ error: 'Not logged in' });

    for (const username of ['staff', 'admin']) {
      const agent = await loginAgent(app, username, PASSWORD);
      const res = await agent.get(`/api/meals/${mealId}/qr-token`);
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual({ error: 'You do not have access to this' });
    }
  });
});
