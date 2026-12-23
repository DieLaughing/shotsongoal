# Shots on Goal: how it works

Self-hosted NHL + PWHL + college hockey hub for a person and their friends: scores, game pages with shot maps, standings, the Wire
(trades and news), alerts, calendar feeds, ticket links and US/Canada where-to-watch. Sibling app of Lights Out (racing).
These notes explain how every part works, where data comes from and the quirks of each source.

Operating rules shared with the sibling app (standards, speed budget, shared parts, ideas): docs/operating.md.
How the app moves (what animates, what must hold still, timings, rules for new UI): docs/motion.md, checked by
`.venv/bin/python tools/motioncheck.py` (PERF_CHROMIUM=/usr/bin/chromium locally; CI on every push).

## Shipping a feature (do this every time)
- Add an entry at the top of `sog/data/changes.yaml` (date, kind new|improved|fixed, title, text written for the
  people who use the app, link to try it). It feeds the What's new page (#/new), the dot on Settings and the home banner.
- `.venv/bin/python tools/changelog.py` rewrites CHANGELOG.md (a test fails if it's stale).
- `.venv/bin/python tools/release.py` creates/updates the day's GitHub Release (tag v<YYYY.MM.DD>) from the same
  entries; publishing a release builds the Docker image (.github/workflows/docker.yml).
- Tests: `.venv/bin/python -m pytest -q`. Fixtures in tests/fixtures are trimmed real responses from 2026-10-11.
- Speed budget: `.venv/bin/python tools/perfcheck.py` (needs `.venv/bin/pip install playwright` + a Chromium:
  `.venv/bin/playwright install chromium`, or PERF_CHROMIUM=/usr/bin/chromium). It runs tools/perf_server.py (the app
  with every league/news request answered from tests/fixtures), opens it in a phone-sized Chromium with 200 ms added
  per request, and checks first visit < 1.5 s, revisits < 300 ms, API p95 < 200 ms. CI runs it on every push and
  before every release image (blocks it; override: `tools/release.py --perf-override "why"`). Run it before staging.

## How it runs
- One container (Dockerfile), port 8788, all state in /data (SQLite, VAPID key, link secret). Settings come from env
  vars: see .env.example. compose.yaml runs the published image (+ optional cloudflared).
- `./deploy.sh` (maintainers) rsyncs the source to a server over SSH, builds there and restarts; settings in deploy.env.
- web/sw.js caches the shell and shows web/offline.html when the server can't be reached (Cloudflare 502/530).
- Source health (sog/health.py): every fetch reports to Health through Store.record_run. Sources are grouped by
  provider (college, the ESPN Wire feeds and over/unders are all "espn"); one is down after 3+ failures over 10 min
  with no success between (a 404 doesn't count), and one success clears it. Every /api answer carries `X-Down`
  (comma-separated providers); showDown() in web/app.js puts a bar under the menu bar saying what's missing, with a
  Tell us link. Going down and coming back each send the owner one ntfy push. A failing source answers 424 (never
  502/503/504, which the phone reads as "server down" and shows web/offline.html for), and Tonight draws a note in place
  of a league whose request failed instead of failing the page. Since 2026-12-02 ESPN refuses the server's address,
  so with SOG_ESPN_PROXY (socks5h://host:port) set, requests to ESPN's API hosts go through that relay (sog/net.py).
- Pages only read the saved copy (sog/feed.py); pollers refresh it on schedules. Live game pages refresh only while
  viewed. Feed.cached serves an expired copy younger than STALE_OK (1 day; game pages 1 min) at once and refreshes it in
  the background (refresh_later, one task per key); pages use today_page(), never poll_today(). Only a missing copy
  makes a request wait on the leagues. API requests over 0.5 s are logged ("slow request").
- SQLite: WAL + synchronous=NORMAL. While the poller runs, automatic checkpoints are off (manual_checkpoints) and
  each poll pass runs a PASSIVE checkpoint on its own connection in a thread (Store.checkpoint), so no request waits
  on a checkpoint. Connections (sog/db.py Store): every write goes through `store.tx()` on one write connection, one
  at a time (RLock; a tx() inside another joins it); reads use `store.read()`, each thread's own query_only connection.
  bugs, picks, odds and social take the Store in init() and do the same (usage and slow keep their own connection).
  Until 2026-12 everything shared one connection with a lock per module and unlocked reads: a read overlapping a write
  could fail or get a half-read row, and one module's rollback could undo another's pending saves (tests/test_db_threads.py
  hammers it). Each save commits on its own: in WAL + NORMAL a commit doesn't sync the disk, so batching saved
  nothing. The Wire merge is kept until a source's copy changes (Feed._wire_memo); /api/wire and /api/standings send
  finished gzipped bytes (_finished).
- Poller = two loops (Feed.loop): _scoreboard_loop (NHL score/now + yesterday/our day + PWHL, alerts; every LIVE_POLL
  while busy, nothing else in it; passes over SLOW_PASS logged) and _background_loop (fights, live game pages, Wire,
  warm-up, careers, standings, checkpoint). The NHL caches score/now ~19 s; live pages re-ask every LIVE_REFRESH (10 s).
- Warm-up (Feed.warm, every poll pass, a few loads each: 4 idle / 1 busy): today's and yesterday's non-live game
  pages, favourite PWHL teams, then every NHL team's schedule/roster/stats, favourites first. Live games: favourites'
  and viewed games every DETAIL_POLL (20 s), the rest every WARM_LIVE_POLL (90 s). /api/game takes score/clock/state
  from the 10-second scoreboard (_freshen), so a 2-minute-old game copy (GAME_STALE_OK) still shows the live score.
- Cold start preloads /api/me, including a small unread release summary. Opening What's new fetches the full history.
- Tonight requests /api/games/slates. The server resolves the hockey day once and loads the selected leagues concurrently. Heat Check ranks visible live games with action signals (shot and goal pace, fights in recent warmed NHL game details, special teams, late close scores, and scoring runs); a quiet early tie alone does not qualify. No extra upstream requests.
- Phone side: api() keeps GET_CACHE; fast(path, rerender, quiet) waits up to FRESH_WAIT (150 ms) for fresh data and
  draws once; only a slower answer draws the phone's copy (< 30 min) and re-renders once after any running animation
  if the data differs. A write drops only the copies it changes (WRITE_DROPS; settings per changed field,
  SETTING_DROPS); an unlisted write or field drops them all. tests/test_cache_drops.py checks every route/field is
  listed. prefetch() 2.5 s after start and every 90 s while visible outside game pages with Data Saver off keeps Pick'em, Wire, standings and favourite team pages under ~90 s old. Tonight's banner slot keeps its last HTML
  (BANNER) across re-renders so the page doesn't shift while it's re-checked. Check speed changes with tools/perfcheck.py (its slow relay adds 200 ms per request).
- Page speed rules: each page makes its requests in parallel (hiddenToday() is one /api/hidden call, skipped without
  spoiler settings); showLoading() only paints "Loading…" after 350 ms.

## Access
- Cloudflare Access signs people in (one-time PIN) and passes a signed JWT; sog/access.py verifies it against the
  team's certs (SOG_ACCESS_TEAM / _AUD). Anyone with an email gets that far; the app keeps its own approved list.
  The admin (SOG_ADMIN_EMAIL) is always approved.
- "Request access" pushes to ntfy (optional) with Approve/Deny = single-use signed links at /act (24 h). Invite links
  (/invite/<code>) approve whoever signs in with them, up to the link's max_uses (invite_use table; a group link
  can't re-admit someone denied or revoked; closing a used link sets max_uses to its use count). /admin lists people,
  invites, insiders and wrong-channel reports.
- Paths that must bypass Access: /act, /cal (per-person calendar token; stops working if revoked; also /cal/today.json, below), /icons,
  /manifest.webmanifest, /apple-touch-icon.png, /apple-touch-icon-precomposed.png.
- SOG_LOCAL_EMAIL (alias SOG_DEV_EMAIL) skips Cloudflare and treats every request as that person; SOG_NO_POLL=1 stops
  the pollers. Local runs and home-network installs only.

## Features
- Bug reports (#/report, footer link on every page, Settings > Your reports): sog/bugs.py files anonymous GitHub
  issues (labels from-app + bug|enhancement + needs-triage; @mentions broken; page/device/version table) with SOG_GITHUB_TOKEN
  (fine-grained, Issues read/write); bug_report table keeps who sent what; /api/bugs refreshes state + the
  owner's latest comment every 10 min. 5 a day per person. No token = GitHub's prefilled new-issue link.
- "Your team" cards (top of Tonight, default slate only): /api/myteams -> sog/home.py team_summary per favourite from
  the cached team schedule + standings (latest season only: a 60-day gap splits seasons; off-season = last season's
  place, no streak/week). Cards tinted with the team colour; live/final state comes from the slate. Kept 5 min client-side.
  Each card (heroCard) has the team's code huge and faint behind it (.ghost), a headline in words (heroTitle: lead /
  trail / tied, beat / fall to, "at"/"vs" before puck drop) and an always-dark scoreboard (heroBoard: your team left, its
  score in its colour when that's bright (--pop), a shots bar while live when the league gives shots, no scores at all
  for a spoiler-free game).
- Tonight's heading (dayHead): the day in a word ("Tonight.", "Tomorrow.", a weekday) in Arena, the date over it, a
  line of counts under it (games, live, final, or the first puck drop) and the day arrows.
- Game tiles (Tonight's slates, `.card.slate`): gameCard() draws the same markup for both looks; html[data-cards]
  (per device, localStorage `cards`, set before the first paint by index.html, Settings > Display) picks the CSS.
  Tiles (default): two to a row on a phone, auto-fill from 700 px, each painted in your team's colour or the home
  team's (--c, .light = dark ink) with its code behind. A one-word name of 12+ letters gets `.long` (smaller). List =
  the compact rows. Team pages keep the rows either way. Pick'em uses the same heading (dayHead with base/label/line).
  League's your-team tiles (yourTeamTiles) are team-colour cards with the place and record from /api/myteams when the
  phone has them, else points from the table.
- Spoiler-free: settings.spoilers {teams, games, seen} (game keys <league>:<id>: nhl, pwhl, ncaam, ncaaw), rules in sog/spoilers.py,
  mirrored by spoilerHidden() in web/app.js; /api/hidden lists them for pages. Started games from today/yesterday
  only. Hidden = no score on cards/hero, game page cover, Standings/team page covered when a hidden game is final, Wire items about it after puck drop
  blurred; alerts.py skips goal/final pushes (puck drop still sent).
- Pick'em (#/picks, sog/picks.py, pick table): one pick per person per game before its start (server checks the
  slate's state/start), one lock per date (doubles that pick's points if right, 0 if wrong, like any miss). Results are filled from final games in the
  slates GET /api/pickem loads. Up to 10 older pending (league, date)s are caught up by _catch_up(): one background task per pair (Feed.refresh_later, key pickem:catchup:<lg>:<date>), all side by side; the page waits at most CATCHUP_WAIT (2 s) for them, so a slow league never holds it up (on 2026-11-04 one-after-another catch-ups took a load to 10 s) and what's not done shows on the next load; underdog bonus: see Odds. Friends' picks only after puck drop; names =
  settings.nickname or the email's local part (friend_names(); emails never sent). Season = Jul-Jun, week = Mon-Sun.
  The table is covered while a spoiler-free game is hidden.
  The lock's symbol is a padlock (LOCK_ICON in web/app.js, LOCK in web/flick.js), and "lock" means only that: picks
  *close* at puck drop. Table columns add up: Pts = right picks + ⚡ upsets (1 more each) + lock bonus (`lock_pts`, what
  the lock added on top of the pick; `lock_w`/`lock_l` = locks right/wrong). The lock column only shows once someone in
  that table has played a lock, and a line under each table spells out the sum (World Juniors: medal-game doubles
  instead of upsets). A finished locked pick says what the lock did on its row ("2 for the upset × 2 = 4 points", or
  "missed: 0 points").
  Pools (picks.POOLS): the pros (NHL + PWHL) and college (ncaam + ncaaw) each have their own lock per date and their
  own table (/api/pickem returns `boards` {pro, college} for the pools shown; with both, a NHL & PWHL | College switch
  swaps the tables in place). Pick'em follows the league pill like Tonight: college games fold under their league
  heading (fold:picks:<pill>:<lg>), your teams first. No underdog bonus for college (no odds); a college tie settles
  every pick on it as wrong. Long school names on pick buttons show the ESPN code (pickName).
  Rivalries (GET /api/pickem/rivals, picks.rivals; rivalsBlock() in web/app.js), under the tables of the pool shown:
  head-to-head per friend on "splits" (settled games you both picked with different teams; every season; a college tie
  = a draw), biggest rivalry (most splits), the current run of splits, and the week's awards (picks.awards: upsets,
  best run, perfect nights, locks right, most wrong in a night; ties share; World Juniors medal doubles aren't upsets;
  a quiet week falls back to the last week this season with friends' results). One per pool, like the tables. People
  are told apart by picks.keys(): a number per person per response (nicknames can repeat, emails never leave). After
  puck drop each pick row shows the group split; during live games "If tonight ended now" (ifNow) adds picks on the
  team ahead (scored like finals) to this week's table, ties keeping the week table's order. No stakes, ever.
  Pick'em table names wrap below 480 px (th, td are nowrap app-wide for standings), so the lock column stays on screen.
  "🎲 Pick N for me" (POST /api/pickem/random, picks.fill_random): the page sends the unpicked, unstarted games in its
  open sections (a folded college league is left out); the server keeps those on that date's slate and picks each one
  this person hasn't, weighted by odds.attach's win % (coin flip without odds). Never touches a pick or a lock.
  Countdown: showClock() on the page, one 1-second timer that stops when its element is gone, redrawing as a game locks.
  Streaks: picks.runs() from settled picks in game order, per pool and season: current run, best run, perfect nights
  (PERFECT_MIN 3 picks, all right); board() returns `me` plus `streak` on each table row. They sit inside `tables()`,
  so a spoiler-free game hiding the table hides them too.
- First-run setup (web/welcome.js): approved people with no favourites who haven't `welcomed` get teams, home market
  and services, one screen each. Order matters: the first team in a league is the main one, a tray chip moves a team to the
  front. College teams stay in Settings (hundreds of schools). Saves once at the end; Settings > Your teams runs it again.
- Odds, for fun (sog/odds.py; Settings > Display > Show odds, on by default): the DraftKings moneyline comes free in the
  NHL score feed (oddsPartners, matched by name; nhl.parse_score -> g.odds) but vanishes at puck drop, so the
  scoreboard loop saves each pre-game line to game_odds (write on change; all rows kept in memory, pages never
  query). Expected goals = ESPN scoreboard overUnder, every ODDS_POLL (30 min) in the background loop. odds.attach
  adds favourite, vig-free win %, high (7+) / low (5.5-) scoring and, once final, upset. No sportsbook links or logos.
  Pick'em upset bonus: a right underdog pick is 2 pts, the lock doubles (4); pick.dog is set with the result, only for
  games from picks.UPSET_FROM (SOG_UPSET_FROM, default 2026-10-15) so older picks keep their points. PWHL has no odds.
- Pre-game matchup (game page, state pre only): nhl.parse_preview from the landing's `matchup` + right-rail
  (last10Record, teamSeasonStats with ranks, seasonSeries, gameInfo coaches/scratches); no extra requests.
  /api/game adds division places from the saved standings (_with_places). The NHL names no starting goalies
  pre-game, so the page lists each team's goalies this season. previewBlock() in web/app.js; apart() greys the away
  side of a bar when both team colours are near-identical.
  Saved game copies carry `shape` (feed.GAME_SHAPE): bump it whenever parse_detail gains fields a page needs, or
  pre-game copies saved before the deploy keep the old fields for up to 30 minutes (a never-expiring final forever).
- Friends on games (sog/social.py): watching + reaction tables. /api/games adds g.watching, game pages add d.social
  (watching, reactions per event key g:<period>-<time>-<scorer> / p:...-<player>, mine, rivals). Rival = a friend
  whose first favourite in that league is the other team; the final alert appends "Tell X." / "X will enjoy this one."
  Watching rows go a day after the game, reactions at the July 1 season rollover (cleanup hourly from /api/games).
- The arena (form as well as function, all from data the page already has):
  - Scoreboard digits: Big Shoulders Display ExtraBold, subset to digits and a few marks (1.8 KB) and inlined in
    style.css as the `Score` font: no request, no late swap. unicode-range lets letters in the same run fall through to
    the system font. Licence: web/fonts/BigShoulders-OFL.txt. To rebuild: `pyftsubset <font> --text="0123456789:–-.%"
    --flavor=woff2 --layout-features='tnum,lnum' --no-hinting --desubroutinize`, then base64 it into the @font-face.
  - Jumbotron: `.scorebug` is always dark, with --a/--h (team colours, apart() keeps them different) meeting on a
    slant. `.ministrip` stands in once it's scrolled off: watchBug() puts `bug-gone` on <body> (which a morph doesn't
    touch) from an IntersectionObserver; route() clears it.
  - Goal lamp: paint() compares every `[data-sc]` before and after a quiet morph; one that went up gets lamp() (roll
    plus a temporary `.lamp` that removes itself). Only quiet morphs, so opening a page never fires it, and spoiler-hidden
    scores have no `[data-sc]` at all. Tapping a number on the jumbotron lights it too.
  - Code that isn't needed for a first paint loads on demand, as ES modules with the page's `?v=` (V in app.js): web/replay.js on
    idle after a game page with 10+ shots, web/flick.js and web/whatif.js on tap. Each brings its own CSS, except
    Replay's, which the page needs to draw.
  - Goal clips: ▶ Watch opens web/clip.js, a theatre on <body> with the NHL's own Brightcove player in an iframe; the id
    is the end of the goal's highlightClipSharingUrl (no server change). gameUi.reel lists the game's clips for Next
    goal and for Replay's button. It's the league's player, ads included: never play the stream directly. Terms:
    embedding is for non-commercial use only and the NHL can turn it off at any time, so the theatre always links to the page on NHL.com too.
  - Recaps: nhl.parse_detail keeps right-rail `gameVideo` as d.video (recap, condensed) and gameUi.films lists them for
    finals, in the same theatre. They arrive after the horn; final copies re-fetch for 8 hours (_game_ttl), so they appear on their own.
  - Team and player pages: `.card.banner` (--c = the team's colour, same slant as the jumbotron, always dark), with one
    big number: points, poll place, or the jersey number.
  - Team colours: settings.accent = "" (your first favourite in the leagues on show), a team (always that one) or "none".
    applyAccent() runs on every league switch and favourites change, and writes CSS into <style id="team-accent">;
    the same CSS is kept in localStorage `accentCss`, and an inline script in index.html puts it back before the first paint.
    readableOn() shifts a colour's lightness until it has 3.2:1 on the page background, keeping the hue. --accent is the
    app's colour; --red is the goal light (live, losses, the rink's lines) and doesn't follow your team.
  - Replay: timeline() in app.js turns shots into one game clock (regulation 20 min, overtime 5 or longer in the
    playoffs, ending at an overtime goal or at the last shot while live); replayBar() draws it; the puck is the thumb of a
    plain range input, so touch and keyboard work for nothing. Dots carry `data-i` (index in d.shotmap); a move only
    touches the dots between the old and new spot. While gameUi.replaying, quiet redraws skip and the page catches up
    when the replay ends.
  - Flick your picks: an overlay on <body> (so refreshes can't touch it) over the same unpicked() list as 🎲. Saves go
    out in order through POST /api/pickem; closing waits for them before redrawing.
  - What if?: NHL only. project() in web/whatif.js applies the picked results to a copy of the standings rows and
    re-ranks them (division, conference, league, wild card); standingsBody() draws any list of rows, so the real table
    and the pretend one share a renderer. Ties go points, fewer games, regulation wins, wins, goal difference: close to
    the NHL's order, not exact. Nothing is saved; picks stay in memory across mode switches until Close.
- Calendar (#/calendar/<YYYY-MM>, /picks at the end when opened from Pick'em; GET /api/month, sog/calendar.py): a month
  grid, Sunday first (each day a size container: its contents scale with it, cqi; three rows: date + badge, the
  opponent's mark, vs/@ or W/L with the score where there's room; phones make the days taller than wide), reached from the calendar button beside the day arrows (dayHead) and the menu. Built from saved
  data only, never waiting on a league: Feed.season_games() (every NHL game in the saved team schedules, with events),
  Feed.pwhl_games_peek() and Feed.ncaa_schedule_peek() for college favourites (saved copies, refreshed in the
  background; with no PWHL copy yet the counts aren't labelled PWHL). The league pill picks what's counted
  (NHL and/or PWHL; college is never counted) and whose showcase games are marked; your teams' games are always on it
  from every league (calendar.build `own`). Two of your teams the same day: the day split on the jumbotron's slant
  (first-listed team top left, --c and --c2), both opponents' marks and "vs · @" / "W · L" on a dark chip; a third is "+1" (never more than two in a square).
  Following three or more teams adds a switch above the grid (.seg.cal-teams: All your teams | each team) that picks
  whose games paint the calendar, per device (localStorage `calTeam`), redrawn in place so the page holds still. Each day: game count (a bar along the bottom), your teams' games (the day painted in the team's
  colour, opponent's mark, W/L once final unless spoiler-free hides it) and showcase games (badge; night sky and snow
  as on cards). A showcase badge goes on your team's day only when your team is in that game, never another game's. Moments (calendar.MOMENTS, every season): the holiday roster freeze (Dec 20-27) and the World Juniors
  (Dec 26-Jan 5), plus the Christmas break read from the schedule as the run of NHL-free days around Dec 25 (Dec 23-25
  in 2026-27), only once all 32 team schedules are saved (Feed.schedules_saved; before that an empty day may just be
  unsaved). Months outside 2000-2099/01-12 get a 400. They're stripes under their days and listed under the grid with the month's showcase games. A day opens
  Tonight (or Pick'em) for that date. The month arrows are data-swaps (in-page: the page holds still, checked by
  tools/motioncheck.py). The endpoint is /api/month because /api/calendar is the calendar-feed link.
- Showcase games (Winter Classic, Heritage Classic, Stadium Series, Global Series): nhl.parse_event reads the NHL's
  `specialEvent` into g.event {name, kind outdoor|stadium|global|event, city}; a name that isn't one of those kinds counts
  only at a neutral site, which leaves out marketing tags on ordinary home games (Original 6 Series). The scoreboard
  feed leaves specialEvent out, so /api/games adds it from the saved team schedules (Feed.with_events / Feed.events,
  rebuilt every EVENTS_EVERY 10 min, peeks only); the schedules don't name the city either, so each event game's
  landing is read once in the background and the city kept 30 days (`evcity:<id>`, "" when it names none, so it
  isn't asked again). Game pages get it from the landing (GAME_SHAPE 4) and from Feed.with_events as on their card. UI (app.js evRibbon/evClass, style.css "Showcase games"): a ribbon on cards (tiles show the
  name, the list adds the venue; a Global Series game reads "In <city>", since the NHL's name says nothing on its
  own, and EV_ABOUT explains global and stadium games on the game page and the Calendar), the event in the team card's kicker, and a band over the jumbotron (name; venue and
  city). Outdoor and stadium games trade the team colour for a night sky (.ev-sky); outdoor games get still snow
  (.ev-outdoor, three tiled flake sizes) and nothing moves. Weather at puck drop for outdoor games (sog/weather.py,
  Open-Meteo, free, no key): the city geocoded once (`geo:<city>`, 30 days), the forecast hour nearest puck drop (rounded) within
  7 days (`wx:<id>`, 1 h; a miss is kept an hour, an unknown city a day), read by Feed.weather_peek which never waits; °C for people in Canada, °F otherwise.
- The live dock (web/dock.js, loaded 1.2 s after start): your teams' games on now, a rounded strip fixed at the bottom of the screen (above the menu bar when that's at the bottom; it drops into the bar's place while the bar is tucked away), outside #view so no page draw touches it. It also hands the live games to the menu bar's second line (ctx.onLive). GET /api/live (sog/glance.py) is one request whatever you follow: every LIVE_S (10 s) while one is on, else every IDLE_S (90 s), none while the app is hidden or with no favourites. A game leaves the strip on its own game page, when spoiler-free hides it, and fades while its own card is on screen on Tonight. A final stays KEEP_FINAL (5 min), only if this visit saw it live. draw() rebuilds only when the games change, otherwise it writes numbers, so a swipe and the lamp survive. celebrate() is the one place that decides a goal happened (a first look only records, and coming back to the app counts as one), for the lamp and the horn. Settings > Display > Show the live dock (settings.dock, per person, on by default) hides the strip. It keeps polling only if this device has the horn on, since the horn listens through it; with both off, dock.js isn't even downloaded (syncDock()).
- Goal horn (web/horn.js, Settings > Display): per device, localStorage `horn`, off unless set. Three notes of Web Audio, no file, no league recording. Your teams' goals only, whichever page is open, with the dock showing or hidden. Phones only allow sound after a tap, so arm() waits for the next one, and a goal before that stays silent rather than going off at that tap.
- This just happened (Tonight, default slate only): GET /api/happened?leagues= (sog/glance.py) reads saved copies only: today's and yesterday's slates, plus the saved game pages of your teams' games for goals with a clip and recaps. Other teams' pages aren't read (each is a parse). Asked for alongside the page's other requests, so it never shifts the page in late. spoilerHidden() filters tiles on the phone. Tiles play through openClip(id, list). A mouse can't swipe the row, so over it the wheel moves it sideways (hapWheel). So the row can't trap the page, a wheel still scrolling the page (within PAGE_WHEEL_MS) passes through, and so does one at either end of the row. A notch is only ~50 px, so WHEEL_GAIN makes it about a tile, and hapGlide() eases there on a timer. The first wheel turn sets `row-wheel` on <body>, which turns snapping off: it would pull every step back, and media queries can't be trusted to tell a mouse from a finger.
- Season ribbon (team page): home.ribbon() sends the season in a few bytes a game as `ribbon` in /api/team (schedule stays last 10 + next 10), split on the same 60-day gap as the team card. ribbonBlock()/bindRibbon() in web/app.js: plain boxes, a transparent range input over them (the puck, keyboard and screen readers for free; `touch-action: pan-y` keeps the page scrolling), mouse hover moves it too. Wins and losses differ by side of the line first, colour second.
- Compare (#/compare/<a>/<b>, web/compare.js on demand): a side is a team key, p<id> (NHL player) or q<id> (PWHL). One side = the picker. Reuses the player and team pages' own requests, no new route. Series comes from `ribbon`. Skaters only against skaters, goalies against goalies. Covered like team pages when a hidden final would change the numbers. Search: "a vs b" (VS in web/app.js) makes a Compare link from each side's top match, teams before players.
- Game story (web/story.js on demand, final games with goals): an overlay on <body> over its own history step. beats = puck drop, every goal, end of each period, final; each carries the score and game time, and an IntersectionObserver on the snap-scrolled list applies them, so swiping back works the same. Spoiler-free: the cover offers it for a hidden final; `scroll-snap-stop: always` and one screen-high moment at a time, no scrollbar, no count; a clip's reel stops at the goal reached; "I've seen it" on the last moment marks the game. Needs d.scoring, so no college; the rink needs 10+ shots. rinkSvg() is shared with the game page's shot map.
- Headings: `Arena` is the same Big Shoulders as the digits, capitals and accented capitals only (4 KB, inlined next to `Score` in style.css), so h1, h2, `.group-title` and `.league-head` are uppercased by CSS and digits in them come from `Score`. To rebuild: `fonttools varLib.instancer "BigShouldersDisplay[wght].ttf" wght=800`, then `pyftsubset` the capitals as for `Score`, with `--layout-features=kern`, and keep the @font-face unicode-range matching the glyph list. A name in another script falls through to the system font.
- Layout (2026-10-13 tidy-up): tabs Tonight / Pick'em / Wire / League (#/league = standings + your-team tiles;
  #/standings and #/teams route there). Admin is a link in Settings. Tonight: team cards replace the "Your teams"
  list; one banner slot (get-app/alerts first, else What's new). Cards use cardWatch() (app + have it); the full
  watchLine (why, tickets) is on the game page. Game page: scoring, shot map, by period, stars, then "More stats".
- Milestones: the poller saves career totals (player/<id>/landing, 3 at a time) as career:<TEAM> for favourite NHL
  teams, ~daily, only for teams that haven't started playing today. Pages only peek (feed.careers). home.near_milestones
  -> one line on the team card, a list on team pages; alerts._milestone adds "🎉 Nth career goal" to goal alerts
  (saved total + this player's goals tonight; only when the copy was saved before puck drop).
- Momentum + shot quality: web/app.js momentumCard/xgOf from d.shotmap (no extra request). xG = logistic on distance
  and angle (~22% slot, ~1.5% blue line), labelled as the app's estimate.
- Fight alerts (notify.fights, opt-in): while busy, once a minute per live NHL game a fan wants them for, the poller
  reads gamecenter/<id>/landing penalties ("Fighting"); first look per game only records.
- Speed: GZip on responses; /api/team sends the last 10 results + next 10 games; non-live game pages refresh in the
  background (_game_stale_ok); Tonight warms the team cards' game pages after it renders.
- Page transitions (web/app.js route -> renderRoute, rise/slapshot; Settings > Display picks, per device in
  localStorage `motion`, default rise): Web Animations API. The old page goes at once; when a navigation's real
  content lands in #view (MutationObserver, not the Loading placeholder) either #view's blocks fade up 14 px one after
  another (rise: 340 ms each, 35 ms apart, first 8 staggered, h1 un-blurs) or the page flies in from
  the side (slapshot: +1 right: forward tabs in NAV_ORDER, game/team pages; -1 left: back), overshoots and snaps back
  (~280 ms). Both are from / like OpenUI's trip planner demo. Whole-pixel translate only: scale/skew made text re-render and jump when the animation ended.
  Same address re-shown and quiet refreshes never animate; off with settings.animations =
  false or prefers-reduced-motion. The tab highlight is one .tab-pill moved by movePill(): Web Animations "liquid" stretch (leading edge first,
  trailing edge follows, small overshoot, 380 ms); labels/icons cross-fade colour; the toast springs out from the middle.
  Every switch (.seg, .league) gets the same pill (placeSwitches; liquid() is shared). A MutationObserver that only
  reacts to changes touching a switch places pills once per frame (rAF): a page built in steps is measured once. Switches that redraw the page on tap are matched by their option labels: pointerdown notes the spot being
  left, and the redrawn switch's new pill slides from it (within 1.5 s).
  League's Standings | Leaders (data-swaps: two addresses that look like one switch) keep the scroll and page height
  and cross-fade (200 ms, no movement) instead of the page animation, which read as a bounce there.
- Card -> game morph (navigate() wraps hash changes in document.startViewTransition): between a list and a game page
  the tapped (or first on-screen) a.body / a.hero-top and the game page's .scorebug share view-transition-name
  "matchup" (inline, cleared on vt.finished), so the card grows into the scoreboard and back. route() runs inside the
  callback with `morphing` set (no Rise), capped at MORPH_WAIT 800 ms. Without the API, motion off or the card off
  screen, plain route(). Timings in style.css (::view-transition-*). Works in Chromium and Firefox 144+ (checked). placeSwitches only writes when something changed and drops
  its own mutation records (takeRecords): any class write, even removing an absent class, wakes the observer, and a
  switch with nothing picked once froze the page in an endless loop.
- Menu bar (web/index.html `.top` > `.navpill`, web/app.js startBar/openMenu/closeMenu): one floating pill, centred.
  On a phone: goal horn (the same per-device `horn` as Settings), the name with a second line (brandLine(): your
  team's score while they play, from the dock's /api/live via ctx.onLive, spoiler-free games left out; otherwise the
  league on show and the day; the line is also the league drop-down: the league in a faint pill with a chevron, and a tap
  anywhere on it opens #league-pop under the bar (over it when the bar is at the bottom), leaguePop(): a pick switches,
  a tap outside, Escape or scrolling closes it, arrow keys move; a sideways touch swipe on the line steps to the next (left) or previous (right) league, wrapping, while an up-or-down drag stays a scroll; same setting as the menu's switch), and the menu button (dot = unseen What's new). From 900 px the pill adds Tonight and
  Pick'em left of the name, League and Wire right of it (active one underlined) and Search. The menu (#menu) is the
  whole screen: the pages in Arena capitals with a line each, the league switch (.league, so it gets the switch
  pill; where people learned to change it) and House lights; #view, the footer and the dock go inert and the page can't scroll under it. A link (or a league:
  it redraws the page), the
  button or Escape closes it. Where the bar sits is per device (localStorage `navAt`, Settings > Display, top by
  default; html[data-nav]); at the bottom (phones only: from 900 px it's always on top) the menu reads upward from
  it, aligned to the hand picked in Settings on touch screens. Scrolling down adds .tucked (it slides off its own
  edge); any scroll up / top of page / new page / opening the menu brings it back. CSS vars --bar-top, --bar-bottom,
  --dock-h and --dock-at keep the page, toast and dock clear of it.
- House lights (the menu and Settings > Display, per device, localStorage `lights`): Auto (follows the phone, live),
  Day game, Dusk (light, dimmed), Night, Lights out (true black). html[data-scheme] (light|dark) and html[data-lights]
  are set by an inline script in index.html before the first paint, then by applyLights(); every dark rule in
  style.css, the saved team-colour CSS (accentCss, one rule per shade) and the logo sheets key off data-scheme, never
  prefers-color-scheme. It also sets both theme-color metas (the iPhone status bar strip = the page colour).
  On wide screens (900 px+) the same picker sits in the footer too (`.house-slot`, Halpin-style), except on Settings.
  Dim while my teams play (checkbox under the ruler, per device, localStorage `dimLive`, off by default): while one of your
  teams is live (the dock's /api/live via onLive, spoiler-free games left out) applyLights shows Lights out whatever
  was picked, with a 1.4 s view-transition fade (setDimmed) and a toast, and lifts at the final. The dock polls when
  this is on even with the dock and horn off. `dimNow` (timestamp, honoured 4 h) lets index.html paint a reload during
  a game dark. Choosing a House Lights setting manually pauses dimming for the current live slate, including reloads (`dimPause` timestamp and `dimPauseGames` game keys); automatic dimming resumes after those games end, even if the app was closed in between. Turning it on with nothing live previews it for 3 s.
- Menu lines (menuLines(), on opening the menu): Pick'em (left to pick + when the first locks), League (your first
  team's place, from /api/myteams) and Wire (items newer than `wireSeen`, set whenever the Wire is shown) are read from
  GET_CACHE copies that prefetch() keeps fresh, so the menu never makes a request; with no copy the plain text stays. Sub-pages start with backLink(fallback): history.back() when the
  page was reached inside the app (cameFromApp), else the fallback (games -> #/, teams -> #/league, others -> #/settings).
- Settings (web/app.js settingsView) save on every change (saveSettings: optimistic, queued PUTs of the whole settings
  object, toast). Team pickers group NHL teams by sog/teams.py DIVISIONS. Home market = one team (local is a list server-side).
- Phase 1: access, Tonight, Game, Standings, Teams, Settings, where-to-watch (service links; ESPN+ also links Hulu,
  where Disney+ bundle users watch ESPN+ games).
- Phase 2: the Wire (ESPN transactions + Story/HeadlineNews, Sportsnet RSS, Bluesky insiders editable in /admin),
  team News & moves, per-person calendar feeds at /cal/<token>/<TEAMS>.ics.
- Phase 3: web push (VAPID; alerts for favourites: puck drop, goals, finals, trades; per-person toggles), shot map +
  PP/goalie-pulled banners from play-by-play, written recap for finals, wrong-channel reports (ntfy + /admin list).
  Alerts record existing events the first time they see a league+date, so restarts never replay goals; yesterday's
  scoreboard is watched while a late game is still live.
- PWHL: sog/pwhl.py = HockeyTech client + parsers into the NHL shapes (key/client_code are the public ones thepwhl.com
  loads inline). Team keys are "PW-<code>" (BOS, MTL, SEA, VAN... exist in both leagues); team dicts carry `code` for
  display and `league`. One scorebar call (400 days back, 240 ahead) serves days, team schedules and alerts; game page
  = gamesummary + pxpverbose (shot x/y on a 600x300 rink, away attacking right: flipped so home shoots right).
  Standings: W = regulation_wins, OTW = non_reg_wins, OTL = non_reg_losses, L = losses (reg_losses/ot_losses don't add
  up). Before a season starts, standings, roster and stats use last season. Where to watch = the league's page only.
  Wire: THN women's RSS, The Ice Garden (only stories naming a PWHL nickname or "PWHL"), PWHL Bluesky list
  (insider.league column). UI: NHL | PWHL | NCAA | All ("both") pill in the header (per device, `?league=` in a URL sets it); Both =
  Tonight and Wire in separate sections, Standings/Teams get a one-league picker; PWHL mode uses Boston Fleet colours
  (#163F36 / #B3DFD7 dark). Every 6 h the app compares the league's team list (teamsbyseason) with teams.PWHL and
  pushes the admin via ntfy once per change (new nickname, rename, unknown team).
- College (NCAA men's + women's): sog/ncaa.py = ESPN site API (site.api.espn.com .../hockey/mens-college-hockey and
  womens-college-hockey) into the NHL shapes. Team keys "CM-<ESPN id>" / "CW-<ESPN id>" (ESPN ids are per school, so a
  school's two teams share an id and a logo). sog/data/college.json (teams.COLLEGE_INFO: code, school, full name,
  conference, colour) is built by tools/college_teams.py: ESPN has no college colours (each is the logo's main colour)
  and no women's conferences (WOMENS_CONF, recheck each season); a team the standings list under a different id than
  the team list (Minnesota State women) takes the standings id, which is the one games use. Rerun it each season.
  ESPN gives scores, clock, goals per period (`periods`), records, poll ranks (curatedRank, 99 = unranked; else the
  saved `<lg>:ranks` poll) and streams (`networks`), but NO scorers, shots, players or play-by-play: the game page is
  the scoreboard + by period + each team's last five, with a "Box score on ESPN" button (g.espn). The summary's
  `news` is the sport's latest stories, not the game's: not used. Days = scoreboard?dates=YYYYMMDD (`<lg>:day:<date>`,
  prev/next from the league calendar); game page = summary (`<lg>:game:<id>`) with state/score from the saved day;
  team page (Feed.ncaa_team) = teams/<id>/schedule + "This season" worked out from it (ncaa.season_summary: home,
  away, conference = both teams in the same conference since ESPN's conferenceCompetition flag is often empty, goals a
  game, last five) + arena (core API teams/<id> venue, 30 days) + poll move (`<lg>:poll` {rank, previous}) + a Roster
  tab (teams/<id>/roster: ~half the men's D-I teams, no women's; name/number/class from years/hometown/height, no
  stats exist) + a Highlights tab (news?team=<id>: Media items tagged with their event id, this season's games only).
  Tabs only show when ESPN has something. A final's game page gets "▶ Highlights" from either team's saved list
  (Feed.ncaa_highlight peeks and refreshes in the background, never waits); standings = overall records per conference sorted by
  win % (ESPN's college points are always 0; no conference standings). Ties stand (outcome "T"; records W-L-T, an OT
  loss is an L). The scoreboard loop polls each college league every COLLEGE_LIVE 15 s while busy, else COLLEGE_IDLE
  10 min; goal alerts come from the score (ncaa.goals: one key per team per goal, no scorer). Where to watch =
  watch.college + networks.yaml `college:` (no blackouts; the listed stream you have leads; B1G+/FloHockey/NCHC.tv are
  services with `college: true`, shown in Settings only to people who follow or show college). No odds, Wire,
  leaders or players for college (Pick'em: see Pick'em, its own pool). UI: NCAA = both college leagues; All = every league. Each college league
  on Tonight is a <details> whose summary IS the league heading ("NCAA Men's Hockey · 20 games · 1 of yours", chevron at
  the end): open by default under NCAA, shut under All (so the NHL isn't buried), and what you pick is kept per pill + league (localStorage fold:<pill>:<lg>);
  game pages' "last games" skip anything 60+ days old (ESPN fills in last season) and read team-first (ncaa.our_score); Standings and
  Leaders pick one league from those shown (pageLeague). College logos are their own sheet, /img/college-logos.css
  (Division I only, ~120 KB gz), loaded only by people who show or follow college; the team picker folds each
  college league by conference.
- World Juniors (sog/wjc.py; issue #8): the IIHF World Junior Championship from English Wikipedia's "<year> World
  Junior Ice Hockey Championships" article (ESPN doesn't carry it; the IIHF has no open data). Every Top Division game is
  an {{Ice hockey box}}: date, local time, team1/team2 ({{ihj|SWE}}), score with OT/GWS, arena. wjc.parse reads them
  (section headings give the round; Division I and below are left out), wjc.build turns them into the NHL game shape with
  team keys "WJ-<IIHF code>" (team1 = away, so cards list them in the article's order) and ids from the local start +
  an arena digit (no ids in the article). Times: the arena's city through the tz database (VENUE_TZ; Alberta is UTC-6
  all year from Nov 1, 2026, which the 2027 article's note also says), the note as fallback. Playoff boxes without teams
  are left out until filled. A score counts only when two reads in a row agree (wjc:seen:<year>), so a reverted vandal
  edit never settles picks. Feed.refresh_wjc reads the article every WJC_POLL (10 min) in the background loop while
  wjc.showing (Dec 19 - Jan 9); pages only read the saved copy (wjc:<year>) via Feed.wjc_games, which works out
  pre/live from the clock. "wjc" is in app.LEAGUES (/api/games, _slate, Pick'em); not standings, not favourites (the
  settings save drops WJ- keys). /api/me `wjc` {year, url, licence} while it shows: the phone's withWjc() adds it to
  Tonight and Pick'em whatever the league pill says, folded like a college league (open by default) with the CC BY-SA
  credit (wjcCredit), and first on its days (above the NHL list on Tonight and Pick'em; your team cards stay on top). Its Pick'em table tab only shows with games that day or results. Tiles open that day's Pick'em (no game page). Pick'em: its own pool (picks.POOLS["wjc"]) with its
  own lock and table; no odds; a right pick in a medal game (bronze, gold) counts double, stored as `dog`. Pick buttons
  show the IIHF code. The today feed adds one World Juniors line.
- Holidays (sog/holiday.py; issues #9, #10): the Christmas break = the run of NHL-free days around Dec 25 in the saved
  team schedules (holiday.christmas_break, like the Calendar's stripe; Dec 23-25 in 2026-27), only once all 32 are saved.
  An empty NHL day inside it gets `break` {from, to, back {date, n, first}, wjc {date, n, game}} on /api/games and
  /api/pickem (_break_note, late December only); the phone's breakCard() takes the empty day's place: when the NHL is back
  and the World Juniors opener (Canada's or the USA's game first), each a link. Roster freeze: 11:59 PM Dec 19 to
  12:01 AM Dec 28 Eastern (the league's rule); /api/me `freeze` {from, until} while it's on, and the Wire shows a note
  (NHL only). Alerts.on_freeze_end (called every background pass, a date check otherwise) sends one push, "The roster
  freeze is over", to people with trade alerts on and an NHL favourite, at 9 AM-9 PM on Dec 28 (never at midnight;
  sent-key freeze-end:<year>, marked before sending).
- Pick'em Wrapped (#/wrapped, GET /api/wrapped[?year=], sog/wrapped.py; issue #6): each person's year from their settled
  picks (record, points, best run and perfect nights via picks.runs, locks, upsets (not World Juniors, whose `dog` is the
  medal double), the wildest upset = the right underdog pick on the longest moneyline saved in game_odds, the team read
  best/worst (TEAM_MIN 3 picks), most picked, best night, place in each pool among friends). Opens by itself at midnight
  Dec 24 Eastern (wrap_year; 404 before; FIRST_YEAR 2026; SOG_WRAPPED_SHOW=1 opens it early on a staging copy) and stays
  in Settings until next year's. /api/me `wrapped` {year, banner}: Tonight's banner slot shows it Dec 24 - Jan 10 ahead of
  everything else (wrappedBanner, no waiting on the push check; dismissed or visited = localStorage wrappedSeen<year>),
  and the Christmas break card gets a row. Spoiler-free people: picks from today and yesterday left out. Alerts.on_wrapped
  sends one push at 9 AM-9 PM Dec 24 (sent-key wrapped:<year>) to people with a settled pick that year. The card is always
  dark, in your team's colour (first NHL/PWHL favourite, else the most-picked team), and every line says what it
  means ("right 12 of 14 times you backed them", "9 behind Mike"): it gets screenshotted and read cold. What's new: entries dated ahead stay hidden until their day
  (/api/changes filters by eastern_today; tools/release.py skips future days), so Wrapped's entry appears on Dec 24.
- Today feed for the landing page (GET /cal/today.json, sog/today.py, public: /cal skips Access): what's on today as up to
  a handful of short lines ({text, href, live}) that gamesinpints.com shows under its logo: showcase games by name, up to
  two live scores, the rest of the NHL slate as a count, the biggest national TV game still to come (market "N",
  ranked by today.BIG), and the PWHL. Leagues, teams and times only (Eastern, non-breaking "7 PM"); nothing about anyone
  who uses the app. Read from the saved scoreboard and PWHL copy, never the leagues. Cache-Control 120 s.
- Tickets: NHL games carry `tickets` = the feed's ticketsLink (Ticketmaster event); PWHL = the scorebar's TicketUrl,
  else the league's tickets page for upcoming games. Shown only before puck drop.

- Players (#/player/<id> NHL, #/pplayer/<id> PWHL): bio, this season, Games (form chart + game log), Career (totals,
  season by season with other leagues hidden behind a button, awards) and Advanced (NHL only, MoneyPuck). Every name
  in scoring, three stars, box scores, team leaders, rosters and milestones links here (parsers carry `pid`).
  Leaders (#/leaders, League tab: Standings | Leaders) and Search (#/search, header icon: players from every roster
  via /api/search, filtered on the phone; teams; the top team's next and last game). Search ignores accents,
  apostrophes and periods, knows fan nicknames (TEAM_ALIASES: habs, B's, bolts…) and, when fewer than 3 players match,
  takes names with a word within 1 letter (2 for 7+ letters) of what was typed (near()). Player pages and leaders follow
  spoiler-free like the team page and standings.
- sog/images.py: photos at /img/p/<league>/<team>/<id>-<96|192>.webp, downloaded once, shrunk with Pillow (80 KB
  headshot -> 2 KB), kept in /data/img (7 days, misses remembered 1 day), a week's Cache-Control; sw.js serves /img/
  cache-first from its own cache (600 entries). NHL photos use this season's mugs URL, else the landing `headshot`.
  Logos are ONE stylesheet, /img/logos.css?v=<hash> (from /api/me `logos` when marks=logos): `.mark.lg-<ABBR>` rules
  with 56 px WebP data URLs (~77 KB gz for all 44 teams, dark versions only where they differ). NHL logos come from
  ESPN's 500/500-dark PNGs (the NHL's SVGs are up to 35 KB each); until the sheet loads, marks stay badges. Dark
  versions apply under html[data-scheme="dark"] (House lights), so the files are logos-v2.css / college-logos-v2.css on
  disk (still served at /img/logos.css and /img/college-logos.css): a copy built with the old @media rule is ignored.
- Team page: header, next game as a full card, then Games (one line per game) | Players (roster merged with this
  season's stats, per group, best first; milestones on top) | News. The tab is remembered (localStorage teamTab).
- sog/moneypuck.py: MoneyPuck's season skaters/goalies CSVs (listed on moneypuck.com/data.htm; free for
  non-commercial use with credit, so the Advanced tab links MoneyPuck.com). Fetched every 6 h in the background; a
  player page only peeks at the saved copy (Feed.moneypuck_peek) and never waits on the 2 MB download.

## Wire notes
- NHL.com news RSS answers 403 even to a Chrome fingerprint: not used. ESPN previews/recaps/videos are filtered out.
- ESPN uses LA/NJ/SJ/TB/UTAH and its own team ids: mapped in sog/wire.py. Free-text posts are tagged by nickname,
  city (not New York) or "(ABBR)".

## NHL API notes
- api-web.nhle.com 307-redirects and 403s Python's default client: fetch with curl_cffi impersonate="chrome".
- tvBroadcasts: market H/A/N + countryCode. A US "N" listing with no US H/A = national exclusive.
  2026-27 survey: TNT/truTV/HBO MAX 59 exclusive, ESPN+/HULU/Disney+ 47, ESPN 36, ABC 16; NHLN never exclusive.
- Where-to-watch: settings.country US (default) or CA; each person picks their services (shown for their country:
  services() tags each with one) and the teams whose home market/region they live in (blackouts). Rules in
  sog/watch.py (US: watch_for; Canada: _canada, from the CA tvBroadcasts) + sog/data/networks.yaml (top = US,
  `canada:` = CA services/networks/out_of_market). Canada 2026-27: Sportsnet nationals never blacked out, SN+ =
  Monday Night Hockey (streaming only), Prime = Wednesday, TVA Sports = French national (a TVA-only game is out of
  market in English), TSN/RDS/SN regionals in-region only, everything else Sportsnet+ Premium; no CBC from 2026-27.
  Recheck both every October (issue #5 asked for Canada).
- Game page = landing + right-rail (linescore, shots, team stats) + boxscore.
- Player page = player/<id>/landing + player/<id>/game-log/now. Leaders = skater-stats-leaders/current and
  goalie-stats-leaders/current. PWHL players = HockeyTech view=player category=profile|seasonstats|gamebygame
  (gamebygame needs season_id); PWHL photos assets.leaguestat.com/pwhl/240x240/<id>.jpg.

## Conventions
- Team marks are logos by default (settings.marks, default "logos" via _user_settings) or coloured badges with the
  abbreviation; player photos are on by default (Settings > Display: marks logos|badges, photos on|off), loaded from the leagues' image servers through /img/ and
  never committed to the repo (trademarks, likenesses).

## Issues and docs

### Issue tracker

Issues live in this repo's GitHub Issues, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the default label names: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

One `GLOSSARY.md` and one `docs/adr/` at the repo root, created only when needed. See `docs/agents/domain.md`.

- My Hockey Channel (`#/channel`) uses the same slate request as Tonight, with service rows, 15-minute start slots and approximate three-hour program blocks, parallel lanes for overlapping broadcasts, sticky service labels, availability filters, and compact suggested viewing cards from favorites and action-qualified Heat Check, with the actual selection reasons; routine live games are not suggested solely for being live. Unknown listings remain visible separately. It requests no extra providers. It refreshes on the same test as Tonight (a game on, or one due within 30 minutes or late to start), so it keeps going past midnight. Once every game of a day is over it lists what was on, marked Final and never with a score. Its scroll is kept as a time of day, because a filter or a final horn moves the start of the ruler. A typed date waits for Enter or leaving the box; a picked one goes at once. Two checkboxes, both off until ticked and kept per device (localStorage `channel`): "My teams only" asks for every league you follow a team in, whatever the league switch says, and "World Juniors" (only while the tournament shows) adds its games, which have no broadcaster data, with the Wikipedia credit.
- PWHL where to watch (`watch.pwhl`, networks.yaml `pwhl`): the stats feed lists no channels, so `Feed.refresh_pwhl_tv` reads them every 6 hours from the data inside the league's schedule page (same game ids), in the background only. US: always free on YouTube and thepwhl.com, with ION, Scripps and the local channels named beside them, so a failed read only loses the TV names. Canada: the listed channel you have, English before French; nothing listed links the league's page. A channel missing from networks.yaml is logged and not shown.
- Hockey Passport (`#/passport`) is a private journal of explicitly logged final games. TV and in-person entries are stored per person in the additive `passport` table, independent of short-lived social watching rows. Scores come from the validated slate; spoiler-hidden results are omitted from display and result totals. No history is fetched on startup.
- Pond is a per-device winter House Lights option (December–February); it uses the same first-paint and dim-at-puck-drop behavior with a dark blue palette and an optimized outdoor rink photograph loaded only for Pond.
- Overlapping reads of one path share a download (`api()` in web/app.js), but only for its first 3 seconds: a connection can hang without failing when a phone changes networks, so after that whoever joined sends their own and takes the first answer. A write drops the saved copies it affects and marks reads under way as stale: they ask again, so an earlier answer never comes back.
