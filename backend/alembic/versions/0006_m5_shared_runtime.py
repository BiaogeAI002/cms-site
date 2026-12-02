"""M5 shared runtime state

Revision ID: 0006_m5_shared_runtime
Revises: 0005_m4_home_page
Create Date: 2026-12-02
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

import app.models
from alembic import op

revision: str = "0006_m5_shared_runtime"
down_revision: str | None = "0005_m4_home_page"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "shared_rate_limits",
        sa.Column("site_id", app.models.GUID(length=32), nullable=False),
        sa.Column("scope", sa.String(length=32), nullable=False),
        sa.Column("bucket_key", sa.String(length=64), nullable=False),
        sa.Column("window_started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "count >= 0",
            name=op.f("ck_shared_rate_limits_shared_rate_limit_count_nonnegative"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id"],
            ["sites.id"],
            name=op.f("fk_shared_rate_limits_site_id_sites"),
        ),
        sa.PrimaryKeyConstraint(
            "site_id",
            "scope",
            "bucket_key",
            "window_started_at",
            name=op.f("pk_shared_rate_limits"),
        ),
    )
    op.create_index(
        "ix_shared_rate_limits_cleanup",
        "shared_rate_limits",
        ["site_id", "scope", "window_started_at"],
        unique=False,
    )
    op.create_table(
        "shared_public_cache",
        sa.Column("site_id", app.models.GUID(length=32), nullable=False),
        sa.Column("cache_key", sa.String(length=255), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["site_id"],
            ["sites.id"],
            name=op.f("fk_shared_public_cache_site_id_sites"),
        ),
        sa.PrimaryKeyConstraint("site_id", "cache_key", name=op.f("pk_shared_public_cache")),
    )
    op.create_index(
        "ix_shared_public_cache_expiry",
        "shared_public_cache",
        ["site_id", "expires_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_shared_public_cache_expiry", table_name="shared_public_cache")
    op.drop_table("shared_public_cache")
    op.drop_index("ix_shared_rate_limits_cleanup", table_name="shared_rate_limits")
    op.drop_table("shared_rate_limits")
