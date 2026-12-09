# 站点定义包（Site Bundle）与 AI 结构文本复刻

> 本文档描述「站点导入 / 导出」与「用外部 AI 生成确定性结构文本复刻」的完整工作流。
> 实现位于 `packages/site-bundle`，是站点「定义」的唯一事实源。

## 一、背景与目标

一个「中文站」由两类数据共同构成，且分处两地：

| 数据 | 位置 | 内容 |
| --- | --- | --- |
| 控制库 | SQLite(`projects` / `sites` / `site_hosts`) | GitHub/授权/可见性、域名/品牌/主题/SEO/分析、Host |
| 中文内容 | SQLite `site_contents` / `site_content_revisions`；正式文件副本 `content/sites/<slug>/site-content.json` | 首页/下载/安装/FAQ/关于/隐私/联系 |

此前建站只能靠后台 4 步向导 + 8 个 Tab 手工填内容，无法「一键复刻」。本方案引入一个**确定性的站点定义包 JSON**（`SiteBundleV1`），实现：

- **导出**：把 project + site + hosts + theme/seo/analytics + content 序列化为单个 JSON 文件。
- **导入**：新站初始化内容并保持 DRAFT；已有站点的内容更新保存为草稿，需在内容管理预览并发布。项目、站点配置和 Host 仍按既有规则更新。
- **AI 复刻**：用同一 schema + 空模板 + 字段级提示词，让外部 AI 直接产出合法 bundle，再走 `validate → import` 门禁。

## 二、Bundle 结构（schema_version = 1）

```json
{
  "schema_version": 1,
  "kind": "cncopy.site-bundle",
  "meta": { "exported_at": null, "source_domain": null, "source_site_id": null, "generator": "ai" },
  "project": { "key": "codex", "name": "Codex", "github_owner": "openai", "github_repo": "codex", "official_url": null, "license_name": "Apache-2.0", "authorization_expires_at": null, "authorization_note": null, "github_visibility": "PUBLIC", "source_auth_mode": "NONE" },
  "site": { "domain": "codex.cn", "www_domain": "www.codex.cn", "download_domain": "dl.codex.cn", "slug": "codex", "name_zh": "Codex 中文站", "brand_name": "Codex", "locale": "zh-CN", "logo_url": null, "theme": {}, "seo": {}, "analytics": {}, "status": "DRAFT" },
  "hosts": [ { "hostname": "codex.cn", "host_type": "PRIMARY", "is_canonical": true, "enabled": true } ],
  "content": { "home": {…}, "download": {…}, "install": {…}, "faq": [], "about": {…}, "privacy": {…}, "contact": {…} }
}
```

### 字段字典

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema_version` | 是 | 固定 `1`；版本不匹配即拒绝导入。 |
| `kind` | 是 | 固定 `"cncopy.site-bundle"`。 |
| `meta.exported_at` | 否 | 导出时间（ISO-8601），AI 生成填 `null`。 |
| `meta.source_domain` / `source_site_id` | 否 | 来源站点，AI 生成填 `null`。 |
| `meta.generator` | 是 | `cli` / `admin` / `ai`。 |
| `project.key` | 是 | 内部唯一短标识，`^[a-z0-9-]+$`。 |
| `project.name` | 是 | 上游项目名。 |
| `project.github_owner` / `github_repo` | 否 | GitHub 仓库，`null` 或字符串。 |
| `project.official_url` | 否 | 官网 URL 或 `null`。 |
| `project.license_name` | 否 | 许可名。 |
| `project.authorization_expires_at` | 否 | 授权到期 ISO-8601 或 `null`。 |
| `project.authorization_note` | 否 | 内部授权说明（仅后台可见）。 |
| `project.github_visibility` | 是 | `PUBLIC` / `AUTH_REQUIRED` / `DISABLED`。 |
| `project.source_auth_mode` | 是 | `NONE` / `GITHUB_TOKEN` / `GITHUB_APP`。 |
| `site.domain` | 是 | 主域名。 |
| `site.www_domain` / `download_domain` | 否 | `www`/下载域名或 `null`。 |
| `site.slug` | 否 | 内容目录键，缺省回退 `project.key`。 |
| `site.name_zh` / `brand_name` / `logo_url` | 否 | 品牌信息。 |
| `site.locale` | 是 | 固定 `zh-CN`。 |
| `site.theme` / `seo` / `analytics` | 是 | 对象（原 `*_json` 无损透传），无自定义填 `{}`。 |
| `site.status` | 是 | `DRAFT` / `ACTIVE` / `DISABLED`。 |
| `hosts[]` | 是 | 至少一条 `PRIMARY`；字段 `hostname`/`host_type`/`is_canonical`/`enabled`。 |
| `content` | 是 | 完整中文内容（严格校验，结构见模板）。 |

> 严格性：Bundle 为 `.strict()` 校验，未知字段会被拒绝——这是确定性复刻的关键。

## 三、CLI 用法

```bash
# 生成空模板
pnpm site:template -- --out my-site.json

