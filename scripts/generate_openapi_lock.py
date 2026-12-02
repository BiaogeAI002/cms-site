#!/usr/bin/env python3
"""从 contracts/openapi.yaml 生成 contracts/openapi.lock.json。

锁文件是契约的确定性快照：CI 重新生成后逐字节比较，任何未同步的契约修改都会变红。
修改契约后执行 `make openapi`，不要手工编辑锁文件。
"""

from __future__ import annotations

from contract_lib import (
    LOCK_PATH,
    ROOT,
    canonical_lock,
    iter_operations,
    load_contract,
    render_lock,
)


def main() -> int:
    spec, digest = load_contract()
    lock = canonical_lock(spec, digest)
    LOCK_PATH.write_text(render_lock(lock), encoding="utf-8")
    operation_count = sum(1 for _ in iter_operations(spec))
    print(
        f"已生成 {LOCK_PATH.relative_to(ROOT)}"
        f"（operations={operation_count}，sha256={digest[:12]}…）"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
