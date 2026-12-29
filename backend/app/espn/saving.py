"""How an import is saved: all of it or nothing."""

from collections.abc import Callable
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from app.espn.client import EspnError
from app.models import ImportRun, Meta

SAMPLE_KEY = "sample_data"
TRANSACTIONS = "transactions"


def roster_name(team_id: str) -> str:
    return f"roster:{team_id}"


def holds_sample_data(db: Session) -> bool:
    return db.get(Meta, SAMPLE_KEY) is not None


def mark_done(db: Session, name: str, now: datetime) -> None:
    db.merge(ImportRun(name=name, succeeded_at=now))
    db.flush()


def run_import[Result](
    db: Session, fetch: Callable[[], dict[str, Any]], save: Callable[[dict[str, Any]], Result]
) -> Result:
    if holds_sample_data(db):
        raise EspnError("This database holds sample data. Use another DATABASE_PATH.")
    db.rollback()  # hold no transaction while waiting for ESPN
    payload = fetch()
    try:
        result = save(payload)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return result
