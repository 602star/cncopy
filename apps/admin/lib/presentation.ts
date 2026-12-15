/**
 * 审计 / 日志的「展示层适配」：把机器键（action/entity/level/service）
 * 映射为中文标签 + 语义化语气（tone，用于颜色与图标），并提供兜底，
 * 保证未登记的键也永不显示裸英文。
 *
 * 纯前端常量与纯函数，不依赖 React / UI 包；tone 字符串与 Badge variant 对齐。
 */

export type Tone = 'default' | 'success' | 'info' | 'warning' | 'danger';
export type Verb = 'create' | 'update' | 'delete' | 'auth' | 'export' | 'sync' | 'system';

export interface ActionMeta {
  label: string;
  verb: Verb;
}

export interface EntityMeta {
  label: string;
  icon: string;
}

export interface LevelMeta {
  label: string;
  tone: Tone;
}

export interface ServiceMeta {
  label: string;
  tone: Tone;
}

// ---- 动作映射 ----

export const ACTION_META: Record<string, ActionMeta> = {
  'site.content.draft': { label: '保存内容草稿', verb: 'update' },
  'site.content.publish': { label: '发布站点内容', verb: 'update' },
  'ad_campaign.create': { label: '创建广告活动', verb: 'create' },
  'ad_campaign.update': { label: '更新广告活动', verb: 'update' },
  'ad_campaign.delete': { label: '删除广告活动', verb: 'delete' },
  'ad_placement.create': { label: '创建广告投放', verb: 'create' },
  'ad_placement.update': { label: '更新广告投放', verb: 'update' },
  'ad_placement.delete': { label: '删除广告投放', verb: 'delete' },
  'ad_slot.update': { label: '更新广告位', verb: 'update' },
  'auth.login.success': { label: '登录成功', verb: 'auth' },
  'auth.login.fail': { label: '登录失败', verb: 'auth' },
  'auth.login.lockout': { label: '登录锁定', verb: 'auth' },
  'auth.password.change': { label: '修改密码', verb: 'auth' },
  'auth.session.revoke': { label: '撤销会话', verb: 'auth' },
  'auth.session.revoke_all': { label: '撤销全部会话', verb: 'auth' },
  'backup.create': { label: '创建备份', verb: 'create' },
  'backup.restore': { label: '恢复备份', verb: 'system' },
  'gateway_node.create': { label: '创建网关节点', verb: 'create' },
  'gateway_node.update': { label: '更新网关节点', verb: 'update' },
  'gateway_node.delete': { label: '删除网关节点', verb: 'delete' },
  'host.create': { label: '创建域名', verb: 'create' },
  'host.update': { label: '更新域名', verb: 'update' },
  'host.delete': { label: '删除域名', verb: 'delete' },
  'logs.prune': { label: '清理日志', verb: 'system' },
  'pan_distribution.create': { label: '创建网盘渠道', verb: 'create' },
  'pan_distribution.update': { label: '更新网盘渠道', verb: 'update' },
  'pan_distribution.delete': { label: '删除网盘渠道', verb: 'delete' },
  'project.create': { label: '创建项目', verb: 'create' },
  'project.update': { label: '更新项目', verb: 'update' },
  'project.batch_classification': { label: '批量整理项目', verb: 'update' },
  'project_classification.create': { label: '新建项目分类', verb: 'create' },
  'project_classification.rename': { label: '重命名项目分类', verb: 'update' },
  'project_classification.merge': { label: '合并项目分类', verb: 'update' },
  'project_classification.delete': { label: '删除项目分类', verb: 'delete' },
  'project.sync': { label: '同步项目', verb: 'sync' },
  'project.sync_batch': { label: '批量同步', verb: 'sync' },
  'redeem_batch.create': { label: '创建兑换码批次', verb: 'create' },
  'redeem_batch.export': { label: '导出兑换码', verb: 'export' },
  'redeem_code.batch_status': { label: '更新兑换码状态', verb: 'update' },
  'redeem_code.toggle': { label: '切换兑换码', verb: 'update' },
  'release.create_manual': { label: '手动创建发布', verb: 'create' },
  'release.update_status': { label: '更新发布状态', verb: 'update' },
  'release.upload_asset': { label: '上传发布文件', verb: 'create' },
  'release.delete_asset': { label: '删除发布文件', verb: 'delete' },
  'settings.update': { label: '修改设置', verb: 'update' },
  'site.create': { label: '创建站点', verb: 'create' },
  'site.update': { label: '更新站点', verb: 'update' },
  'site.preview_token': { label: '生成预览令牌', verb: 'auth' },
  'site.batch_status': { label: '批量更新站点状态', verb: 'update' },
  'site.import': { label: '导入站点', verb: 'create' },
  'site.content.update': { label: '更新站点内容', verb: 'update' },
  'site.export': { label: '导出站点', verb: 'export' },
};

