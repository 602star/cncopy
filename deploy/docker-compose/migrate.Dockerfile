# syntax=docker/dockerfile:1
# M11 一次性迁移服务:带 drizzle-kit 依赖,对共享 SQLite 文件执行 migrate。
# 与 web/admin 同一 deps 安装方式;仅 core profile 构建,日常不重复构建。
FROM node:24-alpine
RUN corepack enable
# Allow better-sqlite3 to build locally when the musl prebuild is unavailable.
RUN apk add --no-cache python3 make g++
ENV npm_config_nodedir=/usr/local
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY workers ./workers
COPY content ./content
COPY apps ./apps
RUN pnpm install --frozen-lockfile

ENV DATABASE_URL=file:/data/cncopy.db
CMD ["pnpm", "--filter", "@cncopy/db", "migrate"]
