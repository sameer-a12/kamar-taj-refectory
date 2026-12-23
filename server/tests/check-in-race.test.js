import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { createQrToken } from '../src/qr.js';
import {
  createChoice,
  createMeal,
  createUser,
  databaseNowMs,
  loginAgent,
  resetDb,
} from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const ALREADY_CHECKED_IN = {
  error: 'This student has already checked in for this meal',
  reason: 'already_checked_in',
};
const SIMULTANEOUS_SCANS = 20;
const WAITING_SCANS = 8;
const LOCK_WAIT_LIMIT_MS = 5000;
const POLL_INTERVAL_MS = 20;

let server;
let staffId;
let studentId;
let mealId;

beforeEach(async () => {
  await resetDb();
  const adminId = await createUser({ username: 'admin', password: PASSWORD, role: 'admin' });
  staffId = await createUser({ username: 'staff', password: PASSWORD, role: 'staff' });
  studentId = await createUser({ username: 'student1', password: PASSWORD });
  mealId = await createMeal({
    createdBy: adminId,
    mealType: 'lunch',
    cutoffInHours: -2,
    startInHours: -1,
    endInHours: 1,
  });
  await createChoice({ studentId, mealId });

  server = createApp().listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

afterAll(async () => {
  await pool.end();
});

async function tokenForStudent() {
  return createQrToken({ studentId, mealId, nowMs: await databaseNowMs() });
}

function windowOf(token) {
  return Number(token.split('.')[2]);
}

async function waitForWaitingCheckIns(expected) {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
  let waiting = 0;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n
       FROM pg_stat_activity
       WHERE datname = current_database()
         AND wait_event_type = 'Lock'
         AND query ILIKE '%INSERT INTO check_ins%'`,
    );
    waiting = rows[0].n;
    if (waiting >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(
    `Expected ${expected} check-in requests to be waiting for a lock, but saw ${waiting} after ${LOCK_WAIT_LIMIT_MS / 1000} s`,
  );
}

async function expectExactlyOneCheckIn(responses, token) {
  const statuses = responses.map((res) => res.status);
  expect(statuses.filter((status) => status === 201).length, 'number of 201 replies').toBe(1);
  expect(statuses.filter((status) => status === 409).length, 'number of 409 replies').toBe(
    responses.length - 1,
  );

  const winner = responses.find((res) => res.status === 201);
  expect(winner.body).toMatchObject({ studentId, mealId });
  for (const res of responses.filter((r) => r.status === 409)) {
    expect(res.body).toEqual(ALREADY_CHECKED_IN);
  }

  const { rows: checkIns } = await pool.query(
    'SELECT id, student_id, meal_id, scanned_by FROM check_ins',
  );
  expect(checkIns).toEqual([
    {
      id: winner.body.checkInId,
      student_id: studentId,
      meal_id: mealId,
      scanned_by: staffId,
    },
  ]);

  const { rows: ledger } = await pool.query(
    'SELECT event_type, actor_id, student_id, meal_id, details FROM ledger',
  );
  expect(ledger).toEqual([
    {
      event_type: 'check_in',
      actor_id: staffId,
      student_id: studentId,
      meal_id: mealId,
      details: { checkInId: winner.body.checkInId, tokenWindow: windowOf(token) },
    },
  ]);
}

describe('POST /api/check-ins under concurrent scans', () => {
  it('checks a student in only once when many scans arrive at the same time', async () => {
    const staff = await loginAgent(server, 'staff', PASSWORD);
    const token = await tokenForStudent();

    const responses = await Promise.all(
      Array.from({ length: SIMULTANEOUS_SCANS }, () =>
        staff.post('/api/check-ins').send({ token }),
      ),
    );

    await expectExactlyOneCheckIn(responses, token);
  });

  it('checks a student in only once when many scans wait inside the database at the same time', async () => {
    const staff = await loginAgent(server, 'staff', PASSWORD);
    const token = await tokenForStudent();

    const lockClient = await pool.connect();
    let lockOpen = false;
    let pending = [];
    try {
      lockOpen = true;
      await lockClient.query('BEGIN');
      await lockClient.query('SELECT id FROM meals WHERE id = $1 FOR UPDATE', [mealId]);

      pending = Array.from({ length: WAITING_SCANS }, () =>
        staff
          .post('/api/check-ins')
          .send({ token })
          .then((res) => res),
      );

      await waitForWaitingCheckIns(WAITING_SCANS);

      await lockClient.query('COMMIT');
      lockOpen = false;

      const responses = await Promise.all(pending);
      await expectExactlyOneCheckIn(responses, token);
    } finally {
      let rollbackError;
      if (lockOpen) {
        try {
          await lockClient.query('ROLLBACK');
        } catch (err) {
          rollbackError = err;
        }
      }
      lockClient.release(rollbackError);
      await Promise.allSettled(pending);
    }
  }, 15000);
});
