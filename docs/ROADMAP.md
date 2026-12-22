# Shots on Goal roadmap and handoff

Updated December 21, 2026. The owner approved testing Faster Ice and Heat Check together in DEV, then tackling Rivalries after seeing the results.

## Current release candidate

- Branch: `faster-ice-heat-check`, based on main at `5f3f22a`. DEV runs `fe0e0e9`.
- DEV: https://shotsongoaldev.gamesinpints.com/
- `65b0b80` implements Faster Ice and Heat Check. `467d271` improves the motion test. `fe0e0e9` keeps Pick'em usable during a league feed outage.
- All 167 pytest tests, 52 browser motion checks and the slow-mobile performance budget passed.
- Cold open 1,247 ms, Tonight revisit about 166 ms with 200 ms simulated latency and 1.6 Mbps bandwidth. Previous two-league baseline was 1,502 ms and 314 ms respectively. These are synthetic fixture measurements.
- DEV was missing the existing production ESPN routing setting (`SOG_ESPN_PROXY`). Restored the same setting in DEV only, restarted DEV, and verified successful men's and women's NCAA scoreboard requests. Never share the value in documentation or logs.
- Production stays on the original release until the owner explicitly approves launch. DEV can be evaluated during a live slate, or with local fixture data if hockey is quiet.
- The branch contains local commits, not yet pushed or merged to main.

## Launch handoff

When the owner approves launch, inspect the branch, current production revision and any commits that appeared since this handoff. Follow `docs/operating.md`, `docs/how-it-works.md` and the maintainer's local deployment notes. Run tests, performance and motion checks. Confirm DEV behavior, preserve a production rollback image, merge the approved changes to main, and deploy using the established production procedure. Check the deployed revision, health and the Tonight and Pick'em experience. Record the release and rollback details. The old DEV image was tagged `shotsongoal:dev-before-heat-check`.

## 1. Faster Ice — implemented in DEV

- Resolve one hockey day on the server and load selected leagues concurrently through `/api/games/slates`.
- Keep the full What's New history off the startup path. Send the unread summary with `/api/me`, then fetch the history on demand.
- Limit background prefetch while a game page is open or Data Saver is enabled.
- Keep Pick'em and Tonight usable when a single provider fails.
- Further opportunities: deduplicate overlapping live requests, refine adaptive prefetch, lazy-load less frequently used screens (settings, administration, Pick'em), examine incremental live updates and server-sent events if measurements justify it. Keep the existing cache, SQLite and speed budgets.

## 2. Heat Check — implemented in DEV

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

## 4. Rivalries — next after DEV feedback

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
