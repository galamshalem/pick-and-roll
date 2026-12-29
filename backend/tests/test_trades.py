"""News about trades: found by comparing rosters, and checked against the league's list.

trade.json holds real answers of ESPN, cut down: the rosters of three teams before and after the
trade of Dec 29, 2026, and some of the list of transactions, which didn't have that trade yet.
"""

import json
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx2 as httpx
import pytest
from sqlalchemy import delete, func, select

from app.backup import check, connect
from app.database import lock_for_writing
from app.espn import EspnClient, EspnError
from app.espn.saving import mark_done
from app.espn.teams import PlayerData, import_roster, save_roster
from app.espn.transactions import import_transactions, parse_transactions, save_transactions
from app.main import create_app
from app.models import Meta, PlayerMove, RosterPlayer, SeasonAverages, Trade, TradeClosed, User
from app.moves import Transaction, _verdict, judge, settle
from app.nba import TEAMS
from tests.conftest import NOW, ContractClient

IDS = {abbreviation: team_id for team_id, abbreviation, _ in TEAMS}
HOUR = timedelta(hours=1)
REAL = json.loads((Path(__file__).parent / "trade.json").read_text())


class League:
    """The rosters as ESPN has them, and what we read of them."""

    def __init__(self, db, clock):
        self._db, self._clock = db, clock
        self.rosters = {team: {f"{team} Star", f"{team} Guard"} for team in IDS}
        self.list = [("BOS", "Signed G Somebody Else.")]
        self.read()

    def move(self, name, old, new):
        if old:
            self.rosters[old].remove(name)
        if new:
            self.rosters[new].add(name)

    def read(self, *teams, order=1):
        """Read these teams, or all, 2 seconds apart."""
        for team in (teams or list(IDS))[::order]:
            self._clock.time += timedelta(seconds=2)
            players = [PlayerData(name, name, None, "G") for name in sorted(self.rosters[team])]
            save_roster(self._db, IDS[team], players, self._clock.time)
        self._db.commit()

    def read_list(self):
        self._clock.time += timedelta(seconds=2)
        now = self._clock.time
        entries = [Transaction(IDS[team], now - 5 * HOUR, text) for team, text in self.list]
        save_transactions(self._db, entries, now)
        self._db.commit()

    def hour(self, order=1):
        """One round of the running app."""
        self._clock.time += HOUR
        self.read(order=order)
        self.read_list()


@pytest.fixture
def league(client, db, clock):
    return League(db, clock)  # dana was there before


def read_news(client):
    return client.get("/api/trades/news").json()["trades"]


def news(client):
    """What each trade is about: {(player, from, to)}."""
    names = {team_id: short for short, team_id in IDS.items()}
    return [
        {
            (move["name"], names[move["from_team_id"]], names[move["to_team_id"]])
            for move in trade["moves"]
        }
        for trade in read_news(client)
    ]


def close(client, *trades):
    """What the X does: close these trades, as they were on the screen."""
    seen = [{"id": trade["id"], "version": trade["version"]} for trade in trades]
    return client.post("/api/trades/news/close", json={"trades": seen})


def swap(league):
    league.move("NY Star", "NY", "BOS")
    league.move("BOS Star", "BOS", "NY")


SWAP = {("NY Star", "NY", "BOS"), ("BOS Star", "BOS", "NY")}


# The real one


@pytest.mark.parametrize("teams", [("9", "27", "7"), ("27", "9", "7"), ("7", "27", "9")])
def test_the_trade_of_anthony_davis(client, db, clock, teams):
    current = REAL["before"]

    def handle(request):
        name = request.url.path.split("/")[-1]
        if name == "transactions":
            assert dict(request.url.params) == {"limit": "100"}
            return httpx.Response(200, json=REAL["transactions"])
        return httpx.Response(200, json=current[request.url.path.split("/")[-2]])

    espn = EspnClient(httpx.MockTransport(handle))

    def read():
        for team_id in teams:
            clock.time += timedelta(seconds=2)
            import_roster(db, espn, team_id, clock.time)
        clock.time += timedelta(seconds=2)
        assert import_transactions(db, espn, clock.time) == 5

    clock.time = datetime(2026, 12, 29, 21, tzinfo=UTC)
    read()
    assert news(client) == []
    current = REAL["after"]
    clock.time += HOUR
    read()
    (trade,) = read_news(client)
    assert [team["abbreviation"] for team in trade["teams"]] == ["GS", "WSH"]
    assert [(m["name"], m["from_team_id"], m["to_team_id"]) for m in trade["moves"]] == [
        ("Anthony Davis", "27", "9"),
        ("Draymond Green", "9", "27"),
        ("Kristaps Porzingis", "9", "27"),
        ("Moses Moody", "9", "27"),
    ]
    assert (trade["with_draft_picks"], trade["with_cash"]) == (False, False)


