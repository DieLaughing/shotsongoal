"""Pick'em: picks lock at puck drop, one lock of the night, results from finals, the table."""
from datetime import datetime, timezone

import pytest

from sog import picks
from sog.db import Store

NOW = datetime(2026, 10, 13, 20, 0, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def db(tmp_path):
    picks.init(Store(tmp_path / "t.db"))


def g(gid, away, home, start="2026-10-13T23:00:00Z", state="pre", a=None, h=None, league="nhl", day="2026-10-13"):
    return {"id": gid, "league": league, "date": day, "start": start, "state": state,
            "away": {"abbr": away, "score": a}, "home": {"abbr": home, "score": h}}


def test_picks_lock_at_puck_drop_and_need_a_real_team():
    picks.set_pick("a@x", g(1, "TOR", "BOS"), "BOS", now=NOW)
    with pytest.raises(ValueError, match="puck drop"):
        picks.set_pick("a@x", g(2, "TOR", "BOS", start="2026-10-13T19:00:00Z"), "BOS", now=NOW)
    with pytest.raises(ValueError, match="puck drop"):
        picks.set_pick("a@x", g(3, "TOR", "BOS", state="live"), "BOS", now=NOW)
    with pytest.raises(ValueError, match="two teams"):
        picks.set_pick("a@x", g(1, "TOR", "BOS"), "MTL", now=NOW)
    picks.set_pick("a@x", g(1, "TOR", "BOS"), None, now=NOW)  # take it back
    assert picks.for_games("a@x", [g(1, "TOR", "BOS")], {"a@x": "A"}, now=NOW)[0]["mine"] is None


def test_one_lock_per_night_and_scoring():
    names = {"a@x": "Al", "b@x": "Bo"}
    picks.set_pick("a@x", g(1, "TOR", "BOS"), "BOS", lock=True, now=NOW)
    picks.set_pick("a@x", g(2, "DET", "OTT"), "OTT", lock=True, now=NOW)       # moves the lock
    picks.set_pick("a@x", g(9, "PW-NY", "PW-BOS", league="pwhl"), "PW-BOS", now=NOW)
    picks.set_pick("b@x", g(1, "TOR", "BOS"), "TOR", now=NOW)
    picks.set_pick("b@x", g(2, "DET", "OTT"), "OTT", now=NOW)
    mine = picks.for_games("a@x", [g(1, "TOR", "BOS"), g(2, "DET", "OTT")], names, now=NOW)
    assert [m["lock"] for m in mine] == [False, True] and mine[0]["picks"] is None  # friends' picks hidden before puck drop
    finals = [g(1, "TOR", "BOS", state="final", a=2, h=4), g(2, "DET", "OTT", state="final", a=3, h=2),
              g(9, "PW-NY", "PW-BOS", state="final", a=1, h=2, league="pwhl")]
    assert picks.record_results(finals) == 5 and picks.record_results(finals) == 0
    shown = picks.for_games("a@x", finals[:1], names, now=NOW)[0]
    assert shown["won"] is True and {p["name"]: p["team"] for p in shown["picks"]} == {"Al": "BOS", "Bo": "TOR"}
    nhl = picks.board("a@x", names, ["nhl"], "2026-10-14")["table"]
    assert [(r["name"], r["pts"], r["w"], r["l"]) for r in nhl] == [("Al", 1, 1, 1), ("Bo", 0, 0, 2)]
    both = picks.board("a@x", names, ["nhl", "pwhl"], "2026-10-14")
    assert both["table"][0] == {"name": "Al", "k": 0, "me": True, "pts": 2, "w": 2, "l": 1, "upsets": 0,
                                  "lock_pts": 0, "lock_w": 0, "lock_l": 1, "streak": 1}  # the lost lock scores nothing
    assert both["last"]["date"] == "2026-10-13" and both["season"] == "2026-27"


def test_lock_cant_move_off_a_started_game():
    picks.set_pick("a@x", g(1, "TOR", "BOS", start="2026-10-13T20:30:00Z"), "BOS", lock=True, now=NOW)
    later = datetime(2026, 10, 13, 21, 0, tzinfo=timezone.utc)
    with pytest.raises(ValueError, match="already on a game"):
        picks.set_pick("a@x", g(2, "DET", "OTT"), "OTT", lock=True, now=later)


def test_seasons_and_weeks():
    assert picks.season_of("2027-03-01") == "2026-27" and picks.season_of("2026-10-13") == "2026-27"
    assert picks.week_start("2026-10-15") == "2026-10-12"


def test_college_is_its_own_pool_with_its_own_lock_and_table():
    picks.set_pick("a@x", g(1, "TOR", "BOS"), "BOS", lock=True, now=NOW)
    picks.set_pick("a@x", g(401, "CM-103", "CM-2172", league="ncaam"), "CM-103", lock=True, now=NOW)  # college lock
    picks.set_pick("a@x", g(402, "CW-104", "CW-111", league="ncaaw"), "CW-104", lock=True, now=NOW)  # moves it in college
    mine = picks.for_games("a@x", [g(1, "TOR", "BOS"), g(401, "CM-103", "CM-2172", league="ncaam"),
                                   g(402, "CW-104", "CW-111", league="ncaaw")], {"a@x": "Al"}, now=NOW)
    assert [m["lock"] for m in mine] == [True, False, True]   # the NHL lock stays put
    picks.set_pick("b@x", g(1, "TOR", "BOS"), "BOS", now=NOW)
    picks.record_results([g(1, "TOR", "BOS", state="final", a=1, h=3),
                          g(402, "CW-104", "CW-111", state="final", a=2, h=0, league="ncaaw")])
    names = {"a@x": "Al", "b@x": "Bo"}
    pro = picks.board("a@x", names, ["nhl", "pwhl"], "2026-10-14")["table"]
    college = picks.board("a@x", names, ["ncaam", "ncaaw"], "2026-10-14")["table"]
    assert [p["name"] for p in pro] == ["Al", "Bo"] and pro[0]["pts"] == 2
    assert [(p["name"], p["pts"]) for p in college] == [("Al", 2)]   # only people with college picks; the lock doubled


def test_a_tie_is_a_wrong_pick():
    picks.set_pick("a@x", g(401, "CM-103", "CM-2172", league="ncaam"), "CM-103", lock=True, now=NOW)
    assert picks.record_results([g(401, "CM-103", "CM-2172", state="final", a=2, h=2, league="ncaam")]) == 1
    assert picks.pending("2026-10-14") == []   # settled, not waiting forever
    assert picks.board("a@x", {"a@x": "Al"}, ["ncaam"], "2026-10-14")["table"][0] == {
        "name": "Al", "k": 0, "me": True, "pts": 0, "w": 0, "l": 1, "upsets": 0, "lock_pts": 0, "lock_w": 0, "lock_l": 1, "streak": 0}


def test_pick_for_me_fills_only_open_unpicked_games():
    import random
    picks.set_pick("a@x", g(1, "TOR", "BOS"), "TOR", lock=True, now=NOW)
    games = [g(1, "TOR", "BOS"), g(2, "DET", "OTT"), g(3, "MTL", "FLA", state="live"),
             g(4, "CM-103", "CM-2172", league="ncaam"), g(5, "NYR", "NJD", start="2026-10-13T19:00:00Z")]
    assert picks.fill_random("a@x", games, now=NOW, rng=random.Random(1)) == 2   # 2 and 4: 1 is picked, 3 and 5 started
    mine = {m["id"]: m for m in picks.for_games("a@x", games, {"a@x": "Al"}, now=NOW)}
    assert mine[1]["mine"] == "TOR" and mine[1]["lock"] is True   # untouched
    assert mine[2]["mine"] in ("DET", "OTT") and mine[4]["mine"] in ("CM-103", "CM-2172")
    assert not mine[2]["lock"] and not mine[4]["lock"] and mine[3]["mine"] is None
    assert picks.fill_random("a@x", games, now=NOW) == 0   # nothing left to pick


def test_pick_for_me_leans_on_the_odds():
    import random
    rng, heavy = random.Random(7), []
    for i in range(200):
        game = {**g(100 + i, "TOR", "BOS"), "odds": {"away_pct": 80, "home_pct": 20}}
        picks.fill_random("a@x", [game], now=NOW, rng=rng)
    heavy = [m["mine"] for m in picks.for_games("a@x", [g(100 + i, "TOR", "BOS") for i in range(200)], {}, now=NOW)]
    assert 140 < heavy.count("TOR") < 180   # about 80%


def test_runs_streaks_and_perfect_nights():
    r = lambda won, day="2026-10-13": {"won": won, "date": day}
    assert picks.runs([]) == {"streak": 0, "best": 0, "perfect": 0}
    assert picks.runs([r(1), r(1), r(0), r(1)]) == {"streak": 1, "best": 2, "perfect": 0}   # a miss resets the run
    assert picks.runs([r(1), r(1), r(1), r(0, "2026-10-14"), r(1, "2026-10-14")])["perfect"] == 1  # 3 for 3, then a miss on another night
    assert picks.runs([r(1), r(1)])["perfect"] == 0                                      # a night needs three picks
    assert picks.runs([r(1), r(1), r(1), r(0)])["perfect"] == 0                           # one miss spoils it


def test_board_gives_each_person_their_own_run_in_game_order():
    names = {"a@x": "Sam", "b@x": "Sam"}   # friends can share a name; runs belong to the person
    early = "2026-10-13T23:00:00Z"
    late = "2026-10-14T02:00:00Z"
    for who, teams in (("a@x", ("BOS", "OTT", "CAR")), ("b@x", ("TOR", "DET", "NYR"))):
        picks.set_pick(who, g(3, "NYR", "CAR", late), teams[2], now=NOW)    # picked first, played last
        picks.set_pick(who, g(1, "TOR", "BOS", early), teams[0], now=NOW)
        picks.set_pick(who, g(2, "DET", "OTT", early), teams[1], now=NOW)
    picks.record_results([g(1, "TOR", "BOS", early, "final", 1, 4), g(2, "DET", "OTT", early, "final", 1, 2), g(3, "NYR", "CAR", late, "final", 0, 3)])
    b = picks.board("a@x", names, ["nhl"], "2026-10-14")
    assert b["me"] == {"streak": 3, "best": 3, "perfect": 1}
    assert sorted(r["streak"] for r in b["table"]) == [0, 3]
    assert next(r for r in b["table"] if r["me"])["streak"] == 3


def test_a_game_with_no_start_time_stays_on_its_night_in_a_run():
    picks.set_pick("a@x", g(1, "TOR", "BOS", "2026-10-13T23:00:00Z"), "BOS", now=NOW)
    picks.set_pick("a@x", g(2, "DET", "OTT", None, day="2026-10-14"), "DET", now=NOW)     # time to be decided, and it was lost
    picks.record_results([g(1, "TOR", "BOS", state="final", a=1, h=4), g(2, "DET", "OTT", None, "final", 1, 3, day="2026-10-14")])
    assert picks.board("a@x", {"a@x": "Al"}, ["nhl"], "2026-10-14")["me"]["streak"] == 0


def test_rivalries_head_to_head_and_weekly_awards():
    names = {"a@x": "Al", "b@x": "Bo", "c@x": "Cy"}
    games = [g(1, "TOR", "BOS"), g(2, "DET", "OTT"), g(3, "MTL", "FLA"), g(4, "NYR", "NJD")]
    for gm, (a, b, c) in zip(games, [("BOS", "TOR", "BOS"), ("OTT", "DET", "DET"), ("FLA", "MTL", "FLA"), ("NJD", "NJD", "NJD")]):
        picks.set_pick("a@x", gm, a, lock=gm["id"] == 1, now=NOW)
        picks.set_pick("b@x", gm, b, now=NOW)
        picks.set_pick("c@x", gm, c, now=NOW)
    picks.record_results([g(1, "TOR", "BOS", state="final", a=1, h=3), g(2, "DET", "OTT", state="final", a=4, h=2),
                          g(3, "MTL", "FLA", state="final", a=0, h=5), g(4, "NYR", "NJD", state="final", a=2, h=3)])
    r = picks.rivals("a@x", names, ["nhl"], "2026-10-14")
    bo = next(f for f in r["friends"] if f["name"] == "Bo")
    assert (bo["w"], bo["l"], bo["d"], bo["same"], bo["agree"]) == (2, 1, 0, 1, 25)
    assert bo["run"] == 1 and bo["last"]["mine"] == "FLA" and bo["last"]["result"] == "w"   # won the last split
    assert r["rival"] == bo["k"] == 1   # Bo split 3 games with Al; Cy only game 2
    awards = {a["key"]: a for a in r["week"]["awards"]}
    assert awards["locks"]["who"] == [] and awards["locks"]["me"]   # you, so the phone says "You"
    assert awards["perfect"]["who"] == ["Cy"]   # Cy went 4 for 4
    assert "collapse" not in awards   # nobody missed 3 in a night
    assert picks.rivals("b@x", names, ["pwhl"], "2026-10-14")["friends"] == []
    assert r["before"] == {"from": None, "awards": []}
    quiet = picks.rivals("a@x", names, ["nhl"], "2026-10-21")   # a week later, nothing settled yet: last week's awards
    assert quiet["week"]["awards"] == [] and quiet["before"]["from"] == "2026-10-12" and quiet["before"]["awards"]


def test_rivalries_tell_same_names_apart_and_medal_games_arent_upsets():
    names = {"a@x": "Mike", "b@x": "Mike"}
    gold = dict(g(7, "WJ-CAN", "WJ-USA", league="wjc"), medal=True)
    picks.set_pick("a@x", gold, "WJ-CAN", now=NOW)
    picks.set_pick("b@x", gold, "WJ-USA", now=NOW)
    picks.record_results([dict(g(7, "WJ-CAN", "WJ-USA", league="wjc", state="final", a=3, h=2), medal=True)])
    r = picks.rivals("a@x", names, ["wjc"], "2026-10-14")
    assert [(f["name"], f["k"], f["w"]) for f in r["friends"]] == [("Mike", 1, 1)] and r["rival"] == 1
    assert "upsets" not in {a["key"] for a in r["week"]["awards"]}   # a right gold-medal pick doubles, but isn't an upset
