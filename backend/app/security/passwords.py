"""Argon2id 密码哈希与固定成本的未知账号校验。"""

from __future__ import annotations

from threading import BoundedSemaphore

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from argon2.low_level import Type

_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=19_456,
    parallelism=1,
    hash_len=32,
    salt_len=16,
    type=Type.ID,
)
_dummy_hash = _hasher.hash("cms-site-dummy-password-not-for-login")
_verify_slots = BoundedSemaphore(value=4)


def hash_password(password: str) -> str:
    """生成带随机盐的 Argon2id 哈希。"""
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    """校验密码；未知账号也执行 Argon2 验证以降低时序差异。"""
    candidate_hash = password_hash or _dummy_hash
    with _verify_slots:
        try:
            return _hasher.verify(candidate_hash, password) and password_hash is not None
        except (VerifyMismatchError, VerificationError, InvalidHashError):
            return False


def needs_rehash(password_hash: str) -> bool:
    """判断旧密码哈希是否需要按当前参数升级。"""
    return _hasher.check_needs_rehash(password_hash)
