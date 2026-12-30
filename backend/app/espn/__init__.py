"""Everything that touches ESPN. Nothing outside this package contacts it.

- client.py: the requests
- scoreboard.py: games
- teams.py: rosters, season averages and injuries
- transactions.py: what the league's list says about trades
- summaries.py: how a finished game went
- exits.py: who was hurt and left a game
- players.py: the career of one player
- saving.py: how an import is saved
- __main__.py: the command, `python -m app.espn`

API requests read our own database and never wait for ESPN. The one exception is the first visit to
a player, which has strict limits (app/careers.py).
"""

from app.espn.client import EspnClient, EspnError

__all__ = ["EspnClient", "EspnError"]
