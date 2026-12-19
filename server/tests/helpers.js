import { pool } from '../src/db.js';

export async function resetDb() {
  await pool.query(
    'TRUNCATE users, session, meals, meal_choices, check_ins, ledger RESTART IDENTITY',
  );
}
