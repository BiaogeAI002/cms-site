SHELL := /bin/bash

PYTHON ?= python3.11
VENV ?= .venv
BIN := $(VENV)/bin

.PHONY: help setup lint format typecheck test test-cov check-coverage check-contract check-traceability check openapi migrate revision export-snapshot sbom audit-purge dev clean

help: ## 显示可用命令
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

setup: ## 创建虚拟环境并安装依赖
	@test -d $(VENV) || $(PYTHON) -m venv $(VENV)
	@$(BIN)/python -m pip --version >/dev/null 2>&1 || $(BIN)/python -m ensurepip --upgrade
	$(BIN)/python -m pip install --upgrade pip
	$(BIN)/pip install -e ".[dev]"

lint: ## ruff 检查与格式检查
	$(BIN)/ruff check backend scripts
	$(BIN)/ruff format --check backend scripts

format: ## 自动修复与格式化
	$(BIN)/ruff check --fix backend scripts
	$(BIN)/ruff format backend scripts

typecheck: ## mypy 类型检查
	$(BIN)/mypy backend/app backend/tests scripts

test: ## 运行 pytest，并生成追踪链对账用的 JUnit 报告
	mkdir -p reports
	$(BIN)/pytest --junitxml=reports/junit.xml

test-cov: ## 运行 pytest，生成覆盖率与 JUnit，并执行行/分支覆盖率硬门禁
	mkdir -p reports
	$(BIN)/pytest --cov=app --cov-report=term-missing --cov-report=json:coverage.json --junitxml=reports/junit.xml
	$(BIN)/python scripts/check_coverage.py

check-coverage: ## 校验 coverage.json 的行/分支覆盖率均不低于 80%
	$(BIN)/python scripts/check_coverage.py

check-contract: ## 契约 lint、锁文件同步与运行时 path/method 覆盖检查
	$(BIN)/python scripts/check_contract.py

check-traceability: ## 校验追踪链
	$(BIN)/python scripts/check_traceability.py

check: lint typecheck test-cov check-contract check-traceability ## 与 CI 相同的完整门禁（含覆盖率硬门槛）

openapi: ## 生成 contracts/openapi.lock.json
	$(BIN)/python scripts/generate_openapi_lock.py

migrate: ## 升级数据库到最新迁移
	$(BIN)/alembic -c backend/alembic.ini upgrade head

revision: ## 生成迁移：make revision m="描述"
	$(BIN)/alembic -c backend/alembic.ini revision --autogenerate -m "$(m)"

export-snapshot: ## 导出 active release：make export-snapshot output=/abs/content.json
	@test -n "$(output)" || (echo "output is required" >&2; exit 2)
	$(BIN)/python scripts/export_release_snapshot.py --output "$(output)"

sbom: ## 从 requirements.lock 生成 CycloneDX SBOM
	$(BIN)/python scripts/generate_sbom.py

audit-purge: ## 按 CMS_AUDIT_RETENTION_DAYS 清理过期审计
	$(BIN)/python scripts/purge_audit_logs.py

dev: ## 启动开发服务器
	$(BIN)/uvicorn app.main:app --reload --app-dir backend --port 8000

clean: ## 清理本地缓存（保留 .venv）
	rm -rf .pytest_cache .mypy_cache .ruff_cache htmlcov .coverage coverage.xml
	find backend scripts -type d -name __pycache__ -prune -exec rm -rf {} +
