"""Local account passwords and opaque, server-side session tokens."""
import hashlib
import hmac
import secrets
import re
import base64

USERNAME_RE = re.compile(r'^[A-Za-z0-9_.-]{3,32}$')


def valid_username(name: str) -> bool:
    return bool(USERNAME_RE.fullmatch(name))


def password_hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8,p=1,dklen=32)
    return 'scrypt$'+base64.b64encode(salt).decode()+'$'+base64.b64encode(digest).decode()


def check_password(password: str, stored: str) -> bool:
    try:
        kind, salt, expected = stored.split('$')
        if kind != 'scrypt': return False
        digest = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=2**14,r=8,p=1,dklen=32)
        return hmac.compare_digest(digest,base64.b64decode(expected))
    except (ValueError, TypeError): return False


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
