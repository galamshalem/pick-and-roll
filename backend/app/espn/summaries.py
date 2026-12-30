"""One finished game: points by period, the best players, and what was unusual."""

import re
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from app.clock import eastern_date
from app.database import lock_for_writing
from app.espn.client import EspnClient, UnusableAnswer
from app.espn.exits import exits_in_report
from app.espn.saving import run_import
from app.models import Game, GameDetails

COMEBACK = 15
LAST_SECONDS = 10
EJECTION = "517"
FLAGRANT_FOULS = ("32", "33")  # types 1 and 2

UNREADABLE = (AttributeError, IndexError, KeyError, StopIteration, TypeError, ValueError)
Json = dict[str, Any]
SIDES = ("home", "away")


class NoDetails(UnusableAnswer):
    """The game isn't complete there, or we can't read it."""


@dataclass(frozen=True)
class DetailsData:
    periods: list[Json]
    home_best: Json
    away_best: Json
    events: list[Json]
    players: dict[str, Json]  # who played: {"name", "side"} by id
    benched: list[str]  # who could have played: their ids
    has_report: bool

    @property
    def score(self) -> tuple[int, int]:
        return sum(p["home"] for p in self.periods), sum(p["away"] for p in self.periods)


# The box score


@dataclass(frozen=True)
class _Line:
    id: str
    name: str
    side: str
    played: bool
    benched: bool
    ejected: bool
    stats: dict[str, int]


def _numbers(keys: list[str], values: list[str]) -> dict[str, int]:
    """Every number by its name. "5-13" under "made-attempted" are two of them."""
    found = {}
    for key, value in zip(keys, values, strict=True):
        names, numbers = key.split("-"), value.split("-")
        if key in ("minutes", "plusMinus"):
            continue
        for name, number in zip(names, numbers, strict=True):
            found[name] = int(number)
    return found


def _is_coachs_decision(reason: Any) -> bool:
    """Others who didn't play have an injury here, such as "LEFT THIGH"."""
    return isinstance(reason, str) and reason.strip().upper() in (
        "COACH'S DECISION",
        "COACH\N{RIGHT SINGLE QUOTATION MARK}S DECISION",
    )


def _box_score(payload: Json, side_of_team: dict[str, str]) -> list[_Line]:
    lines = []
    for team in payload["boxscore"]["players"]:
        side = side_of_team[str(team["team"]["id"])]
        table = team["statistics"][0]
        for row in table["athletes"]:
            values = row.get("stats") or []
            played = bool(values) and row.get("didNotPlay") is not True
            lines.append(
                _Line(
                    id=str(int(row["athlete"]["id"])),
                    name=str(row["athlete"]["displayName"]),
                    side=side,
                    played=played,
                    benched=not played and _is_coachs_decision(row.get("reason")),
                    ejected=row.get("ejected") is True,
                    stats=_numbers(table["keys"], values) if played else {},
                )
            )
    return lines


def _game_score(stats: dict[str, int]) -> float:
    """John Hollinger's Game Score, in tenths to compare whole numbers."""
    return (
        10 * stats["points"]
        + 4 * stats["fieldGoalsMade"]
        - 7 * stats["fieldGoalsAttempted"]
        - 4 * (stats["freeThrowsAttempted"] - stats["freeThrowsMade"])
        + 7 * stats["offensiveRebounds"]
        + 3 * stats["defensiveRebounds"]
        + 10 * stats["steals"]
        + 7 * stats["assists"]
        + 7 * stats["blocks"]
        - 4 * stats["fouls"]
        - 10 * stats["turnovers"]
    )


def _best(lines: list[_Line], side: str) -> Json:
    of_team = [line for line in lines if line.side == side and line.played]
    best = max(
        of_team, key=lambda line: (_game_score(line.stats), line.stats["points"], -int(line.id))
    )
    return {
        "id": best.id,
        "name": best.name,
        "points": best.stats["points"],
        "rebounds": best.stats["rebounds"],
        "assists": best.stats["assists"],
    }


# The plays


def _seconds(clock: str) -> float:
    minutes, _, seconds = clock.rpartition(":")
    return 60 * int(minutes or 0) + float(seconds)


def _time(play: Json) -> tuple[int, str]:
    clock = str(play["clock"]["displayValue"])
    if not re.fullmatch(r"\d{1,2}:\d{2}|\d{1,2}(?:\.\d+)?", clock):
        raise ValueError(f"bad clock {clock!r}")
    return int(play["period"]["number"]), clock


