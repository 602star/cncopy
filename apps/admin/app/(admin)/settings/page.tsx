'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Input, Select, Skeleton, showToast } from '@cncopy/ui';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';

// 设置键（与 packages/db/src/settings.ts 的 SETTINGS_KEYS 对齐；客户端不引入 native 依赖，故此处用字符串常量）。
const K = {
  LOGIN_MAX_ATTEMPTS: 'auth.login_max_attempts',
  LOGIN_LOCKOUT_MINUTES: 'auth.login_lockout_minutes',
  SESSION_TTL_HOURS: 'auth.session_ttl_hours',
  BACKUP_ENABLED: 'backup.enabled',
  BACKUP_INTERVAL_HOURS: 'backup.interval_hours',
  BACKUP_RETENTION_DAYS: 'backup.retention_days',
  ALERT_ENABLED: 'alert.enabled',
  ALERT_WEBHOOK_TYPE: 'alert.webhook_type',
  ALERT_WEBHOOK_URL: 'alert.webhook_url',
  AUDIT_RETENTION_DAYS: 'audit.retention_days',
  SYNC_INTERVAL_HOURS: 'sync.interval_hours',
  SQLITE_SLOW_QUERY_MS: 'observability.sqlite_slow_query_ms',
  DOWNLOAD_EVENT_RETENTION_DAYS: 'observability.download_event_retention_days',
  DOWNLOAD_SESSION_RETENTION_DAYS: 'observability.download_session_retention_days',
};

const BOOL_OPTIONS = [
  { value: 'false', label: '关闭' },
  { value: 'true', label: '开启' },
];

const WEBHOOK_TYPE_OPTIONS = [
  { value: '', label: '未配置' },
  { value: 'dingtalk', label: '钉钉' },
  { value: 'feishu', label: '飞书' },
  { value: 'generic', label: '通用 Webhook' },
];

interface SessionRow {
  id: number;
  sid_hash: string;
  created_at: string | null;
  expires_at: string | null;
  last_seen_at: string | null;
  ip_hash: string | null;
  user_agent: string | null;
  revoked_at: string | null;
  active: boolean;
}

function fmtTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN');
}

