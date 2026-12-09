"""Request threads read while the poller writes. Every reader must get whole rows, never an error or a half-read one."""
import threading
import time
from datetime import timedelta

from sog import picks
from sog.db import Store


def _hammer(write, read, seconds: float = 2.0, readers: int = 4) -> list[str]:
    stop, errors = threading.Event(), []

    def loop(fn):
        while not stop.is_set():
            try:
                fn()
            except Exception as e:  # noqa: BLE001 - any failure is the bug
                errors.append(repr(e))

    threads = [threading.Thread(target=loop, args=(write,))] + [threading.Thread(target=loop, args=(read,))
                                                                 for _ in range(readers)]
    for t in threads:
        t.start()
    time.sleep(seconds)
    stop.set()
    for t in threads:
        t.join()
    return errors


def test_saved_copy_reads_while_the_poller_saves(tmp_path):
    store = Store(tmp_path / "t.db")
    data = {"games": [{"id": i, "home": "BOS", "away": "TOR"} for i in range(50)]}
    store.put("scores:today", data, timedelta(minutes=1))

    def read():
        got = store.get("scores:today")
        assert got and got["data"] == data, got

    assert _hammer(lambda: store.put("scores:today", data, timedelta(minutes=1)), read) == []


def test_picks_and_saved_copies_share_the_database_safely(tmp_path):
    """Pick'em writes and the poller's saves go through one writer; friends' tables read meanwhile."""
    store = Store(tmp_path / "t.db")
    picks.init(store)
    g = {"id": 1, "date": "2099-01-01", "start": "2099-01-01T00:00:00Z", "away": {"abbr": "TOR"}, "home": {"abbr": "BOS"},
         "state": "pre", "league": "nhl"}
    teams = iter(["BOS", "TOR"] * 10**6)

    def write():
        picks.set_pick("a@example.com", g, next(teams))
        store.put("scores:today", {"n": 1}, timedelta(minutes=1))

    def read():
        assert store.get("scores:today") is not None
        picks.board("a@example.com", {}, ["nhl"], "2099-01-01")

    store.put("scores:today", {"n": 1}, timedelta(minutes=1))
    assert _hammer(write, read) == []
