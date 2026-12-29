from pathlib import Path

import pytest

from app.config import DATA_DIR, load_settings


def test_defaults():
    settings = load_settings({})
    assert settings.database_path == DATA_DIR / "pick-and-roll.db"
    assert settings.refresh_enabled
    assert not settings.sample_data
    assert not settings.cookie_secure
    assert not settings.trust_forwarded_for
    assert settings.registrations_per_hour == 30


def test_sample_data_has_its_own_file():
    assert load_settings({"SAMPLE_DATA": "true"}).database_path == DATA_DIR / "sample.db"


def test_database_folder():
    """Sample and real games keep their own files, and the app's own data stays where it is."""
    real = load_settings({"DATABASE_DIR": "/data"})
    sample = load_settings({"DATABASE_DIR": " /data ", "SAMPLE_DATA": "true"})
    assert real.database_path == Path("/data/pick-and-roll.db")
    assert sample.database_path == Path("/data/sample.db")
    assert real.bot_report_path == DATA_DIR / "bot-report.json"


@pytest.mark.parametrize("empty", ["", "  "])
def test_empty_means_not_set(empty):
    assert load_settings({"DATABASE_DIR": empty, "DATABASE_PATH": empty}) == load_settings({})
    in_folder = load_settings({"DATABASE_DIR": "/data", "DATABASE_PATH": empty})
    assert in_folder.database_path == Path("/data/pick-and-roll.db")


def test_a_path_wins_over_a_folder():
    for sample in ("true", "false"):
        env = {"DATABASE_DIR": "/data", "DATABASE_PATH": "/tmp/x.db", "SAMPLE_DATA": sample}
        assert load_settings(env).database_path == Path("/tmp/x.db")


def test_values():
    settings = load_settings(
        {
            "DATABASE_PATH": "/tmp/x.db",
            "REFRESH_ENABLED": "false",
            "REFRESH_SECONDS": "120",
            "COOKIE_SECURE": "1",
            "SESSION_DAYS": "7",
            "TRUST_FORWARDED_FOR": "true",
            "TEST_REGISTRATIONS_PER_HOUR": "500",
        }
    )
    assert settings.database_path == Path("/tmp/x.db")
    assert (settings.refresh_enabled, settings.refresh_seconds) == (False, 120)
    assert (settings.cookie_secure, settings.session_days) == (True, 7)
    assert (settings.trust_forwarded_for, settings.registrations_per_hour) == (True, 500)


@pytest.mark.parametrize(
    "env", [{"REFRESH_ENABLED": "maybe"}, {"REFRESH_SECONDS": "1"}, {"SESSION_DAYS": "x"}]
)
def test_mistakes_are_reported(env):
    with pytest.raises(ValueError, match=next(iter(env))):
        load_settings(env)
