"""Shots on Goal web server: access gate, JSON API and the web app."""
from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from . import access, bugs, alerts, changes, glance, health, holiday, home, ics, moneypuck, ncaa, nhl, odds, picks, pwhl, slow, social, spoilers, teams, today, usage, watch, wire, wjc, wrapped
from . import calendar as cal_month
from .db import Store, parse_iso
from .feed import PWHL_TEAM_IDS, Feed, eastern_today
from . import images as images_mod
from .images import SIZES, Images
from .push import Pusher

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")

DATA_DIR = Path(os.environ.get("SOG_DATA", Path(__file__).resolve().parent.parent / "data"))
WEB_DIR = Path(__file__).resolve().parent.parent / "web"
ABBR = re.compile(r"^((PW-)?[A-Z]{2,3}|C[MW]-\d{1,7}|WJ-[A-Z]{3})$")  # NHL "BOS", PWHL "PW-BOS", college "CM-103", World Juniors "WJ-CAN"
LEAGUES = ("nhl", "pwhl", *ncaa.LEAGUES, wjc.LEAGUE)
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
REREQUEST_AFTER = timedelta(days=7)    # a denied or revoked person may ask again after this
RENOTIFY_AFTER = timedelta(hours=12)   # pressing Request twice doesn't ping the phone twice
log = logging.getLogger("sog.app")

store = Store(DATA_DIR / "sog.db")
bugs.init(store)
picks.init(store)
odds.init(store)
social.init(store)
usage.init(sqlite3.connect(store.path, check_same_thread=False, timeout=10))   # its own: see usage.init
slow.init(sqlite3.connect(store.path, check_same_thread=False, timeout=10))
feed = Feed(store)
sources = health.Health()
store.on_run = sources.ran


def _source_changed(provider: str, down: bool, error: str | None) -> None:
    """One push to the owner when a provider has been failing for health.DOWN_AFTER, and one when it's back."""
    name, missing = health.label(provider)
    if down:
        title, text = f"Shots on Goal: {name} isn't answering", f"Missing for everyone: {missing}.\n{error or ''}".strip()
    else:
        title, text = f"Shots on Goal: {name} is back", f"{missing[0].upper()}{missing[1:]} are loading again."
    log.warning("source %s %s: %s", provider, "down" if down else "back", error or "")
    try:
        asyncio.get_running_loop().create_task(access.notify(title, text, tags="warning" if down else "white_check_mark"))
    except RuntimeError:   # no loop (tests): the log line is enough
        pass


sources.on_change = _source_changed
images = Images(DATA_DIR / "img", lambda: nhl.current_season(eastern_today()), feed.headshot)
pusher = Pusher(DATA_DIR, access.ADMIN)
feed.alerts = alerts.Alerts(store, pusher, access.BASE_URL)


NAME_CHECK_EVERY = 6 * 3600


async def check_pwhl_names() -> int:
    """Push to the owner (ntfy) once per PWHL team whose name no longer matches the app's team list, e.g. an
    expansion team getting its nickname. The fix is a one-line edit to sog/teams.py (and its colour)."""
    sent = 0
    for c in await feed.pwhl_name_changes():
        k = f"pwhl-name:{c['code']}:{c['feed']}"
        if store.was_sent(k):
            continue
        if c["ours"] is None:
            msg = f"The league lists a team the app doesn't know: {c['feed']} ({c['code']}). Add it to sog/teams.py."
        else:
            msg = (f"{c.get('full') or c['feed']}: the app still calls them \"{c['ours']}\". "
                   f"Update the PWHL team list (name and colours) in Shots on Goal.")
        if await access.notify(f"PWHL: {c['code']} is now the {c['feed']}" if c["ours"] else "PWHL: new team", msg, tags="ice_hockey"):
            store.mark_sent([k])
            sent += 1
    return sent


async def name_check_loop() -> None:
    while True:
        try:
            await check_pwhl_names()
        except Exception:
            logging.getLogger("sog.app").exception("PWHL name check failed")
        await asyncio.sleep(NAME_CHECK_EVERY)


@asynccontextmanager
async def lifespan(app: FastAPI):
    tasks = [] if os.environ.get("SOG_NO_POLL") else [asyncio.create_task(feed.loop()), asyncio.create_task(name_check_loop()),
                                                      asyncio.create_task(slow.loop(store, access.notify))]
    yield
    for task in tasks:
        task.cancel()


app = FastAPI(title="Shots on Goal", lifespan=lifespan, docs_url=None, redoc_url=None)

# Paths anyone signed in may reach before approval. /act is reached without Cloudflare at all.
OPEN_API = {"/api/me", "/api/request"}


app.add_middleware(GZipMiddleware, minimum_size=1500)  # JSON and app.js shrink ~5x on the way out


@app.middleware("http")
async def gate(request: Request, call_next):
    path = request.url.path
    email = access.email_from(request.headers)
    request.state.email = email
    user = store.user(email) if email else None
    if email and access.is_admin(email) and (not user or user["status"] != "approved"):
        store.set_status(email, "approved")  # the owner never waits on themself
        user = store.user(email)
    request.state.user = user
    if path.startswith("/api/") and path not in OPEN_API:
        if not email:
            return JSONResponse({"error": "not signed in"}, status_code=401)
        if not user or user["status"] != "approved":
            return JSONResponse({"error": "not approved"}, status_code=403)
        if path.startswith("/api/admin") and not access.is_admin(email):
            return JSONResponse({"error": "admin only"}, status_code=403)
    started = time.perf_counter()
    response = await call_next(request)
    took = time.perf_counter() - started
    if path.startswith("/api/") and took > slow.SLOW:
        log.warning("slow request: %s %s %.0f ms", request.method, path, took * 1000)
        route = getattr(request.scope.get("route"), "path", None) or "(no route)"   # /api/game/{gid}, not each game
        asyncio.get_running_loop().run_in_executor(None, slow.add, route, round(took * 1000), feed.busy)
    if path.startswith("/api/"):
        response.headers["X-Down"] = ",".join(sources.down())   # the phone's "ESPN isn't answering" bar (web/app.js)
        if path == "/api/passport":
            response.headers["Cache-Control"] = "private, no-store"
    else:
        # Without this, Cloudflare caches .js/.css for hours and new versions don't show up. Icons barely change (and the
        # page asks for them with ?v=), so a day's cache saves a round trip per navigation on the favicon.
        response.headers.setdefault("Cache-Control", "public, max-age=86400" if path.startswith("/icons/") else "no-cache")
    return response


# ---- people -------------------------------------------------------------------------
def _settings(request: Request) -> dict:
    return _user_settings(request.state.user, request.state.email)


