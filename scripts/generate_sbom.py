"""从 requirements.lock 生成 CycloneDX JSON。"""

from __future__ import annotations

import argparse
from pathlib import Path

from app.sbom import write_sbom


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--requirements", type=Path, default=Path("requirements.lock"))
    parser.add_argument("--output", type=Path, default=Path("sbom.cdx.json"))
    args = parser.parse_args()
    write_sbom(args.requirements, args.output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
