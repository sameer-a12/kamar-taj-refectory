try {
  process.loadEnvFile();
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

function isTestEnv(env) {
  return Boolean(env.VITEST);
}

export function pickDatabaseUrl(env) {
  const underTest = isTestEnv(env);
  const name = underTest ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  const url = env[name];

  if (!url) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }

  if (underTest) {
    let dbName;
    try {
      dbName = new URL(url).pathname.replace(/^\//, '');
    } catch {
      throw new Error('TEST_DATABASE_URL is not a valid URL.');
    }
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run tests: the test database name must end in "_test" (got "${dbName}").`,
      );
    }
  }

  return url;
}

function requireEnv(env, name) {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

const APP_TIME_ZONE = 'Asia/Kolkata';

export const config = {
  port: Number(process.env.PORT) || 4100,
  isTest: isTestEnv(process.env),
  databaseUrl: pickDatabaseUrl(process.env),
  sessionSecret: requireEnv(process.env, 'SESSION_SECRET'),
  appTimeZone: APP_TIME_ZONE,
};
