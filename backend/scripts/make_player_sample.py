"""Trim saved ESPN answers for the player pages to the fields we use.

    uv run python scripts/make_player_sample.py RAW_FOLDER OUT_FOLDER PLAYER_ID...

RAW_FOLDER holds <player id>-athlete.json, -bio.json, -stats.json and -playoffs.json.
"""

import json
import sys
from pathlib import Path

ATHLETE = (
    "id",
    "displayName",
    "age",
    "displayHeight",
    "displayWeight",
    "displayBirthPlace",
    "displayDraft",
)
STATS = {
    "averages": (
        "gamesPlayed",
        "avgMinutes",
        "fieldGoalPct",
        "threePointFieldGoalPct",
        "freeThrowPct",
        "avgRebounds",
        "avgAssists",
        "avgBlocks",
        "avgSteals",
        "avgPoints",
    ),
    "totals": (
        "fieldGoalsMade-fieldGoalsAttempted",
        "threePointFieldGoalsMade-threePointFieldGoalsAttempted",
        "freeThrowsMade-freeThrowsAttempted",
        "totalRebounds",
        "assists",
        "blocks",
        "steals",
        "points",
    ),
    "miscellaneous": ("doubleDouble", "tripleDouble"),
}


def pick(source: dict, *keys: str) -> dict:
    return {key: source[key] for key in keys if key in source}


def trim_category(raw: dict) -> dict:
    wanted = STATS[raw["name"]]

    def values(stats: list[str]) -> list[str]:
        by_name = dict(zip(raw["names"], stats, strict=True))
        return [by_name[name] for name in wanted]

    return {
        "name": raw["name"],
        "names": wanted,
        "statistics": [
            {
                **pick(row, "teamId", "teamSlug"),
                "season": pick(row["season"], "year"),
                "stats": values(row["stats"]),
            }
            for row in raw["statistics"]
        ],
        "totals": values(raw["totals"]),
    }


def trim_stats(raw: dict) -> dict:
    trimmed = {"filters": [pick(item, "name", "value") for item in raw["filters"]]}
    if raw.get("categories"):
        trimmed["categories"] = [trim_category(category) for category in raw["categories"]]
        slugs = {row["teamSlug"] for row in raw["categories"][0]["statistics"]}
        trimmed["teams"] = {
            slug: pick(team, "id", "abbreviation")
            for slug, team in raw["teams"].items()
            if slug in slugs
        }
    return trimmed


def trim_bio(raw: dict) -> dict:
    trimmed = {}
    if "awards" in raw:
        trimmed["awards"] = [pick(award, "name", "league", "seasons") for award in raw["awards"]]
    if "teamHistory" in raw:
        trimmed["teamHistory"] = [
            pick(team, "id", "displayName", "seasons") for team in raw["teamHistory"]
        ]
    return trimmed


def main(raw_folder: str, out_folder: str, *player_ids: str) -> None:
    out = Path(out_folder)
    out.mkdir(parents=True, exist_ok=True)
    for player_id in player_ids:

        def read(name: str, player_id: str = player_id) -> dict:
            return json.loads((Path(raw_folder) / f"{player_id}-{name}.json").read_text())

        sample = {
            "athlete": {"athlete": pick(read("athlete")["athlete"], *ATHLETE)},
            "bio": trim_bio(read("bio")),
            "stats": trim_stats(read("stats")),
            "playoffs": trim_stats(read("playoffs")),
        }
        path = out / f"{player_id}.json"
        path.write_text(json.dumps(sample, separators=(",", ":"), ensure_ascii=False) + "\n")
        print(f"{path}: {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main(*sys.argv[1:])
