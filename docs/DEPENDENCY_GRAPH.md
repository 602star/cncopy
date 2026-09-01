# 依赖方向图（内部 workspace 依赖）

> 由 `scripts/dependency-graph.mjs` 生成。仅列 `workspace:*` 内部依赖。
> 约定：`packages/shared` 与 `packages/seo` 为叶子包，不得依赖任何内部包（eslint 已强制 shared）。

| 包 | 依赖的内部包 |
|---:|---|
| @cncopy/admin | @cncopy/db, @cncopy/github-sync, @cncopy/shared, @cncopy/site-bundle, @cncopy/ui |
| @cncopy/analytics | @cncopy/site-config |
| @cncopy/db | @cncopy/shared |
| @cncopy/github-sync | @cncopy/db, @cncopy/shared |
| @cncopy/seo | — |
| @cncopy/seo-submit | @cncopy/db, @cncopy/seo, @cncopy/shared |
| @cncopy/shared | — |
| @cncopy/site-bundle | @cncopy/db, @cncopy/shared |
| @cncopy/site-config | @cncopy/shared |
| @cncopy/ui | @cncopy/shared |
| @cncopy/web | @cncopy/db, @cncopy/seo, @cncopy/shared, @cncopy/site-bundle, @cncopy/site-config, @cncopy/ui |

## 反向依赖检查

**叶子包（不依赖任何内部包）**：@cncopy/seo、@cncopy/shared。

**`@cncopy/shared` 消费者**：@cncopy/admin、@cncopy/db、@cncopy/github-sync、@cncopy/seo-submit、@cncopy/site-bundle、@cncopy/site-config、@cncopy/ui、@cncopy/web。

**`@cncopy/seo` 消费者**：@cncopy/seo-submit、@cncopy/web。

**`@cncopy/db` 消费者**：@cncopy/admin、@cncopy/github-sync、@cncopy/seo-submit、@cncopy/site-bundle、@cncopy/web。

