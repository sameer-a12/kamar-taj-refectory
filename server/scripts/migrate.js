import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import { config } from '../src/config.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));

export async function migrate(databaseUrl, direction, log = console.log) {
  return runner({
    databaseUrl,
    dir: migrationsDir,
    migrationsTable: 'pgmigrations',
    migrationLoaderStrategies: [{ extensions: ['.sql'], loader: 'sql' }],
    direction,
    count: direction === 'up' ? Infinity : 1,
    checkOrder: true,
    log,
  });
}

if (import.meta.main) {
  const direction = process.argv[2];
  if (direction !== 'up' && direction !== 'down') {
    console.error('Usage: node scripts/migrate.js up|down');
    process.exit(1);
  }
  try {
    await migrate(config.databaseUrl, direction);
  } catch (err) {
    console.error(`Migration failed: ${err.message}`);
    process.exit(1);
  }
}