// ---- 实体映射 ----

export const ENTITY_META: Record<string, EntityMeta> = {
  project: { label: '项目', icon: '📦' },
  project_classification: { label: '项目分类', icon: '🏷️' },
  site: { label: '站点', icon: '🌐' },
  host: { label: '域名', icon: '🔗' },
  release: { label: '发布', icon: '🏷️' },
  redeem_batch: { label: '兑换码批次', icon: '🎟️' },
  redeem_code: { label: '兑换码', icon: '🔑' },
  ad_campaign: { label: '广告活动', icon: '📣' },
  ad_placement: { label: '广告投放', icon: '📌' },
  ad_slot: { label: '广告位', icon: '🖼️' },
  asset_distribution: { label: '分发渠道', icon: '🚚' },
  gateway_node: { label: '网关节点', icon: '🖥️' },
  system: { label: '系统', icon: '⚙️' },
};

// ---- 级别映射 ----

export const LEVEL_META: Record<string, LevelMeta> = {
  debug: { label: '调试', tone: 'default' },
  info: { label: '信息', tone: 'info' },
  warn: { label: '警告', tone: 'warning' },
  error: { label: '错误', tone: 'danger' },
};

// ---- 服务映射 ----

export const SERVICE_META: Record<string, ServiceMeta> = {
  admin: { label: '后台', tone: 'default' },
  web: { label: '站点服务', tone: 'info' },
  'github-sync': { label: 'GitHub 同步', tone: 'info' },
  maintenance: { label: '维护任务', tone: 'default' },
  'seo-submit': { label: 'SEO 提交', tone: 'default' },
  gateway: { label: '网关', tone: 'info' },
};

// ---- 动词 → 语气（颜色） ----

export const VERB_TONE: Record<Verb, Tone> = {
  create: 'success',
  update: 'info',
  delete: 'danger',
  auth: 'default',
  export: 'default',
  sync: 'info',
  system: 'default',
};

// ---- 兜底与工具 ----

const VERB_SEGMENTS: Record<string, Verb> = {
  create: 'create',
  add: 'create',
  upload: 'create',
  import: 'create',
  update: 'update',
  edit: 'update',
  patch: 'update',
  toggle: 'update',
  delete: 'delete',
  remove: 'delete',
  destroy: 'delete',
  revoke: 'auth',
  login: 'auth',
  logout: 'auth',
  password: 'auth',
  export: 'export',
  sync: 'sync',
  prune: 'system',
  restore: 'system',
  backup: 'system',
};

/** 未登记的 action 兜底：取点号尾段推断动词，label 用原始 action 美化。 */
export function fallbackActionMeta(action: string): ActionMeta {
  const segments = action.split('.');
  const tail = segments[segments.length - 1] ?? action;
  const verb: Verb = VERB_SEGMENTS[tail] ?? 'system';
  const label = segments.map((s) => humanizeSegment(s)).join(' ');
  return { label, verb };
}

