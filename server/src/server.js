import { config } from './config.js';
import { checkDb } from './db.js';
import { createApp } from './app.js';

try {
  await checkDb();
} catch (err) {
  console.error(`Cannot connect to the database: ${err.message}`);
  process.exit(1);
}

createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
});
