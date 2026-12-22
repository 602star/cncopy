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

# --- build: compile the web app ---
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages ./packages
COPY --from=deps /app/workers ./workers
COPY --from=deps /app/apps ./apps
COPY package.json pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY content ./content
COPY scripts/prepare-standalone.mjs scripts/version.mjs ./scripts/
RUN pnpm --filter @cncopy/web build \
  && node scripts/prepare-standalone.mjs web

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
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs
COPY --from=build /app/apps/web/.next/standalone /app/bootstrap/web
COPY --from=build /app/content /app/content
COPY deploy/runtime/bootstrap-entrypoint.sh /app/bootstrap-entrypoint.sh
RUN chmod +x /app/bootstrap-entrypoint.sh \
  && rm -rf /app/bootstrap/web/content \
  && ln -s /app/content /app/bootstrap/web/content \
  && mkdir -p /data/uploads \
  && chown -R nextjs:nodejs /data /app/content /app/bootstrap
USER nextjs
EXPOSE 3456
ENV PORT=3456
ENV HOSTNAME=0.0.0.0
ENTRYPOINT ["/app/bootstrap-entrypoint.sh", "web"]
