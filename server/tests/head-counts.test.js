import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { countRows, createMeal, createUser, loginAgent, resetDb } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const NOT_LOGGED_IN = { error: 'Not logged in' };
const NO_ACCESS = { error: 'You do not have access to this' };
const BAD_DATE = { error: 'date must be a real date in the form YYYY-MM-DD' };
const BAD_DATE_QUERIES = [
  'date=2099-02-30',
  'date=abc',
  'date=2099-1-5',
  'date=0000-01-01',
  'date=',
  'date=2099-01-10&date=2099-01-11',
];

let app;
let adminId;
let staffId;
let studentIds;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  staffId = await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentIds = [
    await createUser({ username: 'student1', password: PASSWORD, dietaryPref: 'veg' }),
    await createUser({ username: 'student2', password: PASSWORD, dietaryPref: 'non_veg' }),
    await createUser({ username: 'student3', password: PASSWORD, dietaryPref: 'veg' }),
    await createUser({ username: 'student4', password: PASSWORD, dietaryPref: 'veg' }),
  ];
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function insertMeal({ mealDate, mealType, serveStart, serveEnd, cutoffAt }) {
  const { rows } = await pool.query(
    `INSERT INTO meals (meal_date, meal_type, serve_start, serve_end, cutoff_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [mealDate, mealType, serveStart, serveEnd, cutoffAt, adminId],
  );
  return rows[0].id;
}

async function insertChoice(studentId, mealId, optedIn, dietaryPref) {
  await pool.query(
    `INSERT INTO meal_choices (student_id, meal_id, opted_in, dietary_pref)
     VALUES ($1, $2, $3, $4)`,
    [studentId, mealId, optedIn, dietaryPref],
  );
}

async function insertCheckIn(studentId, mealId) {
  await pool.query(
    'INSERT INTO check_ins (student_id, meal_id, scanned_by) VALUES ($1, $2, $3)',
    [studentId, mealId, staffId],
  );
}

async function todayInAppTimeZone() {
  const { rows } = await pool.query(
    'SELECT (statement_timestamp() AT TIME ZONE $1::text)::date AS today',
    [config.appTimeZone],
  );
  return rows[0].today;
}

describe('GET /api/head-counts', () => {
  it('gives admins the head-count for each meal of a day', async () => {
    const dinnerId = await insertMeal({
      mealDate: '2099-01-10',
      mealType: 'dinner',
      serveStart: '2099-01-10T14:00:00Z',
      serveEnd: '2099-01-10T16:00:00Z',
      cutoffAt: '2099-01-10T10:00:00Z',
    });
    const lunchId = await insertMeal({
      mealDate: '2099-01-10',
      mealType: 'lunch',
      serveStart: '2099-01-10T07:00:00Z',
      serveEnd: '2099-01-10T09:00:00Z',
      cutoffAt: '2020-01-10T03:30:00Z',
    });
    const otherDayId = await insertMeal({
      mealDate: '2099-01-11',
      mealType: 'breakfast',
      serveStart: '2099-01-11T02:00:00Z',
      serveEnd: '2099-01-11T04:00:00Z',
      cutoffAt: '2099-01-10T16:30:00Z',
    });
    const [student1, student2, student3, student4] = studentIds;
    await insertChoice(student1, lunchId, true, 'veg');
    await insertChoice(student2, lunchId, true, 'non_veg');
    await insertChoice(student3, lunchId, false, 'veg');
    await insertChoice(student4, lunchId, true, 'non_veg');
    await insertChoice(student1, otherDayId, true, 'veg');
    await insertCheckIn(student1, lunchId);
    await insertCheckIn(student2, lunchId);
    const admin = await loginAgent(app, 'admin', PASSWORD);

    const res = await admin.get('/api/head-counts?date=2099-01-10');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      date: '2099-01-10',
      meals: [
        {
          id: lunchId,
          mealDate: '2099-01-10',
          mealType: 'lunch',
          serveStart: '2099-01-10T07:00:00.000Z',
          serveEnd: '2099-01-10T09:00:00.000Z',
          cutoffAt: '2020-01-10T03:30:00.000Z',
          cutoffPassed: true,
          optedIn: { total: 3, veg: 1, nonVeg: 2 },
          checkedIn: 2,
        },
        {
          id: dinnerId,
          mealDate: '2099-01-10',
          mealType: 'dinner',
          serveStart: '2099-01-10T14:00:00.000Z',
          serveEnd: '2099-01-10T16:00:00.000Z',
          cutoffAt: '2099-01-10T10:00:00.000Z',
          cutoffPassed: false,
          optedIn: { total: 0, veg: 0, nonVeg: 0 },
          checkedIn: 0,
        },
      ],
    });
    expect(await countRows('ledger')).toBe(0);
  });

  it('uses today in Asia/Kolkata when no date is given', async () => {
    const todayMealId = await createMeal({
      createdBy: adminId,
      cutoffInHours: -1,
      startInHours: 0,
      endInHours: 1,
    });
    await insertMeal({
      mealDate: '2099-01-10',
      mealType: 'dinner',
      serveStart: '2099-01-10T14:00:00Z',
      serveEnd: '2099-01-10T16:00:00Z',
      cutoffAt: '2099-01-10T10:00:00Z',
    });
    const admin = await loginAgent(app, 'admin', PASSWORD);

    const res = await admin.get('/api/head-counts');
    const today = await todayInAppTimeZone();

    expect(res.status).toBe(200);
    expect(res.body.date).toBe(today);
    expect(res.body.meals).toHaveLength(1);
    expect(res.body.meals[0]).toMatchObject({ id: todayMealId, mealDate: today });
  });

  it('refuses bad dates', async () => {
    const admin = await loginAgent(app, 'admin', PASSWORD);

    for (const queryString of BAD_DATE_QUERIES) {
      const res = await admin.get(`/api/head-counts?${queryString}`);
      expect(res.status, queryString).toBe(400);
      expect(res.body, queryString).toEqual(BAD_DATE);
    }
  });

  it('refuses head-counts for logged-out users, students and staff', async () => {
    const loggedOut = await request(app).get('/api/head-counts');
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    for (const username of ['student1', 'staff']) {
      const agent = await loginAgent(app, username, PASSWORD);
      const res = await agent.get('/api/head-counts');
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual(NO_ACCESS);
    }
  });
});
