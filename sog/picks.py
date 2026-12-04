"""Pick'em: everyone picks a winner for each game before puck drop. A right pick is 1 point, or 2 when the team won as
the underdog (the last DraftKings line before puck drop, see odds.py; games from UPSET_FROM on; college has no odds, so
no bonus). One "lock of the night" per date and pool doubles that if right (0 if wrong): the pros (NHL + PWHL) and
college are separate pools, each with its own lock and its own table. A college tie is a wrong pick for everyone.
World Juniors (sog/wjc.py) is a third pool during the tournament: no odds, and a right pick in a medal game (bronze,
gold) counts double, stored as `dog` like an upset so the points work out the same way.
Results are filled in from the day slates the app already loads, so this never asks the leagues for anything extra.
Friends' picks show once a game has started."""
from __future__ import annotations

import os
import random
import sqlite3
import threading
from datetime import date as Date, datetime, timedelta, timezone

from . import odds

SCHEMA = """
CREATE TABLE IF NOT EXISTS pick (
    email TEXT NOT NULL, league TEXT NOT NULL, game_id INTEGER NOT NULL, date TEXT NOT NULL, start TEXT,
    team TEXT NOT NULL, lock INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL,
    won INTEGER,                                    -- NULL until the game is final
    dog INTEGER NOT NULL DEFAULT 0,                 -- 1 = picked the underdog (set with the result)
    PRIMARY KEY (email, league, game_id)
);
CREATE INDEX IF NOT EXISTS pick_date ON pick (date);
"""

# The upset bonus counts for games on or after this date, so picks made under the old rules keep their points.
UPSET_FROM = os.environ.get("SOG_UPSET_FROM", "2026-10-15")

_conn: sqlite3.Connection | None = None
_lock = threading.Lock()


def init(conn: sqlite3.Connection) -> None:
    global _conn
    _conn = conn
    with _lock, conn:
        conn.executescript(SCHEMA)
        if "dog" not in {r[1] for r in conn.execute("PRAGMA table_info(pick)")}:
            conn.execute("ALTER TABLE pick ADD COLUMN dog INTEGER NOT NULL DEFAULT 0")


def _rows(sql: str, args: tuple = ()) -> list[dict]:
    cur = _conn.cursor()
    cur.row_factory = sqlite3.Row
    return [dict(r) for r in cur.execute(sql, args)]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(t: datetime) -> str:
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


POOLS = {"pro": ("nhl", "pwhl"), "college": ("ncaam", "ncaaw"), "wjc": ("wjc",)}


def league(g: dict) -> str:
    return g.get("league") if g.get("league") in ("pwhl", "ncaam", "ncaaw", "wjc") else "nhl"


def pool(lg: str) -> str:
    return next((p for p, lgs in POOLS.items() if lg in lgs), "pro")


def started(g: dict, now: datetime | None = None) -> bool:
    if g.get("state") not in (None, "pre"):
        return True
    return bool(g.get("start")) and g["start"] <= _iso(now or _now())


def season_of(day: str) -> str:
    """Both leagues' seasons cross New Year: "2026-27" runs July 2026 to June 2027."""
    d = Date.fromisoformat(day)
    y = d.year if d.month >= 7 else d.year - 1
    return f"{y}-{str(y + 1)[2:]}"


def season_bounds(season: str) -> tuple[str, str]:
    y = int(season[:4])
    return f"{y}-07-01", f"{y + 1}-06-30"


def week_start(day: str) -> str:
    d = Date.fromisoformat(day)
    return (d - timedelta(days=d.weekday())).isoformat()  # Monday


