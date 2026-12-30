"""Make data/sample/details.json from ESPN's summaries of the finished sample games.

    uv run python scripts/make_sample_details.py FOLDER

FOLDER holds one answer for each game, named GAME_ID.json. Only our own short result is saved: the
points by period, the best players and the events, and none of ESPN's text. It asks nothing itself.
"""

import json
import sys
from datetime import date
from pathlib import Path

from app.espn.summaries import parse_summary
from app.sample import DETAILS_PATH, read_demo


def main(folder: Path) -> None:
    details = {}
    for game in read_demo(date(2026, 12, 25)):
        if game.status != "final":
            continue
        answer = json.loads((folder / f"{game.espn_id}.json").read_text())
        found = parse_summary(answer, game.espn_id)
        if found.score != (game.home.score, game.away.score):
            raise SystemExit(f"Game {game.espn_id} ended differently in the sample")
        details[game.espn_id] = {
            "periods": found.periods,
            "home_best": found.home_best,
            "away_best": found.away_best,
            "events": found.events,
        }
    lines = (f"{json.dumps(id_)}: {json.dumps(it)}" for id_, it in details.items())
    DETAILS_PATH.write_text("{\n" + ",\n".join(lines) + "\n}\n")
    print(f"Saved the details of {len(details)} games")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
