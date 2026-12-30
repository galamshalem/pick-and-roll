"""Who was hurt and left a game. ESPN's list of plays doesn't say it, so we read two of its texts:

- the report of the game: "Name left in the second quarter with a sprained ankle"
- the injury list: "Name (ankle) exited Monday's loss and did not return"

A wrong name is worse than a missing one. So each has one narrow pattern that must fit as a whole,
from the name to the injury, and whatever says it differently is left out. After that, words that
point to another game, another reason or a return drop it again. We keep the player and the body
part, in our own words, and never the text.
"""

import html
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime

WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
_WEEKDAY = "|".join(WEEKDAYS)

# Injuries

_PARTS = (
    "abdomen|abdominal|achilles|ankle|arm|back|bicep|calf|chest|elbow|eye|face|finger|foot|forearm|"
    "groin|hamstring|hand|head|heel|hip|jaw|knee|leg|mouth|neck|nose|oblique|pectoral|pelvis|"
    "quadriceps|quad|ribs|rib|shin|shoulder|thigh|thumb|toe|tooth|triceps|wrist"
)
_ILLNESSES = "concussion|cramp|illness|migraine"
_PART = re.compile(
    rf"\b(?:(left|right|lower|upper)[ -]+)?({_PARTS}|{_ILLNESSES})(?:s|es)?\b", re.IGNORECASE
)
_HURT = (
    r"(?:injur(?:y|ies|ed)|hurt|sprain(?:ed)?|strain(?:ed)?|bruised?|sore(?:ness)?|tightness|"
    r"spasms?|cramps?|cramping|concussion|migraines?|illness|fractured?|broken|torn|dislocated|"
    r"dislocation|hyperextended|hyperextension|contusion|laceration|twisted|discomfort|"
    r"inflammation|tendinitis)"
)
_DETAIL = (
    r"(?:an?|the|his|to|in|of|apparent|possible|suspected|minor|serious|severe|mild|left|right|"
    r"lower|upper|mid)"
)
# "A sprained left ankle", "an injury to his right shoulder": only such words, one an injury.
_INJURY = rf"(?:(?:{_DETAIL}|(?:{_PARTS}))[ -])*{_HURT}(?:[ -](?:{_DETAIL}|{_HURT}|(?:{_PARTS})))*"
_GOT_HURT = (
    r"(?:(?:suffer|sustain)(?:ed|ing)|(?:injur|hurt|sprain|strain|bruis|twist|tweak|"
    r"hyperextend|dislocat|aggravat)(?:ed|ing)?)"
)
_ITS_PART = rf"(?:(?:{_DETAIL}|{_HURT}) )*(?:{_PARTS}|{_ILLNESSES})s?"
# "Taking an elbow to the head": the part is the one that was hit.
_BLOW = (
    r"(?:(?:taking|he took) an? (?:\w+ )?(?:elbow|knee|shoulder|forearm|hand|blow|shot|hit) to|"
    r"(?:being|getting|he was) (?:hit|elbowed|struck|kneed|kicked|poked) (?:in|on))"
)
_CAUSE = (
    rf"(?:(?:with|because of|due to) (?P<injury>{_INJURY})"
    rf"|after (?:he )?{_GOT_HURT} (?P<hurt>{_ITS_PART}|{_INJURY})"
    rf"|after {_BLOW} (?P<blow>the (?:left |right )?(?:{_PARTS}))"
    r"|(?:injured|hurt|ill))\b"
)


def body_part(text: str) -> str | None:
    """The first body part or illness in a text, such as "right shoulder", in lower case."""
    match = _PART.search(text)
    if match is None:
        return None
    side, part = (match[1] or "").lower(), match[2].lower()
    part = {"abdominal": "abdomen", "ribs": "rib", "quadriceps": "quad"}.get(part, part)
    return f"{side} {part}".strip()


# The game

