/** 后台导航的单一事实源，供侧边栏与 ⌘K 命令面板共用。 */
import type { ComponentType, SVGProps } from 'react';
import {
  DashboardIcon,
  PackageIcon,
  GlobeIcon,
  FileTextIcon,
  LinkIcon,
  RocketIcon,
  RefreshIcon,
  HardDriveIcon,
  TicketIcon,
  MegaphoneIcon,
  ServerIcon,
  ChartIcon,
  AuditIcon,
  WorkersIcon,
  WrenchIcon,
  SlidersIcon,
  AlertIcon,
  PulseIcon,
  SearchIcon,
} from './_components/icons';

export type NavIcon = ComponentType<SVGProps<SVGSVGElement>>;

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  /** 是否允许 Next.js 视口自动预加载，仅对高频主入口开启以减少首屏预取请求数。 */
  prefetch?: boolean;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: '总览',
    items: [{ href: '/', label: '仪表盘', icon: DashboardIcon, prefetch: true }],
  },
  {
    title: '运营',
    items: [
      { href: '/projects', label: '项目', icon: PackageIcon, prefetch: true },
      { href: '/sites', label: '站点', icon: GlobeIcon, prefetch: true },
      { href: '/content', label: '内容', icon: FileTextIcon },
      { href: '/hosts', label: '域名', icon: LinkIcon, prefetch: true },
      { href: '/releases', label: '发布', icon: RocketIcon },
      { href: '/sync', label: '同步', icon: RefreshIcon },
      { href: '/seo', label: 'SEO 推送', icon: SearchIcon },
    ],
  },
  {
    title: '分发',
    items: [
      { href: '/pan', label: '网盘', icon: HardDriveIcon },
      { href: '/redeem', label: '兑换码', icon: TicketIcon },
      { href: '/ads', label: '广告', icon: MegaphoneIcon },
      { href: '/nodes', label: '节点', icon: ServerIcon },
    ],
  },
  {
    title: '数据',
    items: [
      {href:'/fleet',label:'批量接入与待办',icon:PackageIcon},
      {href:'/workspace',label:'批量运营与 SEO',icon:FileTextIcon},
      { href: '/operations',label:'反馈与运营',icon:FileTextIcon },
      { href: '/stats', label: '统计', icon: ChartIcon },
      { href: '/logs', label: '日志审计', icon: AuditIcon },
    ],
  },
  {
    title: '系统',
    items: [
      { href: '/workers', label: '任务', icon: WorkersIcon },
      { href: '/alerts', label: '告警中心', icon: AlertIcon },
      { href: '/observability', label: '可观测性', icon: PulseIcon },
      { href: '/ops', label: '运维', icon: WrenchIcon },
      { href: '/updates', label: '系统更新', icon: RocketIcon },
      { href: '/settings', label: '设置', icon: SlidersIcon },
    ],
  },
];

/** 展平为命令面板使用的全量命令(带分组标题)。 */
export interface Command {
  group: string;
  label: string;
  icon: NavIcon;
  href: string;
}

export const ALL_COMMANDS: Command[] = NAV_GROUPS.flatMap((g) =>
  g.items.map((item) => ({ group: g.title, label: item.label, icon: item.icon, href: item.href })),
);
