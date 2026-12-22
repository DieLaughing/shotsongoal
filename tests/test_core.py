"""Parser, where-to-watch, signed-link and access tests. Fixtures are trimmed copies of real API responses
(2026-10-11)."""
import json
import os
from pathlib import Path

import pytest

FIX = Path(__file__).parent / "fixtures"


def load(name):
    return json.loads((FIX / f"{name}.json").read_text())


# ---- parsers ---------------------------------------------------------------------
def test_parse_score_live_game():
    from sog import nhl
    day = nhl.parse_score(load("score"))
    g = day["games"][0]
    assert day["date"] == "2026-10-11"
    assert g["state"] == "live" and g["away"]["abbr"] == "SEA" and g["home"]["abbr"] == "WSH"
    assert g["away"]["score"] == 1 and g["clock"] == "03:08" and g["period"] == "1st"
    assert {"network": "Prime Video", "market": "A", "country": "US"} in g["broadcasts"]


def test_parse_detail_final():
    from sog import nhl
    d = nhl.parse_detail(load("landing_final"), load("rail"), load("box"))
    assert d["game"]["state"] == "final"
    first = d["scoring"][0]["goals"][0]
    assert first["scorer"] == "P. Zacha" and first["team"] == "BOS" and first["strength"] == "EV"
    assert d["penalties"][0]["items"][0]["desc"] == "Tripping"
    assert d["stars"][0]["name"] == "F. Minten"
    assert d["linescore"][-1]["period"] == "3rd"
    assert any(s["label"] == "Power play" and s["away"] == "1/3" for s in d["team_stats"])
    assert d["players"]["away"]["skaters"] and d["players"]["home"]["goalies"]


def test_period_labels():
    from sog.nhl import period_label
    assert period_label({"number": 4, "periodType": "OT", "maxRegulationPeriods": 3}) == "OT"
    assert period_label({"number": 6, "periodType": "OT", "maxRegulationPeriods": 3}, 3) == "3OT"
    assert period_label({"number": 5, "periodType": "SO", "maxRegulationPeriods": 3}) == "SO"


def test_parse_standings_and_team_pages():
    from sog import nhl
    rows = nhl.parse_standings(load("standings"))
    assert len(rows) == 32 and {"abbr", "pts", "l10", "wildcard"} <= rows[0].keys()
    assert nhl.parse_club_schedule(load("clubsched"))
    roster = nhl.parse_roster(load("roster"))
    assert {"F", "D", "G"} == {p["group"] for p in roster}
    stats = nhl.parse_club_stats(load("clubstats"))
    assert stats["skaters"][0]["p"] >= stats["skaters"][-1]["p"]


# ---- where to watch ------------------------------------------------------------------
def game(away, home, *casts):
    return {"away": {"abbr": away}, "home": {"abbr": home},
            "broadcasts": [{"network": n, "market": m, "country": c} for n, m, c in casts]}


def test_canada_national_sportsnet_not_blacked_out_and_english_first():
    from sog.watch import watch_for
    w = watch_for(game("TOR", "MTL", ("TVAS", "N", "CA"), ("SN", "N", "CA"), ("ESPN", "N", "US")), ["WPG"], ["sn_tv"], "CA")
    assert (w["app"], w["why"], w["have"]) == ("Sportsnet", "National broadcast", True)
    # Only the French service: TVA Sports, and it's yours.
    w = watch_for(game("TOR", "MTL", ("SN", "N", "CA"), ("TVAS", "N", "CA")), [], ["tva"], "CA")
    assert (w["app"], w["have"]) == ("TVA Sports", True)
    # Only TVA Sports has it: English viewers get it out of market.
    w = watch_for(game("NSH", "DAL", ("TVAS", "N", "CA")), [], ["sn_tv"], "CA")
    assert w["app"] == "Sportsnet+ Premium" and "TVA Sports in French" in w["why"]


def test_canada_monday_and_wednesday_streams():
    from sog.watch import watch_for
    w = watch_for(game("BOS", "CGY", ("SN+", "N", "CA")), ["CGY"], ["sn_tv"], "CA")
    assert (w["app"], w["have"]) == ("Sportsnet+", False) and "Monday" in w["why"]
    w = watch_for(game("NYI", "TOR", ("Prime", "N", "CA")), ["TOR"], ["prime_ca"], "CA")
    assert (w["app"], w["why"], w["have"]) == ("Prime Video", "Wednesday Night Hockey", True)


def test_canada_regional_only_in_your_region():
    from sog.watch import watch_for
    g = game("BOS", "WPG", ("TSN3", "H", "CA"), ("ESPN+", "N", "US"))
    w = watch_for(g, ["WPG"], ["tsn"], "CA")
    assert (w["app"], w["why"], w["have"]) == ("TSN3", "WPG regional broadcast", True)
    w = watch_for(g, ["EDM"], ["tsn", "snplus_premium"], "CA")
    assert (w["app"], w["service"], w["have"]) == ("Sportsnet+ Premium", "snplus_premium", True)
    # Habs: TSN2 in English, RDS in French; an English speaker with TSN gets TSN2.
    w = watch_for(game("MTL", "BOS", ("RDS", "A", "CA"), ("TSN2", "A", "CA")), ["MTL"], ["tsn"], "CA")
    assert w["app"] == "TSN2"


def test_canada_us_only_game_is_sportsnet_plus_premium():
    from sog.watch import watch_for
    w = watch_for(game("NSH", "SJS", ("NBCSCA", "H", "US"), ("ESPN+", "N", "US")), ["VAN"], ["sn_tv"], "CA")
    assert (w["app"], w["have"], w["url"]) == ("Sportsnet+ Premium", False, "https://watch.sportsnet.ca/")