def _user_settings(user: dict | None, email: str | None) -> dict:
    s = dict((user or {}).get("settings") or {})
    if access.is_admin(email) and not s:
        s = {"favorites": list(watch.DEFAULT_LOCAL), "services": ["espn_plus", "regional", "espn", "abc", "tnt"]}
    s.setdefault("favorites", [])
    s.setdefault("local", list(watch.DEFAULT_LOCAL))
    s.setdefault("country", "US")
    s.setdefault("marks", "logos")   # people who never picked get logos; picking badges is saved
    s["notify"] = alerts.prefs(s)
    s["spoilers"] = spoilers.clean(s.get("spoilers"), teams.ALL)
    return s



# ---- bug reports (filed as GitHub issues, anonymously; see bugs.py) ------------------------------------
@app.post("/api/bug")
async def bug_report(request: Request):
    body = await request.json()
    kind = body.get("kind") if body.get("kind") in bugs.KINDS else "bug"
    text = str(body.get("text") or "").strip()[:4000]
    if len(text) < 10:
        raise HTTPException(400, "Tell us a bit more (at least a sentence).")
    page = str(body.get("page") or "")[:200]
    device = str(body.get("device") or "")[:120]
    version = (changes.load() or [{}])[0].get("date", "")
    email = request.state.email
    if not bugs.configured():
        return {"link": bugs.new_issue_link(kind, text, page, device, version)}
    if not access.is_admin(email) and bugs.sent_today(email) >= bugs.PER_DAY:
        raise HTTPException(429, "That's a lot of reports for one day. Thanks! Try again tomorrow.")
    try:
        out = await bugs.file(email, kind, text, page, device, version)
    except Exception as exc:
        # An expired or revoked token shouldn't lose the report: hand over GitHub's own form and tell the owner.
        logging.getLogger("sog.app").warning("filing a bug report failed: %r", exc)
        await access.notify("Bug report couldn't be filed", f"GitHub said: {exc!r}"[:300] + " (check the GitHub token)", tags="warning")
        return {"link": bugs.new_issue_link(kind, text, page, device, version)}
    await access.notify(f"Shots on Goal: new {bugs.KINDS[kind][0].lower()} #{out['issue']}", out["title"],
                        tags="bug", click=out["url"])
    return out


@app.get("/api/bugs")
async def my_bug_reports(request: Request):
    return {"reports": await bugs.mine(request.state.email), "repo": bugs.REPO, "filing": bugs.configured()}

@app.get("/api/me")
async def me(request: Request):
    email, user = request.state.email, request.state.user
    return {"email": email, "status": (user or {}).get("status", "none") if email else "signed-out",
            "admin": access.is_admin(email), "settings": _settings(request) if user else None,
            "services": watch.services(), "teams": teams.as_list(),
            "logos": logos_url() if user and (_settings(request).get("marks") == "logos") else None,
            "college_logos": college_logos_url() if user and (_settings(request).get("marks") == "logos") else None,
            # World Juniors: the phone adds it to Tonight and Pick'em while it shows (wjc.SHOW_FROM..SHOW_UNTIL).
            "wjc": _wjc_info(),
            "changeSummary": change_summary(_settings(request).get("seen_changes")) if user else None,
            "freeze": holiday.freeze(datetime.now(timezone.utc)),   # the Wire's banner while the roster freeze is on
            # Pick'em Wrapped (sog/wrapped.py): the open year, and whether Tonight shows its banner (Dec 24 - Jan 10).
            "wrapped": {"year": y, "banner": wrapped.banner()} if (y := wrapped.wrap_year()) else None}


def _wjc_info() -> dict | None:
    today = datetime.fromisoformat(feed.opening_day()).date()
    if not wjc.showing(today):
        return None
    year = wjc.year_for(today)
    return {"year": year, "url": wjc.article_url(year), "licence": wjc.LICENCE}


@app.post("/api/request")
async def request_access(request: Request):
    email, user = request.state.email, request.state.user
    if not email:
        raise HTTPException(401)
    now = datetime.now(timezone.utc)
    status = (user or {}).get("status")
    if status == "approved":
        return {"status": "approved"}
    if status in ("denied", "revoked") and user.get("decided") and now - parse_iso(user["decided"]) < REREQUEST_AFTER:
        return {"status": status}
    if status == "pending" and user.get("requested") and now - parse_iso(user["requested"]) < RENOTIFY_AFTER:
        return {"status": "pending"}
    nonce = secrets.token_urlsafe(9)
    store.set_status(email, "pending", nonce)
    await access.notify_request(DATA_DIR, email, nonce)
    return {"status": "pending"}


def clean_name(raw) -> str:
    text = "".join(c for c in str(raw or "") if c.isprintable())
    return " ".join(text.split())[:24]


def people() -> dict[str, dict]:
    """Everyone approved: email -> {name friends see, favorites}. Emails never leave the server."""
    found = social.friends(store.users(), access.ADMIN)
    if access.ADMIN and access.ADMIN not in found:
        found[access.ADMIN] = {"name": social.display_name(access.ADMIN, None), "favorites": []}
    return found


def friend_names() -> dict[str, str]:
    return {e: p["name"] for e, p in people().items()}


@app.put("/api/settings")
async def save_settings(request: Request):
    body = await request.json()
    clean = {
        "favorites": [t for t in body.get("favorites") or [] if t in teams.ALL and teams.league_of(t) != wjc.LEAGUE][:60],
        "local": [t for t in body.get("local") or [] if t in teams.TEAMS][:8],  # blackouts are an NHL thing
        "country": "CA" if body.get("country") == "CA" else "US",  # where-to-watch rules and services
        "services": [s for s in body.get("services") or [] if s in watch.services()],
        "notify": alerts.prefs(body),
        "seen_changes": str(body.get("seen_changes") or "")[:120],  # newest What's new entry this person has seen
        "spoilers": spoilers.clean(body.get("spoilers"), teams.ALL),
        "nickname": clean_name(body.get("nickname")),  # what friends see in Pick'em; empty = the email's first part
        "hand": "left" if body.get("hand") == "left" else "right",  # which side game buttons sit on touch screens
        "odds": body.get("odds") is not False,  # favourites and expected goals on games (Settings > Display); on by default
        "dock": body.get("dock") is not False,  # the live dock (Settings > Display); on unless turned off
        "animations": body.get("animations") is not False,  # page transitions (Settings > Display); on unless turned off
        "marks": "badges" if body.get("marks") == "badges" else "logos",  # team marks: logos (default) or coloured badges
        "photos": body.get("photos") is not False,  # player photos (Settings > Display); on unless turned off
        "welcomed": bool(body.get("welcomed")),  # has seen first-run setup (web/welcome.js)
        "accent": body["accent"] if body.get("accent") == "none" or body.get("accent") in teams.ALL else "",  # team colours: "" = follow the league switch
    }
    if "services" not in body:
        del clean["services"]   # never answered isn't the same as having none: cards don't call a game "not in your services"
    store.save_settings(request.state.email, clean)
    return clean


# ---- notifications -------------------------------------------------------------------------
@app.get("/api/push")
def push_info(request: Request):
    return {"key": pusher.public_key, "devices": len(store.pushes(request.state.email))}


