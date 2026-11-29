"""World Juniors (the IIHF World Junior Championship, Dec 26 - Jan 5) from English Wikipedia's "<year> World Junior
Ice Hockey Championships" article, trimmed into the same game shape as sog/nhl.py.

No league feed carries the tournament (ESPN doesn't; the IIHF publishes no open data), but every Top Division game in
the article is an {{Ice hockey box}} template: date, local time, both teams, the score with OT/GWS, the arena. Editors
fill scores in within minutes of the horn. Article text is CC BY-SA 4.0, credited wherever the games show.

Quirks:
- The year in the title is January's: the 2027 article is the tournament from Dec 26, 2026.
- Times are local to the arena. The time zone comes from the arena's city (VENUE_TZ) through the tz database, which
  knows rule changes like Alberta's permanent UTC-6 from Nov 1, 2026 (so Edmonton's 12:00 is 1 PM Eastern, not the
  2 PM that schedules printed before the change); the article's "All times are local (UTC-6)" note is the fallback.
- Playoff boxes have no teams until the round before is over; those games are left out until they do.
- Anyone can edit Wikipedia, so a score only counts once two reads in a row agree (a vandal's edit reverted within
  minutes never settles anyone's picks).
- No ids in the article: a game's id is its local start (YYYYMMDDHHMM) and a digit for the arena, so it stays put
  as scores are filled in. If an editor moves a game's time, its picks stay with the old id and settle as no result.
"""
from __future__ import annotations

import os
import re
import zlib
from datetime import date as Date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from curl_cffi.requests import AsyncSession

LEAGUE = "wjc"
PREFIX = "WJ-"
API = "https://en.wikipedia.org/w/api.php"
# Wikimedia refuses requests without a real User-Agent naming the app and a contact (403 "Please set a user-agent").
UA = "ShotsOnGoal/1.0 (https://github.com/DieLaughing/shotsongoal)"
HEADERS = {"User-Agent": UA, "Api-User-Agent": UA}
EASTERN = ZoneInfo("America/New_York")
LICENCE = "https://creativecommons.org/licenses/by-sa/4.0/"

# Shown from a week before the opener until a few days after the final (the table stays up to read).
SHOW_FROM = (12, 19)    # Dec 19
SHOW_UNTIL = (1, 9)     # Jan 9

# National teams that have played the top division. Colours are each team's main jersey colour.
TEAMS = {
    "CAN": ("Canada", "#d52b1e"), "USA": ("United States", "#0a3161"), "SWE": ("Sweden", "#005b99"),
    "FIN": ("Finland", "#002f6c"), "CZE": ("Czechia", "#11457e"), "SVK": ("Slovakia", "#0b4ea2"),
    "SUI": ("Switzerland", "#c8102e"), "GER": ("Germany", "#2b2b2b"), "LAT": ("Latvia", "#9e3039"),
    "NOR": ("Norway", "#ba0c2f"), "DEN": ("Denmark", "#c8102e"), "KAZ": ("Kazakhstan", "#00a3c4"),
    "AUT": ("Austria", "#c8102e"), "RUS": ("Russia", "#d52b1e"), "BLR": ("Belarus", "#c8313e"),
    "SLO": ("Slovenia", "#005da4"), "FRA": ("France", "#0055a4"), "HUN": ("Hungary", "#477050"),
    "POL": ("Poland", "#dc143c"), "UKR": ("Ukraine", "#0057b7"), "JPN": ("Japan", "#bc002d"),
}

# Arena cities -> time zone. Add the host cities when a new tournament is announced.
VENUE_TZ = {
    "Edmonton": "America/Edmonton", "Red Deer": "America/Edmonton", "Calgary": "America/Edmonton",
    "Saint Paul": "America/Chicago", "Minneapolis": "America/Chicago", "Ottawa": "America/Toronto",
    "Halifax": "America/Halifax", "Moncton": "America/Moncton", "Vancouver": "America/Vancouver",
    "Victoria": "America/Vancouver", "Buffalo": "America/New_York", "Gothenburg": "Europe/Stockholm",
    "Gävle": "Europe/Stockholm", "Stockholm": "Europe/Stockholm", "Ostrava": "Europe/Prague",
    "Pardubice": "Europe/Prague", "Třinec": "Europe/Prague", "Brno": "Europe/Prague",
}

# Section headings -> the round a game box belongs to.
ROUNDS = {"group a": "Group A", "group b": "Group B", "relegation": "Relegation", "quarterfinal": "Quarterfinal",
          "semifinal": "Semifinal", "bronze": "Bronze medal game", "gold": "Gold medal game"}