def _event(kind: str, side: str | None = None, **facts: Any) -> Json:
    empty = dict.fromkeys(("player", "period", "clock", "body_part", "points", "overtimes"))
    return {"kind": kind, "side": side, **empty, **facts}


def _person(line: _Line) -> Json:
    return {"id": line.id, "name": line.name}


def _scores(plays: list[Json], periods: list[Json]) -> list[tuple[int, int]] | None:
    """Every score of the game in order, or None if a play is missing or the scores disagree.

    ESPN's plays aren't always in order, so they are ordered by the points."""
    try:
        seen = {(int(play["homeScore"]), int(play["awayScore"])) for play in plays} | {(0, 0)}
    except UNREADABLE:
        return None
    scores = sorted(seen, key=sum)
    for (home, away), (next_home, next_away) in zip(scores, scores[1:], strict=False):
        more = (next_home - home, next_away - away)
        if min(more) != 0 or not 1 <= max(more) <= 3:
            return None
    at_end = (0, 0)
    for period in periods:
        at_end = (at_end[0] + period["home"], at_end[1] + period["away"])
        if at_end not in seen:
            return None
    return scores if scores[-1] == at_end else None


def _comeback(scores: list[tuple[int, int]], winner: str) -> list[Json]:
    sign = 1 if winner == "away" else -1
    behind = max(sign * (home - away) for home, away in scores)
    return [_event("comeback", winner, points=behind)] if behind >= COMEBACK else []


def _late_winner(
    plays: list[Json],
    scores: list[tuple[int, int]],
    winner: str,
    last: int,
    people: dict[str, _Line],
) -> list[Json]:
    """The points that put the winner ahead for good."""
    sign = 1 if winner == "home" else -1
    number = len(scores)
    while number and sign * (scores[number - 1][0] - scores[number - 1][1]) > 0:
        number -= 1
    deciding = scores[number]
    for play in plays:
        score = (int(play["homeScore"]), int(play["awayScore"]))
        if score == deciding and play.get("scoringPlay") is True:
            period, clock = _time(play)
            scorer = people.get(_participant(play))
            if period != last or _seconds(clock) > LAST_SECONDS:
                return []
            if scorer is None or scorer.side != winner:
                return []
            return [
                _event("late_winner", winner, player=_person(scorer), period=period, clock=clock)
            ]
    return []


def _participant(play: Json) -> str:
    people = play.get("participants") or []
    return str(people[0]["athlete"]["id"]) if people else ""


def _calls(plays: list[Json], lines: list[_Line], side_of_team: dict[str, str]) -> list[Json]:
    """Ejections, then flagrant fouls. A free throw after a flagrant foul has a type of its own."""
    people = {line.id: line for line in lines}
    ejections: dict[str, Json] = {}
    fouls = []
    for number, play in enumerate(plays):
        try:
            type_id = str(play["type"]["id"])
            if type_id != EJECTION and type_id not in FLAGRANT_FOULS:
                continue
            person = people.get(_participant(play))
            team_id = str((play.get("team") or {}).get("id"))
            period, clock = _time(play)
        except UNREADABLE:  # one strange play must not cost the rest
            continue
        side = person.side if person else side_of_team.get(team_id)
        event = _event(
            "ejection" if type_id == EJECTION else "flagrant_foul",
            side,
            player=_person(person) if person else None,
            period=period,
            clock=clock,
        )
        if type_id == EJECTION and side:  # without a player it was a coach
            ejections.setdefault(person.id if person else f"play {number}", event)
        elif person:
            fouls.append(event)
    for line in lines:
        if line.ejected and line.id not in ejections:
            ejections[line.id] = _event("ejection", line.side, player=_person(line))

    def by_time(event: Json) -> tuple[int, float]:
        if event["period"] is None:
            return 99, 0
        return event["period"], -_seconds(event["clock"])

    return sorted(ejections.values(), key=by_time) + sorted(fouls, key=by_time)


def _injuries(payload: Json, lines: list[_Line], tipoff_at: datetime) -> tuple[bool, list[Json]]:
    article = payload.get("article")
    story = article.get("story") if isinstance(article, dict) else None
    # Before the report there can be a preview of the game in its place.
    if not isinstance(story, str) or not story.strip() or article.get("type") != "Recap":
        return False, []
    people = {line.id: line for line in lines}
    played = {line.id for line in lines if line.played}
    names = {line.id: line.name for line in lines}
    exits = exits_in_report(story, names, played, eastern_date(tipoff_at))
    return True, [
        _event("injury", people[id_].side, player=_person(people[id_]), body_part=part)
        for id_, part in exits.items()
    ]


