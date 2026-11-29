"""The holidays: the Christmas break note on Tonight and Pick'em, the roster freeze banner and its end-of-freeze push."""
import asyncio
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from sog import holiday
from sog.alerts import Alerts
from sog.db import Store

ET = ZoneInfo("America/New_York")


def g(day, start, away="BOS", home="TOR"):
    return {"date": day, "start": start, "away": {"abbr": away}, "home": {"abbr": home}}


SEASON = [g("2026-12-22", "2026-12-23T00:00:00Z"), g("2026-12-26", "2026-12-26T18:00:00Z"),
          g("2026-12-26", "2026-12-27T00:00:00Z", "NYR", "PHI"), g("2026-12-27", "2026-12-27T23:00:00Z")]
WJC = [g("2026-12-26", "2026-12-26T18:00:00Z", "WJ-CZE", "WJ-NOR"), g("2026-12-26", "2026-12-26T23:00:00Z", "WJ-CAN", "WJ-SUI"),
       g("2026-12-27", "2026-12-27T18:00:00Z", "WJ-USA", "WJ-GER")]


def test_christmas_break_and_note():
    assert holiday.christmas_break({x["date"] for x in SEASON}, 2026) == ("2026-12-23", "2026-12-25")
    assert holiday.christmas_break({"2026-12-25"}, 2026) is None and holiday.christmas_break({"2026-11-30"}, 2026) is None
    note = holiday.break_note("2026-12-24", SEASON, WJC)
    assert (note["from"], note["to"]) == ("2026-12-23", "2026-12-25")
    assert note["back"] == {"date": "2026-12-26", "n": 2, "first": "2026-12-26T18:00:00Z"}
    assert note["wjc"]["date"] == "2026-12-26" and note["wjc"]["game"]["away"] == "WJ-CAN"   # Canada's game, not the first
    assert holiday.break_note("2026-12-22", SEASON, WJC) is None and holiday.break_note("2026-12-26", SEASON, WJC) is None
    assert holiday.break_note("2026-12-24", SEASON, [])["wjc"] is None


def test_freeze_window():
    at = lambda *a: datetime(*a, tzinfo=ET)
    assert holiday.freeze(at(2026, 12, 19, 23, 58)) is None
    on = holiday.freeze(at(2026, 12, 19, 23, 59))
    assert on and on["until"].startswith("2026-12-28T00:01")
    assert holiday.freeze(at(2026, 12, 25, 12)) and holiday.freeze(at(2026, 12, 28, 0, 1)) is None
    assert holiday.freeze(at(2027, 1, 3)) is None
    assert holiday.freeze_push_due(at(2026, 12, 28, 8, 59)) is None and holiday.freeze_push_due(at(2026, 12, 28, 21)) is None
    assert holiday.freeze_push_due(at(2026, 12, 28, 9)) == "freeze-end:2026"


class Pusher:
    def __init__(self):
        self.sent = []

    async def send(self, sub, payload):
        self.sent.append((sub["endpoint"], payload["title"]))
        return "ok"


def test_freeze_end_push_once_to_trade_fans(tmp_path):
    store = Store(tmp_path / "t.db")
    people = {"a@x": {"favorites": ["BOS"]}, "b@x": {"favorites": ["BOS"], "notify": {"trades": False}},
              "c@x": {"favorites": ["PW-BOS"]}}
    for email, settings in people.items():
        store.set_status(email, "approved")
        store.save_settings(email, settings)
        store.add_push(email, {"endpoint": f"https://push/{email}", "keys": {}}, None)
    pusher = Pusher()
    alerts = Alerts(store, pusher, "https://app")
    nine = datetime(2026, 12, 28, 9, 5, tzinfo=ET).astimezone(timezone.utc)
    assert asyncio.run(alerts.on_freeze_end(datetime(2026, 12, 28, 3, tzinfo=ET))) == 0     # not at 3 AM
    assert asyncio.run(alerts.on_freeze_end(nine)) == 1
    assert pusher.sent == [("https://push/a@x", "The roster freeze is over")]   # trades off / PWHL only: left out
    assert asyncio.run(alerts.on_freeze_end(nine)) == 0                                   # once
