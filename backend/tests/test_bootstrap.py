"""初始化命令的幂等行为。"""

from __future__ import annotations

import getpass

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app import bootstrap
from app.bootstrap import bootstrap_site_admin
from app.config import Settings
from app.models import SiteMembership, SiteNavigation, User
from app.security.passwords import verify_password


def test_bootstrap_creates_site_user_and_membership_idempotently(
    session_factory: sessionmaker[Session],
    settings: Settings,
) -> None:
    with session_factory() as db:
        site, user = bootstrap_site_admin(
            db,
            site_id=settings.site_id,
            site_name="Bootstrap CMS",
            domain="Bootstrap.Example.Test",
            admin_email="Admin@Example.Test",
            admin_password="BootstrapPass123!",
            admin_display_name="Owner",
        )
        assert site.domain == "bootstrap.example.test"
        assert user.email == "admin@example.test"
        assert verify_password("BootstrapPass123!", user.password_hash)
        assert db.scalar(select(func.count()).select_from(SiteNavigation)) == 1
        assert db.scalar(select(func.count()).select_from(SiteMembership)) == 1

        bootstrap_site_admin(
            db,
            site_id=settings.site_id,
            site_name="Bootstrap CMS",
            domain="bootstrap.example.test",
            admin_email="admin@example.test",
            admin_password="BootstrapPass123!",
            admin_display_name="Owner",
        )
        assert db.scalar(select(func.count()).select_from(User)) == 1
        assert db.scalar(select(func.count()).select_from(SiteMembership)) == 1


def test_bootstrap_cli_reads_password_from_environment(
    monkeypatch: pytest.MonkeyPatch,
    session_factory: sessionmaker[Session],
    settings: Settings,
) -> None:
    monkeypatch.setattr(bootstrap, "get_settings", lambda: settings)
    monkeypatch.setattr(bootstrap, "get_session_factory", lambda: session_factory)
    monkeypatch.setenv("CMS_BOOTSTRAP_ADMIN_PASSWORD", "EnvironmentPass123!")

    def fail_if_prompted(_: str) -> str:
        raise AssertionError("环境变量存在时不应交互读取密码")

    monkeypatch.setattr(getpass, "getpass", fail_if_prompted)
    result = bootstrap.main(
        [
            "--site-name",
            "Env Bootstrap",
            "--domain",
            "env-bootstrap.example.test",
            "--admin-email",
            "env-admin@example.test",
        ]
    )
    assert result == 0
