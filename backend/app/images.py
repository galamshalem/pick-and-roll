"""Links to team logos and player photos at ESPN.

Only links: the images belong to others, so we neither store them nor fetch them. The browser loads
them, and the frontend shows the abbreviation or initials when one is missing. The width and height
are twice the display size, for sharp screens.
"""

IMAGES_URL = "https://a.espncdn.com/combiner/i?img=/i"


def logo_url(abbreviation: str) -> str:
    return f"{IMAGES_URL}/teamlogos/nba/500/{abbreviation.lower()}.png&w=96&h=96"


def photo_url(player_id: str) -> str:
    return f"{IMAGES_URL}/headshots/nba/players/full/{player_id}.png&w=96&h=70"


def large_photo_url(player_id: str) -> str:
    return f"{IMAGES_URL}/headshots/nba/players/full/{player_id}.png&w=320&h=233"
