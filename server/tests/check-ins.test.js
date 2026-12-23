import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { QR_WINDOW_SECONDS, createQrToken } from '../src/qr.js';
import {
  countRows,
  createChoice,
  createMeal,
  createUser,
  databaseNowMs,
  loginAgent,
  resetDb,
} from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const WINDOW_MS = QR_WINDOW_SECONDS * 1000;
const NOT_LOGGED_IN = { error: 'Not logged in' };
const NO_ACCESS = { error: 'You do not have access to this' };
const INVALID = { error: 'This QR code is not valid', reason: 'invalid' };
const EXPIRED = { error: 'This QR code has expired', reason: 'expired' };
const NOT_SERVING = { error: 'This meal is not being served now', reason: 'not_serving' };
const NOT_OPTED_IN = {
  error: 'This student did not opt in to this meal',
  reason: 'not_opted_in',
};
const ALREADY_CHECKED_IN = {
  error: 'This student has already checked in for this meal',
  reason: 'already_checked_in',
};

let app;
let adminId;
let staffId;
let studentId;
let otherStudentId;
let mealId;

beforeEach(async () => {
  await resetDb();
  adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  staffId = await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentId = await createUser({
    username: 'student1',
    password: PASSWORD,
    fullName: 'Student One',
    dietaryPref: 'veg',
  });
  otherStudentId = await createUser({
    username: 'student2',
    password: PASSWORD,
    fullName: 'Student Two',
    dietaryPref: 'veg',
  });
  mealId = await createMeal({
    createdBy: adminId,
    mealType: 'lunch',
    cutoffInHours: -2,
    startInHours: -1,
    endInHours: 1,
  });
  app = createApp();
});

afterAll(async () => {
  await pool.end();
});

async function tokenFor(forStudentId, forMealId, offsetMs = 0) {
  const nowMs = await databaseNowMs();
  return createQrToken({ studentId: forStudentId, mealId: forMealId, nowMs: nowMs + offsetMs });
}

function windowOf(token) {
  return Number(token.split('.')[2]);
}

async function checkInRows() {
  const { rows } = await pool.query(
    'SELECT id, student_id, meal_id, scanned_by, checked_in_at FROM check_ins ORDER BY id',
  );
  return rows;
}

async function ledgerRows() {
  const { rows } = await pool.query(
    'SELECT event_type, actor_id, student_id, meal_id, details FROM ledger ORDER BY id',
  );
  return rows;
}

async function expectNothingWritten() {
  expect(await countRows('check_ins')).toBe(0);
  expect(await countRows('ledger')).toBe(0);
}