# All together


def parse_summary(payload: Json, espn_id: str) -> DetailsData:
    try:
        return _parse(payload, espn_id)
    except UNREADABLE as error:
        raise NoDetails(f"Can't read ESPN's summary of game {espn_id}: {error!r}") from error


def _parse(payload: Json, espn_id: str) -> DetailsData:
    header = payload["header"]
    competition = header["competitions"][0]
    if str(header["id"]) != espn_id:
        raise NoDetails(f"ESPN sent another game's summary for game {espn_id}")
    if competition["status"]["type"].get("completed") is not True:
        raise NoDetails(f"Game {espn_id} isn't over in its summary yet")
    teams = {team["homeAway"]: team for team in competition["competitors"]}
    points = {
        side: [int(score["displayValue"]) for score in teams[side]["linescores"]] for side in SIDES
    }
    periods = [
        {"home": home, "away": away}
        for home, away in zip(points["home"], points["away"], strict=True)
    ]
    final = {side: int(teams[side]["score"]) for side in SIDES}
    if len(periods) < 4 or any(sum(points[side]) != final[side] for side in SIDES):
        raise NoDetails(f"The periods of game {espn_id} don't add up to its score yet")
    winner = max(SIDES, key=lambda side: final[side])
    side_of_team = {str(teams[side]["team"]["id"]): side for side in SIDES}
    lines = _box_score(payload, side_of_team)
    bests = [_best(lines, side) for side in SIDES]

    plays = payload.get("plays") or []
    events = []
    if len(periods) > 4:
        events.append(_event("overtime", overtimes=len(periods) - 4))
    scores = _scores(plays, periods)
    if scores is not None:
        people = {line.id: line for line in lines}
        events += _comeback(scores, winner)
        with suppress(*UNREADABLE):  # like a play without a clock
            events += _late_winner(plays, scores, winner, len(periods), people)
    has_report, injuries = _injuries(payload, lines, datetime.fromisoformat(competition["date"]))
    events += injuries + _calls(plays, lines, side_of_team)
    return DetailsData(
        periods=periods,
        home_best=bests[0],
        away_best=bests[1],
        events=events,
        players={line.id: {"name": line.name, "side": line.side} for line in lines if line.played},
        benched=[line.id for line in lines if line.benched],
        has_report=has_report,
    )


def save_details(db: Session, game_id: str, data: DetailsData, now: datetime) -> int:
    lock_for_writing(db)
    game = db.get(Game, game_id)
    if game is None or game.status != "final" or (game.home_score, game.away_score) != data.score:
        raise NoDetails(f"The summary of game {game_id} doesn't fit the result we have")
    events, has_report = data.events, data.has_report
    old = db.get(GameDetails, game_id)
    if old is not None and old.has_report and not has_report:
        # ESPN's report is missing this time. Keep what it said.
        hurt = [event for event in old.events if event["kind"] == "injury"]
        before = [e for e in events if e["kind"] in ("overtime", "comeback", "late_winner")]
        events, has_report = [*before, *hurt, *events[len(before) :]], True
    db.merge(
        GameDetails(
            game_id=game_id,
            read_at=now,
            has_report=has_report,
            home_score=data.score[0],
            away_score=data.score[1],
            periods=data.periods,
            home_best=data.home_best,
            away_best=data.away_best,
            events=events,
            players=data.players,
            benched=data.benched,
        )
    )
    return 1


def import_details(
    db: Session, client: EspnClient, game_id: str, espn_id: str, now: datetime
) -> int:
    return run_import(
        db,
        lambda: client.summary(espn_id),
        lambda payload: save_details(db, game_id, parse_summary(payload, espn_id), now),
    )


def save_benched(db: Session, game_id: str, data: DetailsData) -> int:
    lock_for_writing(db)
    row = db.get(GameDetails, game_id)
    if row is None or (row.home_score, row.away_score) != data.score:
        raise NoDetails(f"The summary of game {game_id} doesn't fit the details we have")
    row.benched = data.benched
    return 1


def import_benched(db: Session, client: EspnClient, game_id: str, espn_id: str) -> int:
    """Only who was on the bench, for a game read before we kept that. The rest stays as it was."""
    return run_import(
        db,
        lambda: client.summary(espn_id),
        lambda payload: save_benched(db, game_id, parse_summary(payload, espn_id)),
    )
