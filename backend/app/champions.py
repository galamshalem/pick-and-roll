"""The NBA champions, as a fixed list, because our data source has no titles of players.

Source: the winner of the last Finals game of each season in ESPN's scoreboard of that month, read
on 2026-12-24 (each was marked as the end of the series). The oldest current player joined in 2003,
so earlier champions are not needed. Add a line after the Finals in June.
"""

# The year the season ended -> ESPN's team id.
CHAMPIONS = {
    2004: "8",  # Detroit
    2005: "24",  # San Antonio
    2006: "14",  # Miami
    2007: "24",  # San Antonio
    2008: "2",  # Boston
    2009: "13",  # LA Lakers
    2010: "13",  # LA Lakers
    2011: "6",  # Dallas
    2012: "14",  # Miami
    2013: "14",  # Miami
    2014: "24",  # San Antonio
    2015: "9",  # Golden State
    2016: "5",  # Cleveland
    2017: "9",  # Golden State
    2018: "9",  # Golden State
    2019: "28",  # Toronto
    2020: "13",  # LA Lakers
    2021: "15",  # Milwaukee
    2022: "9",  # Golden State
    2023: "7",  # Denver
    2024: "2",  # Boston
    2025: "25",  # Oklahoma City
    2026: "18",  # New York
}
