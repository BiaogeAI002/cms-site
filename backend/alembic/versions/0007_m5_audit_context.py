"""M5 audit request context

Revision ID: 0007_m5_audit_context
Revises: 0006_m5_shared_runtime
Create Date: 2026-12-02
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0007_m5_audit_context"
down_revision: str | None = "0006_m5_shared_runtime"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("audit_logs", sa.Column("actor_role", sa.String(length=32), nullable=True))
    op.add_column("audit_logs", sa.Column("client_ip", sa.String(length=64), nullable=True))
    op.add_column("audit_logs", sa.Column("user_agent", sa.String(length=512), nullable=True))


def downgrade() -> None:
    op.drop_column("audit_logs", "user_agent")
    op.drop_column("audit_logs", "client_ip")
    op.drop_column("audit_logs", "actor_role")
