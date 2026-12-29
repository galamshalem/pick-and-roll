"""The news about trades. How they are found is in moves.py."""

from datetime import timedelta

from fastapi import APIRouter
from sqlalchemy import exists, select, tuple_
from sqlalchemy.dialects.sqlite import insert

from app.auth import ClockDep, CurrentUser
from app.database import Db
from app.errors import documented
from app.models import PlayerMove, SeasonAverages, Team, Trade, TradeClosed
from app.schemas import CloseTrades, TeamSummary, TradeMove, TradeNews, TradeRead

router = APIRouter(prefix="/trades/news", tags=["trades"], responses=documented(401))

NEWS_FOR = timedelta(days=7)
LARGEST_NUMBER = 2**63 - 1  # of the database


@router.get("")
def get_trade_news(user: CurrentUser, db: Db, clock: ClockDep) -> TradeNews:
    is_closed = exists().where(
        TradeClosed.trade_id == Trade.id,
        TradeClosed.version == Trade.version,
        TradeClosed.user_id == user.id,
    )
    is_news = (
        Trade.found_at >= clock.now() - NEWS_FOR,
        Trade.found_at > user.created_at,
        Trade.unsettled_since.is_(None),
        ~PlayerMove.undone,
        ~is_closed,
    )
    moves: dict[Trade, list[PlayerMove]] = {}
    points = {}
    rows = db.execute(
        select(Trade, PlayerMove, SeasonAverages.points)
        .join(PlayerMove, PlayerMove.trade_id == Trade.id)
        .outerjoin(SeasonAverages, SeasonAverages.player_id == PlayerMove.player_id)
        .where(*is_news)
        .order_by(Trade.found_at.desc(), Trade.id.desc())
    )
    for trade, move, average in rows:
        moves.setdefault(trade, []).append(move)
        points[move.player_id] = -1 if average is None else average
    if not moves:
        return TradeNews(trades=[])
    teams = {team.id: team for team in db.scalars(select(Team))}

    def read(trade: Trade, its: list[PlayerMove]) -> TradeRead:
        its = sorted(
            its,
            key=lambda move: (teams[move.to_team_id].name, -points[move.player_id], move.name),
        )
        ids = {team_id for move in its for team_id in (move.from_team_id, move.to_team_id)}
        return TradeRead(
            id=trade.id,
            version=trade.version,
            found_at=trade.found_at,
            teams=[
                TeamSummary.model_validate(team)
                for team in sorted((teams[team_id] for team_id in ids), key=lambda team: team.name)
            ],
            moves=[TradeMove.model_validate(move) for move in its],
            with_draft_picks=any(move.with_draft_picks for move in its),
            with_cash=any(move.with_cash for move in its),
        )

    return TradeNews(trades=[read(trade, its) for trade, its in moves.items()])


@router.post("/close", status_code=204)
def close_trade_news(closed: CloseTrades, user: CurrentUser, db: Db) -> None:
    on_screen = [
        (trade.id, trade.version)
        for trade in closed.trades
        if 0 < trade.id <= LARGEST_NUMBER and 0 < trade.version <= LARGEST_NUMBER
    ]
    # One statement, so an import can't add a player between the check and the saving.
    still_the_same = select(user.id, Trade.id, Trade.version).where(
        tuple_(Trade.id, Trade.version).in_(on_screen)
    )
    closing = insert(TradeClosed).from_select(["user_id", "trade_id", "version"], still_the_same)
    db.execute(
        closing.on_conflict_do_update(
            index_elements=["user_id", "trade_id"], set_={"version": closing.excluded.version}
        )
    )
    db.commit()
