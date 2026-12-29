"""The league's list of transactions, only to tell trades from other moves (app/moves.py).

ESPN writes it by hand, team by team, and often a day late. We keep what it means for a move that
we found ourselves, and never its text.
"""

import logging
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from app.database import lock_for_writing
from app.espn.client import EspnClient, EspnError
from app.espn.saving import TRANSACTIONS, mark_done, run_import
from app.moves import Transaction, judge, settle

logger = logging.getLogger(__name__)

UNREADABLE = (AttributeError, KeyError, TypeError, ValueError)


def parse_transactions(payload: dict[str, Any]) -> list[Transaction]:
    found = []
    for entry in payload["transactions"]:
        try:
            at = datetime.fromisoformat(entry["date"])
            if at.tzinfo is None:
                raise ValueError("no time zone")
            found.append(Transaction(str(entry["team"]["id"]), at, str(entry["description"])))
        except UNREADABLE as error:  # nothing depends on a single one
            logger.info("Skipped a transaction: %r", error)
    if not found:
        raise EspnError("ESPN's list of transactions is empty")
    return found


def save_transactions(db: Session, transactions: list[Transaction], now: datetime) -> int:
    lock_for_writing(db)
    judge(db, transactions)
    mark_done(db, TRANSACTIONS, now)
    settle(db, now)
    return len(transactions)


def import_transactions(db: Session, client: EspnClient, now: datetime) -> int:
    return run_import(
        db,
        client.transactions,
        lambda payload: save_transactions(db, parse_transactions(payload), now),
    )
