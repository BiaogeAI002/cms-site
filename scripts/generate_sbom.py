"""从 requirements.lock 生成 CycloneDX JSON。"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))


def main() -> int:
    from app.sbom import write_sbom

    parser = argparse.ArgumentParser()
    parser.add_argument("--requirements", type=Path, default=Path("requirements.lock"))
    parser.add_argument("--output", type=Path, default=Path("sbom.cdx.json"))
    args = parser.parse_args()
    write_sbom(args.requirements, args.output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
