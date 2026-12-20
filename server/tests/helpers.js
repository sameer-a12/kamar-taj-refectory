import bcrypt from 'bcrypt';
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