MEDAL = {"Bronze medal game", "Gold medal game"}

_session: AsyncSession | None = None


def title(year: int) -> str:
    return f"{year} World Junior Ice Hockey Championships"


def article_url(year: int) -> str:
    return "https://en.wikipedia.org/wiki/" + title(year).replace(" ", "_")


def year_for(day: Date) -> int:
    """The tournament on (or nearest) a date: December belongs to next January's edition."""
    return day.year + 1 if day.month >= 7 else day.year


def showing(day: Date) -> bool:
    """Whether the app shows the tournament on this date (Tonight's section, the Pick'em pool). SOG_WJC_SHOW=1 shows
    it any day, for trying it out on a staging copy before December."""
    if os.environ.get("SOG_WJC_SHOW") == "1":
        return True
    return (day.month, day.day) >= SHOW_FROM or (day.month, day.day) <= SHOW_UNTIL


async def fetch(year: int) -> tuple[int, str]:
    """(revision id, wikitext) of the year's article."""
    global _session
    if _session is None:
        _session = AsyncSession(timeout=20, headers=HEADERS)
    r = await _session.get(API, params={"action": "parse", "page": title(year), "prop": "wikitext|revid",
                                         "format": "json", "formatversion": "2", "redirects": "1"})
    r.raise_for_status()
    p = r.json()["parse"]
    return p["revid"], p["wikitext"]


# ---- reading the article ------------------------------------------------------------------------
def _templates(text: str, name: str) -> list[tuple[int, str]]:
    """(position, body) of every {{name ...}}, nested templates and all."""
    out, low, start = [], text.lower(), 0
    marker = "{{" + name.lower()
    while (i := low.find(marker, start)) != -1:
        depth, j = 0, i
        while j < len(text) - 1:
            pair = text[j:j + 2]
            if pair == "{{":
                depth, j = depth + 1, j + 2
            elif pair == "}}":
                depth, j = depth - 1, j + 2
                if depth == 0:
                    break
            else:
                j += 1
        out.append((i, text[i + 2:j - 2]))
        start = j
    return out


def _params(body: str) -> dict[str, str]:
    """Named parameters of one template body. Splits on top-level pipes only, so {{ihj|SWE}} stays whole."""
    parts, depth, cur, i = [], 0, "", 0
    while i < len(body):
        two = body[i:i + 2]
        if two in ("{{", "[["):
            depth, cur, i = depth + 1, cur + two, i + 2
        elif two in ("}}", "]]"):
            depth, cur, i = depth - 1, cur + two, i + 2
        elif body[i] == "|" and depth == 0:
            parts.append(cur)
            cur, i = "", i + 1
        else:
            cur, i = cur + body[i], i + 1
    parts.append(cur)
    out = {}
    for p in parts[1:]:
        if "=" in p:
            k, v = p.split("=", 1)
            out[k.strip().lower()] = v.strip()
    return out


def team_code(cell: str) -> str:
    """'{{ihj-rt|SWE}}' / "'''{{ihj|USA}}'''" -> 'SWE'; '5A', '' or 'Winner QF1' -> '' (not known yet)."""
    m = re.search(r"\{\{\s*ih[a-z-]*\s*\|\s*([A-Z]{3})", cell)
    return m.group(1) if m else ""


def _plain(text: str) -> str:
    text = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", text)
    return re.sub(r"\{\{[^{}]*\}\}|<[^>]+>|'''?", "", text).strip()


def _offset_note(text: str) -> timezone | None:
    """The article's "All times are local (UTC−7)" note, as a fixed offset."""
    m = re.search(r"UTC\s*([+−-])\s*(\d{1,2})(?::(\d\d))?", text)
    if not m:
        return None
    sign = -1 if m.group(1) in "−-" else 1
    return timezone(sign * timedelta(hours=int(m.group(2)), minutes=int(m.group(3) or 0)))


def _zone(stadium: str, fallback) -> ZoneInfo | timezone | None:
    city = _plain(stadium).split(",")[-1].strip()
    if city in VENUE_TZ:
        return ZoneInfo(VENUE_TZ[city])
    return next((ZoneInfo(z) for c, z in VENUE_TZ.items() if c in stadium), fallback)


