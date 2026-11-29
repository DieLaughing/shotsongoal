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
    assert [i["text"] for i in out] == ["Winter Classic: COL at UTA, 8\u00a0PM", "NHL: 2 games from 7\u00a0PM"]
    assert out[0]["href"].endswith("#/game/2") and not out[1]["live"]
    day["games"][2]["state"] = "live"
    assert [i["text"] for i in today.items(day, NOW)][1:] == ["NHL: COL 0, UTA 0", "NHL: 1 more game from 7:30\u00a0PM"]
    assert today.items({**day, "date": "2026-12-30"}, NOW) == [] and today.items(None, NOW) == []


def test_live_scores_tv_and_pwhl():
    tnt = [{"network": "TNT", "market": "N"}, {"network": "SN", "market": "N"}, {"network": "NESN", "market": "H"}]
    day = {"date": "2026-12-31", "games": [game(3, "2027-01-01T00:00:00Z"), {**game(4, "2027-01-01T00:30:00Z", away="BOS", home="TOR"), "broadcasts": tnt}]}
    assert [i["text"] for i in today.items(day, NOW)] == ["NHL: 2 games from 7\u00a0PM", "On national TV: BOS at TOR, 7:30\u00a0PM (TNT, SN)"]
    day["games"][0].update(state="live", period="2nd", intermission=True, away={"abbr": "COL", "score": 1}, home={"abbr": "UTA", "score": 2})
    assert [i["text"] for i in today.items(day, NOW)] == ["NHL: COL 1, UTA 2 (end of 2nd)", "NHL: 1 more game from 7:30\u00a0PM", "On national TV: BOS at TOR, 7:30\u00a0PM (TNT, SN)"]
    pw = [{**game(9, "2026-12-31T23:00:00Z", away="PW-BOS", home="PW-MTL"), "date": "2026-12-31"}]   # PWHL keys carry a prefix
    assert today.items(None, NOW, pw)[0]["text"] == "PWHL: BOS at MTL, 6\u00a0PM"


def test_world_juniors_line():
    wj = lambda i, start, state="pre": {**game(i, start, state, away="WJ-CAN", home="WJ-SUI"), "date": "2026-12-31", "league": "wjc"}
    xmas = {"date": "2026-12-25", "games": []}            # no NHL slate today
    assert today.items(xmas, NOW, wjc_games=[wj(1, "2027-01-01T00:00:00Z")])[0]["text"] == "World Juniors: CAN vs SUI, 7\u00a0PM"
    two = [wj(1, "2026-12-31T23:00:00Z"), wj(2, "2027-01-01T01:30:00Z")]
    assert today.items(None, NOW, wjc_games=two)[0]["text"] == "World Juniors: 2 games from 6\u00a0PM"
    two[0]["state"] = "live"
    day = {"date": "2026-12-31", "games": [game(3, "2027-01-01T00:00:00Z")]}
    assert [i["text"] for i in today.items(day, NOW, wjc_games=two)] == ["NHL: 1 game from 7\u00a0PM", "World Juniors: CAN vs SUI, live now"]