# What is a trade


@pytest.mark.parametrize("order", [1, -1])
def test_a_trade(client, league, order):
    """Whichever team is read first."""
    swap(league)
    league.hour(order)
    assert news(client) == [SWAP]
    league.hour(order)
    assert news(client) == [SWAP]


@pytest.mark.parametrize("order", [1, -1])
@pytest.mark.parametrize(
    "transactions",
    [
        [("NY", "Waived G NY Star.")],
        [("BOS", "Signed G NY Star to a rest-of-season contract.")],
        [("BOS", "Waived C Somebody. Claimed G NY Star off waivers.")],
    ],
)
def test_waived_and_then_signed_is_no_trade(client, league, order, transactions):
    league.move("NY Star", "NY", "BOS")
    league.list += transactions
    league.hour(order)
    assert news(client) == []


def test_a_normal_change_is_no_news(client, league, db):
    league.move("NY Star", "NY", None)
    league.move("Rookie", None, "BOS")
    for _ in range(3):
        league.hour()
        assert news(client) == []
    assert db.scalar(select(func.count(Trade.id))) == 0


@pytest.mark.parametrize(("hours", "found"), [(23, True), (25, False)])
def test_a_day_on_no_roster(client, league, hours, found):
    league.move("NY Star", "NY", None)
    league.hour()
    for _ in range(hours - 1):
        league.hour()
    league.move("NY Star", None, "BOS")
    league.hour()
    assert bool(news(client)) == found


def test_the_list_can_say_later_that_it_was_no_trade(client, league, db):
    swap(league)
    league.hour()
    league.list.append(("NY", "Waived G NY Star."))
    league.hour()
    assert news(client) == [{("BOS Star", "BOS", "NY")}]
    league.list.append(("NY", "Signed G BOS Star."))
    league.hour()
    assert news(client) == []
    assert db.scalar(select(func.count(Trade.id))) == 0


@pytest.mark.parametrize("order", [1, -1])
def test_after_a_day_off_the_list_must_confirm_it(client, league, clock, order):
    clock.time += timedelta(days=2)
    league.move("NY Star", "NY", "BOS")
    league.move("LAL Star", "LAL", "DEN")
    league.list.append(("BOS", "Acquired G NY Star from New York."))
    league.hour(order)
    assert news(client) == [{("NY Star", "NY", "BOS")}]


@pytest.mark.parametrize("order", [1, -1])
@pytest.mark.parametrize("missing", ["NY", "BOS"])
def test_one_roster_was_not_read_for_a_day(client, league, clock, missing, order):
    """Also then the list must confirm it, whichever team it was."""
    others = [team for team in IDS if team != missing]
    for _ in range(25):
        clock.time += HOUR
        league.read(*others)
    league.move("NY Star", "NY", "BOS")
    league.hour(order)
    assert news(client) == []
    league.list.append(("BOS", "Acquired G NY Star from New York."))
    league.hour(order)
    assert news(client) == [{("NY Star", "NY", "BOS")}]


def test_the_first_time_a_roster_is_read(client, db, clock):
    """An empty database, and one team that was missing until now."""

    def read(team, *names):
        clock.time += HOUR
        players = [PlayerData(name, name, None, None) for name in names]
        save_roster(db, IDS[team], players, clock.time)
        db.commit()

    read("NY", "A", "B", "C")
    read("BOS", "B", "D")
    read("NY", "A")
    read("LAL", "C")
    clock.time += 3 * HOUR
    read("NY", "A")
    assert news(client) == []
    assert db.scalar(select(func.count(PlayerMove.id))) == 0


def test_sample_data_is_never_news(client, league, db):
    db.add(Meta(key="sample_data", value="true"))
    db.commit()
    swap(league)
    league.hour()
    assert news(client) == []


@pytest.mark.parametrize("order", [1, -1])
def test_undone_within_two_days(client, league, order):
    swap(league)
    league.hour(order)
    league.move("NY Star", "BOS", "NY")
    league.hour(order)
    assert news(client) == [{("BOS Star", "BOS", "NY")}]
    league.move("BOS Star", "NY", "BOS")
    league.hour(order)
    assert news(client) == []


