from pathlib import Path

import pytest

from app.config import DATA_DIR, load_settings


def test_defaults():
    settings = load_settings({})
    assert settings.database_path == DATA_DIR / "pick-and-roll.db"
    assert settings.refresh_enabled
    assert not settings.sample_data
    assert not settings.cookie_secure


def test_sample_data_has_its_own_file():
    assert load_settings({"SAMPLE_DATA": "true"}).database_path == DATA_DIR / "sample.db"


def test_values():
    settings = load_settings(
        {
            "DATABASE_PATH": "/tmp/x.db",
            "REFRESH_ENABLED": "false",
            "REFRESH_SECONDS": "120",
            "COOKIE_SECURE": "1",
            "SESSION_DAYS": "7",
        }
    )
    assert settings.database_path == Path("/tmp/x.db")
    assert (settings.refresh_enabled, settings.refresh_seconds) == (False, 120)
    assert (settings.cookie_secure, settings.session_days) == (True, 7)


@pytest.mark.parametrize(
    "env", [{"REFRESH_ENABLED": "maybe"}, {"REFRESH_SECONDS": "1"}, {"SESSION_DAYS": "x"}]
)
def test_mistakes_are_reported(env):
    with pytest.raises(ValueError, match=next(iter(env))):
        load_settings(env)