def test_services_carry_their_country():
    from sog.watch import services
    s = services()
    assert s["espn_plus"]["country"] == "US" and s["snplus_premium"]["country"] == "CA"


def test_watch_bruins_on_nesn_even_with_espn_national():
    from sog.watch import watch_for
    w = watch_for(game("BOS", "SJS", ("ESPN", "N", "US"), ("SN+", "N", "CA"), ("NESN", "A", "US")),
                  ["BOS"], ["regional", "espn_plus"])
    assert w["network"] == "NESN" and w["app"] == "NESN 360" and w["have"] is True
    assert w["url"] == "https://watch.nesn.com/"


def test_watch_kings_out_of_market_is_espn_plus():
    from sog.watch import watch_for
    w = watch_for(game("EDM", "LAK", ("ABTV", "H", "US"), ("SN1", "N", "CA")), ["BOS"], ["espn_plus"])
    assert w["network"] == "ESPN+" and w["why"] == "Out of market" and w["have"] is True
    assert w["url"] == "https://plus.espn.com/nhl"
    assert [l["name"] for l in w["links"]] == ["ESPN+", "Hulu"]


def test_watch_tnt_exclusive_beats_local_team():
    from sog.watch import watch_for
    w = watch_for(game("BOS", "NYR", ("TNT", "N", "US"), ("truTV", "N", "US"), ("HBO MAX", "N", "US")),
                  ["BOS"], ["espn_plus"])
    assert w["why"] == "National exclusive" and w["service"] == "tnt" and w["have"] is False


def test_watch_national_alongside_locals_is_blacked_out_for_others():
    from sog.watch import watch_for
    w = watch_for(game("NYR", "PHI", ("TNT", "N", "US"), ("MSG", "A", "US"), ("NBCSP", "H", "US")), ["BOS"], [])
    assert w["network"] == "TNT" and "blacked out" in w["why"]


def test_watch_nhl_network_does_not_block_espn_plus():
    from sog.watch import watch_for
    w = watch_for(game("CHI", "DAL", ("NHLN", "N", "US"), ("CHSN", "A", "US"), ("Prime Video", "H", "US")), ["BOS"], [])
    assert w["network"] == "ESPN+"


def test_watch_espn_plus_exclusive():
    from sog.watch import watch_for
    w = watch_for(game("BOS", "TOR", ("ESPN+", "N", "US"), ("HULU", "N", "US"), ("Disney+", "N", "US")),
                  ["BOS"], ["espn_plus"])
    assert w["network"] == "ESPN+" and w["why"] == "National exclusive" and w["have"] is True


# ---- signed links and the gate ---------------------------------------------------------
def test_signed_links(tmp_path):
    from sog import access
    tok = access.sign(tmp_path, "a@b.com", "approve", "n1", now=1000)
    assert access.verify(tmp_path, tok, now=2000) == {"email": "a@b.com", "action": "approve", "nonce": "n1"}
    assert access.verify(tmp_path, tok, now=1000 + access.LINK_TTL + 1) is None
    body, sig = tok.split(".")
    assert access.verify(tmp_path, f"{body}.{sig[:-2]}xx", now=2000) is None


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("SOG_DATA", str(tmp_path))
    monkeypatch.setenv("SOG_NO_POLL", "1")
    import importlib
    from sog import access, app as app_mod
    monkeypatch.setattr(access, "ADMIN", "owner@x.com")
    sent = []

    async def fake_notify(*a, **kw):
        sent.append((a, kw))
        return True
    monkeypatch.setattr(access, "notify", fake_notify)
    app_mod = importlib.reload(app_mod)
    from fastapi.testclient import TestClient
    c = TestClient(app_mod.app)
    c.sent = sent
    c.mod = app_mod
    return c


def as_user(monkeypatch, email):
    from sog import access
    monkeypatch.setattr(access, "email_from", lambda headers: email)


def test_gate_request_and_one_tap_approve(client, monkeypatch):
    as_user(monkeypatch, "friend@x.com")
    assert client.get("/api/standings").status_code == 403
    assert client.get("/api/me").json()["status"] == "none"
    assert client.post("/api/request").json()["status"] == "pending"
    assert len(client.sent) == 1
    client.post("/api/request")
    assert len(client.sent) == 1  # no second ping
    from sog import access
    nonce = client.mod.store.user("friend@x.com")["nonce"]
    tok = access.sign(client.mod.DATA_DIR, "friend@x.com", "approve", nonce)
    assert client.post(f"/act/{tok}").status_code == 200
    assert len(client.sent) == 2  # the confirmation push
    assert client.post(f"/act/{tok}").status_code == 200  # a second tap just confirms
    deny = access.sign(client.mod.DATA_DIR, "friend@x.com", "deny", nonce)
    assert client.post(f"/act/{deny}").status_code == 409  # can't flip it with the other button
    assert client.get("/api/me").json()["status"] == "approved"


def test_signed_out_and_admin_only(client, monkeypatch):
    as_user(monkeypatch, None)
    assert client.get("/api/games").status_code == 401
    as_user(monkeypatch, "owner@x.com")
    me = client.get("/api/me").json()
    assert me["admin"] and me["status"] == "approved" and me["settings"]["favorites"] == []
    inv = client.post("/api/admin/invites", json={"note": "Sam"}).json()
    as_user(monkeypatch, "sam@x.com")
    assert client.get("/api/admin").status_code == 403
    r = client.get(f"/invite/{inv['code']}", follow_redirects=False)
    assert r.status_code == 307 and client.mod.store.user("sam@x.com")["status"] == "approved"
    as_user(monkeypatch, "other@x.com")
    assert client.get(f"/invite/{inv['code']}", follow_redirects=False).status_code == 410


