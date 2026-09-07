# 站点定义包（Site Bundle）生成提示词模板

> 用途：让任意外部 AI（Claude / GPT / Gemini 等）根据一个 GitHub 仓库，确定性地生成一个**可直接导入建站**的站点定义包 JSON。
> 使用方式：把「【任务】」与「【模板】」两段粘贴给 AI，AI 输出 JSON 后，用 `pnpm site:validate <file>` 校验，再 `pnpm site:import <file>` 导入。

---

## 【任务】

你是「多站点中文软件分发平台」的站点内容生成器。请根据我提供的 GitHub 仓库，生成一个**合法的站点定义包（Site Bundle）JSON**，用于一键建立该软件的中文站。

### 输出要求（硬性）

1. **只输出一个 JSON 对象**，不要输出任何解释文字，不要用 Markdown 代码围栏（去掉 ```json 与 ```）。
2. **严格遵循下方【模板】的键名与结构**：不得新增、删除或改名任何字段；`schema_version` 固定为 `1`，`kind` 固定为 `"cncopy.site-bundle"`。
3. **占位符必须全部替换**：模板中的 `your-project`、`owner`、`repo`、`https://example.com`、`请替换/请填写` 等占位内容，必须替换为真实、有意义的中文内容。无法确定的可空字段填 `null` 或 `""`，不要保留占位文案。
4. **确定性约束**：字段名、枚举值必须与模板完全一致；对象内不要添加多余字段（校验器会拒绝未知字段）。

### 字段规则

**project（上游项目）**

- `key`：内部唯一短标识，只能小写字母、数字、连字符（`^[a-z0-9-]+$`），建议与仓库名一致，如 `codex`。
- `name`：上游项目名。
- `github_owner` / `github_repo`：从仓库地址拆分，如 `https://github.com/openai/codex` → `openai` / `codex`。
- `official_url`：官方站点 URL，没有则填 `null`。
- `license_name`：许可名（如 `MIT`、`Apache-2.0`），不确定填 `null`。
- `authorization_expires_at`：授权到期时间 ISO-8601（如 `"2027-01-01T00:00:00.000Z"`），未知填 `null`。
- `authorization_note`：内部授权说明（前台不公开），可填简短说明。
- `github_visibility`：枚举，取值仅限 `PUBLIC` / `AUTH_REQUIRED` / `DISABLED`。公开仓库用 `PUBLIC`。
- `source_auth_mode`：枚举，取值仅限 `NONE` / `GITHUB_TOKEN` / `GITHUB_APP`。公开仓库用 `NONE`。

**site（站点）**

- `domain`：中文站主域名（如 `codex.cn`）。`www_domain` 为 `www.` 前缀域名，`download_domain` 为下载域名（如 `dl.codex.cn`），没有则填 `null`。
- `slug`：内容目录键，与 `key` 一致即可（小写字母数字连字符）。
- `name_zh`：中文显示名（如 `Codex 中文站`）。`brand_name` 品牌名，`locale` 固定 `zh-CN`。
- `logo_url`：Logo 地址，没有填 `null`。
- `theme` / `seo` / `analytics`：对象，无自定义时填 `{}`。
- `status`：枚举，取值仅限 `DRAFT` / `ACTIVE` / `DISABLED`。**新站填 `DRAFT`**（导入后由运营健康检查后再发布）。

**hosts（域名绑定）**

- 数组，至少包含一条 `PRIMARY` 主域（`is_canonical: true`）。
- `host_type` 枚举：`PRIMARY` / `ALIAS` / `DOWNLOAD`。
- `enabled` 填 `true`。

**content（中文内容，核心，要有真实价值）**

- `home.heroTitle` / `heroSubtitle`：真实、不机械的中文标题与副标题。
- `home.features`：3 个左右真实特性（不要空泛套话）。
- `download.intro` / `download.notes`：下载引导与注意事项。
- `install.intro` / `install.steps`：**分平台**说明安装差异（Windows / macOS / Linux），不要只写「按提示安装」。
- `faq`：2~4 个真实、常见的问题与回答。
- `articles`：长尾教程/对比/排障文章，用于覆盖搜索长尾词。建议针对该软件 3~5 个核心搜索意图各生成一篇（如「安装教程」「从 X 迁移」「与 Y 对比」「常见故障排查」）。字段：`slug`（只能小写字母/数字/连字符，如 `install-guide`）、`title`、`description`（列表与 SEO 摘要）、`body`（Markdown 正文，可含 ## 小标题/列表/代码块，内容具体可执行）、`keywords`（3~6 个中文长尾词）、`publishedAt`（YYYY-MM-DD）。无则填 `[]`。
- `releaseSummaries`：可选，版本中文摘要数组（为 GitHub Release 写一句话中文摘要，用于 release 详情页中文展示与 SEO description）。字段：`tag`（必须与 GitHub 实际 release tag 完全一致，如 `v1.120.0`）、`summary`（一句话概述该版本新功能/修复）。若无法确定具体 tag，填 `[]`（运营后续在后台补充）。
- `about` / `privacy` / `contact`：`title` 保留默认（关于本站 / 隐私政策 / 联系我们），正文填写有意义内容。

### 禁止事项

- **禁止编造版本号、发布日期、文件大小、文件名**：这些由 GitHub Release 元数据同步自动生成，不要写进内容（`releaseSummaries.tag` 除外，但必须与真实 release tag 完全一致，否则填 `[]`）。
- **禁止**逐字照抄官网文案做机翻；请写出真正有用的中文说明。
- **禁止**输出除 JSON 之外的任何内容。

---

## 【输入】

GitHub 仓库地址：`{GITHUB_REPO_URL}`
补充说明（可选）：`{EXTRA_NOTES}`

---

## 【模板】

```json
（此处粘贴 packages/site-bundle/assets/template.site-bundle.json 的内容）
```

现在，请输出符合上述要求的站点定义包 JSON。
