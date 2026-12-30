"""Nicknames of players, as a fixed list, because ESPN has none.

Source: Wikipedia's "List of nicknames in basketball" and the players' own articles, read on
2026-12-30, and chosen by hand. The one of Cooper Flagg is from an interview, and the source for
Fred VanVleet's is weaker.

To add one: it is in real use, not a joke at the player's expense, not plain initials, and not
simply the name we show already. Write the best known first. Take the id from the player's page at
ESPN and never by the name alone: sons have the names of their fathers.
"""

# ESPN id -> nicknames.
NICKNAMES: dict[str, tuple[str, ...]] = {
    "3064290": ("Air Gordon",),  # Aaron Gordon
    "3213": ("Big Al",),  # Al Horford
    "2991350": ("The Bald Mamba", "Carushow"),  # Alex Caruso
    "6585": ("Big Penguin",),  # Andre Drummond
    "3059319": ("Maple Jordan",),  # Andrew Wiggins
    "6583": ("The Brow",),  # Anthony Davis
    "4594268": ("Ant-Man",),  # Anthony Edwards
    "6580": ("The Big Panda",),  # Bradley Beal
    "4709138": ("Podz",),  # Brandin Podziemski
    "3448": ("Splash Mountain",),  # Brook Lopez
    "4277811": ("Young Bull",),  # Collin Sexton
    "5041939": ("The Maine Event",),  # Cooper Flagg
    "6606": ("Dame Time",),  # Damian Lillard
    "4278053": ("Off-Night",),  # Davion Mitchell
    "4066259": ("Swipa",),  # De'Aaron Fox
    "4066436": ("Mr. Do Something",),  # De'Anthony Melton
    "4278129": ("DominAyton",),  # Deandre Ayton
    "4683021": ("Turbo",),  # Deni Avdija
    "3936099": ("Airplane Mode",),  # Derrick Jones Jr.
    "3078576": ("The Buffalo",),  # Derrick White
    "3136193": ("Book",),  # Devin Booker
    "3155526": ("The Villain",),  # Dillon Brooks
    "3155942": ("Domas",),  # Domantas Sabonis
    "3908809": ("Spida",),  # Donovan Mitchell
    "3934673": ("The Big Ragu",),  # Donte DiVincenzo
    "4869342": ("The Great Barrier Thief",),  # Dyson Daniels
    "2991230": ("Steady Freddy",),  # Fred VanVleet
    "3134903": ("Young Glove", "The Mitten"),  # Gary Payton II
    "2990969": ("The Minivan",),  # Georges Niang
    "3032977": ("The Greek Freak",),  # Giannis Antetokounmpo
    "6578": ("The Black Falcon",),  # Harrison Barnes
    "4395702": ("Zai",),  # Isaiah Joe
    "4432810": ("Beef Stew",),  # Isaiah Stewart
    "4432848": ("Juan Wick",),  # Jaime Jaquez Jr.
    "3934672": ("Captain Clutch",),  # Jalen Brunson
    "4397189": ("Stix",),  # Jalen Smith
    "4593803": ("J-Dub",),  # Jalen Williams
    "3936299": ("The Blue Arrow",),  # Jamal Murray
    "3992": ("The Beard",),  # James Harden
    "4277961": ("The Block Panther",),  # Jaren Jackson Jr.
    "4065648": ("The Anomaly",),  # Jayson Tatum
    "6430": ("Jimmy Buckets",),  # Jimmy Butler III
    "3059318": ("The Process",),  # Joel Embiid
    "4065654": ("The Minister of Defense",),  # Jonathan Isaac
    "4277956": ("Poole Party",),  # Jordan Poole
    "4277869": ("Grand Theft Alvarado",),  # Jose Alvarado
    "3102530": ("The Bosnian Beast",),  # Jusuf Nurkic
    "3136195": ("KAT",),  # Karl-Anthony Towns
    "6450": ("The Claw",),  # Kawhi Leonard
    "3133603": ("Wave Papi",),  # Kelly Oubre Jr.
    "3133626": ("Kenny Hustle",),  # Kenrich Williams
    "3202": ("Slim Reaper", "Easy Money Sniper"),  # Kevin Durant
    "4066372": ("Red Velvet",),  # Kevin Huerter
    "6475": ("Game 6 Klay",),  # Klay Thompson
    "3102531": ("The Unicorn",),  # Kristaps Porzingis
    "2993874": ("Slow Mo",),  # Kyle Anderson
    "6442": ("Uncle Drew",),  # Kyrie Irving
    "4066336": ("The Finnisher",),  # Lauri Markkanen
    "1966": ("King James", "The King"),  # LeBron James
    "4397020": ("The Dorture Chamber",),  # Luguentz Dort
    "3945274": ("Luka Magic",),  # Luka Doncic
    "3064560": ("The Green Kornet", "The Big Elote"),  # Luke Kornet
    "2990992": ("The Cobra",),  # Marcus Smart
    "3147657": ("The Warden",),  # Mikal Bridges
    "5101761": ("Venom",),  # Mikel Brown Jr.
    "4431823": ("Deuce",),  # Miles McBride
    "4396971": ("Big Jelly",),  # Naz Reid
    "4397424": ("Neem the Dream",),  # Neemias Queta
    "3112335": ("Joker",),  # Nikola Jokic
    "6478": ("Vooch",),  # Nikola Vucevic
    "4595400": ("OMax",),  # Olivier-Maxence Prosper
    "3149673": ("Spicy P",),  # Pascal Siakam
    "4251": ("PG-13",),  # Paul George
    "4278562": ("BBall Paul",),  # Paul Reed
    "4395625": ("The Maple Mamba",),  # RJ Barrett
    "4066211": ("Time Lord",),  # Robert Williams III
    "3032976": ("The Stifle Tower",),  # Rudy Gobert
    "4066757": ("Money Merrill",),  # Sam Merrill
    "3975": ("Chef Curry",),  # Stephen Curry
    "2991235": ("Aquaman",),  # Steven Adams
    "4277905": ("Ice Trae",),  # Trae Young
    "5104157": ("Wemby", "The Alien"),  # Victor Wembanyama
}
