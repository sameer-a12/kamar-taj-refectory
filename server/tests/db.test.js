import { afterAll, beforeEach, expect, it } from 'vitest';
import { pool, withTransaction } from '../src/db.js';
import { resetDb } from './helpers.js';

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await pool.end();
});

it('withTransaction rolls back on error, re-throws the same error and releases the client', async () => {
  const failure = new Error('something went wrong');

  await expect(
    withTransaction(async (client) => {
      await client.query(
        `INSERT INTO users (username, full_name, password_hash, role, dietary_pref)
         VALUES ('ghost', 'Ghost', 'not-a-real-hash', 'student', 'veg')`,
      );
      throw failure;
    }),
  ).rejects.toBe(failure);

  expect(pool.totalCount).toBeGreaterThan(0);
  expect(pool.idleCount).toBe(pool.totalCount);

  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  expect(rows[0].n).toBe(0);
});
