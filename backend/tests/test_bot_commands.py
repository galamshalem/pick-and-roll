"""The commands: importing seasons, tuning, and the one test. None opens the real test season."""

import json
import random
import shutil
from dataclasses import replace

import pytest

from app.bot import history, report, tune
from app.bot.evaluation import evaluate
from app.bot.history import (
    HISTORY_DIR,
    HistoryError,
    check_totals,
    read_season,
    season_path,
    write_season,
)
from app.bot.model import forecast_games
from app.bot.report import ReportError, run_test
from app.bot.settings import FINAL_SETTINGS, TEST_SEASON, TUNING_SEASONS
from app.espn import EspnError
from app.nba import parse_season, season_label
from tests.test_espn import event, final

FAKE_SEASON = 2099


class FakeEspn:
    def __init__(self, months=None):
        self.months = months or {}
        self.requests = []

    def scoreboard(self, month):
        self.requests.append(month)
        return {"events": self.months.get(month, [])}


@pytest.fixture(autouse=True)
def no_pause(monkeypatch):
    monkeypatch.setattr(history.time, "sleep", lambda _: None)


@pytest.fixture
def folder(tmp_path):
    """The real tuning files, and a used season under another name as the "test" season."""
    copy = tmp_path / "history"
    copy.mkdir()
    for season in (2023, 2024, 2025):
        shutil.copy(season_path(season), copy)
    # 2022-23 has no February 29, so its dates also exist 76 years later.
    used = [replace(g, date=g.date.replace(year=g.date.year + 76)) for g in read_season(2023)]
    write_season(season_path(FAKE_SEASON, copy), used)
    return copy


@pytest.fixture
def run(folder, tmp_path):
    def test(settings=FINAL_SETTINGS, client=None, **options):
        return run_test(
            client or FakeEspn(),
            settings,
            FAKE_SEASON,
            folder,
            tmp_path / "bot-report.json",
            **options,
        )

    return test


# Season names


def test_season_names():
    assert season_label(2025) == "2024-25"
    assert season_label(2100) == "2099-00"
    assert parse_season("2024-25") == 2025
    for bad in ("2024", "2024-26", "24-25", "2024-2025", ""):
        with pytest.raises(ValueError, match="not a season"):
            parse_season(bad)


# Past seasons


@pytest.mark.parametrize("season", [2023, 2024, 2025])
def test_committed_seasons_are_complete(season):
    games = read_season(season)
    assert check_totals(games) == []
    assert games == sorted(games, key=lambda game: game.tipoff_at)
    assert {game.season_type for game in games} == {2, 3, 5}
    assert all(game.counts == (game.season_type == 2) for game in games if not game.neutral_site)


def test_import(tmp_path, capsys):
    changes = {"season": {"year": 2024, "type": 2}}
    first = final(id="1", date="2023-10-25T02:00Z", **changes)
    last = final("90", "100", id="2", date="2024-04-01T00:00Z", **changes)
    espn = FakeEspn(
        {
            "202310": [first, final(id="9", season={"year": 2024, "type": 1})],
            "202311": [first],  # sent twice
            "202404": [last, event(id="3", **changes)],
            "202406": [final(id="8", season={"year": 2023, "type": 2})],
        }
    )
    assert history.main(["2023-24"], espn, tmp_path) == 0
    assert espn.requests == [
        *("202310", "202311", "202312", "202401", "202402"),
        *("202403", "202404", "202405", "202406"),
    ]
    games = read_season(2024, tmp_path)
    assert [str(game.date) for game in games] == ["2023-10-24", "2024-03-31"]  # US Eastern
    assert [game.home_won for game in games] == [True, False]
    output = capsys.readouterr().out
    assert "2 regular-season games, not 1230" in output
    assert "team 18 has 2 games, not 82" in output


def test_import_refuses_the_test_season(tmp_path):
    espn = FakeEspn()
    with pytest.raises(SystemExit):
        history.main([season_label(TEST_SEASON)], espn, tmp_path)
    assert espn.requests == []


def test_import_failure_writes_nothing(tmp_path):
    class Down:
        def scoreboard(self, _month):
            raise EspnError("down")

    assert history.main(["2023-24"], Down(), tmp_path) == 1
    assert list(tmp_path.iterdir()) == []


def test_missing_season(tmp_path):
    with pytest.raises(HistoryError):
        read_season(2024, tmp_path)


# Tuning


def test_tuning_gives_the_final_settings(monkeypatch, capsys):
    opened = []

    def spy(season, folder):
        opened.append(season)
        return read_season(season, folder)

    monkeypatch.setattr(tune, "read_season", spy)
    assert tune.main() == 0
    output = capsys.readouterr().out
    assert "The same as FINAL_SETTINGS" in output
    assert "WARNING" not in output  # nothing at the edge of its range
    assert opened == [2023, *TUNING_SEASONS]