@app.post("/api/push/subscribe")
async def push_subscribe(request: Request):
    body = await request.json()
    sub = body.get("subscription") or {}
    if not str(sub.get("endpoint", "")).startswith("https://") or not (sub.get("keys") or {}).get("p256dh"):
        raise HTTPException(400)
    store.add_push(request.state.email, sub, request.headers.get("user-agent"))
    return {"ok": True}


@app.post("/api/push/unsubscribe")
async def push_unsubscribe(request: Request):
    body = await request.json()
    store.remove_push(str(body.get("endpoint") or ""), request.state.email)
    return {"ok": True}


@app.post("/api/push/test")
async def push_test(request: Request):
    subs = store.pushes(request.state.email)
    n = await feed.alerts.send(subs, {"title": "Shots on Goal", "body": "Notifications work on this device.",
                                      "url": f"{access.BASE_URL}/#/settings", "tag": "test"})
    return {"sent": n, "devices": len(subs)}


@app.post("/api/views")
async def page_views(request: Request):
    """A phone's batch of page views ({views: {route: count}}). The owner's own views aren't counted."""
    if access.is_admin(request.state.email):
        return Response(status_code=204)
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(400, "bad JSON")
    views = body.get("views") if isinstance(body, dict) else None
    if isinstance(views, dict):
        await asyncio.to_thread(usage.add, views, request.state.email)   # a SQLite write: off the event loop
    return Response(status_code=204)


@app.post("/api/report")
async def report(request: Request):
    """'Wrong channel?' on a game page: saved for /admin and pushed to the owner."""
    body = await request.json()
    try:
        gid = int(body.get("game_id"))
    except (TypeError, ValueError):
        raise HTTPException(400)
    detail = await _upstream(feed.game(gid))
    g = dict(detail["game"])
    s = _settings(request)
    w = watch.watch_for(g, s["local"], s.get("services"), s.get("country"))
    game = f"{g['away']['abbr']} at {g['home']['abbr']}, {g['date']}"
    shown = f"{w.get('app') or 'nothing'} ({w.get('why')})"
    note = str(body.get("note") or "").strip()[:300]
    store.add_report(request.state.email, gid, game, shown, note)
    await access.notify("Shots on Goal: wrong channel?", f"{game}: showed {shown}. {request.state.email}: {note or '(no note)'}",
                        tags="tv", click=f"{access.BASE_URL}/#/admin")
    return {"ok": True}


@app.post("/act/{token}")
async def act(token: str):
    """Approve/Deny buttons in the ntfy push. Single-use: the nonce dies with the first decision.
    ntfy shows nothing when a button works, so a short confirmation push follows."""
    link = access.verify(DATA_DIR, token)
    if not link or link["action"] not in ("approve", "deny"):
        return PlainTextResponse("This link is invalid or has expired.", status_code=410)
    email, status = link["email"], "approved" if link["action"] == "approve" else "denied"
    user = store.user(email)
    if user and user["status"] == status and not user["nonce"]:
        return PlainTextResponse(f"{email} was already {status}.")  # a second tap on the same button
    if not user or user["status"] != "pending" or user["nonce"] != link["nonce"]:
        return PlainTextResponse("Already handled.", status_code=409)
    store.set_status(email, status)
    await access.notify(f"{email} {status}",
                        "They're in. Their next page load shows the site." if status == "approved"
                        else "They'll see a no-access page.", tags="white_check_mark" if status == "approved" else "x")
    return PlainTextResponse(f"{email}: {status}.")


@app.get("/invite/{code}")
async def invite(code: str, request: Request):
    email = request.state.email
    if not email:
        raise HTTPException(401)
    user = request.state.user
    if user and user["status"] == "approved":
        return RedirectResponse("/")
    inv = store.invite(code)
    # A group link mustn't undo a decision about this person; a link made for them alone still can.
    shut_out = user and user["status"] in ("denied", "revoked") and inv and inv["max_uses"] > 1
    if shut_out or not store.use_invite(code, email):
        return HTMLResponse("<p>This invite link is used up or doesn't exist. "
                            "<a href='/'>Request access instead</a>.</p>", status_code=410)
    store.set_status(email, "approved")
    joined = f" ({len(inv['uses']) + 1} of {inv['max_uses']})" if inv["max_uses"] > 1 else ""
    note = f" \"{inv['note']}\"" if inv["note"] else ""
    await access.notify("Shots on Goal: invite used", f"{email} joined with the invite link{note}{joined}.", tags="tada")
    return RedirectResponse("/")


# ---- admin ----------------------------------------------------------------------------
@app.get("/api/admin")
def admin_overview(request: Request):
    base = access.BASE_URL
    return {"users": [{k: u[k] for k in ("email", "status", "requested", "decided")} for u in store.users()],
            "invites": [{**i, "link": f"{base}/invite/{i['code']}"} for i in store.invites()],
            "sources": store.runs(), "insiders": store.insiders({"nhl": wire.DEFAULT_INSIDERS, "pwhl": wire.PWHL_INSIDERS}), "reports": store.reports(), "usage": usage.summary()}


@app.get("/api/admin/usage")
def admin_usage(since: str | None = None):
    """Raw page-view counts per day and page (the monthly idea session reads these)."""
    if since and not DATE.match(since):
        raise HTTPException(400, "since must be YYYY-MM-DD")
    return {"days": usage.days(since), "keep_days": usage.KEEP_DAYS}


@app.post("/api/admin/reports/{rid}/resolve")
def admin_resolve_report(rid: int):
    store.resolve_report(rid)
    return {"ok": True}


HANDLE = re.compile(r"^[a-z0-9][a-z0-9.-]{2,252}$")


@app.post("/api/admin/insiders")
async def admin_add_insider(request: Request):
    body = await request.json()
    handle = (body.get("handle") or "").strip().lower().lstrip("@")
    handle = re.sub(r"^https?://bsky\.app/profile/", "", handle).split("/")[0]
    if "." not in handle:
        handle += ".bsky.social"  # "russohockey" -> russohockey.bsky.social
    if not HANDLE.match(handle):
        raise HTTPException(400, "That doesn't look like a Bluesky handle.")
    profile = await wire.check_handle(handle)
    if not profile:
        raise HTTPException(404, f"Bluesky doesn't know {handle}.")
    store.add_insider(profile["handle"], (body.get("label") or "").strip()[:60] or profile["name"],
                      "pwhl" if body.get("league") == "pwhl" else "nhl")
    return profile


@app.delete("/api/admin/insiders/{handle}")
def admin_remove_insider(handle: str):
    store.remove_insider(handle)
    return {"ok": True}


@app.post("/api/admin/users")
async def admin_set_user(request: Request):
    body = await request.json()
    email, status = (body.get("email") or "").strip().lower(), body.get("status")
    if not email or status not in ("approved", "denied", "revoked"):
        raise HTTPException(400)
    if access.is_admin(email):
        raise HTTPException(400, "can't change the owner")
    store.set_status(email, status)
    return {"ok": True}


