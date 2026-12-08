# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app

# --- deps: install workspace dependencies ---
FROM base AS deps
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
COPY scripts/prepare-standalone.mjs ./scripts/prepare-standalone.mjs
RUN pnpm --filter @cncopy/web build \
  && node scripts/prepare-standalone.mjs web

# --- runner: standalone output ---
FROM node:24-alpine AS runner
WORKDIR /app
ARG APP_VERSION=0.1.0
ARG APP_COMMIT=dev
ENV NODE_ENV=production
ENV APP_VERSION=${APP_VERSION}
ENV APP_COMMIT=${APP_COMMIT}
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
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENTRYPOINT ["/app/bootstrap-entrypoint.sh", "web"]
