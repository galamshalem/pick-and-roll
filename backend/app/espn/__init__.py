"""Everything that touches ESPN. Nothing outside this package contacts it.

- client.py: the requests
- scoreboard.py: games
- teams.py: rosters, season averages and injuries
- saving.py: how an import is saved
- __main__.py: the command, `python -m app.espn`

API requests never call any of it: they read our own database.
"""

from app.espn.client import EspnClient, EspnError

__all__ = ["EspnClient", "EspnError"]
