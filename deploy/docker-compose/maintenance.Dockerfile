# syntax=docker/dockerfile:1
# 平台级维护 Worker（常驻循环）：定时清理过期数据、轮转审计日志、自动备份等。
# 纯 TS（tsx 直跑 src/cli.ts），无需 pnpm build；依赖 @cncopy/db/services/shared 等
# workspace 包，与 migrate 同一 deps 安装方式。与 migrate 一样，仅 core profile 构建。
FROM node:24-alpine
RUN corepack enable && apk add --no-cache python3
COPY deploy/scripts/snapshot.py /app/deploy/scripts/snapshot.py
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY workers ./workers
COPY content ./content
COPY apps ./apps
RUN pnpm install --frozen-lockfile

# DATABASE_URL 绝对路径落到挂载的 /data（与 web/admin/migrate 共享同一 SQLite 文件）。
# 备份与审计归档也写 /data 下（backupsDir/resolveDataRoot 均指向 /data/*）。
ENV DATABASE_URL=file:/data/cncopy.db
# 常驻循环（默认每 5 分钟一轮）；MAINTENANCE_INTERVAL_MS 可覆盖周期。
CMD ["pnpm", "--filter", "@cncopy/maintenance", "start"]