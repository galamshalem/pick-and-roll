"""The FastAPI app. Run it with `uvicorn app.main:app`."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI

from app import auth, games, leagues, players, recap, stats, teams, trades
from app.bot import routes as bot
from app.careers import Careers
from app.clock import Clock, SystemClock
from app.config import Settings, load_settings
from app.database import create_tables, make_engine, make_session_factory, use_database
from app.errors import add_error_handlers
from app.espn import EspnClient
from app.espn.saving import holds_sample_data
from app.limits import Attempts, OpenRequests, WaitingLine
from app.refresh import (
    BackupMaker,
    DetailsRefresher,
    ForecastMaker,
    GameRefresher,
    TeamRefresher,
    TotalsRefresher,
    stop_all,
)
from app.sample import load_sample
from app.schemas import Health

logger = logging.getLogger(__name__)

MOST_OPEN_REQUESTS = 100  # for each address, which a whole class or home can share


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    with use_database(settings.database_path):
        create_tables(app.state.engine, app.state.clock.now())
        with app.state.session_factory() as db:
            if settings.sample_data:
                load_sample(db, app.state.clock)
            is_sample = holds_sample_data(db)
        client = EspnClient()
        app.state.careers = Careers(app.state.session_factory, client, app.state.clock)
        refreshers = []
        if settings.refresh_enabled and not is_sample:
            source = (app.state.session_factory, client, app.state.clock)
            refreshers = [
                GameRefresher(*source, settings.refresh_seconds),
                TeamRefresher(*source),
                DetailsRefresher(*source),
                TotalsRefresher(*source),
                ForecastMaker(app.state.session_factory, app.state.clock),
                BackupMaker(app.state.session_factory, app.state.clock, settings.database_path),
            ]
        elif is_sample:
            logger.warning("This database holds sample data, so ESPN is not contacted")
        for refresher in refreshers:
            refresher.start()
        yield
        app.state.careers.stop()
        stop_all(refreshers)
        app.state.engine.dispose()


def create_app(settings: Settings | None = None, clock: Clock | None = None) -> FastAPI:
    app = FastAPI(
        title="Pick & Roll API",
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.settings = settings or load_settings()
    app.state.clock = clock or SystemClock()
    app.state.attempts = Attempts(app.state.clock, app.state.settings.registrations_per_hour)
    app.state.engine = make_engine(app.state.settings.database_path)
    app.state.session_factory = make_session_factory(app.state.engine)
    # Those with a place always find a thread: the server has 40, and only a few others can hold one
    # for long (15 visitors who wait for ESPN, 2 password checks, 1 picture, 1 health check).
    # More places would be slower: Python runs one thread at a time, and switching costs time too.
    app.state.database_line = WaitingLine(at_once=3, waiting=1000, seconds=20)
    app.state.health_line = WaitingLine(at_once=1, waiting=100, seconds=3)  # Docker asks this
    app.add_middleware(OpenRequests, most=MOST_OPEN_REQUESTS, free_paths={"/api/health"})
    add_error_handlers(app)

    api = APIRouter(prefix="/api")

    @api.get("/health")
    async def health() -> Health:
        # The mark in the database, because a sample file can also be opened without SAMPLE_DATA.
        def read() -> Health:
            with app.state.session_factory() as db:
                return Health(sample_data=holds_sample_data(db))

        return await app.state.health_line.run(read)

    api.include_router(auth.router)
    api.include_router(games.router)
    api.include_router(recap.router)
    api.include_router(stats.router)
    api.include_router(teams.router)
    api.include_router(players.router)
    api.include_router(trades.router)
    api.include_router(leagues.router)
    api.include_router(bot.router)
    app.include_router(api)
    return app


# INFO for our own messages (imports, refresh problems); uvicorn sets up its own loggers.
logging.basicConfig(level=logging.WARNING, format="%(levelname)s: %(name)s: %(message)s")
logging.getLogger("app").setLevel(logging.INFO)

app = create_app()
