"""数据库脚手架测试：创建引擎与请求会话时不建立真实连接。"""

from __future__ import annotations

from app.db import get_db, get_engine, get_session_factory


def test_engine_is_configured_for_mysql_without_connecting() -> None:
    engine = get_engine()

    assert engine.dialect.name == "mysql"
    assert "Connections in pool: 0" in engine.pool.status()
    engine.dispose()


def test_session_factory_binds_engine_and_get_db_closes_session() -> None:
    factory = get_session_factory()
    assert factory.kw["bind"] is get_engine()

    generator = get_db()
    session = next(generator)

    assert session.bind is get_engine()
    generator.close()
