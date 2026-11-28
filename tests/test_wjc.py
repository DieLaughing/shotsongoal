"""World Juniors from Wikipedia: reading the game boxes, local times, two reads before a score counts, the pool."""
import sqlite3
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from sog import picks, teams, wjc

FIX = Path(__file__).parent / "fixtures"
W26 = (FIX / "wjc_2026.wiki").read_text()
W27 = (FIX / "wjc_2027.wiki").read_text()
LATER = datetime(2027, 2, 1, tzinfo=timezone.utc)


def settled(text, now=LATER):
    """Games after two reads of the same article (the second read confirms every score)."""
    parsed = wjc.parse(text)
    _, read = wjc.build(parsed, {}, now)
    return wjc.build(parsed, read, now)[0]


def test_reads_every_top_division_game():
    games = settled(W26)
    assert len(games) == 29 and all(g["state"] == "final" for g in games)
    first = games[0]
    assert (first["away"]["code"], first["away"]["score"], first["home"]["code"], first["home"]["score"]) == ("SWE", 3, "SVK", 2)
    assert first["start"] == "2025-12-26T18:00:00Z" and first["date"] == "2025-12-26"   # noon in Saint Paul (Central)
    gold = games[-1]
    assert (gold["round"], gold["medal"], gold["away"]["code"], gold["away"]["score"], gold["home"]["code"]) == \
        ("Gold medal game", True, "SWE", 4, "CZE")
    assert next(g for g in games if g["round"] == "Semifinal" and g["away"]["code"] == "SWE")["outcome"] == "SO"
    assert {g["outcome"] for g in games} == {None, "OT", "SO"}
    assert games[0]["away"]["abbr"] == "WJ-SWE" and teams.league_of("WJ-SWE") == "wjc"


def test_alberta_times_and_unknown_playoff_teams():
    parsed = wjc.parse(W27)
    assert len(parsed) == 29
    games = wjc.build(parsed, {}, datetime(2026, 12, 1, tzinfo=timezone.utc))[0]
    assert len(games) == 20                                  # playoff boxes have no teams yet: left out
    opener = games[0]
    # Edmonton noon on Dec 26, 2026 is UTC-6 (Alberta's permanent time since Nov 1, 2026): 1 PM Eastern.
    assert (opener["away"]["code"], opener["home"]["code"], opener["start"]) == ("CZE", "NOR", "2026-12-26T18:00:00Z")
    can = next(g for g in games if "CAN" in (g["away"]["code"], g["home"]["code"]))
    assert can["start"] == "2026-12-26T23:00:00Z" and can["state"] == "pre"   # 6 PM Eastern


def test_a_score_needs_two_reads():
    parsed = wjc.parse(W26)
    first, read = wjc.build(parsed, {}, LATER)
    assert all(g["state"] == "live" and g["away"]["score"] is None for g in first)     # read once: not settled
    vandal = [dict(p, s1=9, s2=0) if i == 0 else p for i, p in enumerate(parsed)]
    games, read2 = wjc.build(vandal, read, LATER)
    assert games[0]["state"] == "live" and games[1]["state"] == "final"              # a changed score waits again
    games, _ = wjc.build(parsed, read2, LATER)
    assert games[0]["state"] == "live"                                               # reverted: still waiting one more read


def test_states_follow_the_clock():
    games = wjc.build(wjc.parse(W27), {}, datetime(2026, 12, 1, tzinfo=timezone.utc))[0]
    on = wjc.with_states(games, datetime(2026, 12, 26, 18, 30, tzinfo=timezone.utc))
    assert [g["state"] for g in on[:2]] == ["live", "pre"]
    d = wjc.day(on, "2026-12-26")
    assert len(d["games"]) == 4 and d["prev"] is None and d["next"] == "2026-12-27"


def test_window_and_year():
    assert wjc.year_for(date(2026, 12, 26)) == 2027 and wjc.year_for(date(2027, 1, 5)) == 2027
    assert wjc.showing(date(2026, 12, 19)) and wjc.showing(date(2027, 1, 9))
    assert not wjc.showing(date(2026, 12, 18)) and not wjc.showing(date(2027, 1, 10))


@pytest.fixture
def db():
    picks.init(sqlite3.connect(":memory:", check_same_thread=False))


def test_pool_lock_and_medal_games(db):
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    games = [dict(g, state="pre") for g in settled(W26)]
    semi = next(g for g in games if g["round"] == "Semifinal")
    gold = games[-1]
    nhl = {"id": 1, "league": "nhl", "date": gold["date"], "start": gold["start"], "state": "pre",
           "away": {"abbr": "TOR", "score": None}, "home": {"abbr": "BOS", "score": None}}
    picks.set_pick("a@x", nhl, "BOS", lock=True, now=now)
    picks.set_pick("a@x", gold, "WJ-SWE", lock=True, now=now)          # its own lock: the NHL lock stays
    picks.set_pick("a@x", semi, semi["away"]["abbr"], now=now)
    names = {"a@x": "Al"}
    rows = {(g["league"], g["id"]): g for g in picks.for_games("a@x", [nhl, gold, semi], names, now=now)}
    assert rows[("nhl", 1)]["lock"] and rows[("wjc", gold["id"])]["lock"]
    finals = {g["id"]: g for g in settled(W26)}
    picks.record_results([finals[gold["id"]], finals[semi["id"]]])
    board = picks.board("a@x", names, ["wjc"], "2026-01-06")
    # Gold: right, medal game (x2) and the lock (x2) = 4. Semifinal: SWE beat FIN in a shootout = 1.
    assert board["table"][0]["pts"] == 5 and board["table"][0]["w"] == 2
