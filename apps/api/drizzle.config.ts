import { defineConfig } from 'drizzle-kit';

// Schema and migrations live in source control. `drizzle-kit generate` never
// touches a database; `drizzle-kit migrate` is the only command that does.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
