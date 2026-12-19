import bcrypt from 'bcrypt';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { seedUsers } from '../scripts/seed.js';
import { resetDb } from './helpers.js';

const PASSWORD = 'seed-test-password';

beforeEach(resetDb);

afterAll(async () => {
  await pool.end();
});

async function loadUsers() {
  const { rows } = await pool.query(
    'SELECT username, role, dietary_pref, password_hash FROM users ORDER BY username',
  );
  return rows;
}

describe('seedUsers', () => {
  it('creates one admin, one staff and five students with dietary preferences', async () => {
    const created = await seedUsers(pool, PASSWORD);
    const users = await loadUsers();
    const withRole = (role) => users.filter((user) => user.role === role);

    expect(created).toHaveLength(7);
    expect(withRole('admin')).toHaveLength(1);
    expect(withRole('staff')).toHaveLength(1);
    expect(withRole('student')).toHaveLength(5);
    expect(withRole('admin')[0].dietary_pref).toBeNull();
    expect(withRole('staff')[0].dietary_pref).toBeNull();
    for (const student of withRole('student')) {
      expect(['veg', 'non_veg']).toContain(student.dietary_pref);
    }
  });

  it('adds no duplicates and changes no passwords when run twice', async () => {
    await seedUsers(pool, PASSWORD);
    const before = await loadUsers();

    const createdAgain = await seedUsers(pool, 'a-different-password');
    const after = await loadUsers();

    expect(createdAgain).toEqual([]);
    expect(after).toEqual(before);
    expect(await bcrypt.compare(PASSWORD, after[0].password_hash)).toBe(true);
  });

  it('stores bcrypt hashes with their own salt, never the plain password', async () => {
    await seedUsers(pool, PASSWORD);
    const users = await loadUsers();
    const hashes = users.map((user) => user.password_hash);

    for (const hash of hashes) {
      expect(hash).toMatch(/^\$2b\$12\$/);
      expect(hash).not.toContain(PASSWORD);
    }
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(await bcrypt.compare(PASSWORD, hashes[0])).toBe(true);
    expect(await bcrypt.compare('wrong-password', hashes[0])).toBe(false);
  });
});
