"""The requests to ESPN."""

import logging
from typing import Any

import httpx2 as httpx

logger = logging.getLogger(__name__)

SITE_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"
AVERAGES_URL = (
    "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete"
)
TIMEOUT_SECONDS = 15
MONTH_LIMIT = 300  # a full month has about 240 games


class EspnError(Exception):
    """ESPN could not be reached, or its answer made no sense."""


class EspnClient:
    def __init__(self, transport: httpx.BaseTransport | None = None) -> None:
        self._transport = transport

    def _get(self, what: str, url: str, params: dict[str, str], items: str) -> dict[str, Any]:
        """An answer that has a list called `items`."""
        try:
            with httpx.Client(timeout=TIMEOUT_SECONDS, transport=self._transport) as client:
                response = client.get(
                    url, params=params, headers={"User-Agent": "nba-schedule/0.1"}
                )
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise EspnError(f"ESPN request for {what} failed: {type(error).__name__}") from error
        if not isinstance(payload, dict) or not isinstance(payload.get(items), list):
            raise EspnError(f"ESPN's answer for {what} has no list of {items}")
        return payload

    def scoreboard(self, dates: str) -> dict[str, Any]:
        """The games of one day (YYYYMMDD) or one month (YYYYMM)."""
        params = {"dates": dates}
        if len(dates) == 6:
            params["limit"] = str(MONTH_LIMIT)
        payload = self._get(dates, f"{SITE_URL}/scoreboard", params, "events")
        if len(payload["events"]) >= MONTH_LIMIT:
            logger.warning("ESPN's answer for %s may be cut off", dates)
        return payload

    def roster(self, team_id: str) -> dict[str, Any]:
        return self._get(
            f"the roster of team {team_id}", f"{SITE_URL}/teams/{team_id}/roster", {}, "athletes"
        )

    def injuries(self) -> dict[str, Any]:
        """The whole league's injury list."""
        return self._get("injuries", f"{SITE_URL}/injuries", {}, "injuries")

    def averages(self, season: int) -> dict[str, Any]:
        """Every player's averages in one regular season."""
        params = {
            "limit": "1000",
            "season": str(season),
            "seasontype": "2",
            "isqualified": "false",  # or players with few games are missing
        }
        return self._get("averages", AVERAGES_URL, params, "athletes")
