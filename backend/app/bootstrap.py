"""M1 站点与首个管理员初始化命令。"""

from __future__ import annotations

import argparse
import getpass
import os
import uuid
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_session_factory
from app.models import PublishSlot, Site, SiteMembership, SiteNavigation, User
from app.security.passwords import hash_password


def bootstrap_site_admin(
    db: Session,
    *,
    site_id: uuid.UUID,
    site_name: str,
    domain: str,
    admin_email: str,
    admin_password: str,
    admin_display_name: str,
) -> tuple[Site, User]:
    """幂等创建站点、默认导航和首个管理员成员关系。"""
    normalized_domain = domain.strip().lower()
    normalized_email = admin_email.strip().lower()
    site = db.scalar(select(Site).where(Site.id == site_id))
    if site is None:
        site = Site(
            id=site_id,
            name=site_name,
            domain=normalized_domain,
            locale="zh-CN",
            seo_defaults={"title_suffix": f" | {site_name}"},
            organization={"name": site_name, "url": f"https://{normalized_domain}"},
            revision=1,
        )
        db.add(site)
        db.flush()
    navigation = db.scalar(select(SiteNavigation).where(SiteNavigation.site_id == site.id))
    if navigation is None:
        db.add(SiteNavigation(site_id=site.id, items=[], revision=1))
    slot = db.scalar(
        select(PublishSlot).where(
            PublishSlot.site_id == site.id,
            PublishSlot.slot_key == "default",
        )
    )
    if slot is None:
        db.add(PublishSlot(site_id=site.id, slot_key="default", version=1))

    user = db.scalar(select(User).where(User.email == normalized_email))
    if user is None:
        user = User(
            email=normalized_email,
            password_hash=hash_password(admin_password),
            display_name=admin_display_name,
            is_active=True,
        )
        db.add(user)
        db.flush()
    membership = db.scalar(
        select(SiteMembership).where(
            SiteMembership.site_id == site.id,
            SiteMembership.user_id == user.id,
        )
    )
    if membership is None:
        db.add(
            SiteMembership(
                site_id=site.id,
                user_id=user.id,
                role="admin",
                is_active=True,
                revision=1,
            )
        )
    db.commit()
    return site, user


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="初始化 CMS 站点与首个管理员")
    parser.add_argument("--site-name", required=True)
    parser.add_argument("--domain", required=True)
    parser.add_argument("--admin-email", required=True)
    parser.add_argument("--admin-display-name", default="Administrator")
    args = parser.parse_args(argv)
    admin_password = os.environ.get("CMS_BOOTSTRAP_ADMIN_PASSWORD")
    if admin_password is None:
        admin_password = getpass.getpass("Admin password: ")
    if len(admin_password) < 8:
        parser.error("管理员密码至少 8 个字符")
    settings = get_settings()
    with get_session_factory()() as db:
        site, user = bootstrap_site_admin(
            db,
            site_id=settings.site_id,
            site_name=args.site_name,
            domain=args.domain,
            admin_email=args.admin_email,
            admin_password=admin_password,
            admin_display_name=args.admin_display_name,
        )
    print(f"site={site.id} admin={user.email}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
