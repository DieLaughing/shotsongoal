# Shots on Goal roadmap and handoff

Updated December 21, 2026. Faster Ice and Heat Check are live; Rivalries comes next, after feedback from live slates.

## Latest release

- Faster Ice and Heat Check went live on December 21, 2026, at `893d37f` (`65b0b80`, `467d271`, `fe0e0e9` and this roadmap).
- Before launch: all 167 pytest tests, 52 browser motion checks and the slow-mobile performance budget passed again, and DEV served `/api/games/slates` for all five leagues during the evening slate without errors.
- Synthetic fixture measurements: cold open 1,247 ms (was 1,502 ms), Tonight revisit about 166 ms (was 314 ms) with 200 ms simulated latency and 1.6 Mbps bandwidth.
- Rollback: git tag `pre-heatcheck-merge` (`5f3f22a`) and production image `shotsongoal:pre-heatcheck`. No data change, so the previous image runs on today's data.
- Next: Rivalries, after the owner's feedback on Heat Check from live slates.

## 1. Faster Ice — live

- Resolve one hockey day on the server and load selected leagues concurrently through `/api/games/slates`.
- Keep the full What's New history off the startup path. Send the unread summary with `/api/me`, then fetch the history on demand.
- Limit background prefetch while a game page is open or Data Saver is enabled.
- Keep Pick'em and Tonight usable when a single provider fails.
- Further opportunities: deduplicate overlapping live requests, refine adaptive prefetch, lazy-load less frequently used screens (settings, administration, Pick'em), examine incremental live updates and server-sent events if measurements justify it. Keep the existing cache, SQLite and speed budgets.

## 2. Heat Check — live

Tonight recommends one exciting close live game within the selected leagues.

- Rank tied or one-goal games using period, time remaining, overtime or shootout, power plays, pulled goalies, recent scoring runs, comebacks, favorites, friends watching, and known broadcast access.
- Display a concise reason and an existing game card with scores, status, broadcaster/availability, watching friends and game link.
- Exclude spoiler-hidden games, intermissions, pregame and final games.
- Uses existing scoreboard payloads with no additional upstream fetches. Appears only when a qualifying game is live. The motion check exercises overtime ranking and spoiler exclusion.
- Future enhancements: more nuanced scoring momentum, playoff implications, optional tune-in alerts, a watchable-only preference and preview/testing during quiet slates.

Example: Boston 3 – Montreal 3, third period with 2:14 remaining, Boston came back from two down, available on NESN 360, three friends watching.

## 3. My Hockey Channel — future

A personalized hockey TV guide built around the existing where-to-watch and subscription logic.

- Filter to games I can watch and display overlapping start times on a timeline.
- Suggest a viewing schedule across NHL, PWHL and college.
- Show monthly subscription coverage and the additional games a service would unlock.
- Preserve honest unknowns when broadcast listings are incomplete.

## 4. Rivalries — prototype in DEV (branch `rivalries`)

On DEV since December 21, 2026, waiting for the owner's feedback: a Rivalries section under the Pick'em tables, following the same pool switch (head-to-head on split picks per friend and per pool, biggest rivalry, current run, last split), weekly awards (Upset king, Hottest streak, Perfect night, Lock star, Biggest collapse, falling back to the last week this season with results), the group split under each started pick, and an "if tonight ended now" table during live games. No stakes of any kind. The same branch lets Pick'em table names wrap on narrow phones so the lock column stays on screen. Not built yet: rivalry alerts and the postseason bracket.

Original goals:

Expand Pick'em's friendly competition features.

- Lifetime head-to-head records against each friend.
- Live projected standings if current scores hold.
- Reveal the group split after puck drop.
- Upset king and weekly awards, including hottest streak, perfect night and biggest collapse.
- Friendly rivalry alerts and a postseason bracket challenge.
- Keep the existing separate league pools, lock rules, spoiler protection and puck-drop deadlines intact.

## 5. Hockey Passport — future

An opt-in personal viewing history using watched games and friends' watching activity. Track games, teams, arenas, goals, overtime, comebacks, the favorite team's record when watching, and friends watched alongside. Use the existing Wrapped feature as inspiration for a shareable end-of-season card.

## Additional ideas

- **While You Were Away** — a personalized catch-up since the last visit, including goals, results, highlights, playoff impact, Pick'em changes and relevant trades. Use deterministic templates and existing data.
- **Stream Delay Mode** — selectable 15, 30, 60 or 90-second delay or custom offset, consistently applied to scores, horns, notifications, live dock and game events. Explore backend scheduling before implementing pushes.
- Playoff rooting guide showing which other results help a favorite team's position.
- Game countdown home-screen widgets and intermission reminders.
- Shareable scorecards, compact busy-night scoreboard and large-screen living room mode.
- Favorite players with individual alerts, such as Pastrnak goals.
- Morning hockey digest and historical matchup cards.
- Offline schedule and broadcast information with visible freshness timestamps.

## Product direction

Prioritize the questions fans ask on game night: what's happening, what did I miss, what should I watch, where can I watch it, and what are my friends doing? Keep the personal hockey experience fast, spoiler-aware, inexpensive to run and consistent with the existing mobile design.