def _score(cell: str) -> tuple[int | None, int | None, str | None]:
    """'3–2', '4–3 <small>GWS</small>', '1–2 {{small|[[...|OT]]}}' -> (3, 2, None|'OT'|'SO')."""
    m = re.match(r"\s*(\d+)\s*[–-]\s*(\d+)", _plain(cell) or "")
    if not m:
        return None, None, None
    end = "SO" if re.search(r"GWS|SO\b|[Ss]hootout", cell) else "OT" if re.search(r"\bOT\b|[Oo]vertime", cell) else None
    return int(m.group(1)), int(m.group(2)), end


def parse(text: str) -> list[dict]:
    """Every Top Division game box as {local start, zone, round, teams, score}; boxes after the Top Division
    (Division I and below) are left out."""
    top = re.search(r"^==\s*Top Division\s*==\s*$", text, re.M)
    end = re.search(r"^==\s*Division I\b", text, re.M)
    lo, hi = (top.start() if top else 0), (end.start() if end else len(text))
    heads = [(m.start(), m.group(1).strip().lower()) for m in re.finditer(r"^=+\s*([^=\n]+?)\s*=+\s*$", text, re.M)]
    fallback = _offset_note(text)
    games = []
    for pos, body in _templates(text, "Ice hockey box"):
        if not lo <= pos < hi:
            continue
        head = next((h for p, h in reversed(heads) if p < pos), "")
        rnd = next((r for k, r in ROUNDS.items() if k in head), "")
        p = _params(body)
        try:
            day = datetime.strptime(_plain(p.get("date", "")), "%B %d, %Y")
            clock = datetime.strptime(p.get("time", "").replace(" ", "").lower(), "%I:%M%p")
        except ValueError:
            continue
        zone = _zone(p.get("stadium", ""), fallback)
        if zone is None:
            continue
        local = day.replace(hour=clock.hour, minute=clock.minute, tzinfo=zone)
        s1, s2, outcome = _score(p.get("score", ""))
        games.append({"local": local, "round": rnd, "team1": team_code(p.get("team1", "")),
                      "team2": team_code(p.get("team2", "")), "s1": s1, "s2": s2, "outcome": outcome,
                      "venue": _plain(p.get("stadium", "")).split(",")[0].strip()})
    return games


def game_id(g: dict) -> int:
    return int(g["local"].strftime("%Y%m%d%H%M")) * 10 + zlib.crc32(g["venue"].encode()) % 10


def _team(code: str, score) -> dict:
    name, colour = TEAMS.get(code, (code, "#666666"))
    return {"abbr": PREFIX + code, "code": code, "name": name, "place": "", "score": score, "color": colour}


def build(parsed: list[dict], seen: dict[str, list], now: datetime) -> tuple[list[dict], dict[str, list]]:
    """Games in the app's shape, and the scores read this time (the next read's `seen`). A score counts only when it
    matches the one read last time; until then the game shows as started without a result."""
    out, read = [], {}
    for g in parsed:
        if not g["team1"] or not g["team2"]:
            continue   # a playoff game whose teams aren't known yet
        gid = game_id(g)
        start = g["local"].astimezone(timezone.utc)
        score = [g["s1"], g["s2"], g["outcome"]] if g["s1"] is not None else None
        if score:
            read[str(gid)] = score
        sure = score is not None and seen.get(str(gid)) == score
        state = "final" if sure else "live" if start <= now else "pre"
        out.append({
            "id": gid, "league": LEAGUE, "date": start.astimezone(EASTERN).date().isoformat(),
            "start": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "state": state, "raw_state": state.upper(),
            "away": _team(g["team1"], score[0] if sure else None), "home": _team(g["team2"], score[1] if sure else None),
            "period": None, "clock": None, "running": False, "intermission": False,
            "outcome": score[2] if sure else None, "venue": g["venue"], "round": g["round"],
            "medal": g["round"] in MEDAL, "broadcasts": [],
        })
    out.sort(key=lambda x: (x["start"], x["id"]))
    return out, read


def day(games: list[dict], date: str) -> dict:
    """One date's games in the shape of nhl.parse_score, with the nearest dates that have games."""
    dates = sorted({g["date"] for g in games})
    return {"date": date, "prev": max((d for d in dates if d < date), default=None),
            "next": min((d for d in dates if d > date), default=None),
            "games": [g for g in games if g["date"] == date], "league": LEAGUE}


def with_states(games: list[dict], now: datetime) -> list[dict]:
    """The saved copy is up to a poll old: a game not yet settled is live from its start time, else still to come."""
    t = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    return [g if g["state"] == "final" else {**g, "state": "live" if g["start"] <= t else "pre",
                                             "raw_state": "LIVE" if g["start"] <= t else "PRE"} for g in games]