function humanizeSegment(s: string): string {
  const map: Record<string, string> = {
    project: '项目', site: '站点', host: '域名', release: '发布', redeem: '兑换码',
    redeem_batch: '兑换码批次', redeem_code: '兑换码', ad: '广告', ad_campaign: '广告活动',
    ad_placement: '广告投放', ad_slot: '广告位', asset: '文件', asset_distribution: '分发渠道',
    gateway_node: '网关节点', settings: '设置', auth: '认证', login: '登录', password: '密码',
    session: '会话', backup: '备份', logs: '日志', pan_distribution: '网盘渠道',
    batch: '批次', code: '兑换码', campaign: '活动', placement: '投放', slot: '广告位',
    distribution: '渠道', node: '节点', content: '内容', preview_token: '预览令牌',
    import: '导入', export: '导出', create: '创建', update: '更新', delete: '删除',
    create_manual: '手动创建', update_status: '更新状态', upload_asset: '上传文件',
    delete_asset: '删除文件', batch_status: '批量更新状态', toggle: '切换', revoke: '撤销',
    revoke_all: '撤销全部', prune: '清理', restore: '恢复', sync: '同步', sync_batch: '批量同步',
  };
  return map[s] ?? s.replace(/_/g, ' ');
}

/** 统一入口：拿 action 的展示元数据（含兜底）。 */
export function actionMeta(action: string): ActionMeta {
  return ACTION_META[action] ?? fallbackActionMeta(action);
}

export function actionLabel(action: string): string {
  return actionMeta(action).label;
}

export function actionTone(action: string): Tone {
  const meta = actionMeta(action);
  // 失败 / 锁定 / 删除类动作显式标记危险，覆盖 verb 默认语气。
  if (/\.(fail|lockout|delete|remove|revoke)$/.test(action)) return 'danger';
  if (/\.restore$/.test(action)) return 'warning';
  return VERB_TONE[meta.verb];
}

export function entityLabel(entityType: string): string {
  return ENTITY_META[entityType]?.label ?? entityType.replace(/_/g, ' ');
}

export function entityIcon(entityType: string): string {
  return ENTITY_META[entityType]?.icon ?? '•';
}

export function levelLabel(level: string): string {
  return LEVEL_META[level]?.label ?? level;
}

export function levelTone(level: string): Tone {
  return LEVEL_META[level]?.tone ?? 'default';
}

export function serviceLabel(service: string): string {
  return SERVICE_META[service]?.label ?? service;
}

export function serviceTone(service: string): Tone {
  return SERVICE_META[service]?.tone ?? 'default';
}

// ---- 通用格式化 ----

/** 把任意 JSON 值格式化为可读字符串（用于 DiffView）。 */
export function formatFieldValue(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return `[${v.map(formatFieldValue).join(', ')}]`;
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

/** 确定性的颜色 hash：同一 ip_hash 永远得到同一色相，用于「肉眼识别同一操作者」。 */
export function hashHue(value: string | null | undefined): number {
  if (!value) return 0;
  let h = 0;
  for (let i = 0; i < value.length; i++) {
    h = (h * 31 + value.charCodeAt(i)) >>> 0;
  }
  return h % 360;
}

// ---- 日志 message 语义化 ----

const MESSAGE_RULES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^github sync cycle completed$/, () => 'GitHub 同步周期完成'],
  [/^github sync project ok: (.+)$/, (m) => `GitHub 同步项目成功：${m[1]}`],
  [/^github sync project error: (.+)$/, (m) => `GitHub 同步项目失败：${m[1]}`],
  [/^manual sync ok: (.+)$/, (m) => `手动同步成功：${m[1]}`],
  [/^manual sync error: (.+)$/, (m) => `手动同步失败：${m[1]}`],
  [/^maintenance cycle completed$/, () => '维护周期完成'],
  [/^seo submit cycle completed$/, () => 'SEO 提交周期完成'],
  [/^seo submit cycle skipped$/, () => 'SEO 提交跳过（未配置）'],
];

