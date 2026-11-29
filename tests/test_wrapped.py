"""Pick'em Wrapped: the year's numbers per person, the Dec 24 unlock, spoiler-free, and the one "it's here" push."""
import asyncio
import sqlite3
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from sog import odds, picks, wrapped

ET = ZoneInfo("America/New_York")


def add(email, gid, day, team, won, lock=0, dog=0, league="nhl"):
    picks._conn.execute("INSERT INTO pick (email, league, game_id, date, start, team, lock, created, won, dog) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (email, league, gid, day, f"{day}T23:00:00Z", team, lock, f"{day}T12:00:00Z", won, dog))


@pytest.fixture(autouse=True)
def db():
    picks.init(sqlite3.connect(":memory:", check_same_thread=False))
    # Ann: 6 picks, a run of 4, one perfect night of 3, a right lock, an upset on the Blackhawks at +240.
    for gid, day, team, won in [(1, "2026-11-01", "BOS", 1), (2, "2026-11-01", "BOS", 1), (3, "2026-11-01", "TOR", 1),
                                (4, "2026-11-02", "BOS", 1), (5, "2026-11-03", "LAK", 0), (6, "2026-11-04", "LAK", 0)]:
        add("ann@x", gid, day, team, won)
    add("ann@x", 7, "2026-11-05", "CHI", 1, lock=1, dog=1)
    add("ann@x", 8, "2026-11-06", "LAK", 0)
    add("bo@x", 1, "2026-11-01", "MTL", 0)
    add("bo@x", 2, "2026-11-01", "BOS", 1)
    add("ann@x", 99, "2025-12-01", "BOS", 1)          # last year: not in 2026's Wrapped
    picks._conn.commit()
    odds._saved[("nhl", 7)] = {"away_ml": 240, "home_ml": -290}
    yield
    odds._saved.pop(("nhl", 7), None)


NAMES = {"ann@x": "Ann", "bo@x": "Bo"}


def test_year_numbers():
    w = wrapped.build("ann@x", NAMES, 2026, today=date(2026, 12, 24))
    assert (w["picks"], w["right"], w["wrong"], w["pct"]) == (8, 5, 3, 62)
    assert w["pts"] == 4 + 4                       # four 1-pointers, then the right underdog lock: 2 x 2
    assert (w["best_run"], w["perfect"]) == (4, 1)
    assert w["locks"] == {"right": 1, "wrong": 0} and w["upsets"] == 1
    assert w["wildest"] == {"team": "CHI", "ml": 240, "date": "2026-11-05", "league": "nhl"}
    assert w["best_team"] == {"team": "BOS", "right": 3, "of": 3} and w["worst_team"] == {"team": "LAK", "right": 0, "of": 3}
    assert w["best_night"] == {"date": "2026-11-01", "right": 3, "of": 3}
    assert w["pools"] == [{"pool": "pro", "name": "NHL & PWHL", "place": 1, "of": 2, "pts": 8, "top": {"name": "Ann", "pts": 8, "me": True},
                          "other": {"name": "Bo", "pts": 1}}]   # led by 7 over Bo
    assert w["group"] == {"people": 2, "picks": 10}
    assert wrapped.build("cy@x", {**NAMES, "cy@x": "Cy"}, 2026)["empty"]


def test_spoiler_free_leaves_out_the_last_two_days():
    w = wrapped.build("ann@x", NAMES, 2026, spoiler_free=True, today=date(2026, 11, 6))   # Nov 5 and 6 left out
    assert w["picks"] == 6 and w["upsets"] == 0 and w["wildest"] is None


def test_unlocks_on_dec_24_and_banner_window(monkeypatch):
    monkeypatch.delenv("SOG_WRAPPED_SHOW", raising=False)
    at = lambda *a: datetime(*a, tzinfo=ET)
    assert wrapped.wrap_year(at(2026, 12, 23, 23, 59)) is None          # the first one: nothing before it
    assert wrapped.wrap_year(at(2026, 12, 24, 0, 0)) == 2026
    assert wrapped.wrap_year(at(2027, 6, 1)) == 2026 and wrapped.wrap_year(at(2027, 12, 24)) == 2027
    assert wrapped.banner(at(2026, 12, 24)) and wrapped.banner(at(2027, 1, 10)) and not wrapped.banner(at(2027, 1, 11))
    assert wrapped.announce_due(at(2026, 12, 24, 8, 59)) is None and wrapped.announce_due(at(2026, 12, 24, 9)) == "wrapped:2026"
    monkeypatch.setenv("SOG_WRAPPED_SHOW", "1")
    assert wrapped.wrap_year(at(2026, 11, 29)) == 2026 and wrapped.banner(at(2026, 11, 29))


class Pusher:
    def __init__(self):
        self.sent = []

    async def send(self, sub, payload):
        self.sent.append((sub["endpoint"], payload["title"]))
        return "ok"


def test_its_here_push_once_to_people_who_picked(tmp_path):
    from sog.alerts import Alerts
    from sog.db import Store
    store = Store(tmp_path / "t.db")
    for email in ("ann@x", "cy@x"):
        store.set_status(email, "approved")
        store.add_push(email, {"endpoint": f"https://push/{email}", "keys": {}}, None)
    pusher = Pusher()
    alerts = Alerts(store, pusher, "https://app")
    nine = datetime(2026, 12, 24, 9, 30, tzinfo=ET).astimezone(timezone.utc)
    assert asyncio.run(alerts.on_wrapped(datetime(2026, 12, 24, 1, tzinfo=ET))) == 0      # not in the night
    assert asyncio.run(alerts.on_wrapped(nine)) == 1
    assert pusher.sent == [("https://push/ann@x", "Your 2026 Pick'em Wrapped is here")]  # Cy made no picks
    assert asyncio.run(alerts.on_wrapped(nine)) == 0
