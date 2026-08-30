# Cloudflare 带宽感知路由集成

## 方案

Cloudflare Load Balancer 根据 Router API 返回的节点健康度和带宽指标，动态调整 origin pool 权重。

## 步骤

### 1. 部署 Worker 脚本

在 Cloudflare Workers 中部署一个脚本，周期性调用 Router API 并更新 Load Balancer 配置：

```js
// cf-router-sync.js — Cloudflare Worker
// 每 30s 从 Router API 拉取节点列表，更新 Load Balancer origin pool

export default {
  async scheduled(event, env, ctx) {
    const resp = await fetch(`${env.ROUTER_API_URL}/api/router`);
    const data = await resp.json();
    
    // 更新 Cloudflare Load Balancer pool
    // 通过 Cloudflare API: PATCH /accounts/:id/load_balancers/pools/:pool_id
    const origins = data.nodes.map(n => ({
      name: n.node_id,
      address: n.endpoint,
      enabled: true,
      weight: Math.max(0.1, 1 - (n.bandwidth_usage || 0)),
      header: { Host: [env.DOWNLOAD_HOST] },
    }));

    await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/load_balancers/pools/${env.POOL_ID}`,
      {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${env.CF_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ origins }),
      }
    );
  }
};
```

### 2. Cron Trigger

在 Worker 的 `wrangler.toml` 中配置 cron:

```toml
[triggers]
crons = ["*/1 * * * *"]
```

### 3. 备选方案: 静态 DNS

如不想用 Cloudflare Load Balancer (付费功能),可使用 DNS 级别的路由:

- 配置多个 A 记录指向不同节点
- 依赖 Cloudflare 的 DNS 负载均衡 (免费)
- 节点故障时手动调整 DNS

### 4. 备选方案: Nginx 反向代理

见 `deploy/nginx/download-routed.conf.template` 和 `deploy/scripts/router-update.sh`。

## 路由决策算法

Router API (`GET /api/router`) 使用以下策略:

1. **过滤**: 只考虑 enabled + healthy + 最近 60s 有心跳的节点
2. **排序**: bandwidth_usage 低 → cache_hit_ratio 高 → weight 高
3. **返回**: 推荐节点 + 所有健康节点列表

## 指标上报

Gateway 每 30s 上报指标到 `POST /api/router/metrics`:

```json
{
  "node_id": "gw-01",
  "bytes_sent": 1234567890,
  "bytes_origin": 12345678,
  "active_connections": 42,
  "cache_hit_ratio": 0.85,
  "bandwidth_usage": 0.3,
  "disk_usage": 0.6
}
```