@app.post("/api/admin/invites")
async def admin_new_invite(request: Request):
    body = await request.json()
    code = secrets.token_urlsafe(12)
    try:
        uses = min(max(int(body.get("uses") or 1), 1), 50)
    except (TypeError, ValueError):
        raise HTTPException(400, "uses must be a number")
    store.add_invite(code, (body.get("note") or "")[:80] or None, uses)
    return {"code": code, "link": f"{access.BASE_URL}/invite/{code}"}


@app.delete("/api/admin/invites/{code}")
def admin_delete_invite(code: str):
    store.delete_invite(code)
    return {"ok": True}


# ---- hockey ----------------------------------------------------------------------------
# A PWHL game in Canada with no Canadian channel listed.
PWHL_WATCH = {"network": None, "app": "PWHL listings", "why": "Streams and TV vary by game",
              "service": None, "have": None, "url": pwhl.WHERE_TO_WATCH,
              "links": [{"name": "Where to watch (PWHL)", "url": pwhl.WHERE_TO_WATCH}]}


def _with_watch(games: list[dict], s: dict) -> list[dict]:
    have = s.get("services") if "services" in s else None
    for g in games:
        if g.get("league") == "pwhl":
            g["watch"] = watch.pwhl(pwhl.listed(store, g["id"]), have, s.get("country")) or dict(PWHL_WATCH)
            continue
        if g.get("league") in ncaa.LEAGUES:
            g["watch"] = watch.college(g, have, s.get("country"))
            continue
        g["watch"] = watch.watch_for(g, s["local"], have, s.get("country"))
        if have is None:
            g["watch"]["have"] = None  # services not set yet: don't claim they're missing
    return games


# A source we read from (NHL, ESPN, HockeyTech) failing is 424, never 502: the phone reads 502/503/504 as "the
# server is down" (PI_DOWN in web/app.js) and jumps to the offline page, which made one blocked feed look like an outage.
UPSTREAM_DOWN = 424


async def _upstream(coro):
    try:
        return await coro
    except Exception as exc:
        raise HTTPException(UPSTREAM_DOWN, f"That data is unavailable right now ({type(exc).__name__}). Try again in a minute.")


_cleaned = {"at": datetime.min.replace(tzinfo=timezone.utc)}


def _with_watchers(games: list[dict], request: Request) -> list[dict]:
    now = datetime.now(timezone.utc)
    if now - _cleaned["at"] > timedelta(hours=1):
        social.cleanup(feed.opening_day())
        _cleaned["at"] = now
    found = social.watchers(games, request.state.email, people())
    for g in games:
        g["watching"] = found.get(f"{social.league(g)}:{g['id']}", [])
    return games


@app.get("/api/games")
async def games(request: Request, date: str | None = None, league: str = "nhl"):
    if date and not DATE.match(date):
        raise HTTPException(400)
    if league == wjc.LEAGUE:
        return await feed.wjc_day(date or feed.opening_day())
    if league == "pwhl" or league in ncaa.LEAGUES:
        day = await _upstream(feed.pwhl_day(date) if league == "pwhl" else feed.ncaa_day(league, date))
        return {**day, "games": _with_watchers(_with_watch([dict(g) for g in day["games"]], _settings(request)), request)}
    # No date = today in Eastern time (last night's games until 6 am); see feed.slate_date.
    target = date or feed.opening_day()
    day = await _upstream(feed.today_page() if target == feed.today else feed.day(target))
    out = {**day, "games": odds.attach(_with_watchers(_with_watch(feed.with_events([dict(g) for g in day["games"]]), _settings(request)), request))}
    feed.with_live_fights(out["games"])
    if not out["games"] and (note := _break_note(target)):
        out["break"] = note
    return out


@app.get("/api/games/slates")
async def game_slates(request: Request, leagues: str, date: str | None = None):
    selected = leagues.split(",")
    if (not selected or len(selected) != len(set(selected))
            or set(selected) - set(LEAGUES) or (date and not DATE.fullmatch(date))):
        raise HTTPException(400)
    target = date or feed.opening_day()

    async def slate(league):
        try:
            return await games(request, target, league)
        except HTTPException as error:
            if error.status_code != UPSTREAM_DOWN:
                raise
            return {"date": target, "games": [], "unavailable": True}

    return await asyncio.gather(*(slate(league) for league in selected))


_breaks: dict[str, tuple[float, dict | None]] = {}   # day -> (worked out at, note): reading 32 schedules is ~70 ms
BREAK_TTL = 600


def _break_note(day: str) -> dict | None:
    """The Christmas break note for an NHL day with no games (sog/holiday.py), from saved data only. Only late December,
    and only once every team schedule is saved: before that an empty day may just be one we haven't read. Kept
    BREAK_TTL per day, so Tonight and Pick'em don't each read every schedule on every load over the holidays."""
    if day[5:7] != "12" or day[8:] < "15":
        return None
    hit = _breaks.get(day)
    if hit and time.monotonic() - hit[0] < BREAK_TTL:
        return hit[1]
    note = holiday.break_note(day, feed.season_games(), feed.wjc_games()) if feed.schedules_saved() == len(teams.TEAMS) else None
    _breaks[day] = (time.monotonic(), note)
    return note


LIVE_FIELDS = ("state", "raw_state", "period", "clock", "running", "intermission", "outcome", "situation")


def _freshen(g: dict) -> dict:
    """A game page can be a minute or two old; the scoreboard is refreshed every 10 seconds while games are on.
    Take the score, clock and state from whichever saved scoreboard has this game."""
    for key in ("score:now", f"score:{g.get('date')}"):
        hit = store.get(key)
        live = next((x for x in (hit["data"]["games"] if hit else []) if x["id"] == g["id"]), None)
        if live and live["state"] in ("live", "final"):
            g.update({k: live.get(k) for k in LIVE_FIELDS if k in live})
            for side in ("away", "home"):
                g[side] = {**g[side], "score": live[side].get("score"), "sog": live[side].get("sog", g[side].get("sog"))}
            return g
    return g


def _with_social(detail: dict, request: Request):
    data = {**detail, "social": social.for_game(request.state.email, detail["game"], people())}
    if data["social"]["passport"]:
        return JSONResponse(data, headers={"Cache-Control": "private, no-store"})
    return data


@app.get("/api/game/{game_id}")
async def game(game_id: int, request: Request):
    detail = await _upstream(feed.game(game_id))
    detail = {**detail, "game": feed.with_events([_freshen(dict(detail["game"]))])[0]}   # as on its card
    if wx := feed.weather_peek(detail["game"]):   # outdoor games only, within a week of puck drop
        detail["weather"] = wx
    _with_watch([detail["game"]], _settings(request))
    odds.attach([detail["game"]])
    if detail.get("preview"):
        detail = {**detail, "preview": _with_places(detail["preview"], detail["game"])}
    return _with_social(detail, request)


