import re
from typing import Literal
from urllib.parse import parse_qsl, unquote, urlsplit

from pydantic import SecretStr, ValidationError, ValidationInfo, field_validator
from pydantic_settings import BaseSettings

PLACEHOLDERS = {"change-me", "changeme", "placeholder", "replace-me", "your-password"}
PLACEHOLDER_HOSTS = {"example.com", "example.net", "example.org", "your-domain", "your-host"}
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def is_placeholder(value: str) -> bool:
    return value.lower() in PLACEHOLDERS or bool(re.fullmatch(r"<[a-zA-Z_][a-zA-Z0-9 _-]*>", value))


def is_placeholder_host(value: str) -> bool:
    name = value.rstrip(".")
    return name in PLACEHOLDER_HOSTS or name.endswith((".example", ".invalid"))


class DatabaseSettings(BaseSettings):
    database_url: SecretStr

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: SecretStr) -> SecretStr:
        raw = value.get_secret_value()
        url = urlsplit(raw)
        if (
            url.scheme not in {"postgresql", "postgres"}
            or not url.hostname
            or not url.username
            or not url.path.removeprefix("/")
            or url.fragment
            or url.port == 0
            or any(char.isspace() or char in "<>" for char in raw)
            or is_placeholder_host(url.hostname)
            or any(is_placeholder(unquote(part)) for part in (
                url.hostname, url.username, url.password or "", url.path[1:]
            ))
            or any(key in {"host", "hostaddr", "port", "service", "dbname", "user", "password"}
                   for key, _ in parse_qsl(url.query))
        ):
            raise ValueError("use a PostgreSQL connection URI")
        return value


class Settings(DatabaseSettings):
    app_env: Literal["development", "test", "production"] = "production"
    public_origin: str
    release_sha: str

    @field_validator("public_origin")
    @classmethod
    def validate_origin(cls, value: str, info: ValidationInfo) -> str:
        url = urlsplit(value)
        if (
            url.scheme not in {"http", "https"}
            or not url.hostname
            or url.username is not None
            or url.path
            or url.query
            or url.fragment
            or url.port == 0
            or value != f"{url.scheme}://{url.netloc}"
            or any(char in "<>" for char in value)
            or is_placeholder_host(url.hostname)
            or any(char.isspace() for char in value)
        ):
            raise ValueError("use a canonical origin")
        if url.scheme == "http" and (
            info.data.get("app_env") == "production" or url.hostname not in LOOPBACK
        ):
            raise ValueError("use HTTPS in production")
        return value

    @field_validator("release_sha")
    @classmethod
    def validate_sha(cls, value: str) -> str:
        if not re.fullmatch(r"[a-f0-9]{40}", value) or value == "0" * 40:
            raise ValueError("use a full Git SHA")
        return value


def settings_error(error: ValidationError) -> str:
    keys = sorted({str(item["loc"][0]).upper() for item in error.errors()})
    return "Invalid or missing settings: " + ", ".join(keys)
