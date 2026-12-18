# 常用命令入口(Unix / CI 环境)。
# Windows 本地优先使用 pnpm scripts(见 package.json),二者等价。

.PHONY: help install dev build lint typecheck test ci migrate seed generate \
        deploy start-prod stop-prod start-dev

help: ## 显示可用命令
	@echo "开发:"
	@echo "  install        安装依赖(pnpm install --frozen-lockfile)"
	@echo "  dev            开发模式启动 web + admin + 可用的 gateway"
	@echo "  start-dev      一键启动开发环境(含自检)"
	@echo "  build          构建全部应用"
	@echo "  lint           ESLint 检查"
	@echo "  typecheck      TypeScript 类型检查"
	@echo "  test           运行测试"
	@echo "  verify         本地完整 CI 流水线(lint+typecheck+test+build)"
	@echo "  migrate        应用数据库迁移"
	@echo "  seed           写入 seed 数据"
	@echo "  sync           同步 GitHub Release 元数据"
	@echo "  generate       依据 schema 生成新迁移"
	@echo ""
	@echo "部署:"
	@echo "  deploy         一键部署到生产环境"
	@echo "  start-prod     启动生产服务"
	@echo "  stop-prod      停止生产服务"

install:
	pnpm install --frozen-lockfile

dev:
	pnpm dev

start-dev:
	bash scripts/start.sh

build:
	pnpm build

lint:
	pnpm lint

typecheck:
	pnpm typecheck

test:
	pnpm test

verify:
	pnpm verify

migrate:
	pnpm --filter @cncopy/db migrate

seed:
	pnpm --filter @cncopy/db seed

sync:
	pnpm --filter @cncopy/github-sync sync

generate:
	pnpm --filter @cncopy/db generate

deploy:
	bash deploy/scripts/deploy.sh

start-prod:
	bash deploy/scripts/start-services.sh

stop-prod:
	bash deploy/scripts/stop-services.sh
