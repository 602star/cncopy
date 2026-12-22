# syntax=docker/dockerfile:1
FROM node:24-alpine AS identity
ARG APP_VERSION
ARG APP_COMMIT
RUN --mount=type=bind,target=/src node /src/scripts/version.mjs --docker

FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app

# --- deps: install workspace dependencies ---
FROM base AS deps
# Allow better-sqlite3 to build locally when the musl prebuild is unavailable.
RUN apk add --no-cache python3 make g++
ENV npm_config_nodedir=/usr/local
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY workers ./workers
COPY apps/web ./apps/web
COPY apps/admin ./apps/admin
RUN pnpm install --frozen-lockfile

# --- build: compile the admin app ---
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages ./packages
COPY --from=deps /app/workers ./workers
COPY --from=deps /app/apps ./apps
COPY package.json pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY content ./content
COPY deploy/scripts/snapshot.py ./deploy/scripts/snapshot.py
COPY deploy/scripts/sqlite-monitor.py ./deploy/scripts/sqlite-monitor.py
COPY scripts/prepare-standalone.mjs scripts/version.mjs ./scripts/
COPY scripts/run-migrate.mjs ./scripts/run-migrate.mjs
RUN pnpm --filter @cncopy/admin build \
  && node scripts/prepare-standalone.mjs admin

# Admin initializes a complete rollback target, including the optional gateway.
FROM build AS web-build
RUN pnpm --filter @cncopy/web build && node scripts/prepare-standalone.mjs web

FROM golang:1.26-alpine AS gateway-build
WORKDIR /src
COPY apps/download-gateway/go.mod apps/download-gateway/go.sum ./
RUN go mod download
COPY apps/download-gateway/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/gateway ./cmd/gateway

# --- runner: standalone output ---
FROM node:24-alpine AS runner
WORKDIR /app
ARG APP_VERSION
ARG APP_COMMIT
ENV NODE_ENV=production
ENV APP_VERSION=${APP_VERSION}
ENV APP_COMMIT=${APP_COMMIT}
COPY --from=identity /build-version /build-commit /app/
ENV DATABASE_URL=file:/data/cncopy.db
ENV UPLOAD_ROOT=/data/uploads
RUN apk add --no-cache python3 tar \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs
COPY --from=build /app/apps/admin/.next/standalone /app/bootstrap/admin
COPY --from=build /app/content /app/content
COPY deploy/runtime/bootstrap-entrypoint.sh /app/bootstrap-entrypoint.sh
COPY --from=web-build /app/apps/web/.next/standalone /app/bootstrap/web
COPY --from=gateway-build /out/gateway /app/bootstrap/gateway/gateway
COPY deploy/scripts/snapshot.py /app/snapshot.py
COPY deploy/runtime/update-public-key.pem deploy/runtime/init-runtime.mjs deploy/runtime/runtime_control.py /app/
RUN chmod +x /app/bootstrap-entrypoint.sh \
  && rm -rf /app/bootstrap/web/content /app/bootstrap/admin/content \
  && ln -s /app/content /app/bootstrap/web/content \
  && ln -s /app/content /app/bootstrap/admin/content \
  && mkdir -p /data/uploads \
  && chown -R nextjs:nodejs /data /app/content /app/bootstrap
USER nextjs
EXPOSE 3457
ENV PORT=3457
ENV HOSTNAME=0.0.0.0
ENTRYPOINT ["/app/bootstrap-entrypoint.sh", "admin"]
