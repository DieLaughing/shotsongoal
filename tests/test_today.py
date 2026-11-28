"""The landing page's "today" line: showcase games by name, the rest as a count, finished games left out."""
from datetime import datetime, timezone

from sog import today


def game(i, start, state="pre", event=None, away="COL", home="UTA"):
    return {"id": i, "start": start, "state": state, "event": event, "away": {"abbr": away}, "home": {"abbr": home}}


NOW = datetime(2026, 12, 31, 20, tzinfo=timezone.utc)   # 3 pm Eastern
WC = {"name": "Winter Classic", "kind": "outdoor", "city": "Salt Lake City"}


def test_slate():
    day = {"date": "2026-12-31", "games": [
        game(1, "2026-12-31T18:00:00Z", "final"),
        game(2, "2027-01-01T01:00:00Z", event=WC),
        game(3, "2027-01-01T00:00:00Z"), game(4, "2027-01-01T00:30:00Z"),
        game(5, "2026-12-31T19:00:00Z", "postponed")]}
    out = today.items(day, NOW)
    assert [i["text"] for i in out] == ["Winter Classic: COL at UTA, 8 PM", "NHL: 2 games from 7 PM"]
    assert out[0]["href"].endswith("#/game/2") and not out[1]["live"]
    day["games"][2]["state"] = "live"
    assert today.items(day, NOW)[1]["text"] == "NHL: 1 live now, 1 more from 7:30 PM"
    assert today.items({**day, "date": "2026-12-30"}, NOW) == [] and today.items(None, NOW) == []
