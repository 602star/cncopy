# syntax=docker/dockerfile:1
FROM node:24-alpine AS identity
ARG APP_VERSION
ARG APP_COMMIT
RUN --mount=type=bind,target=/src node /src/scripts/version.mjs --docker

# M7 下载网关:multi-stage,CGO-free(modernc.org/sqlite 纯 Go)。
# golang:1.26-alpine 编译 → 精简运行时。
FROM golang:1.26-alpine AS build
WORKDIR /src

# 先复制 go.mod/go.sum,利用 layer 缓存依赖下载。
COPY apps/download-gateway/go.mod apps/download-gateway/go.sum ./
RUN go mod download

COPY apps/download-gateway/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/gateway ./cmd/gateway

FROM alpine:3.20 AS runner
RUN apk add --no-cache ca-certificates
WORKDIR /app
ARG APP_VERSION
ARG APP_COMMIT
ENV APP_VERSION=${APP_VERSION}
ENV APP_COMMIT=${APP_COMMIT}
COPY --from=identity /build-version /build-commit /app/
COPY --from=build /out/gateway /app/bootstrap/gateway/gateway
COPY deploy/runtime/bootstrap-entrypoint.sh /app/bootstrap-entrypoint.sh
RUN chmod +x /app/bootstrap-entrypoint.sh /app/bootstrap/gateway/gateway
# 手动上传资产根目录(默认 ./data/uploads,须与 SQLite 控制库同机;部署时挂载持久卷)
ENV UPLOAD_ROOT=/data/uploads
EXPOSE 3458
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
  CMD wget -qO- http://127.0.0.1:3458/healthz >/dev/null || exit 1
ENTRYPOINT ["/app/bootstrap-entrypoint.sh", "gateway"]
