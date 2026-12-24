"""The bot, "Sixth Man".

- model.py: ratings and forecasts; no database, files or network
- settings.py: the final settings, and which season is used for what
- history.py: past seasons in data/history/, and the command that imports them
- evaluation.py: accuracy, Brier score and the baselines
- tune.py: the command that chooses settings on the tuning seasons
- report.py: the command that tests the final settings once, on a season not used before
- forecaster.py: makes and saves the forecasts for today's games
- reasons.py: puts the parts of a forecast into words
- routes.py: GET /bot/report
"""
