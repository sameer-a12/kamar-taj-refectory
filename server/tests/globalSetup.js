import { pickDatabaseUrl } from '../src/config.js';
import { migrate } from '../scripts/migrate.js';

export default async function setup() {
  const testDatabaseUrl = pickDatabaseUrl({ ...process.env, VITEST: 'true' });
  await migrate(testDatabaseUrl, 'up', () => {});
}
