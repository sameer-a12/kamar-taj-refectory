import bcrypt from 'bcrypt';
import { pool } from '../src/db.js';
import { BCRYPT_COST } from '../src/auth.js';

const SEED_USERS = [
  { username: 'admin', fullName: 'Hostel Admin', role: 'admin', dietaryPref: null },
  { username: 'staff', fullName: 'Mess Staff', role: 'staff', dietaryPref: null },
  { username: 'student1', fullName: 'Student One', role: 'student', dietaryPref: 'veg' },
  { username: 'student2', fullName: 'Student Two', role: 'student', dietaryPref: 'non_veg' },
  { username: 'student3', fullName: 'Student Three', role: 'student', dietaryPref: 'veg' },
  { username: 'student4', fullName: 'Student Four', role: 'student', dietaryPref: 'non_veg' },
  { username: 'student5', fullName: 'Student Five', role: 'student', dietaryPref: 'veg' },
];

export async function seedUsers(db, password) {
  const hashes = await Promise.all(SEED_USERS.map(() => bcrypt.hash(password, BCRYPT_COST)));

  const params = [];
  const valueRows = SEED_USERS.map((user, i) => {
    params.push(user.username, user.fullName, hashes[i], user.role, user.dietaryPref);
    const n = i * 5;
    return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5})`;
  });

  const { rows } = await db.query(
    `INSERT INTO users (username, full_name, password_hash, role, dietary_pref)
     VALUES ${valueRows.join(', ')}
     ON CONFLICT (username) DO NOTHING
     RETURNING username`,
    params,
  );

  return rows.map((row) => row.username);
}

if (import.meta.main) {
  const password = process.env.SEED_PASSWORD;
  if (!password) {
    console.error('SEED_PASSWORD is not set. Add it to .env.');
    process.exit(1);
  }
  try {
    const created = await seedUsers(pool, password);
    const existing = SEED_USERS.length - created.length;
    console.log(`Seed done: ${created.length} users created, ${existing} already existed.`);
  } catch (err) {
    console.error(`Seed failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
