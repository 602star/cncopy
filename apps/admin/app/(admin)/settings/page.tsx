'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Checkbox, Input, Pagination, Select, Skeleton, showToast } from '@cncopy/ui';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';

// 设置键（与 packages/db/src/settings.ts 的 SETTINGS_KEYS 对齐；客户端不引入 native 依赖，故此处用字符串常量）。
const K = {
  LOGIN_MAX_ATTEMPTS: 'auth.login_max_attempts',
  LOGIN_LOCKOUT_MINUTES: 'auth.login_lockout_minutes',
  SESSION_TTL_HOURS: 'auth.session_ttl_hours',
  ADMIN_HOST_ALLOWLIST_ENABLED: 'auth.admin_host_allowlist_enabled',
  ADMIN_HOST_ALLOWLIST: 'auth.admin_host_allowlist',
  WEB_DEMO_SITE_ENABLED: 'web.demo_site_enabled',
  FULL_BACKUP_ENABLED: 'backup.full_enabled',
  FULL_BACKUP_INTERVAL_HOURS: 'backup.full_interval_hours',
  BACKUP_ENABLED: 'backup.enabled',
  BACKUP_INTERVAL_HOURS: 'backup.interval_hours',
  BACKUP_RETENTION_DAYS: 'backup.retention_days',
  ALERT_ENABLED: 'alert.enabled',
  ALERT_WEBHOOK_TYPE: 'alert.webhook_type',
  ALERT_WEBHOOK_URL: 'alert.webhook_url',
  ALERT_WEBHOOK_MIN_SEVERITY: 'alert.webhook_min_severity',
  MEMBER_UPDATES: 'member.updates',
  DAILY_HOUR:'report.daily_hour',
  MEMBER_MAIL: 'member.mail',
  DIRECTORY_DOMAINS: 'directory.domains',
  ALERT_EMAIL_ENABLED: 'alert.email_enabled',
  ALERT_EMAIL_SMTP_HOST: 'alert.email_smtp_host',
  ALERT_EMAIL_SMTP_PORT: 'alert.email_smtp_port',
  ALERT_EMAIL_SMTP_SECURE: 'alert.email_smtp_secure',
  ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED: 'alert.email_tls_reject_unauthorized',
  ALERT_EMAIL_USER: 'alert.email_user',
  ALERT_EMAIL_PASS: 'alert.email_pass',
  ALERT_EMAIL_FROM: 'alert.email_from',
  ALERT_EMAIL_TO: 'alert.email_to',
  ALERT_EMAIL_MIN_SEVERITY: 'alert.email_min_severity',
  ALERT_BARK_ENABLED: 'alert.bark_enabled',
  ALERT_BARK_SERVER: 'alert.bark_server',
  ALERT_BARK_KEY: 'alert.bark_key',
  ALERT_BARK_GROUP: 'alert.bark_group',
  ALERT_BARK_MIN_SEVERITY: 'alert.bark_min_severity',
  AUDIT_RETENTION_DAYS: 'audit.retention_days',
  SYNC_INTERVAL_HOURS: 'sync.interval_hours',
  SQLITE_SLOW_QUERY_MS: 'observability.sqlite_slow_query_ms',
  OBSERVABILITY_SAMPLE_INTERVAL_MINUTES: 'observability.sample_interval_minutes',
  OBSERVABILITY_RETENTION_DAYS: 'observability.retention_days',
  OBSERVABILITY_DEFAULT_PROCESS: 'observability.default_process',
  DOWNLOAD_EVENT_RETENTION_DAYS: 'observability.download_event_retention_days',
  DOWNLOAD_SESSION_RETENTION_DAYS: 'observability.download_session_retention_days',
  PAGE_VIEW_RETENTION_DAYS: 'observability.page_view_retention_days',
  FREE_DIRECT_ENABLED: 'free_direct.enabled',
  FREE_DIRECT_WINDOW_DAYS: 'free_direct.window_days',
  FREE_DIRECT_MAX_USES: 'free_direct.max_uses',
  FREE_DIRECT_IP_MAX_USES: 'free_direct.ip_max_uses',
  FREE_DIRECT_SCOPE: 'free_direct.scope',
  FREE_DIRECT_MAX_FILE_MB: 'free_direct.max_file_mb',
  FREE_DIRECT_TURNSTILE_ENABLED: 'free_direct.turnstile_enabled',
  FREE_DIRECT_TURNSTILE_SITE_KEY: 'free_direct.turnstile_site_key',
  FREE_DIRECT_TURNSTILE_SECRET_KEY: 'free_direct.turnstile_secret_key',
  SEO_INDEXNOW_KEY: 'seo.indexnow_key',
  SYNC_GITHUB_TOKEN_PUBLIC: 'sync.github_token_public',
  AI_OPENAI_API_KEY: 'ai.openai_api_key',
  AI_OPENAI_BASE_URL: 'ai.openai_base_url',
  AI_OPENAI_MODEL: 'ai.openai_model',
  UPLOAD_MAX_MB: 'upload.max_mb',
  BACKUP_IMPORT_MAX_MB: 'backup.import_max_mb',
  UPDATE_CHANNEL: 'update.channel',
  UPDATE_KEEP_RELEASES: 'update.keep_releases',
  ADMIN_WEB_ORIGIN: 'admin.web_origin',
};

