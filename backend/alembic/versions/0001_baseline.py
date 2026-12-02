"""baseline

Revision ID: 0001_baseline
Revises:
Create Date: 2026-12-02 00:00:00

基线条目：M0 不建业务表，M1 的首个迁移以此为父版本。
"""

from __future__ import annotations

from collections.abc import Sequence

revision: str = "0001_baseline"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """基线不修改数据库结构。"""


def downgrade() -> None:
    """基线无需回退操作。"""
