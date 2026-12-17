import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher

from core.config import settings

# --- Password Hashing ---
password_hash = PasswordHash(
    (
        Argon2Hasher(),
        BcryptHasher(),
    )
)


def verify_password(
    plain_password: str, hashed_password: str
) -> tuple[bool, str | None]:
    return password_hash.verify_and_update(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return password_hash.hash(password)


# --- JWT Encoding and Decoding ---
ALGORITHM = "HS256"


def create_access_token(
    subject: str | Any,
    expires_delta: timedelta | None = None,
    *,
    version: int = 0,
) -> str:
    """Encodes a signed JWT access token containing the subject and expiration."""
    if expires_delta:
        expire = datetime.now(UTC) + expires_delta
    else:
        expire = datetime.now(UTC) + timedelta(
            minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
        )

    to_encode = {
        "exp": expire,
        "sub": str(subject),
        "type": "access",
        "version": version,
    }
    return jwt.encode(
        to_encode,
        settings.APP_KEY.get_secret_value(),
        algorithm=settings.JWT_ALGORITHM,
    )


def create_refresh_token(
    subject: str | Any, expires_delta: timedelta | None = None
) -> str:
    """Encodes a signed JWT refresh token with an extended expiration period."""
    if expires_delta:
        expire = datetime.now(UTC) + expires_delta
    else:
        expire = datetime.now(UTC) + timedelta(
            days=settings.REFRESH_TOKEN_EXPIRE_DAYS
        )

    to_encode = {"exp": expire, "sub": str(subject), "type": "refresh"}
    return jwt.encode(
        to_encode,
        settings.APP_KEY.get_secret_value(),
        algorithm=settings.JWT_ALGORITHM,
    )


def decode_token(token: str) -> dict[str, Any] | None:
    """Decodes and verifies a JWT token signature and expiration.

    Returns the payload dictionary if valid, or None if invalid/expired.
    """
    try:
        payload = jwt.decode(
            token,
            settings.APP_KEY.get_secret_value(),
            algorithms=[settings.JWT_ALGORITHM],
        )
        return payload
    except jwt.PyJWTError:
        return None


def verify_token_type(payload: dict[str, Any], expected_type: str) -> bool:
    """Ensures a decoded token payload matches the expected token type ('access' or 'refresh')."""
    return payload.get("type") == expected_type


# --- Access Tokens ---
def generate_access_key(secret_key: str) -> tuple[str, str, str]:
    """Returns (raw_key, key_prefix, key_hash)."""
    token = secrets.token_urlsafe(24)
    raw_key = f"sk_live_{token}"
    key_prefix = raw_key[:16]
    key_hash = hash_access_key(raw_key, secret_key)
    return raw_key, key_prefix, key_hash


def hash_access_key(raw_key: str, secret_key: str) -> str:
    return hmac.new(
        secret_key.encode("utf-8"),
        raw_key.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_access_key(raw_key: str, stored_hash: str, secret_key: str) -> bool:
    computed_hash = hash_access_key(raw_key, secret_key)
    return hmac.compare_digest(computed_hash, stored_hash)
