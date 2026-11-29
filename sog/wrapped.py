"""Pick'em Wrapped: each person's year in Pick'em, from their settled picks. Built to screenshot for the group chat.

It unlocks by itself at midnight on Dec 24 (Eastern) with the sibling apps' year-end pages, shows a banner on Tonight
until Jan 10 and then lives on in Settings until next year's replaces it. Everything comes from the pick table and the
odds the app saved before each puck drop; nothing is fetched. Spoiler-free still applies: picks from today or yesterday
are left out for anyone who uses it, so a hidden result never shows up here.
"""
from __future__ import annotations

import os
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import odds, picks

EASTERN = ZoneInfo("America/New_York")
UNLOCK = (12, 24)            # month, day (Eastern): the year's Wrapped opens
BANNER_UNTIL = (1, 10)       # Tonight's banner through this day of the new year
ANNOUNCE = (9, 21)           # the "it's here" push goes out between 9 AM and 9 PM on Dec 24, never at night
FIRST_YEAR = 2026            # Pick'em began in October 2026
TEAM_MIN = 3                 # picks on a team before it can be the one you read best or worst
POOL_NAMES = {"pro": "NHL & PWHL", "college": "College", "wjc": "World Juniors"}


def _today(now: datetime | None = None) -> date:
    return (now or datetime.now(EASTERN)).astimezone(EASTERN).date()


def wrap_year(now: datetime | None = None) -> int | None:
    """The year whose Wrapped is open, or None before the first one. SOG_WRAPPED_SHOW=1 opens this year's early
    (for trying it on a staging copy)."""
    t = _today(now)
    if os.environ.get("SOG_WRAPPED_SHOW") == "1":
        return t.year if t.month >= 7 else t.year - 1
    y = t.year if (t.month, t.day) >= UNLOCK else t.year - 1
    return y if y >= FIRST_YEAR else None


def banner(now: datetime | None = None) -> bool:
    """Whether Tonight shows the "your Wrapped is here" banner (Dec 24 to Jan 10)."""
    t = _today(now)
    return wrap_year(now) is not None and ((t.month, t.day) >= UNLOCK or (t.month, t.day) <= BANNER_UNTIL
                                           or os.environ.get("SOG_WRAPPED_SHOW") == "1")


def announce_due(now: datetime | None = None) -> str | None:
    """The sent-key for the "it's here" push when it's time (Dec 24, 9 AM to 9 PM Eastern), else None."""
    t = (now or datetime.now(EASTERN)).astimezone(EASTERN)
    if (t.month, t.day) == UNLOCK and ANNOUNCE[0] <= t.hour < ANNOUNCE[1]:
        return f"wrapped:{t.year}"
    return None


def _year_rows(year: int) -> list[dict]:
    return picks._rows("SELECT email, league, game_id, date, start, team, lock, won, dog FROM pick "
                       "WHERE won IS NOT NULL AND date BETWEEN ? AND ? ORDER BY date, start, game_id",
                       (f"{year}-01-01", f"{year}-12-31"))


def pickers(year: int) -> set[str]:
    """Everyone with at least one settled pick in the year (who the "it's here" push goes to)."""
    return {r["email"] for r in _year_rows(year)}


def _pts(r: dict) -> int:
    return picks.points(bool(r["won"]), bool(r["lock"]), bool(r["dog"]))


def build(email: str, names: dict[str, str], year: int, spoiler_free: bool = False, today: date | None = None) -> dict:
    """One person's year. `names` = everyone who shows up in tables (friend_names). With `spoiler_free`, picks from
    today and yesterday are left out of their own numbers."""
    today = today or _today()
    rows = [r for r in _year_rows(year) if r["email"] in names]
    if spoiler_free:
        cut = (today - timedelta(days=1)).isoformat()
        rows = [r for r in rows if r["email"] != email or r["date"] < cut]
    mine = [r for r in rows if r["email"] == email]
    out = {"year": year, "name": names.get(email, email.split("@")[0]), "empty": not mine}
    if not mine:
        return out
    w = sum(1 for r in mine if r["won"])
    run = picks.runs(mine)
    locks = [r for r in mine if r["lock"]]
    upsets = [r for r in mine if r["won"] and r["dog"] and r["league"] != "wjc"]   # wjc's `dog` = medal-game double

    # The wildest call: the right pick on the longest odds (the underdog's moneyline saved before puck drop).
    def line(r):
        o = odds._saved.get((r["league"], r["game_id"])) or {}
        mls = [m for m in (o.get("away_ml"), o.get("home_ml")) if m is not None]
        return max(mls) if mls else None
    wild = max(((line(r), r) for r in upsets if line(r)), key=lambda x: x[0], default=None)

    teams = defaultdict(lambda: [0, 0])          # team picked -> [right, picks]
    for r in mine:
        teams[r["team"]][0] += 1 if r["won"] else 0
        teams[r["team"]][1] += 1
    enough = [(t, rw, n) for t, (rw, n) in teams.items() if n >= TEAM_MIN]
    best = max(enough, key=lambda x: (x[1] / x[2], x[2]), default=None)
    worst = min((x for x in enough if not best or x[0] != best[0]), key=lambda x: (x[1] / x[2], -x[2]), default=None)
    fav = Counter(r["team"] for r in mine).most_common(1)[0]

    nights = defaultdict(lambda: [0, 0])
    for r in mine:
        nights[r["date"]][0] += 1 if r["won"] else 0
        nights[r["date"]][1] += 1
    best_night = max(nights.items(), key=lambda kv: (kv[1][0], -kv[1][1], kv[0]))

    pools = []
    for pool, lgs in picks.POOLS.items():
        pr = [r for r in rows if r["league"] in lgs]
        if not any(r["email"] == email for r in pr):
            continue
        table = defaultdict(int)
        for r in pr:
            table[r["email"]] += _pts(r)
        order = sorted(table.items(), key=lambda kv: (-kv[1], names.get(kv[0], kv[0]).lower()))
        place = next(i for i, (e, _) in enumerate(order, 1) if e == email)
        # Who you're measured against: the leader, or when you lead, whoever came second (for "12 points clear").
        other = order[1] if place == 1 and len(order) > 1 else order[0] if place > 1 else None
        pools.append({"pool": pool, "name": POOL_NAMES[pool], "place": place, "of": len(order), "pts": table[email],
                      "top": {"name": names.get(order[0][0], "Someone"), "pts": order[0][1], "me": order[0][0] == email},
                      "other": {"name": names.get(other[0], "Someone"), "pts": other[1]} if other else None})

    out.update({
        "picks": len(mine), "right": w, "wrong": len(mine) - w, "pct": round(100 * w / len(mine)),
        "pts": sum(_pts(r) for r in mine), "best_run": run["best"], "perfect": run["perfect"],
        "locks": {"right": sum(1 for r in locks if r["won"]), "wrong": sum(1 for r in locks if not r["won"])},
        "upsets": len(upsets),
        "wildest": {"team": wild[1]["team"], "ml": wild[0], "date": wild[1]["date"], "league": wild[1]["league"]} if wild else None,
        "best_team": {"team": best[0], "right": best[1], "of": best[2]} if best else None,
        "worst_team": {"team": worst[0], "right": worst[1], "of": worst[2]} if worst else None,
        "most_picked": {"team": fav[0], "n": fav[1]},
        "best_night": {"date": best_night[0], "right": best_night[1][0], "of": best_night[1][1]},
        "first": mine[0]["date"], "nights": len(nights), "pools": pools,
        "group": {"people": len({r["email"] for r in rows}), "picks": len(rows)},
    })
    return out
