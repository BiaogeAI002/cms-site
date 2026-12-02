"""M4 public redirects

Revision ID: 0004_m4_public_redirects
Revises: 0003_m3_publishing
Create Date: 2026-12-02
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

import app.models
from alembic import op

revision: str = "0004_m4_public_redirects"
down_revision: str | None = "0003_m3_publishing"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "redirects",
        sa.Column("site_id", app.models.GUID(length=32), nullable=False),
        sa.Column("id", app.models.GUID(length=32), nullable=False),
        sa.Column("from_path", sa.String(length=255), nullable=False),
        sa.Column("to_path", sa.String(length=255), nullable=False),
        sa.Column("status_code", sa.Integer(), nullable=False),
        sa.Column("source_type", sa.String(length=16), nullable=False),
        sa.Column("source_id", app.models.GUID(length=32), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "source_type IN ('page','article','channel','tag')",
            name=op.f("ck_redirects_redirect_source_type_valid"),
        ),
        sa.CheckConstraint(
            "status_code = 301",
            name=op.f("ck_redirects_redirect_status_code_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id"],
            ["sites.id"],
            name=op.f("fk_redirects_site_id_sites"),
        ),
        sa.PrimaryKeyConstraint("site_id", "id", name=op.f("pk_redirects")),
        sa.UniqueConstraint("site_id", "from_path", name="uq_redirects_site_from"),
    )
    op.create_index(
        "ix_redirects_active",
        "redirects",
        ["site_id", "active", "from_path"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_redirects_active", table_name="redirects")
    op.drop_table("redirects")
