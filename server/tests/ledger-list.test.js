import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { createUser, loginAgent, resetDb } from './helpers.js';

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
let studentId;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({
    username: 'admin',
    password: PASSWORD,
    role: 'admin',
    fullName: 'Admin User',
  });
  staffId = await createUser({
    username: 'staff',
    password: PASSWORD,
    role: 'staff',
    fullName: 'Staff User',
  });
  studentId = await createUser({
    username: 'student1',
    password: PASSWORD,
    fullName: 'Student One',
    dietaryPref: 'veg',
  });
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function insertLunch() {
  const { rows } = await pool.query(
    `INSERT INTO meals (meal_date, meal_type, serve_start, serve_end, cutoff_at, created_by)
     VALUES ('2099-01-10', 'lunch', '2099-01-10T07:00:00Z', '2099-01-10T09:00:00Z',
             '2099-01-10T03:30:00Z', $1)
     RETURNING id`,
    [adminId],
  );
  return rows[0].id;
}

async function insertLedgerRow({
  eventType,
  actorId,
  studentId: rowStudentId = null,
  mealId = null,
  details,
  createdAt,
}) {
  const { rows } = await pool.query(
    `INSERT INTO ledger (event_type, actor_id, student_id, meal_id, details, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [eventType, actorId, rowStudentId, mealId, JSON.stringify(details), createdAt],
  );
  return rows[0].id;
}

async function todayInAppTimeZone() {
  const { rows } = await pool.query(
    'SELECT (statement_timestamp() AT TIME ZONE $1::text)::date AS today',
    [config.appTimeZone],
  );
  return rows[0].today;
}

describe('GET /api/ledger', () => {
  it("lists a day's ledger rows newest first with names and meal details", async () => {
    const lunchId = await insertLunch();
    const mealDetails = {
      mealDate: '2099-01-10',
      mealType: 'lunch',
      serveStart: '2099-01-10T07:00:00.000Z',
      serveEnd: '2099-01-10T09:00:00.000Z',
      cutoffAt: '2099-01-10T03:30:00.000Z',
    };
    const mealCreatedId = await insertLedgerRow({
      eventType: 'meal_created',
      actorId: adminId,
      mealId: lunchId,
      details: mealDetails,
      createdAt: '2099-01-10T03:00:00Z',
    });
    const choiceId = await insertLedgerRow({
      eventType: 'choice_updated',
      actorId: studentId,
      studentId,
      mealId: lunchId,
      details: { optedIn: true, dietaryPref: 'veg' },
      createdAt: '2099-01-10T05:00:00Z',
    });
    const checkInId = await insertLedgerRow({
      eventType: 'check_in',
      actorId: staffId,
      studentId,
      mealId: lunchId,
      details: { checkInId: 1, tokenWindow: 4071916800 },
      createdAt: '2099-01-10T07:15:00Z',
    });
    const preferenceId = await insertLedgerRow({
      eventType: 'preference_updated',
      actorId: studentId,
      studentId,
      details: { from: 'veg', to: 'non_veg' },
      createdAt: '2099-01-10T04:00:00Z',
    });
    const dayStartId = await insertLedgerRow({
      eventType: 'preference_updated',
      actorId: studentId,
      studentId,
      details: { from: 'non_veg', to: 'veg' },
      createdAt: '2099-01-09T18:30:00Z',
    });
    await insertLedgerRow({
      eventType: 'preference_updated',
      actorId: studentId,
      studentId,
      details: { from: 'veg', to: 'veg' },
      createdAt: '2099-01-10T18:30:00Z',
    });
    await insertLedgerRow({
      eventType: 'preference_updated',
      actorId: studentId,
      studentId,
      details: { from: 'veg', to: 'non_veg' },
      createdAt: '2099-01-09T18:29:59.999Z',
    });
    const admin = await loginAgent(app, 'admin', PASSWORD);

    const res = await admin.get('/api/ledger?date=2099-01-10');

    const student = { studentId, studentName: 'Student One' };
    const noStudent = { studentId: null, studentName: null };
    const lunch = { mealId: lunchId, mealDate: '2099-01-10', mealType: 'lunch' };
    const noMeal = { mealId: null, mealDate: null, mealType: null };
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      date: '2099-01-10',
      entries: [
        {
          id: dayStartId,
          eventType: 'preference_updated',
          createdAt: '2099-01-09T18:30:00.000Z',
          actorId: studentId,
          actorName: 'Student One',
          ...student,
          ...noMeal,
          details: { from: 'non_veg', to: 'veg' },
        },
        {
          id: preferenceId,
          eventType: 'preference_updated',
          createdAt: '2099-01-10T04:00:00.000Z',
          actorId: studentId,
          actorName: 'Student One',
          ...student,
          ...noMeal,
          details: { from: 'veg', to: 'non_veg' },
        },
        {
          id: checkInId,
          eventType: 'check_in',
          createdAt: '2099-01-10T07:15:00.000Z',
          actorId: staffId,
          actorName: 'Staff User',
          ...student,
          ...lunch,
          details: { checkInId: 1, tokenWindow: 4071916800 },
        },
        {
          id: choiceId,
          eventType: 'choice_updated',
          createdAt: '2099-01-10T05:00:00.000Z',
          actorId: studentId,
          actorName: 'Student One',
          ...student,
          ...lunch,
          details: { optedIn: true, dietaryPref: 'veg' },
        },
        {
          id: mealCreatedId,
          eventType: 'meal_created',
          createdAt: '2099-01-10T03:00:00.000Z',
          actorId: adminId,
          actorName: 'Admin User',
          ...noStudent,
          ...lunch,
          details: mealDetails,
        },
      ],
    });
  });

  it("lists today's rows when no date is given and refuses bad dates", async () => {
    const student = await loginAgent(app, 'student1', PASSWORD);
    const changed = await student.put('/api/me/dietary-pref').send({ dietaryPref: 'non_veg' });
    expect(changed.status).toBe(200);
    const { rows } = await pool.query('SELECT id, created_at FROM ledger');
    expect(rows).toHaveLength(1);
    const admin = await loginAgent(app, 'admin', PASSWORD);

    const res = await admin.get('/api/ledger');
    const today = await todayInAppTimeZone();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      date: today,
      entries: [
        {
          id: rows[0].id,
          eventType: 'preference_updated',
          createdAt: rows[0].created_at.toISOString(),
          actorId: studentId,
          actorName: 'Student One',
          studentId,
          studentName: 'Student One',
          mealId: null,
          mealDate: null,
          mealType: null,
          details: { from: 'veg', to: 'non_veg' },
        },
      ],
    });

    for (const queryString of BAD_DATE_QUERIES) {
      const bad = await admin.get(`/api/ledger?${queryString}`);
      expect(bad.status, queryString).toBe(400);
      expect(bad.body, queryString).toEqual(BAD_DATE);
    }
  });

  it('refuses the ledger for logged-out users, students and staff', async () => {
    const loggedOut = await request(app).get('/api/ledger');
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    for (const username of ['student1', 'staff']) {
      const agent = await loginAgent(app, username, PASSWORD);
      const res = await agent.get('/api/ledger');
      expect(res.status, username).toBe(403);
      expect(res.body, username).toEqual(NO_ACCESS);
    }
  });
});
