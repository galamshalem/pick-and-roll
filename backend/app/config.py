"""Settings, read from environment variables. Every default is safe for local use."""

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from app.limits import REGISTRATION

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
MIN_REFRESH_SECONDS = 15


@dataclass(frozen=True)
class Settings:
    database_path: Path = DATA_DIR / "pick-and-roll.db"
    refresh_enabled: bool = True
    refresh_seconds: int = 60
    sample_data: bool = False
    cookie_secure: bool = False
    session_days: int = 30
    trust_forwarded_for: bool = False
    registrations_per_hour: int = REGISTRATION.most
    bot_report_path: Path = DATA_DIR / "bot-report.json"


def _flag(env: Mapping[str, str], name: str, default: bool) -> bool:
    value = env.get(name, "").strip().lower()
    if not value:
        return default
    if value in {"1", "true", "yes", "on"}:
        return True
    if value in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"{name} must be true or false")


def _number(env: Mapping[str, str], name: str, default: int, minimum: int) -> int:
    value = env.get(name, "").strip()
    if not value:
        return default
    if not value.isdigit() or int(value) < minimum:
        raise ValueError(f"{name} must be a whole number of at least {minimum}")
    return int(value)


def load_settings(env: Mapping[str, str] = os.environ) -> Settings:
    sample_data = _flag(env, "SAMPLE_DATA", False)
    # Sample data gets its own file, so the demo never mixes with real games.
    default_name = "sample.db" if sample_data else "pick-and-roll.db"
    folder = env.get("DATABASE_DIR", "").strip()
    path = env.get("DATABASE_PATH", "").strip()
    return Settings(
        database_path=Path(path) if path else Path(folder or DATA_DIR) / default_name,
        refresh_enabled=_flag(env, "REFRESH_ENABLED", True),
        refresh_seconds=_number(env, "REFRESH_SECONDS", 60, MIN_REFRESH_SECONDS),
        sample_data=sample_data,
        cookie_secure=_flag(env, "COOKIE_SECURE", False),
        session_days=_number(env, "SESSION_DAYS", 30, 1),
        trust_forwarded_for=_flag(env, "TRUST_FORWARDED_FOR", False),
        registrations_per_hour=_number(env, "TEST_REGISTRATIONS_PER_HOUR", REGISTRATION.most, 1),
    )