def set_pick(email: str, g: dict, team: str | None, lock: bool = False, now: datetime | None = None) -> None:
    """Saves (or with team=None removes) a pick. ValueError with a message people can read when it's not allowed."""
    if g.get("state") in ("postponed",):
        raise ValueError("This game was postponed.")
    if started(g, now):
        raise ValueError("Picks close at puck drop. This one has started.")
    lg, gid = league(g), g["id"]
    with _lock, _conn:
        if team is None:
            _conn.execute("DELETE FROM pick WHERE email=? AND league=? AND game_id=?", (email, lg, gid))
            return
        if team not in (g["away"]["abbr"], g["home"]["abbr"]):
            raise ValueError("Pick one of the two teams.")
        if lock:  # one lock per night in each pool: moving it only moves it within that pool
            same = POOLS[pool(lg)]
            marks = ",".join("?" * len(same))
            other = _conn.execute("SELECT league, game_id, start FROM pick WHERE email=? AND date=? AND lock=1 "
                                  f"AND league IN ({marks}) AND NOT (league=? AND game_id=?)", (email, g["date"], *same, lg, gid)).fetchone()
            if other and other[2] and other[2] <= _iso(now or _now()):
                raise ValueError("Your lock of the night is already on a game that has started.")
            _conn.execute(f"UPDATE pick SET lock=0 WHERE email=? AND date=? AND league IN ({marks})", (email, g["date"], *same))
        _conn.execute("""INSERT INTO pick (email, league, game_id, date, start, team, lock, created) VALUES (?,?,?,?,?,?,?,?)
                         ON CONFLICT (email, league, game_id) DO UPDATE SET team=excluded.team, lock=excluded.lock,
                         start=excluded.start""",
                      (email, lg, gid, g["date"], g.get("start"), team, int(bool(lock)), _iso(now or _now())))


def fill_random(email: str, games: list[dict], now: datetime | None = None, rng: random.Random | None = None) -> int:
    """"Pick for me": a pick on every game in the list this person hasn't picked and that hasn't started. Leans on the
    odds where there are any (a 65% favourite gets the pick 65% of the time), else a coin flip. Never changes a pick
    or a lock. Returns how many it picked."""
    rng = rng or random.Random()
    if not games:
        return 0
    marks = ",".join("?" * len(games))
    have = {(r["league"], r["game_id"]) for r in _rows(f"SELECT league, game_id FROM pick WHERE email=? AND game_id IN ({marks})",
                                                      (email, *(g["id"] for g in games)))}
    n = 0
    for g in games:
        if (league(g), g["id"]) in have or g.get("state") != "pre" or started(g, now):
            continue
        away = ((g.get("odds") or {}).get("away_pct") or 50) / 100
        set_pick(email, g, g["away"]["abbr"] if rng.random() < away else g["home"]["abbr"], now=now)
        n += 1
    return n


def record_results(games: list[dict]) -> int:
    """Marks picks right or wrong for every final game in the list. Returns how many picks changed."""
    n = 0
    with _lock, _conn:
        for g in games:
            a, h = g["away"].get("score"), g["home"].get("score")
            if g.get("state") != "final" or a is None or h is None:
                continue
            if a == h:  # only college games can end tied: nobody picked a winner
                n += _conn.execute("UPDATE pick SET won = 0, dog = 0 WHERE league=? AND game_id=? AND won IS NULL",
                                   (league(g), g["id"])).rowcount
                continue
            winner = g["away"]["abbr"] if a > h else g["home"]["abbr"]
            dog = odds.underdog(league(g), g["id"]) if (g.get("date") or "") >= UPSET_FROM else None
            # `dog` doubles a right pick: the underdog that won, or (World Juniors) any right pick in a medal game.
            double = winner if g.get("medal") else g[dog]["abbr"] if dog else ""
            n += _conn.execute("UPDATE pick SET won = (team = ?), dog = (team = ?) WHERE league=? AND game_id=? AND won IS NULL",
                               (winner, double, league(g), g["id"])).rowcount
    return n


def pending(before: str) -> list[tuple[str, str]]:
    """(league, date) pairs with picks still waiting for a result, up to and including `before`."""
    return [tuple(r) for r in _conn.execute(
        "SELECT DISTINCT league, date FROM pick WHERE won IS NULL AND date <= ? ORDER BY date DESC LIMIT 10", (before,))]


def points(won: bool, lock: bool, dog: bool) -> int:
    return ((2 if dog else 1) * (2 if lock else 1)) if won else 0


def bonus_on(g: dict) -> bool:
    """Whether a right underdog pick on this game earns the upset bonus."""
    return (g.get("date") or "") >= UPSET_FROM


