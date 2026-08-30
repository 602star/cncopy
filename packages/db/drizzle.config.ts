import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { resolveDbFile } from './src/client';

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/schema/index.ts',
  out: './migrations',
  dbCredentials: { url: resolveDbFile() },
});
