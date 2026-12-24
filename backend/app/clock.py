"""The one source of the current time, so tests can control tip-off."""

from datetime import UTC, date, datetime
from typing import Protocol
from zoneinfo import ZoneInfo

EASTERN = ZoneInfo("America/New_York")


class Clock(Protocol):
    def now(self) -> datetime:
        """The current time, with a UTC time zone."""


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


def eastern_date(moment: datetime) -> date:
    """The NBA game day a moment falls on."""
    return moment.astimezone(EASTERN).date()
