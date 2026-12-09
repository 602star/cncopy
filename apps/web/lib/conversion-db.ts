import { createConnection, createDb } from '@cncopy/db';

const state = globalThis as unknown as {
  __cncopyConversionConnection?: ReturnType<typeof createConnection>;
};
/** 统计使用同一个本地控制库的独立连接，写锁等待最多 50ms，不拖住领取与跳转。 */
export function getConversionDb() {
  if (!state.__cncopyConversionConnection) {
    const connection = createConnection();
    connection.pragma('busy_timeout = 50');
    state.__cncopyConversionConnection = connection;
  }
  return createDb(state.__cncopyConversionConnection);
}