def test_a_version_must_be_better_in_both_seasons():
    def version(*scores):
        blank = evaluate(read_season(2024), forecast_games(read_season(2024), FINAL_SETTINGS), 0.5)
        return tune.Version(
            "", FINAL_SETTINGS, (), tuple(replace(blank, brier_score=score) for score in scores)
        )

    simple = version(0.2200, 0.2200)
    assert tune.is_clearly_better(version(0.2190, 0.2190), simple)
    assert not tune.is_clearly_better(version(0.2100, 0.2199), simple)
    assert not tune.is_clearly_better(version(0.2100, 0.2210), simple)


# The test


def test_report(run, folder, tmp_path):
    path = tmp_path / "bot-report.json"
    result = run()
    text = path.read_text()
    assert json.loads(text) == result
    assert result["setup"]["settings"]["k"] == FINAL_SETTINGS.k
    summary = result["report"]
    assert (summary["season"], summary["games"]) == ("2098-99", 1230)
    assert summary["tuned_on"] == ["2023-24", "2024-25"]

    # The same numbers, put together by hand.
    seasons = [read_season(season, folder) for season in (2023, 2024, 2025, FAKE_SEASON)]
    forecasts = forecast_games([game for season in seasons for game in season], FINAL_SETTINGS)
    tuning = [game for season in seasons[1:3] for game in season if game.counts]
    rate = sum(game.home_won for game in tuning) / len(tuning)
    expected = evaluate(seasons[3], forecasts[-len(seasons[3]) :], rate)
    assert summary["brier_score"] == round(expected.brier_score, 4)
    assert summary["accuracy"] == round(expected.accuracy, 4)
    assert summary["home_rate_brier_score"] == round(expected.home_rate_brier_score, 4)

    assert run() == result  # again: the same result, and the same file
    assert path.read_text() == text


def test_other_settings_are_refused_before_the_season_is_opened(run, folder, tmp_path):
    path = tmp_path / "bot-report.json"
    run()
    text = path.read_text()
    season_path(FAKE_SEASON, folder).unlink()
    espn = FakeEspn()
    with pytest.raises(ReportError, match="other settings"):
        run(replace(FINAL_SETTINGS, k=21), espn)
    assert espn.requests == []
    assert path.read_text() == text


def test_changed_games_do_not_replace_the_report(run, folder, tmp_path):
    run()
    text = (tmp_path / "bot-report.json").read_text()
    games = read_season(FAKE_SEASON, folder)
    games[0] = replace(games[0], home_score=games[0].away_score, away_score=games[0].home_score)
    write_season(season_path(FAKE_SEASON, folder), games)
    with pytest.raises(ReportError, match="not the same"):
        run()
    assert (tmp_path / "bot-report.json").read_text() == text


def test_incomplete_season_is_not_scored(run, folder, tmp_path):
    games = read_season(FAKE_SEASON, folder)
    write_season(season_path(FAKE_SEASON, folder), games[1:])
    with pytest.raises(ReportError, match="1229 regular-season games"):
        run()
    assert not (tmp_path / "bot-report.json").exists()
    assert run(allow_incomplete=True)["report"]["games"] == 1229


def test_missing_season_is_imported(run, folder):
    path = season_path(FAKE_SEASON, folder)
    path.unlink()
    espn = FakeEspn(
        {"209901": [final(id="1", date="2099-01-05T01:00Z", season={"year": 2099, "type": 2})]}
    )
    with pytest.raises(ReportError, match="not complete"):
        run(client=espn)
    assert len(espn.requests) == 9
    assert not path.exists()
    assert run(client=espn, allow_incomplete=True)["report"]["games"] == 1
    assert path.exists()


def test_a_tuning_season_cannot_be_the_test(folder):
    with pytest.raises(ReportError, match="after every season"):
        report.build_report(FINAL_SETTINGS, 2025, folder)


# GET /bot/report


def test_no_report_yet(client):
    response = client.get("/api/bot/report")
    assert response.status_code == 404
    assert response.json()["code"] == "not_measured"


def test_report_endpoint(client, run):
    # `run` and the app of this test share one temporary folder.
    expected = run()["report"]
    response = client.get("/api/bot/report")
    assert response.status_code == 200
    assert response.json() == expected
    assert expected["accuracy"] > expected["always_home_accuracy"]


def test_a_random_season_cannot_be_predicted(folder):
    """If results are coin tosses, a bot that looks good must be looking at them."""
    rng = random.Random(7)
    seasons = []
    for season in (2023, 2024, 2025):
        games = []
        for game in read_season(season, folder):
            low, high = sorted((game.home_score, game.away_score))
            home, away = (high, low) if rng.random() < 0.5 else (low, high)
            games.append(replace(game, home_score=home, away_score=away))
        seasons.append(games)
    for result in tune.evaluate_seasons(seasons, FINAL_SETTINGS):
        assert 0.45 < result.accuracy < 0.55
        assert result.brier_score > 0.25


def test_history_folder_has_only_seasons_that_may_be_used():
    allowed = {f"{season_label(season)}.csv" for season in (2023, 2024, 2025, TEST_SEASON)}
    assert {path.name for path in HISTORY_DIR.glob("*.csv")} <= allowed
