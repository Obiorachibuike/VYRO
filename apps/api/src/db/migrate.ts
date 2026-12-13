/**
 * Explicit migration entry point: `npm run db:migrate`.
 *
 * Migrations never run automatically on request paths or at startup, so a
 * deploy cannot silently mutate a production schema. The DATABASE_URL is
 * supplied by the deployment environment and never logged.
 */
import { loadConfig } from '../config.js';
import { runMigrations, countMigrationFiles } from './client.js';

const config = loadConfig();
if (!config.DATABASE_URL) {
  process.stderr.write('DATABASE_URL is required to run migrations.\n');
  process.exit(1);
}

const files = await countMigrationFiles();
process.stdout.write(`Applying migrations from ${files} file(s)…\n`);
await runMigrations(config.DATABASE_URL);
process.stdout.write('Migrations applied.\n');
process.exit(0);