# 校验（AI 生成后的门禁）
pnpm site:validate -- my-site.json

# 导入建站（默认 error 模式，遇冲突中止）
pnpm site:import -- my-site.json
# 幂等覆盖更新
pnpm site:import -- my-site.json --on-conflict update

# 导出（按域名或 siteId）
pnpm site:export -- codex.cn --out codex-export.json
pnpm site:export -- 12 --out codex-export.json
```

> 注意：`pnpm site:* -- <args>` 中的 `--` 用于把参数透传给底层脚本。

## 四、后台 UI 用法

- **导出**：后台「站点管理」列表每行「导出」按钮，下载 `<domain>.site-bundle.json`。
- **导入**：列表右上「导入站点」→ 粘贴/上传 JSON → 客户端预览 → 选冲突策略 → 提交。
  - 新站导入后为 **DRAFT** 状态，需在列表中找到它运行「健康检查」后发布。
- 后台 API（均鉴权 + 审计）：
  - `GET /api/sites/[id]/export` → 附件下载。
  - `POST /api/sites/import` → `{ bundle, onConflict }`；`400` 校验失败 / `409` 冲突 / `201` 成功。

## 五、AI 复刻工作流（外部 AI）

三件套位于 `packages/site-bundle/assets/`：

1. `template.site-bundle.json` —— 可直接通过 `validate` 的空骨架。
2. `SITE_BUNDLE_PROMPT.md` —— 字段级中文提示词模板。
3. `pnpm site:validate` —— 门禁。

完整流程：

```
1. 取模板          pnpm site:template -- --out my-site.json
2. 交给外部 AI     粘贴 SITE_BUNDLE_PROMPT.md + GitHub 仓库地址，让 AI 填充 my-site.json
3. 校验门禁        pnpm site:validate -- my-site.json
4. 导入建站        pnpm site:import -- my-site.json
5. 健康检查并发布  后台「站点管理」→ 健康检查 → 发布
```

提示词关键约束（AI 必须遵守）：

- 只输出一个 JSON，不要 Markdown 代码围栏、不要解释文字。
- 不新增/删除/改名任何字段；占位符全部替换。
- **禁止编造版本号 / 发布日期 / 文件大小**——这些由 GitHub Release 元数据同步自动生成。
- 中文内容要有真实价值（平台识别、安装差异、真实 FAQ），不做机械机翻。

## 六、导入语义与幂等

| 实体 | 自然键 | 冲突策略 |
| --- | --- | --- |
| project | `key` | `error` 中止 / `update` 覆盖可编辑字段 |
| site | `domain` + `slug` | 同上 |
| host | `hostname` | 始终 upsert |

- `onConflict=error`（默认）：key/domain/slug 已存在即中止，无部分写入。
- `onConflict=update`：覆盖可编辑字段；**保留现有 `status`**。
- 新站默认 **DRAFT**（不自动上线）。
- 导入**不删除** bundle 中未列出的 host；如需精确复刻可后续加 `reconcile_hosts`。
- 无新表、无 migration；`theme/seo/analytics` 无损透传。
- 不含任何 Secret（GitHub Token 是环境变量，`source_auth_mode` 只是枚举）。

## 七、失败排查

| 现象 | 原因 / 处理 |
| --- | --- |
| `schema_version 不支持` | bundle 版本与当前实现不匹配；用 `site:template` 重新生成模板。 |
| `校验失败: <path>: <msg>` | 逐条修正 `path` 指向的字段（未知字段/枚举/缺字段）。 |
| `409 conflict: project.key … 已存在` | 换 key 或改用 `--on-conflict update`。 |
| `site.slug … 已被其它站点占用` | slug 唯一；换 slug。 |
| 内容文件写失败（导入 DB 已提交） | 重新跑一次 `site:import`（幂等），或手工修复 `content/sites/<slug>/` 权限。 |
| 导入成功但站点不可访问 | 新站为 DRAFT，需后台「健康检查」通过后发布为 ACTIVE。 |

## 八、测试与验收

- 单测：`pnpm --filter @cncopy/site-bundle test`（schema 拒绝用例 + round-trip 幂等/冲突/序列化）。
- 运行时验收：`pnpm --filter @cncopy/site-bundle verify:site-bundle`（临时 DB 上 export→import→export 往返一致）。
- 全仓：`pnpm verify`。


## 草稿与发布（2026-12-09）

默认导出读取数据库中的正式内容，数据库尚无内容时回退文件。后台内容页提供正式内容与草稿导出；API 使用 `?draft=1`，库调用使用 `{siteId, draft: true}`。

已有站点 `onConflict=update` 导入内容进入草稿，不覆盖线上内容和正式文件副本。新站仍为 DRAFT，并将导入内容初始化为正式基线，供原有站点预览与往返导出使用。克隆站点复制源站正式内容至新站草稿。

`site:content-backfill` 对尚未纳入版本管理的内容沿用回填行为；已存在正式版本的站点如内容不同，仅生成 backfill 草稿，需预览后发布。
