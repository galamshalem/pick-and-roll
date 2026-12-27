"""My stats: my results, the Sixth Man's on the same games, my streaks and my best team."""

from collections import defaultdict
from collections.abc import Iterable

from fastapi import APIRouter

from app.auth import CurrentUser, Db
from app.errors import documented
from app.games import picks_of
from app.models import Pick, Team
from app.schemas import BestTeam, SameGames, Stats
from app.scoring import Choice, ScoredPick, pick_record, score_picks

router = APIRouter()

BEST_TEAM_FROM = 3  # finished picks of the team


def _streaks(scored: Iterable[ScoredPick]) -> tuple[int, int]:
    """The current and the best one. `scored` must be in the order of tip-off."""
    current = best = 0
    for pick in scored:
        if pick.result == "correct":
            current += 1
            best = max(best, current)
        elif pick.result == "wrong":
            current = 0
    return current, best


def _best_team(finished: list[Pick], scored: dict[str, ScoredPick]) -> BestTeam | None:
    teams: dict[str, Team] = {}
    results: dict[str, list[bool]] = defaultdict(list)
    for pick in finished:
        team = pick.game.home if pick.side == "home" else pick.game.away
        teams[team.id] = team
        results[team.id].append(scored[pick.game_id].result == "correct")
    # The highest percentage, then the most correct picks, then the name.
    ranked = sorted(
        (-sum(correct) / len(correct), -sum(correct), teams[team_id].name, team_id)
        for team_id, correct in results.items()
        if len(correct) >= BEST_TEAM_FROM and any(correct)
    )
    if not ranked:
        return None
    team = teams[ranked[0][-1]]
    correct = sum(results[team.id])
    return BestTeam(
        id=team.id,
        abbreviation=team.abbreviation,
        name=team.name,
        correct=correct,
        wrong=len(results[team.id]) - correct,
    )


@router.get("/me/stats", tags=["me"], responses=documented(401))
def get_my_stats(user: CurrentUser, db: Db) -> Stats:
    picks = picks_of(db, user)
    scored = score_picks(picks)
    finished = [pick for pick in picks if scored[pick.game_id].result in ("correct", "wrong")]
    # The bot's choices on the finished games we both picked.
    bot = [Choice(pick.game, pick.game.forecast.side) for pick in finished if pick.game.forecast]
    current_streak, best_streak = _streaks(scored.values())
    return Stats(
        me=pick_record(scored.values()),
        same_games=SameGames(
            me=pick_record(scored[choice.game_id] for choice in bot),
            bot=pick_record(score_picks(bot).values()),
        ),
        current_streak=current_streak,
        best_streak=best_streak,
        best_team=_best_team(finished, scored),
    )
