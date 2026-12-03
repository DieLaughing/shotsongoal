from sog import health, net


class Clock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t


def make():
    clock, events = Clock(), []
    h = health.Health(clock)
    h.on_change = lambda p, down, err: events.append((p, down))
    return h, clock, events


def test_down_only_after_a_while_and_a_few_failures():
    h, clock, events = make()
    for _ in range(5):
        h.ran("ncaam", False, "HTTPError: HTTP Error 403: ")
    assert h.down() == []                       # failing, but not for long
    clock.t += health.DOWN_AFTER
    h.ran("wire:espn-news", False, "HTTPError: HTTP Error 403: ")
    assert h.down() == ["espn"]                 # college and the Wire's ESPN feeds are one provider
    assert events == [("espn", True)]


def test_one_success_clears_it_and_says_so_once():
    h, clock, events = make()
    for _ in range(3):
        h.ran("odds", False, "boom")
        clock.t += health.DOWN_AFTER / 2
    assert h.down() == ["espn"]
    h.ran("ncaaw", True)
    h.ran("ncaaw", True)
    assert h.down() == []
    assert events == [("espn", True), ("espn", False)]


def test_a_recovery_nobody_was_told_about_stays_quiet():
    h, clock, events = make()
    h.ran("score", False, "boom")
    h.ran("score", True)
    assert events == []


def test_not_found_is_not_an_outage():
    h, clock, events = make()
    for _ in range(5):
        h.ran("player", False, "HTTPError: HTTP Error 404: ")
        clock.t += health.DOWN_AFTER
    assert h.down() == []


def test_forgotten_when_nobody_has_tried_for_a_long_time():
    h, clock, events = make()
    for _ in range(3):
        h.ran("moneypuck", False, "boom")
        clock.t += health.DOWN_AFTER / 2
    assert h.down() == ["moneypuck"]
    clock.t += health.FORGET_AFTER + 1
    assert h.down() == []


def test_only_espn_api_hosts_use_the_relay(monkeypatch):
    monkeypatch.setattr(net, "ESPN_PROXY", "socks5h://relay:1080")
    assert net.proxy_for("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/news") == "socks5h://relay:1080"
    assert net.proxy_for("https://sports.core.api.espn.com/v2/sports/hockey/leagues/x") == "socks5h://relay:1080"
    assert net.proxy_for("https://a.espncdn.com/i/teamlogos/nhl/500/bos.png") is None
    assert net.proxy_for("https://api-web.nhle.com/v1/score/now") is None
    monkeypatch.setattr(net, "ESPN_PROXY", None)
    assert net.proxy_for("https://site.api.espn.com/x") is None
