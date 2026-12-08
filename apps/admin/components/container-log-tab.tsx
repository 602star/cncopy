'use client';

import { Button, Card, showToast } from '@cncopy/ui';

const COMMANDS = [
  {
    title: '查看 Admin 实时日志（最近 200 行）',
    cmd: 'docker compose -f compose.prod.yml logs -f --tail=200 admin',
  },
  {
    title: '查看 Web 前台日志',
    cmd: 'docker compose -f compose.prod.yml logs -f --tail=200 web',
  },
  {
    title: '查看 Go 下载网关日志',
    cmd: 'docker compose -f compose.prod.yml logs -f --tail=200 gateway',
  },
  {
    title: '检查容器健康状态与 OOM / 重启次数',
    cmd: "docker inspect --format '{{.Name}} status={{.State.Status}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' cncopy-admin cncopy-web",
  },
];

export function ContainerLogTab() {
  async function copy(cmd: string) {
    try {
      await navigator.clipboard.writeText(cmd);
      showToast('命令已复制', 'success');
    } catch {
      showToast('复制失败，请手动选中复制', 'error');
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-[var(--color-foreground)]">
          安全边界说明（零 Docker Socket 暴露）
        </h2>
        <p className="mt-2 text-sm text-[var(--color-muted-foreground)]">
          出于最小权限原则，业务容器<strong>不挂载</strong> <code className="font-data">/var/run/docker.sock</code>，
          也不将全量 stdout 复制入 SQLite。所有容器已配置 Docker <code className="font-data">local</code> 驱动自动轮转
          （单文件 <code className="font-data">20m × 5</code>），原始容器日志请通过 1Panel 容器页面或宿主机 CLI 查看；
          <code className="font-data">warn / error</code> 级重要日志已自动脱敏索引至「系统日志」Tab。
        </p>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {COMMANDS.map((item) => (
          <Card key={item.title} className="p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-[var(--color-foreground)]">{item.title}</span>
              <Button variant="secondary" size="sm" onClick={() => void copy(item.cmd)}>
                复制
              </Button>
            </div>
            <pre className="mt-2 overflow-x-auto rounded border border-[var(--color-border)] bg-[var(--color-background)] p-2.5 font-data text-xs text-[var(--color-foreground)]">
              {item.cmd}
            </pre>
          </Card>
        ))}
      </div>
    </div>
  );
}
