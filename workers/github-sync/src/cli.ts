import { createDb, createPool, ensureReleaseFts } from '@cncopy/db';
import { scanAndDrain } from './queue';

async function main() {
  const pool = createPool();
  try {
    ensureReleaseFts(pool);
    await scanAndDrain(createDb(pool));
  } finally {
    pool.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
