"""pytest 公共夹具：内存级隔离的 SQLite 数据库与认证客户端。"""

from __future__ import annotations

import os
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

os.environ["CMS_ENV"] = "test"

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings
from app.db import Base, get_db
from app.main import create_app
from app.models import Site, SiteMembership, SiteNavigation, User
from app.security.passwords import hash_password
from app.security.service import reset_auth_rate_limits

TEST_PASSWORD = "StrongPass123!"


@dataclass(frozen=True)
class SeedData:
    site_id: uuid.UUID
    other_site_id: uuid.UUID
    memberships: dict[str, uuid.UUID]
    users: dict[str, uuid.UUID]


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return Settings(
        env="test",
        secret_key="test-secret-key-with-at-least-thirty-two-bytes",
        database_url="sqlite+pysqlite://",
        media_root=tmp_path / "media",
        media_base_url="http://testserver/media",
        allowed_origins=["http://testserver"],
        _env_file=None,  # type: ignore[call-arg]
    )


@pytest.fixture()
def engine() -> Iterator[Engine]:
    test_engine = create_engine(
        "sqlite+pysqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(test_engine)
    try:
        yield test_engine
    finally:
        Base.metadata.drop_all(test_engine)
        test_engine.dispose()


@pytest.fixture()
def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@pytest.fixture()
def seeded(session_factory: sessionmaker[Session], settings: Settings) -> SeedData:
    with session_factory() as db:
        site = Site(
            id=settings.site_id,
            name="CMS A",
            domain="cms-a.example.test",
            locale="zh-CN",
            seo_defaults={
                "title_suffix": " | CMS A",
                "default_description": "A description",
            },
            organization={"name": "CMS A", "url": "https://cms-a.example.test"},
            revision=1,
        )
        other_site = Site(
            name="CMS B",
            domain="cms-b.example.test",
            locale="zh-CN",
            seo_defaults={},
            organization={"name": "CMS B", "url": "https://cms-b.example.test"},
            revision=1,
        )
        db.add_all([site, other_site])
        db.flush()
        roles = ("admin", "editor", "author", "reviewer")
        users: dict[str, uuid.UUID] = {}
        memberships: dict[str, uuid.UUID] = {}
        for role in roles:
            user = User(
                id=uuid.uuid4(),
                email=f"{role}@example.test",
                password_hash=hash_password(TEST_PASSWORD),
                display_name=role.title(),
            )
            db.add(user)
            db.flush()
            membership = SiteMembership(
                site_id=site.id,
                id=uuid.uuid4(),
                user_id=user.id,
                role=role,
            )
            db.add(membership)
            users[role] = user.id
            memberships[role] = membership.id
        other_user = User(
            id=uuid.uuid4(),
            email="admin-b@example.test",
            password_hash=hash_password(TEST_PASSWORD),
            display_name="Admin B",
        )
        db.add(other_user)
        db.flush()
        other_membership = SiteMembership(
            site_id=other_site.id,
            id=uuid.uuid4(),
            user_id=other_user.id,
            role="admin",
        )
        db.add(other_membership)
        users["admin_b"] = other_user.id
        memberships["admin_b"] = other_membership.id
        db.add(
            SiteNavigation(
                site_id=site.id,
                items=[],
                revision=1,
            )
        )
        db.commit()
        return SeedData(
            site_id=site.id,
            other_site_id=other_site.id,
            memberships=memberships,
            users=users,
        )


@pytest.fixture()
def app(
    settings: Settings,
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> Iterator[FastAPI]:
    del seeded
    reset_auth_rate_limits()
    application = create_app(settings)

    def override_db() -> Iterator[Session]:
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    application.dependency_overrides[get_db] = override_db
    application.dependency_overrides[get_settings] = lambda: settings
    yield application
    reset_auth_rate_limits()


@pytest.fixture()
def client(app: FastAPI) -> Iterator[TestClient]:
    """每个测试使用独立应用实例，避免中间件与异常处理器状态串扰。"""
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def authenticated(
    app: FastAPI,
) -> Iterator[Callable[[str], TestClient]]:
    """返回按角色创建独立已登录客户端的工厂。"""
    opened: list[TestClient] = []

    def factory(role: str = "admin") -> TestClient:
        test_client = TestClient(app)
        test_client.__enter__()
        response = test_client.post(
            "/api/v1/auth/login",
            json={"email": f"{role}@example.test", "password": TEST_PASSWORD},
        )
        assert response.status_code == 200, response.text
        test_client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        opened.append(test_client)
        return test_client

    try:
        yield factory
    finally:
        for test_client in opened:
            test_client.__exit__(None, None, None)
