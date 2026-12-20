import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

pool.on('error', (err) => {
  console.error('Unexpected database error on an idle connection:', err.message);
});

export function query(text, params) {
  return pool.query(text, params);
}

export async function checkDb() {
  await pool.query('SELECT 1');
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  let result;
  try {
    await client.query('BEGIN');
    result = await fn(client);
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      client.release(rollbackErr);
      throw err;
    }
    client.release();
    throw err;
  }
  client.release();
  return result;
}
