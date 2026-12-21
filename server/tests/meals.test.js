import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { createMeal, createUser, loginAgent, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const NOT_LOGGED_IN = { error: 'Not logged in' };
const NO_ACCESS = { error: 'You do not have access to this' };
const DATE_TIME_HINT = 'must be a date and time with a time zone, e.g. 2099-01-10T12:30:00+05:30';

const LUNCH = {
  mealDate: '2099-01-10',
  mealType: 'lunch',
  serveStart: '2099-01-10T12:30:00+05:30',
  serveEnd: '2099-01-10T14:30:00+05:30',
  cutoffAt: '2099-01-10T09:00:00+05:30',
};

let app;
let adminId;
let studentId;
let otherStudentId;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentId = await createUser({ username: 'student1', password: PASSWORD, dietaryPref: 'veg' });
  otherStudentId = await createUser({
    username: 'student2',
    password: PASSWORD,
    dietaryPref: 'non_veg',
  });
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function countRows(table) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

async function storedMeal(mealId) {
  const { rows } = await pool.query(
    'SELECT id, meal_date, meal_type, serve_start, serve_end, cutoff_at FROM meals WHERE id = $1',
    [mealId],
  );
  const row = rows[0];
  return {
    id: row.id,
    mealDate: row.meal_date,
    mealType: row.meal_type,
    serveStart: row.serve_start.toISOString(),
    serveEnd: row.serve_end.toISOString(),
    cutoffAt: row.cutoff_at.toISOString(),
  };
}

describe('POST /api/meals', () => {
  it('lets an admin create a meal and records it in the ledger', async () => {
    const agent = await loginAgent(app, 'admin', PASSWORD);

    const res = await agent.post('/api/meals').send(LUNCH);

    const saved = {
      mealDate: '2099-01-10',
      mealType: 'lunch',
      serveStart: '2099-01-10T07:00:00.000Z',
      serveEnd: '2099-01-10T09:00:00.000Z',
      cutoffAt: '2099-01-10T03:30:00.000Z',
    };
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(Number), ...saved });
    const mealId = res.body.id;

    expect(await storedMeal(mealId)).toEqual({ id: mealId, ...saved });
    const { rows: meals } = await pool.query('SELECT created_by FROM meals');
    expect(meals).toEqual([{ created_by: adminId }]);

    const { rows: ledger } = await pool.query(
      'SELECT event_type, actor_id, student_id, meal_id, details FROM ledger',
    );
    expect(ledger).toEqual([
      {
        event_type: 'meal_created',
        actor_id: adminId,
        student_id: null,
        meal_id: mealId,
        details: saved,
      },
    ]);
  });

  it('refuses meal creation for logged-out users, students and staff', async () => {
    const loggedOut = await request(app).post('/api/meals').send(LUNCH);
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    for (const username of ['student1', 'staff']) {
      const agent = await loginAgent(app, username, PASSWORD);
      const res = await agent.post('/api/meals').send(LUNCH);
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual(NO_ACCESS);
    }

    expect(await countRows('meals')).toBe(0);
    expect(await countRows('ledger')).toBe(0);
  });

  it('refuses bad meal input with 400 and writes nothing', async () => {
    const agent = await loginAgent(app, 'admin', PASSWORD);

    const cases = [
      {
        label: 'empty body',
        body: {},
        error: 'mealDate must be a real date in the form YYYY-MM-DD',
      },
      {
        label: 'missing serveEnd',
        body: { ...LUNCH, serveEnd: undefined },
        error: `serveEnd ${DATE_TIME_HINT}`,
      },
      {
        label: 'mealDate as a number',
        body: { ...LUNCH, mealDate: 20990110 },
        error: 'mealDate must be a real date in the form YYYY-MM-DD',
      },
      {
        label: 'impossible date',
        body: { ...LUNCH, mealDate: '2027-02-30' },
        error: 'mealDate must be a real date in the form YYYY-MM-DD',
      },
      {
        label: 'wrong meal type',
        body: { ...LUNCH, mealType: 'brunch' },
        error: 'mealType must be breakfast, lunch or dinner',
      },
      {
        label: 'time without a zone',
        body: { ...LUNCH, serveStart: '2099-01-10T12:30:00' },
        error: `serveStart ${DATE_TIME_HINT}`,
      },
      {
        label: 'end not after start',
        body: { ...LUNCH, serveEnd: LUNCH.serveStart },
        error: 'serveEnd must be after serveStart',
      },
      {
        label: 'cutoff not before start',
        body: { ...LUNCH, cutoffAt: LUNCH.serveStart },
        error: 'cutoffAt must be before serveStart',
      },
      {
        label: 'mealDate not the Asia/Kolkata date of serveStart',
        body: {
          ...LUNCH,
          serveStart: '2099-01-10T23:30:00Z',
          serveEnd: '2099-01-11T00:30:00Z',
          cutoffAt: '2099-01-10T20:00:00Z',
        },
        error: 'mealDate must be the date of serveStart in Asia/Kolkata time',
      },
      {
        label: 'cutoff in the past',
        body: {
          mealDate: '2020-01-10',
          mealType: 'lunch',
          serveStart: '2020-01-10T12:30:00+05:30',
          serveEnd: '2020-01-10T14:30:00+05:30',
          cutoffAt: '2020-01-10T09:00:00+05:30',
        },
        error: 'cutoffAt must be in the future',
      },
    ];

    for (const { label, body, error } of cases) {
      const res = await agent.post('/api/meals').send(body);
      expect(res.status, label).toBe(400);
      expect(res.body, label).toEqual({ error });
    }

    expect(await countRows('meals')).toBe(0);
    expect(await countRows('ledger')).toBe(0);
  });

  it('refuses a second meal of the same type on the same date with 409', async () => {
    const agent = await loginAgent(app, 'admin', PASSWORD);

    const first = await agent.post('/api/meals').send(LUNCH);
    expect(first.status).toBe(201);

    const second = await agent.post('/api/meals').send(LUNCH);
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: 'A lunch already exists for 2099-01-10' });

    expect(await countRows('meals')).toBe(1);
    expect(await countRows('ledger')).toBe(1);
  });
});

