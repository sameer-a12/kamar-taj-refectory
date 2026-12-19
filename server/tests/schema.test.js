import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { resetDb } from './helpers.js';

beforeEach(resetDb);

afterAll(async () => {
  await pool.end();
});

async function insertUser({ username = 'user1', role = 'student', dietaryPref = 'veg' } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO users (username, full_name, password_hash, role, dietary_pref)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [username, 'Test User', 'not-a-real-hash', role, dietaryPref],
  );
  return rows[0].id;
}

async function insertAdmin() {
  return insertUser({ username: 'admin', role: 'admin', dietaryPref: null });
}

async function insertMeal(createdBy, overrides = {}) {
  const meal = {
    mealDate: '2027-01-10',
    mealType: 'lunch',
    serveStart: '2027-01-10T12:00:00Z',
    serveEnd: '2027-01-10T14:00:00Z',
    cutoffAt: '2027-01-10T09:00:00Z',
    ...overrides,
  };
  const { rows } = await pool.query(
    `INSERT INTO meals (meal_date, meal_type, serve_start, serve_end, cutoff_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [meal.mealDate, meal.mealType, meal.serveStart, meal.serveEnd, meal.cutoffAt, createdBy],
  );
  return rows[0].id;
}

async function insertCheckIn(studentId, mealId, scannedBy) {
  await pool.query(
    'INSERT INTO check_ins (student_id, meal_id, scanned_by) VALUES ($1, $2, $3)',
    [studentId, mealId, scannedBy],
  );
}

async function insertLedgerRow(actorId) {
  const { rows } = await pool.query(
    `INSERT INTO ledger (event_type, actor_id, details)
     VALUES ('meal_created', $1, '{"note":"original"}')
     RETURNING id`,
    [actorId],
  );
  return rows[0].id;
}

describe('tables', () => {
  it('creates the six app tables and the migration history table', async () => {
    const { rows } = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );

    expect(rows.map((row) => row.table_name)).toEqual([
      'check_ins',
      'ledger',
      'meal_choices',
      'meals',
      'pgmigrations',
      'session',
      'users',
    ]);
  });
});

describe('users', () => {
  it('rejects a role that is not student, staff or admin', async () => {
    await expect(insertUser({ role: 'chef' })).rejects.toMatchObject({
      code: '23514',
      constraint: 'users_role_check',
    });
  });

  it('requires a dietary preference for students but not for staff', async () => {
    await expect(insertUser({ dietaryPref: null })).rejects.toMatchObject({
      code: '23514',
      constraint: 'users_student_has_pref_check',
    });

    await expect(
      insertUser({ username: 'staff', role: 'staff', dietaryPref: null }),
    ).resolves.toBeTypeOf('number');
  });
});

describe('meals', () => {
  it('rejects a cutoff after the serving start and a serving end before its start', async () => {
    const adminId = await insertAdmin();

    await expect(
      insertMeal(adminId, { cutoffAt: '2027-01-10T12:30:00Z' }),
    ).rejects.toMatchObject({ code: '23514', constraint: 'meals_cutoff_check' });

    await expect(
      insertMeal(adminId, { serveEnd: '2027-01-10T11:00:00Z' }),
    ).rejects.toMatchObject({ code: '23514', constraint: 'meals_serve_window_check' });
  });

  it('rejects a second meal with the same date and type', async () => {
    const adminId = await insertAdmin();
    await insertMeal(adminId);

    await expect(insertMeal(adminId)).rejects.toMatchObject({
      code: '23505',
      constraint: 'meals_date_type_unique',
    });
  });
});

describe('check_ins', () => {
  it('rejects a second check-in for the same student and meal', async () => {
    const adminId = await insertAdmin();
    const studentId = await insertUser();
    const mealId = await insertMeal(adminId);
    await insertCheckIn(studentId, mealId, adminId);

    await expect(insertCheckIn(studentId, mealId, adminId)).rejects.toMatchObject({
      code: '23505',
      constraint: 'check_ins_student_meal_unique',
    });
  });

  it('rejects a check-in with no student', async () => {
    const adminId = await insertAdmin();
    const mealId = await insertMeal(adminId);

    await expect(insertCheckIn(null, mealId, adminId)).rejects.toMatchObject({
      code: '23502',
      column: 'student_id',
    });
  });
});

describe('ledger', () => {
  it('accepts a new row but refuses to update it', async () => {
    const adminId = await insertAdmin();
    const ledgerId = await insertLedgerRow(adminId);

    await expect(
      pool.query(`UPDATE ledger SET details = '{"note":"changed"}' WHERE id = $1`, [ledgerId]),
    ).rejects.toThrow('ledger is append-only');

    const { rows } = await pool.query('SELECT details FROM ledger WHERE id = $1', [ledgerId]);
    expect(rows[0].details).toEqual({ note: 'original' });
  });

  it('refuses to delete a row', async () => {
    const adminId = await insertAdmin();
    const ledgerId = await insertLedgerRow(adminId);

    await expect(pool.query('DELETE FROM ledger WHERE id = $1', [ledgerId])).rejects.toThrow(
      'ledger is append-only',
    );

    const { rows } = await pool.query('SELECT count(*)::int AS count FROM ledger');
    expect(rows[0].count).toBe(1);
  });
});

describe('resetDb', () => {
  it('empties the app tables but keeps the migration history', async () => {
    await insertAdmin();

    await resetDb();

    const users = await pool.query('SELECT count(*)::int AS count FROM users');
    const history = await pool.query('SELECT count(*)::int AS count FROM pgmigrations');
    expect(users.rows[0].count).toBe(0);
    expect(history.rows[0].count).toBe(4);
  });
});
