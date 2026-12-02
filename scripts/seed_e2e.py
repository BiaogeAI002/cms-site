"""为发布链路 E2E 初始化固定角色账号。"""

from __future__ import annotations

import os
import uuid

from sqlalchemy import select

from app.bootstrap import bootstrap_site_admin
from app.config import get_settings
from app.db import get_session_factory
from app.models import SiteMembership, User
from app.security.passwords import hash_password

E2E_ROLES = ("editor", "author", "reviewer")


def main() -> int:
    settings = get_settings()
    if settings.env == "prod":
        raise SystemExit("E2E 种子禁止在 production 环境运行")
    password = os.environ.get("CMS_E2E_PASSWORD", "")
    if len(password) < 8:
        raise SystemExit("CMS_E2E_PASSWORD 至少 8 个字符")

    with get_session_factory()() as db:
        bootstrap_site_admin(
            db,
            site_id=settings.site_id,
            site_name="CMS E2E",
            domain="cms.e2e.test",
            admin_email="admin@e2e.test",
            admin_password=password,
            admin_display_name="E2E Admin",
        )
        for role in E2E_ROLES:
            email = f"{role}@e2e.test"
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                user = User(
                    id=uuid.uuid4(),
                    email=email,
                    password_hash=hash_password(password),
                    display_name=f"E2E {role.title()}",
                    is_active=True,
                )
                db.add(user)
                db.flush()
            membership = db.scalar(
                select(SiteMembership).where(
                    SiteMembership.site_id == settings.site_id,
                    SiteMembership.user_id == user.id,
                )
            )
            if membership is None:
                db.add(
                    SiteMembership(
                        site_id=settings.site_id,
                        id=uuid.uuid4(),
                        user_id=user.id,
                        role=role,
                        is_active=True,
                        revision=1,
                    )
                )
            elif membership.role != role:
                membership.role = role
                membership.revision += 1
        db.commit()
    print("E2E identities ready: admin, editor, author, reviewer")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
