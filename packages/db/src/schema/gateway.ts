import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** 下载网关节点注册表 */
export const gatewayNodes = sqliteTable(
  'gateway_nodes',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    node_id: text('node_id').notNull().unique(),
    name: text('name').notNull(),
    /** 节点公网 IP 或域名 */
    endpoint: text('endpoint').notNull(),
    /** 节点位置标签 (如: beijing, tokyo, frankfurt) */
    region: text('region').notNull().default('default'),
    /** 最大带宽 Mbps */
    max_bandwidth_mbps: real('max_bandwidth_mbps').notNull().default(1000),
    /** 权重 (1-10, 默认 5) */
    weight: integer('weight').notNull().default(5),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    last_heartbeat_at: integer('last_heartbeat_at', { mode: 'timestamp' }),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
    updated_at: integer('updated_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [index('gateway_nodes_enabled_idx').on(table.enabled)],
);

/** 网关节点实时带宽指标 (每 30s 上报) */
export const gatewayMetrics = sqliteTable(
  'gateway_metrics',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    node_id: text('node_id')
      .notNull()
      .references(() => gatewayNodes.node_id),
    /** 当前已发送字节数 */
    bytes_sent: integer('bytes_sent', { mode: 'number' }).notNull().default(0),
    /** 当前回源字节数 */
    bytes_origin: integer('bytes_origin', { mode: 'number' }).notNull().default(0),
    /** 当前活跃连接数 */
    active_connections: integer('active_connections').notNull().default(0),
    /** 缓存命中率 0-1 */
    cache_hit_ratio: real('cache_hit_ratio').notNull().default(0),
    /** 带宽使用率 0-1 (基于 max_bandwidth_mbps) */
    bandwidth_usage: real('bandwidth_usage'),
    /** 磁盘使用率 0-1 */
    disk_usage: real('disk_usage'),
    /** 进程 CPU 占用率 0-100 (NULL=首采未完成或平台不支持) */
    cpu_percent: real('cpu_percent'),
    /** 进程常驻内存字节数 (NULL=平台不支持) */
    memory_bytes: integer('memory_bytes', { mode: 'number' }),
    /** 是否健康 */
    healthy: integer('healthy', { mode: 'boolean' }).notNull().default(true),
    reported_at: integer('reported_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    index('gateway_metrics_node_reported_idx').on(table.node_id, table.reported_at),
    index('gateway_metrics_reported_idx').on(table.reported_at),
  ],
);