def _with_places(preview: dict, g: dict) -> dict:
    """Each team's place in its division, from the saved standings (never waits on the league)."""
    hit = store.get("standings")
    rows = {r["abbr"]: r for r in (hit["data"] if hit else [])}
    places = {side: {k: rows[g[side]["abbr"]].get(k) for k in ("div", "div_rank", "pts", "gp")}
              for side in ("away", "home") if g[side]["abbr"] in rows}
    return {**preview, "places": places}


@app.get("/api/pwhl/game/{game_id}")
async def pwhl_game(game_id: int, request: Request):
    detail = await _upstream(feed.pwhl_game(game_id))
    detail = {**detail, "game": dict(detail["game"], league="pwhl")}
    _with_watch([detail["game"]], _settings(request))
    return _with_social(detail, request)


@app.get("/api/college/{league}/game/{game_id}")
async def college_game(league: str, game_id: int, request: Request):
    if league not in ncaa.LEAGUES:
        raise HTTPException(404)
    detail = await _upstream(feed.ncaa_game(league, game_id))
    g = dict(detail["game"])
    # The game page's NHL shape, with what ESPN has for college: goals by period, no scorers, shots or players.
    n = max(len(g["away"].get("periods") or []), len(g["home"].get("periods") or []))
    per = lambda side, i: (g[side].get("periods") or [])[i] if i < len(g[side].get("periods") or []) else None
    linescore = [{"period": ncaa.period_label(i + 1), "away": per("away", i), "home": per("home", i)} for i in range(n)]
    if g["state"] == "final":
        g["highlights"] = feed.ncaa_highlight(league, g)
    detail = {**detail, "game": g, "linescore": linescore if g["state"] in ("live", "final") else [], "shots": [],
              "scoring": [], "penalties": [], "stars": [], "team_stats": [], "players": {}, "shotmap": [],
              "situation": None, "recap": None}
    _with_watch([detail["game"]], _settings(request))
    return _with_social(detail, request)


# ---- finished responses ------------------------------------------------------------------------
# The biggest shared answers (the Wire, standings) are turned into JSON and compressed once per change of the data,
# then sent as they are. Keyed by what they depend on; a handful of entries, so no eviction policy beyond a cap.
_ready: dict[tuple, tuple] = {}


