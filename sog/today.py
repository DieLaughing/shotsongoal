"""What's on today, for the public landing page (gamesinpints.com shows it as one line under the logo).

Only leagues, matchups of showcase games, counts and start times: nothing about anyone who uses the app. Built from the
saved scoreboard, so a visit to the landing page never makes the app call the NHL.
"""
from __future__ import annotations

from datetime import datetime, timezone

from .feed import EASTERN, slate_date

APP = "https://shotsongoal.gamesinpints.com/"


def clock(iso: str) -> str:
    """'2026-12-01T00:00:00Z' -> '7 PM' (Eastern); '7:30 PM' when it isn't on the hour."""
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(EASTERN)
    return t.strftime("%-I %p") if t.minute == 0 else t.strftime("%-I:%M %p")


def items(day: dict | None, now: datetime | None = None) -> list[dict]:
    """[{"text", "href", "live"}] for today's slate: showcase games by name (Winter Classic: COL at UTA, 8 PM) and the
    rest of the NHL as a count. Games already over drop out; a day with nothing left to play gives []."""
    now = now or datetime.now(timezone.utc)
    if not day or day.get("date") != slate_date(now):
        return []
    games = [g for g in day.get("games") or [] if g.get("state") in ("pre", "live") and g.get("start")]
    out, rest = [], []
    for g in sorted(games, key=lambda g: g["start"]):
        ev = g.get("event")
        if ev and ev.get("kind") in ("outdoor", "stadium", "global"):
            when = "live now" if g["state"] == "live" else clock(g["start"])
            out.append({"text": f"{ev['name']}: {g['away']['abbr']} at {g['home']['abbr']}, {when}",
                        "href": f"{APP}#/game/{g['id']}", "live": g["state"] == "live"})
        else:
            rest.append(g)
    if rest:
        live = sum(g["state"] == "live" for g in rest)
        nxt = next((g for g in rest if g["state"] == "pre"), None)
        n = len(rest)
        if live:
            text = f"NHL: {live} live now" + (f", {n - live} more from {clock(nxt['start'])}" if nxt else "")
        else:
            text = f"NHL: {n} game{'' if n == 1 else 's'} from {clock(nxt['start'])}"
        out.append({"text": text, "href": APP, "live": bool(live)})
    return out
