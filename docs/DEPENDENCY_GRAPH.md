# 依赖方向图（内部 workspace 依赖）

> 由 `scripts/dependency-graph.mjs` 生成。仅列 `workspace:*` 内部依赖。
> 约定：`packages/shared` 与 `packages/seo` 为叶子包，不得依赖任何内部包（eslint 已强制 shared）。

| 包 | 依赖的内部包 |
|---:|---|
| @cncopy/admin | @cncopy/db, @cncopy/github-sync, @cncopy/maintenance, @cncopy/observability, @cncopy/services, @cncopy/shared, @cncopy/site-bundle, @cncopy/site-resolver, @cncopy/ui, @cncopy/updater |
| @cncopy/config | — |
| @cncopy/db | @cncopy/shared |
| @cncopy/github-sync | @cncopy/db, @cncopy/seo-submit, @cncopy/shared |
| @cncopy/maintenance | @cncopy/db, @cncopy/services, @cncopy/shared |
| @cncopy/observability | @cncopy/db, @cncopy/shared |
| @cncopy/seo | — |
| @cncopy/seo-submit | @cncopy/db, @cncopy/seo, @cncopy/shared |
| @cncopy/services | @cncopy/db, @cncopy/shared |
| @cncopy/shared | — |
| @cncopy/site-bundle | @cncopy/db, @cncopy/shared |
| @cncopy/site-config | @cncopy/shared |
| @cncopy/site-resolver | @cncopy/db, @cncopy/shared, @cncopy/site-config |
| @cncopy/ui | @cncopy/shared |
| @cncopy/updater | @cncopy/db, @cncopy/shared |
| @cncopy/web | @cncopy/config, @cncopy/db, @cncopy/observability, @cncopy/seo, @cncopy/services, @cncopy/shared, @cncopy/site-bundle, @cncopy/site-config, @cncopy/site-resolver, @cncopy/ui |

## 反向依赖检查

**叶子包（不依赖任何内部包）**：@cncopy/config、@cncopy/seo、@cncopy/shared。

**`@cncopy/shared` 消费者**：@cncopy/admin、@cncopy/db、@cncopy/github-sync、@cncopy/maintenance、@cncopy/observability、@cncopy/seo-submit、@cncopy/services、@cncopy/site-bundle、@cncopy/site-config、@cncopy/site-resolver、@cncopy/ui、@cncopy/updater、@cncopy/web。

**`@cncopy/seo` 消费者**：@cncopy/seo-submit、@cncopy/web。

**`@cncopy/db` 消费者**：@cncopy/admin、@cncopy/github-sync、@cncopy/maintenance、@cncopy/observability、@cncopy/seo-submit、@cncopy/services、@cncopy/site-bundle、@cncopy/site-resolver、@cncopy/updater、@cncopy/web。

