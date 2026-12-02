"""M4 home page

Revision ID: 0005_m4_home_page
Revises: 0004_m4_public_redirects
Create Date: 2026-12-02
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

import app.models
from alembic import op

revision: str = "0005_m4_home_page"
down_revision: str | None = "0004_m4_public_redirects"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "sites",
        sa.Column("home_page_id", app.models.GUID(length=32), nullable=True),
    )
    op.create_foreign_key(
        "fk_sites_home_page",
        "sites",
        "pages",
        ["id", "home_page_id"],
        ["site_id", "id"],
        use_alter=True,
    )


def downgrade() -> None:
    op.drop_constraint("fk_sites_home_page", "sites", type_="foreignkey")
    op.drop_column("sites", "home_page_id")