@pytest.mark.parametrize("order", [1, -1])
def test_on_two_rosters_at_once(client, league, order):
    """ESPN added the player to the new team and forgot the old one for some hours."""
    league.rosters["BOS"].add("NY Star")
    for _ in range(3):
        league.hour(order)
    league.rosters["NY"].remove("NY Star")
    league.hour(order)
    assert news(client) == [{("NY Star", "NY", "BOS")}]


# One trade, and only when it is whole


def test_not_shown_half(client, league, clock):
    swap(league)
    clock.time += HOUR
    league.read("BOS")
    assert news(client) == []  # New York wasn't read again
    league.read("NY")
    assert news(client) == []  # nor the list
    league.read_list()
    assert news(client) == [SWAP]


def test_waits_for_the_other_roster(client, league, clock):
    """Even when the list was read and nobody else is missing."""
    league.move("NY Star", "NY", "BOS")
    clock.time += HOUR
    league.read("BOS")
    league.read_list()
    assert news(client) == []
    league.read("NY")
    assert news(client) == [{("NY Star", "NY", "BOS")}]


def test_without_a_list_it_only_takes_longer(client, league, clock):
    swap(league)
    clock.time += HOUR
    league.read()
    clock.time += HOUR
    league.read()
    assert news(client) == []
    clock.time += HOUR
    league.read()
    assert news(client) == [SWAP]


def test_three_teams(client, league):
    league.move("NY Star", "NY", "BOS")
    league.move("BOS Star", "BOS", "LAL")
    league.move("LAL Star", "LAL", "NY")
    league.hour()
    assert news(client) == [
        {("NY Star", "NY", "BOS"), ("BOS Star", "BOS", "LAL"), ("LAL Star", "LAL", "NY")}
    ]


def test_waits_for_someone_who_may_turn_up_at_a_third_team(client, league, clock):
    swap(league)
    league.move("NY Guard", "NY", "LAL")
    clock.time += HOUR
    league.read("NY", "BOS")
    league.read_list()
    assert news(client) == []
    league.read("LAL")
    league.read_list()
    assert news(client) == [SWAP | {("NY Guard", "NY", "LAL")}]


def test_a_late_part_joins_and_is_news_again(client, league):
    swap(league)
    league.hour()
    (trade,) = read_news(client)
    assert trade["version"] == 1
    close(client, trade)
    assert news(client) == []
    league.move("BOS Guard", "BOS", "NY")
    league.hour()
    assert news(client) == [SWAP | {("BOS Guard", "BOS", "NY")}]
    (again,) = read_news(client)
    assert (again["id"], again["found_at"]) == (trade["id"], trade["found_at"])
    assert again["version"] == 2
    close(client, trade)  # an old window, on another device
    assert read_news(client) == [again]
    close(client, again)
    assert news(client) == []


def test_closing_waits_for_an_import(client, league, clock, db):
    """A player joins while the window is open, and the X is pressed during that import."""
    swap(league)
    league.hour()
    (trade,) = read_news(client)
    league.move("BOS Guard", "BOS", "NY")
    clock.time += HOUR
    league.read()
    lock_for_writing(db)
    judge(db, [])
    mark_done(db, "transactions", clock.time)
    settle(db, clock.time)
    with ThreadPoolExecutor() as pool:
        closing_it = pool.submit(close, client, trade)
        time.sleep(0.3)
        assert not closing_it.done()
        db.commit()
        assert closing_it.result().status_code == 204
    assert news(client) == [SWAP | {("BOS Guard", "BOS", "NY")}]


def test_only_a_new_player_raises_the_version(client, league):
    swap(league)
    league.hour()
    (trade,) = read_news(client)
    close(client, trade)
    league.list.append(("NY", "Acquired G BOS Star and cash considerations."))
    league.hour()
    assert news(client) == []
    league.list.append(("NY", "Waived G NY Star."))
    league.hour()
    assert news(client) == []


# ESPN's rosters are sometimes old again for one reading


