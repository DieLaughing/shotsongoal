"""What's on today, for the public landing page (gamesinpints.com shows it as one line under the logo).

Only leagues, matchups of showcase games, counts and start times: nothing about anyone who uses the app. Built from the
saved scoreboard, so a visit to the landing page never makes the app call the NHL.
"""
from __future__ import annotations

from datetime import datetime, timezone

from .feed import EASTERN, slate_date

APP = "https://shotsongoal.gamesinpints.com/"


def clock(iso: str) -> str:
    """'2026-12-01T00:00:00Z' -> '7 PM' (Eastern); '7:30 PM' when it isn't on the hour."""
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(EASTERN)
    return (t.strftime("%-I %p") if t.minute == 0 else t.strftime("%-I:%M %p")).replace(" ", "\u00a0")  # "7 PM" stays on one line


# National TV networks, biggest first: the line names one national game a night (before the games start).
BIG = ("ABC", "ESPN", "TNT", "TRUTV", "CBC", "SN", "TVAS", "NHLN", "ESPN+", "HULU", "MAX", "SN1", "SNP", "SNE", "SNW", "SNO")
LIVE_SHOWN = 2


def _code(t: dict) -> str:
    """A team as people know it: 'PW-SEA' -> 'SEA', 'WJ-CAN' -> 'CAN' (the app's league prefixes stay inside)."""
    return t.get("code") or t["abbr"].split("-", 1)[-1]


def _live(g: dict) -> str:
    """'BOS 1, TOR 2 (2nd)'; '(end of 2nd)' in an intermission."""
    a, h = g["away"], g["home"]
    when = g.get("period") or ""
    when = f"end of {when}" if g.get("intermission") and when else when
    return f"{_code(a)} {a.get('score') or 0}, {_code(h)} {h.get('score') or 0}" + (f" ({when})" if when else "")


def _national(g: dict) -> list[str]:
    nets = {b["network"].upper() for b in g.get("broadcasts") or [] if b.get("market") == "N" and b.get("network")}
    return sorted(nets, key=lambda n: BIG.index(n) if n in BIG else 99)


def _wjc(games: list[dict], today: str) -> dict | None:
    """One line for the World Juniors: the live game, the only game left, or how many are left and from when."""
    left = sorted((g for g in games if g.get("date") == today and g.get("state") in ("pre", "live")), key=lambda g: g["start"])
    if not left:
        return None
    vs = lambda g: f"{_code(g['away'])} vs {_code(g['home'])}"
    on = next((g for g in left if g["state"] == "live"), None)
    text = (f"World Juniors: {vs(on)}, live now" if on else f"World Juniors: {vs(left[0])}, {clock(left[0]['start'])}"
            if len(left) == 1 else f"World Juniors: {len(left)} games from {clock(left[0]['start'])}")
    return {"text": text, "href": f"{APP}#/picks", "live": bool(on)}


def items(day: dict | None, now: datetime | None = None, pwhl_games: list | None = None,
          wjc_games: list | None = None) -> list[dict]:
    """[{"text", "href", "live"}] for today's slate, all from saved data:
    showcase games by name (Winter Classic: COL at UTA, 8 PM), up to LIVE_SHOWN live scores, the rest of the NHL as a
    count, the biggest national TV game still to come, and the PWHL's games. Games already over drop out."""
    now = now or datetime.now(timezone.utc)
    today = slate_date(now)
    out, rest = [], []
    if day and day.get("date") == today:
        games = sorted((g for g in day.get("games") or [] if g.get("state") in ("pre", "live") and g.get("start")),
                       key=lambda g: g["start"])
        for g in games:
            ev = g.get("event")
            if ev and ev.get("kind") in ("outdoor", "stadium", "global"):
                when = _live(g) if g["state"] == "live" else f"{_code(g['away'])} at {_code(g['home'])}, {clock(g['start'])}"
                out.append({"text": f"{ev['name']}: {when}", "href": f"{APP}#/game/{g['id']}", "live": g["state"] == "live"})
            else:
                rest.append(g)
        live = [g for g in rest if g["state"] == "live"]
        later = [g for g in rest if g["state"] == "pre"]
        for g in live[:LIVE_SHOWN]:
            out.append({"text": f"NHL: {_live(g)}", "href": f"{APP}#/game/{g['id']}", "live": True})
        more_live = len(live) - LIVE_SHOWN
        if later or more_live > 0:
            bits = ([f"{more_live} more live"] if more_live > 0 else []) + (
                [f"{len(later)} {'more ' if live else ''}game{'' if len(later) == 1 else 's'} from {clock(later[0]['start'])}"] if later else [])
            out.append({"text": "NHL: " + ", ".join(bits), "href": APP, "live": False})
        if wj := _wjc(wjc_games or [], today):   # ahead of the TV game: the landing page shows 4 lines from here at most
            out.append(wj)
        rank = lambda g: (BIG.index(_national(g)[0]) if _national(g)[0] in BIG else 99, g["start"])
        tv = min((g for g in later if _national(g)), key=rank, default=None)
        if tv:
            out.append({"text": f"On national TV: {_code(tv['away'])} at {_code(tv['home'])}, {clock(tv['start'])} "
                                f"({', '.join(_national(tv)[:3])})", "href": f"{APP}#/game/{tv['id']}", "live": False})
    if not (day and day.get("date") == today) and (wj := _wjc(wjc_games or [], today)):   # no NHL slate (Christmas)
        out.append(wj)
    pw = [g for g in pwhl_games or [] if g.get("date") == today and g.get("state") in ("pre", "live") and g.get("start")]
    if pw:
        pw.sort(key=lambda g: g["start"])
        on = [g for g in pw if g["state"] == "live"]
        text = (f"PWHL: {_live(on[0])}" + (f", {len(pw) - 1} more" if len(pw) > 1 else "") if on else
                f"PWHL: {_code(pw[0]['away'])} at {_code(pw[0]['home'])}, {clock(pw[0]['start'])}" if len(pw) == 1 else
                f"PWHL: {len(pw)} games from {clock(pw[0]['start'])}")
        out.append({"text": text, "href": f"{APP}#/pgame/{pw[0]['id']}" if len(pw) == 1 else APP, "live": bool(on)})
    return out
