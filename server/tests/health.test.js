import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pickDatabaseUrl } from '../src/config.js';
import { pool } from '../src/db.js';

afterAll(async () => {
  await pool.end();
});

describe('GET /api/health', () => {
  it('returns 200 with db "ok" when the database is reachable', async () => {
    const res = await request(createApp()).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'ok' });
  });
});

describe('test database safety guard', () => {
  it('refuses a test database whose name does not end in _test', () => {
    const devUrl = 'postgres://user:secret@localhost:5432/refectory_dev';
    const testUrl = 'postgres://user:secret@localhost:5432/refectory_test';

    expect(() => pickDatabaseUrl({ VITEST: 'true', TEST_DATABASE_URL: devUrl })).toThrow(
      /must end in "_test"/,
    );
    expect(pickDatabaseUrl({ VITEST: 'true', TEST_DATABASE_URL: testUrl })).toBe(testUrl);
  });
});
