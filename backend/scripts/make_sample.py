"""Trim saved ESPN answers to the fields we use.

    uv run python scripts/make_sample.py OUT.json CHOICE[,CHOICE...] RAW.json...

A choice is a game id, or a US Eastern day (YYYY-MM-DD) for every game on that day.
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def pick(source: dict, *keys: str) -> dict:
    return {key: source[key] for key in keys if key in source}


def trim(event: dict) -> dict:
    competition = event["competitions"][0]
    competitors = [
        {
            **pick(team, "homeAway", "winner", "score"),
            "team": pick(team["team"], "id", "abbreviation", "displayName"),
            "records": [
                pick(r, "type", "summary") for r in team.get("records", []) if r["type"] == "total"
            ],
        }
        for team in competition["competitors"]
    ]
    return {
        **pick(event, "id", "date", "shortName"),
        "season": pick(event["season"], "year", "type"),
        "status": {"type": pick(event["status"]["type"], "name", "state", "completed")},
        "competitions": [
            {
                "type": pick(competition["type"], "abbreviation"),
                **pick(competition, "neutralSite"),
                "notes": [pick(note, "headline") for note in competition.get("notes", [])],
                "competitors": competitors,
            }
        ],
    }


def main(out: str, chosen: str, *raw_files: str) -> None:
    events = [event for file in raw_files for event in json.loads(Path(file).read_text())["events"]]

    def wanted(event: dict) -> bool:
        tipoff = datetime.fromisoformat(event["date"]).astimezone(ZoneInfo("America/New_York"))
        return not {event["id"], str(tipoff.date())}.isdisjoint(chosen.split(","))

    kept = [trim(event) for event in events if wanted(event)]
    lines = ",\n".join(json.dumps(event, separators=(",", ":")) for event in kept)
    Path(out).write_text(f'{{"events":[\n{lines}\n]}}\n')
    print(f"{out}: {len(kept)} games")


if __name__ == "__main__":
    main(*sys.argv[1:])