_RESULT = r"(?:game|contest|matchup|loss|win|victory|defeat)"
_SCORE = r"(?:(?:\d+-\d+|blowout|overtime|double-overtime|home|road|narrow) )*"
_NUMBER = r"(?:\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)"
_PERIOD = (
    r"(?:the )?(?:(?:first|second|third|fourth|opening|final|middle of (?:the|that|a)) )*"
    r"(?:game|quarter|half|period|overtime|run|minutes?)"
)
_WHERE = (
    rf"(?:(?:the|(?:{_WEEKDAY})(?:'s| night's)) {_SCORE}{_RESULT}"
    rf"|(?:(?:early|late|midway|just|only|about|{_NUMBER} (?:seconds?|minutes?)) )*"
    rf"(?:in|into|through|during) (?:the )?{_PERIOD}"
    r"|in the (?:first|second|third|fourth)|midway through"
    r"|early|for good|for the locker room)"
)
_NOT_BACK = re.compile(
    r"\b(?:did not|didn't|never|would not|wouldn't|will not|won't|could not|couldn't) "
    r"return(?:ed)?\b"
    r"|\b(?:was |is )?(?:unable|not able) to return\b",
    re.IGNORECASE,
)
_BACK = re.compile(
    r"\b(?:return(?:ed|s|ing)?|re-?enter(?:ed|ing)|(?:came|checked|went|was|got|be|being|coming|"
    r"checking) back(?! (?:spasms|injury|soreness|tightness))|briefly|temporarily|was cleared|"
    r"played (?:in )?the (?:final|last|rest|second|third|fourth)|stayed in|played through)\b",
    re.IGNORECASE,
)
_OTHER_REASON = re.compile(
    r"\b(?:eject\w*|foul(?:ed|ing)? out|sixth foul|disqualif\w*)\b", re.IGNORECASE
)
_NOT_SURE = re.compile(
    r"\b(?:could|would|might|may|should|if|unless|neither|nor|nobody|not|never|without leaving|"
    r"nearly|almost|feared)\b|n't\b",
    re.IGNORECASE,
)
_OTHER_GAME = re.compile(
    r"\b(?:last|previous|earlier (?:this|in the) (?:week|month|season)|since|ago|yesterday|missed|"
    r"(?:games|a game|(?:day|night|week|month|season|year)s?) (?:after|before|earlier)|"
    r"opener|opening night|preseason|exhibition|summer league|playoffs?|postseason|finals|"
    r"Christmas|Thanksgiving|New Year\w*|All-Star|"
    r"(?:Jan|Feb|March|April|Oct|Nov|Dec)[a-z]*\.?(?: \d+)?)\b",
    re.IGNORECASE,
)


def _other_day(text: str, day: date) -> bool:
    """Whether a text names a day of the week, but not the one of the game."""
    named = set(re.findall(_WEEKDAY, text))
    return bool(named) and named != {WEEKDAYS[day.weekday()]}


# The report of a game

