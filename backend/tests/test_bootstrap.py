"""初始化命令的幂等行为。"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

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
