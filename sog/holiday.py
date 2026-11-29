"""The NHL's holidays: the Christmas break on Tonight and Pick'em, and the holiday roster freeze on the Wire.

- Christmas break: the run of game-free days around Dec 25, read from the saved team schedules like the Calendar does
  (Dec 23-25 in 2026-27). On those days Tonight and Pick'em say so and point at what's next: the day the NHL is back
  (how many games, first puck drop) and the World Juniors when they start.
- Roster freeze: from 11:59 PM on Dec 19 until 12:01 AM on Dec 28 (the league's rule, local time; Eastern here) no
  trades or waiver claims. The Wire shows a banner; when it lifts, people with trade alerts get one push at 9 AM
  (announcements never go out in the middle of the night).
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

EASTERN = ZoneInfo("America/New_York")
FREEZE_FROM = (12, 19, 23, 59)        # month, day, hour, minute (Eastern)
FREEZE_UNTIL = (12, 28, 0, 1)
FREEZE_PUSH_AT = 9                    # the "trades are back" push goes out from 9 AM on the 28th...
FREEZE_PUSH_UNTIL = 21                # ...until 9 PM; a server down all that day skips it rather than ping at night


def _eastern(now: datetime) -> datetime:
    return now.astimezone(EASTERN)


def freeze(now: datetime) -> dict | None:
    """{"from", "until"} (ISO, Eastern) while the holiday roster freeze is on, else None."""
    t = _eastern(now)
    y = t.year if t.month == 12 else t.year - 1
    start = datetime(y, *FREEZE_FROM, tzinfo=EASTERN)
    end = datetime(y, *FREEZE_UNTIL, tzinfo=EASTERN)
    return {"from": start.isoformat(), "until": end.isoformat()} if start <= t < end else None


def freeze_push_due(now: datetime) -> str | None:
    """The sent-key for the end-of-freeze push when it's time to send it (Dec 28, 9 AM to 9 PM Eastern), else None."""
    t = _eastern(now)
    if t.month == 12 and t.day == FREEZE_UNTIL[1] and FREEZE_PUSH_AT <= t.hour < FREEZE_PUSH_UNTIL:
        return f"freeze-end:{t.year}"
    return None


def christmas_break(nhl_dates: set[str], year: int) -> tuple[str, str] | None:
    """(first, last) day of the game-free run around Dec 25 of `year`, from the dates that have NHL games. None when
    Dec 25 has games or the schedule for December isn't known (no games at all that month)."""
    if not any(d.startswith(f"{year}-12-") for d in nhl_dates) or f"{year}-12-25" in nhl_dates:
        return None
    xmas = date(year, 12, 25)
    a = b = xmas
    while a.day > 1 and (a - timedelta(days=1)).isoformat() not in nhl_dates:
        a -= timedelta(days=1)
    while (b + timedelta(days=1)).isoformat() not in nhl_dates and (b - xmas).days < 10:
        b += timedelta(days=1)
    return a.isoformat(), b.isoformat()


def break_note(day: str, nhl_games: list[dict], wjc_games: list[dict]) -> dict | None:
    """What Tonight and Pick'em say on a Christmas-break day: {"from", "to", "back": {date, n, first}, "wjc":
    {date, first, game} or None}. None on any other day. `nhl_games` = the season from the saved schedules."""
    year = int(day[:4])
    dates = {g["date"] for g in nhl_games if g.get("date")}
    span = christmas_break(dates, year)
    if not span or not span[0] <= day <= span[1]:
        return None
    back_day = min((d for d in dates if d > span[1]), default=None)
    back = None
    if back_day:
        games = sorted((g for g in nhl_games if g.get("date") == back_day and g.get("start")), key=lambda g: g["start"])
        back = {"date": back_day, "n": len([g for g in nhl_games if g.get("date") == back_day]),
                "first": games[0]["start"] if games else None}
    wjc = None
    ahead = sorted((g for g in wjc_games if g.get("date", "") >= day and g.get("start")), key=lambda g: g["start"])
    if ahead:
        opener = ahead[0]["date"]
        first_day = [g for g in ahead if g["date"] == opener]
        # The game to name: Canada's or the USA's on the opening day (the ones most of us watch), else the first one.
        star = next((g for g in first_day if {"WJ-CAN", "WJ-USA"} & {g["away"]["abbr"], g["home"]["abbr"]}), first_day[0])
        wjc = {"date": opener, "n": len(first_day), "game": {"away": star["away"]["abbr"], "home": star["home"]["abbr"],
                                                               "start": star["start"]}}
    return {"from": span[0], "to": span[1], "back": back, "wjc": wjc}