/** 把英文 message 映射为中文；未命中规则时原样返回。 */
export function messageLabel(message: string): string {
  for (const [re, fn] of MESSAGE_RULES) {
    const m = message.match(re);
    if (m) return fn(m);
  }
  return message;
}

// ---- 登录日志 ---- 

const LOGIN_STATUS_META: Record<string, { label: string; tone: Tone }> = {
  success: { label: '成功', tone: 'success' },
  fail: { label: '失败', tone: 'danger' },
  lockout: { label: '锁定', tone: 'warning' },
};

export function loginStatusLabel(status: string): string {
  return LOGIN_STATUS_META[status]?.label ?? status;
}

export function loginStatusTone(status: string): Tone {
  return LOGIN_STATUS_META[status]?.tone ?? 'default';
}

// ---- 访问日志（下载会话 / 跳转事件） ----

const OUTCOME_META: Record<string, { label: string; tone: Tone }> = {
  success: { label: '成功', tone: 'success' },
  CLIENT_ABORT: { label: '客户端中断', tone: 'warning' },
  UPSTREAM_ERROR: { label: '上游错误', tone: 'danger' },
  DIGEST_FAIL: { label: '校验失败', tone: 'danger' },
  WAITER_TIMEOUT: { label: '等待超时', tone: 'warning' },
  INTERNAL: { label: '内部错误', tone: 'danger' },
};

export function outcomeLabel(outcome: string | null): string {
  if (!outcome) return '—';
  return OUTCOME_META[outcome]?.label ?? outcome;
}

export function outcomeTone(outcome: string | null): Tone {
  if (!outcome) return 'default';
  return OUTCOME_META[outcome]?.tone ?? 'default';
}

const CACHE_MODE_META: Record<string, { label: string; tone: Tone }> = {
  HIT: { label: '命中', tone: 'success' },
  MISS: { label: '未命中', tone: 'default' },
  BYPASS: { label: '回源', tone: 'default' },
};

export function cacheModeLabel(mode: string | null): string {
  if (!mode) return '—';
  return CACHE_MODE_META[mode]?.label ?? mode;
}

export function cacheModeTone(mode: string | null): Tone {
  if (!mode) return 'default';
  return CACHE_MODE_META[mode]?.tone ?? 'default';
}

const DEVICE_META: Record<string, { label: string; tone: Tone }> = {
  desktop: { label: '桌面', tone: 'default' },
  mobile: { label: '移动', tone: 'info' },
  bot: { label: '爬虫', tone: 'warning' },
  other: { label: '其他', tone: 'default' },
};

export function deviceLabel(device: string | null): string {
  if (!device) return '—';
  return DEVICE_META[device]?.label ?? device;
}

export function deviceTone(device: string | null): Tone {
  if (!device) return 'default';
  return DEVICE_META[device]?.tone ?? 'default';
}

const PAN_PROVIDERS: Record<string, string> = {
  NONE: '网盘', QUARK: '夸克', BAIDU: '百度网盘', ALIYUN: '阿里云盘', '115': '115 网盘',
};

/** 跳转渠道语义化：github / pan:夸克 / redeem_success / redeem_fail:code。 */
export function channelLabel(channel: string): string {
  if (channel === 'github') return 'GitHub 直链';
  if (channel === 'redeem_success') return '兑换成功';
  if (channel.startsWith('redeem_fail')) return '兑换失败';
  if (channel.startsWith('pan:')) {
    const provider = channel.slice(4);
    const name = PAN_PROVIDERS[provider] ?? provider;
    return `网盘·${name}`;
  }
  return channel;
}

export function channelTone(channel: string): Tone {
  if (channel === 'github') return 'info';
  if (channel === 'redeem_success') return 'success';
  if (channel.startsWith('redeem_fail')) return 'danger';
  if (channel.startsWith('pan:')) return 'default';
  return 'default';
}

/** 字节数 → 人类可读（B/KB/MB/GB）。 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)} ${units[i]}`;
}
