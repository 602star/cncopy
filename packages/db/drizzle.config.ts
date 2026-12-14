import 'dotenv/config';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { defineConfig } from 'drizzle-kit';
import { resolveDbFile } from './src/client';

// drizzle-kit opens SQLite directly, before createConnection can create its directory.
const file = resolveDbFile();
if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/schema/index.ts',
  out: './migrations',
  dbCredentials: { url: file },
});
