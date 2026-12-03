"""Which of the places we read from are failing right now, so the app can say so instead of looking broken.

Every fetch reports to Health (via Store.record_run). Sources are grouped by provider: all the college pages, the
ESPN Wire feeds and the over/unders are "espn", so one blocked provider reads as one problem. A provider is down after
MIN_FAILS failures over at least DOWN_AFTER with no success in between; one success clears it. A "not found" is a bad
id, not an outage, and doesn't count. Going down and coming back each send the owner one push (set by the app).
In memory only: a restart starts clean, and the next failures put it back within DOWN_AFTER.
"""
from __future__ import annotations

import time

DOWN_AFTER = 10 * 60      # seconds of failing before people are told
MIN_FAILS = 3
FORGET_AFTER = 30 * 60    # no tries for this long: we don't know any more, so don't claim it's down

PROVIDER = {
    "score": "nhl", "game": "nhl", "standings": "nhl", "team": "nhl", "player": "nhl", "career": "nhl",
    "leaders": "nhl", "search": "nhl",
    "pwhl": "pwhl", "wire:pwhl-news": "pwhl",
    "ncaam": "espn", "ncaaw": "espn", "wire:espn-moves": "espn", "wire:espn-news": "espn", "odds": "espn",
    "wire:sportsnet": "sportsnet", "wire:bluesky": "bluesky", "moneypuck": "moneypuck",
}
# Provider -> (name, what goes missing). web/app.js has the same list for the banner.
LABEL = {
    "nhl": ("The NHL", "NHL scores, standings and stats"),
    "espn": ("ESPN", "college scores and ESPN news"),
    "pwhl": ("The PWHL", "PWHL scores, stats and news"),
    "sportsnet": ("Sportsnet", "Sportsnet stories on the Wire"),
    "bluesky": ("Bluesky", "insider posts on the Wire"),
    "moneypuck": ("MoneyPuck", "advanced stats"),
}


def label(provider: str) -> tuple[str, str]:
    return LABEL.get(provider, (provider, "some data"))


class Health:
    def __init__(self, clock=time.time):
        self.clock = clock
        self.failing: dict[str, dict] = {}   # provider -> {since, last, fails, error, told}
        self.on_change = None                # (provider, down: bool, error) -> None; the app sends the owner a push

    def ran(self, source: str, ok: bool, error: str | None = None) -> None:
        provider = PROVIDER.get(source, source)
        now = self.clock()
        if ok:
            was = self.failing.pop(provider, None)
            if was and was["told"] and self.on_change:
                self.on_change(provider, False, None)
            return
        if error and ("Error 404" in error or "404 Not Found" in error):
            return
        f = self.failing.get(provider)
        if not f or now - f["last"] > FORGET_AFTER:
            f = self.failing[provider] = {"since": now, "last": now, "fails": 0, "error": error, "told": False}
        f["last"], f["fails"], f["error"] = now, f["fails"] + 1, error
        if not f["told"] and self._down(f, now):
            f["told"] = True
            if self.on_change:
                self.on_change(provider, True, error)

    def _down(self, f: dict, now: float) -> bool:
        return f["fails"] >= MIN_FAILS and now - f["since"] >= DOWN_AFTER and now - f["last"] <= FORGET_AFTER

    def down(self) -> list[str]:
        now = self.clock()
        return sorted(p for p, f in self.failing.items() if self._down(f, now))

    def since(self, provider: str) -> float | None:
        f = self.failing.get(provider)
        return f["since"] if f else None