_UNKNOWN = "?"
_MARK = re.compile(r"⟦([0-9]+|\?)⟧")
_SUFFIX = r"(?:Jr|Sr|II|III|IV)"
_SENTENCES = re.compile(
    r"(?<=[.!?])(?<![A-Z]\.)(?<!Jr\.)(?<!Sr\.)(?<!St\.)(?<!\bvs\.)[\"”]?\s+(?=[\"“(]?[A-Z⟦])|\n\s*\n"
)
# Words that can stand before a player's last name with a capital letter. After any other it is
# somebody else: "Rob Homer" isn't "Aldo Homer".
_BEFORE_NAME = (
    "After|Also|And|As|Before|Both|But|Center|Even|Forward|Guard|Later|Meanwhile|Rookie|Still|Star|"
    "Then|They|Though|Veteran|When|While|With|Without"
)
_OTHER_PERSON = re.compile(
    r"(?:\b(?:coach|referee|official|umpire|trainer|assistant|owner|president|manager|Mr\.|Dr\.) "
    rf"|\b(?!(?:{_BEFORE_NAME}) )[A-Z][\w.-]*(?<!'s) )$",
)
_STATS = (
    rf"(?:had|scored|added|collected|finished with|totaled) (?:(?:{_NUMBER}|and|in|just|only|his|"
    r"\w+-high|points?|rebounds?|assists?|steals?|blocks?|minutes?),? )+(?:before|prior to)"
)
_EXIT = re.compile(
    r"⟦(?P<id>[0-9]+)⟧"
    r"(?:"
    # ", a rookie," or ", who", or nothing
    r"(?:, (?:an?|the|one|their|his) [^,⟦⟧]*,|(?P<who>,? who))? "
    r"(?:left|exited|departed|(?:had|was forced) to (?:leave|exit|depart))"
    rf"| {_STATS} (?:leaving|exiting|departing)"
    r")"
    rf"(?: {_WHERE})* {_CAUSE}"
    # and what follows must not change the meaning
    rf"(?=(?: {_WHERE})*(?:[.!?;]|$|(?(who),|(?!)))| (?:and (?:(?:did not|didn't|never) return|⟦)|"
    r"after |when he |while |in a |on an? ))"
)
_HURT_AND_LEFT = re.compile(
    rf"⟦(?P<id>[0-9]+)⟧ (?:was (?:injured|hurt)|{_GOT_HURT} (?P<hurt>{_ITS_PART}))"
    rf"(?: {_WHERE})* and (?:(?:left|exited)(?: {_WHERE})+|(?:did not|didn't) return)(?=[.!?,;]|$)"
)


def _last_name(name: str) -> str:
    return re.sub(rf"\s+{_SUFFIX}\.?$", "", name).split(maxsplit=1)[-1]


def _mark_players(story: str, names: Mapping[str, str]) -> str:
    """The story with ⟦id⟧ in place of every player. ESPN links a player once, and then writes only
    the last name, so we look for those too. If it isn't clear who is meant it becomes ⟦?⟧."""
    text = story.replace("⟦", "(").replace("⟧", ")")
    # With the period of "Jr." after the link, unless it ends the sentence.
    text = re.sub(
        rf"<a [^>]*?/player/_/id/([0-9]+)[^>]*>[^<]*?</a>(?:,? {_SUFFIX}\b)?"
        r"(?:\.(?=[,\s]+[a-z(]|,))?",
        r"⟦\1⟧",
        text,
    )
    text = html.unescape(re.sub(r"<[^>]*>", "", text)).replace("’", "'")
    text = re.sub(r"[ \t]+", " ", text)
    mark_of = {name: f"⟦{player_id}⟧" for player_id, name in names.items()}
    if len(mark_of) < len(names):  # two players with the same full name
        same = [name for name in mark_of if list(names.values()).count(name) > 1]
        mark_of |= dict.fromkeys(same, f"⟦{_UNKNOWN}⟧")
    by_name: dict[str, set[str]] = {}
    for player_id, name in names.items():
        by_name.setdefault(_last_name(name), set()).add(player_id)
        if _last_name(name) != name:
            full = rf"{re.escape(name.removesuffix('.'))}(?:\.(?=[,\s]+[a-z(]|,))?"
            text = re.sub(rf"(?<![\w-]){full}(?![\w-])", mark_of[name], text)
    for last_name in sorted(by_name, key=len, reverse=True):
        ids = by_name[last_name]

        def mark(match: re.Match[str], ids: set[str] = ids) -> str:
            before = match.string[max(0, match.start() - 40) : match.start()]
            is_clear = len(ids) == 1 and not _OTHER_PERSON.search(before)
            return f"⟦{next(iter(ids)) if is_clear else _UNKNOWN}⟧"

        text = re.sub(rf"(?<![\w-]){re.escape(last_name)}(?![\w-])", mark, text)
    return text