const FREE_DIRECT_SCOPE_OPTIONS = [
  { value: 'global', label: '多站全局共享（默认）' },
  { value: 'site', label: '单站独立计算' },
];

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

const SEVERITY_OPTIONS = [
  { value: 'warning', label: '警告及以上' },
  { value: 'critical', label: '仅严重告警' },
];

const CHANNEL_LABELS: Record<string, string> = {
  webhook: 'Webhook',
  email: '邮件',
  bark: 'Bark',
};

function labelList(channels: string[]): string {
  return channels.map((c) => CHANNEL_LABELS[c] ?? c).join('、');
}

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
  const [sessionPage, setSessionPage] = useState(1);
  const SESSION_PAGE_SIZE = 10;

  // 通知测试发送
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    delivered: string[];
    skipped: string[];
    failed: string[];
  } | null>(null);

  const [bindingCount, setBindingCount] = useState(0);
  const [loginEnabled, setLoginEnabled] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet<{ bound: number; settings: Record<string, string> }>('/api/settings', { toast: false });
      setBindingCount(data.bound);
      setLoginEnabled(data.settings[K.MEMBER_MAIL] === 'true');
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

type SettingsTab = 'general' | 'security' | 'alerts' | 'distribution' | 'monitoring';

const SETTINGS_TABS: Array<{ key: SettingsTab; label: string }> = [
  { key: 'general', label: '常规与备份' },
  { key: 'security', label: '安全与会话' },
  { key: 'alerts', label: '告警与通知' },
  { key: 'distribution', label: '免费直链' },
  { key: 'monitoring', label: '监控与集成' },
];

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');

  useEffect(() => {
    const syncFromUrl = () => {
      const hash = window.location.hash;
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (
        tabParam === 'general' ||
        tabParam === 'security' ||
        tabParam === 'alerts' ||
        tabParam === 'distribution' ||
        tabParam === 'monitoring'
      ) {
        setActiveTab(tabParam);
      } else if (hash === '#observability-settings' || hash === '#integrations-settings') {
        setActiveTab('monitoring');
      }
    };
    syncFromUrl();
    window.addEventListener('hashchange', syncFromUrl);
    return () => window.removeEventListener('hashchange', syncFromUrl);
  }, []);

  useEffect(() => {
    void load();
    void loadSessions();
  }, [load, loadSessions]);

  function setField(key: string, value: string): void {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function saveSettings(): Promise<void> {
    const disablingLogin = form[K.MEMBER_MAIL] !== 'true' ||
      !form[K.ALERT_EMAIL_SMTP_HOST]?.trim() || !form[K.ALERT_EMAIL_FROM]?.trim();
    if (loginEnabled && bindingCount > 0 && disablingLogin &&
      !confirm(`当前有 ${bindingCount} 个绑码账号，关闭邮箱登录后将无法重新登录并使用已绑定的码。确认关闭？`)) return;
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

  async function sendTest(): Promise<void> {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiPost<{ delivered: string[]; skipped: string[]; failed: string[] }>(
        '/api/alerts/test',
      );
      setTestResult(res);
      if (res.failed.length > 0) {
        showToast(`部分渠道发送失败：${labelList(res.failed)}`, 'error');
      } else if (res.delivered.length === 0) {
        showToast('未发送任何通知', 'error');
      } else {
        showToast('测试通知已发送', 'success');
      }
    } catch {
      // 错误已 toast。
    } finally {
      setTesting(false);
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

  const totalSessionPages = Math.max(1, Math.ceil(sessions.length / SESSION_PAGE_SIZE));
  const sessionPageClamped = Math.min(sessionPage, totalSessionPages);
  const pagedSessions = sessions.slice(
    (sessionPageClamped - 1) * SESSION_PAGE_SIZE,
    sessionPageClamped * SESSION_PAGE_SIZE,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="系统设置"
        description="按功能分组管理系统参数、登录安全、告警通知、备份同步与集成配置"
        actions={
          <Button onClick={saveSettings} loading={saving}>
            保存设置
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {SETTINGS_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === t.key
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-foreground)] shadow-sm'
                : 'border border-[var(--color-border)] bg-[var(--color-card-background)] text-[var(--color-foreground)] hover:bg-[var(--color-border)]/60'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 安全与会话：修改密码 + 登录安全 */}
      {activeTab === 'security' && (
      <>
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
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Select
            label="后台 Host 白名单校验"
            options={BOOL_OPTIONS}
            value={form[K.ADMIN_HOST_ALLOWLIST_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.ADMIN_HOST_ALLOWLIST_ENABLED, e.target.value)}
          />
          <div className="sm:col-span-2">
            <Input
              label="允许访问后台的域名或 IP（逗号分隔）"
              type="text"
              placeholder="例如 admin.example.com, 192.168.1.10"
              value={form[K.ADMIN_HOST_ALLOWLIST] ?? ''}
              onChange={(e) => setField(K.ADMIN_HOST_ALLOWLIST, e.target.value)}
            />
          </div>
        </div>
        <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
          新部署默认关闭，允许任意域名或 IP 访问后台。开启后仅放行上述白名单、本机地址（localhost / 127.0.0.1）及环境变量 ADMIN_HOST，其余 Host 一律返回 404。
        </p>
        <div id="demo-site" className="mt-4 grid scroll-mt-24 gap-4 sm:grid-cols-3">
          <Select
            label="Web 示范测试站"
            options={BOOL_OPTIONS}
            value={form[K.WEB_DEMO_SITE_ENABLED] ?? 'true'}
            onChange={(e) => setField(K.WEB_DEMO_SITE_ENABLED, e.target.value)}
          />
        </div>
        <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
          开启时，若尚未上线任何正式站点，访问 Web 端将展示内置示范网站用于测试；上线任意正式站点后自动切换为严格域名匹配。
        </p>
      </Card>
      </>
      )}

      {/* 告警通知 */}
      {activeTab === 'alerts' && (
      <Card>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--color-foreground)]">告警通知</h2>
          <Button variant="outline" size="sm" onClick={sendTest} loading={testing}>
            测试发送
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="告警通知"
            options={BOOL_OPTIONS}
            value={form[K.ALERT_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.ALERT_ENABLED, e.target.value)}
          />
        </div>
        <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
          总开关关闭时不发送任何通知；开启后按下方各渠道独立配置并发推送。
        </p>

        {/* Webhook */}
        <h3 className="mt-6 mb-3 text-sm font-semibold text-[var(--color-foreground)]">Webhook</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Webhook 类型"
            options={WEBHOOK_TYPE_OPTIONS}
            value={form[K.ALERT_WEBHOOK_TYPE] ?? ''}
            onChange={(e) => setField(K.ALERT_WEBHOOK_TYPE, e.target.value)}
          />
          <Select
            label="最低触发级别"
            options={SEVERITY_OPTIONS}
            value={form[K.ALERT_WEBHOOK_MIN_SEVERITY] ?? 'warning'}
            onChange={(e) => setField(K.ALERT_WEBHOOK_MIN_SEVERITY, e.target.value)}
          />
          <Input
            label="Webhook URL（留空保持不变）"
            type="text"
            placeholder="https://…"
            value={form[K.ALERT_WEBHOOK_URL] ?? ''}
            onChange={(e) => setField(K.ALERT_WEBHOOK_URL, e.target.value)}
          />
        </div>

        {/* 邮件 */}
        <h3 className="mt-6 mb-3 text-sm font-semibold text-[var(--color-foreground)]">邮件通知与搜索总览</h3>
        <p className="mb-4 text-xs text-[var(--color-muted-foreground)]">前台与告警共用下方 SMTP，开关独立。启用前请配置发件人、TLS 和 Web 的 TICKET_SIGNING_SECRET。各站账号独立，搜索目录只列出指定的公开站点。</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="前台邮箱登录"
            options={BOOL_OPTIONS}
            value={form[K.MEMBER_MAIL] ?? 'false'}
            onChange={(e) => setField(K.MEMBER_MAIL, e.target.value)}
          />
          <Select
            label="版本提醒"
            options={[{ label: '跟随邮箱登录', value: 'follow' }, ...BOOL_OPTIONS]}
            value={form[K.MEMBER_UPDATES] ?? 'follow'}
            onChange={(e) => setField(K.MEMBER_UPDATES, e.target.value)}
          />
          <Input label="搜索总览收录的主域名（逗号分隔）" placeholder="留空仅展示本站" value={form[K.DIRECTORY_DOMAINS] ?? ''} onChange={e => setField(K.DIRECTORY_DOMAINS, e.target.value)} />
          <Select
            label="管理员告警邮件"
            options={BOOL_OPTIONS}
            value={form[K.ALERT_EMAIL_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.ALERT_EMAIL_ENABLED, e.target.value)}
          />
          <Select label="运营日报（北京时间，发至管理员告警邮箱）" options={[{label:'关闭',value:'off'},...Array.from({length:24},(_,i)=>({label:i+' 时后发送昨日汇总',value:String(i)}))]} value={form[K.DAILY_HOUR]??'off'} onChange={e=>setField(K.DAILY_HOUR,e.target.value)}/>
          <Input
            label="SMTP 服务器"
            type="text"
            placeholder="smtp.example.com"
            value={form[K.ALERT_EMAIL_SMTP_HOST] ?? ''}
            onChange={(e) => setField(K.ALERT_EMAIL_SMTP_HOST, e.target.value)}
          />
          <Input
            label="SMTP 端口"
            type="number"
            min={1}
            value={form[K.ALERT_EMAIL_SMTP_PORT] ?? '587'}
            onChange={(e) => setField(K.ALERT_EMAIL_SMTP_PORT, e.target.value)}
          />
          <Select
            label="SSL 加密"
            options={BOOL_OPTIONS}
            value={form[K.ALERT_EMAIL_SMTP_SECURE] ?? 'false'}
            onChange={(e) => setField(K.ALERT_EMAIL_SMTP_SECURE, e.target.value)}
          />
          <Checkbox
            label="忽略 SSL 证书错误（自签名）"
            checked={form[K.ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED] === 'false'}
            onChange={(e) =>
              setField(K.ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED, e.target.checked ? 'false' : 'true')
            }
          />
          <Input
            label="用户名（留空=免认证）"
            type="text"
            value={form[K.ALERT_EMAIL_USER] ?? ''}
            onChange={(e) => setField(K.ALERT_EMAIL_USER, e.target.value)}
          />
          <Input
            label="密码（留空保持不变）"
            type="password"
            autoComplete="new-password"
            value={form[K.ALERT_EMAIL_PASS] ?? ''}
            onChange={(e) => setField(K.ALERT_EMAIL_PASS, e.target.value)}
          />
          <Input
            label="发件人"
            type="text"
            placeholder="alerts@example.com"
            value={form[K.ALERT_EMAIL_FROM] ?? ''}
            onChange={(e) => setField(K.ALERT_EMAIL_FROM, e.target.value)}
          />
          <Input
            label="收件人（逗号分隔）"
            type="text"
            placeholder="a@example.com, b@example.com"
            value={form[K.ALERT_EMAIL_TO] ?? ''}
            onChange={(e) => setField(K.ALERT_EMAIL_TO, e.target.value)}
          />
          <Select
            label="最低触发级别"
            options={SEVERITY_OPTIONS}
            value={form[K.ALERT_EMAIL_MIN_SEVERITY] ?? 'warning'}
            onChange={(e) => setField(K.ALERT_EMAIL_MIN_SEVERITY, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          SSL 加密：开启=465 端口（隐式 SSL），关闭=587 端口（STARTTLS）。密码为敏感信息，保存后仅显示为空。
          自建邮件服务器若为自签名证书，可勾选「忽略 SSL 证书错误」跳过证书校验。
        </p>

        {/* Bark */}
        <h3 className="mt-6 mb-3 text-sm font-semibold text-[var(--color-foreground)]">Bark 推送</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="Bark 推送"
            options={BOOL_OPTIONS}
            value={form[K.ALERT_BARK_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.ALERT_BARK_ENABLED, e.target.value)}
          />
          <Input
            label="服务地址"
            type="text"
            placeholder="https://api.day.app"
            value={form[K.ALERT_BARK_SERVER] ?? 'https://api.day.app'}
            onChange={(e) => setField(K.ALERT_BARK_SERVER, e.target.value)}
          />
          <Input
            label="推送 Key（留空保持不变）"
            type="password"
            autoComplete="new-password"
            value={form[K.ALERT_BARK_KEY] ?? ''}
            onChange={(e) => setField(K.ALERT_BARK_KEY, e.target.value)}
          />
          <Input
            label="分组（可选）"
            type="text"
            placeholder="cncopy"
            value={form[K.ALERT_BARK_GROUP] ?? ''}
            onChange={(e) => setField(K.ALERT_BARK_GROUP, e.target.value)}
          />
          <Select
            label="最低触发级别"
            options={SEVERITY_OPTIONS}
            value={form[K.ALERT_BARK_MIN_SEVERITY] ?? 'critical'}
            onChange={(e) => setField(K.ALERT_BARK_MIN_SEVERITY, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          服务地址支持官方 api.day.app 与自建 bark-server；严重告警将以 timeSensitive 级别推送（绕过勿扰）。
        </p>

        {testResult && (
          <div className="mt-4 rounded-[var(--radius)] border border-[var(--color-border)] p-3 text-sm">
            {testResult.delivered.length > 0 && (
              <p className="text-[var(--color-success)]">✓ 发送成功：{labelList(testResult.delivered)}</p>
            )}
            {testResult.failed.length > 0 && (
              <p className="text-[var(--color-danger)]">✗ 发送失败：{labelList(testResult.failed)}</p>
            )}
            {testResult.skipped.length > 0 && (
              <p className="text-[var(--color-muted-foreground)]">已跳过：{labelList(testResult.skipped)}</p>
            )}
          </div>
        )}
      </Card>
      )}

      {/* 常规与备份 */}
      {activeTab === 'general' && (
      <>
      {/* 备份 */}
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">备份</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="定时备份（仅数据库）"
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
        <div className="mt-5 grid gap-4 border-t border-[var(--color-border)] pt-4 sm:grid-cols-3">
          <Select
            label="定时完整备份"
            options={BOOL_OPTIONS}
            value={form[K.FULL_BACKUP_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.FULL_BACKUP_ENABLED, e.target.value)}
          />
          <Input
            label="完整备份间隔（小时）"
            type="number"
            min={1}
            value={form[K.FULL_BACKUP_INTERVAL_HOURS] ?? '24'}
            onChange={(e) => setField(K.FULL_BACKUP_INTERVAL_HOURS, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          完整备份包含数据库、站点内容和上传文件。每次在临时目录演练恢复，失败时进入告警中心。默认保留最近 14 份和最近 4 周各一份，演练需要额外磁盘空间。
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
      </>
      )}

      {/* 访客免费高速直链 */}
      {activeTab === 'distribution' && (
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">访客免费高速直链</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label="启用免费高速直链"
            options={BOOL_OPTIONS}
            value={form[K.FREE_DIRECT_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.FREE_DIRECT_ENABLED, e.target.value)}
          />
          <Input
            label="统计周期（天）"
            type="number"
            min={1}
            max={365}
            value={form[K.FREE_DIRECT_WINDOW_DAYS] ?? '7'}
            onChange={(e) => setField(K.FREE_DIRECT_WINDOW_DAYS, e.target.value)}
          />
          <Input
            label="单访客每周期免费次数"
            type="number"
            min={1}
            max={1000}
            value={form[K.FREE_DIRECT_MAX_USES] ?? '1'}
            onChange={(e) => setField(K.FREE_DIRECT_MAX_USES, e.target.value)}
          />
          <Input
            label="单 IP 每周期兜底上限（0=同单访客）"
            type="number"
            min={0}
            max={10000}
            value={form[K.FREE_DIRECT_IP_MAX_USES] ?? '3'}
            onChange={(e) => setField(K.FREE_DIRECT_IP_MAX_USES, e.target.value)}
          />
          <Select
            label="免费额度作用域"
            options={FREE_DIRECT_SCOPE_OPTIONS}
            value={form[K.FREE_DIRECT_SCOPE] ?? 'global'}
            onChange={(e) => setField(K.FREE_DIRECT_SCOPE, e.target.value)}
          />
          <Input
            label="单文件大小上限（MB，0=不限）"
            type="number"
            min={0}
            value={form[K.FREE_DIRECT_MAX_FILE_MB] ?? '0'}
            onChange={(e) => setField(K.FREE_DIRECT_MAX_FILE_MB, e.target.value)}
          />
        </div>
        <div className="mt-4 grid gap-4 border-t border-[var(--color-border)] pt-4 sm:grid-cols-3">
          <Select
            label="Cloudflare Turnstile 人机校验"
            options={BOOL_OPTIONS}
            value={form[K.FREE_DIRECT_TURNSTILE_ENABLED] ?? 'false'}
            onChange={(e) => setField(K.FREE_DIRECT_TURNSTILE_ENABLED, e.target.value)}
          />
          <Input
            label="Turnstile Site Key（公钥）"
            placeholder="0x4AAAAAAA..."
            value={form[K.FREE_DIRECT_TURNSTILE_SITE_KEY] ?? ''}
            onChange={(e) => setField(K.FREE_DIRECT_TURNSTILE_SITE_KEY, e.target.value)}
          />
          <Input
            label="Turnstile Secret Key（私钥）"
            type="password"
            placeholder="留空则保持当前密钥不变"
            value={form[K.FREE_DIRECT_TURNSTILE_SECRET_KEY] ?? ''}
            onChange={(e) => setField(K.FREE_DIRECT_TURNSTILE_SECRET_KEY, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          结合真实 IP、签名 HttpOnly Cookie 与 FingerprintJS 浏览器指纹控制免费高速直链额度（滑动窗口，如 7 天 1 次 / 30 天 3 次）。
          开启 Turnstile 后需同时填写 Site Key 与 Secret Key，用于拦截自动化脚本刷票。
        </p>
      </Card>
      )}

      {/* 监控与集成 */}
      {activeTab === 'monitoring' && (
      <>
      {/* 可观测性 */}
      <div id="observability-settings">
      <Card>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">可观测性与数据留存</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="运行监控采样间隔（分钟）"
            type="number"
            min={1}
            max={60}
            value={form[K.OBSERVABILITY_SAMPLE_INTERVAL_MINUTES] ?? '5'}
            onChange={(e) => setField(K.OBSERVABILITY_SAMPLE_INTERVAL_MINUTES, e.target.value)}
          />
          <Input
            label="运行监控指标保留天数"
            type="number"
            min={1}
            max={365}
            value={form[K.OBSERVABILITY_RETENTION_DAYS] ?? '30'}
            onChange={(e) => setField(K.OBSERVABILITY_RETENTION_DAYS, e.target.value)}
          />
          <Select
            label="运行监控默认进程视角"
            value={form[K.OBSERVABILITY_DEFAULT_PROCESS] ?? 'admin'}
            onChange={(e) => setField(K.OBSERVABILITY_DEFAULT_PROCESS, e.target.value)}
            options={[
              { value: 'admin', label: '后台 Admin' },
              { value: 'web', label: '前台 Web' },
              { value: 'both', label: '同时对比（Admin + Web）' },
            ]}
          />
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
          <Input
            label="访问分析日志留存天数"
            type="number"
            min={1}
            max={365}
            value={form[K.PAGE_VIEW_RETENTION_DAYS] ?? '90'}
            onChange={(e) => setField(K.PAGE_VIEW_RETENTION_DAYS, e.target.value)}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
          运行监控趋势默认每 5 分钟采样一次、保留 30 天（最高可调至 365 天，单条约 100 字节，1 年约 10 MB）；
          慢查询阈值由 web/admin 后台采样循环读取并热更新（默认 100ms）。
        </p>
      </Card>
      </div>

      {/* SEO / 同步 / AI 与高级运行配置 */}
      <div id="integrations-settings">
        <Card>
          <h2 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">
            SEO、同步、AI 与高级运行配置
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2 flex items-end gap-2">
              <div className="flex-1">
                <Input
                  label="IndexNow Key（SEO 主动推送，留空则回退环境变量）"
                  placeholder="8-128 位字母/数字/连字符"
                  value={form[K.SEO_INDEXNOW_KEY] ?? ''}
                  onChange={(e) => setField(K.SEO_INDEXNOW_KEY, e.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const arr = new Uint8Array(16);
                  crypto.getRandomValues(arr);
                  const key = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
                  setField(K.SEO_INDEXNOW_KEY, key);
                }}
              >
                随机生成
              </Button>
            </div>
            <Input
              label="GitHub 同步 Token（留空保持不变）"
              type="password"
              placeholder="ghp_...（可提升 API 限额至 5000/h）"
              value={form[K.SYNC_GITHUB_TOKEN_PUBLIC] ?? ''}
              onChange={(e) => setField(K.SYNC_GITHUB_TOKEN_PUBLIC, e.target.value)}
            />
            <Input
              label="AI 摘要 OpenAI API Key（留空保持不变）"
              type="password"
              placeholder="sk-..."
              value={form[K.AI_OPENAI_API_KEY] ?? ''}
              onChange={(e) => setField(K.AI_OPENAI_API_KEY, e.target.value)}
            />
            <Input
              label="AI 摘要接口 Base URL"
              placeholder="https://api.openai.com/v1"
              value={form[K.AI_OPENAI_BASE_URL] ?? 'https://api.openai.com/v1'}
              onChange={(e) => setField(K.AI_OPENAI_BASE_URL, e.target.value)}
            />
            <Input
              label="AI 摘要模型名"
              placeholder="gpt-4o-mini"
              value={form[K.AI_OPENAI_MODEL] ?? 'gpt-4o-mini'}
              onChange={(e) => setField(K.AI_OPENAI_MODEL, e.target.value)}
            />
            <Input
              label="单文件上传上限（MB）"
              type="number"
              min={1}
              max={102400}
              value={form[K.UPLOAD_MAX_MB] ?? '5120'}
              onChange={(e) => setField(K.UPLOAD_MAX_MB, e.target.value)}
            />
            <Input
              label="备份导入快照上限（MB）"
              type="number"
              min={1}
              max={20480}
              value={form[K.BACKUP_IMPORT_MAX_MB] ?? '512'}
              onChange={(e) => setField(K.BACKUP_IMPORT_MAX_MB, e.target.value)}
            />
            <Select
              label="系统更新通道"
              value={form[K.UPDATE_CHANNEL] ?? 'stable'}
              onChange={(e) => setField(K.UPDATE_CHANNEL, e.target.value)}
              options={[
                { value: 'stable', label: '稳定版（stable）' },
                { value: 'prerelease', label: '预发布版（prerelease）' },
              ]}
            />
            <Input
              label="系统更新本地保留版本数"
              type="number"
              min={2}
              max={20}
              value={form[K.UPDATE_KEEP_RELEASES] ?? '3'}
              onChange={(e) => setField(K.UPDATE_KEEP_RELEASES, e.target.value)}
            />
            <div className="sm:col-span-2">
              <Input
                label="后台预览/跳转前台固定源地址（可选）"
                placeholder="例如 https://example.com（留空则按站点域名自动拼接）"
                value={form[K.ADMIN_WEB_ORIGIN] ?? ''}
                onChange={(e) => setField(K.ADMIN_WEB_ORIGIN, e.target.value)}
              />
            </div>
          </div>
          <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
            以上配置均支持保存后热生效（无需重启容器）；留空时自动回退部署环境变量。
            配置 IndexNow Key 后，前台所有站点会自动响应 <code>/&lt;KEY&gt;.txt</code> 校验文件，免配 Nginx。
          </p>
        </Card>
      </div>
      </>
      )}

      <div>
        <Button onClick={saveSettings} loading={saving}>
          保存设置
        </Button>
      </div>

      {/* 会话管理 */}
      {activeTab === 'security' && (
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
                {pagedSessions.map((s) => (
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
        {sessions.length > SESSION_PAGE_SIZE && (
          <div className="mt-4">
            <Pagination
              current={sessionPageClamped}
              total={sessions.length}
              pageSize={SESSION_PAGE_SIZE}
              onChange={setSessionPage}
            />
          </div>
        )}
      </Card>
      )}
    </div>
  );
}
