"""pytest 公共夹具。

先在导入应用前固定测试环境，避免读取开发者本地 `.env` 影响结果。
"""

from __future__ import annotations

import os
from collections.abc import Iterator

os.environ.setdefault("CMS_ENV", "test")
os.environ.setdefault("CMS_DATABASE_URL", "mysql+pymysql://cms:cms@127.0.0.1:3306/cms_test")

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture()
def client() -> Iterator[TestClient]:
    """每个测试使用独立应用实例，避免中间件与异常处理器状态串扰。"""
    with TestClient(create_app()) as test_client:
        yield test_client
