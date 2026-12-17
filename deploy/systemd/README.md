# systemd 服务部署

CN Copy Platform 提供模块化的 systemd 服务单元，支持多节点部署。

## 架构

```
┌─────────────────────────────────────────────────────┐
│  主节点 (Core)                                       │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐  │
│  │ cncopy-web │  │cncopy-admin│  │ cncopy-migrate   │  │
│  │  :3000    │  │  :3001    │  │ (oneshot)        │  │
│  └──────────┘  └──────────┘  └──────────────────┘  │
│              ↕ SQLite 控制库 (data/cncopy.db)        │
└─────────────────────────────────────────────────────┘

┌──────────────────────┐  ┌──────────────────────┐
│  网关节点 DL-01       │  │  网关节点 DL-02       │
│  cncopy-gateway       │  │  cncopy-gateway       │
│  :8080                │  │  :8080                │
│  Cache: /var/cache/   │  │  Cache: /var/cache/   │
│  ── 只读控制库 ──────▶│  │  ── 只读控制库 ──────▶│
└──────────────────────┘  └──────────────────────┘
              │                       │
              └───────┬───────────────┘
                      ▼
              ┌──────────────┐
              │  nginx 反向代理 │
              │  least_conn    │
              │  router-update │
              └──────────────┘
```

- **主节点**: web + admin + migrate，共享 SQLite 控制库（读写）
- **网关节点**: 独立部署，只读控制库，本地缓存，可任意横向扩展
- **nginx**: 多网关负载均衡，`least_conn` 调度 + 故障转移

## 服务列表

| 服务 | 类型 | 端口 | 部署位置 |
|------|------|------|---------|
| `cncopy-migrate.service` | oneshot | — | 主节点 |
| `cncopy-web.service` | simple | 3000 | 主节点 |
| `cncopy-admin.service` | simple | 3001 | 主节点 |
| `cncopy-gateway.service` | simple | 8080 | 主节点 或 独立网关节点 |
| `cncopy-maintenance.service` + `.timer` | oneshot + timer | — | 主节点（每 5 分钟） |
| `cncopy-quota-recovery.service` + `.timer` | oneshot + timer | — | 主节点（每 15 秒回收中断下载的额度） |
| `cncopy-full-backup.service` + `.timer` | oneshot + timer | — | 主节点（每 5 分钟独立检查完整备份） |
| `cncopy-github-sync.service` + `.timer` | oneshot + timer | — | 主节点（每 15 分钟） |

> 后台定时任务（维护巡检 / 完整备份 / GitHub 元数据同步）已从 admin 进程剥离，交由
> systemd timer 独立调度。四个任务都采用
> oneshot + timer。Admin 设置 `EMBEDDED_GITHUB_SYNC=false`，自动和手动任务通过 SQLite 统一去重、领取并续租。

## 部署方式

### 方式 A: 单机全量部署

```bash
cd /opt/cncopy
sudo bash deploy/scripts/deploy.sh --mode full --services
```

### 方式 B: 主节点 + 独立网关节点

```bash
# 主节点（仅 web + admin）
cd /opt/cncopy
sudo bash deploy/scripts/deploy.sh --mode core --services --nginx

# 网关节点（可部署多台）
cd /opt/cncopy
bash deploy/scripts/deploy-gateway.sh --node-id DL-01 --target root@192.168.1.20
bash deploy/scripts/deploy-gateway.sh --node-id DL-02 --target root@192.168.1.21
```

### 方式 C: 仅部署网关节点

```bash
# 在任意有 Go 的机器上编译并部署
bash deploy/scripts/deploy-gateway.sh --node-id DL-03 --target root@192.168.1.22

# 或仅编译二进制
bash deploy/scripts/deploy-gateway.sh --arch-only
# 然后手动 scp 到目标节点
```

## 网关节点部署详情

独立网关节点只需要：
- Go 编译的二进制 (~15MB，CGO-free)
- 指向共享 SQLite 控制库的路径（本地/NFS 挂载）
- 本地缓存目录（独立 NVMe 分区推荐）
- 无需 pnpm / Node.js / 全量代码

```bash
# 在部署机上执行
bash deploy/scripts/deploy-gateway.sh \
  --node-id DL-01 \
  --target root@<gateway-host>

# 部署后，在目标节点编辑配置
ssh root@<gateway-host>
vi /opt/cncopy-gateway/.env    # 设置 TICKET_SIGNING_SECRET + GATEWAY_DATABASE_URL
systemctl restart cncopy-gateway
```

## 多网关负载均衡

nginx 配置模板 `deploy/nginx/download-routed.conf.template` 已支持多网关：

```nginx
upstream gateway_backend {
    least_conn;
    keepalive 32;
    server dl-01.example.com:8080 weight=5 max_fails=3 fail_timeout=30s;
    server dl-02.example.com:8080 weight=5 max_fails=3 fail_timeout=30s;
    server dl-03.example.com:8080 weight=3 max_fails=3 fail_timeout=30s;
}
```

`router-update.sh` 可周期性从 Router API 拉取健康节点并更新 upstream。

## 安装 systemd 服务

### 1. 创建系统用户

```bash
sudo useradd -r -s /usr/sbin/nologin -d /opt/cncopy cncopy
```

### 2. 手动安装

```bash
# 替换模板中的路径
for svc in cncopy-migrate cncopy-web cncopy-admin cncopy-gateway cncopy-maintenance cncopy-full-backup cncopy-quota-recovery cncopy-github-sync; do
  sudo sed "s|REPO_ROOT_PLACEHOLDER|/opt/cncopy|g" \
    deploy/systemd/${svc}.service \
    > /etc/systemd/system/${svc}.service
done
# 安装 timer 单元（维护 + 同步）
for t in cncopy-maintenance cncopy-full-backup cncopy-quota-recovery cncopy-github-sync; do
  sudo sed "s|REPO_ROOT_PLACEHOLDER|/opt/cncopy|g" \
    deploy/systemd/${t}.timer \
    > /etc/systemd/system/${t}.timer
done

sudo systemctl daemon-reload
```

### 3. 启用并启动

```bash
sudo systemctl enable cncopy-migrate cncopy-web cncopy-admin cncopy-gateway
sudo systemctl start cncopy-migrate
sudo systemctl start cncopy-web cncopy-admin cncopy-gateway

# 启用后台定时任务（维护 + GitHub 同步）
sudo systemctl enable --now cncopy-maintenance.timer cncopy-full-backup.timer cncopy-quota-recovery.timer cncopy-github-sync.timer

sudo systemctl status cncopy-web cncopy-admin cncopy-gateway
```

## 常用运维命令

```bash
# 查看日志
sudo journalctl -u cncopy-web -f
sudo journalctl -u cncopy-gateway -f

# 重启单个服务
sudo systemctl restart cncopy-gateway

# 重启所有
sudo systemctl restart cncopy-web cncopy-admin cncopy-gateway

# 查看资源占用
systemctl status cncopy-web cncopy-admin cncopy-gateway
```

## 配合 nginx 反向代理

```bash
sudo bash deploy/scripts/generate-nginx-config.sh
sudo cp deploy/nginx/generated/*.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

详见 `deploy/nginx/README.md`。