@pytest.mark.parametrize("order", [1, -1])
@pytest.mark.parametrize("old", [("NY", "BOS"), ("NY",), ("BOS",)])
@pytest.mark.parametrize("is_closed", [True, False])
def test_old_rosters_for_one_reading(client, league, clock, order, old, is_closed):
    """Of one team or both. The trade is never news again, and never half."""
    before = {team: set(league.rosters[team]) for team in old}
    swap(league)
    league.hour(order)
    (trade,) = read_news(client)
    if is_closed:
        close(client, trade)
    after = {team: set(league.rosters[team]) for team in old}
    for rosters in (before, after, before, after, after):
        league.rosters.update({team: set(names) for team, names in rosters.items()})
        clock.time += HOUR
        for team in ("BOS", "NY")[::order]:
            league.read(team)
            assert read_news(client) in ([], [] if is_closed else [trade])
        league.read_list()
    assert read_news(client) == ([] if is_closed else [trade])


def test_undone_is_not_shown_meanwhile(client, league):
    swap(league)
    league.hour()
    league.move("NY Star", "BOS", "NY")
    league.move("BOS Star", "NY", "BOS")
    for _ in range(47):
        league.hour()
        assert news(client) == []
    swap(league)
    league.hour()
    (trade,) = read_news(client)
    assert (trade["version"], len(trade["moves"])) == (1, 2)


def test_after_two_days_the_undone_trade_is_forgotten(client, league, db):
    swap(league)
    league.hour()
    (trade,) = read_news(client)
    close(client, trade)
    league.move("NY Star", "BOS", "NY")
    league.move("BOS Star", "NY", "BOS")
    for _ in range(50):
        league.hour()
    assert db.scalar(select(func.count(PlayerMove.id))) == 0
    assert db.scalar(select(func.count(Trade.id))) == 0
    swap(league)
    league.hour()
    (again,) = read_news(client)
    assert again["id"] != trade["id"]


# Summer


@pytest.mark.parametrize(
    ("day", "counts"),
    [
        (datetime(2027, 6, 30, 12, tzinfo=UTC), True),
        (datetime(2027, 7, 1, 12, tzinfo=UTC), False),
        (datetime(2027, 9, 30, 12, tzinfo=UTC), False),
        (datetime(2027, 10, 1, 12, tzinfo=UTC), True),
    ],
)
def test_in_summer_the_list_must_confirm_it(make_client, db, clock, day, counts):
    clock.time = day
    client = make_client("dana")
    league = League(db, clock)
    swap(league)
    league.hour()
    assert news(client) == ([SWAP] if counts else [])
    league.list.append(("NY", "Acquired G BOS Star from Boston in exchange for G NY Star."))
    league.hour()
    assert news(client) == [SWAP]


@pytest.mark.parametrize("day", [(2027, 7, 1), (2027, 10, 1)])
def test_a_move_across_the_edge_of_summer(make_client, db, clock, day):
    """Left in one month and turned up in the next: also then the list must confirm it."""
    clock.time = datetime(*day, 1, tzinfo=UTC)  # the evening before in New York
    client = make_client("dana")
    league = League(db, clock)
    league.move("NY Star", "NY", None)
    league.hour()
    league.move("NY Star", None, "BOS")
    clock.time += 3 * HOUR
    league.hour()
    assert news(client) == []
    league.list.append(("BOS", "Acquired G NY Star from New York."))
    league.hour()
    assert news(client) == [{("NY Star", "NY", "BOS")}]


def test_two_trades(client, league):
    """In the same round between other teams, and later between the same teams. Newest first."""
    swap(league)
    league.move("LAL Star", "LAL", "DEN")
    league.hour()
    assert {frozenset(trade) for trade in news(client)} == {
        frozenset(SWAP),
        frozenset({("LAL Star", "LAL", "DEN")}),
    }
    for _ in range(3):
        league.hour()
    league.move("NY Guard", "NY", "BOS")
    league.hour()
    assert news(client)[0] == {("NY Guard", "NY", "BOS")}
    assert len(news(client)) == 3


# The list of transactions. The texts are ESPN's.


DAVIS = "Acquired F Michael Porter Jr., G Terance Mann and draft consideration from Brooklyn in "
DAVIS += "exchange for F Trey Murphy III and G Jordan Poole."
THREE = "Acquired G Ryan Nembhard from Dallas and G Luguentz Dort from Oklahoma City in a "
THREE += "three-team trade that sent F Zaccharie Risacher to Dallas. Dallas received draft "
THREE += "consideration from Atlanta."
CASH = "Waived G DJ Armstrong and C Tre Carroll. Acquired Gs Buddy Hield, Ryan Nembhard and cash "
CASH += "considerations from Atlanta in exchange for F Dorian Finney-Smith."
TRADE, PICKS, MONEY, OTHER = (True, False, False), (True, True, False), (True, False, True), False


