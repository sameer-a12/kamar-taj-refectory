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
