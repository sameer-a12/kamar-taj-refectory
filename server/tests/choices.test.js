import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { countRows, createMeal, createUser, loginAgent, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const NOT_LOGGED_IN = { error: 'Not logged in' };
const NO_ACCESS = { error: 'You do not have access to this' };
const LOCKED = { error: 'Choices for this meal are locked (the cutoff has passed)' };

let app;
let adminId;
let studentId;
let nonVegStudentId;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentId = await createUser({ username: 'student1', password: PASSWORD, dietaryPref: 'veg' });
  nonVegStudentId = await createUser({
    username: 'student2',
    password: PASSWORD,
    dietaryPref: 'non_veg',
  });
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function choiceRows() {
  const { rows } = await pool.query(
    `SELECT student_id, meal_id, opted_in, dietary_pref, updated_at
     FROM meal_choices ORDER BY student_id, meal_id`,
  );
  return rows;
}

async function ledgerRows() {
  const { rows } = await pool.query(
    'SELECT event_type, actor_id, student_id, meal_id, details FROM ledger ORDER BY id',
  );
  return rows;
}

async function waitForLockWait() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database()
         AND wait_event_type = 'Lock'
         AND query ILIKE '%FOR UPDATE%'`,
    );
    if (rows[0].n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The choice request never waited for the student row lock');
}

describe('PUT /api/meals/:mealId/choice', () => {
  it('lets a student opt in before the cutoff and records it in the ledger', async () => {
    const mealId = await createMeal({ createdBy: adminId });
    const agent = await loginAgent(app, 'student2', PASSWORD);

    const res = await agent.put(`/api/meals/${mealId}/choice`).send({ optedIn: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mealId, optedIn: true, dietaryPref: 'non_veg' });

    expect(await choiceRows()).toEqual([
      {
        student_id: nonVegStudentId,
        meal_id: mealId,
        opted_in: true,
        dietary_pref: 'non_veg',
        updated_at: expect.any(Date),
      },
    ]);
    expect(await ledgerRows()).toEqual([
      {
        event_type: 'choice_updated',
        actor_id: nonVegStudentId,
        student_id: nonVegStudentId,
        meal_id: mealId,
        details: { optedIn: true, dietaryPref: 'non_veg' },
      },
    ]);
  });

  it('lets a student change their choice and records every request', async () => {
    const mealId = await createMeal({ createdBy: adminId });
    const agent = await loginAgent(app, 'student1', PASSWORD);

    for (const optedIn of [true, true, false]) {
      const res = await agent.put(`/api/meals/${mealId}/choice`).send({ optedIn });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ mealId, optedIn, dietaryPref: 'veg' });
    }

    expect(await choiceRows()).toEqual([
      {
        student_id: studentId,
        meal_id: mealId,
        opted_in: false,
        dietary_pref: 'veg',
        updated_at: expect.any(Date),
      },
    ]);
    const ledger = await ledgerRows();
    expect(ledger.map((row) => row.details)).toEqual([
      { optedIn: true, dietaryPref: 'veg' },
      { optedIn: true, dietaryPref: 'veg' },
      { optedIn: false, dietaryPref: 'veg' },
    ]);
    for (const row of ledger) {
      expect(row).toMatchObject({
        event_type: 'choice_updated',
        actor_id: studentId,
        student_id: studentId,
        meal_id: mealId,
      });
    }
  });

  it('refuses choice changes after the cutoff, even through the API', async () => {
    const lockedMealId = await createMeal({
      createdBy: adminId,
      cutoffInHours: -1,
      startInHours: 1,
      endInHours: 2,
    });
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const optIn = await agent.put(`/api/meals/${lockedMealId}/choice`).send({ optedIn: true });
    expect(optIn.status).toBe(409);
    expect(optIn.body).toEqual(LOCKED);
    expect(await countRows('meal_choices')).toBe(0);
    expect(await countRows('ledger')).toBe(0);

    await pool.query(
      `INSERT INTO meal_choices (student_id, meal_id, opted_in, dietary_pref)
       VALUES ($1, $2, true, 'veg')`,
      [studentId, lockedMealId],
    );
    const before = await choiceRows();

    const optOut = await agent.put(`/api/meals/${lockedMealId}/choice`).send({ optedIn: false });
    expect(optOut.status).toBe(409);
    expect(optOut.body).toEqual(LOCKED);
    expect(await choiceRows()).toEqual(before);
    expect(before[0].opted_in).toBe(true);
    expect(await countRows('ledger')).toBe(0);
  });

  it('refuses unknown meals and bad input', async () => {
    const mealId = await createMeal({ createdBy: adminId });
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const unknown = await agent.put('/api/meals/999/choice').send({ optedIn: true });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: 'Meal not found' });

    for (const badId of ['abc', '0', '-1', '2147483648']) {
      const res = await agent.put(`/api/meals/${badId}/choice`).send({ optedIn: true });
      expect(res.status, badId).toBe(400);
      expect(res.body, badId).toEqual({ error: 'mealId must be a positive whole number' });
    }

    for (const body of [{ optedIn: 'true' }, {}]) {
      const res = await agent.put(`/api/meals/${mealId}/choice`).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: 'optedIn must be true or false' });
    }

    expect(await countRows('meal_choices')).toBe(0);
    expect(await countRows('ledger')).toBe(0);
  });

  it('refuses choices for logged-out users, staff and admins', async () => {
    const mealId = await createMeal({ createdBy: adminId });

    const loggedOut = await request(app).put(`/api/meals/${mealId}/choice`).send({ optedIn: true });
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    for (const username of ['staff', 'admin']) {
      const agent = await loginAgent(app, username, PASSWORD);
      const res = await agent.put(`/api/meals/${mealId}/choice`).send({ optedIn: true });
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual(NO_ACCESS);
    }

    expect(await countRows('meal_choices')).toBe(0);
    expect(await countRows('ledger')).toBe(0);
  });

  it('waits for the student row lock and uses the newest preference', async () => {
    const mealId = await createMeal({ createdBy: adminId });
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const locker = await pool.connect();
    let open = false;
    try {
      await locker.query('BEGIN');
      open = true;
      await locker.query("UPDATE users SET dietary_pref = 'non_veg' WHERE id = $1", [studentId]);

      const pending = agent
        .put(`/api/meals/${mealId}/choice`)
        .send({ optedIn: true })
        .then((res) => res);

      await waitForLockWait();

      await locker.query('COMMIT');
      open = false;

      const res = await pending;
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ mealId, optedIn: true, dietaryPref: 'non_veg' });

      const rows = await choiceRows();
      expect(rows).toHaveLength(1);
      expect(rows[0].dietary_pref).toBe('non_veg');
    } finally {
      if (open) {
        await locker.query('ROLLBACK');
      }
      locker.release();
    }
  });
});
