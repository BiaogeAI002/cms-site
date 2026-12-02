"""根据锁定依赖生成最小 CycloneDX SBOM。"""

from __future__ import annotations

import hashlib
import json
import uuid
from pathlib import Path
from typing import Any


def _normalize_name(name: str) -> str:
    return name.strip().lower().replace("_", "-")


def build_sbom(lock_path: Path) -> dict[str, Any]:
    components: list[dict[str, Any]] = []
    for raw_line in lock_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith("-"):
            continue
        if "==" not in line:
            raise ValueError(f"依赖锁文件行格式无效：{line}")
        name, version = line.split("==", 1)
        normalized = _normalize_name(name)
        components.append(
            {
                "type": "library",
                "name": normalized,
                "version": version,
                "purl": f"pkg:pypi/{normalized}@{version}",
            }
        )
    if not components:
        raise ValueError("依赖锁文件为空")
    ordered = sorted(components, key=lambda item: (item["name"], item["version"]))
    fingerprint = hashlib.sha256(
        "\n".join(f"{item['name']}=={item['version']}" for item in ordered).encode("utf-8")
    ).digest()
    root_ref = "pkg:pypi/cms-site-backend@0.1.0"
    return {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, fingerprint.hex())}",
        "version": 1,
        "metadata": {
            "component": {
                "type": "application",
                "name": "cms-site-backend",
                "version": "0.1.0",
                "bom-ref": root_ref,
            }
        },
        "components": ordered,
        "dependencies": [
            {
                "ref": root_ref,
                "dependsOn": [item["purl"] for item in ordered],
            }
        ],
    }


def write_sbom(lock_path: Path, output_path: Path) -> None:
    output_path.write_text(
        json.dumps(build_sbom(lock_path), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