def _says_back(sentence: str) -> bool:
    return bool(_BACK.search(_NOT_BACK.sub("", sentence)))


def _who_left(sentence: str, day: date) -> list[tuple[str, str | None]]:
    if _OTHER_REASON.search(sentence) or _OTHER_GAME.search(sentence) or _says_back(sentence):
        return []
    if _other_day(sentence, day) or _NOT_SURE.search(_NOT_BACK.sub("", sentence)):
        return []
    found = []
    for pattern in (_EXIT, _HURT_AND_LEFT):
        for match in pattern.finditer(sentence):
            words = match.groupdict()
            cause = words.get("injury") or words.get("hurt") or words.get("blow") or ""
            found.append((match["id"], body_part(cause)))
    return found


def _came_back(player_id: str, sentences: list[str], number: int) -> bool:
    """Whether the report says that the player returned: in any sentence with the name, or in those
    after the exit, up to the next one about somebody else."""
    is_him = f"⟦{player_id}⟧"
    if any(is_him in sentence and _says_back(sentence) for sentence in sentences):
        return True
    for sentence in sentences[number + 1 :]:
        if _MARK.search(sentence) and is_him not in sentence:
            return _says_back(sentence) and bool(re.match(r"\W*(?:But )?he\b", sentence, re.I))
        if _says_back(sentence):
            return True
    return False


def exits_in_report(
    story: str, names: Mapping[str, str], played: set[str], day: date
) -> dict[str, str | None]:
    """The players who were hurt and left this game, and the body part if it is known.

    `names` are all players of both teams by id, and `played` those who were in the game.
    """
    sentences = _SENTENCES.split(_mark_players(story, names))
    found: dict[str, str | None] = {}
    for number, sentence in enumerate(sentences):
        for player_id, part in _who_left(sentence, day):
            if player_id in played and not _came_back(player_id, sentences, number):
                found[player_id] = found.get(player_id) or part
    return found


# The injury list


@dataclass(frozen=True)
class Exit:
    """The injury list said that this player had to leave a game."""

    player_id: str
    reported_at: datetime
    weekday: int | None  # of the game, 0 for Monday, if it was named
    body_part: str | None


# The comment must begin with the player it is about: "Name (ankle) exited Monday's 99-90 loss".
_LIST_EXIT = re.compile(
    r"\s*(?:[A-Z][\w.'-]* ){1,4}(?:\((?P<reason>[^)]*)\) )?"
    r"(?:(?:exited|left|departed)(?: early)?(?: from| during| in)?"
    r"|(?:won't|will not|didn't|did not) return (?:to|during|in)"
    r"|(?:is |was |has been )?(?:ruled )?out for the (?:rest|remainder) of) "
    rf"(?:(?P<day>{_WEEKDAY})(?:'s| night's)|the) {_SCORE}{_RESULT}\b(?! action)"
)
_NO_REASON = {"", "not specified", "undisclosed", "unknown", "other"}


def _is_ailment(text: str) -> bool:
    return bool(_PART.search(text) or re.search(rf"\b{_HURT}\b", text, re.IGNORECASE)) and not (
        re.search(r"\bnot injury\b", text, re.IGNORECASE)
    )


def exit_in_comment(comment: str, kind: str) -> tuple[bool, int | None]:
    """Whether a comment of the injury list says that its player was hurt and left a game, and on
    what day. `kind` is ESPN's own word for the injury, such as "Ankle" or "Personal"."""
    text = html.unescape(comment).replace("’", "'")
    match = _LIST_EXIT.match(text)
    if match is None or _OTHER_REASON.search(text) or _says_back(text):
        return False, None
    reasons = [match["reason"] or ""] if match["reason"] else []
    if kind.strip().lower() not in _NO_REASON:
        reasons.append(kind)
    if not reasons or not all(map(_is_ailment, reasons)):
        return False, None
    return True, WEEKDAYS.index(match["day"]) if match["day"] else None
