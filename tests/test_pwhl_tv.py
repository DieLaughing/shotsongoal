"""Where to watch PWHL games: the league's schedule page, and what each country sees."""
import asyncio
import json

import pytest

from sog import pwhl, watch
from sog.db import Store
from sog.feed import Feed


def page(games: dict[int, list[str]]) -> str:
    data = {"props": {"pageData": {"content": [{"hero": {}}, {"schedule_block": {"schedule": [{"games": [
        {"game_id": str(i), "broadcasters": [{"title": t} for t in titles] or None} for i, titles in games.items()]}]}}]}}}
    return f'<html><script id="vike_pageContext" type="application/json">{json.dumps(data)}</script></html>'


BOSTON = ["Broadcaster - Prime Video (CA)", "Broadcaster - NESN", "Broadcaster - ION", "Broadcaster - Youtube Ch.2", "More Ways to Watch"]


def test_channels_by_game_without_the_ones_every_game_has():
    assert pwhl.parse_tv(page({390: BOSTON, 391: []})) == {"390": ["Prime Video (CA)", "NESN", "ION"], "391": []}
    with pytest.raises(ValueError):
        pwhl.parse_tv("<html>redesigned</html>")


def test_us_is_always_free_with_national_tv_first():
    w = watch.pwhl(["Prime Video (CA)", "NESN", "ION"], [], "US")
    assert (w["app"], w["have"], w["free"], w["tv"]) == ("YouTube", True, True, ["ION", "NESN (Boston)"])
    assert [x["name"] for x in w["links"]] == ["YouTube", "thepwhl.com"] and w["why"] == "Free · TV: ION, NESN (Boston)"
    assert watch.pwhl(None, None, None)["why"] == "Free"   # listings not read yet, services not set


def test_canada_shows_only_what_is_listed():
    assert watch.pwhl(["NESN", "ION"], ["tsn"], "CA") is None
    prime = watch.pwhl(["Prime Video (CA)", "NESN"], [], "CA")
    assert (prime["app"], prime["have"], prime["free"], prime["tv"]) == ("Prime Video", False, False, [])
    assert watch.pwhl(["Prime Video (CA)"], None, "CA")["have"] is None   # services not set: no claim
    both = watch.pwhl(["RDS (FR)", "TSN"], [], "CA")
    assert (both["app"], both["tv"]) == ("TSN", ["RDS"])                  # English first
    assert watch.pwhl(["RDS (FR)", "TSN"], ["rds"], "CA")["app"] == "RDS"  # unless only the French one is yours
    cbc = watch.pwhl(["Radio Canada (FR)", "CBC"], [], "CA")
    assert (cbc["app"], cbc["have"], cbc["why"]) == ("CBC Gem", True, "Free · Also on Radio-Canada")


def test_every_canadian_channel_has_somewhere_to_go():
    for name in watch.config()["pwhl"]["ca"]:
        assert watch.pwhl([name], [], "CA")["url"].startswith("https://"), name


def test_a_page_without_listings_keeps_the_saved_ones(tmp_path, monkeypatch):
    store = Store(tmp_path / "t.db")
    feed, answer = Feed(store), {"390": ["ION"]}

    async def fetch():
        return answer

    monkeypatch.setattr("sog.feed.pwhl.fetch_tv", fetch)
    asyncio.run(feed.refresh_pwhl_tv())
    assert pwhl.listed(store, 390) == ["ION"] and pwhl.listed(store, 1) == []
    answer = {"390": []}
    asyncio.run(feed.refresh_pwhl_tv())
    assert pwhl.listed(store, 390) == ["ION"]