def for_games(email: str, games: list[dict], names: dict[str, str], now: datetime | None = None) -> list[dict]:
    """The games with this person's pick, and everyone's once the game has started."""
    out = []
    # One query for the whole slate, not one per game.
    by_game: dict[tuple, list[dict]] = {}
    if games:
        marks = ",".join("?" * len(games))
        for r in _rows(f"SELECT league, game_id, email, team, lock, won, dog FROM pick WHERE game_id IN ({marks}) ORDER BY created",
                       tuple(g["id"] for g in games)):
            by_game.setdefault((r["league"], r["game_id"]), []).append(r)
    for g in games:
        rows = by_game.get((league(g), g["id"]), [])
        mine = next((r for r in rows if r["email"] == email), None)
        everyone = [{"name": names.get(r["email"], "Someone"), "team": r["team"], "lock": bool(r["lock"]),
                     "me": r["email"] == email} for r in rows if r["email"] in names] if started(g, now) else None
        out.append({**g, "mine": mine["team"] if mine else None, "lock": bool(mine and mine["lock"]),
                    "won": None if not mine or mine["won"] is None else bool(mine["won"]),
                    "pts": points(bool(mine["won"]), bool(mine["lock"]), bool(mine["dog"])) if mine and mine["won"] is not None else None,
                    "bonus": bonus_on(g),
                    "picks": everyone, "count": len(rows)})
    return out


PERFECT_MIN = 3   # picks on a night, all of them right, for it to count as a perfect night


def runs(results: list[dict]) -> dict:
    """One person's settled picks, in the order they were played: right now's run of right picks, the best run this
    season and the perfect nights."""
    best = now = 0
    for r in results:
        now = now + 1 if r["won"] else 0
        best = max(best, now)
    nights: dict[str, list[bool]] = {}
    for r in results:
        nights.setdefault(r["date"], []).append(bool(r["won"]))
    return {"streak": now, "best": best, "perfect": sum(len(n) >= PERFECT_MIN and all(n) for n in nights.values())}


def board(email: str, names: dict[str, str], leagues: list[str], today: str) -> dict:
    """Season table, this week and the last night with results, for the given leagues, plus each person's run."""
    lo, hi = season_bounds(season_of(today))
    marks = ",".join("?" * len(leagues))
    rows = _rows(f"SELECT email, date, lock, won, dog FROM pick WHERE won IS NOT NULL AND date BETWEEN ? AND ? "
                 f"AND league IN ({marks}) ORDER BY date, start, game_id", (lo, hi, *leagues))
    rows = [r for r in rows if r["email"] in names]
    week_from = week_start(today)
    by_person: dict[str, list[dict]] = {}
    for r in rows:
        by_person.setdefault(r["email"], []).append(r)
    run = {who: runs(results) for who, results in by_person.items()}

    def table(picked: list[dict]) -> list[dict]:
        people: dict[str, dict] = {}
        for r in picked:
            p = people.setdefault(r["email"], {"name": names[r["email"]], "me": r["email"] == email, "pts": 0, "w": 0, "l": 0, "upsets": 0,
                                               "lock_pts": 0, "lock_w": 0, "lock_l": 0, "streak": run[r["email"]]["streak"]})
            won, lock, dog = bool(r["won"]), bool(r["lock"]), bool(r["dog"])
            p["w" if won else "l"] += 1
            p["upsets"] += 1 if won and dog else 0
            p["pts"] += points(won, lock, dog)
            if lock:   # what the lock added on top of the pick itself, so pts = right + upsets + lock_pts (outside World Juniors)
                p["lock_w" if won else "lock_l"] += 1
                p["lock_pts"] += points(won, True, dog) - points(won, False, dog)
        return sorted(people.values(), key=lambda p: (-p["pts"], -p["w"], p["l"], p["name"].lower()))

    last_day = max((r["date"] for r in rows), default=None)
    return {"season": season_of(today), "me": run.get(email), "table": table(rows), "week": table([r for r in rows if r["date"] >= week_from]),
            "last": {"date": last_day, "table": table([r for r in rows if r["date"] == last_day])} if last_day else None}
