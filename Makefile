SHELL := /bin/bash

PYTHON ?= python3.11
VENV ?= .venv
BIN := $(VENV)/bin

.PHONY: help setup lint format typecheck test test-cov check-contract check-traceability check openapi migrate revision dev clean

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

test: ## 运行 pytest
	$(BIN)/pytest

test-cov: ## 运行 pytest 并输出覆盖率
	$(BIN)/pytest --cov=app --cov-report=term-missing

check-contract: ## 校验契约、锁文件与运行时覆盖
	$(BIN)/python scripts/check_contract.py

check-traceability: ## 校验追踪链
	$(BIN)/python scripts/check_traceability.py

check: lint typecheck test check-contract check-traceability ## 与 CI 相同的完整门禁

openapi: ## 生成 contracts/openapi.lock.json
	$(BIN)/python scripts/generate_openapi_lock.py

migrate: ## 升级数据库到最新迁移
	$(BIN)/alembic -c backend/alembic.ini upgrade head

revision: ## 生成迁移：make revision m="描述"
	$(BIN)/alembic -c backend/alembic.ini revision --autogenerate -m "$(m)"

dev: ## 启动开发服务器
	$(BIN)/uvicorn app.main:app --reload --app-dir backend --port 8000

clean: ## 清理本地缓存（保留 .venv）
	rm -rf .pytest_cache .mypy_cache .ruff_cache htmlcov .coverage coverage.xml
	find backend scripts -type d -name __pycache__ -prune -exec rm -rf {} +