describe('GET /api/meals', () => {
  it("lists upcoming meals in order with the student's own choices and cutoff state", async () => {
    const dinner = await createMeal({
      createdBy: adminId,
      mealType: 'dinner',
      cutoffInHours: 3,
      startInHours: 5,
      endInHours: 6,
    });
    const lockedBreakfast = await createMeal({
      createdBy: adminId,
      mealType: 'breakfast',
      cutoffInHours: -1,
      startInHours: 1,
      endInHours: 4,
    });
    const lunch = await createMeal({ createdBy: adminId, mealType: 'lunch' });
    await createMeal({
      createdBy: adminId,
      mealType: 'dinner',
      cutoffInHours: -32,
      startInHours: -30,
      endInHours: -29,
    });

    await pool.query(
      `INSERT INTO meal_choices (student_id, meal_id, opted_in, dietary_pref)
       VALUES ($1, $2, true, 'veg'), ($1, $3, false, 'veg'), ($4, $5, true, 'non_veg')`,
      [studentId, dinner, lockedBreakfast, otherStudentId, lunch],
    );

    const agent = await loginAgent(app, 'student1', PASSWORD);
    const res = await agent.get('/api/meals');

    expect(res.status).toBe(200);
    expect(Math.abs(Date.parse(res.body.serverNow) - Date.now())).toBeLessThan(5000);
    expect(res.body.meals).toEqual([
      { ...(await storedMeal(lockedBreakfast)), cutoffPassed: true, optedIn: false },
      { ...(await storedMeal(lunch)), cutoffPassed: false, optedIn: false },
      { ...(await storedMeal(dinner)), cutoffPassed: false, optedIn: true },
    ]);
  });

  it('refuses the meal list for logged-out users, staff and admins', async () => {
    const loggedOut = await request(app).get('/api/meals');
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    for (const username of ['staff', 'admin']) {
      const agent = await loginAgent(app, username, PASSWORD);
      const res = await agent.get('/api/meals');
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual(NO_ACCESS);
    }
  });
});
