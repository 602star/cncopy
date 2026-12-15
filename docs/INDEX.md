# 文档索引

> 多站点中文软件分发平台 — 正式文档导航。
> 架构事实源：`AI_DEVELOPMENT_SPEC.md`；实施规格：`V1_IMPLEMENTATION_PLAN.md`。

## 架构与设计

| 文档 | 说明 |
|------|------|
| [`AI_DEVELOPMENT_SPEC.md`](AI_DEVELOPMENT_SPEC.md) | 系统架构规格书 — AI 开发代理的单一事实源 |
| [`V1_IMPLEMENTATION_PLAN.md`](V1_IMPLEMENTATION_PLAN.md) | V1 实施规格与里程碑计划 |
| [`DEPENDENCY_GRAPH.md`](DEPENDENCY_GRAPH.md) | 内部 workspace 依赖方向图（由 `scripts/dependency-graph.mjs` 生成） |
| [`../contracts/README.md`](../contracts/README.md) | TS/Go 跨语言契约（enums / ticket / redeem）与双侧校验 |

## 开发

| 文档 | 说明 |
|------|------|
| [`DEVELOPMENT.md`](DEVELOPMENT.md) | 本地开发、命令入口、代码生成、测试与提交约定 |
| [`ENVIRONMENT.md`](ENVIRONMENT.md) | 环境变量参考（`.env.example` 全量说明） |
| [`API.md`](API.md) | HTTP API 参考（web 前台 + admin 后台） |
| [`DATABASE.md`](DATABASE.md) | 数据库 Schema 参考（表 / 职责 / 关系） |

## 交付与验收

| 文档 | 说明 |
|------|------|
| [`V1_COMPLETION.md`](V1_COMPLETION.md) | V1 开发完成报告（M1–M11 全部里程碑） |
| [`V1_ACCEPTANCE.md`](V1_ACCEPTANCE.md) | V1 发布验收清单（12 项成功标准 + 专项验收） |
| [`SITE_BUNDLE.md`](SITE_BUNDLE.md) | 站点导入/导出与 AI 结构文本复刻（Site Bundle） |
| [`V2_GAP_ANALYSIS.md`](V2_GAP_ANALYSIS.md) | V2 缺口分析（对照事实源与逐页盘点） |

## 运维

[下载巡检、反馈、邮件与搜索](OPERATIONS.md) · [邮箱登录与版本提醒](MEMBER_EMAIL.md) · [自动发卡](CARD_ISSUANCE.md)

| 文档 | 说明 |
|------|------|
| [`RUNBOOK.md`](RUNBOOK.md) | 运维 Runbook（18 场景：故障处理 / 备份恢复 / 安全轮换） |
| [`../deploy/systemd/README.md`](../deploy/systemd/README.md) | systemd 部署说明 |
| [`../deploy/nginx/README.md`](../deploy/nginx/README.md) | nginx 配置说明 |
| [`../deploy/monitoring/README.md`](../deploy/monitoring/README.md) | 监控 / 告警（Prometheus / Grafana） |
| [`../deploy/cloudflared/README.md`](../deploy/cloudflared/README.md) | Cloudflare Tunnel 隧道与路由 |

## 变更记录

| 文档 | 说明 |
|------|------|
| [`CHANGELOG.md`](CHANGELOG.md) | 变更日志（按时间倒序，主题分组） |

## 快速入门

| 文档 | 说明 |
|------|------|
| [`../README.md`](../README.md) | 项目 README（环境要求 / 快速开始 / 目录结构） |
