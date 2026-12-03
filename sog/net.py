"""Outbound routing. ESPN's APIs refuse some datacenter addresses (this app's server since 2026-12-02), so with
SOG_ESPN_PROXY set (e.g. socks5h://host:1080, a relay on a home connection) requests to ESPN's API hosts go through
it. Its logo CDN and every other source go direct."""
from __future__ import annotations

import os
from urllib.parse import urlsplit

ESPN_PROXY = os.environ.get("SOG_ESPN_PROXY") or None


def proxy_for(url: str) -> str | None:
    host = urlsplit(url).hostname or ""
    return ESPN_PROXY if host.endswith("api.espn.com") else None
