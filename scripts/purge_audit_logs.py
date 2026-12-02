"""按配置的合规保留窗口批量清理审计日志。"""

from __future__ import annotations


def main() -> int:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.audit import purge_audit_logs
    from app.config import get_settings
    from app.db import get_session_factory

    settings = get_settings()
    if settings.audit_cleanup_database_url:
        engine = create_engine(settings.audit_cleanup_database_url, pool_pre_ping=True)
        factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    else:
        engine = None
        factory = get_session_factory()
    with factory() as db:
        deleted = purge_audit_logs(
            db,
            retention_days=settings.audit_retention_days,
        )
    if engine is not None:
        engine.dispose()
    print(f"deleted={deleted}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
