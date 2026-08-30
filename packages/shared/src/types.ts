/** 健康检查响应体,供 web/admin 的 /api/health 使用。 */
export interface HealthStatus {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
}
