import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { startEmbeddedMaintenance } from './embedded-maintenance';

describe('startEmbeddedMaintenance', () => {
  it('runs initial cycle, avoids overlapping runs, and is idempotent per process', async () => {
    let calls = 0;
    const stop1 = startEmbeddedMaintenance({
      initialDelayMs: 10,
      intervalMs: 25,
      runCycle: async () => {
        calls += 1;
        await delay(15);
      },
    });
    const stop2 = startEmbeddedMaintenance({
      initialDelayMs: 1,
      intervalMs: 5,
      runCycle: async () => {
        calls += 100;
      },
    });
    assert.equal(stop1, stop2, 'second call must return the existing handle');

    await delay(55);
    stop1();
    const afterStop = calls;
    assert.ok(afterStop >= 1 && afterStop < 100, `unexpected call count: ${afterStop}`);

    await delay(40);
    assert.equal(calls, afterStop, 'must not run after stop()');
  });
});