function shortHash(h: string): string {
  return h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-6)}` : h;
}

export default function SettingsPage() {
  const [form, setForm] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // 修改密码
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  // 会话管理
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [currentSidHash, setCurrentSidHash] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<{ settings: Record<string, string> }>('/api/settings', { toast: false });
      setForm(data.settings ?? {});
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const data = await apiGet<{ sessions: SessionRow[]; currentSidHash: string | null }>(
        '/api/sessions',
        { toast: false },
      );
      setSessions(data.sessions ?? []);
      setCurrentSidHash(data.currentSidHash ?? null);
    } catch {
      // 错误已 toast。
    }
  }, []);

  useEffect(() => {
    void load();
    void loadSessions();
  }, [load, loadSessions]);

  function setField(key: string, value: string): void {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function saveSettings(): Promise<void> {
    setSaving(true);
    try {
      await apiPut('/api/settings', { settings: form });
      showToast('设置已保存', 'success');
      void load();
    } catch {
      // 错误已 toast。
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(): Promise<void> {
    if (newPw.length < 8) {
      showToast('新密码至少 8 位', 'error');
      return;
    }
    if (newPw !== confirmPw) {
      showToast('两次输入的新密码不一致', 'error');
      return;
    }
    setChangingPw(true);
    try {
      await apiPost('/api/settings/password', { currentPassword: currentPw, newPassword: newPw });
      showToast('密码已修改', 'success');
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
    } catch {
      // 错误已 toast。
    } finally {
      setChangingPw(false);
    }
  }

  async function revokeOne(id: number): Promise<void> {
    setRevokingId(id);
    try {
      await apiPost('/api/sessions', { action: 'revoke', id });
      showToast('会话已撤销', 'success');
      void loadSessions();
    } catch {
      // 错误已 toast。
    } finally {
      setRevokingId(null);
    }
  }

  async function revokeAll(): Promise<void> {
    setRevokingAll(true);
    try {
      await apiPost('/api/sessions', { action: 'revoke_all' });
      showToast('已退出所有其他会话', 'success');
      void loadSessions();
    } catch {
      // 错误已 toast。
    } finally {
      setRevokingAll(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} variant="rect" height="8rem" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="系统设置" description="登录安全 / 告警 / 备份 / 同步与会话管理" />

      {/* 修改密码 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">修改密码</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="当前密码"
            type="password"
            value={currentPw}
            onChange={(e) => setCurrentPw(e.target.value)}
            autoComplete="current-password"
          />
          <Input
            label="新密码（至少 8 位）"
            type="password"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            autoComplete="new-password"
          />
          <Input
            label="确认新密码"
            type="password"
            value={confirmPw}
            onChange={(e) => setConfirmPw(e.target.value)}
            autoComplete="new-password"
          />
        </div>
        <div className="mt-4">
          <Button onClick={changePassword} loading={changingPw}>
            修改密码
          </Button>
        </div>
      </Card>

      {/* 登录安全 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">登录安全</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="连续失败锁定阈值（次）"
            type="number"
            min={1}
            value={form[K.LOGIN_MAX_ATTEMPTS] ?? ''}
            onChange={(e) => setField(K.LOGIN_MAX_ATTEMPTS, e.target.value)}
          />
          <Input
            label="锁定时长（分钟）"
            type="number"
            min={1}
            value={form[K.LOGIN_LOCKOUT_MINUTES] ?? ''}
            onChange={(e) => setField(K.LOGIN_LOCKOUT_MINUTES, e.target.value)}
          />
          <Input
            label="会话有效期（小时）"
            type="number"
            min={1}
            value={form[K.SESSION_TTL_HOURS] ?? ''}
            onChange={(e) => setField(K.SESSION_TTL_HOURS, e.target.value)}
          />
        </div>
      </Card>

      {/* 告警通知 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">告警通知</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="告警通知"
            options={BOOL_OPTIONS}
            value={form[K.ALERT_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.ALERT_ENABLED, e.target.value)}
          />
          <Select
            label="Webhook 类型"
            options={WEBHOOK_TYPE_OPTIONS}
            value={form[K.ALERT_WEBHOOK_TYPE] ?? ''}
            onChange={(e) => setField(K.ALERT_WEBHOOK_TYPE, e.target.value)}
          />
          <Input
            label="Webhook URL（留空保持不变）"
            type="text"
            placeholder="https://…"
            value={form[K.ALERT_WEBHOOK_URL] ?? ''}
            onChange={(e) => setField(K.ALERT_WEBHOOK_URL, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          支持钉钉 / 飞书 / 通用 Webhook；URL 为敏感信息，保存后仅显示为空。
        </p>
      </Card>

      {/* 备份 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">备份</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="定时备份"
            options={BOOL_OPTIONS}
            value={form[K.BACKUP_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.BACKUP_ENABLED, e.target.value)}
          />
          <Input
            label="备份间隔（小时）"
            type="number"
            min={1}
            value={form[K.BACKUP_INTERVAL_HOURS] ?? ''}
            onChange={(e) => setField(K.BACKUP_INTERVAL_HOURS, e.target.value)}
          />
          <Input
            label="快照保留天数"
            type="number"
            min={1}
            value={form[K.BACKUP_RETENTION_DAYS] ?? ''}
            onChange={(e) => setField(K.BACKUP_RETENTION_DAYS, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          由维护任务（maintenance worker）每 5 分钟巡检：开启后按间隔生成 SQLite 在线快照，过期自动快照按保留天数清理；
          手动「立即备份」与导入的快照不受保留天数影响。快照可在「运维」页查看与恢复。
        </p>
      </Card>

      {/* GitHub 同步 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">GitHub 同步</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="自动同步间隔（小时）"
            type="number"
            min={1}
            value={form[K.SYNC_INTERVAL_HOURS] ?? ''}
            onChange={(e) => setField(K.SYNC_INTERVAL_HOURS, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          每个项目的 GitHub Release 元数据自动同步间隔（默认 24 小时）。保存后立即生效，失败项目仍按指数退避重试。
        </p>
      </Card>

      {/* 审计留存 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">审计日志</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="审计日志留存天数"
            type="number"
            min={1}
            value={form[K.AUDIT_RETENTION_DAYS] ?? ''}
            onChange={(e) => setField(K.AUDIT_RETENTION_DAYS, e.target.value)}
          />
        </div>
      </Card>

      {/* 可观测性 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">可观测性与数据留存</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="SQLite 慢查询阈值（毫秒）"
            type="number"
            min={10}
            value={form[K.SQLITE_SLOW_QUERY_MS] ?? '100'}
            onChange={(e) => setField(K.SQLITE_SLOW_QUERY_MS, e.target.value)}
          />
          <Input
            label="下载事件留存天数"
            type="number"
            min={1}
            value={form[K.DOWNLOAD_EVENT_RETENTION_DAYS] ?? '90'}
            onChange={(e) => setField(K.DOWNLOAD_EVENT_RETENTION_DAYS, e.target.value)}
          />
          <Input
            label="下载会话留存天数"
            type="number"
            min={1}
            value={form[K.DOWNLOAD_SESSION_RETENTION_DAYS] ?? '90'}
            onChange={(e) => setField(K.DOWNLOAD_SESSION_RETENTION_DAYS, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          慢查询阈值由 web/admin 后台采样循环读取并热更新（默认 100ms，超过即计入
          cncopy_sqlite_slow_queries_total 并告警）。下载事件/会话的留存由维护任务按天数清理，
          防止大表无限膨胀。
        </p>
      </Card>

      <div>
        <Button onClick={saveSettings} loading={saving}>
          保存设置
        </Button>
      </div>

      {/* 会话管理 */}
      <Card>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--color-foreground)]">在线会话</h2>
          <Button variant="outline" size="sm" onClick={revokeAll} loading={revokingAll}>
            退出所有其他会话
          </Button>
        </div>
        {sessions.length === 0 ? (
          <p className="text-sm text-[var(--color-muted-foreground)]">暂无会话记录。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-muted-foreground)]">
                  <th className="py-2 pr-4 font-medium">会话</th>
                  <th className="py-2 pr-4 font-medium">IP 哈希</th>
                  <th className="py-2 pr-4 font-medium">最近活跃</th>
                  <th className="py-2 pr-4 font-medium">状态</th>
                  <th className="py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="border-b border-[var(--color-border)]">
                    <td className="py-2 pr-4">
                      <div className="font-mono text-xs">{shortHash(s.sid_hash)}</div>
                      {s.sid_hash === currentSidHash && (
                        <span className="text-xs text-[var(--color-primary)]">当前会话</span>
                      )}
                      <div className="max-w-[240px] truncate text-xs text-[var(--color-muted-foreground)]">
                        {s.user_agent ?? '—'}
                      </div>
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs">{s.ip_hash ?? '—'}</td>
                    <td className="py-2 pr-4 text-xs">{fmtTime(s.last_seen_at)}</td>
                    <td className="py-2 pr-4">
                      {s.active ? <Badge variant="success">在线</Badge> : <Badge variant="default">已失效</Badge>}
                    </td>
                    <td className="py-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!s.active || s.sid_hash === currentSidHash || revokingId === s.id}
                        loading={revokingId === s.id}
                        onClick={() => revokeOne(s.id)}
                      >
                        撤销
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
