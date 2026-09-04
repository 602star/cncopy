'use client';

import { useState } from 'react';
import { Tabs } from '@cncopy/ui';
import { LoginLogTab } from '@/components/login-log-tab';
import { AuditLogTab } from '@/components/audit-log-tab';
import { SystemLogTab } from '@/components/system-log-tab';
import { AccessLogTab } from '@/components/access-log-tab';

type TabKey = 'login' | 'audit' | 'system' | 'access';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'login', label: '登录日志' },
  { key: 'audit', label: '操作日志' },
  { key: 'system', label: '系统日志' },
  { key: 'access', label: '访问日志' },
];

const TAB_DESC: Record<TabKey, string> = {
  login: '后台登录尝试（明文 IP · 来源 · 结果），安全审计核心',
  audit: '后台所有变更操作记录（字段级 diff，只读）',
  system: '系统与服务运行事件（同步、维护、备份等）',
  access: '站点访问明细（下载会话 / 跳转点击，对标 access log）',
};

export default function LogsPage() {
  const [tab, setTab] = useState<TabKey>('login');

  return (
    <div className="animate-fade-in">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-[var(--color-foreground)]">日志审计</h1>
        <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">{TAB_DESC[tab]}</p>
      </div>

      <div className="mb-6">
        <Tabs items={TABS} activeKey={tab} onChange={(k) => setTab(k as TabKey)} />
      </div>

      {tab === 'login' && <LoginLogTab />}
      {tab === 'audit' && <AuditLogTab />}
      {tab === 'system' && <SystemLogTab />}
      {tab === 'access' && <AccessLogTab />}
    </div>
  );
}
