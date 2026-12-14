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

# --- build: compile the admin app ---
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages ./packages
COPY --from=deps /app/workers ./workers
COPY --from=deps /app/apps ./apps
COPY package.json pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY content ./content
COPY deploy/scripts/snapshot.py ./deploy/scripts/snapshot.py
COPY scripts/prepare-standalone.mjs ./scripts/prepare-standalone.mjs
COPY scripts/run-migrate.mjs ./scripts/run-migrate.mjs
RUN pnpm --filter @cncopy/admin build \
  && node scripts/prepare-standalone.mjs admin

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
RUN apk add --no-cache python3 \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs
COPY --from=build /app/apps/admin/.next/standalone /app/bootstrap/admin
COPY --from=build /app/content /app/content
COPY deploy/runtime/bootstrap-entrypoint.sh /app/bootstrap-entrypoint.sh
COPY deploy/runtime/update-public-key.pem* /app/
RUN chmod +x /app/bootstrap-entrypoint.sh \
  && rm -rf /app/bootstrap/admin/content \
  && ln -s /app/content /app/bootstrap/admin/content \
  && mkdir -p /data/uploads \
  && chown -R nextjs:nodejs /data /app/content /app/bootstrap
USER nextjs
EXPOSE 3001
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
ENTRYPOINT ["/app/bootstrap-entrypoint.sh", "admin"]