def test_group_invite(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    code = client.post("/api/admin/invites", json={"note": "Group chat", "uses": 2}).json()["code"]
    client.post("/api/admin/users", json={"email": "gone@x.com", "status": "revoked"})
    as_user(monkeypatch, "gone@x.com")
    assert client.get(f"/invite/{code}", follow_redirects=False).status_code == 410  # a group link can't undo a revoke
    for email in ("a@x.com", "b@x.com"):
        as_user(monkeypatch, email)
        assert client.get(f"/invite/{code}", follow_redirects=False).status_code == 307
        assert client.mod.store.user(email)["status"] == "approved"
    as_user(monkeypatch, "c@x.com")
    assert client.get(f"/invite/{code}", follow_redirects=False).status_code == 410  # full
    as_user(monkeypatch, "owner@x.com")
    inv, = [i for i in client.get("/api/admin").json()["invites"] if i["code"] == code]
    assert [u["email"] for u in inv["uses"]] == ["a@x.com", "b@x.com"] and inv["max_uses"] == 2
    client.delete(f"/api/admin/invites/{code}")
    assert client.mod.store.invite(code)["max_uses"] == 2  # used invites close, they don't vanish


def test_old_single_use_invites_migrate(tmp_path):
    import sqlite3
    from sog.db import Store
    db = sqlite3.connect(tmp_path / "old.db")
    db.executescript("CREATE TABLE invite (code TEXT PRIMARY KEY, created TEXT NOT NULL, note TEXT, used_by TEXT, used_at TEXT);"
                     "INSERT INTO invite VALUES ('used', '2026-10-01T00:00:00Z', 'Sam', 'sam@x.com', '2026-10-02T00:00:00Z');"
                     "INSERT INTO invite VALUES ('free', '2026-10-01T00:00:00Z', NULL, NULL, NULL);")
    db.close()
    store = Store(tmp_path / "old.db")
    assert store.invite("used")["uses"] == [{"email": "sam@x.com", "used_at": "2026-10-02T00:00:00Z"}]
    assert not store.use_invite("used", "other@x.com") and store.use_invite("free", "new@x.com")


def test_settings_are_cleaned(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    client.get("/api/me")
    out = client.put("/api/settings", json={"favorites": ["BOS", "XXX"], "local": ["BOS"],
                                            "services": ["espn_plus", "bogus"]}).json()
    assert out["favorites"] == ["BOS"] and out["local"] == ["BOS"] and out["services"] == ["espn_plus"]
    assert out["notify"] == {"start": True, "goals": True, "final": True, "trades": True, "fights": False}  # fights: opt-in


# ---- the Wire ---------------------------------------------------------------------------
def test_wire_parsers():
    from sog import wire
    moves = wire.parse_moves(load("espn_moves"))
    assert all(m["kind"] == "move" and m["teams"] for m in moves)
    assert any(m["trade"] for m in moves)
    assert wire.parse_moves(load("espn_moves"))[0]["id"] == moves[0]["id"]  # stable across runs
    news = wire.parse_espn_news(load("espn_news"))
    assert news and all(n["url"].startswith("https://") and n["title"] for n in news)
    rss = wire.parse_rss((FIX / "sportsnet.xml").read_text(), "Sportsnet")
    assert rss and all(n["time"] and n["url"] for n in rss)
    posts = wire.parse_bsky(load("bsky"), "notfriedgehnic.bsky.social", "Friedman")
    assert posts and all(p["url"].startswith("https://bsky.app/profile/notfriedgehnic.bsky.social/post/") for p in posts)


def test_team_tagging():
    from sog.wire import teams_in
    assert teams_in("Miner (COL) cleared.") == ["COL"]
    assert set(teams_in("Nashville held Ottawa without a shot")) == {"NSH", "OTT"}
    assert teams_in("Bruins recall Minten; Habs waive a forward") == ["BOS", "MTL"]
    assert teams_in("New York beat the wild crowd") == []  # ambiguous city, common word


def test_espn_abbreviations_map_to_nhl():
    from sog import wire
    data = {"transactions": [{"date": "2026-10-11T07:00Z", "description": "Recalled C X.", "team": {"abbreviation": "LA"}}]}
    assert wire.parse_moves(data)[0]["teams"] == ["LAK"]


def test_calendar_build():
    from sog import ics, nhl
    games = nhl.parse_club_schedule(load("clubsched"))
    for g in games:
        g["watch"] = {"network": "NESN", "app": "NESN 360", "why": "BOS local broadcast"}
    out = ics.build(games, "https://sog.example", "NHL: Bruins")
    assert out.count("BEGIN:VEVENT") == len([g for g in games if g["start"]])
    assert "UID:nhl-" in out and all(len(line.encode()) <= 75 for line in out.split("\r\n"))


def test_calendar_feed_needs_an_approved_token(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    client.get("/api/me")
    tok = client.get("/api/calendar").json()["token"]
    assert client.get("/api/calendar").json()["token"] == tok  # stable
    sched = load("clubsched")

    async def fake_team(abbr):
        from sog import nhl
        return {"schedule": nhl.parse_club_schedule(sched), "roster": [], "stats": {}}
    monkeypatch.setattr(client.mod.feed, "team", fake_team)
    as_user(monkeypatch, None)  # calendar apps have no Cloudflare login
    r = client.get(f"/cal/{tok}/BOS.ics")
    assert r.status_code == 200 and "BEGIN:VCALENDAR" in r.text
    assert client.get("/cal/wrong-token/BOS.ics").status_code == 404
    client.mod.store.set_status("owner@x.com", "revoked")
    assert client.get(f"/cal/{tok}/BOS.ics").status_code == 404


def test_admin_insiders(client, monkeypatch):
    from sog import wire
    as_user(monkeypatch, "owner@x.com")
    ins = client.get("/api/admin").json()["insiders"]
    assert len(ins) == len(wire.DEFAULT_INSIDERS) + len(wire.PWHL_INSIDERS)
    assert {i["league"] for i in ins} == {"nhl", "pwhl"}

    async def fake_check(handle):
        return {"handle": handle, "name": "Someone"} if handle == "someone.bsky.social" else None
    monkeypatch.setattr(wire, "check_handle", fake_check)
    assert client.post("/api/admin/insiders", json={"handle": "@someone"}).status_code == 200
    assert client.post("/api/admin/insiders", json={"handle": "nobody"}).status_code == 404
    handles = [i["handle"] for i in client.get("/api/admin").json()["insiders"]]
    assert "someone.bsky.social" in handles
    client.delete("/api/admin/insiders/someone.bsky.social")
    assert "someone.bsky.social" not in [i["handle"] for i in client.get("/api/admin").json()["insiders"]]



# ---- Phase 3: situations, shot map, recap, alerts ------------------------------------------
def test_situations():
    from sog.nhl import parse_situation
    assert parse_situation("1451", "LAK", "BOS", "REG")["power_play"] == "BOS"
    pulled = parse_situation("0651", "LAK", "BOS", "REG")
    assert pulled["away_pulled"] and pulled["power_play"] is None and pulled["text"] == "LAK goalie pulled"
    assert parse_situation("1551", "LAK", "BOS", "REG") is None
    assert parse_situation("1331", "LAK", "BOS", "OT") is None  # 3-on-3 is normal in overtime


def test_recap_names_the_winner_and_game_winner():
    from sog import nhl
    d = nhl.parse_detail(load("landing_final"), load("rail"), load("box"))
    text = nhl.recap(d)
    assert text.startswith("The Bruins beat the Flyers 5-1 at home.") and "scored the winner" in text


class FakePusher:
    def __init__(self):
        self.sent = []

    async def send(self, sub, payload):
        self.sent.append((sub["endpoint"], payload))
        return "ok"


def _alert_setup(tmp_path):
    from sog import alerts, nhl
    from sog.db import Store
    store = Store(tmp_path / "t.db")
    store.set_status("fan@x.com", "approved")
    store.save_settings("fan@x.com", {"favorites": ["SEA"], "local": ["BOS"], "services": ["espn_plus"]})
    store.add_push("fan@x.com", {"endpoint": "https://push.example/1", "keys": {"p256dh": "k", "auth": "a"}}, "test")
    pusher = FakePusher()
    return store, pusher, alerts.Alerts(store, pusher, "https://sog.example"), nhl.parse_score(load("score"))


def test_alerts_prime_then_send_only_new_goals(tmp_path):
    import asyncio
    store, pusher, al, day = _alert_setup(tmp_path)
    asyncio.run(al.on_day(day))
    assert pusher.sent == []  # first pass after startup just records what already happened
    sea = day["games"][0]
    sea["goals"].append({**sea["goals"][-1], "key": "3-10:00-1", "scorer": "J. Eberle", "away": 9, "home": 2})
    asyncio.run(al.on_day(day))
    asyncio.run(al.on_day(day))
    assert len(pusher.sent) == 1 and "goal" in pusher.sent[0][1]["title"]
    # Yesterday's late game, seen for the first time after a restart: recorded, not replayed.
    asyncio.run(al.on_day({**day, "date": "2026-10-10"}))
    assert len(pusher.sent) == 1


def test_alerts_respect_favorites_and_prefs(tmp_path):
    import asyncio
    store, pusher, al, day = _alert_setup(tmp_path)
    asyncio.run(al.on_day({"date": day["date"], "games": []}))  # prime the date with nothing
    store.save_settings("fan@x.com", {"favorites": ["SEA"], "notify": {"goals": False}})
    asyncio.run(al.on_day(day))
    titles = [p["title"] for _, p in pusher.sent]
    assert titles and all("goal" not in t for t in titles)  # puck drop yes, goals switched off
    assert all("SEA" in t or "Kraken" in t for t in titles)  # Canucks-Rangers isn't a favourite


def test_spoiler_free_holds_goal_and_final_alerts(tmp_path):
    import asyncio
    store, pusher, al, day = _alert_setup(tmp_path)
    asyncio.run(al.on_day({"date": day["date"], "games": []}))
    store.save_settings("fan@x.com", {"favorites": ["SEA"], "spoilers": {"teams": ["SEA"], "games": [], "seen": []}})
    asyncio.run(al.on_day(day))
    titles = [p["title"] for _, p in pusher.sent]
    assert titles and all(t.startswith("Puck drop") for t in titles)  # the score never arrives


def test_spoiler_rules():
    from sog import spoilers
    g = {"id": 7, "date": "2026-10-13", "state": "final", "away": {"abbr": "TOR"}, "home": {"abbr": "BOS"}}
    sp = {"teams": [], "games": ["nhl:7"], "seen": []}
    assert spoilers.hidden(g, sp, "2026-10-13") and spoilers.hidden(g, sp, "2026-10-14")
    assert not spoilers.hidden(g, sp, "2026-10-15")                       # off by itself the day after
    assert not spoilers.hidden({**g, "state": "pre"}, sp)                 # nothing to hide before puck drop
    assert not spoilers.hidden({**g, "league": "pwhl"}, sp)               # pwhl:7 is a different game
    assert spoilers.hidden(g, {"teams": ["BOS"], "games": [], "seen": []})
    assert not spoilers.hidden(g, {"teams": ["BOS"], "games": [], "seen": ["nhl:7"]})
    clean = spoilers.clean({"teams": ["BOS", "XXX"], "games": ["nhl:7", "nhl:7", "bad", 5], "seen": None}, {"BOS"})
    assert clean == {"teams": ["BOS"], "games": ["nhl:7"], "seen": []}


def test_pbp_shot_map_orientation():
    import json
    from sog import nhl
    raw = json.loads((FIX / "pbp_min.json").read_text())
    shots = nhl.parse_pbp(raw)["shots"]
    home = raw["homeTeam"]["abbrev"]
    on_right = [s["x"] > 0 for s in shots if s["team"] == home]
    assert sum(on_right) >= len(on_right) - 1  # home always shoots right (an odd long shot aside)


# ---- PWHL ------------------------------------------------------------------------------------
def test_pwhl_scorebar_games():
    from sog import pwhl
    games = [pwhl.parse_game(g) for g in load("pwhl_scorebar")]
    g = next(x for x in games if x["id"] == 349)
    assert g["league"] == "pwhl" and g["state"] == "final" and g["outcome"] == "REG"
    assert g["away"]["abbr"] == "PW-MTL" and g["away"]["code"] == "MTL" and g["away"]["score"] == 4
    assert g["start"] == "2026-05-20T23:00:00Z" and g["venue"] == "Canadian Tire Centre"
    ot = next(x for x in games if x["id"] == 211)
    assert ot["outcome"] == "OT"
    assert pwhl.period_label("OT2") == "2OT" and pwhl.period_label("SO") == "SO" and pwhl.period_label("2") == "2nd"


def test_pwhl_detail_shot_map_and_recap():
    from sog import nhl, pwhl
    base = pwhl.parse_game(next(g for g in load("pwhl_scorebar") if g["ID"] == "349"))
    d = pwhl.parse_detail(load("pwhl_summary"), load("pwhl_pxp"), base)
    goals = [x for p in d["scoring"] for x in p["goals"]]
    assert [x["home"] for x in goals] == [0, 0, 0, 0] and goals[-1]["away"] == 4
    assert any(x["strength"] == "SH" for x in goals)
    assert d["stars"][0]["name"] == "A. Roque" and d["game"]["home"]["sog"] == 23
    home = [s for s in d["shotmap"] if s["team"] == "PW-OTT"]
    assert home and all(s["x"] > 0 for s in home)  # home shoots right, like the NHL map
    assert "OTT outshot MTL 23-16" in nhl.recap(d)
    # Before puck drop the league sends the three stars as empty slots: the page still opens, with no stars.
    pre = load("pwhl_summary")
    pre["GC"]["Gamesummary"]["mvps"] = [None, None, None]
    assert pwhl.parse_detail(pre, {"GC": {"Pxpverbose": []}}, base)["stars"] == []


def test_pwhl_standings_and_roster():
    from sog import pwhl
    rows = pwhl.parse_standings(load("pwhl_standings"))
    top = rows[0]
    assert top["name"] == "Montréal Victoire" and top["abbr"] == "PW-MTL"  # clinch marker stripped
    assert top["div"] is None
    for r in rows:  # W-OTW-OTL-L must add up to games played and to points (3-2-1-0)
        assert r["w"] + r["otw"] + r["otl"] + r["l"] == r["gp"] and 3 * r["w"] + 2 * r["otw"] + r["otl"] == r["pts"]
    roster = pwhl.parse_roster(load("pwhl_roster"))
    assert roster and {p["group"] for p in roster} <= {"F", "D", "G"}


def test_pwhl_wire_tagging():
    from sog import wire
    assert wire.teams_in("Fleet sign a forward", "pwhl") == ["PW-BOS"]
    assert wire.teams_in("PWHL Detroit names its coach", "pwhl") == ["PW-DET"]
    # "Clutch" and "Havoc" are ordinary words: only after the city or "the"
    assert wire.teams_in("Clutch goal lifts Frost past Sirens", "pwhl") == ["PW-MIN", "PW-NY"]
    assert wire.teams_in("The Clutch win in OT", "pwhl") == ["PW-DET"]
    assert wire.teams_in("Hamilton Havoc sign a defender", "pwhl") == ["PW-HAM"]
    assert sorted(wire.teams_in("Sea Lions beat the Vanguards", "pwhl")) == ["PW-SJ", "PW-VGS"]
    assert wire.teams_in("Boston Fleet", "nhl") == ["BOS"]  # NHL tagging is untouched
    assert not wire._PWHL_STORY.search("The New York Liberty season ended")


def test_alerts_prime_each_league_separately(tmp_path):
    import asyncio
    store, pusher, al, day = _alert_setup(tmp_path)
    store.save_settings("fan@x.com", {"favorites": ["PW-BOS"]})
    asyncio.run(al.on_day({"date": "2026-12-06", "games": []}))  # the NHL scoreboard primes that date first
    game = {"id": 500, "league": "pwhl", "state": "live", "outcome": None,
            "away": {"abbr": "PW-BOS", "code": "BOS", "name": "Fleet", "score": 1},
            "home": {"abbr": "PW-NY", "code": "NY", "name": "Sirens", "score": 0},
            "goals": [{"key": "1-5:00-x", "period": "1st", "time": "5:00", "team": "PW-BOS", "scorer": "A. Player",
                       "total": 1, "strength": "EV", "empty_net": False, "away": 1, "home": 0}]}
    pday = {"date": "2026-12-06", "league": "pwhl", "games": [game]}
    asyncio.run(al.on_day(pday))
    assert pusher.sent == []  # the PWHL's own first look is recorded, not replayed
    game["goals"].append({**game["goals"][0], "key": "2-1:00-y", "away": 2})
    asyncio.run(al.on_day(pday))
    assert len(pusher.sent) == 1
    assert pusher.sent[0][1]["title"] == "BOS goal · BOS 2-0 NY" and "/#/pgame/500" in pusher.sent[0][1]["url"]


def test_pwhl_team_keys_in_settings(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    client.get("/api/me")
    out = client.put("/api/settings", json={"favorites": ["BOS", "PW-BOS", "PW-XXX"], "local": ["PW-BOS", "BOS"]}).json()
    assert out["favorites"] == ["BOS", "PW-BOS"] and out["local"] == ["BOS"]  # blackouts are NHL-only


def test_pwhl_name_changes():
    from sog import pwhl
    from sog.teams import PWHL
    feed = {"SiteKit": {"Teamsbyseason": [
        {"code": "BOS", "name": "Boston Fleet", "nickname": "Fleet"},          # unchanged
        {"code": "HAM", "name": "PWHL Hamilton", "nickname": "PWHL"},          # not named yet: not a change
        {"code": "DET", "name": "Detroit Example", "nickname": "Example"},     # nickname announced
        {"code": "XYZ", "name": "PWHL Somewhere", "nickname": "PWHL"}]}}      # a team the app doesn't know
    changes = {c["code"]: c for c in pwhl.name_changes(feed, PWHL)}
    assert set(changes) == {"DET", "XYZ"}
    assert changes["DET"]["feed"] == "Example" and changes["DET"]["ours"] == "Clutch"
    assert changes["XYZ"]["ours"] is None


def test_pwhl_name_alert_is_sent_once(client, monkeypatch):
    import asyncio
    sent = []

    async def fake_changes():
        return [{"key": "PW-DET", "code": "DET", "feed": "Example", "ours": "Detroit", "full": "Detroit Example"}]

    async def fake_notify(title, message, **kw):
        sent.append(title)
        return True
    monkeypatch.setattr(client.mod.feed, "pwhl_name_changes", fake_changes)
    monkeypatch.setattr(client.mod.access, "notify", fake_notify)
    assert asyncio.run(client.mod.check_pwhl_names()) == 1
    assert asyncio.run(client.mod.check_pwhl_names()) == 0  # every six hours, but only the first time
    assert sent == ["PWHL: DET is now the Example"]


def test_ticket_links():
    from sog import nhl, pwhl
    g = nhl.parse_game({"id": 1, "gameState": "FUT", "awayTeam": {"abbrev": "BOS"}, "homeTeam": {"abbrev": "SJS"},
                        "ticketsLink": "https://www.ticketmaster.com/event/X"})
    assert g["tickets"] == "https://www.ticketmaster.com/event/X"
    raw = next(x for x in load("pwhl_scorebar") if x["ID"] == "349")
    assert pwhl.parse_game(raw)["tickets"].startswith("https://www.ticketmaster.ca/")  # the feed fills these in
    assert pwhl.parse_game({**raw, "TicketUrl": ""})["tickets"] is None  # finished, no link: nothing to sell
    upcoming = {**raw, "GameStatus": "1", "TicketUrl": ""}
    assert pwhl.parse_game(upcoming)["tickets"] == pwhl.TICKETS  # the league's page until games get their own link
    assert pwhl.parse_game({**upcoming, "TicketUrl": "https://tix.example/1"})["tickets"] == "https://tix.example/1"


# ---- What's new ---------------------------------------------------------------------------------
def test_changelog_matches_changes_yaml():
    """CHANGELOG.md is generated: if this fails, run .venv/bin/python tools/changelog.py."""
    import importlib.util
    from pathlib import Path
    from sog import changes
    root = Path(__file__).resolve().parent.parent
    spec = importlib.util.spec_from_file_location("changelog_tool", root / "tools" / "changelog.py")
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    assert (root / "CHANGELOG.md").read_text() == changes.markdown(changes.load(), tool.APP, tool.SITE)


def test_changes_are_well_formed():
    from sog import changes
    entries = changes.load()
    assert entries and len({e["id"] for e in entries}) == len(entries)
    assert [e["date"] for e in entries] == sorted((e["date"] for e in entries), reverse=True)  # newest first
    assert all(e["kind"] in ("new", "improved", "fixed") for e in entries)


def test_whats_new_api_and_seen_marker(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    client.get("/api/me")
    items = client.get("/api/changes").json()
    assert items[0]["title"] and items[0]["id"]
    out = client.put("/api/settings", json={"favorites": ["BOS"], "seen_changes": items[0]["id"]}).json()
    assert out["seen_changes"] == items[0]["id"]


def test_every_nhl_team_has_one_division():
    from sog import teams
    placed = [a for d in teams.DIVISIONS.values() for a in d]
    assert sorted(placed) == sorted(teams.TEAMS) and all(len(d) == 8 for d in teams.DIVISIONS.values())


def test_slate_date_keeps_last_night_until_6am_eastern():
    from datetime import datetime, timezone
    from sog.feed import slate_date
    assert slate_date(datetime(2026, 10, 13, 15, 14, tzinfo=timezone.utc)) == "2026-10-13"  # 11:14 am ET
    assert slate_date(datetime(2026, 10, 14, 5, 30, tzinfo=timezone.utc)) == "2026-10-13"   # 1:30 am ET
    assert slate_date(datetime(2026, 10, 14, 10, 5, tzinfo=timezone.utc)) == "2026-10-14"   # 6:05 am ET


def test_expired_copy_is_served_while_it_refreshes(tmp_path):
    import asyncio
    from datetime import timedelta
    from sog.db import Store
    from sog.feed import Feed
    feed = Feed(Store(tmp_path / "c.db"))
    feed.store.put("k", {"v": "old"}, timedelta(seconds=-1))   # expired a moment ago
    calls = []

    async def fetch():
        calls.append(1)
        await asyncio.sleep(0.01)
        return {"v": "new"}

    async def run():
        first = await feed.cached("k", "test", fetch, timedelta(minutes=5))
        again = await feed.cached("k", "test", fetch, timedelta(minutes=5))  # refresh already running: no second fetch
        await asyncio.sleep(0.05)
        return first, again, await feed.cached("k", "test", fetch, timedelta(minutes=5))
    first, again, later = asyncio.run(run())
    assert first == again == {"v": "old"} and later == {"v": "new"} and calls == [1]
    # Nothing saved at all: the page has to wait for the fetch.
    assert asyncio.run(feed.cached("none", "test", fetch, timedelta(minutes=5))) == {"v": "new"}


def test_milestones_and_milestone_goal_alert(tmp_path):
    import asyncio
    from datetime import timedelta
    from sog import home
    near = home.near_milestones([
        {"id": 1, "name": "D. Pastrnak", "goalie": False, "goals": 398, "assists": 518, "points": 916, "gp": 839},
        {"id": 2, "name": "J. Swayman", "goalie": True, "goals": 0, "gp": 250, "wins": 149, "shutouts": 19},
        {"id": 3, "name": "Rookie", "goalie": False, "goals": 9, "assists": 9, "points": 18, "gp": 40}])
    assert [m["text"] for m in near] == ["J. Swayman is 1 win from 150", "D. Pastrnak is 2 goals from 400",
                                         "J. Swayman is 1 shutout from 20"]  # closest for its kind of stat first
    store, pusher, al, day = _alert_setup(tmp_path)
    sea = day["games"][0]
    last = sea["goals"][-1]
    pid = last["key"].rsplit("-", 1)[-1]
    mine = [x for x in sea["goals"] if x["key"].endswith(f"-{pid}")]
    store.put(f"career:{last['team']}", [{"id": int(pid), "goals": 100 - len(mine), "name": "x"}], timedelta(hours=20))
    store.conn.execute("UPDATE cache SET fetched='2000-01-01T00:00:00Z' WHERE key LIKE 'career:%'")  # saved before the game
    asyncio.run(al.on_day({"date": day["date"], "games": []}))
    asyncio.run(al.on_day(day))
    hit = [p["body"] for _, p in pusher.sent if "career goal" in p["body"]]
    assert len(hit) == 1 and "100th career goal" in hit[0]  # only the goal that reaches it


def test_fight_alerts_are_opt_in_and_not_replayed(tmp_path):
    import asyncio
    store, pusher, al, day = _alert_setup(tmp_path)
    g = day["games"][0]
    fight = [{"period": "1st", "items": [{"time": "16:40", "team": "SEA", "player": "A. Brawler", "desc": "Fighting"},
                                         {"time": "16:40", "team": g["home"]["abbr"], "player": "B. Brawler", "desc": "Fighting"},
                                         {"time": "17:00", "team": "SEA", "player": "C", "desc": "Tripping"}]}]
    assert al.fight_fans() == set()  # nobody opted in yet
    store.save_settings("fan@x.com", {"favorites": ["SEA"], "notify": {"fights": True}})
    assert "SEA" in al.fight_fans()
    asyncio.run(al.on_fights(g, fight))                 # first look: recorded, not sent
    assert pusher.sent == []
    fight[0]["items"].append({"time": "19:02", "team": "SEA", "player": "D", "desc": "Fighting"})
    asyncio.run(al.on_fights(g, fight))
    (_, p), = pusher.sent
    assert p["title"].startswith("Fight!") and p["body"] == "D · 1st 19:02"


def test_tx_commits_once_and_a_failed_one_undoes_only_itself(tmp_path):
    import sqlite3
    from datetime import timedelta
    from sog.db import Store
    store = Store(tmp_path / "b.db")
    other = sqlite3.connect(tmp_path / "b.db")   # another reader sees only committed data
    with store.tx():
        store.put("a", {"n": 1}, timedelta(minutes=5))   # a put inside a tx joins it
        store.put("b", {"n": 2}, timedelta(minutes=5))
        assert other.execute("SELECT COUNT(*) FROM cache").fetchone()[0] == 0        # not committed yet
    assert other.execute("SELECT COUNT(*) FROM cache").fetchone()[0] == 2            # one commit for the lot
    try:
        with store.tx() as conn:
            conn.execute("DELETE FROM cache")
            raise ValueError("refused")
    except ValueError:
        pass
    assert store.get("a")["data"] == {"n": 1} and store.get("b")["data"] == {"n": 2}   # only the failed tx undone
    assert store.meta("a")[2] is True and store.meta("missing") is None


def test_read_connections_cannot_write(tmp_path):
    import sqlite3
    import pytest
    from sog.db import Store
    with pytest.raises(sqlite3.OperationalError):
        Store(tmp_path / "r.db").read().execute("DELETE FROM cache")


def test_finished_responses_are_gzipped_once(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    client.mod.store.put("standings", [{"abbr": "BOS", "pts": 8, "name": "x" * 2000}], None)
    r1 = client.get("/api/standings", headers={"Accept-Encoding": "gzip"})
    r2 = client.get("/api/standings", headers={"Accept-Encoding": "identity"})
    assert r1.headers["content-encoding"] == "gzip" and r1.json()[0]["abbr"] == "BOS"
    assert "content-encoding" not in r2.headers and r2.json() == r1.json()


def test_checkpoint_runs_on_its_own_connection(tmp_path):
    from datetime import timedelta
    from sog.db import Store
    store = Store(tmp_path / "c.db")
    store.manual_checkpoints()
    for i in range(50):
        store.put(f"k{i}", {"i": i, "pad": "x" * 2000}, timedelta(minutes=5))
    busy, frames, done = store.checkpoint()
    assert busy == 0 and frames > 0 and done == frames   # everything folded in, nothing in the way
    assert store.get("k49")["data"]["i"] == 49


def _pickem_with_old_pick(client, monkeypatch, delay):
    """Owner picked BOS on Nov 3; it's now Nov 4 and that game is final (3-1 BOS) on a slate that takes `delay` s."""
    import asyncio
    import time
    from datetime import datetime, timezone
    from sog import picks
    as_user(monkeypatch, "owner@x.com")
    mod = client.mod
    old = {"id": 7, "league": "nhl", "date": "2026-11-03", "start": "2026-11-03T23:00:00Z", "state": "pre",
           "away": {"abbr": "TOR", "score": None}, "home": {"abbr": "BOS", "score": None}}
    picks.set_pick("owner@x.com", old, "BOS", now=datetime(2026, 11, 3, 12, tzinfo=timezone.utc))
    final = dict(old, state="final", away={"abbr": "TOR", "score": 1}, home={"abbr": "BOS", "score": 3})

    async def slate(lg, d):
        if d == "2026-11-03":
            await asyncio.sleep(delay)
            return {"games": [final]}
        return {"games": []}
    monkeypatch.setattr(mod, "_slate", slate)
    monkeypatch.setattr(mod.feed, "opening_day", lambda: "2026-11-04")
    monkeypatch.setattr(mod, "CATCHUP_WAIT", 0.3, raising=False)
    t = time.perf_counter()
    r = client.get("/api/pickem")
    assert r.status_code == 200
    me = next((row for row in r.json()["boards"]["pro"]["table"] if row["me"]), None)   # no row until a pick is scored
    return time.perf_counter() - t, me


def test_pickem_scores_last_nights_picks_when_the_league_answers_quickly(client, monkeypatch):
    took, me = _pickem_with_old_pick(client, monkeypatch, delay=0)
    assert me["w"] == 1 and me["pts"] == 1


def test_a_slow_league_cant_hold_up_pickem(client, monkeypatch):
    took, me = _pickem_with_old_pick(client, monkeypatch, delay=5)
    assert took < 2   # it used to wait the whole 5 s (and up to 20 s a day, one day after another)
    assert me is None   # not scored yet: the table catches up on the next load


def test_calendar_month_must_be_a_real_month(client, monkeypatch):
    as_user(monkeypatch, "owner@x.com")
    assert client.get("/api/month?month=2026-13").status_code == 400
    assert client.get("/api/month?month=2026-00").status_code == 400
    r = client.get("/api/month?month=2026-12")
    assert r.status_code == 200 and len(r.json()["days"]) == 31


def test_parallel_slates_share_day_and_isolate_provider_failure(client, monkeypatch):
    from fastapi import HTTPException

    as_user(monkeypatch, "owner@x.com")
    monkeypatch.setattr(client.mod.feed, "opening_day", lambda: "2026-12-20")

    async def read_game_day(request, date, league):
        if league == "nhl":
            raise HTTPException(424)
        return {"date": date, "games": [], "league": league}

    monkeypatch.setattr(client.mod, "games", read_game_day)
    for query, expected in [("", "2026-12-20"), ("&date=2026-12-18", "2026-12-18")]:
        response = client.get("/api/games/slates?leagues=nhl,pwhl" + query)
        assert response.json() == [{"games": [], "date": expected, "unavailable": True},
                                   {"games": [], "date": expected, "league": "pwhl"}]
    assert client.get("/api/games/slates?leagues=nhl,nhl").status_code == 400


def test_pickem_survives_college_score_outage(client, monkeypatch):
    from urllib.error import HTTPError

    as_user(monkeypatch, "owner@x.com")
    monkeypatch.setattr(client.mod, "_catch_up", lambda *args: [])
    monkeypatch.setattr(client.mod, "_break_note", lambda date: None)

    async def slate(league, date):
        if league.startswith("ncaa"):
            raise HTTPError("https://example.com/scoreboard", 403, "Forbidden", {}, None)
        game = {"id": 1, "date": date, "state": "final",
                "away": {"abbr": "BOS", "score": 3}, "home": {"abbr": "NYR", "score": 2}}
        return {"date": date, "next": "2026-12-22", "games": [game]}

    monkeypatch.setattr(client.mod, "_slate", slate)
    response = client.get("/api/pickem?date=2026-12-21&leagues=nhl,ncaam,ncaaw")
    assert response.status_code == 200
    result = response.json()
    assert result["unavailable"] == ["ncaam", "ncaaw"]
    assert result["next"] == "2026-12-22"
    assert [(g["id"], g["league"]) for g in result["games"]] == [(1, "nhl")]
    assert set(result["boards"]) == {"pro", "college"}
    assert client.get("/api/pickem?date=2026-12-21&leagues=ncaam").json()["unavailable"] == ["ncaam"]
