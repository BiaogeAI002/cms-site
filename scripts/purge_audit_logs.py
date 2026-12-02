"""按配置的合规保留窗口批量清理审计日志。"""

from __future__ import annotations

from app.audit import purge_audit_logs
from app.config import get_settings
from app.db import get_session_factory


def main() -> int:
    settings = get_settings()
    with get_session_factory()() as db:
        deleted = purge_audit_logs(
            db,
            retention_days=settings.audit_retention_days,
        )
    print(f"deleted={deleted}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