def _finished(request: Request, key: tuple, version, build) -> Response:
    hit = _ready.get(key)
    if not hit or hit[0] != version:
        raw = json.dumps(build(), separators=(",", ":"), ensure_ascii=False).encode()
        hit = (version, raw, gzip.compress(raw, 6) if len(raw) > 1500 else None)
        if len(_ready) > 200:
            _ready.clear()
        _ready[key] = hit
    if hit[2] and "gzip" in request.headers.get("accept-encoding", ""):
        return Response(hit[2], media_type="application/json", headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"})
    return Response(hit[1], media_type="application/json")


@app.get("/api/standings")
async def standings(request: Request, league: str = "nhl"):
    league = league if league in LEAGUES and league != wjc.LEAGUE else "nhl"   # the tournament has no table here
    key = {"pwhl": "pwhl:standings", "nhl": "standings"}.get(league, f"{league}:standings")
    rows = await _upstream(_standings(league))
    meta = store.meta(key)
    return _finished(request, ("standings", key), meta[:2] if meta else None, lambda: rows)


def _standings(league: str):
    if league in ncaa.LEAGUES:
        return feed.ncaa_standings(league)
    return feed.pwhl_standings() if league == "pwhl" else feed.standings()


@app.get("/api/team/{abbr}")
async def team(abbr: str, request: Request):
    abbr = abbr.upper()
    if not ABBR.match(abbr) or abbr not in teams.ALL:
        raise HTTPException(404)
    data, items = await asyncio.gather(feed.any_team(abbr), feed.wire())
    sched = [dict(g) for g in data["schedule"] if g.get("type") in (2, 3)] or [dict(g) for g in data["schedule"]]
    # The page shows recent results and what's coming up: send those, not the whole season (or two, for the PWHL), which
    # the chart gets in a few bytes a game.
    ribbon = home.ribbon(abbr, sched, teams.league_of(abbr))
    done = [g for g in sched if g.get("state") == "final"]
    sched = done[-10:] + [g for g in sched if g.get("state") != "final"][:10]
    career = feed.careers(abbr) if teams.league_of(abbr) == "nhl" else None
    return {**data, "schedule": _with_watch(sched, _settings(request)), "ribbon": ribbon,
            "wire": [i for i in items if abbr in i["teams"]][:20],
            "milestones": home.near_milestones(career["players"]) if career else []}


# ---- players ----------------------------------------------------------------------------------
PID = re.compile(r"^\d{1,8}$")


async def _player(coro):
    try:
        return await coro
    except LookupError:
        raise HTTPException(404, "No such player")
    except Exception as exc:
        if getattr(getattr(exc, "response", None), "status_code", None) == 404:
            raise HTTPException(404, "No such player")
        raise HTTPException(UPSTREAM_DOWN, f"Player data unavailable right now ({type(exc).__name__})")


@app.get("/api/player/{pid}")
async def player(pid: str):
    if not PID.match(pid):
        raise HTTPException(404)
    data = await _player(feed.player(int(pid)))
    return {**data, "credit": moneypuck.CREDIT if data.get("advanced") else None}


@app.get("/api/pwhl/player/{pid}")
async def pwhl_player(pid: str):
    if not PID.match(pid):
        raise HTTPException(404)
    return {**await _player(feed.pwhl_player(int(pid))), "advanced": None}


@app.get("/api/leaders")
async def leaders(request: Request, league: str = "nhl"):
    league = "pwhl" if league == "pwhl" else "nhl"
    data = await _upstream(feed.leaders(league))
    meta = store.meta("pwhl:leaders" if league == "pwhl" else "leaders")
    return _finished(request, ("leaders", league), meta[:2] if meta else None, lambda: data)


@app.get("/api/search")
async def search_index(request: Request):
    """Every rostered player as [id, name, team, pos]: the phone searches it as you type, with no request per key."""
    rows = await _upstream(feed.search_index())
    meta = store.meta("search:index")
    return _finished(request, ("search",), meta[:2] if meta else None, lambda: {"players": rows})


# ---- images: photos and logos, shrunk and cached (sog/images.py) --------------------------------
IMG_CACHE = {"Cache-Control": "public, max-age=604800", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"}
IMG_MISS = Response(status_code=404, headers={"Cache-Control": "public, max-age=86400"})
PHOTO_NAME = re.compile(r"^(\d{1,8})-(\d+)\.webp$")


@app.get("/img/p/{league}/{team}/{name}")
async def player_photo(league: str, team: str, name: str):
    m = PHOTO_NAME.match(name)
    ok_team = team in (teams.TEAMS if league == "nhl" else teams.ALL if league == "pwhl" and team.startswith("PW-") else ())
    if not m or not ok_team or int(m[2]) not in SIZES:
        return IMG_MISS
    path = await images.photo(league, team, int(m[1]), int(m[2]))
    return FileResponse(path, media_type="image/webp", headers=IMG_CACHE) if path else IMG_MISS


_logos = {"mtime": None, "v": None, "building": None}
_college_logos = {"mtime": None, "v": None, "building": None}


def _sheet_url(name: str, file: str, state: dict, build) -> str | None:
    """/img/<name>?v=<content hash> once it's built (the phone keeps each version for good); None until then, and
    the first ask starts the build in the background, so the app opens with badges and never waits for logos."""
    path = DATA_DIR / "img" / file
    try:
        mtime = path.stat().st_mtime
    except FileNotFoundError:
        mtime = None
    if mtime is None or time.time() - mtime > images_mod.LOGO_TTL:
        if not state["building"] or state["building"].done():
            state["building"] = asyncio.get_running_loop().create_task(build())
    if mtime is None:
        return None
    if state["mtime"] != mtime:
        state.update(mtime=mtime, v=images_mod.css_version(path))
    return f"/img/{name}?v={state['v']}"


def logos_url() -> str | None:
    return _sheet_url("logos.css", images_mod.LOGOS_FILE, _logos, _build_logos)


def college_logos_url() -> str | None:
    return _sheet_url("college-logos.css", images_mod.COLLEGE_LOGOS_FILE, _college_logos, _build_college_logos)


async def _build_college_logos():
    try:  # Division I only: schools outside it (the odd exhibition opponent) keep their badge
        return await images_mod.college_logos_css(images, [k for k, t in teams.COLLEGE_INFO.items() if t["conf"]])
    except Exception:
        log.exception("college-logos.css build failed")


async def _build_logos():
    try:
        return await images_mod.logos_css(images, list(teams.TEAMS), {pwhl.key(c): t for c, t in PWHL_TEAM_IDS.items()})
    except Exception:
        log.exception("logos.css build failed")


@app.get("/img/logos.css")
async def logos_css():
    path = await _build_logos()
    if not path:
        return IMG_MISS
    return FileResponse(path, media_type="text/css", headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/img/college-logos.css")
async def college_logos_css():
    path = await _build_college_logos()
    if not path:
        return IMG_MISS
    return FileResponse(path, media_type="text/css", headers={"Cache-Control": "public, max-age=31536000, immutable"})


MONTH = re.compile(r"^20\d{2}-(0[1-9]|1[0-2])$")


@app.get("/api/month")
async def calendar_month(request: Request, month: str | None = None, leagues: str = "nhl"):
    """The Calendar page: a month of games from saved schedules. The league switch picks what's counted (NHL and/or
    PWHL; college isn't counted, hundreds of schools) and whose showcase games are marked; your teams' games are
    always on it, from every league."""
    if month and not MONTH.match(month):
        raise HTTPException(400)
    asked = leagues.split(",")
    lgs = [lg for lg in ("nhl", "pwhl") if lg in asked] or (["nhl"] if not any(lg in ncaa.LEAGUES for lg in asked) else [])
    today = feed.opening_day()
    favorites = [a for a in _settings(request)["favorites"] if a in teams.ALL]
    # Saved copies only (peeks), refreshed in the background: the Calendar never waits on a league.
    nhl = feed.season_games() if "nhl" in lgs or any(teams.league_of(a) == "nhl" for a in favorites) else []
    pwhl: list[dict] = []
    if "pwhl" in lgs or any(teams.league_of(a) == "pwhl" for a in favorites):
        saved = feed.pwhl_games_peek()
        if saved is None:
            log.info("calendar: no saved PWHL season yet (fetching in the background)")
            lgs = [lg for lg in lgs if lg != "pwhl"]   # don't label counts "PWHL" without its games
        pwhl = [dict(g, league="pwhl") for g in saved or []]
    shown = (nhl if "nhl" in lgs else []) + (pwhl if "pwhl" in lgs else [])
    own = (nhl if "nhl" not in lgs else []) + (pwhl if "pwhl" not in lgs else [])
    for abbr in [a for a in favorites if teams.league_of(a) in ncaa.LEAGUES]:   # their saved schedules, as on the team cards
        own += [dict(g, league=g.get("league") or ncaa.league_of(abbr)) for g in feed.ncaa_schedule_peek(abbr) or []]
    # Empty days mean "no games" (the Christmas break) only once every team's schedule is saved.
    full = "nhl" in lgs and feed.schedules_saved() == len(teams.TEAMS)
    return cal_month.build(month or today[:7], shown, favorites, today, lgs, own, full=full)


@app.get("/api/myteams")
async def my_teams(request: Request):
    """The "your team" cards on Tonight: one summary per favourite, from the cached schedules and standings."""
    s = _settings(request)
    picks = [a for a in s["favorites"] if a in teams.ALL]
    if not picks:
        return {"teams": []}
    today = feed.opening_day()

    async def one(abbr: str, rows: list[dict]) -> dict | None:
        lg = teams.league_of(abbr)
        try:
            schedule = await feed.team_schedule(abbr)  # schedule only: the card needs no roster or stats
        except Exception:
            return None
        sched = [dict(g) for g in schedule if g.get("type") in (2, 3)] or [dict(g) for g in schedule]
        card = home.team_summary(abbr, sched, rows, today, lg)
        career = feed.careers(abbr) if lg == "nhl" else None  # saved copy only: never waits on 25 player pages
        card["milestones"] = home.near_milestones(career["players"])[:1] if career else []
        if card["next"]:
            _with_watch([card["next"]], s)
        return card

    leagues = {teams.league_of(a) for a in picks}
    rows = dict(zip(leagues, await asyncio.gather(
        *[_standings(lg) for lg in leagues], return_exceptions=True)))
    rows = {lg: [] if isinstance(r, Exception) else r for lg, r in rows.items()}
    cards = await asyncio.gather(*[one(a, rows[teams.league_of(a)]) for a in picks])
    return {"date": today, "teams": [c for c in cards if c]}


@app.get("/api/live")
async def live_now(request: Request):
    """Your teams' games on now, for the dock. Asked for every 10 s while one is on: one request, whatever you follow."""
    picks = [a for a in _settings(request)["favorites"] if a in teams.ALL]
    leagues = [lg for lg in LEAGUES if any(teams.league_of(a) == lg for a in picks)]
    today = feed.opening_day()
    days = await asyncio.gather(*[_slate(lg, today) for lg in leagues], return_exceptions=True)
    return {"games": glance.live({lg: d for lg, d in zip(leagues, days) if not isinstance(d, Exception)}, picks)}


@app.get("/api/happened")
async def just_happened(request: Request, leagues: str = "nhl"):
    """This just happened, on Tonight: from saved copies only, for the leagues on show."""
    shown = [lg for lg in LEAGUES if lg in leagues.split(",")]
    today = feed.opening_day()

    async def games(lg: str) -> list[dict]:
        try:
            day = await _slate(lg, today)
            prev = await _slate(lg, day["prev"]) if day.get("prev") and day["prev"] >= _day_before(today) else {"games": []}
        except Exception:
            return []
        return [glance.brief(g, lg) for g in prev["games"] + day["games"]]

    def saved(g: dict) -> dict | None:   # NHL pages are the ones with clips and recaps
        hit = store.get(f"game:{g['id']}") if g["league"] == "nhl" else None
        return hit["data"] if hit else None

    found = await asyncio.gather(*[games(lg) for lg in shown])
    return {"tiles": glance.happened([g for lst in found for g in lst], _settings(request)["favorites"], saved)}


async def _slate(league: str, date: str) -> dict:
    if league == "pwhl":
        return await feed.pwhl_day(date)
    if league in ncaa.LEAGUES:
        return await feed.ncaa_day(league, date)
    if league == wjc.LEAGUE:
        return await feed.wjc_day(date)
    return await (feed.today_page() if date == feed.today else feed.day(date))


async def _game_from(body: dict, leagues: tuple = LEAGUES) -> dict:
    lg = body.get("league") if body.get("league") in leagues else "nhl"
    date, gid = str(body.get("date") or ""), body.get("id")
    if not DATE.match(date) or not isinstance(gid, int):
        raise HTTPException(400)
    day = await _upstream(_slate(lg, date))
    g = next((dict(x, league=lg) for x in day["games"] if x["id"] == gid), None)
    if not g:
        raise HTTPException(404, "That game isn't on the schedule.")
    return g


@app.post("/api/watching")
async def watching_save(request: Request):
    body = await request.json()
    g = await _game_from(body)
    social.set_watching(request.state.email, g, bool(body.get("on")))
    return {"ok": True}


@app.get("/api/passport")
async def passport(request: Request):
    return social.passport(request.state.email)


@app.post("/api/passport")
async def passport_save(request: Request):
    body = await request.json()
    if body.get("league") not in ("nhl", "pwhl", *ncaa.LEAGUES):
        raise HTTPException(400, "Unknown league.")
    if body.get("mode") == "":
        if not isinstance(body.get("id"), int) or isinstance(body["id"], bool):
            raise HTTPException(400)
        social.delete_passport(request.state.email, body["league"], body["id"])
        return {"ok": True}
    g = await _game_from(body)
    try:
        social.save_passport(request.state.email, g, body.get("mode"))
    except ValueError as exc:
        raise HTTPException(409, str(exc))
    return {"ok": True}


@app.post("/api/react")
async def react_save(request: Request):
    body = await request.json()
    g = await _game_from(body)
    try:
        social.react(request.state.email, g, str(body.get("event") or ""), body.get("emoji") or None)
    except ValueError as exc:
        raise HTTPException(409, str(exc))
    return {"ok": True}


@app.get("/api/hidden")
async def hidden_games(request: Request):
    """Games spoiler-free is hiding for this person right now (today's and the previous slate, both leagues), so
    Wire, League and team pages can cover what would give them away. One call instead of four from the page."""
    sp = _settings(request)["spoilers"]
    if not sp["teams"] and not sp["games"]:
        return {"games": []}
    today = feed.opening_day()
    found = []
    leagues = {teams.league_of(t) for t in _settings(request)["favorites"] + sp["teams"]} | {"nhl", "pwhl"}
    leagues |= {k.split(":")[0] for k in sp["games"]}
    for lg in [x for x in LEAGUES if x in leagues]:   # college slates only for people who follow college teams
        try:
            day = await _slate(lg, today)
            prev = await _slate(lg, day["prev"]) if day.get("prev") and day["prev"] >= _day_before(today) else {"games": []}
        except Exception:
            continue
        found += [dict(g, league=lg) for g in day["games"] + prev["games"] if spoilers.hidden(dict(g, league=lg), sp, today)]
    keep = ("id", "league", "date", "start", "state")
    return {"games": [{**{k: g.get(k) for k in keep}, "away": {"abbr": g["away"]["abbr"]}, "home": {"abbr": g["home"]["abbr"]}}
                      for g in found]}


def _day_before(day: str) -> str:
    return (datetime.fromisoformat(day) - timedelta(days=1)).date().isoformat()


CATCHUP_WAIT = 2.0   # seconds a Pick'em page waits for older days' results before answering without them


def _catch_up(today: str, shown: str, lgs: list[str]) -> list[asyncio.Task]:
    """Scores older picks still waiting for a result (last night's, the morning after). Each (league, day) is fetched
    once, in the background and side by side with the others, so one slow league can't hold up the page or pile up
    reloads behind it. Returns the catch-ups in flight."""
    for lg, d in picks.pending(today):
        if (d != shown or lg not in lgs) and d < today:
            async def score(lg=lg, d=d):
                picks.record_results([dict(g, league=lg) for g in (await _slate(lg, d))["games"]])
            feed.refresh_later(f"pickem:catchup:{lg}:{d}", score)
    return [t for k, t in feed.refreshing.items() if k.startswith("pickem:catchup:")]


@app.get("/api/pickem")
async def pickem(request: Request, date: str | None = None, leagues: str = "nhl"):
    if date and not DATE.match(date):
        raise HTTPException(400)
    lgs = [lg for lg in LEAGUES if lg in leagues.split(",")] or ["nhl"]
    today = feed.opening_day()
    date = date or today
    catchup = _catch_up(today, date, lgs)
    async def load_day(league):
        try:
            return await _upstream(_slate(league, date))
        except HTTPException as error:
            if error.status_code != UPSTREAM_DOWN:
                raise
            return {"games": [], "unavailable": True}

    days = await asyncio.gather(*(load_day(lg) for lg in lgs))
    games = odds.attach([dict(g, league=lg) for lg, d in zip(lgs, days) for g in d["games"]])
    picks.record_results(games)
    if catchup:
        await asyncio.wait(catchup, timeout=CATCHUP_WAIT)   # not done by then: the table catches up on the next load
    games.sort(key=lambda g: (g.get("start") or "", g["id"]))
    names = friend_names()
    me = request.state.email
    return {"date": date, "today": today,
            "unavailable": [lg for lg, day in zip(lgs, days) if day.get("unavailable")],
            "prev": max((d["prev"] for d in days if d.get("prev")), default=None),
            "next": min((d["next"] for d in days if d.get("next")), default=None),
            "games": picks.for_games(me, games, names),
            # One table per pool shown (the pros, college): they score differently, so they never mix.
            "boards": {p: picks.board(me, names, [lg for lg in lgs if lg in pl], today)
                       for p, pl in picks.POOLS.items() if any(lg in pl for lg in lgs)},
            "name": names.get(me, me.split("@")[0]),
            "break": _break_note(date) if "nhl" in lgs and not any(g.get("league", "nhl") == "nhl" for g in games) else None}


@app.get("/api/pickem/rivals")
def pickem_rivals(request: Request, leagues: str = "nhl"):
    """Rivalries per pool: head-to-head with each friend and the week's awards (picks.rivals). No stakes, just bragging rights."""
    lgs = [lg for lg in LEAGUES if lg in leagues.split(",")] or ["nhl"]
    names, today = friend_names(), feed.opening_day()
    # One per pool, like the Pick'em tables: the pools score differently, so they never mix.
    return {p: picks.rivals(request.state.email, names, [lg for lg in lgs if lg in pl], today)
            for p, pl in picks.POOLS.items() if any(lg in pl for lg in lgs)}


@app.post("/api/pickem/random")
async def pickem_random(request: Request):
    """"🎲 Pick for me": the page sends the games it shows (folded sections left out); the server checks each one is on
    that date's slate, then picks the ones this person hasn't."""
    body = await request.json()
    date = str(body.get("date") or "")
    wanted = {(str(x.get("league")), x.get("id")) for x in body.get("games") or [] if isinstance(x, dict)}
    lgs = [lg for lg in LEAGUES if any(w[0] == lg for w in wanted)]
    if not DATE.match(date) or not lgs:
        raise HTTPException(400)
    days = await asyncio.gather(*[_upstream(_slate(lg, date)) for lg in lgs])
    games = odds.attach([dict(g, league=lg) for lg, d in zip(lgs, days) for g in d["games"] if (lg, g["id"]) in wanted])
    return {"picked": picks.fill_random(request.state.email, games)}


@app.post("/api/pickem")
async def pickem_save(request: Request):
    body = await request.json()
    g = await _game_from(body)
    try:
        picks.set_pick(request.state.email, g, body.get("team") or None, bool(body.get("lock")))
    except ValueError as exc:
        raise HTTPException(409, str(exc))
    return {"ok": True}


WIRE_KINDS = {"move", "news", "insider"}


@app.get("/api/wire")
async def wire_feed(request: Request, kind: str | None = None, team: str | None = None, mine: bool = False,
                    league: str | None = None):
    items = await feed.wire()
    fav = frozenset(_settings(request)["favorites"]) if mine else frozenset()

    def build():
        out = items
        if league in ("nhl", "pwhl"):
            out = [i for i in out if i.get("league", "nhl") == league]
        if kind in WIRE_KINDS:
            out = [i for i in out if i["kind"] == kind]
        if team:
            out = [i for i in out if team.upper() in i["teams"]]
        if mine:
            out = [i for i in out if fav & set(i["teams"])]
        return out[:150]
    return _finished(request, ("wire", league, kind, (team or "").upper(), fav), feed._wire_memo[0] if feed._wire_memo else None, build)


# ---- calendar feeds ---------------------------------------------------------------------
@app.get("/api/calendar")
def calendar_link(request: Request):
    token = store.cal_token(request.state.email, lambda: secrets.token_urlsafe(24))
    return {"token": token, "base": access.BASE_URL}


@app.get("/cal/today.json")
def today_json():
    """What's on today for gamesinpints.com (public: /cal skips sign-in). Leagues, counts and times only."""
    # Our day's saved slate first: the NHL's own "now" can still be on yesterday until midday (2026-11-29 at 11 AM it
    # was, and today's two games, Canucks at Bruins among them, were missing from the landing page).
    hit = store.get(f"score:{feed.opening_day()}") or store.get("score:now")
    day = {**hit["data"], "games": feed.with_events([dict(g) for g in hit["data"].get("games") or []])} if hit else None
    pw = store.get("pwhl:games")
    return JSONResponse({"app": "Shots on Goal", "items": today.items(day, pwhl_games=pw["data"] if pw else None,
                                                                      wjc_games=feed.wjc_games())},
                        headers={"Cache-Control": "public, max-age=120"})


@app.get("/cal/{token}/{codes}.ics")
async def calendar(token: str, codes: str):
    """Calendar apps can't sign in to Cloudflare, so /cal skips Access and the per-person token guards it.
    Revoking someone kills their feed too."""
    user = store.user_by_cal_token(token)
    if not user or user["status"] != "approved":
        raise HTTPException(404)
    abbrs = [c for c in codes.upper().split("+") if c in teams.ALL][:8]
    if not abbrs:
        raise HTTPException(404)
    s = _user_settings(user, user["email"])
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    games, seen = [], set()
    for abbr in abbrs:
        for g in await feed.team_schedule(abbr):
            if g["id"] in seen or g.get("type") not in (2, 3) or (g.get("start") or "") < cutoff:
                continue
            seen.add(g["id"])
            games.append(dict(g))
    games.sort(key=lambda g: g.get("start") or "")
    _with_watch(games, s)
    title = "Hockey: " + ", ".join(teams.ALL[a][1] for a in abbrs)  # college: the school
    return Response(ics.build(games, access.BASE_URL, title), media_type="text/calendar; charset=utf-8",
                    headers={"Cache-Control": "max-age=900"})


@app.get("/api/changes")
def whats_new():
    # An entry dated ahead (Wrapped, written before it unlocks on Dec 24) stays hidden until its day.
    today = eastern_today()
    return [c for c in changes.load() if c["date"] <= today]


def change_summary(seen):
    entries = whats_new()
    cutoff = (datetime.fromisoformat(eastern_today()) - timedelta(days=7)).date().isoformat()
    index = next((i for i, c in enumerate(entries) if c["id"] == seen), None)
    fresh = entries[:index] if index is not None else [c for c in entries if c["date"] >= cutoff]
    lead = next((c for c in fresh if c["link"] != "#/new"), fresh[0] if fresh else None)
    return {"count": len(fresh), "latest": entries[0]["id"] if entries else None,
            "lead": {k: lead[k] for k in ("id", "title", "link")} if lead else None}


@app.get("/api/wrapped")
def wrapped_view(request: Request, year: int | None = None):
    """This person's Pick'em Wrapped. 404 until the year's unlocks (midnight Dec 24 Eastern)."""
    open_year = wrapped.wrap_year()
    year = year or open_year
    if not open_year or not year or year > open_year or year < wrapped.FIRST_YEAR:
        raise HTTPException(404, "Wrapped opens on December 24.")
    sp = _settings(request).get("spoilers") or {}
    return wrapped.build(request.state.email, friend_names(), year, spoiler_free=bool(sp.get("teams") or sp.get("games")))


@app.get("/healthz")
def healthz():
    return {"ok": True}


# ---- web app ----------------------------------------------------------------------------
def _asset_version() -> str:
    """Changes whenever any web file changes, so browsers and Cloudflare fetch fresh copies."""
    return hashlib.sha1("".join(f"{p.name}{p.stat().st_mtime_ns}" for p in sorted(WEB_DIR.rglob("*"))
                                if p.is_file()).encode()).hexdigest()[:10]


@app.get("/")
def index():
    v = _asset_version()
    page = (WEB_DIR / "index.html").read_text()
    page = page.replace('src="app.js"', f'src="app.js?v={v}"').replace('href="style.css"', f'href="style.css?v={v}"')
    return HTMLResponse(page, headers={"Cache-Control": "no-cache"})


app.mount("/", StaticFiles(directory=WEB_DIR), name="web")
