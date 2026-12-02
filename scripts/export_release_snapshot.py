"""导出 active release 的 content.json 供生产 build:release 使用。"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))


def main() -> int:
    from app.cms.publishing.exporter import export_active_release_snapshot
    from app.config import get_settings
    from app.db import get_session_factory

    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    settings = get_settings()
    with get_session_factory()() as db:
        exported = export_active_release_snapshot(db, settings, args.output)
    print(
        f"release_id={exported.release_id} sha256={exported.sha256} "
        f"size_bytes={exported.size_bytes} output={exported.output_path}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
