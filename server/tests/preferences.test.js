import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { countRows, createMeal, createUser, loginAgent, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const NOT_LOGGED_IN = { error: 'Not logged in' };
const NO_ACCESS = { error: 'You do not have access to this' };
const BAD_PREF = { error: 'dietaryPref must be veg or non_veg' };

let app;
let adminId;
let studentId;
let otherStudentId;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentId = await createUser({ username: 'student1', password: PASSWORD, dietaryPref: 'veg' });
  otherStudentId = await createUser({ username: 'student2', password: PASSWORD, dietaryPref: 'veg' });
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function storedPref(userId) {
  const { rows } = await pool.query('SELECT dietary_pref FROM users WHERE id = $1', [userId]);
  return rows[0].dietary_pref;
}

describe('PUT /api/me/dietary-pref', () => {
  it('lets a student change their preference and records it in the ledger', async () => {
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const res = await agent.put('/api/me/dietary-pref').send({ dietaryPref: 'non_veg' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: studentId,
      username: 'student1',
      fullName: 'student1',
      role: 'student',
      dietaryPref: 'non_veg',
    });
    expect(await storedPref(studentId)).toBe('non_veg');

    const { rows: ledger } = await pool.query(
      'SELECT event_type, actor_id, student_id, meal_id, details FROM ledger',
    );
    expect(ledger).toEqual([
      {
        event_type: 'preference_updated',
        actor_id: studentId,
        student_id: studentId,
        meal_id: null,
        details: { from: 'veg', to: 'non_veg' },
      },
    ]);
  });

  it('updates choices only for meals whose cutoff has not passed', async () => {
    const openMealId = await createMeal({ createdBy: adminId, mealType: 'lunch' });
    const lockedMealId = await createMeal({
      createdBy: adminId,
      mealType: 'breakfast',
      cutoffInHours: -1,
      startInHours: 1,
      endInHours: 2,
    });
    await pool.query(
      `INSERT INTO meal_choices (student_id, meal_id, opted_in, dietary_pref)
       VALUES ($1, $2, true, 'veg'), ($1, $3, true, 'veg'), ($4, $2, true, 'veg')`,
      [studentId, openMealId, lockedMealId, otherStudentId],
    );
    const agent = await loginAgent(app, 'student1', PASSWORD);

    const res = await agent.put('/api/me/dietary-pref').send({ dietaryPref: 'non_veg' });
    expect(res.status).toBe(200);

    const { rows } = await pool.query(
      'SELECT student_id, meal_id, dietary_pref FROM meal_choices ORDER BY student_id, meal_id',
    );
    expect(rows).toEqual([
      { student_id: studentId, meal_id: openMealId, dietary_pref: 'non_veg' },
      { student_id: studentId, meal_id: lockedMealId, dietary_pref: 'veg' },
      { student_id: otherStudentId, meal_id: openMealId, dietary_pref: 'veg' },
    ]);
  });

  it('refuses bad preferences, logged-out users, staff and admins', async () => {
    const agent = await loginAgent(app, 'student1', PASSWORD);
    for (const body of [{ dietaryPref: 'vegan' }, {}, { dietaryPref: null }]) {
      const res = await agent.put('/api/me/dietary-pref').send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual(BAD_PREF);
    }
    expect(await storedPref(studentId)).toBe('veg');

    const loggedOut = await request(app).put('/api/me/dietary-pref').send({ dietaryPref: 'veg' });
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    for (const username of ['staff', 'admin']) {
      const other = await loginAgent(app, username, PASSWORD);
      const res = await other.put('/api/me/dietary-pref').send({ dietaryPref: 'veg' });
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual(NO_ACCESS);
    }

    expect(await countRows('ledger')).toBe(0);
  });
});