@pytest.mark.parametrize(
    ("name", "old", "new", "team", "text", "expected"),
    [
        ("Michael Porter Jr.", "BKN", "NO", "NO", DAVIS, PICKS),
        ("Michael Porter", "BKN", "NO", "NO", DAVIS, PICKS),
        ("Trey Murphy III", "NO", "BKN", "NO", DAVIS, PICKS),
        ("Terance Mann", "NO", "BKN", "NO", DAVIS, None),  # the other way round
        ("Terance Mann", "LAL", "DEN", "NO", DAVIS, None),  # another move
        ("Zaccharie Risacher", "ATL", "DAL", "ATL", THREE, PICKS),
        ("Luguentz Dort", "OKC", "ATL", "ATL", THREE, PICKS),
        ("Dorian Finney-Smith", "CHA", "ATL", "CHA", CASH, MONEY),
        ("Tre Carroll", "CHA", "ATL", "CHA", CASH, OTHER),
        ("Nique Clifford", "SAC", "OKC", "SAC", "Traded G Nique Clifford to the Thunder.", TRADE),
        ("Kevin Porter Jr.", "MIL", "LAL", "MIL", "Waived G Kevin Porter Jr.", OTHER),
        ("Jarkel Joiner", "CHA", "LAL", "CHA", "Waived Gs. Jarkel Joiner and A B.", OTHER),
        ("Dennis Schröder", "CLE", "CHA", "CHA", "Acquired G Dennis Schroder from X.", TRADE),
        ("Dennis Schroder", "CLE", "CHA", "CHA", "acquired G DENNIS SCHRÖDER from X.", TRADE),
        ("De'Anthony Melton", "GS", "LAL", "LAL", "Acquired G DeAnthony Melton.", TRADE),
        ("R.J. Davis", "SA", "LAL", "SA", "Waived G RJ Davis.", OTHER),
        (
            "Drew Timme",
            "MIN",
            "PHX",
            "PHX",
            "Signed F A B. Claimed F Drew Timme.",
            OTHER,
        ),
        ("Drew Timme", "MIN", "PHX", "PHX", "Waived F Drew Timme.", None),  # after the trade
        ("Kris Dunn", "LAC", "DEN", "DEN", "Acquired G Kriss Dunn.", None),  # a typing mistake
        ("Will Richard", "GS", "LAL", "GS", "Waived F Will Richardson.", None),
        ("", "GS", "LAL", "GS", "Waived F Will Richardson.", None),
        ("Will Richard", "GS", "LAL", "GS", "", None),
    ],
)
def test_what_the_list_says(name, old, new, team, text, expected):
    move = PlayerMove(
        name=name, from_team_id=IDS[old], to_team_id=IDS[new], last_seen_at=NOW, found_at=NOW
    )
    verdict = _verdict(move, [Transaction(IDS[team], NOW, text)])
    if verdict is not None:
        flags = (verdict.is_trade, verdict.with_draft_picks, verdict.with_cash)
        verdict = flags if verdict.is_trade else OTHER
    assert verdict == expected


def test_an_old_transaction_says_nothing():
    move = PlayerMove(
        name="A B", from_team_id="1", to_team_id="2", last_seen_at=NOW - HOUR, found_at=NOW
    )
    for days, expected in ((-4, None), (-3, True), (3, True), (4, None)):
        entry = Transaction("1", NOW + timedelta(days=days), "Waived G A B.")
        assert (_verdict(move, [entry]) is not None or None) == expected


def test_picks_and_cash(client, league):
    swap(league)
    league.list.append(("NY", "Acquired G BOS Star and a 2030 first-round pick for G NY Star."))
    league.hour()
    (trade,) = read_news(client)
    assert (trade["with_draft_picks"], trade["with_cash"]) == (True, False)
    league.list.append(("BOS", "Acquired G NY Star and cash considerations for G BOS Star."))
    league.hour()
    (trade,) = read_news(client)
    assert (trade["with_draft_picks"], trade["with_cash"]) == (True, True)
    league.list = league.list[:1]  # the list has moved on
    league.hour()
    (trade,) = read_news(client)
    assert trade["with_draft_picks"]


def test_unreadable_entries_are_left_out():
    good = REAL["transactions"]["transactions"][0]
    bad = [None, {}, {**good, "date": "soon"}, {**good, "date": "2026-12-28"}, {**good, "team": 0}]
    assert len(parse_transactions({"transactions": [*bad, good]})) == 1
    for entries in ([], bad):
        with pytest.raises(EspnError):
            parse_transactions({"transactions": entries})


