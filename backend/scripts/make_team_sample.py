"""Trim saved ESPN answers for the team pages to the fields we use (no written comments).

    uv run python scripts/make_team_sample.py RAW_FOLDER OUT_FOLDER

RAW_FOLDER holds injuries.json, averages.json and roster-<team id>.json for every team.
"""

import json
import sys
from pathlib import Path

STATS = {
    "general": ("gamesPlayed", "avgMinutes", "avgRebounds"),
    "offensive": (
        "avgPoints",
        "avgAssists",
        "fieldGoalPct",
        "fieldGoalsAttempted",
        "threePointFieldGoalPct",
        "threePointFieldGoalsAttempted",
        "freeThrowPct",
        "freeThrowsAttempted",
    ),
    "defensive": ("avgSteals", "avgBlocks"),
}


def pick(source: dict, *keys: str) -> dict:
    return {key: source[key] for key in keys if key in source}


def trim_roster(raw: dict) -> dict:
    return {
        "team": pick(raw["team"], "id"),
        "athletes": [
            {
                **pick(player, "id", "displayName", "jersey"),
                "position": pick(player.get("position") or {}, "abbreviation"),
            }
            for player in raw["athletes"]
        ],
    }


def trim_injuries(raw: dict) -> dict:
    def link(athlete: dict) -> dict:
        return next(pick(link, "href") for link in athlete["links"] if "playercard" in link["rel"])

    return {
        "injuries": [
            {
                "injuries": [
                    {
                        **pick(entry, "status", "date"),
                        "athlete": {
                            **pick(entry["athlete"], "displayName"),
                            "links": [link(entry["athlete"])],
                        },
                        "details": pick(entry.get("details") or {}, "type", "side", "returnDate"),
                    }
                    for entry in team["injuries"]
                ]
            }
            for team in raw["injuries"]
        ]
    }


def trim_averages(raw: dict) -> dict:
    names = {category["name"]: category["names"] for category in raw["categories"]}

    def values(category: dict) -> list[float]:
        name = category["name"]
        by_name = dict(zip(names[name], category["values"], strict=True))
        return [round(by_name[stat], 2) for stat in STATS[name]]

    return {
        "requestedSeason": pick(raw["requestedSeason"], "year"),
        "pagination": pick(raw["pagination"], "count"),
        "categories": [{"name": name, "names": stats} for name, stats in STATS.items()],
        "athletes": [
            {
                "athlete": pick(player["athlete"], "id"),
                "categories": [
                    {"name": category["name"], "values": values(category)}
                    for category in player["categories"]
                ],
            }
            for player in raw["athletes"]
        ],
    }


def main(raw_folder: str, out_folder: str) -> None:
    raw, out = Path(raw_folder), Path(out_folder)

    def read(path: Path) -> dict:
        return json.loads(path.read_text())

    rosters = {path.stem.removeprefix("roster-"): path for path in raw.glob("roster-*.json")}
    samples = {
        "rosters": {id_: trim_roster(read(rosters[id_])) for id_ in sorted(rosters, key=int)},
        "injuries": trim_injuries(read(raw / "injuries.json")),
        "averages": trim_averages(read(raw / "averages.json")),
    }
    out.mkdir(parents=True, exist_ok=True)
    for name, sample in samples.items():
        path = out / f"{name}.json"
        path.write_text(json.dumps(sample, separators=(",", ":"), ensure_ascii=False) + "\n")
        print(f"{path}: {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main(*sys.argv[1:])
