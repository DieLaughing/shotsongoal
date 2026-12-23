# Shots on Goal roadmap and handoff

Updated December 22, 2026. Faster Ice, Heat Check, Rivalries, My Hockey Channel, Hockey Passport and Pond are live.

## Latest release

- My Hockey Channel, Hockey Passport, Pond, a second Faster Ice pass and PWHL where-to-watch went live on December 22, 2026 (branch `channel-passport-pond`).
- Before launch: all 176 pytest tests, 62 browser checks and the slow-mobile performance budget passed (first visit 1311 ms, Channel revisit 161 ms).
- Rollback: git tag `pre-channel-merge` and production image `shotsongoal:pre-channel`. The only data change is an added `passport` table (and an index), which the previous image ignores.
- Next: feedback from live slates, then broadcasters for the World Juniors, a weekly guide and a Passport season recap.

## Previous release

- Rivalries went live on December 21, 2026 (branch `rivalries`), the same evening as Faster Ice and Heat Check. It also includes the Pick'em table fix for narrow phones.
- Before launch: all 169 pytest tests, 52 browser motion checks and the slow-mobile performance budget passed. Pick'em revisit about 163 ms with Rivalries loading beside it; the head-to-head query takes about 1 ms on real data.
- Rollback: git tag `pre-rivalries-merge` and production image `shotsongoal:pre-rivalries`. No data change (Rivalries only reads existing picks), so the previous image runs on today's data. Faster Ice and Heat Check's own rollback is still `pre-heatcheck-merge` / `shotsongoal:pre-heatcheck`.
- Candidates after it: rivalry alerts and the postseason bracket challenge.

## 1. Faster Ice — live

- Resolve one hockey day on the server and load selected leagues concurrently through `/api/games/slates`.
- Keep the full What's New history off the startup path. Send the unread summary with `/api/me`, then fetch the history on demand.
- Limit background prefetch while a game page is open or Data Saver is enabled.
- Keep Pick'em and Tonight usable when a single provider fails.
- Further opportunities: deduplicate overlapping live requests, refine adaptive prefetch, lazy-load less frequently used screens (settings, administration, Pick'em), examine incremental live updates and server-sent events if measurements justify it. Keep the existing cache, SQLite and speed budgets.

## 2. Heat Check — live

Tonight recommends one action-worthy live game within the selected leagues.

- Require a concrete action signal: late close game or overtime, high shot or goal pace, recent fights from warmed summaries, power plays, pulled goalies, or scoring runs and comebacks. A quiet early tie alone does not qualify. Favorites, friends and broadcast access help rank qualifying games.
- Display a concise reason and an existing game card with scores, status, broadcaster/availability, watching friends and game link.
- Exclude spoiler-hidden games, intermissions, pregame and final games.
- Uses existing scoreboard payloads and small in-memory fight summaries from already-fetched game pages, with no additional upstream fetches. Appears only when a qualifying game is live. The motion check exercises overtime ranking and spoiler exclusion.
- Future enhancements: more nuanced scoring momentum, playoff implications, optional tune-in alerts, a watchable-only preference and preview/testing during quiet slates.

Example: Boston 3 – Montreal 3, third period with 2:14 remaining, Boston came back from two down, available on NESN 360, three friends watching.

## 3. My Hockey Channel — live

A personalized hockey TV guide built around the existing where-to-watch and subscription logic.

- Filter to games I can watch and display overlapping start times on a timeline.
- Suggest a viewing schedule across NHL, PWHL and college.
- Show monthly subscription coverage and the additional games a service would unlock.
- Preserve honest unknowns when broadcast listings are incomplete.

## 4. Rivalries — live

Live since December 21, 2026: a Rivalries section under the Pick'em tables, following the same pool switch (head-to-head on split picks per friend and per pool, biggest rivalry, current run, last split), weekly awards (Upset king, Hottest streak, Perfect night, Lock star, Biggest collapse, falling back to the last week this season with results), the group split under each started pick, and an "if tonight ended now" table during live games. No stakes of any kind. The same branch lets Pick'em table names wrap on narrow phones so the lock column stays on screen. Not built yet: rivalry alerts and the postseason bracket.

Original goals:

Expand Pick'em's friendly competition features.

- Lifetime head-to-head records against each friend.
- Live projected standings if current scores hold.
- Reveal the group split after puck drop.
- Upset king and weekly awards, including hottest streak, perfect night and biggest collapse.
- Friendly rivalry alerts and a postseason bracket challenge.
- Keep the existing separate league pools, lock rules, spoiler protection and puck-drop deadlines intact.

## 5. Hockey Passport — live

An opt-in personal viewing history using watched games and friends' watching activity. Track games, teams, arenas, goals, overtime, comebacks, the favorite team's record when watching, and friends watched alongside. Use the existing Wrapped feature as inspiration for a shareable end-of-season card.

## What shipped on December 22

- Faster Ice: coalesce identical concurrent GET requests, invalidate pending copies on writes, stop prefetch when a game opens, and index the watching lookup.
- My Hockey Channel: a horizontal broadcast guide with service rows and overlapping program lanes, suggested viewing, daily watchability and service coverage, date navigation and Heat Check among available games. Weekly schedule and monthly subscription coverage remain future refinements.
- Hockey Passport: a private opt-in journal of completed games watched on TV or in person, with seasons, teams, venues, scoreboard totals, overtime and favorite-team record. Live watching integration, comeback tracking and shareable season recap remain future refinements.
- Pond: winter House Lights option with a snowy outdoor rink photo and a dark winter palette.
- Hold playoff features until nearer the playoffs. Speed and reliability remain the first priority.

## Additional ideas

- **While You Were Away** — a personalized catch-up since the last visit, including goals, results, highlights, playoff impact, Pick'em changes and relevant trades. Use deterministic templates and existing data.
- **Stream Delay Mode** — dropped from the active roadmap after owner feedback.
- Playoff rooting guide showing which other results help a favorite team's position.
- Game countdown home-screen widgets and intermission reminders.
- Shareable scorecards, compact busy-night scoreboard and large-screen living room mode.
- Favorite players with individual alerts, such as Pastrnak goals.
- Morning hockey digest and historical matchup cards.
- Offline schedule and broadcast information with visible freshness timestamps.

## Product direction

Prioritize the questions fans ask on game night: what's happening, what did I miss, what should I watch, where can I watch it, and what are my friends doing? Keep the personal hockey experience fast, spoiler-aware, inexpensive to run and consistent with the existing mobile design.