describe('POST /api/check-ins', () => {
  it('checks in an opted-in student during serving and records it in the ledger', async () => {
    await createChoice({ studentId, mealId, dietaryPref: 'non_veg' });
    await createChoice({ studentId: otherStudentId, mealId });
    const staff = await loginAgent(app, 'staff', PASSWORD);

    const token = await tokenFor(studentId, mealId);
    const before = await databaseNowMs();
    const res = await staff.post('/api/check-ins').send({ token });
    const after = await databaseNowMs();

    expect(res.status).toBe(201);
    const rows = await checkInRows();
    expect(rows).toEqual([
      {
        id: expect.any(Number),
        student_id: studentId,
        meal_id: mealId,
        scanned_by: staffId,
        checked_in_at: expect.any(Date),
      },
    ]);
    const [row] = rows;
    expect(row.checked_in_at.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.checked_in_at.getTime()).toBeLessThanOrEqual(after);
    expect(res.body).toEqual({
      checkInId: row.id,
      studentId,
      studentName: 'Student One',
      mealId,
      dietaryPref: 'non_veg',
      checkedInAt: row.checked_in_at.toISOString(),
    });
    expect(await ledgerRows()).toEqual([
      {
        event_type: 'check_in',
        actor_id: staffId,
        student_id: studentId,
        meal_id: mealId,
        details: { checkInId: row.id, tokenWindow: windowOf(token) },
      },
    ]);

    const admin = await loginAgent(app, 'admin', PASSWORD);
    const otherToken = await tokenFor(otherStudentId, mealId);
    const second = await admin.post('/api/check-ins').send({ token: otherToken });

    expect(second.status).toBe(201);
    const allRows = await checkInRows();
    expect(allRows).toHaveLength(2);
    expect(allRows[1]).toMatchObject({
      student_id: otherStudentId,
      meal_id: mealId,
      scanned_by: adminId,
    });
    expect(second.body).toEqual({
      checkInId: allRows[1].id,
      studentId: otherStudentId,
      studentName: 'Student Two',
      mealId,
      dietaryPref: 'veg',
      checkedInAt: allRows[1].checked_in_at.toISOString(),
    });
    const ledger = await ledgerRows();
    expect(ledger).toHaveLength(2);
    expect(ledger[1]).toEqual({
      event_type: 'check_in',
      actor_id: adminId,
      student_id: otherStudentId,
      meal_id: mealId,
      details: { checkInId: allRows[1].id, tokenWindow: windowOf(otherToken) },
    });
  });

  it('refuses a second scan as already checked in', async () => {
    await createChoice({ studentId, mealId });
    const staff = await loginAgent(app, 'staff', PASSWORD);
    const token = await tokenFor(studentId, mealId);

    const first = await staff.post('/api/check-ins').send({ token });
    expect(first.status).toBe(201);

    const again = await staff.post('/api/check-ins').send({ token });
    expect(again.status).toBe(409);
    expect(again.body).toEqual(ALREADY_CHECKED_IN);

    const expired = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, mealId, -2 * WINDOW_MS) });
    expect(expired.status).toBe(400);
    expect(expired.body).toEqual(EXPIRED);

    await pool.query(
      `UPDATE meals SET serve_end = statement_timestamp() - interval '30 minutes' WHERE id = $1`,
      [mealId],
    );
    const ended = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, mealId) });
    expect(ended.status).toBe(409);
    expect(ended.body).toEqual(NOT_SERVING);

    expect(await countRows('check_ins')).toBe(1);
    expect(await countRows('ledger')).toBe(1);
  });

  it('refuses invalid and expired codes', async () => {
    await createChoice({ studentId, mealId });
    const staff = await loginAgent(app, 'staff', PASSWORD);

    const realToken = await tokenFor(studentId, mealId);
    const parts = realToken.split('.');
    const signature = parts[3];
    const changedFirst = signature[0] === 'A' ? 'B' : 'A';
    const tampered = [...parts.slice(0, 3), changedFirst + signature.slice(1)].join('.');
    expect(tampered).not.toBe(realToken);

    const cases = [
      ['garbage', { token: 'hello' }],
      ['tampered signature', { token: tampered }],
      ['future window', { token: await tokenFor(studentId, mealId, 2 * WINDOW_MS) }],
      ['missing token', {}],
      ['number token', { token: 12345 }],
      ['unknown meal', { token: await tokenFor(studentId, 999) }],
    ];
    for (const [label, body] of cases) {
      const res = await staff.post('/api/check-ins').send(body);
      expect(res.status, label).toBe(400);
      expect(res.body, label).toEqual(INVALID);
    }

    const noBody = await staff.post('/api/check-ins');
    expect(noBody.status).toBe(400);
    expect(noBody.body).toEqual(INVALID);

    const expired = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, mealId, -2 * WINDOW_MS) });
    expect(expired.status).toBe(400);
    expect(expired.body).toEqual(EXPIRED);

    await expectNothingWritten();
  });

  it('refuses a validly signed code for a user who is not a student', async () => {
    await createChoice({ studentId: staffId, mealId });
    const admin = await loginAgent(app, 'admin', PASSWORD);

    const staffToken = await admin
      .post('/api/check-ins')
      .send({ token: await tokenFor(staffId, mealId) });
    expect(staffToken.status).toBe(400);
    expect(staffToken.body).toEqual(INVALID);

    const missingUser = await admin
      .post('/api/check-ins')
      .send({ token: await tokenFor(999, mealId) });
    expect(missingUser.status).toBe(400);
    expect(missingUser.body).toEqual(INVALID);

    await expectNothingWritten();
  });

  it('refuses a student who did not opt in', async () => {
    const staff = await loginAgent(app, 'staff', PASSWORD);

    const noChoice = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, mealId) });
    expect(noChoice.status).toBe(409);
    expect(noChoice.body).toEqual(NOT_OPTED_IN);

    await createChoice({ studentId, mealId, optedIn: false });
    const optedOut = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, mealId) });
    expect(optedOut.status).toBe(409);
    expect(optedOut.body).toEqual(NOT_OPTED_IN);

    await expectNothingWritten();
  });

  it('refuses scans outside the serving window', async () => {
    const upcomingId = await createMeal({
      createdBy: adminId,
      mealType: 'breakfast',
      cutoffInHours: -1,
      startInHours: 1,
      endInHours: 2,
    });
    const endedId = await createMeal({
      createdBy: adminId,
      mealType: 'dinner',
      cutoffInHours: -3,
      startInHours: -2,
      endInHours: -1,
    });
    await createChoice({ studentId, mealId: upcomingId });
    await createChoice({ studentId, mealId: endedId });
    const staff = await loginAgent(app, 'staff', PASSWORD);

    const upcoming = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, upcomingId) });
    expect(upcoming.status).toBe(409);
    expect(upcoming.body).toEqual(NOT_SERVING);

    const ended = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(studentId, endedId) });
    expect(ended.status).toBe(409);
    expect(ended.body).toEqual(NOT_SERVING);

    const endedNotOptedIn = await staff
      .post('/api/check-ins')
      .send({ token: await tokenFor(otherStudentId, endedId) });
    expect(endedNotOptedIn.status).toBe(409);
    expect(endedNotOptedIn.body).toEqual(NOT_SERVING);

    await expectNothingWritten();
  });

  it('refuses check-ins from logged-out users and students', async () => {
    await createChoice({ studentId, mealId });
    const token = await tokenFor(studentId, mealId);

    const loggedOut = await request(app).post('/api/check-ins').send({ token });
    expect(loggedOut.status).toBe(401);
    expect(loggedOut.body).toEqual(NOT_LOGGED_IN);

    const student = await loginAgent(app, 'student1', PASSWORD);
    const asStudent = await student.post('/api/check-ins').send({ token });
    expect(asStudent.status).toBe(403);
    expect(asStudent.body).toEqual(NO_ACCESS);

    await expectNothingWritten();
  });
});