def test_espns_sentences_are_not_saved(client, league, settings):
    swap(league)
    league.list.append(("NY", "Acquired G BOS Star in a very special way for G NY Star."))
    league.hour()
    with closing(connect(settings.database_path)) as connection:
        assert "very special" not in "".join(connection.iterdump())


# For each user


def test_closed_for_me_on_every_device(client, make_client, app, db):
    omer = make_client("omer")
    league = League(db, app.state.clock)
    swap(league)
    league.hour()
    phone = ContractClient(app, cookies=dict(client.cookies))
    (trade,) = read_news(client)
    others = [{"id": id_, "version": 1} for id_ in (999, 0, -1, 10**30)]
    others += [{"id": trade["id"], "version": version} for version in (2, 0, -1, 10**30)]
    assert close(phone, *others).status_code == 204
    assert news(client) == [SWAP]
    for _ in range(2):
        response = close(phone, trade, trade, *others)
        assert (response.status_code, response.content) == (204, b"")
    assert (news(client), news(phone), news(omer)) == ([], [], [SWAP])
    assert db.scalar(select(func.count()).select_from(TradeClosed)) == 1


@pytest.mark.parametrize(
    "trades",
    [
        [],
        [{"id": 1, "version": 1}] * 101,
        [{"id": 1}],
        [{"version": 1}],
        [{"id": "1", "version": 1}],
        [{"id": 1, "version": 1.5}],
        [{"id": True, "version": 1}],
        [1],
        None,
    ],
)
def test_bad_bodies(client, trades):
    assert client.post("/api/trades/news/close", json={"trades": trades}).status_code == 422


def test_needs_a_login(anonymous):
    assert anonymous.get("/api/trades/news").status_code == 401
    assert close(anonymous, {"id": 1, "version": 1}).status_code == 401


def test_a_new_account_only_sees_later_trades(client, make_client, league):
    swap(league)
    league.hour()
    noa = make_client("noa")
    assert (news(client), news(noa)) == ([SWAP], [])
    league.move("LAL Star", "LAL", "DEN")
    league.hour()
    assert news(noa) == [{("LAL Star", "LAL", "DEN")}]


def test_news_for_a_week(client, league, clock):
    swap(league)
    league.hour()
    found = datetime.fromisoformat(read_news(client)[0]["found_at"])
    clock.time = found + timedelta(days=7)
    assert news(client) == [SWAP]
    clock.time += timedelta(seconds=1)
    assert news(client) == []


def test_the_order_of_the_players(client, league, db):
    for name in ("NY Star", "NY Guard"):
        league.move(name, "NY", "BOS")
    league.move("BOS Star", "BOS", "NY")
    values = dict(season=2027, games=1, minutes=1, rebounds=1, assists=1, steals=1, blocks=1)
    db.add(SeasonAverages(player_id="NY Star", points=20, **values))
    db.commit()
    league.hour()
    (trade,) = read_news(client)
    assert [team["abbreviation"] for team in trade["teams"]] == ["BOS", "NY"]
    assert [move["name"] for move in trade["moves"]] == ["NY Star", "NY Guard", "BOS Star"]


def test_a_player_who_left_the_league_still_shows(client, league, db):
    swap(league)
    league.hour()
    for _ in range(3):
        league.hour()
    league.move("NY Star", "BOS", None)
    league.hour()
    assert db.get(RosterPlayer, "NY Star") is None
    assert news(client) == [SWAP]


def test_a_deleted_user_leaves_nothing(client, league, db):
    swap(league)
    league.hour()
    close(client, *read_news(client))
    db.execute(delete(User))
    db.commit()
    assert db.scalar(select(func.count()).select_from(TradeClosed)) == 0


# Older databases


def test_a_database_from_before_trades(client, league, settings, clock, app):
    app.state.engine.dispose()
    with closing(connect(settings.database_path)) as connection:
        for table in ("trades_closed", "player_moves", "trades"):
            connection.execute(f"DROP TABLE {table}")
        connection.execute("DELETE FROM import_runs WHERE name = 'transactions'")
    assert check(settings.database_path).accounts == 1  # such a backup can be restored
    with ContractClient(create_app(settings, clock), cookies=dict(client.cookies)) as later:
        assert news(later) == []
        swap(league)
        league.hour()
        assert news(later) == [SWAP]
    assert check(settings.database_path).accounts == 1
