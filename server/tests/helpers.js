import bcrypt from 'bcrypt';
import request from 'supertest';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';

const TEST_BCRYPT_COST = 4;

export async function resetDb() {
  await pool.query(
    'TRUNCATE users, session, meals, meal_choices, check_ins, ledger RESTART IDENTITY',
  );
}

export async function createUser({
  username,
  password,
  role = 'student',
  dietaryPref = role === 'student' ? 'veg' : null,
  fullName = username,
}) {
  const passwordHash = await bcrypt.hash(password, TEST_BCRYPT_COST);
  const { rows } = await pool.query(
    `INSERT INTO users (username, full_name, password_hash, role, dietary_pref)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [username, fullName, passwordHash, role, dietaryPref],
  );
  return rows[0].id;
}

export async function createMeal({
  createdBy,
  mealType = 'lunch',
  cutoffInHours = 1,
  startInHours = 2,
  endInHours = 3,
}) {
  const { rows } = await pool.query(
    `WITH times AS (
       SELECT now() + $3::float8 * interval '1 hour' AS cutoff_at,
              now() + $4::float8 * interval '1 hour' AS serve_start,
              now() + $5::float8 * interval '1 hour' AS serve_end
     )
     INSERT INTO meals (meal_date, meal_type, serve_start, serve_end, cutoff_at, created_by)
     SELECT (serve_start AT TIME ZONE $6::text)::date, $2, serve_start, serve_end, cutoff_at, $1
     FROM times
     RETURNING id`,
    [createdBy, mealType, cutoffInHours, startInHours, endInHours, config.appTimeZone],
  );
  return rows[0].id;
}

export async function createChoice({ studentId, mealId, optedIn = true, dietaryPref = 'veg' }) {
  await pool.query(
    `INSERT INTO meal_choices (student_id, meal_id, opted_in, dietary_pref)
     VALUES ($1, $2, $3, $4)`,
    [studentId, mealId, optedIn, dietaryPref],
  );
}

export async function databaseNowMs() {
  const { rows } = await pool.query('SELECT statement_timestamp() AS now');
  return rows[0].now.getTime();
}

export async function countRows(table) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

export async function loginAgent(app, username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  if (res.status !== 200) {
    throw new Error(`Login as ${username} failed with status ${res.status}`);
  }
  return agent;
}
