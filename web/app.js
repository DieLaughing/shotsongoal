// Shots on Goal web app. No build step: one module, hash routing, settings saved to your account.
const view = document.getElementById("view");

let ME = null;          // /api/me
let TEAMS = {};         // abbr -> {place, name, color, light}
let CHANGES = [];       // What's new entries, newest first (/api/changes)
let STANDINGS = {};     // per league: team names, records and divisions
// Which leagues the app shows: nhl | pwhl | ncaa (college, men's and women's) | both (the "All" pill). Per device.
let LEAGUE = (() => { try { return localStorage.getItem("league") || "nhl"; } catch { return "nhl"; } })();
const LEAGUE_NAME = { nhl: "NHL", pwhl: "PWHL", ncaam: "NCAA men", ncaaw: "NCAA women", wjc: "World Juniors" };
const LEAGUE_TITLE = { ...LEAGUE_NAME, ncaam: "NCAA Men's Hockey", ncaaw: "NCAA Women's Hockey" };   // Tonight's league headings
const COLLEGE = ["ncaam", "ncaaw"];
const isCollege = lg => COLLEGE.includes(lg);
const shownLeagues = () => ({ nhl: ["nhl"], pwhl: ["pwhl"], ncaa: COLLEGE, both: ["nhl", "pwhl", ...COLLEGE] }[LEAGUE] || ["nhl"]);
// World Juniors (sog/wjc.py): added to Tonight and Pick'em for everyone while the tournament shows (/api/me `wjc`),
// whatever the league pill says, folded under its own heading like a college league.
const WJC = "wjc";
const withWjc = list => ME?.wjc && !list.includes(WJC) ? [...list, WJC] : list;
const folded = lg => isCollege(lg) || lg === WJC;
// The Wire is NHL and PWHL only (no college news feed to tag): in college mode it shows both.
const proLeagues = () => { const l = shownLeagues().filter(x => !isCollege(x)); return l.length ? l : ["nhl", "pwhl"]; };
// Standings and Leaders show one league at a time; with several shown they remember their own pick.
function pageLeague() {
  const opts = shownLeagues();
  let l = null;
  try { l = localStorage.getItem("pageLeague"); } catch { /* fine */ }
  return opts.includes(l) ? l : opts[0];
}
function setLeague(l) {
  LEAGUE = l;
  try { localStorage.setItem("league", l); } catch { /* fine */ }
  applyLeague();
  route();
}
function applyLeague() {
  document.body.classList.toggle("league-pwhl", LEAGUE === "pwhl");
  if (typeof brandLine === "function" && document.getElementById("brand-line")) brandLine();
  document.querySelectorAll("[data-league]").forEach(b => b.classList.toggle("on", b.dataset.league === LEAGUE));
  applyLogos();
  applyAccent();
}
// Team colours: the app wears one of your teams'. Left alone it follows the league switch: your first favourite in the
// leagues on show, so the Bruins on NHL and the Fleet on PWHL; a league you follow nobody in keeps its own look.
// Settings > Display can pin one team, or turn it off. The result is saved as CSS, which index.html applies before the
// first paint, so the app never flashes the wrong colour on opening.
function accentTeam() {
  const pick = ME?.settings?.accent, fav = ME?.settings?.favorites || [];
  if (pick === "none") return null;
  if (fav.includes(pick) && TEAMS[pick]) return pick;
  return fav.find(a => shownLeagues().includes(leagueOf(a)) && TEAMS[a]) || null;
}
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lumOf = rgb => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const contrastOf = (x, y) => { const a = lumOf(x), b = lumOf(y); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
// A navy accent would vanish on the dark background and a gold one on the light: shift its lightness until it reads,
// keeping the hue (mixing with white instead turns every colour grey).
function hslOf([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
}
function rgbFrom([h, s, l]) {
  const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
function readableOn(hex, bg) {
  const page = rgbOf(bg), step = lumOf(page) < .5 ? .04 : -.04, hsl = hslOf(rgbOf(hex));
  let rgb = rgbOf(hex);
  for (let l = hsl[2]; contrastOf(rgb, page) < 3.2 && l >= 0 && l <= 1; l += step) rgb = rgbFrom([hsl[0], hsl[1], l]);
  return rgb;
}
function accentCss(hex) {
  const set = bg => { const rgb = readableOn(hex, bg); return `--accent:rgb(${rgb});--fav:rgb(${rgb});--on-accent:${contrastOf(rgb, [17, 17, 17]) > contrastOf(rgb, [255, 255, 255]) ? "#111" : "#fff"}`; };
  const at = (root, bg) => `${root} body,${root} body.league-pwhl{${set(bg)}}`;   // one rule per House lights shade
  return `body,body.league-pwhl{${set("#f5f6f8")}}${at(':root[data-lights="dusk"]', "#d5dae1")}${at(':root[data-scheme="dark"]', "#0e1116")}`
    + `${at(':root[data-lights="out"]', "#000000")}${at(':root[data-lights="pond"]', "#102638")}.league>.seg-pill{background:var(--accent)}.league button.on{color:var(--on-accent)}`;
}
function applyAccent() {
  const color = TEAMS[accentTeam()]?.color, css = /^#[0-9a-f]{6}$/i.test(color || "") ? accentCss(color) : "";
  document.getElementById("team-accent").textContent = css;
  try { localStorage.setItem("accentCss", css); } catch { /* fine */ }
}
const leagueOf = abbr => { const a = abbr || ""; return a.startsWith("PW-") ? "pwhl" : a.startsWith("CM-") ? "ncaam" : a.startsWith("CW-") ? "ncaaw" : a.startsWith("WJ-") ? WJC : "nhl"; };
// World Juniors games have no game page (Wikipedia has no box scores to build one from): a tap opens that day's Pick'em.
const gameHref = g => g.league === "pwhl" ? `#/pgame/${g.id}` : isCollege(g.league) ? `#/cgame/${g.league}/${g.id}` : g.league === WJC ? `#/picks/${g.date}` : `#/game/${g.id}`;
// Credit for the World Juniors schedule and scores (CC BY-SA), wherever they show.
const wjcCredit = () => ME?.wjc ? `<p class="help wjc-credit">Schedule and scores from <a href="${esc(ME.wjc.url)}" target="_blank" rel="noopener">Wikipedia</a> (<a href="${esc(ME.wjc.licence)}" target="_blank" rel="noopener">CC BY-SA</a>), settled once two reads agree.</p>` : "";
const gameApi = (league, id) => league === "pwhl" ? `/api/pwhl/game/${encodeURIComponent(id)}`
  : isCollege(league) ? `/api/college/${league}/game/${encodeURIComponent(id)}` : `/api/game/${encodeURIComponent(id)}`;
// "Hockey East · NCAA men", "PWHL", "Atlantic"
const leagueLabel = a => { const lg = leagueOf(a), div = TEAMS[a]?.div;
  return lg === "pwhl" ? "PWHL" : isCollege(lg) ? [CONF_NAME[div] || div, LEAGUE_NAME[lg]].filter(Boolean).join(" · ") : div || "NHL"; };
let refreshTimer = null;
let INSTALL_PROMPT = null;  // Android/desktop Chrome hand us this so we can show a real Install button

window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); INSTALL_PROMPT = e; });
window.addEventListener("appinstalled", () => { INSTALL_PROMPT = null; });

const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function device() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS/.test(ua) ? "ios-other" : "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}
const SHARE_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
// The Pick'em lock (lock of the night): a padlock in currentColor, sized to the text around it.
const LOCK_ICON = `<svg class="lk-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="11" rx="2.5" fill="currentColor"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;
const DOTS_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="19" r="2" fill="currentColor"/></svg>`;

// ---- helpers ------------------------------------------------------------------
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Cloudflare's codes for "the Pi can't be reached" (a bug in the app is a plain 500): show the offline page.
const PI_DOWN = status => [502, 503, 504, 520, 521, 522, 523, 524, 530].includes(status);
const goOffline = () => location.replace(`/offline.html?back=${encodeURIComponent(location.href)}`);

// The phone's own copy of every page's data (path -> {at, data}). Tabs open from it instantly and refresh behind
// the scenes; a write (a pick, a setting, a reaction) drops the copies it changes (dropCopies) so nothing old shows.
const GET_CACHE = new Map();
const SHOW_COPY_FOR = 30 * 60000;   // older copies wait for fresh data instead
const FRESH_WAIT = 150;             // ms a page waits for fresh data before drawing the phone's copy

// A source the server reads from that has been failing for a while (X-Down on every API answer, sog/health.py):
// a bar under the menu bar says what's missing, so a blocked feed reads as that, not as the app being broken.
// Same list as health.LABEL.
const DOWN_LABEL = {
  nhl: ["The NHL", "NHL scores, standings and stats"],
  espn: ["ESPN", "college scores and ESPN news"],
  pwhl: ["The PWHL", "PWHL scores, stats and news"],
  sportsnet: ["Sportsnet", "Sportsnet stories on the Wire"],
  bluesky: ["Bluesky", "insider posts on the Wire"],
  moneypuck: ["MoneyPuck", "advanced stats"],
};
let downNow = "";
function showDown(v) {
  if (v === null || v === downNow) return;
  downNow = v;
  const bar = document.getElementById("downbar"), list = v ? v.split(",") : [];
  bar.hidden = !list.length;
  bar.innerHTML = list.length ? `<div><div class="down-text">${list.map(p => {
    const [name, what] = DOWN_LABEL[p] || [p, "some data"];
    return `<p><b>${esc(name)} isn't answering.</b> ${esc(what[0].toUpperCase() + what.slice(1))} may be missing.</p>`;
  }).join("")}</div><a href="#/report">Tell us</a></div>` : "";
}

// Reads under way: {path, at, stale, answer}. Overlapping reads of one path share a download, but a connection can hang
// without ever failing (the phone changed networks, or slept), so a read is only shared for its first SHARE_MS. After
// that whoever joined it sends their own, and takes whichever answers first.
const READS = new Set(), SHARE_MS = 3000;
function api(path, opts = {}) {
  if (opts.method && opts.method !== "GET") return requestApi(path, opts);
  const now = Date.now(), under = [...READS].find(r => r.path === path && !r.stale && now - r.at < SHARE_MS);
  if (under) return joinRead(under, () => api(path, opts), under.at + SHARE_MS - now);
  const read = { path, at: now, stale: false };
  READS.add(read);
  read.answer = requestApi(path, opts, read).finally(() => READS.delete(read));
  return read.answer;
}
function joinRead(read, again, wait) {
  return new Promise((resolve, reject) => {
    let asked = false;
    const timer = setTimeout(() => { asked = true; again().then(resolve, reject); }, wait);
    read.answer.then(d => { clearTimeout(timer); resolve(d); }, e => { if (!asked) { clearTimeout(timer); reject(e); } });
  });
}

async function requestApi(path, opts, read) {
  const r = await fetch(path, { headers: { Accept: "application/json", "Content-Type": "application/json" }, ...opts });
  if (PI_DOWN(r.status)) goOffline();
  showDown(r.headers.get("X-Down"));
  if (!r.ok) {
    const err = new Error(`${path}: ${r.status}`);
    err.status = r.status;
    try { err.detail = (await r.json()).detail; } catch { /* not JSON */ }
    throw err;
  }
  const data = await r.json();
  if (!opts.method || opts.method === "GET") {
    // A completed write invalidated this read while it was in flight. Join the new read rather than returning old data.
    if (read?.stale) return api(path, opts);
    GET_CACHE.set(path, { at: Date.now(), data });
  }
  else dropCopies(path, data);
  if (path === "/api/me") settingsOnServer = data.settings;
  return data;
}

// What each write can change, as GET_CACHE key prefixes: those copies go, every other page keeps its copy. A write
// that isn't listed (tests/test_cache_drops.py checks they all are) drops every copy: never stale, only slower.
const GAME_KEYS = ["/api/game", "/api/pwhl/game", "/api/college"];   // the day lists (/api/games) and game pages
const WRITE_DROPS = {
  "/api/passport": [...GAME_KEYS, "/api/passport"], "/api/pickem": ["/api/pickem"], "/api/watching": GAME_KEYS, "/api/react": GAME_KEYS, "/api/report": [],
  "/api/request": ["/api/me"], "/api/bug": ["/api/bugs"], "/api/push": ["/api/push"], "/api/admin": ["/api/admin"],
};
// Settings the server builds page data from. The rest (alerts, display, seen changes) only change what the phone
// draws; a field in neither list drops every copy.
const WATCH_KEYS = [...GAME_KEYS, "/api/team"];      // where-to-watch lines on games and team schedules
const SETTING_DROPS = {
  favorites: ["/api/wire", "/api/myteams", "/api/happened", "/api/live"], local: WATCH_KEYS, country: WATCH_KEYS, services: WATCH_KEYS,
  spoilers: ["/api/hidden"], nickname: ["/api/pickem"],
  notify: [], seen_changes: [], hand: [], odds: [], dock: [], animations: [], marks: [], photos: [], accent: [], welcomed: [],
};
let settingsOnServer = null;   // the settings the copies were built with (from /api/me, then each save)

function dropCopies(path, data) {
  let drops = Object.entries(WRITE_DROPS).find(([k]) => path === k || path.startsWith(k + "/"))?.[1];
  if (path === "/api/settings") {
    const changed = Object.keys({ ...settingsOnServer, ...data })
      .filter(k => JSON.stringify(settingsOnServer?.[k]) !== JSON.stringify(data[k]));
    drops = settingsOnServer && changed.every(k => SETTING_DROPS[k]) ? changed.flatMap(k => SETTING_DROPS[k]) : undefined;
    settingsOnServer = data;
  }
  if (!drops) { GET_CACHE.clear(); drops = ["/"]; }
  for (const k of GET_CACHE.keys()) if (drops.some(p => k.startsWith(p))) GET_CACHE.delete(k);
  for (const r of READS) if (drops.some(p => r.path.startsWith(p))) r.stale = true;
  if (drops.some(p => "/api/myteams".startsWith(p))) myTeams = { at: 0, data: null };   // their own short-lived copies
  if (drops.some(p => "/api/hidden".startsWith(p))) hiddenCache = { at: 0, list: [] };
}

// A page's data, fast: the phone's copy straight away (then `rerender` once if the fresh data differs), or the
// network when there's no usable copy. `quiet` (the auto-refresh) always waits for fresh data.
async function fast(path, rerender, quiet = false) {
  const hit = GET_CACHE.get(path), age = hit ? Date.now() - hit.at : Infinity;
  if (age < 3000) return hit.data;                              // just fetched (this is the re-render)
  if (quiet || age > SHOW_COPY_FOR) return api(path);
  // Give fresh data a head start: on a decent connection it lands within 150 ms, so the page draws once, already
  // current, and nothing changes after the animation. Only a slow answer falls back to the phone's copy.
  const route = location.hash, fresh = api(path);
  const first = await Promise.race([fresh.then(d => ({ d }), () => null), new Promise(r => setTimeout(() => r(null), FRESH_WAIT))]);
  if (first) return first.d;
  fresh.then(async d => {
    if (location.hash !== route || JSON.stringify(d) === JSON.stringify(hit.data)) return;
    await Promise.all(view.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {})));  // never redraw mid-animation
    if (location.hash === route) rerender();
  }).catch(() => {});
  return hit.data;
}

// After the app opens: load the other tabs and your teams' pages in the background, a few at a time, so every
// tab after the first opens from the phone's copy.
async function prefetch() {
  if (ME?.status !== "approved" || document.hidden || navigator.connection?.saveData || location.hash.includes("game/")) return;
  const leagues = proLeagues();
  let wire = { kind: "", mine: false };
  try { wire = { ...wire, ...JSON.parse(localStorage.getItem("wire") || "{}") }; } catch { /* defaults */ }
  const paths = [`/api/pickem?leagues=${withWjc(shownLeagues()).join(",")}`,
    ...leagues.map(l => `/api/wire?league=${l}&kind=${wire.kind}&mine=${wire.mine ? 1 : 0}`),
    ...(ME.settings.favorites || []).map(a => `/api/team/${encodeURIComponent(a)}`), "/api/search"];
  standings(pageLeague()).catch(() => {});
  for (const path of paths) {
    if (document.hidden || navigator.connection?.saveData || location.hash.includes("game/")) return;
    const hit = GET_CACHE.get(path);
    if (!hit || Date.now() - hit.at > 60000) await api(path).catch(() => {});
  }
}
// While the app is open and visible, keep those copies under ~90 s old, so a tab rarely has to catch up after opening.
setInterval(() => { prefetch(); }, 90000);

const favs = () => new Set(ME?.settings?.favorites || []);

// A team's mark: its coloured badge, or (Settings > Display) its logo. Logos are one stylesheet (/img/logos.css, kept
// by the phone) that turns each badge into its logo; until it has loaded, or for a team it has no logo for, the
// badge stays.
function mark(abbr, big = false) {
  const t = TEAMS[abbr] || {};
  const logo = ME?.settings?.marks === "logos" && TEAMS[abbr] ? ` lg-${abbr}` : "";
  return `<span class="mark${t.light ? " light" : ""}${big ? " big" : ""}${logo}" style="--c:${esc(t.color || "#666")}"${logo ? ` title="${esc(fullName(abbr))}"` : ""}>${esc((t.code || abbr).slice(0, 4))}</span>`;
}
function applyLogos() {
  if (!ME) return;
  const on = ME.settings?.marks === "logos";
  // College logos (~110 schools) are their own sheet, loaded only by people who show or follow college hockey.
  const college = on && (shownLeagues().some(isCollege) || (ME.settings.favorites || []).some(a => isCollege(leagueOf(a))));
  for (const [id, want, href] of [["logos-css", on, ME.logos || "/img/logos.css?v=new"],   // not built yet: this one waits for the build
    ["college-logos-css", college, ME.college_logos || "/img/college-logos.css?v=new"]]) {
    let link = document.getElementById(id);
    if (!want) { link?.remove(); continue; }
    if (!link) { link = Object.assign(document.createElement("link"), { id, rel: "stylesheet" }); document.head.append(link); }
    if (link.getAttribute("href") !== href) link.href = href;
  }
}

const teamName = abbr => TEAMS[abbr]?.name || abbr;
const fullName = abbr => TEAMS[abbr] ? TEAMS[abbr].full || `${TEAMS[abbr].place} ${TEAMS[abbr].name}` : abbr;
// A college team's poll rank, before its name.
const rankTag = side => side?.rank ? `<span class="rk">${side.rank}</span>` : "";

const time = iso => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

const shortDate = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }); };

function statusCell(g) {
  if (g.state === "live") {
    const where = !g.period ? "" : g.intermission ? `${g.period} INT` : `${g.period} ${g.clock || ""}`;   // World Juniors: no clock
    const sit = g.situation && !g.intermission ? `<div class="sit">${esc(g.situation.power_play ? `${g.situation.power_play} PP` : g.situation.away_pulled || g.situation.home_pulled ? "Empty net" : g.situation.text)}</div>` : "";
    return `<div class="status"><div class="live">LIVE</div><div class="t">${esc(where)}</div>${sit}</div>`;
  }
  if (g.state === "final") {
    const extra = g.outcome === "T" ? " · Tie" : g.outcome && g.outcome !== "REG" ? `/${g.outcome}` : "";
    return `<div class="status"><div class="t">Final${esc(extra)}</div></div>`;
  }
  if (g.state === "postponed") return `<div class="status"><div class="t">Postponed</div></div>`;
  return `<div class="status"><div class="t">${g.start ? esc(time(g.start)) : "TBD"}</div></div>`;
}

function watchLine(w, game) {
  if (!w || game.state === "final") return "";
  if (!w.network && !(w.links || []).length) return `<div class="watch"><span>${esc(w.why)}</span></div>`;
  const pill = w.free ? "" : w.have === true ? `<span class="pill have">You have it</span>`   // free: the why says so
    : w.have === false ? `<span class="pill need">Not in your services</span>` : "";
  const links = w.links || [];
  const app = links.length
    ? links.map(l => `<a class="app" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)} ↗</a>`).join(`<span>or</span>`)
    : `<span class="app">${esc(w.app)}</span>`;
  return `<div class="watch">${app}<span>${esc(w.why)}</span>${pill}</div>`;
}


// Game page "Watch" group: one heading, the why, and one button per app (the links aren't repeated as text).
// Recap and tickets live here too, since they're the other ways of watching.
function watchBlock(g, report) {
  const w = g.watch, links = g.state !== "final" ? w?.links || [] : [];
  const ctx = w && g.state !== "final" ? [!links.length && (w.app || w.network) ? `<b>${esc(w.app || w.network)}</b>` : "", esc(w.why || "")].filter(Boolean).join(" · ") : "";
  const pill = !w || w.free || g.state === "final" ? "" : w.have === true ? `<span class="pill have">You have it</span>`
    : w.have === false ? `<span class="pill need">Not in your services</span>` : "";
  const btns = [
    ...links.map((l, i) => `<a class="btn${i ? "" : " primary"}" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)} ↗</a>`),
    g.recap ? `<a class="btn" href="${esc(g.recap)}" target="_blank" rel="noopener">Recap on NHL.com ↗</a>` : "",
    g.highlights ? `<a class="btn" href="${esc(g.highlights)}" target="_blank" rel="noopener">▶ Highlights ↗</a>` : "",
    g.espn && g.state !== "pre" ? `<a class="btn" href="${esc(g.espn)}" target="_blank" rel="noopener">Box score on ESPN ↗</a>` : "",
    g.state === "pre" && g.tickets ? `<a class="btn" href="${esc(g.tickets)}" target="_blank" rel="noopener">Tickets ↗</a>` : ""].join("");
  if (!ctx && !btns && !report) return "";
  return `<div class="gsec">
    <div class="gsec-ctx"><span class="gsec-h">Watch</span>${ctx ? `<span>${ctx}</span>` : ""}${pill}</div>
    ${btns || report ? `<div class="gsec-row">${btns}${report}</div>` : ""}</div>`;
}
// ---- spoiler-free ------------------------------------------------------------------------------
// settings.spoilers = {teams: always hidden, games: "watching later", seen: watched since}. Mirrors sog/spoilers.py.
// Only started games from today or yesterday are hidden, so it switches itself off the day after.
const spKey = g => `${g.league || "nhl"}:${g.id}`;
const peeked = new Set();         // "Show it now": for this visit only
const SPOIL_GAMES = new Map();    // key -> game, for the buttons
const isoDay = (offset = 0) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toLocaleDateString("en-CA"); };
const spoilers = () => ({ teams: [], games: [], seen: [], ...(ME.settings.spoilers || {}) });
function spoilerMarked(g) {
  const sp = spoilers(), k = spKey(g);
  if (!g || sp.seen.includes(k) || (g.date || "") < isoDay(-1)) return false;
  return sp.games.includes(k) || sp.teams.includes(g.away.abbr) || sp.teams.includes(g.home.abbr);
}
const spoilerHidden = g => !!g && ["live", "final"].includes(g.state) && !peeked.has(spKey(g)) && spoilerMarked(g);
const vsLine = g => `${TEAMS[g.away.abbr]?.code || g.away.abbr} vs ${TEAMS[g.home.abbr]?.code || g.home.abbr}`;
function spoilButton(action, g, label, primary = false) {
  SPOIL_GAMES.set(spKey(g), g);
  return `<button class="btn small${primary ? " primary" : ""}" data-spoil="${action}" data-k="${esc(spKey(g))}">${label}</button>`;
}
function spoilerAction(action, k) {
  const sp = spoilers(), g = SPOIL_GAMES.get(k);
  const drop = (list, x) => list.filter(y => y !== x);
  if (action === "peek") { peeked.add(k); return route(); }
  if (action === "peekall") { (k || "").split(",").forEach(x => peeked.add(x)); return route(); }
  if (action === "later") saveSettings({ spoilers: { ...sp, games: [...drop(sp.games, k), k], seen: drop(sp.seen, k) } });
  if (action === "seen") saveSettings({ spoilers: { ...sp, games: drop(sp.games, k), seen: [...drop(sp.seen, k), k] } });
  if (g && action === "later") toast(`Spoiler-free on for ${vsLine(g)}`);
  hiddenCache = { at: 0, list: [] };
  route();
}
// Today's hidden games, for pages that don't load the slate themselves (Wire, League, team pages): one request,
// skipped entirely when spoiler-free isn't in use, and run alongside the page's own request.
let hiddenCache = { at: 0, list: [] };
async function hiddenToday() {
  const sp = spoilers();
  if (!sp.teams.length && !sp.games.length) return [];
  if (Date.now() - hiddenCache.at > 60000) hiddenCache = { at: Date.now(), list: (await api("/api/hidden")).games };
  return hiddenCache.list.filter(spoilerHidden);
}
// A whole page that would give a hidden result away (standings, a team's page).
function spoilCover(games, what, verb = "includes") {
  return `<div class="card pad spoil-cover"><div class="spoil-eye">🙈</div>
    <p><b>${esc(what)}</b> ${verb} ${games.length > 1 ? "results" : "the result"} you're hiding: ${esc(games.map(vsLine).join(", "))}.</p>
    <button class="btn small" data-spoil="peekall" data-k="${esc(games.map(spKey).join(","))}">Show anyway</button></div>`;
}

// Showcase games (sog/nhl.py parse_event): a ribbon naming the event and where it's played. Outdoor and stadium games
// also trade the team colour for a night sky (.ev-sky); outdoor ones get still snow (.ev-outdoor). Nothing moves.
const EV_ICON = { outdoor: "❄", stadium: "🏟", global: "🌍" };
// What the NHL's names mean, for people who don't follow its marketing ("Global Series" says nothing on its own).
const EV_ABOUT = { global: "NHL games played overseas", stadium: "Played in a football stadium" };
const evSky = g => ["outdoor", "stadium"].includes(g?.event?.kind);
const evClass = g => g?.event ? ` ev ev-${g.event.kind}${evSky(g) ? " ev-sky" : ""}` : "";
// Abroad, the city says more than the arena (Düsseldorf, not PSD Bank Dome); outdoors, the stadium is the story.
const evWhere = g => g.event.kind === "global" ? g.event.city || g.venue : g.venue;
// On cards: the event's name, and where (the list look only: a tile is too narrow, so CSS hides .evwhere there).
function evRibbon(g) {
  const ev = g?.event;
  if (!ev) return "";
  // Abroad, where it's played is the story: "In Düsseldorf" says what "Global Series" doesn't.
  if (ev.kind === "global" && ev.city) return `<div class="evline"><span aria-hidden="true">${EV_ICON.global}</span> In ${esc(ev.city)}<span class="evwhere"> · ${esc(ev.name)}</span></div>`;
  const where = evWhere(g);
  return `<div class="evline"><span aria-hidden="true">${EV_ICON[ev.kind] || "★"}</span> ${esc(ev.name)}${where ? `<span class="evwhere"> · ${esc(where)}</span>` : ""}</div>`;
}
// "27°F and light snow at puck drop": °C for people in Canada (Settings > Where you watch), °F otherwise.
function weatherLine(wx) {
  if (!wx || wx.c == null) return "";
  const t = ME?.settings?.country === "CA" ? `${Math.round(wx.c)}°C` : `${Math.round(wx.c * 9 / 5 + 32)}°F`;
  return `${t}${wx.text ? ` and ${esc(wx.text)}` : ""} forecast at puck drop`;
}

function gameCard(g, fav) {
  const a = g.away, h = g.home, hide = spoilerHidden(g), done = g.state === "final" && !hide;
  const lost = side => done && a.score != null && h.score != null && side.score < (side === a ? h.score : a.score) ? " lost" : "";
  const sc = t => g.state === "pre" || g.state === "postponed" || hide ? "" : `<span class="sc" data-sc="${g.id}${t === a ? "a" : "h"}">${t.score ?? ""}</span>`;
  const isFav = fav.has(a.abbr) || fav.has(h.abbr);
  // A one-word name of 12+ letters ("Massachusetts") gets a smaller size on a tile, where two share a phone's width.
  const nm = t => { const n = t.name || teamName(t.abbr); return `<span class="nm${/\S{12,}/.test(n) ? " long" : ""}">${rankTag(t)}${esc(n)}</span>`; };
  // On Tonight's tiles (.slate) the card is painted in your team's colour, or the home team's, with its code big and
  // faint behind. The list look ignores both.
  const own = fav.has(a.abbr) && !fav.has(h.abbr) ? a.abbr : h.abbr, t = TEAMS[own] || {};
  // The watch line sits outside the game link so its own link (ESPN+, NESN 360...) can be tapped.
  return `<div class="game${isFav ? " fav" : ""}${t.light && !evSky(g) ? " light" : ""}${evClass(g)}" style="--c:${esc(t.color || "#3a3f47")}">
    <span class="ghost" aria-hidden="true">${esc((t.code || own).slice(0, 4))}</span>
    ${evRibbon(g)}
    <a class="body" href="${gameHref(g)}">
      <div class="team-line${lost(a)}">${mark(a.abbr)}${nm(a)}${sc(a)}</div>
      ${hide ? `<div class="status"><div class="t">🙈 Hidden</div></div>` : statusCell(g)}
      <div class="team-line${lost(h)}">${mark(h.abbr)}${nm(h)}${sc(h)}</div>
    </a>
    ${cardWatch(g.watch, g)}${oddsLine(g)}${watchersLine(g)}
  </div>`;
}

// "👀 Dave, Mike and you": friends who tapped I'm watching (until the game ends).
const namesList = list => { const n = list.map(w => w.me ? "you" : w.name); return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0] || ""; };
const watchersLine = g => g.watching?.length && g.state !== "final" ? `<div class="watchers">👀 ${esc(namesList(g.watching))} watching</div>` : "";

// One short line on cards: the app to open and whether you have it. The why (blackouts, markets) and tickets
// are on the game page.
function cardWatch(w, g) {
  if (!w || g.state === "final") return "";
  const links = w.links || [];
  const name = links.length ? links.map(l => `<a class="app" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)} ↗</a>`).join(`<span>or</span>`)
    : w.app || w.network ? `<span class="app">${esc(w.app || w.network)}</span>` : "";
  if (!name) return w.why ? `<div class="watch"><span>${esc(w.why)}</span></div>` : "";
  const have = w.have === true ? `<span class="ok">✓ ${w.free ? "Free" : "You have it"}</span>` : w.have === false ? `<span class="no">Not in your services</span>` : "";
  return `<div class="watch">${name}${have}</div>`;
}

// Odds, for fun only (sog/odds.py): who's favoured and how many goals are expected, from the last DraftKings line
// before puck drop. No sportsbook links. Off with Settings > Display > Show odds.
const oddsOn = () => ME?.settings?.odds !== false;
const SCORING_WORD = { high: "High-scoring game expected", low: "Low-scoring game expected" };
function favLine(o) {
  if (!o?.away_pct) return "";
  return o.fav ? `${teamName(o.fav)} favoured` : "Even matchup";
}
function oddsLine(g) {
  const o = g.odds;
  if (!oddsOn() || !o || spoilerHidden(g)) return "";
  if (g.state === "final") return o.upset ? `<div class="odds"><span class="upset">⚡ Upset!</span></div>` : "";
  if (g.state !== "pre") return "";
  const parts = [o.fav ? `${esc(favLine(o))} · ${Math.max(o.away_pct, o.home_pct)}%` : esc(favLine(o)), esc(SCORING_WORD[o.scoring] || "")].filter(Boolean);
  return parts.length ? `<div class="odds">${parts.join(" · ")}</div>` : "";
}
// Game page: win chances as a two-colour bar, expected goals, and whether a final was an upset.
function oddsBlock(g, ac, hc) {
  const o = g.odds;
  if (!oddsOn() || !o || (g.state !== "pre" && !(g.state === "final" && o.upset != null))) return "";
  const a = g.away.abbr, h = g.home.abbr;
  ac = apart(ac, hc);
  const bar = o.away_pct ? `<div class="oddsbar" role="img" aria-label="${esc(teamName(a))} ${o.away_pct}%, ${esc(teamName(h))} ${o.home_pct}%">
      <span style="--c:${esc(ac)};flex:${o.away_pct}">${esc(TEAMS[a]?.code || a)} ${o.away_pct}%</span>
      <span style="--c:${esc(hc)};flex:${o.home_pct}">${o.home_pct}% ${esc(TEAMS[h]?.code || h)}</span></div>` : "";
  let text;
  if (g.state === "final") {
    const dog = o.fav === a ? h : a;
    text = o.upset ? `⚡ <b>Upset!</b> The ${esc(teamName(dog))} won as the underdog (${dog === a ? o.away_pct : o.home_pct}% before puck drop).`
      : `The ${esc(teamName(o.fav))} won as the favourite.`;
  } else {
    text = [o.away_pct ? `<b>${esc(favLine(o))}</b>` : "", o.total != null ? `About ${o.total} goals expected${o.scoring !== "average" ? ` (${o.scoring}-scoring)` : ""}` : ""]
      .filter(Boolean).join(" · ");
  }
  return `<div class="gsec"><div class="gsec-h">Odds · just for fun</div>${g.state === "pre" ? bar : ""}<div class="gsec-ctx">${text}</div>
    <div class="odds-src">Win chances from DraftKings, with the bookmaker's cut taken out.</div></div>`;
}

// "Loading…" only when a page takes a moment: fast loads swap straight from the old page to the new one, no flash.
function showLoading(text) {
  const before = view.firstElementChild;
  setTimeout(() => { if (view.firstElementChild === before) view.innerHTML = `<div class="empty">${text}</div>`; }, 350);
}

function setNav(name) {
  document.querySelectorAll("[data-nav]").forEach(a => a.classList.toggle("active", a.dataset.nav === name));
}

// ---- the menu bar (index.html): one pill with the goal horn, the name and the menu --------------------------------
// The name's second line says what's on: your team's score while they play (web/dock.js hands it over), otherwise
// the league on show and the day. The menu takes the whole screen: the pages in big capitals, the league switch and
// House lights. Where the bar sits (top or bottom) and House lights are per device, like Rise or Slapshot.
const topBar = document.getElementById("top"), menu = document.getElementById("menu");
const menuBtn = document.getElementById("menu-btn"), hornBtn = document.getElementById("horn-btn");
let menuOpen = false, liveNow = [];
const LEAGUE_SHORT = { nhl: "NHL", pwhl: "PWHL", ncaa: "NCAA", both: "All leagues" };
function brandLine() {
  const live = dockOn() ? liveNow : [], g = live[0], el = document.getElementById("brand-line");   // the dock's setting covers both
  // The line is also the league drop-down: the league in a small pill with a chevron (while your team plays, the score
  // and the chevron), then the day. A tap anywhere on the line opens the list (leaguePop).
  let html = "", label = "";
  const chev = `<svg class="bl-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const lg = LEAGUE_SHORT[LEAGUE] || "NHL";
  if (document.body.classList.contains("gated")) html = "";   // signed out or waiting: just the name
  else if (g) {
    const mine = favs().has(g.away.abbr) ? "away" : "home", them = mine === "away" ? "home" : "away";
    const score = `${teamName(g[mine].abbr)} ${g[mine].score ?? 0}–${g[them].score ?? 0} · ${g.intermission ? `${g.period} INT` : g.period}`
      + (live.length > 1 ? ` · +${live.length - 1}` : "");
    html = `<span class="bl-live">${esc(score)}</span><span class="bl-lg bl-only">${chev}</span>`;
    label = `${score}. League: ${lg}`;
  } else {
    const day = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    html = `<span class="bl-lg">${esc(lg)}${chev}</span><span>${esc(day)}</span>`;
    label = `League: ${lg}, ${day}`;
  }
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  el.hidden = !html;
  el.setAttribute("aria-label", label ? `${label}. Change league` : "");
  el.classList.toggle("live", !!g);
  document.querySelectorAll("#league-pop [data-pick-league]").forEach(b => {
    const on = b.dataset.pickLeague === LEAGUE;
    b.setAttribute("aria-checked", String(on));
    b.classList.toggle("on", on);
  });
  const info = live.length ? `${live.length === 1 ? "One of your games is" : `${live.length} of your games are`} on now` : "Scores and where to watch";
  const t = document.getElementById("info-tonight");
  if (t.textContent !== info) t.textContent = info;
}
// The menu's lines that say what's waiting, read from the phone's own copies (prefetch() keeps Pick'em and the Wire
// under ~90 s old), so opening the menu never makes a request. No copy yet: the plain description stays.
const MENU_INFO = { picks: "Call tonight's winners", league: "Standings, leaders, What if?", wire: "Trades, news and insiders" };
const wireSeen = () => { try { return localStorage.getItem("wireSeen") || ""; } catch { return ""; } };
function sinceWhen(iso) {
  const d = new Date(iso), today = new Date().toDateString() === d.toDateString();
  return today ? time(iso) : d.toLocaleDateString(undefined, { weekday: "short" });
}
function menuLines() {
  const set = (id, text) => { const el = document.getElementById(`info-${id}`); if (el && el.textContent !== text) el.textContent = text || MENU_INFO[id]; };
  // Pick'em: how many are left to pick and when the first of them locks.
  const pk = GET_CACHE.get(`/api/pickem?leagues=${withWjc(shownLeagues()).join(",")}`)?.data, now = new Date().toISOString();
  let picks = "";
  if (pk?.games?.length) {
    const open = pk.games.filter(g => g.state === "pre" && g.start && g.start > now), left = open.filter(g => !g.mine);
    const day = pk.date && pk.date !== pk.today ? `${shortDate(pk.date).split(",")[0]} · ` : "";
    picks = left.length ? `${day}${left.length} to pick · first locks at ${time(left.map(g => g.start).sort()[0])}`
      : open.length ? `${day}All picked · good luck`
      : pk.games.some(g => g.state === "live") ? "Picks closed · games on now" : "";
  }
  set("picks", picks);
  // League: where your first team stands.
  const c = (myTeams.data?.teams || []).find(t => shownLeagues().includes(t.league) && t.standing?.place);
  set("league", c ? `${teamName(c.abbr)}: ${c.standing.place}` : "");
  // Wire: what's come in since you last opened it.
  let w = { kind: "", mine: false };
  try { w = { ...w, ...JSON.parse(localStorage.getItem("wire") || "{}") }; } catch { /* defaults */ }
  const seen = wireSeen(), items = proLeagues().flatMap(l => GET_CACHE.get(`/api/wire?league=${l}&kind=${w.kind}&mine=${w.mine ? 1 : 0}`)?.data || []);
  const fresh = seen ? items.filter(i => i.time > seen).length : 0;
  set("wire", fresh ? `${fresh} new since ${sinceWhen(seen)}` : "");
}
const onLive = list => { liveNow = list; brandLine(); dimForLive(list); };

// House lights: Auto follows the phone (and keeps following it); the others pick light or dark and a shade of it.
const LIGHTS = [["auto", "Auto"], ["day", "Day game"], ["dusk", "Dusk"], ["night", "Night"], ["out", "Lights out"], ["pond", "Pond"]];
const LIGHT_BG = { day: "#f5f6f8", dusk: "#d5dae1", night: "#0e1116", out: "#000000", pond: "#102638" };   // also in index.html
const darkPhone = matchMedia("(prefers-color-scheme: dark)");
const pondSeason = () => [11, 0, 1].includes(new Date().getMonth());
let unsavedLights = null;
const lights = () => {
  let l = unsavedLights || "auto";
  try { l = unsavedLights || localStorage.getItem("lights") || "auto"; } catch { /* this visit only */ }
  return l === "pond" && !pondSeason() ? "auto" : l;
};
function houseLabel(l) {
  const name = LIGHTS.find(([k]) => k === l)?.[1] || "Auto";
  return dimmed ? `${name} · dimmed for the game` : dimPaused ? `${name} · auto-dim paused` : name;
}
function applyLights() {
  const L = LIGHT_BG[lights()] ? lights() : "auto", d = document.documentElement;
  const E = dimmed ? "out" : L;   // what's showing: Lights out while dimmed for a game, whatever was picked
  const scheme = E === "night" || E === "out" || E === "pond" || (E === "auto" && darkPhone.matches) ? "dark" : "light";
  if (d.dataset.scheme !== scheme) d.dataset.scheme = scheme;
  if (d.dataset.lights !== E) d.dataset.lights = E;
  // The iPhone's status bar strip: the page's colour (the light meta comes first in index.html).
  document.querySelectorAll('meta[name="theme-color"]').forEach((m, i) => { m.content = LIGHT_BG[E] || (i ? LIGHT_BG.night : LIGHT_BG.day); });
  document.querySelectorAll("[data-house]").forEach(b => b.setAttribute("aria-checked", b.dataset.house === L));
  document.querySelectorAll(".house-now").forEach(e => { e.textContent = houseLabel(L); });
  document.querySelectorAll("[data-dim]").forEach(c => { c.checked = dimOn(); });
}

// Dim at puck drop (House lights, per device, off unless set): while one of your teams is playing, the app goes to
// Lights out, the way the arena does, and comes back up at the final horn. The live games come from the dock's
// /api/live (ctx.onLive), which also polls for this. `dimNow` (a timestamp) lets index.html paint a reload during the
// game dark straight away; it only counts for 4 hours, so a game the app never saw end can't leave it dark.
const dimOn = () => { try { return localStorage.getItem("dimLive") === "1"; } catch { return false; } };
let dimPaused = (() => { try { return dimOn() && Date.now() - +localStorage.getItem("dimPause") < 4 * 3600000; } catch { return false; } })();
let pausedGames = (() => { try { return dimPaused ? new Set(JSON.parse(localStorage.getItem("dimPauseGames") || "[]")) : new Set(); } catch { return new Set(); } })();
let dimmed = (() => { try { return dimOn() && !dimPaused && Date.now() - +localStorage.getItem("dimNow") < 4 * 3600000; } catch { return false; } })();
let dimDemo = 0, dimTransition = null;

function setDimPaused(on, games) {
  dimPaused = on;
  if (!on) pausedGames.clear();
  else if (games) pausedGames = new Set(games.map(spKey));
  try {
    if (on) {
      localStorage.setItem("dimPause", String(Date.now()));
      if (games) localStorage.setItem("dimPauseGames", JSON.stringify([...pausedGames]));
    } else {
      localStorage.removeItem("dimPause");
      localStorage.removeItem("dimPauseGames");
    }
  } catch { /* this visit only */ }
}

function setDimmed(on, why = "", animate = true) {
  if (on === dimmed) return;
  dimmed = on;
  try { on ? localStorage.setItem("dimNow", String(Date.now())) : localStorage.removeItem("dimNow"); } catch { /* fine */ }
  dimTransition?.skipTransition();
  // A slow cross-fade of the whole screen, like the arena's lights. A manual override skips any in-progress fade.
  if (animate && document.startViewTransition && motionOn() && !document.hidden) {
    document.documentElement.classList.add("dim-fade");
    const transition = dimTransition = document.startViewTransition(applyLights);
    const done = () => {
      if (dimTransition === transition) {
        dimTransition = null;
        document.documentElement.classList.remove("dim-fade");
      }
    };
    transition.finished.then(done, done);
  } else applyLights();
  if (why) toast(why);
}

function dimForLive(list) {
  if (dimDemo) return;
  if (dimPaused) {
    // Keep the chosen theme during the games that were live when the person made the choice, including reloads.
    if (dimOn() && list.length && (!pausedGames.size || list.some(g => pausedGames.has(spKey(g))))) {
      setDimPaused(true, pausedGames.size ? undefined : list);
      return;
    }
    setDimPaused(false);
    applyLights();
  }
  const g = list[0], on = dimOn() && !!g;
  if (on === dimmed) { if (on) try { localStorage.setItem("dimNow", String(Date.now())); } catch { /* fine */ } return; }
  const mine = g && (favs().has(g.away.abbr) ? g.away.abbr : g.home.abbr);
  setDimmed(on, on ? `Lights down: the ${teamName(mine)} are on` : dimOn() ? "Lights up: that's the final horn" : "");
}

function chooseLights(choice) {
  try { localStorage.setItem("lights", choice); unsavedLights = null; } catch { unsavedLights = choice; }
  if (dimOn() && (liveNow.length || (dimmed && !dimDemo))) setDimPaused(true, liveNow);
  clearTimeout(dimDemo); dimDemo = 0;
  dimTransition?.skipTransition();
  setDimmed(false, "", false);
  applyLights();
}

function setDim(on) {
  try { localStorage.setItem("dimLive", on ? "1" : "0"); } catch { /* fine */ }
  setDimPaused(false);
  syncDock();   // the dock's poll is what tells the app a game is on
  clearTimeout(dimDemo); dimDemo = 0;
  if (!on) { dimTransition?.skipTransition(); setDimmed(false, "", false); applyLights(); return; }
  if (liveNow.length) return dimForLive(liveNow);
  // Nothing on right now: a short preview, so you see what you just turned on.
  setDimmed(true, "This is puck drop: the lights stay down until the final horn");
  dimDemo = setTimeout(() => { dimDemo = 0; setDimmed(false); }, 3200);
}
darkPhone.addEventListener("change", () => { if (lights() === "auto") applyLights(); });
function housePicker() {
  const L = lights();
  return `<div class="house"><div class="house-head"><span>House lights</span><span class="house-now">${houseLabel(L)}</span></div>
    <div class="house-track${pondSeason() ? " winter" : ""}" role="radiogroup" aria-label="House lights">${LIGHTS.filter(([k]) => k !== "pond" || pondSeason()).map(([k, l]) =>
      `<button type="button" role="radio" aria-checked="${k === L}" data-house="${k}"><i aria-hidden="true"></i>${l}</button>`).join("")}</div>
    <label class="house-dim"><input type="checkbox" data-dim ${dimOn() ? "checked" : ""}>Dim while my teams play</label></div>`;
}

// How Tonight draws its games, per device: "tiles" (team-colour cards, default) or "list" (the compact rows). Pure CSS
// on html[data-cards], set before the first paint by index.html, so switching redraws nothing.
const cardsAs = () => { try { return localStorage.getItem("cards") === "list" ? "list" : "tiles"; } catch { return "tiles"; } };
const navAt = () => { try { return localStorage.getItem("navAt") === "bottom" ? "bottom" : "top"; } catch { return "top"; } };
function applyNavAt() {
  document.documentElement.dataset.nav = navAt();
  if (bugWatch) { const bug = bugWatch.bug; unwatchBug(); if (bug.isConnected) watchBug(); }   // the strip's spot moved
}

function showHorn() {
  const on = hornOn();
  hornBtn.setAttribute("aria-pressed", on);
  hornBtn.setAttribute("aria-label", on ? "Goal horn: on" : "Goal horn: off");
  const box = document.getElementById("horn");
  if (box) box.checked = on;
}
function setHorn(on) {   // this device only, like Rise or Slapshot
  try { localStorage.setItem("horn", on ? "1" : "0"); } catch { /* stays off */ }
  showHorn();
  syncDock();
  if (on) import(`./horn.js${V}`).then(m => { m.arm(); return m.play(); }).catch(() => {});
}

let menuTurns = 0;
function turnMenuBtn() {   // the two lines become the crossed sticks and back: style.css .sticks
  menuBtn.classList.toggle("still", !motionOn());
  menuBtn.style.setProperty("--turns", ++menuTurns);
  menuBtn.setAttribute("aria-expanded", menuOpen);
  menuBtn.setAttribute("aria-label", menuOpen ? "Close menu" : "Menu");
}
function openMenu(byKey) {
  if (menuOpen) return;
  menuOpen = true;
  setCompact(false);
  menuLines();
  menu.hidden = false;
  turnMenuBtn();
  document.documentElement.classList.add("menu-open");
  for (const el of [view, document.getElementById("foot"), document.querySelector(".dock")]) if (el) el.inert = true;
  // The league switch was measured while hidden: give it a fresh pill, in place (no slide in from nowhere).
  for (const p of menu.querySelectorAll(".seg-pill")) { p.parentElement.classList.remove("has-pill"); p.remove(); }
  placeSwitches();
  if (motionOn()) {
    menu.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    [...menu.querySelectorAll(".menu-links a")].slice(0, 8).forEach((a, i) => a.animate(
      [{ transform: "translateY(14px)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 300, delay: i * 30, easing: "cubic-bezier(.2, .9, .3, 1)", fill: "backwards" }));
  }
  if (byKey) (menu.querySelector(".menu-links a.active") || menu.querySelector(".menu-links a")).focus({ preventScroll: true });
}
function closeMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  turnMenuBtn();
  document.documentElement.classList.remove("menu-open");
  for (const el of [view, document.getElementById("foot"), document.querySelector(".dock")]) if (el) el.inert = false;
  const done = () => { if (!menuOpen) menu.hidden = true; };   // opened again meanwhile: leave it
  if (!motionOn()) return done();
  menu.getAnimations().forEach(a => a.cancel());
  menu.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: "ease-in" }).finished.then(done, done);
}
function startBar() {
  applyNavAt();
  applyLights();
  // House lights live in the menu, and on wide screens in the footer too (Halpin-style), where a mouse finds them.
  document.querySelectorAll(".house-slot").forEach(el => { el.innerHTML = housePicker(); });
  showHorn();
  brandLine();
  menuBtn.addEventListener("click", e => menuOpen ? closeMenu() : openMenu(e.detail === 0));
  hornBtn.addEventListener("click", () => {
    setHorn(!hornOn());
    toast(hornOn() ? "Goal horn on: it sounds on this device when your team scores" : "Goal horn off");
  });
  menu.addEventListener("click", e => { if (e.target.closest("a")) closeMenu(); });   // the page change closes it too
  document.addEventListener("keydown", e => { if (e.key === "Escape" && menuOpen) { closeMenu(); menuBtn.focus(); } });
  document.addEventListener("click", e => {   // House lights, in the menu and in Settings
    const b = e.target.closest("[data-house]");
    if (!b) return;
    chooseLights(b.dataset.house);
  });
  document.addEventListener("change", e => { if (e.target.matches?.("[data-dim]")) setDim(e.target.checked); });
}

// Scrolling down slides the menu bar off its edge; any scroll up (or the top of the page, or a new page) brings it
// back. One passive listener, read once per frame.
let lastScrollY = 0, scrollQueued = false;
function setCompact(on) {
  if (on && menuOpen) return;
  topBar.classList.toggle("tucked", on);
}
window.addEventListener("scroll", () => {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    const y = window.scrollY, dy = y - lastScrollY;
    if (y < 40) setCompact(false);
    else if (dy > 6) setCompact(true);
    else if (dy < -2) setCompact(false);
    lastScrollY = y;
  });
}, { passive: true });

// Liquid highlight (from OpenUI's trip planner demo): the leading edge gets to the new spot first and the trailing
// edge follows, so the pill stretches across and snaps to size with a small overshoot. Positions are {x, w} in px.
function liquid(pill, from, to) {
  if (from.x === to.x || !motionOn()) return;
  const lead = to.x > from.x ? [from.x + (to.x - from.x) * .25, to.x + to.w] : [to.x, from.x + from.w - (from.x + from.w - to.x - to.w) * .25];
  pill.animate([
    { transform: `translateX(${from.x}px)`, width: `${from.w}px`, easing: "cubic-bezier(.45, 0, .55, 1)" },
    { transform: `translateX(${lead[0]}px)`, width: `${lead[1] - lead[0]}px`, offset: .45, easing: "cubic-bezier(.3, 1.3, .5, 1)" },
    { transform: `translateX(${to.x}px)`, width: `${to.w}px` },
  ], { duration: 380 });
}

// Puts `pill` under `on` (an option of its parent) and slides it there from `from` (or from where it was).
function placePill(pill, on, from) {
  const to = { x: on.offsetLeft, w: on.offsetWidth };
  from ||= pill.dataset.w ? { x: +pill.dataset.x, w: +pill.dataset.w } : null;
  Object.assign(pill.style, { width: `${to.w}px`, transform: `translateX(${to.x}px)`, opacity: "1" });
  Object.assign(pill.dataset, to);
  if (from) liquid(pill, from, to);
}

// Every switch (.seg: Wire kinds, standings modes, team/player tabs, settings; .league: NHL | PWHL | Both) gets the
// same pill. Most redraw the page when tapped, so the spot being left is noted on pointerdown under the switch's
// option labels, and the new switch's pill slides from there. Switches that only move .on slide from their old spot.
const SWITCHES = ".seg, .league";
const leaving = new Map();   // option labels -> {x, w, at}
const switchKey = sw => [...sw.children].filter(c => c.matches("button, a")).map(c => c.textContent.trim()).join("|");
document.addEventListener("pointerdown", e => {
  const sw = e.target.closest(SWITCHES), on = sw?.querySelector(":scope > .on");
  if (on) leaving.set(switchKey(sw), { x: on.offsetLeft, w: on.offsetWidth, at: Date.now() });
}, true);
function placeSwitches() {
  for (const sw of document.querySelectorAll(SWITCHES)) {
    const on = sw.querySelector(":scope > .on");
    let pill = sw.querySelector(":scope > .seg-pill");
    if (!on) {   // nothing picked: only touch the switch if it had a pill (any class write wakes the observer again)
      if (pill) { pill.remove(); sw.classList.remove("has-pill"); }
      continue;
    }
    if (pill && +pill.dataset.x === on.offsetLeft && +pill.dataset.w === on.offsetWidth) continue;
    let from = null;
    if (!pill) {
      pill = document.createElement("span");
      pill.className = "seg-pill";
      Object.assign(pill.style, { top: `${on.offsetTop}px`, height: `${on.offsetHeight}px`, borderRadius: getComputedStyle(on).borderRadius });
      sw.prepend(pill);
      sw.classList.add("has-pill");
      const k = switchKey(sw), left = leaving.get(k);
      if (left && Date.now() - left.at < 1500) from = left;
      leaving.delete(k);
    }
    placePill(pill, on, from);
  }
  switchWatch.takeRecords();   // our own changes aren't news: never wake ourselves up
}
// Any change to a switch (a redraw, a morph, a class flip) places its pill once, in the next frame: a page built in
// several steps is measured once, not after every step. Until then a new switch shows its own .on highlight
// (has-pill isn't on yet), so the frame in between looks the same. Changes elsewhere are skipped without measuring.
const touchesSwitch = r => r.target.closest?.(SWITCHES) ||
  [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches(SWITCHES) || n.querySelector(SWITCHES)));
let switchFrame = 0;
const switchWatch = new MutationObserver(records => {
  if (!switchFrame && records.some(touchesSwitch)) switchFrame = requestAnimationFrame(() => { switchFrame = 0; placeSwitches(); });
});
switchWatch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
window.addEventListener("resize", placeSwitches);

// Live pages ask again this often (s). The server answers from memory; the NHL's own scoreboard moves every ~20 s.
const LIVE_REFRESH = 10;

// idiomorph (web/idiomorph.js) lets a refresh change only what moved. Fetched after startup or by a game page; until it
// lands, refreshes replace the page as before.
let morph = null;
const loadMorph = () => morph || import("./idiomorph.js?v=1").then(m => { morph = m.Idiomorph.morph; }).catch(() => {});
// An opened or closed <details> stays the way the person left it.
const MORPH = { morphStyle: "innerHTML",
  callbacks: { beforeAttributeUpdated: (name, el) => !(name === "open" && el.tagName === "DETAILS"),
    beforeNodeMorphed: el => !(gameUi.replaying && el.classList?.contains("shotcard")) } };  // a replay owns the shot map until it ends
// Quiet draws (the live refresh, fresher data) change only what moved, so a scroll, an open section or a tap in
// progress survives; navigations replace the page.
function paint(html, quiet) {
  if (!quiet || !morph) { view.innerHTML = html; return; }
  const was = new Map([...view.querySelectorAll("[data-sc]")].map(el => [el.dataset.sc, +el.textContent]));
  morph(view, html, MORPH);
  if (motionOn()) for (const el of view.querySelectorAll("[data-sc]")) if (+el.textContent > (was.get(el.dataset.sc) ?? Infinity)) lamp(el);
}
// A goal: the new number rolls up into place and a red beacon sweeps what it's on, the way the lamp behind the net goes
// on. Only ever on a score that went up while you were looking at it (a correction downwards stays quiet). The strip
// stands in for the jumbotron once that's scrolled away.
function lamp(el) {
  el.animate([{ transform: "translateY(26px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 340, easing: "cubic-bezier(.3, 1.3, .5, 1)" });
  const host = el.closest(".dock-item, .st-bug") || (document.body.classList.contains("bug-gone") ? view.querySelector(".ministrip") : el.closest(".scorebug, .game, .hero, .shotcard"));
  if (!host) return;
  const glow = host.appendChild(Object.assign(document.createElement("i"), { className: "lamp" }));
  glow.animate([{ opacity: 0 }, { opacity: .9, offset: .1 }, { opacity: .9, offset: .75 }, { opacity: 0 }], { duration: 1600, easing: "ease-out" }).finished.finally(() => glow.remove());
  glow.animate({ rotate: ["0deg", "540deg"] }, { duration: 1600, easing: "linear", pseudoElement: "::before" });
}
// Pages that paint() put their listeners on #view, not on controls (a morph keeps controls, so theirs would pile up):
// each draw takes a fresh set, and every route drops the last page's.
let viewOff = new AbortController();
function listen() { viewOff.abort(); viewOff = new AbortController(); return { signal: viewOff.signal }; }

function autoRefresh(fn, seconds) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (!document.hidden) fn(true); else autoRefresh(fn, seconds); }, seconds * 1000);
}

const failed = e => `<div class="notice error">${esc(e.detail || "Couldn't load that. The NHL's data may be down; try again in a minute.")}</div>`;

async function standings(league = "nhl") {
  // One request shared by everyone asking at once; after 10 minutes the copy refreshes in the background.
  const hit = STANDINGS[league];
  const load = () => api(`/api/standings?league=${league}`);
  if (!hit) {
    const p = load().catch(e => { delete STANDINGS[league]; throw e; });
    STANDINGS[league] = { at: Date.now(), p };
    return p;
  }
  if (Date.now() - hit.at > 10 * 60000 && !hit.busy) {
    hit.busy = true;
    load().then(d => { STANDINGS[league] = { at: Date.now(), p: Promise.resolve(d) }; }).catch(() => { hit.busy = false; });
  }
  return hit.p;
}

function leaguePicker(current) {
  // Only when the pill shows more than one league, on pages that always show one.
  const opts = shownLeagues();
  if (opts.length < 2) return "";
  return `<div class="seg">${opts.map(l => `<button data-page-league="${l}" class="${l === current ? "on" : ""}">${LEAGUE_NAME[l]}</button>`).join("")}</div>`;
}
function bindLeaguePicker(again) {
  view.querySelectorAll("[data-page-league]").forEach(b => b.addEventListener("click", () => {
    try { localStorage.setItem("pageLeague", b.dataset.pageLeague); } catch { /* fine */ }
    again();
  }));
}

// ---- What's new ---------------------------------------------------------------------
// Unseen = newer than the last entry this person opened the page at. Someone who has never opened it sees
// the last week's entries as new.
function unseenChanges() {
  const seen = ME?.settings?.seen_changes;
  const i = seen ? CHANGES.findIndex(c => c.id === seen) : -1;
  if (i >= 0) return CHANGES.slice(0, i);
  const week = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  return CHANGES.filter(c => c.date >= week);
}

async function markChangesSeen() {
  const latest = CHANGES[0]?.id || ME.changeSummary?.latest;
  if (!latest || ME.settings?.seen_changes === latest) return;
  ME.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify({ ...ME.settings, seen_changes: latest }) }).catch(() => ME.settings);
  updateNewDot();
}

function changeSummary() {
  if (CHANGES.length) {
    const fresh = unseenChanges();
    return { count: fresh.length, lead: fresh.find(c => c.link !== "#/new") || fresh[0] };
  }
  const summary = ME.changeSummary;
  return summary && summary.latest !== ME.settings?.seen_changes ? summary : { count: 0 };
}

function updateNewDot() {
  const { count, lead } = changeSummary(), info = document.getElementById("info-settings");
  menuBtn.classList.toggle("has-new", count > 0);
  info.textContent = count ? `New: ${lead.title}` : "Your teams, alerts, display";
  info.classList.toggle("new", count > 0);
}

function newBanner() {
  const { count, lead } = changeSummary();
  if (!count) return "";
  const more = count > 1 ? ` and ${count - 1} more` : "";
  return `<div class="newbar"><span class="pill info">New</span><span><b>${esc(lead.title)}</b>${more}</span>
    <a class="btn small" href="#/new">See what's new</a><button class="x" id="newbar-x" aria-label="Dismiss">×</button></div>`;
}


const KIND_NAME = { new: "New", improved: "Improved", fixed: "Fixed" };

async function whatsNewView() {
  const route = location.hash;
  showLoading("Loading updates…");
  try { CHANGES = await fast("/api/changes", whatsNewView); } catch (e) { if (route === location.hash) view.innerHTML = failed(e); return; }
  if (route !== location.hash) return;
  setNav("settings");
  const fresh = new Set(unseenChanges().map(c => c.id));
  const days = CHANGES.reduce((m, c) => ((m[c.date] ||= []).push(c), m), {});
  view.innerHTML = `${backLink("#/settings", "Settings")}<h1>What's new</h1>
    <p class="muted">Every update to Shots on Goal, newest first.</p>
    ${Object.entries(days).map(([d, list]) => `<h2>${esc(new Date(d + "T12:00").toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }))}</h2>
      <div class="card">${list.map(c => `<div class="change${fresh.has(c.id) ? " fresh" : ""}">
        <div class="change-head"><span class="pill ${c.kind === "new" ? "have" : "info"}">${esc(KIND_NAME[c.kind] || c.kind)}</span>
          <b>${esc(c.title)}</b>${fresh.has(c.id) ? `<span class="dot" aria-label="unread"></span>` : ""}</div>
        <div class="change-text">${esc(c.text)}</div>
        ${c.link && c.link !== "#/new" ? `<a class="change-link" href="${esc(c.link)}">Try it →</a>` : ""}</div>`).join("")}</div>`).join("")}
    <p class="muted small source-note">Shots on Goal is free software (AGPL-3.0). <a href="${esc(document.querySelector('meta[name="source"]')?.content || "")}" target="_blank" rel="noopener">Source code ↗</a></p>`;
  markChangesSeen();
}

// ---- gate -------------------------------------------------------------------------
function gateView() {
  document.body.classList.add("gated");
  brandLine();
  const s = ME.status;
  let body;
  if (s === "signed-out") {
    body = `<h1>Signed out</h1><p class="muted">Reload the page to sign in.</p>`;
  } else if (s === "pending") {
    body = `<h1>Request sent</h1>
      <p class="muted">You're on the list as <b>${esc(ME.email)}</b>. Once you're approved, just reload this page.</p>
      <button class="btn" id="reload">Reload</button>`;
  } else if (s === "denied" || s === "revoked") {
    body = `<h1>No access</h1><p class="muted">${esc(ME.email)} doesn't have access to Shots on Goal.</p>`;
  } else {
    body = `<h1>Shots on Goal</h1>
      <p class="muted">NHL scores, standings and where to watch, for a few friends.</p>
      <p>You're signed in as <b>${esc(ME.email)}</b>.</p>
      <button class="btn primary" id="ask">Request access</button>`;
  }
  view.innerHTML = `<div class="gate"><div class="card">${body}</div></div>`;
  document.getElementById("reload")?.addEventListener("click", () => location.reload());
  document.getElementById("ask")?.addEventListener("click", async e => {
    e.target.disabled = true;
    try {
      const r = await api("/api/request", { method: "POST" });
      ME.status = r.status;
    } catch { ME.status = "pending"; }
    gateView();
  });
}

// ---- Tonight ----------------------------------------------------------------------
// ---- "your team" cards ------------------------------------------------------------------------
// The top of Tonight: one card per favourite (swipe between them), tinted in the team's colour. /api/myteams is
// built from cached schedules and standings; kept for 5 minutes here so the 15-second refresh doesn't re-ask.
let myTeams = { at: 0, data: null };
async function loadMyTeams() {
  if (!favs().size) return null;
  if (myTeams.data && Date.now() - myTeams.at < 5 * 60000) return myTeams.data;
  try { myTeams = { at: Date.now(), data: await api("/api/myteams") }; } catch { /* the card is extra: skip it */ }
  return myTeams.data;
}

const RESULT_WORD = { W: "W", L: "L", OT: "OTL" };
const STREAK_WORD = { W: "won", L: "lost", OT: "lost in OT" };
function streakText(code) {
  const m = /^(W|L|OT)(\d+)$/.exec(code || "");   // a run of ties ("T2") isn't worth a chip
  if (!m || m[2] === "1") return "";
  return m[1] === "OT" ? `${m[2]} OT losses in a row` : `${STREAK_WORD[m[1]][0].toUpperCase()}${STREAK_WORD[m[1]].slice(1)} ${m[2]} straight`;
}

function heroCard(c, live) {
  const g = live || c.next;
  const t = TEAMS[c.abbr] || {};
  const side = g && (g.home.abbr === c.abbr ? { us: g.home, them: g.away, at: "vs" } : { us: g.away, them: g.home, at: "at" });
  let kicker = "No games scheduled", acts = "";
  const hide = spoilerHidden(g);
  if (g) {
    const today = g.date === myTeams.data?.date;
    if (hide) {
      kicker = "Spoiler-free";
      acts = spoilButton("peek", g, "Show score") + spoilButton("seen", g, "I've seen it");
    } else if (g.state === "live") {
      kicker = "Live now";
    } else if (g.state === "final") {
      kicker = "Final tonight";
    } else {
      kicker = today ? "Tonight" : `Next game · ${shortDate(g.date)}`;
    }
    if (!hide && today && g.state !== "final" && g.state !== "postponed") {
      acts = spoilerMarked(g) ? `<span class="chip">🙈 Spoiler-free on</span>` : spoilButton("later", g, "🙈 Watching later");
    }
  }
  const w = g && g.state !== "final" ? g.watch : null;
  const wl = w?.links?.[0];
  const wtext = w && (w.network || w.app) ? `${esc(wl ? wl.name : w.network || w.app)}${wl ? " ↗" : ""}${w.free ? " · free" : w.have === true ? " · you have it" : w.have === false ? " · not in your services" : ""}` : "";
  const watch = !wtext ? "" : wl ? `<a class="chip strong" href="${esc(wl.url)}" target="_blank" rel="noopener">${wtext}</a>` : `<span class="chip strong">${wtext}</span>`;
  const st = c.standing;
  const chips = hide ? watch : [watch,
    st?.place ? `<span class="chip">${esc(st.place)}</span>` : "",
    c.record ? `<span class="chip">${esc(c.record)}${st?.pts != null ? ` · ${st.pts} pts` : ""}</span>` : "",
    streakText(c.streak) ? `<span class="chip">${esc(streakText(c.streak))}</span>` : "",
    st?.race ? `<span class="chip">${esc(st.race)}</span>` : ""].join("");
  const lastIsThis = c.last && g && c.last.id === g.id;
  const lines = hide ? "" : [
    c.week && c.week.games ? `<div><b>Last 7 days</b> ${esc(c.week.record)} · ${c.week.gf} goals for, ${c.week.ga} against</div>` : "",
    c.last && !lastIsThis ? `<div><b>Last</b> ${RESULT_WORD[c.last.code]} ${c.last.us}–${c.last.them} ${c.last.home ? "vs" : "at"} ${esc(teamName(c.last.opp))}</div>` : "",
    g?.watching?.length && g.state !== "final" ? `<div>👀 ${esc(namesList(g.watching))} watching</div>` : "",
    c.milestones?.length ? c.milestones.map(m => `<div>🎯 ${esc(m.text)}</div>`).join("") : "",
    c.after?.length ? `<div><b>Then</b> ${c.after.map(a => `${a.home ? "vs" : "at"} ${esc(TEAMS[a.opp]?.code || a.opp)} ${esc(shortDate(a.date).split(",")[0])}`).join(" · ")}</div>` : "",
  ].join("");
  if (g?.event && !hide) kicker += ` · ${g.event.name}`;
  return `<div class="hero${t.light && !evSky(g) ? " light" : ""}${evClass(g)}" style="--c:${esc(t.color || "#333")};--pop:${esc(t.light ? t.color : "#fff")}">
    <span class="ghost" aria-hidden="true">${esc((t.code || c.abbr).slice(0, 4))}</span>
    <a class="hero-top" href="${g ? gameHref(g) : `#/team/${encodeURIComponent(c.abbr)}`}">
      <div class="hero-k">${esc(kicker)}</div>
      <div class="hero-t">${esc(heroTitle(c.abbr, g, side, hide))}</div>
      ${side ? heroBoard(g, side, hide) : ""}
    </a>
    ${chips ? `<div class="hero-chips">${chips}</div>` : ""}
    ${lines ? `<div class="hero-lines">${lines}</div>` : ""}
    ${acts ? `<div class="hero-acts">${acts}</div>` : ""}
  </div>`;
}

// The team card's headline, in words: "Bruins lead Golden Knights", "Bruins fall to Kings in OT".
function heroTitle(abbr, g, side, hide) {
  const us = teamName(abbr);
  if (!side) return us;
  const them = teamName(side.them.abbr), a = side.us.score ?? 0, b = side.them.score ?? 0;
  if (hide || !["live", "final"].includes(g.state)) return `${us} ${side.at} ${them}`;
  if (g.state === "live") return a > b ? `${us} lead ${them}` : a < b ? `${us} trail ${them}` : `${us} and ${them} tied`;
  const extra = { OT: " in OT", SO: " in a shootout" }[g.outcome] || (g.outcome && !["REG", "T"].includes(g.outcome) ? ` in ${g.outcome}` : "");
  return a > b ? `${us} beat ${them}${extra}` : a < b ? `${us} fall to ${them}${extra}` : `${us} tie ${them}`;
}
// The scoreboard panel inside the team card: your team on the left, always dark, like the jumbotron. While a game is
// on and the league gives shots, a bar under it splits them.
function heroBoard(g, side, hide) {
  const code = abbr => esc(TEAMS[abbr]?.code || abbr);
  const played = !hide && ["live", "final"].includes(g.state);
  const team = (s, k) => `<div class="hb-side">${played ? `<b class="hb-sc${k === "u" ? " us" : ""}" data-sc="${g.id}${k}">${s.score ?? 0}</b>` : mark(s.abbr, true)}<span>${code(s.abbr)}</span></div>`;
  const mid = hide ? `<span class="hb-k">🙈</span><span>Score hidden</span>`
    : g.state === "live" ? `<span class="live">LIVE</span><span>${esc(g.intermission ? `${g.period} INT` : `${g.period} ${g.clock || ""}`)}</span>`
    : g.state === "final" ? `<span class="hb-k">Final</span>${g.outcome && !["REG", "T"].includes(g.outcome) ? `<span>${esc(g.outcome)}</span>` : ""}`
    : g.state === "postponed" ? `<span class="hb-k">Postponed</span>` : `<b class="hb-time">${g.start ? esc(time(g.start)) : "TBD"}</b>`;
  const su = side.us.sog, st = side.them.sog;
  const shots = !hide && g.state === "live" && su != null && st != null && su + st > 0
    ? `<div class="hb-shots" role="img" aria-label="Shots ${su} to ${st}"><div><span>${su}</span><span>Shots</span><span>${st}</span></div>
        <div class="hb-bar"><i style="flex:${su}"></i><i style="flex:${st}"></i></div></div>` : "";
  return `<div class="hero-board"><div class="hb-row">${team(side.us, "u")}<div class="hb-mid">${mid}</div>${team(side.them, "t")}</div>${shots}</div>`;
}

// This just happened: a swipeable row of your teams' latest goals, each with its clip, then the finals since yesterday.
function happenedRow(tiles) {
  if (!tiles.length) return "";
  const teamColor = abbr => esc(TEAMS[abbr]?.color || "#444");
  const score = g => `<span class="hap-sc">${mark(g.away.abbr)}<b>${g.away.score ?? 0}–${g.home.score ?? 0}</b>${mark(g.home.abbr)}</span>`;
  const tile = t => {
    const g = t.game, paints = `--a:${esc(apart(TEAMS[g.away.abbr]?.color || "#444", TEAMS[g.home.abbr]?.color || "#444"))};--h:${teamColor(g.home.abbr)}`;
    if (t.kind === "goal") return `<a class="hap-t goal" href="${esc(t.url)}" target="_blank" rel="noopener" data-hap="goal" data-clip="${esc(t.id)}" style="--a:${teamColor(t.team)};--h:${teamColor(t.team)}" aria-label="Watch ${esc(t.who)}'s goal">
      <span class="hap-k">🚨 ${esc(t.when)}</span><b class="hap-who">${esc(t.who)}</b>
      <span class="hap-foot">${mark(t.team)}<b>${esc(t.score)}</b><span class="clip-ico" aria-hidden="true">▶</span></span></a>`;
    const ot = g.outcome && !["REG", "T"].includes(g.outcome) ? ` · ${esc(g.outcome)}` : "";
    return `<div class="hap-t final" style="${paints}"><a class="hap-go" href="${gameHref(g)}"><span class="hap-k">Final${ot}</span>${score(g)}</a>
      ${t.recap ? `<button class="hap-film" data-hap="recap" data-clip="${esc(t.recap)}"><span class="clip-ico" aria-hidden="true">▶</span> Recap</button>` : ""}</div>`;
  };
  return `<h2>This just happened</h2><div class="hap">${tiles.map(tile).join("")}</div>`;
}
// A finger swipes the row; over it, a mouse wheel moves it sideways. Two things keep that from trapping the page: a wheel
// that's already scrolling the page carries on through (a row passing under the pointer doesn't catch it), and at either
// end of the row the wheel goes back to the page.
const PAGE_WHEEL_MS = 400;   // a wheel turn this soon after the last page scroll is still that same scroll
const WHEEL_GAIN = 3;        // a wheel notch is only ~50 px: this makes it about one tile
const GLIDE_MS = 70;         // how quickly the row catches up with the wheel
let pageWheelAt = -Infinity, hapGoal = null, hapPos = 0;
addEventListener("wheel", e => { if (!e.target.closest?.(".hap")) pageWheelAt = e.timeStamp; }, { passive: true });
// Timed, not per frame, so it runs the same at any refresh rate; hapPos keeps the fractions a read of scrollLeft would round off.
function hapGlide(strip, then) {
  requestAnimationFrame(now => {
    if (hapGoal === null || !strip.isConnected) { hapGoal = null; return; }
    hapPos += (hapGoal - hapPos) * (1 - Math.exp(-Math.min(now - then, 50) / GLIDE_MS));
    if (Math.abs(hapGoal - hapPos) < .5) { strip.scrollLeft = hapGoal; hapGoal = null; return; }
    strip.scrollLeft = hapPos;
    hapGlide(strip, now);
  });
}
function hapWheel(e) {
  if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;   // zooming, or already sideways: the browser's
  if (e.timeStamp - pageWheelAt < PAGE_WHEEL_MS) { pageWheelAt = e.timeStamp; return; }
  const strip = e.currentTarget, from = hapGoal ?? strip.scrollLeft;
  const step = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? strip.clientWidth / WHEEL_GAIN : 1) * WHEEL_GAIN;   // deltaMode 1: lines
  const to = Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, from + step));
  if (to === from) { if (hapGoal === null) pageWheelAt = e.timeStamp; return; }   // the end of the row: back to the page
  e.preventDefault();
  document.body.classList.add("row-wheel");   // snapping would pull every step back (on <body>: a refresh can't undo it)
  if (!motionOn()) { strip.scrollLeft = to; return; }
  if (hapGoal === null) { hapPos = strip.scrollLeft; hapGlide(strip, e.timeStamp); }
  hapGoal = to;
}

function heroes(data, leagues, slateGames) {
  if (!data?.teams?.length) return "";
  // Playing now first, then today's games in favourites order, then everyone else by their next game.
  const order = ME.settings.favorites;
  const rank = c => { const g = slateGames.find(x => x.away.abbr === c.abbr || x.home.abbr === c.abbr);
    return g ? [0, g.state === "live" ? 0 : 1, String(order.indexOf(c.abbr)).padStart(3, "0")] : [1, 0, c.next?.start || c.next?.date || "9"]; };
  const cards = data.teams.filter(c => leagues.includes(c.league))
    .sort((x, y) => { const a = rank(x), b = rank(y); return a[0] - b[0] || a[1] - b[1] || String(a[2]).localeCompare(String(b[2])); });
  if (!cards.length) return "";
  const live = c => slateGames.find(x => x.away.abbr === c.abbr || x.home.abbr === c.abbr);
  return `<div class="heroes${cards.length > 1 ? " many" : ""}">${cards.map(c => heroCard(c, live(c))).join("")}</div>`
    + (cards.length > 1 ? `<div class="hero-dots" aria-hidden="true">${cards.map((_, i) => `<span${i === Math.min(heroAt, cards.length - 1) ? ' class="on"' : ""}></span>`).join("")}</div>` : "");
}
let heroAt = 0;   // the team card swiped into view, kept across the live refresh
// College slates on Tonight fold under their heading: open by default under NCAA, shut under All. What you
// pick is kept per league and pill on this device, so a busy Saturday stays folded the next time.
// Pick'em keeps its own ("picks:").
const foldKey = (league, page = "") => `fold:${page}${LEAGUE}:${league}`;
function foldIsOpen(league, page = "") {
  try { const v = localStorage.getItem(foldKey(league, page)); if (v) return v === "1"; } catch { /* default */ }
  return league === WJC || LEAGUE !== "both";   // World Juniors: the special event, open unless you fold it
}

// Tonight's heading: the day in a word ("Tonight", "Tomorrow", "Saturday") in big Arena capitals, the date over it,
// a line on what's on under it, and the arrows to step a day.
function dayHead(day, games, { base = "#/day/", label = "", line = null } = {}) {
  let word = "Games", kick = "", sum = "";
  if (day.date) {
    const [y, m, d] = day.date.split("-").map(Number), date = new Date(y, m - 1, d);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((date - today) / 86400000);
    const full = date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }).replace(", ", " · ");
    word = { 0: "Tonight", 1: "Tomorrow", [-1]: "Yesterday" }[diff] || date.toLocaleDateString(undefined, { weekday: "long" });
    kick = diff >= -1 && diff <= 1 ? full : date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  }
  if (label) kick = kick ? `${label} · ${kick}` : label;
  if (line != null) sum = line;
  else if (games.length) {
    const n = st => games.filter(g => g.state === st).length, live = n("live"), done = n("final");
    const first = games.filter(g => g.state === "pre" && g.start).map(g => g.start).sort()[0];
    sum = [`${games.length} game${games.length > 1 ? "s" : ""}`,
      live ? `<span class="live">${live} live</span>` : "",
      done === games.length ? "All final" : done ? `${done} final` : "",
      !live && !done && first ? `First at ${esc(time(first))}` : ""].filter(Boolean).join(`<span aria-hidden="true">·</span>`);
  }
  const arrow = (to, name, glyph) => to ? `<a href="${base}${to}" aria-label="${name}">${glyph}</a>` : `<span></span>`;
  const cal = day.date ? `<a href="${calHref(day.date, base === "#/picks/" ? "picks" : "")}" aria-label="Calendar" class="dh-cal">${CAL_ICON}</a>` : "";
  return `<div class="dayhead"><div class="dh-top"><div class="dh-k">${esc(kick)}</div>
      <div class="dh-arrows">${cal}${arrow(day.prev, "Previous day", "←")}${arrow(day.next, "Next day", "→")}</div></div>
    <h1>${esc(word)}${day.date ? "." : ""}</h1>${sum ? `<div class="dh-sum">${sum}</div>` : ""}</div>`;
}
// The league drop-down on the menu bar's second line (index.html #brand-line / #league-pop): on every page, and the bar
// keeps its size. The menu's switch stays where people learned it; both change the same setting.
function leaguePop(open, focus = false) {
  const btn = document.getElementById("brand-line"), pop = document.getElementById("league-pop");
  if (!btn || !pop || (open && btn.hidden) || (!open && pop.hidden)) return;   // closing a shut list: nothing to write
  if (open && menuOpen) closeMenu();
  pop.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  if (open && focus) pop.querySelector('[aria-checked="true"]')?.focus();
}

// ---- Calendar (#/calendar/<YYYY-MM>[/picks]): the month at a glance, from sog/calendar.py ----------------------------
// Your teams' game days are painted in the team's colour with the opponent's mark and, once final, W or L (never for a
// spoiler-free game). Showcase games carry their badge; outdoor and stadium ones the night sky (and still snow). A
// thin bar under each day says how busy it is; the season's moments run as stripes under their days and are listed
// under the grid. A day opens Tonight for that date (Pick'em when the calendar came from Pick'em). The month arrows
// are an in-page switch (data-swaps): the page holds still and the grid cross-fades.
const CAL_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`;
const MOMENT_ICON = { freeze: "🧊", wjc: "🏆", break: "🎄" };
const CAL_MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const calHref = (date, mode) => `#/calendar/${(date || isoDay()).slice(0, 7)}${mode === "picks" ? "/picks" : ""}`;
const fmtDay = (iso, opts = { month: "short", day: "numeric" }) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, opts); };
function calRange(a, b) {
  if (a === b) return fmtDay(a);
  return a.slice(0, 7) === b.slice(0, 7) ? `${fmtDay(a)}–${+b.slice(8)}` : `${fmtDay(a)} – ${fmtDay(b)}`;
}
async function calendarView(month, mode, quiet = false) {
  setNav(mode === "picks" ? "picks" : "calendar");
  if (!quiet) showLoading("Loading the calendar…");
  const path = `/api/month?${new URLSearchParams({ ...(month ? { month } : {}), leagues: shownLeagues().join(",") })}`;
  let d;
  try { d = await fast(path, () => calendarView(month, mode, true)); }
  catch (e) { view.innerHTML = failed(e); return; }
  const [y, m] = d.month.split("-").map(Number), first = new Date(y, m - 1, 1);
  const monthName = first.toLocaleDateString(undefined, { month: "long" });
  // Following three or more teams: a switch picks whose games paint the calendar (All, or one team), per device.
  // A square shows at most two of your teams either way; more are "+N" and the day itself lists them all.
  const favList = (ME.settings.favorites || []).filter(a => TEAMS[a]);
  let pick = "";
  try { pick = localStorage.getItem("calTeam") || ""; } catch { /* fine */ }
  if (!favList.includes(pick) || favList.length < 3) pick = "";
  // d is the phone's cached copy (fast() compares it with fresh data), so the pick filters into a local view of it.
  const mineOf = day => pick ? day.mine.filter(x => x.home.abbr === pick || x.away.abbr === pick) : day.mine;
  const teamSwitch = favList.length >= 3 ? `<div class="seg cal-teams">${[["", "All your teams"], ...favList.map(a => [a, teamName(a)])]
    .map(([k, l]) => `<button data-calteam="${esc(k)}" class="${k === pick ? "on" : ""}">${esc(l)}</button>`).join("")}</div>` : "";
  const base = mode === "picks" ? "#/picks/" : "#/day/", fav = pick ? new Set([pick]) : favs(), suffix = mode === "picks" ? "/picks" : "";
  const moms = date => d.moments.filter(x => x.from <= date && date <= x.to);
  // A day is three rows: the date (and a showcase badge), who your team plays, then vs/@ before the game or W/L after.
  // A showcase game marks your day only when your team is in it; other teams' events show on days you don't play.
  const cell = date => {
    const day = d.days[date], mine = mineOf(day), g = mine[0];
    const evGame = g ? day.events.find(e => mine.some(m => m.id === e.id && m.league === e.league)) : day.events[0];
    const ev = evGame?.event;
    let cls = "cal-day", style = "", mid = "", bot = "";
    const label = [fmtDay(date, { weekday: "long", month: "long", day: "numeric" }), day.n ? `${day.n} game${day.n > 1 ? "s" : ""}` : "no games"];
    if (date === d.today) cls += " today";
    if (date < d.today) cls += " past";
    if (!day.n) cls += " none";
    if (g) {
      // One game: the day in your team's colour. Two of your teams: the day split on the jumbotron's slant, your
      // first team top left, the second bottom right, both opponents and both games on the bottom line.
      const side = x => { const us = fav.has(x.home.abbr) ? x.home : x.away, them = us === x.home ? x.away : x.home; return { x, us, them }; };
      const shown = mine.slice(0, 2).map(side);
      const short = ({ x, us, them }) => {
        // College games can end tied: T.
        const res = x.state === "final" && !spoilerHidden(x) && us.score != null && them.score != null ? (us.score > them.score ? "W" : us.score < them.score ? "L" : "T") : "";
        return res ? `<b class="cal-res${res === "L" ? " lost" : ""}">${res}<span class="cal-score"> ${us.score}–${them.score}</span></b>` : `<i>${us === x.home ? "vs" : "@"}</i>`;
      };
      const t1 = TEAMS[shown[0].us.abbr] || {}, t2 = shown[1] && (TEAMS[shown[1].us.abbr] || {});
      cls += ` mine${t1.light ? " light" : ""}${t2 ? " two" : ""}`;
      style = `--c:${esc(t1.color || "#3a3f47")}${t2 ? `;--c2:${esc(t2.color || "#3a3f47")}` : ""}`;
      mid = shown.map(({ them }) => mark(them.abbr)).join("");
      bot = shown.map(short).join(`<span class="cal-sep" aria-hidden="true">·</span>`);
      if (mine.length > 2) bot += `<span class="cal-more">+${mine.length - 2}</span>`;
      for (const { x, us, them } of mine.map(side)) {
        const res = x.state === "final" && !spoilerHidden(x) && us.score != null && them.score != null ? (us.score > them.score ? "won" : us.score < them.score ? "lost" : "tied") : "";
        label.push(`${teamName(us.abbr)} ${us === x.home ? "vs" : "at"} ${teamName(them.abbr)}${res ? `, ${res} ${us.score}–${them.score}` : ""}`);
      }
    }
    if (ev) {
      cls += ` ev ev-${ev.kind}${evSky({ event: ev }) ? " ev-sky" : ""}`;
      label.push(ev.name);
    }
    const ms = moms(date);
    label.push(...ms.map(x => x.name));
    return `<a class="${cls}" href="${base}${date}" style="${style}" aria-label="${esc(label.join(", "))}">
      <span class="cal-top"><span class="cal-n">${+date.slice(8)}</span>${ev ? `<span class="cal-ev" aria-hidden="true">${EV_ICON[ev.kind] || "★"}</span>` : ""}</span>
      <span class="cal-mid">${mid}</span><span class="cal-bot">${bot}</span>
      ${day.n ? `<i class="cal-busy" style="--n:${Math.min(day.n, 16) / 16}"></i>` : ""}
      ${ms.length ? `<span class="cal-mo">${ms.map(x => `<i class="mo-${x.key}"></i>`).join("")}</span>` : ""}</a>`;
  };
  const sun = new Date(2026, 10, 1);   // a Sunday: the week starts on Sunday, as on a North American wall calendar
  const heads = [...Array(7)].map((_, i) => `<span>${new Date(sun.getFullYear(), sun.getMonth(), i + 1).toLocaleDateString(undefined, { weekday: "narrow" })}</span>`).join("");
  const blanks = `<span class="cal-blank"></span>`.repeat(first.getDay());
  const grid = `<div class="cal-grid">${heads}${blanks}${Object.keys(d.days).map(cell).join("")}</div>`;

  // Under the grid: the month's showcase games and moments, in date order, each opening its day.
  const items = [
    ...Object.values(d.days).flatMap(day => day.events).map(g => ({ at: g.date, html: `<a class="cal-item" href="${base}${g.date}">
      <span class="cal-when">${esc(fmtDay(g.date))}</span><span class="cal-what"><b><span aria-hidden="true">${EV_ICON[g.event.kind] || "★"}</span> ${esc(g.event.name)}</b>
      ${EV_ABOUT[g.event.kind] ? `${esc(EV_ABOUT[g.event.kind])}: ` : ""}${esc(teamName(g.away.abbr))} at ${esc(teamName(g.home.abbr))}${g.venue ? ` · ${esc(g.venue)}` : ""}${g.event.city ? `, ${esc(g.event.city)}` : ""}</span></a>` })),
    ...d.moments.map(x => ({ at: x.from, html: `<a class="cal-item" href="${base}${x.from < `${d.month}-01` ? `${d.month}-01` : x.from}">
      <span class="cal-when">${esc(calRange(x.from, x.to))}</span><span class="cal-what"><b><span aria-hidden="true">${MOMENT_ICON[x.key] || "•"}</span> ${esc(x.name)}</b>${esc(x.line)}</span>
      <i class="mo-${x.key}" aria-hidden="true"></i></a>` })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const mineN = Object.values(d.days).reduce((n, day) => n + mineOf(day).length, 0), all = Object.values(d.days).reduce((n, day) => n + day.n, 0);
  const counted = d.leagues.map(lg => LEAGUE_SHORT[lg] || lg.toUpperCase()).join(" and ");
  const sum = [fav.size ? `${mineN} game${mineN === 1 ? "" : "s"} ${pick ? `for the ${teamName(pick)}` : "for your teams"}` : "", counted ? `${all} ${counted} in all` : ""].filter(Boolean).join(`<span aria-hidden="true">·</span>`);
  const arrow = (to, name, glyph) => to ? `<a href="#/calendar/${to}${suffix}" aria-label="${name}">${glyph}</a>` : `<span></span>`;
  const back = d.month !== d.today.slice(0, 7) ? `<a class="btn small" href="#/calendar/${d.today.slice(0, 7)}${suffix}">This month</a>` : "";
  paint(`<div class="dayhead"><div class="dh-top"><div class="dh-k">${y}${mode === "picks" ? " · Pick'em" : ""}</div>
      <div class="dh-arrows" data-swaps>${arrow(d.prev, "Previous month", "←")}${arrow(d.next, "Next month", "→")}</div></div>
    <h1>${esc(monthName)}.</h1><div class="dh-sum">${sum}</div></div>
    ${teamSwitch}<div class="cal">${grid}</div>
    ${items.length ? `<h2>In ${esc(monthName)}</h2><div class="card cal-list">${items.map(i => i.html).join("")}</div>` : ""}
    <div class="cal-foot">${back}<p class="help">Tap a day to open ${mode === "picks" ? "its Pick'em" : "its games"}. Your teams' days are in their colours, from every league you follow${counted ? `; the bars and counts are ${counted} games (the league switch in the menu picks)` : ""}.</p></div>`, quiet);
  view.addEventListener("click", e => {
    const b = e.target.closest("[data-calteam]");
    if (!b || b.classList.contains("on")) return;
    try { localStorage.setItem("calTeam", b.dataset.calteam); } catch { /* fine */ }
    calendarView(month, mode, true);   // in place: the page holds still
  }, listen());
}

// Regulation periods are 20 minutes in all supported leagues. Upstream goal and penalty times count up within the period.
function heatClock(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!match || Number(match[2]) >= 60) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function heatChoice(games, fav) {
  let best = null;
  for (const g of games) {
    if (g.state !== "live" || g.intermission || spoilerHidden(g) || g.away.score == null || g.home.score == null) continue;
    const margin = Math.abs(g.away.score - g.home.score), total = g.away.score + g.home.score;
    const close = margin <= 1, overtime = /OT$|^SO$/.test(g.period || "");
    const period = { "1st": 1, "2nd": 2, "3rd": 3 }[g.period];
    const remaining = heatClock(g.clock);
    const elapsed = period && remaining != null && remaining <= 1200 ? (period - 1) * 1200 + 1200 - remaining : null;
    const reasons = [];
    let score = 0;
    if (overtime) {
      score += 12;
      reasons.push(g.period === "SO" ? "Shootout" : "Overtime");
    } else if (close && period === 3 && total > 0) {
      const late = remaining != null && remaining <= 300;
      score += late ? 9 : 5;
      reasons.push(late ? "Under five minutes left in a close game" : "Close game in the third period");
    }
    const shots = [g.away.sog, g.home.sog];
    if (shots.every(n => Number.isFinite(n) && n >= 0)) {
      const sum = shots[0] + shots[1];
      if (elapsed != null && elapsed >= 300 && sum >= 12 && sum * 60 / elapsed >= 1.3) {
        score += 6;
        reasons.push(`${sum} shots on goal in ${Math.round(elapsed / 60)} minutes`);
      } else if (sum >= 65) {
        score += 4;
        reasons.push(`${sum} shots on goal`);
      }
    }
    if (total >= 6 || (total >= 4 && elapsed != null && elapsed <= 1800)) {
      score += 4;
      reasons.push(`${total} goals already`);
    }
    const fightAges = (g.fight_times || []).filter(fight => fight.period === g.period).map(fight => {
      const at = heatClock(fight.time);
      return elapsed == null || at == null ? null : 1200 - remaining - at;
    }).filter(age => age != null && age >= 0 && age <= 480);
    const recentFights = fightAges.length;
    if (recentFights) {
      score += 6 + Math.min(3, recentFights - 1);
      const minutes = Math.floor(Math.min(...fightAges) / 60);
      reasons.push(recentFights === 1 ? `Fight ${minutes ? `${minutes} min ago` : "less than a minute ago"}` : `${recentFights} fights in the last eight minutes`);
    }
    if (g.situation?.away_pulled || g.situation?.home_pulled) { score += 4; reasons.push("Empty net"); }
    else if (g.situation?.power_play) { score += 3; reasons.push(g.situation.power_play + " power play"); }
    const goals = g.goals || [], last = goals.at(-1), previous = goals.at(-2);
    if (last?.team && previous?.team && last.period === g.period && previous.period === g.period) {
      const at = heatClock(last.time), before = heatClock(previous.time);
      const ago = elapsed != null && at != null ? 1200 - remaining - at : null;
      const gap = at != null && before != null ? at - before : null;
      const sameTeam = last.team === previous.team;
      if (ago != null && ago >= 0 && ago <= 300 && gap != null && gap >= 0 && gap <= 180) {
        score += 4;
        const span = gap < 60 ? "less than a minute" : gap === 60 ? "a minute" : `${Math.ceil(gap / 60)} minutes`;
        reasons.push(sameTeam ? `${last.team} scored twice in ${span}` : `Two goals in ${span}`);
      } else if (sameTeam && (ago == null || (ago >= 0 && ago <= 300))) {
        score += 3;
        reasons.push(last.team + " scored the last two");
      }
      const away = last.team === g.away.abbr;
      if (sameTeam && close && goals.some(x => x.home != null && x.away != null && (away ? x.home - x.away : x.away - x.home) >= 2)
          && (away ? g.away.score >= g.home.score : g.home.score >= g.away.score)) {
        score += 4; reasons.push("Back from two down");
      }
    }
    // A mere tie, a favourite, or an available broadcast is insufficient to make Heat Check.
    // Avoid recommending blowouts unless a fight is a concrete reason to tune in.
    if (!score || (margin > 2 && !recentFights)) continue;
    if (close) {
      score += margin === 0 ? 3 : 2;
      if (total === 0 && period === 3 && remaining != null && remaining <= 300) {
        score += 3;
        reasons.push("Final minutes of a scoreless game");
      }
    }
    if (fav.has(g.away.abbr) || fav.has(g.home.abbr)) score += 2;
    const friends = (g.watching || []).filter(w => !w.me).length;
    if (friends) { score += Math.min(3, friends); reasons.push(`${friends} friend${friends === 1 ? "" : "s"} watching`); }
    if (g.watch?.have === true) score += 3;
    if (!best || score > best.score) best = { g, score, reasons };
  }
  return best;
}

function heatCheck(games, fav) {
  const best = heatChoice(games, fav);
  if (!best) return "";
  return `<section class="heat"><h2>Heat Check</h2><p>${esc(best.reasons.join(" · "))}</p><div class="card slate">${gameCard(best.g, fav)}</div></section>`;
}


// Guide blocks span a nominal three-hour game window; the feed supplies start times, not broadcast end times.
const GUIDE_SLOT = 15 * 60000, GUIDE_WINDOW = 12 * GUIDE_SLOT;
const channelService = g => g.league === WJC ? "World Juniors listings" : g.watch?.app || g.watch?.network || g.watch?.links?.[0]?.name || "Listing pending";
const channelAccess = g => g.watch?.have === true ? "have" : g.watch?.have === false ? "need" : "unknown";
const channelAccessLabel = { have: "Your service", need: "Other service", unknown: "Unconfirmed" };
const channelFavorite = (g, fav) => fav.has(g.away.abbr) || fav.has(g.home.abbr);

function channelMatchup(g) {
  return `<span class="guide-matchup">${[g.away, g.home].map(t => `<span>${mark(t.abbr)}<b>${esc(t.name || teamName(t.abbr))}</b></span>`).join('<i>at</i>')}</span>`;
}

function channelProgram(g, fav, start, lane) {
  const hidden = spoilerHidden(g), favorite = channelFavorite(g, fav);
  const startTime = g.start && Number.isFinite(Date.parse(g.start)) ? time(g.start) : "Time TBD";
  const state = (hidden ? "Hidden · " : { live: "Live · ", final: "Final · " }[g.state] || "") + startTime;   // never a score: this is a guide
  const side = fav.has(g.away.abbr) ? g.away : g.home;
  const color = TEAMS[side.abbr]?.color || "#68798b";
  const position = Number.isInteger(start) ? `grid-column:${start + 2}/span 12;grid-row:${lane + 1};` : "";
  return `<a class="guide-program ${channelAccess(g)}${favorite ? " favorite" : ""}" href="${gameHref(g)}" style="${position}--team:${esc(color)}">
    <span class="guide-program-meta"><span class="${!hidden && g.state === "live" ? "live" : ""}">${esc(state)}</span><span>${esc(LEAGUE_NAME[g.league || "nhl"] || "Hockey")}</span>${!Number.isInteger(start) ? `<span>${esc(channelService(g))}</span>` : ""}${favorite ? '<span class="guide-favorite" aria-label="Favorite team">★</span>' : ""}</span>
    ${channelMatchup(g)}${g.watch?.tv?.length ? `<span class="guide-program-tv">Also on ${esc(g.watch.tv.join(", "))}</span>` : ""}</a>`;
}

function channelLineup(games, fav) {
  const available = games.filter(g => g.watch?.have === true && Number.isFinite(Date.parse(g.start)));
  const heat = heatChoice(available, fav);
  // An ordinary live game is not a recommendation merely because it is on. A favourite is its own reason to watch.
  const candidates = available.filter(g => !spoilerHidden(g) && (g.state === "pre" || g === heat?.g || channelFavorite(g, fav)));
  const rank = g => (channelFavorite(g, fav) ? 4 : 0) + (g === heat?.g ? 8 : g.state === "live" ? 2 : 0);
  const ranked = [...candidates].sort((a, b) => rank(b) - rank(a) || Date.parse(a.start) - Date.parse(b.start));
  const picks = [];
  for (const g of ranked) {
    if (picks.length === 3) break;
    if (picks.every(p => Math.abs(Date.parse(g.start) - Date.parse(p.start)) >= GUIDE_WINDOW)) picks.push(g);
  }
  picks.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  if (!picks.length) return "";
  return `<section class="guide-lineup"><h2>Suggested viewing</h2><div class="guide-lineup-cards">${picks.map((g, i) => {
    const hot = g === heat?.g, favorite = channelFavorite(g, fav), live = g.state === "live";
    const label = hot ? "Heat Check" : favorite ? "Your team" : "Viewing schedule";
    const teams = [g.away, g.home].filter(t => fav.has(t.abbr)).map(t => t.name || teamName(t.abbr));
    const reason = hot ? [...heat.reasons, ...(favorite ? [`You follow ${teams.join(" and ")}`] : [])].join(" · ") : favorite ? `You follow ${teams.join(" and ")}.` : i ? "Fits after your earlier pick." : picks.length > 1 ? "Fits before your later pick." : "Next available start on your services.";
    const clock = g.intermission ? `${g.period} INT` : g.period === "SO" ? "Shootout" : [g.period, g.clock && g.clock + " left"].filter(Boolean).join(" · ");
    const status = live ? [clock, g.away.score != null && g.home.score != null ? `${g.away.score}–${g.home.score}` : ""].filter(Boolean).join(" · ") : time(g.start);
    return `<a class="guide-pick card" href="${gameHref(g)}">
      <span class="guide-pick-top"><b class="${live ? "live" : ""}">${live ? "Live" : esc(time(g.start))}</b><span>${esc(label)}</span></span>
      ${channelMatchup(g)}
      ${live ? `<span class="guide-pick-status">${esc(status)}</span>` : ""}
      <span class="guide-pick-reason">${esc(reason)}</span>
      <span class="guide-pick-service">${esc(channelService(g))} · ${g.watch.free ? "Free" : "Available"} <span aria-hidden="true">→</span></span>
    </a>`;
  }).join("")}</div></section>`;
}

function channelTimeline(games, fav) {
  const dated = games.filter(g => Number.isFinite(Date.parse(g.start)));
  const undated = games.filter(g => !Number.isFinite(Date.parse(g.start)));
  if (!dated.length) return `<section class="guide-undated"><h2>Start time to be confirmed</h2>${undated.map(g => channelProgram(g, fav)).join("")}</section>`;
  // Align the ruler to a local hour (including half-hour time zones). Rounding program starts down to 15 minutes keeps actual starts in the label.
  const first = new Date(Math.min(...dated.map(g => Date.parse(g.start))));
  first.setMinutes(0, 0, 0);
  const origin = first.getTime();
  const offset = g => Math.floor((Date.parse(g.start) - origin) / GUIDE_SLOT);
  const slots = Math.max(12, ...dated.map(g => offset(g) + 12));
  const stations = new Map();
  for (const g of dated) {
    const access = channelAccess(g), name = channelService(g), key = access + ":" + name;
    if (!stations.has(key)) stations.set(key, { name, access, games: [], links: new Map() });
    const station = stations.get(key);
    station.games.push(g);
    for (const link of g.watch?.links || []) if (link.url) station.links.set(link.name, link.url);
  }
  const order = { have: 0, unknown: 1, need: 2 };
  const favoriteStation = station => station.games.some(g => channelFavorite(g, fav));
  const rows = [...stations.values()].sort((a, b) => order[a.access] - order[b.access] || Number(favoriteStation(b)) - Number(favoriteStation(a)) || a.name.localeCompare(b.name));
  const clock = Array.from({ length: Math.ceil(slots / 4) }, (_, i) => `<span class="guide-hour" style="grid-column:${i * 4 + 2}/span ${Math.min(4, slots - i * 4)}">${esc(time(origin + i * 4 * GUIDE_SLOT))}</span>`).join("");
  const hourLines = laneCount => Array.from({ length: Math.ceil(slots / 4) }, (_, i) => `<span class="guide-hour-line" aria-hidden="true" style="grid-column:${i * 4 + 2};grid-row:1/span ${laneCount}"></span>`).join("");
  const stationRow = station => {
    const ends = [], programs = [];
    // Separate simultaneous broadcasts from one provider into parallel lanes, in start-time order.
    station.games.sort((a, b) => offset(a) - offset(b) || Number(channelFavorite(b, fav)) - Number(channelFavorite(a, fav)));
    for (const g of station.games) {
      const start = offset(g);
      let lane = ends.findIndex(end => end <= start);
      if (lane === -1) lane = ends.length;
      ends[lane] = start + 12;
      programs.push(channelProgram(g, fav, start, lane));
    }
    const links = [...station.links].slice(0, 2);
    return `<div class="guide-row"><div class="guide-station ${station.access}" style="grid-row:1/span ${ends.length}">
      <b>${esc(station.name)}</b><small>${station.games[0].watch?.free ? "Free" : esc(channelAccessLabel[station.access])}</small>
      ${links.map(([name, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name === station.name && station.access === "have" ? "Watch" : name === station.name && station.name.toLowerCase().includes("listings") ? "Listings" : name)} ↗</a>`).join("")}
      </div>${hourLines(ends.length)}${programs.join("")}</div>`;
  };
  return `<section class="channel-guide">
    <div class="guide-title"><h2>Broadcast guide</h2><div class="guide-scroll-buttons"><button class="btn small" type="button" data-guide-scroll="-1" aria-label="Earlier times">←</button><button class="btn small" type="button" data-guide-scroll="1" aria-label="Later times">→</button></div></div>
    <div class="guide-scroll card" tabindex="0" aria-label="Broadcast schedule, scroll horizontally for later times"><div class="guide-grid" data-from="${origin}" style="--slots:${slots}">
      <div class="guide-clock"><div class="guide-station">Service</div>${clock}</div>${rows.map(stationRow).join("")}
    </div></div><p class="guide-note muted small">Times are local. Blocks show approximate three-hour viewing windows. Actual game start times appear on each block.</p>
    ${undated.length ? `<div class="guide-undated"><h2>Start time to be confirmed</h2>${undated.map(g => channelProgram(g, fav)).join("")}</div>` : ""}
  </section>`;
}

// The guide's ruler starts at the first game shown, so a filter or a final horn can move it. Its scroll is kept as a time.
function guideRuler(scroller) {
  const grid = scroller.firstElementChild, clock = grid.querySelector(".guide-clock");
  const slots = +grid.style.getPropertyValue("--slots"), width = clock.offsetWidth - clock.firstElementChild.offsetWidth;
  return { from: +grid.dataset.from, px: width / (slots * GUIDE_SLOT) };
}

let channelFilter = "all", channelRender = 0, channelTyping = false;
// The guide's checkboxes, {mine, wjc}: both off until ticked, then remembered on this device.
const channelPicks = (() => { try { return JSON.parse(localStorage.getItem("channel")) || {}; } catch { return {}; } })();
const channelMine = () => !!channelPicks.mine && favs().size > 0;
// Your teams can be in leagues the league switch isn't on. Otherwise it's Tonight's own request, so the two share a copy.
const channelLeagues = () => withWjc(channelMine() ? ["nhl", "pwhl", ...COLLEGE].filter(lg => [...favs()].some(a => leagueOf(a) === lg)) : shownLeagues());
async function channelView(date, quiet = false) {
  setNav("channel");
  if (!quiet) showLoading("Loading your guide…");
  const routeAtStart = location.hash, leagues = channelLeagues(), render = ++channelRender;
  const active = () => location.hash === routeAtStart && channelRender === render && channelLeagues().join() === leagues.join();
  const query = new URLSearchParams({ leagues: leagues.join(",") });
  if (date) query.set("date", date);
  let days;
  try { days = await fast("/api/games/slates?" + query, () => { if (active()) channelView(date, true); }, quiet); }
  catch (e) { if (active()) paint(failed(e), quiet); return; }
  if (active()) drawChannel(days, leagues, date, quiet);
}

function drawChannel(answer, leagues, date, quiet) {
  const fav = favs(), mine = channelMine(), juniors = !!ME.wjc && !!channelPicks.wjc;
  const days = answer.filter((_, i) => juniors || leagues[i] !== WJC);   // unticked, its days don't steer the arrows either
  const listed = days.flatMap(d => d.games || []).filter(g => g.state !== "postponed" && (!mine || g.league === WJC || channelFavorite(g, fav)))
    .sort((a, b) => (a.start || "Z").localeCompare(b.start || "Z"));
  // What's still to come; once the whole day is over, what was on.
  const over = listed.length > 0 && listed.every(g => g.state === "final");
  const games = over ? listed : listed.filter(g => g.state !== "final" || spoilerHidden(g));   // dropping a hidden game would say it's over
  const available = games.filter(g => channelAccess(g) === "have");
  const uncertain = games.filter(g => channelAccess(g) === "unknown");
  const visible = channelFilter === "all" ? games : channelFilter === "have" ? available : uncertain;
  const day = { date: days[0]?.date, prev: days.map(d => d.prev).filter(Boolean).sort().pop(),
    next: days.map(d => d.next).filter(Boolean).sort()[0] };
  const missing = new Map();
  for (const g of games.filter(g => channelAccess(g) === "need")) {
    const service = channelService(g);
    missing.set(service, (missing.get(service) || 0) + 1);
  }
  const was = quiet ? view.querySelector(".guide-scroll") : null, ruler = was?.scrollLeft > 1 ? guideRuler(was) : null;
  const leftTime = ruler ? ruler.from + was.scrollLeft / ruler.px : null;
  if (!quiet) channelTyping = false;
  paint(`<div class="channel-page"><header class="guide-header"><div><h1>My Hockey Channel</h1><p class="muted">${over && !listed.some(spoilerHidden) ? "All finished" : `${available.length} available · ${uncertain.length} unconfirmed`}</p></div>
    <div class="guide-date"><div class="guide-date-label">${day.date ? esc(fmtDay(day.date, { weekday: "long", month: "long", day: "numeric" })) : "TV guide"}</div>
      <div class="dh-arrows">${day.prev ? `<a href="#/channel/${day.prev}" aria-label="Previous day">←</a>` : ""}${day.next ? `<a href="#/channel/${day.next}" aria-label="Next day">→</a>` : ""}</div></div></header>
    <div class="card channel-controls guide-controls"><label>Show <select id="channel-filter">
      <option value="all"${channelFilter === "all" ? " selected" : ""}>All games</option>
      <option value="have"${channelFilter === "have" ? " selected" : ""}>My services</option>
      <option value="unknown"${channelFilter === "unknown" ? " selected" : ""}>Unconfirmed listings</option>
    </select></label>${fav.size ? `<label class="guide-check"><input type="checkbox" data-channel="mine"${mine ? " checked" : ""}>My teams only</label>` : ""}${
      ME.wjc ? `<label class="guide-check"><input type="checkbox" data-channel="wjc"${juniors ? " checked" : ""}>World Juniors</label>` : ""}<label>Pick a date <input id="channel-date" type="date" min="2000-01-01" max="2099-12-31" value="${esc(day.date || isoDay())}"></label><a href="#/channel">Today</a><a href="#/settings">Manage services</a></div>
    ${days.some(d => d.unavailable) ? '<p class="muted">Some league listings are unavailable right now.</p>' : ""}
    ${over || channelFilter === "unknown" ? "" : channelLineup(games, fav)}
    ${visible.length ? channelTimeline(visible, fav) : `<div class="empty">${mine && !listed.length ? "None of your teams play this day." : `No ${over ? "" : "upcoming "}games match this view.`}</div>`}
    ${visible.some(g => g.league === WJC) ? wjcCredit() : ""}
    ${missing.size ? `<details class="card channel-coverage"><summary>More games with other services</summary>${[...missing].sort((a, b) => b[1] - a[1]).map(([name, count]) => `<div><b>${esc(name)}</b><span>${count} additional game${count === 1 ? "" : "s"}</span></div>`).join("")}<p class="muted small">Listed broadcasts for this day. Coverage can change.</p></details>` : ""}</div>`, quiet);
  const on = listen();
  view.querySelector("#channel-filter").addEventListener("change", e => { channelFilter = e.target.value; drawChannel(answer, leagues, date, true); }, on);
  view.querySelectorAll("[data-channel]").forEach(tick => tick.addEventListener("change", () => {
    channelPicks[tick.dataset.channel] = tick.checked;
    try { localStorage.setItem("channel", JSON.stringify(channelPicks)); } catch { /* this visit only */ }
    if (channelLeagues().join() === leagues.join()) drawChannel(answer, leagues, date, true);
    else channelView(date, true);   // your teams play in other leagues than the ones on screen
  }, on));
  // Browsers report every digit typed as a new date, so typing waits for Enter or leaving the box. A picked day goes at once.
  const box = view.querySelector("#channel-date"), shown = box.value;
  const go = () => {
    channelTyping = false;
    if (!box.value || !box.validity.valid) box.value = shown;
    else if (box.value !== shown) location.hash = "#/channel/" + box.value;
  };
  box.addEventListener("keydown", e => {
    if (e.key === "Enter") go();
    else if (!e.altKey && /^(\d|Arrow(Up|Down)|Backspace|Delete)$/.test(e.key)) channelTyping = true;
  }, on);
  box.addEventListener("change", () => { if (!channelTyping) go(); }, on);
  box.addEventListener("blur", go, on);
  const scroller = view.querySelector(".guide-scroll");
  if (scroller) {
    if (leftTime != null) {
      const now = guideRuler(scroller), left = Math.max(0, (leftTime - now.from) * now.px);
      if (Math.abs(left - scroller.scrollLeft) >= 1) scroller.scrollLeft = left;
    }
    const previous = view.querySelector('[data-guide-scroll="-1"]'), next = view.querySelector('[data-guide-scroll="1"]');
    const buttons = () => {
      previous.disabled = scroller.scrollLeft < 2;
      next.disabled = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2;
    };
    buttons();
    scroller.addEventListener("scroll", buttons, { ...on, passive: true });
    window.addEventListener("resize", buttons, on);
    view.addEventListener("click", e => {
      const button = e.target.closest("[data-guide-scroll]");
      if (button) scroller.scrollBy({ left: Number(button.dataset.guideScroll) * Math.max(120, scroller.clientWidth - 150), behavior: motionOn() ? "smooth" : "instant" });
    }, on);
  }
  // The same test as Tonight: a late puck drop is still "pre" after its start time, and a late game runs past midnight.
  if (games.some(g => g.state === "live" || (g.state === "pre" && Date.parse(g.start) - Date.now() < 30 * 60000))) {
    const again = q => channelTyping ? autoRefresh(again, LIVE_REFRESH) : channelView(date, q);   // not under a half-typed date
    autoRefresh(again, LIVE_REFRESH);
  }
}

let passportSeason = "all";
const seasonOf = date => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 7 ? 1 : 0);
async function passportView(quiet = false) {
  setNav("passport");
  if (!quiet) showLoading("Loading your passport…");
  const routeAtStart = location.hash;
  let entries;
  try { entries = await fast("/api/passport", () => passportView(true), quiet); }
  catch (e) { if (location.hash === routeAtStart) paint(failed(e), quiet); return; }
  if (location.hash !== routeAtStart) return;
  const seasons = [...new Set(entries.map(e => seasonOf(e.game.date)))].sort((a, b) => b - a);
  if (passportSeason !== "all" && !seasons.includes(Number(passportSeason))) passportSeason = "all";
  if (passportSeason !== "all") entries = entries.filter(e => seasonOf(e.game.date) === Number(passportSeason));
  const games = entries.map(e => e.game);
  const visible = games.filter(g => !spoilerHidden(g));
  const teamsSeen = new Set(games.flatMap(g => [g.away.abbr, g.home.abbr]));
  const favorite = (ME.settings.favorites || [])[0];
  const favoriteGames = visible.filter(g => [g.away.abbr, g.home.abbr].includes(favorite) && g.away.score != null && g.home.score != null);
  const wins = favoriteGames.filter(g => (g.away.abbr === favorite ? g.away.score - g.home.score : g.home.score - g.away.score) > 0).length;
  const arenas = new Set(entries.filter(e => e.mode === "arena").map(e => e.game.venue).filter(Boolean));
  const goals = visible.reduce((sum, g) => sum + (g.away.score ?? 0) + (g.home.score ?? 0), 0);
  const stats = [[games.length, "Games logged"], [teamsSeen.size, "Teams seen"], [goals, "Total scoreboard goals"], [entries.filter(e => e.mode === "arena").length, "Attended in person"], [arenas.size, "Known arenas visited"], [visible.filter(g => ["OT", "SO"].includes(g.outcome)).length, "Overtime / shootout"]];
  const ties = favoriteGames.filter(g => g.away.score === g.home.score).length;
  if (favorite) stats.push([`${wins}–${favoriteGames.length - wins - ties}${ties ? `–${ties}` : ""}`, `${teamName(favorite)} record when logged`]);
  paint(`<h1>Hockey Passport</h1><p class="muted">Your private viewing journal. Open a completed game to log it as watched or attended.</p>
    <div class="card channel-controls"><label>Season <select id="passport-season"><option value="all">All seasons</option>${seasons.map(y => `<option value="${y}"${passportSeason === String(y) ? " selected" : ""}>${y}–${String(y + 1).slice(-2)}</option>`).join("")}</select></label><a href="#/">Find games</a></div>
    <div class="card passport-stats">${stats.map(([n, label]) => `<div><b>${esc(n)}</b><span class="muted">${esc(label)}</span></div>`).join("")}</div>
    <h2>My games</h2><div class="card">${entries.map(({game: g, mode}) => `<div class="passport-entry"><a href="${gameHref(g)}"><span class="passport-marks">${mark(g.away.abbr)} ${mark(g.home.abbr)}</span><span><b>${esc(teamName(g.away.abbr))} @ ${esc(teamName(g.home.abbr))}</b><span class="muted small">${esc(shortDate(g.date))} · ${mode === "arena" ? "In person" : "TV"}${spoilerHidden(g) ? "" : ` · ${g.away.score ?? "–"}–${g.home.score ?? "–"}`}</span></span></a><button class="linkish" data-remove-passport="${g.id}" data-league-id="${esc(g.league)}" aria-label="Remove game from passport">Remove</button></div>`).join("") || '<div class="empty">Your first game awaits. <a href="#/">Find a game</a></div>'}</div>`, quiet);
  const on = listen();
  view.querySelector("#passport-season").addEventListener("change", e => {
    passportSeason = e.target.value;
    passportView();
  }, on);
  view.addEventListener("click", async e => {
    const button = e.target.closest("[data-remove-passport]");
    if (!button) return;
    button.disabled = true;
    try {
      await api("/api/passport", { method: "POST", body: JSON.stringify({ mode: "", league: button.dataset.leagueId, id: Number(button.dataset.removePassport) }) });
      if (location.hash === routeAtStart) passportView(true);
    } catch (error) {
      button.disabled = false;
      toast(error.detail || "Couldn't remove that game. Try again.", true);
    }
  }, on);
}

async function tonightView(date, quiet = false) {
  setNav("tonight");
  if (!quiet) { showLoading(`Loading games…`); heroAt = 0; }
  const leagues = withWjc(shownLeagues());
  let days, mineData = null, tiles = [];
  try {
    const mine = date ? null : loadMyTeams();
    const again = () => tonightView(date, true);
    const lately = date ? null : fast(`/api/happened?leagues=${shownLeagues().join(",")}`, again, quiet).catch(() => null);
    // The server resolves one hockey day for every league, including late games.
    const query = new URLSearchParams({ leagues: leagues.join(",") });
    if (date) query.set("date", date);
    days = await fast("/api/games/slates?" + query, again, quiet);
    mineData = await mine;
    tiles = (await lately)?.tiles?.filter(t => !spoilerHidden(t.game)) || [];
  } catch (e) {
    view.innerHTML = failed(e);
    return;
  }
  const fav = favs();
  const order = g => ({ live: 0, pre: 1, postponed: 2, final: 3 }[g.state] ?? 1);
  const section = (title, list) => list.length ? `<h2>${title}</h2><div class="card slate">${list.map(g => gameCard(g, fav)).join("")}</div>` : "";
  // Games of teams with a card up top aren't listed again below it.
  const carded = new Set(date ? [] : (mineData?.teams || []).filter(c => leagues.includes(c.league)).map(c => c.abbr));
  const slate = (day, league) => {
    const games = (day.games || []).filter(g => !carded.has(g.away.abbr) && !carded.has(g.home.abbr));
    const mine = games.filter(g => fav.has(g.away.abbr) || fav.has(g.home.abbr));
    const rest = games.filter(g => !mine.includes(g));
    rest.sort((x, y) => order(x) - order(y) || (x.start || "").localeCompare(y.start || ""));
    const head = leagues.length > 1 ? `<div class="league-head ${league}">${LEAGUE_NAME[league]}</div>` : "";
    if (day.unavailable) return head + `<div class="empty">Couldn't load ${LEAGUE_NAME[league]} games right now. Try again in a minute.</div>`;
    if (!(day.games || []).length && day.break) return breakCard(day.break, "#/day/");   // Christmas: say why, and what's next
    if (!(day.games || []).length) return (LEAGUE === "both" && isCollege(league)) || league === WJC ? "" : head + `<div class="empty">No ${LEAGUE_NAME[league]} games this day.</div>`;
    if (folded(league)) {   // the heading is the drop-down: a busy college night folds away in one tap
      const n = day.games.length, yours = mine.length ? ` · ${mine.length} of yours` : "";
      return `<details class="league-fold" data-fold="${league}"${foldIsOpen(league) ? " open" : ""}>
        <summary class="league-head ${league}">${esc(LEAGUE_TITLE[league])}<span class="lf-count">${n} game${n > 1 ? "s" : ""}${yours}</span></summary>
        ${section("Your teams", mine)}${section(mine.length ? "Around college hockey" : "All games", rest)}${league === WJC ? wjcCredit() : ""}</details>`;
    }
    return head + section("Your teams", mine) + section(mine.length ? "Around the league" : "All games", rest);
  };
  const dates = days.map(d => d.date).filter(Boolean);
  const day = { date: days[0].date || dates[0],
    // Arrows step to the nearest day with a game in any shown league.
    prev: days.map(d => d.prev).filter(Boolean).sort().pop(), next: days.map(d => d.next).filter(Boolean).sort()[0] };
  paint(`
    <div id="getapp">${BANNER}</div>
    ${dayHead(day, days.flatMap(d => d.games || []))}
    ${heroes(mineData, leagues, days.flatMap(d => d.games || []))}
    ${(n => n ? `<div class="spoil-note">🙈 Spoiler-free: ${n} game${n > 1 ? "s" : ""} hidden. Open one to reveal it when you've watched.</div>` : "")(days.flatMap(d => d.games || []).filter(spoilerHidden).length)}
    ${date ? "" : heatCheck(days.flatMap(d => d.games || []), fav)}
    ${happenedRow(tiles)}
    ${days.map((d, i) => [d, leagues[i]]).sort(([, a], [, b]) => (b === WJC) - (a === WJC)).map(([d, lg]) => slate(d, lg)).join("")}`, quiet);
  const on = listen();
  view.addEventListener("toggle", e => {
    const f = e.target.dataset?.fold;
    if (f) try { localStorage.setItem(foldKey(f), e.target.open ? "1" : "0"); } catch { /* fine */ }
  }, { ...on, capture: true });
  // The dots under swipeable team cards follow the card in view. scroll doesn't bubble: listen on its way down.
  view.addEventListener("scroll", e => {
    const strip = e.target;
    if (!strip.matches?.(".heroes.many")) return;
    heroAt = Math.round(strip.scrollLeft / (strip.firstElementChild.offsetWidth + 10));
    view.querySelectorAll(".hero-dots span").forEach((d, j) => d.classList.toggle("on", heroAt === j));
  }, { ...on, capture: true, passive: true });
  bannerClicks(on);
  view.querySelector(".hap")?.addEventListener("wheel", hapWheel, { ...on, passive: false });
  view.addEventListener("click", e => {
    const b = e.target.closest("[data-hap]");
    if (!b || e.metaKey || e.ctrlKey || e.shiftKey) return;   // a new-tab click on a goal still gets a tab
    e.preventDefault();
    if (b.dataset.hap === "recap") { const t = tiles.find(x => x.recap === b.dataset.clip); if (t) openClip(t.recap, gameFilms({ video: { recap: t.recap } }, t.game)); }
    else openClip(b.dataset.clip, tiles.filter(t => t.kind === "goal"));
  }, on);
  // One banner at a time: Wrapped in its week (Dec 24 - Jan 10), then getting the app / alerts, then what's new.
  // Wrapped's needs no checks, so it goes up straight away rather than waiting on the push-permission check.
  const showBanner = next => { const box = document.getElementById("getapp"); if (box && next !== BANNER) { BANNER = next; box.innerHTML = next; } };
  const wrap = wrappedBanner();
  if (wrap) showBanner(wrap);
  else getAppBanner().then(html => showBanner(html || newBanner()));
  const all = days.flatMap(d => d.games || []);
  // Warm your team cards' game pages on the server, so tapping one opens straight away.
  if (!quiet) setTimeout(() => (mineData?.teams || []).forEach(c => {
    const g = all.find(x => x.away.abbr === c.abbr || x.home.abbr === c.abbr);
    if (g && g.state !== "postponed") fetch(gameApi(g.league || "nhl", g.id)).catch(() => {});
  }), 1500);
  if (all.some(g => g.state === "live" || (g.state === "pre" && Date.parse(g.start) - Date.now() < 30 * 60000))) {
    autoRefresh(q => tonightView(date, q), LIVE_REFRESH);
  }
}

// The Christmas break (sog/holiday.py `break`, on an empty NHL day): why there are no games, when they're back and the
// World Juniors if they're about to start. Takes the empty day's place, so a normal day never sees it.
function breakCard(b, base) {
  const day = iso => fmtDay(iso, { weekday: "long", month: "short", day: "numeric" });
  const short = iso => fmtDay(iso, { month: "short", day: "numeric" });
  const back = b.back ? `<a class="xm-row" href="${base}${b.back.date}"><span><b>Back ${esc(short(b.back.date))}</b> · ${b.back.n} game${b.back.n === 1 ? "" : "s"}${b.back.first ? `, first at ${esc(time(b.back.first))}` : ""}</span><span aria-hidden="true">→</span></a>` : "";
  const w = b.wjc, wg = w?.game;
  const wjc = w ? `<a class="xm-row" href="#/picks/${w.date}"><span><b>World Juniors start ${esc(short(w.date))}</b> · ${esc(TEAMS[wg.away]?.code || wg.away)} vs ${esc(TEAMS[wg.home]?.code || wg.home)}, ${esc(time(wg.start))}<i>Make your picks</i></span><span aria-hidden="true">→</span></a>` : "";
  const wrap = ME?.wrapped?.banner ? `<a class="xm-row" href="#/wrapped"><span><b>Your ${ME.wrapped.year} Pick'em Wrapped</b> · your year, made to screenshot</span><span aria-hidden="true">→</span></a>` : "";
  return `<div class="card xmas"><div class="xm-k">Christmas break</div>
    <p class="xm-h">${b.back ? `No NHL games until ${esc(day(b.back.date))}.` : "No NHL games for the holidays."}</p>${back}${wjc}${wrap}</div>`;
}

// ---- Pick'em Wrapped (#/wrapped, sog/wrapped.py) ---------------------------------------------------
// Your year in Pick'em. The card at the top is the one to screenshot: always dark, in the colour of the team you picked
// most, numbers big. The rest of the year sits under it. Opens on Dec 24 (the server says when, /api/me `wrapped`).
function wrappedBanner() {
  const w = ME?.wrapped;
  let seen = false;
  try { seen = !!localStorage.getItem(`wrappedSeen${w?.year}`); } catch { /* fine */ }
  if (!w?.banner || seen) return "";
  return `<div class="newbar wrapbar"><span class="pill info">${w.year}</span><span><b>Your Pick'em Wrapped is here</b></span>
    <a class="btn small primary" href="#/wrapped">See your year</a><button class="x" id="wrapbar-x" aria-label="Dismiss">×</button></div>`;
}

async function wrappedView(year, quiet = false) {
  setNav("picks");
  if (!quiet) showLoading("Wrapping up your year…");
  let w;
  try { w = await fast(`/api/wrapped${/^\d{4}$/.test(year || "") ? `?year=${year}` : ""}`, () => wrappedView(year, true), quiet); }
  catch (e) { view.innerHTML = e.status === 404 ? `${backLink("#/picks", "Pick'em")}<div class="empty">Your Wrapped opens on December 24.</div>` : failed(e); return; }
  try { localStorage.setItem(`wrappedSeen${w.year}`, "1"); } catch { /* fine */ }
  if (BANNER.includes("wrapbar")) BANNER = "";
  if (w.empty) {
    view.innerHTML = `${backLink("#/picks", "Pick'em")}<h1>${w.year} Wrapped</h1>
      <div class="empty">You didn't make any picks in ${w.year}. Pick'em is open every night: next year's Wrapped is yours to fill.</div>`;
    return;
  }
  const team = abbr => esc(teamName(abbr));
  const short = iso => esc(fmtDay(iso, { month: "short", day: "numeric" }));
  const ml = n => (n > 0 ? `+${n}` : `${n}`);
  // The card wears your team (your first favourite in Pick'em's leagues, like the app's colours), not the team you
  // happened to pick most; with no favourite there, the most-picked one.
  const mine = (ME?.settings?.favorites || []).find(a => TEAMS[a] && ["nhl", "pwhl"].includes(leagueOf(a)));
  const fav = mine || w.most_picked.team, colour = TEAMS[fav]?.color || "#3a3f47";
  const top = w.pools[0];
  const tile = (big, label) => `<div class="wr-tile"><b>${big}</b><span>${label}</span></div>`;
  const line = (k, v) => v ? `<li><span>${k}</span><b>${v}</b></li>` : "";
  const finish = p => `${ordinal(p.place)} of ${p.of} in ${esc(p.name)}` + (!p.other ? "" : p.place === 1
    ? (p.pts > p.other.pts ? `, ${p.pts - p.other.pts} point${p.pts - p.other.pts === 1 ? "" : "s"} clear` : ", tied for the lead")
    : `, ${p.other.pts - p.pts} behind ${esc(p.other.name)}`);
  view.innerHTML = `${backLink("#/picks", "Pick'em")}
    <div class="wrap-card" style="--c:${esc(colour)}">
      <div class="wr-head"><div><div class="wr-k">Shots on Goal · Pick'em</div><div class="wr-year">${w.year}</div>
        <div class="wr-name">${esc(w.name)}'s year</div></div>${mark(fav, true)}</div>
      <div class="wr-big"><b>${w.pct}%</b><span>of your picks were right · ${w.right} of ${w.picks} · ${w.pts} point${w.pts === 1 ? "" : "s"}</span></div>
      <div class="wr-tiles">${tile(`🔥 ${w.best_run}`, "right in a row")}${w.perfect ? tile(`⭐ ${w.perfect}`, `perfect night${w.perfect === 1 ? "" : "s"}`) : tile(`🗓 ${w.nights}`, `night${w.nights === 1 ? "" : "s"} picked`)}
        ${tile(`${LOCK_ICON} ${w.locks.right}–${w.locks.wrong}`, "lock record")}${tile(`⚡ ${w.upsets}`, `underdog win${w.upsets === 1 ? "" : "s"}`)}</div>
      <ul class="wr-lines">
        ${line("Most reliable team", w.best_team ? `${team(w.best_team.team)}, right ${w.best_team.right} of ${w.best_team.of} times you backed them` : "")}
        ${line("Wildest call", w.wildest ? `${team(w.wildest.team)} won at ${ml(w.wildest.ml)} · ${short(w.wildest.date)}` : "")}
        ${line("Pick'em finish", top ? finish(top) : "")}
      </ul>
      <div class="wr-foot">shotsongoal · picking since ${short(w.first)}</div>
    </div>
    <p class="help wr-hint">Screenshot the card for the group chat.</p>
    <h2>More from your year</h2>
    <div class="card"><ul class="wr-more">
      ${line("Least reliable team", w.worst_team ? `${team(w.worst_team.team)}, right ${w.worst_team.right} of ${w.worst_team.of} times you backed them` : "")}
      ${line("Team you picked most", `${team(w.most_picked.team)}, ${w.most_picked.n} time${w.most_picked.n === 1 ? "" : "s"}`)}
      ${line("Best night", `${short(w.best_night.date)}: ${w.best_night.right} right of ${w.best_night.of}`)}
      ${w.pools.slice(1).map(p => line(`${esc(p.name)} finish`, finish(p))).join("")}
    </ul></div>
    <p class="help">The group made ${w.group.picks} picks between ${w.group.people} of you this year.${ME?.settings?.spoilers?.teams?.length || Object.keys(ME?.settings?.spoilers?.games || {}).length ? " Spoiler-free is on, so picks from today and yesterday aren't counted here yet." : ""}</p>`;
}

// ---- Pick'em -----------------------------------------------------------------------------------
// Pick a winner for every game before puck drop. Padlock = lock of the night: doubles that pick's points if right, nothing if wrong.
// "Lock" means only that here: picks *close* at puck drop.
// Friends' picks show once a game starts. Scores follow spoiler-free like everywhere else.
// Pick'em's line under the day: how many games, and how many are left to pick (or that they're all in).
function pickLine(games) {
  if (!games.length) return "";
  const now = new Date().toISOString(), open = games.filter(g => g.state === "pre" && g.start && g.start > now);
  const left = open.filter(g => !g.mine).length, sep = `<span aria-hidden="true">·</span>`;
  return `${games.length} game${games.length > 1 ? "s" : ""}${sep}${left ? `<b>${left} to pick</b>` : open.length ? "All picked" : "Picks closed"}`;
}
async function pickemView(date, quiet = false) {
  setNav("picks");
  if (!quiet) showLoading(`Loading Pick'em…`);
  const leagues = withWjc(shownLeagues());
  let d, hidden, rivals;
  try {
    [d, hidden, rivals] = await Promise.all([
      fast(`/api/pickem?leagues=${leagues.join(",")}${date ? `&date=${encodeURIComponent(date)}` : ""}`, () => pickemView(date, true), quiet),
      hiddenToday().catch(() => []),
      fast(`/api/pickem/rivals?leagues=${leagues.join(",")}`, () => pickemView(date, true), quiet).catch(() => null)]);   // the page works without it
  } catch (e) { view.innerHTML = failed(e); return; }
  const code = abbr => TEAMS[abbr]?.code || abbr;
  const now = new Date().toISOString();
  const begun = g => g.state !== "pre" || (g.start && g.start <= now);
  const poolOf = lg => isCollege(lg) ? "college" : lg === WJC ? "wjc" : "pro";
  // A pick button fits ~6 letters on a phone: a longer school goes by its short code ("Northeastern" -> "NE"), not "North…".
  const pickName = abbr => { const n = teamName(abbr), c = TEAMS[abbr]?.code || "";
    return leagueOf(abbr) === WJC ? c || n : isCollege(leagueOf(abbr)) && n.length > 6 && c && c.length <= 5 ? c : n; };   // national teams: always the IIHF code
  const rowOf = g => {
    const hide = spoilerHidden(g), k = spKey(g), started = begun(g);
    SPOIL_GAMES.set(k, g);
    const done = g.state === "final" && !hide;
    const o = oddsOn() && !hide ? g.odds : null;
    const side = t => {
      const on = g.mine === t.abbr;
      const res = on && done && g.won != null ? (g.won ? " won" : " lost") : "";
      return `<button class="pk${on ? " on" : ""}${res}" data-pick="${t.abbr}" data-k="${esc(k)}" ${started ? "disabled" : ""}>${mark(t.abbr)}${!hide && g.state !== "pre" && t.score != null ? `<b class="pk-sc">${t.score}</b>` : `<span class="pk-nm">${esc(pickName(t.abbr))}</span>`}</button>`;
    };
    // Before puck drop: each team's win chance under its button, "2×" on the underdog while the upset bonus is on.
    const pct = t => {
      const dog = g.bonus && o.fav && o.fav !== t.abbr;
      return `<span class="${dog ? "dog" : ""}">${t === g.home ? o.home_pct : o.away_pct}%${dog ? " · 2× if right" : ""}</span>`;
    };
    const chances = o?.away_pct && !started ? `<div class="pick-odds">${pct(g.away)}<span></span>${pct(g.home)}</div>`
      : g.medal ? `<div class="pick-friends medal">🏅 ${esc(g.round)} · <b>2×</b> if right</div>` : "";
    const mid = hide ? "🙈" : g.state === "live" ? `<span class="live">LIVE</span>` : g.state === "final" ? "Final"
      : g.state === "postponed" ? "Postponed" : g.start ? esc(time(g.start)) : "TBD";
    const friends = (g.picks || []).filter(p => !p.me);
    // Rivalries: after puck drop, how the group split. Who picked whom gives nothing away, so spoiler-free keeps it.
    const split = () => {
      const all = g.picks || [], a = all.filter(p => p.team === g.away.abbr).length, h = all.length - a;
      if (all.length < 2) return "";
      if (!a || !h) return `<div class="pick-split one">All ${all.length} picked ${esc(code(a ? g.away.abbr : g.home.abbr))}</div>`;
      const hc = TEAMS[g.home.abbr]?.color || "var(--accent)", ac = apart(TEAMS[g.away.abbr]?.color || "var(--muted)", hc);
      return `<div class="pick-split" aria-label="${a} picked ${esc(teamName(g.away.abbr))}, ${h} picked ${esc(teamName(g.home.abbr))}"><span>${esc(code(g.away.abbr))} <b>${a}</b></span>
        <i style="--a:${a};--h:${h};--ac:${ac};--hc:${hc}"></i><span><b>${h}</b> ${esc(code(g.home.abbr))}</span></div>`;
    };
    // Once final, how your pick scored, step by step when there's more than 1 point in it: a locked pick always says what the lock did.
    const scored = done && g.won != null && (g.lock || g.pts > 1);
    const how = !scored ? "" : !g.won ? `<span class="lk-line">${LOCK_ICON} Your lock missed: 0 points, same as any wrong pick.</span>`
      : g.lock ? `<span class="lk-line">${LOCK_ICON} Your lock hit: ${g.pts / 2}${g.pts > 2 ? (g.medal ? " for a medal game" : " for the upset") : " for the pick"} × 2 = <b>${g.pts} points</b>.</span>`
      : ` You got <b>${g.pts} points</b>.`;
    const upset = o?.upset && done ? `<div class="pick-friends"><span class="upset">⚡ Upset!</span>${how}</div>`
      : how ? `<div class="pick-friends">${how}</div>` : "";
    return `<div class="pick-row">
      <div class="pick-line">${side(g.away)}<div class="pick-mid">${mid}</div>${side(g.home)}
        <button class="lockbtn${g.lock ? " on" : ""}" data-lockk="${esc(k)}" data-pool="${poolOf(g.league)}" ${started ? "disabled" : ""} aria-pressed="${g.lock}" title="Lock of the night" aria-label="Lock of the night">${LOCK_ICON}</button></div>
      ${chances}
      ${started ? split() : ""}
      ${started && friends.length ? `<div class="pick-friends">${friends.map(p => `${esc(p.name)} ${esc(code(p.team))}${p.lock ? ` ${LOCK_ICON}` : ""}`).join(" · ")}</div>`
        : !started && g.count > (g.mine ? 1 : 0) ? `<div class="pick-friends">${g.count - (g.mine ? 1 : 0)} friend${g.count - (g.mine ? 1 : 0) > 1 ? "s have" : " has"} picked</div>` : ""}
      ${upset}
    </div>`;
  };
  // The games: the pros together, then each college league folded under its heading like Tonight (your teams first).
  // With only one kind showing, no headings at all.
  const fav = favs();
  const pro = d.games.filter(g => !folded(g.league)), folds = [...COLLEGE, WJC].filter(lg => d.games.some(g => g.league === lg));
  const college = folds.filter(isCollege), wjcOn = folds.includes(WJC);
  const proName = leagues.filter(l => !folded(l)).map(l => LEAGUE_NAME[l]).join(" & ");
  const proRows = pro.length ? `${folds.length ? `<div class="league-head nhl">${esc(proName)}</div>` : ""}<div class="card picks">${pro.map(rowOf).join("")}</div>` : "";
  // During the tournament World Juniors goes first: the NHL is on every night, this is the special event.
  let rows = wjcOn ? "" : proRows;
  for (const lg of folds) {
    const games = d.games.filter(g => g.league === lg).sort((x, y) => (fav.has(y.away.abbr) || fav.has(y.home.abbr)) - (fav.has(x.away.abbr) || fav.has(x.home.abbr)));
    const picked = games.filter(g => g.mine).length;
    rows += `<details class="league-fold" data-fold="${lg}"${foldIsOpen(lg, "picks:") ? " open" : ""}>
      <summary class="league-head ${lg}">${esc(LEAGUE_TITLE[lg])}<span class="lf-count">${games.length} game${games.length > 1 ? "s" : ""}${picked ? ` · ${picked} picked` : ""}</span></summary>
      <div class="card picks">${games.map(rowOf).join("")}</div>${lg === WJC ? wjcCredit() : ""}</details>`;
    if (lg === WJC) rows += proRows;
  }
  // One table per pool (the pros, college): they score differently, so they never mix. Both showing = a switch.
  const POOL_NAME = { pro: proName || "NHL & PWHL", college: "College", wjc: "World Juniors" };
  // Pts = right picks + ⚡ upsets (1 more each) + what locks added, so the columns add up to the total.
  // The lock column shows once anyone in the table has played a lock: "+26" with the lock record under it ("20/37" right).
  const table = (list, upsets, pool) => {
    if (!list.length) return `<div class="card"><div class="empty">No results yet. Make some picks!</div></div>`;
    const locks = list.some(r => r.lock_w + r.lock_l);
    const lockCell = r => r.lock_w + r.lock_l
      ? `<td class="upsets lockcol">+${r.lock_pts}<small title="Locks right">${r.lock_w}/${r.lock_w + r.lock_l}</small></td>`
      : `<td class="upsets lockcol"><span class="muted">–</span></td>`;
    const sum = ["1 per right pick", upsets ? "⚡ 1 more per upset" : "", pool === "wjc" ? "double in a medal game" : "", locks ? `${LOCK_ICON} lock bonus (under it: locks right/played)` : ""].filter(Boolean);
    return `<div class="card"><table class="board"><tr><th></th><th>Name</th><th>Pts</th><th>Right–<wbr>wrong</th>${upsets ? `<th class="ico" title="Upsets: right picks on an underdog that won" aria-label="Upsets">⚡</th>` : ""}${locks ? `<th class="ico lk" title="Lock bonus: extra points from the lock of the night" aria-label="Lock bonus">${LOCK_ICON}</th>` : ""}</tr>
    ${list.map((r, i) => `<tr class="${r.me ? "me" : ""}"><td class="muted">${i + 1}</td><td>${esc(r.name)}${r.me ? " (you)" : ""}${r.streak >= 3 ? ` <span class="streak" title="${r.streak} right in a row">🔥${r.streak}</span>` : ""}</td><td><b>${r.pts}</b></td><td>${r.w}–${r.l}</td>${upsets ? `<td class="upsets">${r.upsets || `<span class="muted">–</span>`}</td>` : ""}${locks ? lockCell(r) : ""}</tr>`).join("")}</table>
    ${sum.length > 1 ? `<p class="board-sum">Pts = ${sum.join(" + ")}</p>` : ""}</div>`;
  };
  // The World Juniors table shows once it has something: games that day or results (not a week before the opener).
  const pools = Object.keys(d.boards).filter(p => p !== "wjc" || wjcOn || d.boards.wjc.table.length);
  let boardPick = pools[0];
  try { const p = localStorage.getItem("pickBoard"); if (pools.includes(p)) boardPick = p; } catch { /* fine */ }
  // Rivalries: "if it ended now". Live games count for whoever picked the team ahead (tied games for nobody yet), scored
  // like a final (upset, medal game and lock doubles), and added to this week's table to show who'd move.
  const ifNow = p => {
    const live = d.games.filter(g => g.state === "live" && !spoilerHidden(g) && poolOf(g.league) === p && g.picks?.length);
    if (!live.length) return "";
    // Keyed by the server's per-person number (k): two friends can share a nickname.
    const people = new Map(d.boards[p].week.map((r, i) => [r.k, { name: r.name, me: r.me, week: r.pts, was: i + 1, live: 0 }]));
    let tied = 0;
    for (const g of live) {
      const a = g.away.score, h = g.home.score;
      if (a == null || h == null || a === h) { tied++; continue; }
      const ahead = a > h ? g.away.abbr : g.home.abbr, double = g.medal || (g.bonus && g.odds?.fav && g.odds.fav !== ahead);
      for (const x of g.picks) {
        const r = people.get(x.k) || people.set(x.k, { name: x.name, me: x.me, week: 0, was: null, live: 0 }).get(x.k);
        if (x.team === ahead) r.live += (double ? 2 : 1) * (x.lock ? 2 : 1);
      }
    }
    // Level on points: the week table's own order (its tie-breaks), so nobody "moves" without scoring.
    const list = [...people.values()].sort((x, y) => (y.week + y.live) - (x.week + x.live) || (x.was ?? 1e9) - (y.was ?? 1e9) || y.live - x.live || x.name.localeCompare(y.name));
    if (!list.some(r => r.live)) return "";
    const moves = d.boards[p].week.length > 0;
    const move = (r, i) => !r.was ? `<span class="mv up">new</span>` : r.was > i + 1 ? `<span class="mv up">▲${r.was - i - 1}</span>`
      : r.was < i + 1 ? `<span class="mv down">▼${i + 1 - r.was}</span>` : `<span class="muted">–</span>`;
    return `<h2>If tonight ended now</h2><div class="card"><table class="board ifnow"><tr><th></th><th>Name</th><th>Live</th><th>Week</th>${moves ? "<th></th>" : ""}</tr>
      ${list.map((r, i) => `<tr class="${r.me ? "me" : ""}"><td class="muted">${i + 1}</td><td>${esc(r.name)}${r.me ? " (you)" : ""}</td><td>${r.live ? `+${r.live}` : `<span class="muted">0</span>`}</td><td><b>${r.week + r.live}</b></td>${moves ? `<td>${move(r, i)}</td>` : ""}</tr>`).join("")}</table>
      <p class="board-sum">${live.length} live game${live.length > 1 ? "s" : ""}: a pick counts if its team is ahead right now${tied ? ` (${tied} tied, so ${tied > 1 ? "they count" : "it counts"} for nobody yet)` : ""}.${moves ? " ▲▼ = places moved in this week's table." : ""}</p></div>`;
  };
  const tables = p => {
    const b = d.boards[p], last = b.last?.table || [], best = last[0], meLast = last.find(r => r.me);
    const perfect = r => r.w >= 3 && !r.l ? " ⭐" : "";
    const lastLine = best ? `<div class="card pad small"><b>${esc(shortDate(b.last.date))}</b>: ${esc(best.name)} went ${best.w} for ${best.w + best.l}${perfect(best)}${meLast && meLast !== best ? `, you went ${meLast.w} for ${meLast.w + meLast.l}${perfect(meLast)}` : ""}.</div>` : "";
    const run = b.me || {}, record = [run.streak >= 2 ? `<span class="rec"><b>🔥 ${run.streak}</b> right in a row</span>` : "",
      run.best >= 3 ? `<span class="rec"><b>${run.best}</b> your best run</span>` : "",
      run.perfect ? `<span class="rec"><b>⭐ ${run.perfect}</b> perfect night${run.perfect > 1 ? "s" : ""}</span>` : ""].filter(Boolean).join("");
    return `${record ? `<div class="card pad recs">${record}</div>` : ""}
      ${ifNow(p)}${lastLine ? `<h2>Last results</h2>${lastLine}` : ""}
      <h2>This week</h2>${table(b.week, p === "pro", p)}
      <h2>Season ${esc(b.season)}${pools.length > 1 || leagues.length > 1 ? "" : ` · ${LEAGUE_NAME[leagues[0]]}`}</h2>${table(b.table, p === "pro", p)}
      ${rivalsBlock(rivals?.[p])}`;
  };
  const hid = hidden.filter(g => g.state === "final" && leagues.includes(g.league || "nhl"));
  view.innerHTML = `
    ${dayHead(d, d.games, { base: "#/picks/", label: "Pick'em", line: pickLine(d.games) })}
    <p class="help">Tap who wins: <b>1 point</b> for every one you get right${pro.some(g => g.bonus) ? `, or <b>2 points</b> if they win as the underdog (marked <b>2×</b>)` : ""}. <b>${LOCK_ICON} Lock of the night:</b> once a night, tap the padlock on the pick you're surest of. If it's right it counts <b>double</b> (2 points, or 4 on an upset); if it's wrong it's 0, same as any miss, so it never costs you anything. Picks close at puck drop.${college.length ? ` College gets its own lock and table; no underdog bonus there, and a tie counts as wrong.` : ""}${wjcOn ? ` World Juniors has its own lock and table too, and a right pick in a medal game counts <b>double</b>.` : ""}</p>
    <div class="pick-clock" id="pickclock"></div>
    <div class="pick-dice"><button class="btn small primary" id="flick" hidden>🏒 Flick your picks</button><button class="btn small" id="dice" hidden></button></div>
    ${d.unavailable?.length ? `<p class="notice">Games unavailable for ${esc(d.unavailable.map(lg => LEAGUE_NAME[lg]).join(", "))}.</p>` : ""}
    ${rows || (d.break ? breakCard(d.break, "#/picks/") : d.unavailable?.length ? "" : `<div class="empty">No games this day.</div>`)}
    ${hid.length ? `<h2>The table</h2>${spoilCover(hid, "The Pick'em table")}` : `
      ${pools.length > 1 ? `<div class="seg seg-top" role="tablist" style="margin-top:22px">${pools.map(p => `<button data-board="${p}" class="${p === boardPick ? "on" : ""}">${esc(POOL_NAME[p])}</button>`).join("")}</div>` : ""}
      <div id="boards">${tables(boardPick)}</div>`}
    <p class="help">You show up as <b>${esc(d.name)}</b>. <a href="#/settings">Change your name in Settings</a>.</p>`;
  const send = async (g, team, lock) => {
    try {
      await api("/api/pickem", { method: "POST", body: JSON.stringify({ league: g.league || "nhl", id: g.id, date: g.date, team, lock }) });
    } catch (e) { toast(e.detail || "Couldn't save that pick. Try again.", true); }
    pickemView(date, true);
  };
  view.querySelectorAll("[data-pick]").forEach(btn => btn.addEventListener("click", () => {
    const g = SPOIL_GAMES.get(btn.dataset.k);
    const team = g.mine === btn.dataset.pick ? null : btn.dataset.pick;  // tap your pick again to clear it
    btn.closest(".pick-line").querySelectorAll(".pk").forEach(x => x.classList.toggle("on", x === btn && !!team));
    send(g, team, team ? g.lock : false);
  }));
  view.querySelectorAll("[data-lockk]").forEach(btn => btn.addEventListener("click", () => {
    const g = SPOIL_GAMES.get(btn.dataset.lockk);
    if (!g.mine) { toast("Pick a team for this game first", true); return; }
    view.querySelectorAll(`.lockbtn[data-pool="${btn.dataset.pool}"]`).forEach(x => x.classList.toggle("on", x === btn && !g.lock));
    send(g, g.mine, !g.lock);
  }));
  // 🎲 Pick for me: every game you haven't picked that hasn't started, in the sections that are open (fold a college
  // league away to leave it out). The server leans on the odds where there are any, else flips a coin.
  const dice = document.getElementById("dice");
  const open = lg => !folded(lg) || view.querySelector(`details[data-fold="${lg}"]`)?.open;
  const unpicked = () => d.games.filter(g => !g.mine && g.state === "pre" && !begun(g) && open(g.league || "nhl"));
  const flick = document.getElementById("flick");
  const diceLabel = () => { const n = unpicked().length; dice.hidden = flick.hidden = !n; dice.parentElement.hidden = !n;
    dice.textContent = `🎲 Pick ${n === 1 ? "this one" : n} for me`; };
  diceLabel();
  // Flick your picks: the same games one at a time, your teams first. Saves go out in order behind the animation.
  flick.addEventListener("click", async () => {
    let m;
    try { m = await import(`./flick.js${V}`); } catch { toast("Couldn't load that. Try again.", true); return; }
    let saving = Promise.resolve();
    const page = location.hash;
    const games = unpicked().sort((x, y) => (fav.has(y.away.abbr) || fav.has(y.home.abbr)) - (fav.has(x.away.abbr) || fav.has(x.home.abbr)))
      .map(g => ({ ...g, when: g.start ? time(g.start) : "" }));
    m.open({ games, mark, esc, name: teamName, record: t => t.record, oddsFor: g => oddsOn() ? g.odds : null, motionOn,
      colour: (abbr, other) => other ? apart(TEAMS[abbr]?.color || "#888", TEAMS[other]?.color || "#888") : TEAMS[abbr]?.color || "#888",
      pool: g => poolOf(g.league),
      lockAt: g => { const x = d.games.find(y => y.lock && poolOf(y.league) === poolOf(g.league)); return !x ? "" : begun(x) ? "stuck" : "moves"; },
      send: (g, team, lock) => {
        const post = lock => api("/api/pickem", { method: "POST", body: JSON.stringify({ league: g.league || "nhl", id: g.id, date: g.date, team, lock }) });
        // A refused lock mustn't cost the pick, so it's tried again without one. Resolves to what got saved.
        const done = saving.then(() => post(lock)).then(() => (lock ? "locked" : "picked"), e => {
          toast(e.detail || "Couldn't save that pick.", true);
          return lock ? post(false).then(() => "picked", () => "") : "";
        });
        saving = done;
        return done;
      },
      done: () => saving.then(() => { if (location.hash === page) pickemView(date, true); }) });
  });
  dice.addEventListener("click", async () => {
    const list = unpicked();
    dice.disabled = true;
    try {
      const r = await api("/api/pickem/random", { method: "POST", body: JSON.stringify({ date: d.date,
        games: list.map(g => ({ league: g.league || "nhl", id: g.id })) }) });
      toast(r.picked ? `Picked ${r.picked} game${r.picked > 1 ? "s" : ""} for you. Tap any to change it.` : "Nothing left to pick");
    } catch (e) { toast(e.detail || "Couldn't pick those. Try again.", true); }
    pickemView(date, true);
  });
  // The honest countdown: the real time until the next game you haven't picked locks, once that's within 3 hours. It
  // only ever counts down to puck drop, and says so when you're all set.
  const clock = document.getElementById("pickclock");
  const hours3 = 3 * 3600e3;
  const nextLock = () => d.games.filter(g => !g.mine && g.start && Date.parse(g.start) > Date.now() && g.state === "pre")
    .sort((x, y) => Date.parse(x.start) - Date.parse(y.start))[0];
  const showClock = () => {
    const g = nextLock(), left = g ? Date.parse(g.start) - Date.now() : 0;
    const ahead = d.games.filter(x => x.state === "pre" && !begun(x));
    if (ahead.length && ahead.every(x => x.mine)) { clock.textContent = "✓ All picked"; clock.className = "pick-clock done"; return true; }
    if (!g || left > hours3) { clock.textContent = ""; clock.className = "pick-clock"; return false; }
    const mine = [g.away.abbr, g.home.abbr].find(a => fav.has(a));
    const s = Math.ceil(left / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60;
    clock.className = `pick-clock${left < 600e3 ? " soon" : ""}`;
    clock.innerHTML = `⏱ ${esc(mine ? teamName(mine) : `${teamName(g.away.abbr)} at ${teamName(g.home.abbr)}`)} ${mine ? "lock" : "locks"} in <b>${hh ? `${hh}:${String(mm).padStart(2, "0")}` : mm}:${String(s % 60).padStart(2, "0")}</b>`;
    return true;
  };
  showClock();
  const tick = setInterval(() => {
    if (!clock.isConnected) { clearInterval(tick); return; }
    const was = nextLock();
    showClock();
    if (was && Date.parse(was.start) - Date.now() < 1000) { clearInterval(tick); setTimeout(() => { if (clock.isConnected) pickemView(date, true); }, 1200); }  // that game just locked
  }, 1000);
  // Switching tables swaps them in place: the page doesn't move (see docs/motion.md).
  view.querySelectorAll("[data-board]").forEach(btn => btn.addEventListener("click", () => {
    try { localStorage.setItem("pickBoard", btn.dataset.board); } catch { /* fine */ }
    view.querySelectorAll("[data-board]").forEach(x => x.classList.toggle("on", x === btn));
    document.getElementById("boards").innerHTML = tables(btn.dataset.board);
  }));
  view.querySelectorAll("details[data-fold]").forEach(el => el.addEventListener("toggle", () => {
    try { localStorage.setItem(foldKey(el.dataset.fold, "picks:"), el.open ? "1" : "0"); } catch { /* fine */ }
    diceLabel();
  }));
  // Rivalries rows live inside #boards, which a table switch redraws: one listener for all of them.
  view.addEventListener("toggle", e => {
    const k = e.target.dataset?.rival;
    if (k != null) e.target.open ? RIVAL_OPEN.add(+k) : RIVAL_OPEN.delete(+k);
  }, { capture: true, ...listen() });
  if (d.games.some(g => g.state === "live" || (g.state === "pre" && Date.parse(g.start) - Date.now() < 30 * 60000))) {
    autoRefresh(q => pickemView(date, q), 30);
  }
}

// Rivalries (sog/picks.py rivals), under the Pick'em tables for the same pool: the week's awards, then you against
// each friend on the games you split, one line each (tap for the details). No stakes, only who read it right.
const RIVAL_OPEN = new Set();   // friends opened, by the server's per-person number: survives the live refresh
function rivalsBlock(r) {
  if (!r) return "";
  const code = abbr => TEAMS[abbr]?.code || abbr;
  const names = list => list.length > 2 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list.join(" and ");
  const week = r.week.awards.length || !r.before.awards.length ? r.week : r.before, thisWeek = week === r.week;
  const award = a => `<div class="award"><div class="aw-emoji">${a.emoji}</div><div><b>${esc(a.title)}:</b> ${esc(names([...(a.me ? ["You"] : []), ...a.who]))}
    <div class="muted small">${esc(a.line)}</div></div></div>`;
  const friend = f => {
    const n = f.w + f.l + f.d, last = f.last;
    const run = f.run >= 2 ? `You've won the last ${f.run} splits` : f.run <= -2 ? `${f.name} has won the last ${-f.run}` : "";
    const lastLine = last ? `Last split ${shortDate(last.date)}: your ${esc(code(last.mine))}, their ${esc(code(last.theirs))}. ${last.result === "w" ? "You were right." : last.result === "l" ? "They were right." : "A tie: both wrong."}` : "";
    return `<details class="h2h" data-rival="${f.k}"${RIVAL_OPEN.has(f.k) ? " open" : ""}><summary>
        <span class="h2h-top"><b>${esc(f.name)}</b>${f.k === r.rival ? ` <span class="pill info">Biggest rivalry</span>` : ""}
          <span class="h2h-rec">You <b>${f.w}</b>–<b>${f.l}</b>${f.d ? ` <small>(${f.d} draw${f.d > 1 ? "s" : ""})</small>` : ""}</span></span>
        <span class="h2h-bar" aria-hidden="true"><i style="--w:${f.w};--l:${f.l};--d:${f.d}"></i></span></summary>
      <div class="muted small">${esc([`${n} split${n > 1 ? "s" : ""}`, `same pick ${f.agree}% of the time`, run].filter(Boolean).join(" · "))}</div>
      ${lastLine ? `<div class="muted small">${lastLine}</div>` : ""}</details>`;
  };
  return `<h2>Rivalries</h2>
    <p class="help">Just bragging rights. A <b>split</b> is a game you and a friend picked different winners: you win it if your team won. Tap a name for more.</p>
    ${week.awards.length ? `<div class="card"><div class="aw-head">${thisWeek ? "This week's awards" : `Awards, week of ${esc(shortDate(week.from))}`}</div>${week.awards.map(award).join("")}</div>` : ""}
    ${r.friends.length ? `<div class="card h2h-list">${r.friends.map(friend).join("")}</div><p class="help">The bar: green for the splits you won, grey for the ones they won.</p>`
      : `<div class="card"><div class="empty">No splits yet. Once you and a friend pick different winners in a game, your record against them shows up here.</div></div>`}`;
}

// ---- getting the app + alerts --------------------------------------------------------------
// Tonight's one banner slot: getting the app / alerts first, otherwise what's new. BANNER is the last one shown, so a
// re-render paints it straight away instead of blanking the slot and shifting the page while it's re-checked.
let BANNER = "";
function bannerClicks(on) {
  view.addEventListener("click", async e => {
    if (e.target.closest("#getapp .getapp .x")) {
      try { localStorage.setItem("getappHidden", "1"); } catch { /* fine */ }
      BANNER = "";
      document.getElementById("getapp").innerHTML = "";
    } else if (e.target.closest("#wrapbar-x")) {
      try { localStorage.setItem(`wrappedSeen${ME.wrapped.year}`, "1"); } catch { /* fine */ }
      BANNER = "";
      document.getElementById("getapp").innerHTML = "";
    } else if (e.target.closest("#newbar-x")) {
      e.target.closest(".newbar")?.remove();
      BANNER = "";
      await markChangesSeen();
    }
  }, on);
}

async function getAppBanner() {
  let hidden = false;
  try { hidden = localStorage.getItem("getappHidden") === "1"; } catch { /* fine */ }
  if (hidden) return "";
  let text = null;
  if (!isStandalone() && device() !== "desktop") {
    text = "<b>Put Shots on Goal on your home screen</b> and get alerts when your teams score.";
  } else if ("PushManager" in window && Notification.permission === "default") {
    const reg = await navigator.serviceWorker?.ready.catch(() => null);
    const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
    if (!sub) text = "<b>Turn on alerts</b> for puck drop, goals and finals for your teams.";
  }
  return text ? `<div class="getapp"><div>${text}</div><a class="btn primary small" href="#/app">Show me how</a>
    <button class="x" aria-label="Hide">×</button></div>` : "";
}

function appView() {
  setNav("settings");
  const d = device(), standalone = isStandalone();
  let step1;
  if (standalone) {
    step1 = `<p class="done">✓ You're using the home-screen app.</p>`;
  } else if (d === "ios") {
    step1 = `<ol class="steps">
      <li>Tap the <b>Share</b> button ${SHARE_ICON} at the bottom of Safari (top right on iPad).</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>, then open <b>Shots on Goal</b> from your home screen and come back to this page (Settings → How to get the app).</li></ol>`;
  } else if (d === "ios-other") {
    step1 = `<p>On iPhone this works best from <b>Safari</b>. Copy this page's address, open it in Safari, then follow the steps there.</p>
      <div class="copyrow" style="padding:0"><input class="field" readonly value="${esc(location.origin)}/#/app"><button class="btn" id="copyapp">Copy</button></div>`;
  } else if (INSTALL_PROMPT) {
    step1 = `<p>One tap:</p><button class="btn primary" id="install">Install Shots on Goal</button>`;
  } else if (d === "android") {
    step1 = `<ol class="steps">
      <li>In Chrome, tap the menu ${DOTS_ICON} at the top right.</li>
      <li>Tap <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Install</b>.</li>
      <li>Open <b>Shots on Goal</b> from your home screen.</li></ol>`;
  } else {
    step1 = `<p>On a computer this is optional; alerts work in the browser too. In Chrome or Edge, click the install icon at the right end of the address bar, or the menu ${DOTS_ICON} → <b>Install Shots on Goal</b>.</p>`;
  }
  view.innerHTML = `${backLink("#/settings", "Settings")}
    <h1>Get the app</h1>
    <p class="muted">Shots on Goal works like an app once it's on your home screen: its own icon, full screen, and alerts for your teams.</p>
    <h2>1. Add it to your home screen</h2>
    <div class="card pad">${step1}</div>
    <h2>2. Turn on alerts</h2>
    <div class="card" id="notif"><div class="empty">Checking this device…</div></div>
    <p class="help">You'll get puck drop, goals and finals for your favorite teams, plus trades. Pick which in <a href="#/settings">Settings</a>${ME.settings.favorites.length ? "" : " (and choose your favorite teams there first)"}.</p>`;
  showNotifications();
  document.getElementById("install")?.addEventListener("click", async () => {
    INSTALL_PROMPT.prompt();
    await INSTALL_PROMPT.userChoice.catch(() => null);
    INSTALL_PROMPT = null;
    appView();
  });
  document.getElementById("copyapp")?.addEventListener("click", async e => {
    try { await navigator.clipboard.writeText(`${location.origin}/#/app`); e.target.textContent = "Copied"; } catch { /* the field is selectable */ }
  });
}

// ---- Game ---------------------------------------------------------------------------
function compareRow(label, a, h, ac, hc) {
  const num = v => typeof v === "number" ? v : parseFloat(String(v).split("/")[0]) || 0;
  const na = num(a), nh = num(h), total = na + nh || 1;
  return `<div class="cmp"><span class="v">${esc(a)}</span>
    <div><div class="lbl">${esc(label)}</div><div class="bar"><i style="width:${na / total * 100}%;background:${ac}"></i><i style="width:${nh / total * 100}%;background:${hc}"></i></div></div>
    <span class="v">${esc(h)}</span></div>`;
}

// Before puck drop: the matchup (sog/nhl.py parse_preview). It goes away once the game starts.
const RES_WORD = { W: "Win", L: "Loss", OT: "OT/SO loss" };
// Two teams in near-identical colours (Sabres and Leafs are both navy) would read as one bar: grey out the away side.
function apart(ac, hc) {
  const rgb = c => /^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : null;
  const x = rgb(ac), y = rgb(hc);
  return x && y && Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 80 ? "var(--muted)" : ac;
}
function previewBlock(p, a, h, ac, hc) {
  ac = apart(ac, hc);
  const side = (s, abbr) => {
    const f = p.form[s] || {}, pl = p.places?.[s];
    const dots = [...(f.last || [])].reverse().map(r => `<i class="res-${r.res}" title="${esc(RES_WORD[r.res])} vs ${esc(r.opp)}"></i>`).join("");
    const bits = [f.record, pl?.div_rank ? `${ordinal(pl.div_rank)} in ${pl.div}` : "", f.streak ? `streak ${f.streak}` : ""].filter(Boolean);
    return `<div class="form-row">${mark(abbr)}<div><div class="who">${esc(teamName(abbr))}</div><div class="detail">${esc(bits.join(" · "))}</div></div>
      ${dots ? `<div class="dots" aria-label="Recent results, oldest first">${dots}</div>` : ""}</div>`;
  };
  let out = `<h2>Matchup</h2><div class="card">${side("away", a)}${side("home", h)}
    <div class="pre-note">Recent results, oldest to newest: <i class="res-W"></i> win <i class="res-OT"></i> OT/SO loss <i class="res-L"></i> loss</div></div>`;

  if (p.stats.length) {
    // The better side is bold; the bar fills toward it (lower is better for goals against).
    const row = s => {
      const na = parseFloat(s.away), nh = parseFloat(s.home);
      const [wa, wh] = s.low ? [nh, na] : [na, nh], total = wa + wh || 1;
      const better = na === nh ? null : (na > nh) !== s.low ? "away" : "home";
      const val = (v, r, me) => `<span class="v${better === me ? " best" : ""}">${esc(v)}${r ? `<small>${esc(ordinal(r))}</small>` : ""}</span>`;
      return `<div class="cmp">${val(s.away, s.away_rank, "away")}
        <div><div class="lbl">${esc(s.label)}</div><div class="bar"><i style="width:${wa / total * 100}%;background:${ac}"></i><i style="width:${wh / total * 100}%;background:${hc}"></i></div></div>
        ${val(s.home, s.home_rank, "home")}</div>`;
    };
    out += `<h2>Season so far</h2><div class="card compare pre">
      <div class="cmp"><span>${mark(a)}</span><span class="muted small" style="text-align:center">League rank under each number</span><span style="text-align:right">${mark(h)}</span></div>
      ${p.stats.map(row).join("")}</div>`;
  }

  if (p.hot.length) {
    const who = x => x ? `<div><div class="who">${esc(x.name)} <span class="muted small">${esc(x.pos || "")}</span></div><div class="big-num">${x.value}</div></div>` : "<div></div>";
    out += `<h2>Who's hot · ${esc(p.hot_context)}</h2><div class="card">${p.hot.map(r =>
      `<div class="hot-row">${who(r.away)}<div class="lbl">${esc(r.label)}</div>${who(r.home)}</div>`).join("")}</div>`;
  }

  if (p.goalies.away.length || p.goalies.home.length) {
    const gl = (s, abbr) => p.goalies[s].map(x => `<div class="event g-row">${mark(abbr)}<div><div class="who">${esc(x.name)} <span class="muted small">#${x.number ?? ""}</span></div>
      <div class="detail">${esc(x.record || "")} · ${x.sv != null ? x.sv.toFixed(3).replace(/^0/, "") : "–"} SV% · ${x.gaa != null ? x.gaa.toFixed(2) : "–"} GAA${x.so ? ` · ${x.so} SO` : ""} · ${x.gp} GP</div></div></div>`).join("");
    out += `<h2>Goalies this season</h2><div class="card">${gl("away", a)}${gl("home", h)}</div>
      <p class="help">The NHL doesn't name starting goalies ahead of time. These are each team's goalies this season, most games first.</p>`;
  }

  const ser = p.series, done = ser.games.filter(x => x.state === "final"), next = ser.games.filter(x => x.state === "pre");
  const lead = ser.away_wins === ser.home_wins ? (done.length ? `Series tied ${ser.away_wins}–${ser.home_wins}` : "First meeting this season")
    : `${teamName(ser.away_wins > ser.home_wins ? a : h)} lead the season series ${Math.max(ser.away_wins, ser.home_wins)}–${Math.min(ser.away_wins, ser.home_wins)}`;
  out += `<h2>Season series</h2><div class="card pad small"><b>${esc(lead)}</b>
    ${done.map(x => `<div class="detail">${esc(shortDate(x.date))}: ${esc(x.away)} ${x.away_score}, ${esc(x.home)} ${x.home_score}${x.outcome && x.outcome !== "REG" ? ` (${esc(x.outcome)})` : ""}</div>`).join("")}
    ${next.length ? `<div class="detail">Still to come: ${next.map(x => `${esc(shortDate(x.date))}, ${esc(x.away)} at ${esc(x.home)}`).join(" · ")}</div>` : ""}
  </div>`;

  const ppl = p.people || {}, coach = ["away", "home"].filter(s => ppl[s]?.coach).map(s => `${esc(teamName(s === "away" ? a : h))}: ${esc(ppl[s].coach)}`);
  const scr = ["away", "home"].filter(s => ppl[s]?.scratches?.length).map(s => `${esc(teamName(s === "away" ? a : h))}: ${esc(ppl[s].scratches.join(", "))}`);
  if (coach.length || scr.length) out += `<p class="help">${coach.length ? `Coaches · ${coach.join(" · ")}` : ""}${scr.length ? `<br>Scratches · ${scr.join(" · ")}` : ""}</p>`;
  return out;
}

let moreStatsOpen = false;  // stays open across the live refresh
// What the person picked on this game's page, kept across the live refresh: the shot map period, the open reaction
// picker. A different game starts fresh.
let gameUi = { id: null, shots: "all", rx: null };
// Every goal with a clip, in order: what the theatre steps through. The id is the end of the NHL's share link; one
// that doesn't fit stays a plain link.
const goalReel = d => d.scoring.flatMap(p => p.goals.flatMap(x => { const id = /-(\d{10,})$/.exec(x.clip || "")?.[1];
  return id ? [{ id, url: x.clip, period: p.period, time: x.time, who: x.scorer, when: `${p.period} ${x.time}`, score: `${x.away}–${x.home}`, team: x.team }] : []; }));
const gameFilms = (d, g) => g.state !== "final" ? [] : [[d.video?.recap, "3-minute recap"], [d.video?.condensed, "Condensed game"]].filter(([id]) => id)
  .map(([id, who]) => ({ id: String(id), who, when: "Final", score: `${g.away.score}–${g.home.score}`, team: g.away.score > g.home.score ? g.away.abbr : g.home.abbr, url: `https://www.nhl.com/gamecenter/${encodeURIComponent(g.id)}` }));
const hasStory = (d, g) => g.state === "final" && d.scoring.some(p => p.goals.length);
// Game story (web/story.js): a final, goal by goal.
async function openStory(d, g, hidden) {
  if (document.querySelector(".st")) return;
  try {
    const m = await import(`./story.js${V}`);
    const ac = TEAMS[g.away.abbr]?.color || "#888", hc = TEAMS[g.home.abbr]?.color || "#888";
    m.open({ d, g: { ...g, paints: { a: apart(ac, hc), h: hc } }, hidden, reel: goalReel(d), films: gameFilms(d, g), seen: () => spoilerAction("seen", spKey(g)),
      mark, esc, lamp, motionOn, rink: rinkSvg, timeline, clockOf, clipLink, openClip });
  } catch { toast("Couldn't open that. Try again.", true); }
}

async function gameView(id, quiet = false, league = "nhl") {
  setNav("tonight");
  loadMorph();
  if (gameUi.id !== id) gameUi = { id, shots: "all", rx: null };
  if (!quiet) showLoading(`Loading game…`);
  const live = () => autoRefresh(q => gameView(id, q, league), LIVE_REFRESH);
  let d;
  try { d = await fast(gameApi(league, id), () => gameView(id, true, league), quiet); } catch (e) { view.innerHTML = failed(e); return; }
  const g = d.game, a = g.away.abbr, h = g.home.abbr;
  if (league !== "nhl") g.league = league;
  if (spoilerHidden(g)) {
    view.innerHTML = `${backLink("#/")}<div class="card pad spoil-cover">
      <div class="spoil-teams">${mark(a, true)}<span>vs</span>${mark(h, true)}</div>
      <div class="spoil-eye">🙈</div>
      <p><b>${esc(fullName(a))} vs ${esc(fullName(h))}</b> is hidden. Scores, goals, the shot map and the recap stay
        out of sight until you've watched it.</p>
      <div class="links" style="justify-content:center">${hasStory(d, g) ? `<button class="btn small primary" id="story">▶ Catch up, goal by goal</button>` : ""}${spoilButton("peek", g, "Show it now")}${spoilButton("seen", g, "I've seen it", !hasStory(d, g))}</div>
      ${g.state === "live" ? `<div style="padding-top:6px">${watchLine(g.watch, g)}</div>` : ""}
    </div>`;
    view.querySelector("#story")?.addEventListener("click", () => openStory(d, g, true));
    return;
  }
  const ac = TEAMS[a]?.color || "#888", hc = TEAMS[h]?.color || "#888";
  let state = "";
  const clock = esc(g.intermission ? `${g.period} intermission` : `${g.period} · ${g.clock || ""}`);
  if (g.state === "live") state = `<span class="live">LIVE</span> ${clock}`;
  else if (g.state === "final") state = g.outcome === "T" ? `Final · Tie` : `Final${g.outcome && g.outcome !== "REG" ? ` (${esc(g.outcome)})` : ""}`;
  else if (g.state === "postponed") state = "Postponed";
  else state = g.start ? `${esc(shortDate(g.date))} · ${esc(time(g.start))}` : "Time TBD";
  const showScore = g.state === "live" || g.state === "final";
  // Friends: who's watching, rivalries and reactions (sog/social.py).
  const S = d.social || { watching: [], reactions: {}, mine: {}, rivals: [], emoji: [] };
  const others = S.watching.filter(w => !w.me);
  const friendsLine = [
    others.length ? `👀 ${esc(namesList(others))} ${g.state === "final" ? "watched" : others.length > 1 ? "are watching" : "is watching"}` : "",
    S.rivals.length ? `⚔️ Rivalry: ${S.rivals.map(r => `${esc(r.name)}'s ${esc(teamName(r.team))}`).join(", ")}` : ""].filter(Boolean).join(" · ");
  const canReact = g.state === "live" || g.state === "final";
  const rx = key => {
    if (!canReact) return "";
    key = key.slice(0, 82);
    const counts = S.reactions[key] || {}, mine = S.mine[key];
    if (gameUi.rx === key) return `<div class="rxs">${rxPicker(key)}</div>`;
    const chips = Object.entries(counts).map(([e, n]) => `<button class="rxc${mine === e ? " mine" : ""}" data-rx="${e}" data-ev="${esc(key)}">${e} ${n}</button>`).join("");
    return `<div class="rxs">${chips}<button class="rxc add" data-rxopen="${esc(key)}" aria-label="React">${chips ? "＋" : "🙂＋"}</button></div>`;
  };
  const rxPicker = key => S.emoji.map(e => `<button class="rxc pick${S.mine[key] === e ? " mine" : ""}" data-rx="${e}" data-ev="${esc(key)}">${e}</button>`).join("");
  const side = (t, abbr) => `<a class="side" href="#/team/${abbr}">${mark(abbr, true)}<span class="nm">${rankTag(t)}${esc(t.name || teamName(abbr))}</span>${t.record ? `<span class="muted small">${esc(t.record)}</span>` : ""}</a>`;

  // Top card in three groups: the game itself, where to watch it, and you + friends (watching now or later).
  // On touch screens the buttons sit on the side of the hand picked in Settings > Display; elsewhere they're centred.
  const upcoming = g.state !== "final" && g.state !== "postponed";
  const sit = d.situation && g.state === "live" && !g.intermission ? `<div class="sitpill">${esc(d.situation.text)}</div>` : "";
  const report = g.state !== "final" && league === "nhl" ? `<button class="linkish" id="report">Wrong channel?</button>` : "";
  const social = upcoming || friendsLine ? `<div class="gsec gsec-row">
      ${upcoming ? `<button class="btn small${S.me_watching ? " primary" : ""}" id="watching">${S.me_watching ? "👀 You're watching" : "👀 I'm watching"}</button>
        ${spoilerMarked(g) ? spoilButton("seen", g, "🙈 Spoiler-free on · turn off") : spoilButton("later", g, "🙈 Watching later")}` : ""}
      ${friendsLine ? `<span class="gsec-note">${friendsLine}</span>` : ""}</div>` : "";

  // Finals: the NHL's recap and condensed game, in the same theatre as the goals.
  gameUi.films = gameFilms(d, g);
  const storyBtn = hasStory(d, g) ? `<button class="clipbtn" id="story"><span class="clip-ico" aria-hidden="true">▶</span> Game story</button>` : "";
  const films = gameUi.films.length || storyBtn ? `<div class="gsec gsec-row films">${storyBtn}${gameUi.films.map(f => `<button class="clipbtn" data-clip="${esc(f.id)}"><span class="clip-ico" aria-hidden="true">▶</span> ${esc(f.who)}</button>`).join("")}</div>` : "";
  const paints = `--a:${esc(apart(ac, hc))};--h:${esc(hc)}`;
  const big = showScore ? `<b data-sc="a">${g.away.score ?? 0}</b><i>–</i><b data-sc="h">${g.home.score ?? 0}</b>` : g.start && g.state === "pre" ? esc(time(g.start)) : "vs";
  const wx = weatherLine(d.weather);
  // Game page: the event's name over the jumbotron; under it the venue, the city, and outdoors the weather at puck drop.
  const ev = g.event, evLine = ev && [EV_ABOUT[ev.kind], g.venue, ev.kind === "outdoor" ? `Outdoors${ev.city ? ` in ${ev.city}` : ""}` : ev.city]
    .filter(Boolean).map(esc).join(" · ");
  const band = ev ? `<div class="evband${evClass(g)}"><div class="evname"><span aria-hidden="true">${EV_ICON[ev.kind] || "★"}</span>${esc(ev.name)}</div>
    ${evLine || wx ? `<div class="evwx">${[evLine, wx].filter(Boolean).join(" · ")}</div>` : ""}</div>` : "";
  let html = `${backLink("#/")}<div class="card">
    ${band}
    <div class="scorebug${g.event?.kind === "outdoor" ? " ev-outdoor" : ""}" style="${paints}">
      ${side(g.away, a)}
      <div><div class="score${showScore ? "" : " tbd"}">${big}</div><div class="state">${state}</div>${sit}</div>
      ${side(g.home, h)}
    </div>
    ${films}
    ${watchBlock(g, report)}
    ${league === "nhl" ? oddsBlock(g, ac, hc) : ""}
    ${social}
    ${g.state === "final" ? `<div class="gsec gsec-row"><label>Hockey Passport <select id="passport-mode"><option value="">Add to journal</option><option value="tv"${S.passport === "tv" ? " selected" : ""}>Watched on TV</option><option value="arena"${S.passport === "arena" ? " selected" : ""}>Attended in person</option></select></label><a href="#/passport">View passport</a></div>` : ""}
  </div>
  ${d.recap ? `<p class="recap">${esc(d.recap)}</p>` : ""}`;

  if (g.state === "pre" && d.preview) html += previewBlock(d.preview, a, h, ac, hc);

  const goals = d.scoring.filter(p => p.goals.length);
  gameUi.reel = goalReel(d);
  if (goals.length) {
    html += `<h2>Scoring</h2><div class="card">${goals.map(p => `<div class="subhead">${esc(p.period)}</div>${p.goals.map(x => {
      const tags = [x.strength !== "EV" ? x.strength : "", x.modifier === "empty-net" ? "EN" : ""].filter(Boolean)
        .map(t => `<span class="tag">${esc(t)}</span>`).join("");
      const assists = x.assists.length ? x.assists.map(y => `${plink(y.name, y.pid, league)}${y.total ? ` (${y.total})` : ""}`).join(", ") : "Unassisted";
      return `<div class="event"><span class="when">${esc(x.time)}</span>${mark(x.team)}
        <div><span class="run">${x.away}–${x.home}</span><div class="who">${plink(x.scorer, x.pid, league)}${x.total ? ` (${x.total})` : ""}${tags}</div>
        <div class="detail">${assists}</div><div class="ev-acts">${x.clip ? clipLink(x.clip, gameUi.reel.find(c => c.url === x.clip)?.id) : ""}${rx(`g:${p.period}-${x.time}-${x.scorer}`)}</div></div></div>`;
    }).join("")}`).join("")}</div>`;
  }

  if (d.shotmap?.length) html += shotMap(d.shotmap, a, h, gameUi.shots, g) + momentumCard(d.shotmap, a, h, ac, hc, league);

  if (d.linescore.length) {
    const shots = Object.fromEntries(d.shots.map(s => [s.period, s])), sog = d.shots.length > 0;
    html += `<h2>By period</h2><div class="card scroll"><table>
      <tr><th></th>${d.linescore.map(p => `<th>${esc(p.period)}</th>`).join("")}<th>T</th>${sog ? "<th>SOG</th>" : ""}</tr>
      ${["away", "home"].map(s => `<tr><td class="team"><span class="tm">${mark(s === "away" ? a : h)}</span></td>
        ${d.linescore.map(p => `<td>${p[s] ?? ""}<span class="muted small">${shots[p.period] ? ` · ${shots[p.period][s]}` : ""}</span></td>`).join("")}
        <td><b>${g[s].score ?? 0}</b></td>${sog ? `<td>${g[s].sog ?? ""}</td>` : ""}</tr>`).join("")}
    </table></div><p class="help">${sog ? "Goals · shots in each period." : "Goals in each period."}</p>`;
  }
  if (isCollege(league)) html += collegeExtras(d, g);


  if (d.stars.length) {
    html += `<h2>Three stars</h2><div class="card">${d.stars.map(s => `<div class="event star"><span class="when">${"★".repeat(s.star)}</span>${mark(s.team)}
      <div class="star-who">${photo(league, s.team, s.pid, 40)}<div><div class="who">${plink(s.name, s.pid, league)} <span class="muted small">${esc(s.pos)}</span></div><div class="detail">${esc(s.line)}</div></div></div></div>`).join("")}</div>`;
  }

  // Team stats, penalties and players: one tap away so the page leads with what happened.
  let more = "";
  if (d.team_stats.length) {
    more += `<h2>Team stats</h2><div class="card compare">
      <div class="cmp"><span>${mark(a)}</span><span></span><span style="text-align:right">${mark(h)}</span></div>
      ${d.team_stats.map(s => compareRow(s.label, s.away, s.home, ac, hc)).join("")}</div>`;
  }

  const pens = d.penalties.filter(p => p.items.length);
  if (pens.length) {
    more += `<h2>Penalties</h2><div class="card">${pens.map(p => `<div class="subhead">${esc(p.period)}</div>${p.items.map(x =>
      `<div class="event"><span class="when">${esc(x.time)}</span>${mark(x.team)}<div><div class="who">${esc(x.player || "Bench")}</div>
      <div class="detail">${esc(x.desc)} · ${x.minutes} min</div>${rx(`p:${p.period}-${x.time}-${x.player || "Bench"}`)}</div></div>`).join("")}`).join("")}</div>`;
  }

  for (const s of ["away", "home"]) {
    const p = d.players[s];
    if (!p || !p.skaters.length) continue;
    const abbr = s === "away" ? a : h;
    more += `<h2>${esc(teamName(abbr))} players</h2><div class="card scroll"><table>
      <tr><th>Skater</th><th>G</th><th>A</th><th>P</th><th>+/-</th><th>SOG</th><th>Hits</th><th>TOI</th></tr>
      ${p.skaters.map(x => `<tr><td>${plink(x.name, x.pid, league)} <span class="muted small">${esc(x.pos)}</span></td><td>${x.g}</td><td>${x.a}</td><td><b>${x.p}</b></td><td>${x.pm > 0 ? "+" : ""}${x.pm}</td><td>${x.sog}</td><td>${x.hits}</td><td>${esc(x.toi || "")}</td></tr>`).join("")}
    </table>${p.goalies.length ? `<table><tr><th>Goalie</th><th>Saves</th><th>GA</th><th>SV%</th><th>TOI</th></tr>
      ${p.goalies.map(x => `<tr><td>${plink(x.name, x.pid, league)}</td><td>${x.saves}/${x.sa}</td><td>${x.ga}</td><td>${x.sa ? (x.saves / x.sa).toFixed(3).replace(/^0/, "") : "–"}</td><td>${esc(x.toi || "")}</td></tr>`).join("")}</table>` : ""}</div>`;
  }

  if (more) html += `<details class="more-stats" ${moreStatsOpen ? "open" : ""}><summary>More stats: team, penalties, players</summary>${more}</details>`;

  if (g.venue) html += `<p class="help" style="text-align:center;margin-top:18px">${esc(g.venue)}</p>`;
  html += `<div class="ministrip" style="${paints}" aria-hidden="true">${mark(a)}<div class="ms-mid"><b class="ms-sc">${showScore ? `<span>${g.away.score ?? 0}</span><i>–</i><span>${g.home.score ?? 0}</span>` : "vs"}</b><span class="ms-st">${g.state === "live" ? clock : state}</span></div>${mark(h)}</div>`;
  paint(html, quiet);
  watchBug();
  const shotCard = view.querySelector(".shotcard");
  const showShots = pick => {
    gameUi.shots = pick;
    view.querySelectorAll("[data-shots]").forEach(x => x.classList.toggle("on", x.dataset.shots === pick));
    view.querySelectorAll(".rink [data-p]").forEach(dot => { dot.style.display = shotShown(dot.dataset.p, pick) ? "" : "none"; });
  };
  const engaged = on => {
    const was = gameUi.replaying;
    gameUi.replaying = on;
    if (on && gameUi.shots !== "all") showShots("all");  // a replay is the whole game
    if (was && !on && shotCard.isConnected) gameView(id, true, league);  // catch up on what it held back
  };
  const wireReplay = () => loadReplay().then(m => { if (shotCard.isConnected) m.attach(shotCard, timeline(d.shotmap, a, h, g), { lamp, motionOn, esc, engaged, clipFor: shot => {
    const c = gameUi.reel?.find(x => x.period === shot.period && x.time === shot.time && x.team === shot.team);
    return c ? clipLink(c.url, c.id) : ""; } }); }).catch(() => {});
  if (shotCard?.querySelector(".rp") && !gameUi.replaying) (window.requestIdleCallback || setTimeout)(wireReplay);
  const on = listen();
  // toggle doesn't bubble: listen while it travels down to the <details>.
  view.addEventListener("toggle", e => { if (e.target.matches?.(".more-stats")) moreStatsOpen = e.target.open; }, { ...on, capture: true });
  const sendReport = async e => {
    const note = prompt(`We said: ${g.watch?.app || "no channel"} (${g.watch?.why || ""}).\nWhere is it actually on? (optional)`);
    if (note === null) return;
    e.target.disabled = true;
    try { await api("/api/report", { method: "POST", body: JSON.stringify({ game_id: g.id, note }) }); e.target.textContent = "Thanks, reported."; }
    catch { e.target.textContent = "Couldn't send that. Try again."; e.target.disabled = false; }
  };
  const post = async (path, body) => {
    try { await api(path, { method: "POST", body: JSON.stringify({ league, id: g.id, date: g.date, ...body }) }); }
    catch (e) { toast(e.detail || "Couldn't save that. Try again.", true); }
    gameView(id, true, league);
  };
  view.querySelector("#passport-mode")?.addEventListener("change", async e => {
    const select = e.target, hash = location.hash;
    select.disabled = true;
    try {
      await api("/api/passport", { method: "POST", body: JSON.stringify({ league, id: g.id, date: g.date, mode: select.value }) });
      if (location.hash === hash) { toast(select.value ? "Saved to your Hockey Passport." : "Removed from your Hockey Passport."); gameView(id, true, league); }
    } catch (error) {
      select.value = S.passport || "";
      select.disabled = false;
      toast(error.detail || "Couldn't save that. Try again.", true);
    }
  }, on);
  view.addEventListener("click", e => {
    const t = e.target, open = t.closest("[data-rxopen]"), react = t.closest("[data-rx]"), shots = t.closest("[data-shots]"), clip = t.closest("[data-clip]");
    if (t.closest("#story")) openStory(d, g, false);
    else if (clip) { if (clip.tagName === "BUTTON" || !(e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); openClip(clip.dataset.clip); } }  // a new-tab click on a link still gets a tab
    else if (t.closest("#report")) sendReport(e);
    else if (motionOn() && t.closest("[data-sc]")) lamp(t.closest("[data-sc]"));  // the scoreboard is a toy: tap a number, light the lamp
    else if (t.closest("#watching")) post("/api/watching", { on: !S.me_watching });
    else if (open) { gameUi.rx = open.dataset.rxopen; open.parentElement.innerHTML = rxPicker(gameUi.rx); }
    else if (react) {
      gameUi.rx = null;
      post("/api/react", { event: react.dataset.ev, emoji: S.mine[react.dataset.ev] === react.dataset.rx ? null : react.dataset.rx });
    } else if (shots) {
      shotCard?.endReplay?.();
      showShots(shots.dataset.shots);
    }
  }, on);
  if (g.state === "live" || (g.state === "pre" && Date.parse(g.start) - Date.now() < 30 * 60000)) live();
}

// The score strip shows once the jumbotron has scrolled off. The flag lives on <body>, which a live morph doesn't touch.
let bugWatch = null;
function unwatchBug() { bugWatch?.io.disconnect(); bugWatch = null; document.body.classList.remove("bug-gone"); }
function watchBug() {
  const bug = view.querySelector(".scorebug");
  if (!bug || bug === bugWatch?.bug) return;
  unwatchBug();
  // The jumbotron counts as gone once it's under the menu bar (or the status bar, with the bar at the bottom), and the
  // strip then sits just below that. offsetHeight ignores the bar's tucked-away slide.
  const atTop = navAt() === "top" || innerWidth >= 900;
  const hidden = atTop ? topBar.offsetHeight : parseFloat(getComputedStyle(document.body, "::before").height) || 0;
  document.documentElement.style.setProperty("--top-h", atTop ? `${hidden + 6}px` : "env(safe-area-inset-top, 0px)");
  const io = new IntersectionObserver(([e]) => {
    document.body.classList.toggle("bug-gone", !e.isIntersecting);
  }, { rootMargin: `-${Math.round(hidden)}px 0px 0px 0px` });
  io.observe(bug);
  bugWatch = { bug, io };
}

// College game pages: ESPN has no scorers, shots or players for college games, so after the score by period come
// each team's last games and a pointer to ESPN's own page.
function collegeExtras(d, g) {
  let html = "";
  const form = ["away", "home"].map(s => [g[s].abbr, d.recent?.[g[s].abbr] || []]).filter(([, l]) => l.length);
  const row = x => `<div class="grow"><span class="grow-date">${x.date ? esc(shortDate(x.date)) : ""}</span>
    <span class="tm grow-opp">${x.home ? "vs" : "@"} ${TEAMS[x.opp] ? mark(x.opp) : ""} <span>${esc(TEAMS[x.opp]?.name || x.opp_name)}</span></span>
    <span class="grow-r"><b class="${x.result === "W" ? "res-w" : x.result === "L" ? "res-l" : ""}">${esc(x.result || "")}</b> ${esc(x.score || "")}</span></div>`;
  if (form.length) html += form.map(([abbr, list]) => `<h2>${esc(teamName(abbr))}: last games</h2><div class="card">${list.map(row).join("")}</div>`).join("");
  const where = [g.note, g.neutral ? "Neutral site" : "", d.attendance ? `${Number(d.attendance).toLocaleString()} fans` : ""].filter(Boolean);
  return html + `<p class="help">${where.length ? `${esc(where.join(" · "))}. ` : ""}ESPN doesn't publish scorers, shots or players for college games: tap "Box score on ESPN" for the rest.</p>`;
}

// ---- Wire ----------------------------------------------------------------------------
const WIRE_KINDS = [["", "All"], ["move", "Moves"], ["news", "News"], ["insider", "Insiders"]];

function linkify(text) {
  return esc(text).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\//, "").slice(0, 40)}…</a>`);
}

function wireItem(i, fav, hidden = []) {
  const isFav = i.teams.some(t => fav.has(t));
  const spoils = hidden.find(g => (i.teams.includes(g.away.abbr) || i.teams.includes(g.home.abbr)) && (i.time || "") >= (g.start || ""));
  const marks = i.teams.slice(0, 4).map(t => mark(t)).join("");
  const kind = i.kind === "move" ? (i.trade ? `<span class="pill need">Trade</span>` : `<span class="pill info">Move</span>`)
    : i.kind === "insider" ? `<span class="pill info">Insider</span>` : "";
  const head = `<div class="wmeta">${kind}<span class="src">${esc(i.source)}</span><span>${esc(ago(i.time))}</span><span class="wmarks">${marks}</span></div>`;
  let body;
  if (i.kind === "news") {
    body = `<a class="wtitle" href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>${i.text ? `<div class="wtext">${esc(i.text)}</div>` : ""}`;
  } else if (i.kind === "insider") {
    body = `<div class="wtext full">${linkify(i.text)}</div>${i.link ? `<a class="wlink" href="${esc(i.link.url)}" target="_blank" rel="noopener">${esc(i.link.title || i.link.url)}</a>` : ""}
      <a class="wsub" href="${esc(i.url)}" target="_blank" rel="noopener">View on Bluesky ↗</a>`;
  } else {
    body = `<div class="wtext full">${esc(i.text)}</div>`;
  }
  if (spoils) {
    return `<div class="witem${isFav ? " fav" : ""} spoil">${head}<button class="linkish" data-unspoil>🙈 Hidden: might spoil ${esc(vsLine(spoils))}. Tap to show.</button><div class="spoil-body">${body}</div></div>`;
  }
  return `<div class="witem${isFav ? " fav" : ""}">${head}${body}</div>`;
}

async function wireView(quiet = false) {
  setNav("wire");
  let state = { kind: "", mine: false };
  try { state = { ...state, ...JSON.parse(localStorage.getItem("wire") || "{}") }; } catch { /* defaults */ }
  if (!quiet) showLoading(`Loading the Wire…`);
  const leagues = proLeagues();
  let lists, hidden;
  try {
    [hidden, ...lists] = await Promise.all([hiddenToday().catch(() => []),
      ...leagues.map(l => fast(`/api/wire?league=${l}&kind=${state.kind}&mine=${state.mine ? 1 : 0}`, () => wireView(true), quiet))]);
  } catch (e) { view.innerHTML = failed(e); return; }
  const fav = favs();
  const block = (items, l) => (leagues.length > 1 ? `<div class="league-head ${l}">${LEAGUE_NAME[l]}</div>` : "") +
    (items.length ? `<div class="card">${items.slice(0, leagues.length > 1 ? 40 : 150).map(i => wireItem(i, fav, hidden)).join("")}</div>`
      : `<div class="empty">Nothing here yet.${state.mine ? " Try turning off \"Only my teams\"." : ""}</div>`);
  try { localStorage.setItem("wireSeen", new Date().toISOString()); } catch { /* fine */ }   // the menu's "N new since"
  // The holiday roster freeze (sog/holiday.py, /api/me `freeze`): why the moves list goes quiet. NHL only.
  const frz = ME?.freeze && LEAGUE !== "pwhl" && new Date() < new Date(ME.freeze.until) ? `<div class="freeze-note" role="note"><span aria-hidden="true">❄</span>
    <div><b>Holiday roster freeze</b><span>No trades or waivers until ${esc(new Date(ME.freeze.until).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}, ${esc(time(ME.freeze.until))}.</span></div></div>` : "";
  view.innerHTML = `
    ${frz}
    <div class="seg">${WIRE_KINDS.map(([k, l]) => `<button data-kind="${k}" class="${k === state.kind ? "on" : ""}">${l}</button>`).join("")}</div>
    <label class="toggle"><input type="checkbox" id="mine" ${state.mine ? "checked" : ""}> Only my teams</label>
    ${lists.map((items, i) => block(items, leagues[i])).join("")}
    <p class="help">${LEAGUE !== "pwhl" ? `NHL: moves from ESPN, headlines from ESPN and Sportsnet, insiders from Bluesky ("(mirror)" accounts repost an insider's posts from X). ` : ""}${LEAGUE !== "nhl" ? "PWHL: The Hockey News, The Ice Garden, and the league, teams and outlets on Bluesky." : ""}</p>`;
  const save = next => { try { localStorage.setItem("wire", JSON.stringify(next)); } catch { /* fine */ } wireView(); };
  view.querySelectorAll("[data-kind]").forEach(b => b.addEventListener("click", () => save({ ...state, kind: b.dataset.kind })));
  document.getElementById("mine").addEventListener("change", e => save({ ...state, mine: e.target.checked }));
  autoRefresh(q => wireView(q), 120);
}

// ---- momentum and shot quality ------------------------------------------------------------------------
// Both come from the shot map's x/y (home shoots right, nets at x = ±89), so they cost no extra request.
const PERIOD_ORDER = ["1st", "2nd", "3rd", "OT", "2OT", "3OT", "4OT"];
function xgOf(s, home) {
  const net = s.team === home ? 89 : -89;
  const dx = Math.max(Math.abs(net - s.x), 1), dy = Math.abs(s.y);
  const dist = Math.hypot(dx, dy), angle = Math.atan2(dy, dx) * 180 / Math.PI;
  return 1 / (1 + Math.exp(-(-0.69 - 0.058 * dist - 0.012 * angle)));  // ~22% from the slot, ~1.5% from the blue line
}
function momentumCard(shots, a, h, ac, hc, league) {
  const live = shots.filter(s => PERIOD_ORDER.includes(s.period));
  if (live.length < 4) return "";
  const periods = PERIOD_ORDER.filter(p => live.some(s => s.period === p));
  // 5-minute chunks: four per regulation period, one for each overtime.
  const chunks = periods.flatMap(p => p.endsWith("OT") ? [[p, 0]] : [0, 1, 2, 3].map(i => [p, i]));
  const idx = s => { const m = parseInt(String(s.time || "0").split(":")[0], 10) || 0;
    return chunks.findIndex(([p, i]) => p === s.period && (p.endsWith("OT") || i === Math.min(3, Math.floor(m / 5)))); };
  const count = chunks.map(() => ({ [a]: 0, [h]: 0, ga: 0, gh: 0 }));
  for (const s of live) { const c = count[idx(s)]; if (!c) continue; c[s.team] = (c[s.team] || 0) + 1; if (s.kind === "goal") c[s.team === h ? "gh" : "ga"]++; }
  const max = Math.max(1, ...count.map(c => Math.max(c[a], c[h])));
  const W = 320, mid = 62, scale = 50 / max, bw = (W - 30) / chunks.length;
  const bars = count.map((c, i) => {
    const x = 26 + i * bw, w = Math.max(2, bw - 3);
    const goal = (n, y) => n ? `<circle cx="${(x + w / 2).toFixed(1)}" cy="${y}" r="3.2" fill="var(--text)"/>` : "";
    return `<rect x="${x.toFixed(1)}" y="${(mid - c[h] * scale).toFixed(1)}" width="${w.toFixed(1)}" height="${(c[h] * scale).toFixed(1)}" rx="1.5" fill="${hc}"/>
      <rect x="${x.toFixed(1)}" y="${mid}" width="${w.toFixed(1)}" height="${(c[a] * scale).toFixed(1)}" rx="1.5" fill="${ac}"/>
      ${goal(c.gh, (mid - c[h] * scale - 6).toFixed(1))}${goal(c.ga, (mid + c[a] * scale + 6).toFixed(1))}`;
  }).join("");
  const labels = periods.map(p => { const first = chunks.findIndex(([q]) => q === p), n = chunks.filter(([q]) => q === p).length;
    return `<text x="${(26 + (first + n / 2) * bw).toFixed(1)}" y="134" text-anchor="middle">${esc(p)}</text>`; }).join("");
  const dividers = periods.slice(1).map(p => { const x = 26 + chunks.findIndex(([q]) => q === p) * bw - 1.5;
    return `<line x1="${x.toFixed(1)}" y1="6" x2="${x.toFixed(1)}" y2="120" stroke="var(--border)" stroke-dasharray="3 3"/>`; }).join("");
  const xg = t => live.filter(s => s.team === t).reduce((n, s) => n + xgOf(s, h), 0);
  return `<h2>Momentum</h2><div class="card pad">
    <svg class="momentum" viewBox="0 0 ${W} 140" role="img" aria-label="Shot attempts every five minutes: ${esc(teamName(h))} above the line, ${esc(teamName(a))} below">
      <line x1="24" y1="${mid}" x2="${W}" y2="${mid}" stroke="var(--border)"/>${dividers}${bars}
      <text x="0" y="30">${esc(TEAMS[h]?.code || h)}</text><text x="0" y="100">${esc(TEAMS[a]?.code || a)}</text>${labels}
    </svg>
    <div class="xg"><span>${mark(a)} <b>${xg(a).toFixed(1)}</b></span><span class="muted small">Shot quality (expected goals)</span><span><b>${xg(h).toFixed(1)}</b> ${mark(h)}</span></div>
    <p class="help" style="margin:8px 0 0">Bars: ${league === "pwhl" ? "shots on goal" : "shots on goal and misses"} every 5 minutes; dots are goals.
      Expected goals adds up how likely each shot was to go in, from its distance and angle. A rough estimate by this app.</p>
  </div>`;
}

// ---- shot map -----------------------------------------------------------------------------
// The game as one clock in seconds, for Replay: regulation periods are 20 minutes, overtime at least 5, and the clock
// stops at the last shot while a game is live or when an overtime goal ends it. A shootout has no clock: its shots sit
// past the end (at() = Infinity), so they show at full time and never on the way there.
const clockOf = s => { const [m, sec] = String(s.time || "0:0").split(":"); return (+m || 0) * 60 + (+sec || 0); };
function timeline(shots, a, h, g) {
  const on = shots.filter(s => s.period !== "SO"), regulation = PERIOD_ORDER.slice(0, 3);
  const names = [...new Set([...regulation, ...on.map(s => s.period)])];
  let from = 0;
  const periods = names.map(name => {
    const len = regulation.includes(name) ? 1200 : Math.max(300, ...on.filter(s => s.period === name).map(clockOf)), p = { name, from, len };
    from += len;
    return p;
  });
  const at = s => { const p = periods.find(x => x.name === s.period); return p ? p.from + clockOf(s) : Infinity; };
  const stamps = on.map(at), lastAt = Math.max(0, ...stamps), last = on[stamps.indexOf(lastAt)];
  const live = g.state === "live", decided = last?.kind === "goal" && !regulation.includes(last.period);
  const end = live || decided ? lastAt + 1 : Math.max(from, lastAt + 1);
  periods.forEach(p => { p.len = Math.min(p.len, end - p.from); });
  return { shots, on, periods: periods.filter(p => p.len > 0), at, end, home: h, awayCode: TEAMS[a]?.code || a, homeCode: TEAMS[h]?.code || h,
    endText: `<span>${live ? "Now" : "Final"}</span><b><small>${esc(TEAMS[a]?.code || a)}</small> ${g.away.score ?? 0}–${g.home.score ?? 0} <small>${esc(TEAMS[h]?.code || h)}</small></b>` };
}
// The timeline under the rink: goals as pips, periods underneath, the puck is the range input's thumb. A short list (a
// game that's just started) gets no bar.
function replayBar(tl, color) {
  if (tl.on.length < 10) return "";
  const pos = t => `${(t / tl.end * 100).toFixed(2)}%`;
  return `<div class="rp"><button class="rp-play" aria-label="Play the game back">▶</button><div class="rp-t">
      <div class="rp-pips" aria-hidden="true">${tl.on.filter(s => s.kind === "goal").map(s => `<i style="left:${pos(tl.at(s))};background:${color(s.team)}"></i>`).join("")}</div>
      <input type="range" min="0" max="${tl.end}" value="${tl.end}" step="1" aria-label="Game time">
      <div class="rp-ps" aria-hidden="true">${tl.periods.map(p => `<span style="flex:${p.len}">${esc(p.name)}</span>`).join("")}</div>
    </div></div><div class="rp-read">${tl.endText}</div>`;
}
// A goal clip plays in a theatre over the page. Its code and the NHL's player only load on the tap. The link is a real
// one, so a new-tab click or a clip with no id still goes to NHL.com.
const clipLink = (url, id) => `<a class="clipbtn" href="${esc(url)}" target="_blank" rel="noopener"${id ? ` data-clip="${esc(id)}"` : ""}><span class="clip-ico" aria-hidden="true">▶</span> Watch</a>`;
let clipOpening = false;
async function openClip(id, list, label = "Next goal") {   // `list`: the reel to step through, when it isn't this game page's
  if (clipOpening || document.querySelector(".clipview")) return;
  clipOpening = true;
  const page = location.hash;
  try {
    const m = await import(`./clip.js${V}`), film = !list && gameUi.films.some(c => c.id === id), reel = list || (film ? gameUi.films : gameUi.reel);
    const at = reel.findIndex(c => c.id === id);   // looked up now: a refresh may have reordered the list
    if (at >= 0 && location.hash === page) m.open({ reel, at, nextLabel: film ? "Next" : label, mark, esc, motionOn, colour: abbr => TEAMS[abbr]?.color || "#333" });
  } catch { toast("Couldn't load that clip. Try again.", true); }
  clipOpening = false;
}

// Replay's code comes down once the page is up, or the moment someone reaches for the puck.
const V = new URL(import.meta.url).search;
let replayMod = null;
const loadReplay = () => replayMod ||= import(`./replay.js${V}`);

// NHL rink coordinates: x -100..100 (end boards), y -42.5..42.5. Home shoots right, away shoots left.
const shotShown = (period, pick) => pick === "all" || period === pick;
function rinkSvg(shots, pick = "all") {
  const color = t => TEAMS[t]?.color || "#888";
  const dot = s => {
    const c = color(s.team), cx = s.x.toFixed(1), cy = (-s.y).toFixed(1), p = `data-p="${esc(s.period)}" data-i="${shots.indexOf(s)}"${shotShown(s.period, pick) ? "" : ` style="display:none"`}`;
    const title = `<title>${esc(s.shooter)} · ${esc(s.period)} ${esc(s.time)} · ${esc(s.kind === "miss" ? "missed" : s.kind)}${s.shot_type ? ` (${esc(s.shot_type)})` : ""}</title>`;
    if (s.kind === "goal") return `<g ${p}><circle cx="${cx}" cy="${cy}" r="3.4" fill="${c}" stroke="var(--text)" stroke-width="1"/>${title}</g>`;
    if (s.kind === "miss") return `<circle ${p} cx="${cx}" cy="${cy}" r="1.6" fill="none" stroke="${c}" stroke-width=".7" opacity=".8">${title}</circle>`;
    return `<circle ${p} cx="${cx}" cy="${cy}" r="1.8" fill="${c}" opacity=".9">${title}</circle>`;
  };
  const line = "var(--border)";
  return `<svg class="rink" viewBox="-101 -44 202 88" role="img" aria-label="Shot map">
      <rect x="-100" y="-42.5" width="200" height="85" rx="28" fill="none" stroke="var(--muted)" stroke-width=".8"/>
      <line x1="0" y1="-42.5" x2="0" y2="42.5" stroke="var(--red)" stroke-opacity=".5" stroke-width="1"/>
      <line x1="-25" y1="-42.5" x2="-25" y2="42.5" stroke="#3b6fd8" stroke-opacity=".5" stroke-width="1"/>
      <line x1="25" y1="-42.5" x2="25" y2="42.5" stroke="#3b6fd8" stroke-opacity=".5" stroke-width="1"/>
      <line x1="-89" y1="-37" x2="-89" y2="37" stroke="var(--red)" stroke-opacity=".4" stroke-width=".5"/>
      <line x1="89" y1="-37" x2="89" y2="37" stroke="var(--red)" stroke-opacity=".4" stroke-width=".5"/>
      <circle cx="0" cy="0" r="15" fill="none" stroke="${line}" stroke-width=".6"/>
      ${[[-69, -22], [-69, 22], [69, -22], [69, 22]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="15" fill="none" stroke="${line}" stroke-width=".6"/>`).join("")}
      <rect x="-93" y="-3" width="4" height="6" fill="none" stroke="var(--muted)" stroke-width=".6"/>
      <rect x="89" y="-3" width="4" height="6" fill="none" stroke="var(--muted)" stroke-width=".6"/>
      ${shots.filter(s => s.kind === "miss").map(dot).join("")}
      ${shots.filter(s => s.kind === "shot").map(dot).join("")}
      ${shots.filter(s => s.kind === "goal").map(dot).join("")}
    </svg>`;
}
function shotMap(shots, a, h, pick = "all", g) {
  const color = t => TEAMS[t]?.color || "#888";
  const periods = [...new Set(shots.map(s => s.period))];
  const count = (t, k) => shots.filter(s => s.team === t && (k ? s.kind === k : s.kind !== "miss")).length;
  if (!periods.includes(pick)) pick = "all";
  return `<h2>Shot map</h2><div class="card pad shotcard">
    <div class="shotlegend"><span>${mark(a)} shoots ←</span><span class="muted small">● shot · ○ miss · ◉ goal</span><span>→ ${mark(h)}</span></div>
    ${rinkSvg(shots, pick)}
    <div class="shotlegend small"><span>${count(a)} on goal · ${count(a, "miss")} missed</span><span>${count(h)} on goal · ${count(h, "miss")} missed</span></div>
    ${replayBar(timeline(shots, a, h, g), color)}
    ${periods.length > 1 ? `<div class="seg" style="margin:10px 0 0">${["all", ...periods].map(p => `<button data-shots="${esc(p)}" class="${p === pick ? "on" : ""}">${p === "all" ? "All" : esc(p)}</button>`).join("")}</div>` : ""}
  </div>`;
}

// ---- Standings -----------------------------------------------------------------------
const STANDING_MODES = [["division", "Division"], ["wildcard", "Wild card"], ["conference", "Conference"], ["league", "League"]];

function standingsTable(rows, opts = {}) {
  const fav = favs();
  return `<div class="card scroll"><table>
    <tr><th colspan="2">Team</th><th>GP</th><th>W</th><th>L</th><th>OT</th><th>PTS</th><th class="wide">RW</th><th>GD</th><th class="wide">L10</th><th>STRK</th></tr>
    ${rows.map((r, i) => `<tr data-t="${r.abbr}" class="${fav.has(r.abbr) ? "fav" : ""}${opts.cutAfter === i ? " cut" : ""}">
      <td class="rank">${opts.rank ? opts.rank(r, i) : i + 1}</td>
      <td class="team"><span class="tm">${mark(r.abbr)}<a href="#/team/${r.abbr}">${esc(r.short || r.abbr)}</a></span></td>
      <td>${r.gp}</td><td>${r.w}</td><td>${r.l}</td><td>${r.otl}</td><td><b>${r.pts}</b>${r.more ? `<span class="wi-more">+${r.more}</span>` : ""}</td><td class="wide">${r.rw}</td>
      <td>${r.gd > 0 ? "+" : ""}${r.gd}</td><td class="wide">${esc(r.l10)}</td><td>${esc(r.streak)}</td></tr>`).join("")}
  </table></div>`;
}

function pwhlStandings(rows) {
  const fav = favs();
  const season = rows[0]?.season ? `<p class="help">${esc(rows[0].season)}${rows.every(r => !r.gp) ? " (not started yet)" : ""}. Points: regulation win 3, overtime or shootout win 2, overtime or shootout loss 1.</p>` : "";
  return `<div class="card scroll"><table>
    <tr><th colspan="2">Team</th><th>GP</th><th>W</th><th>OTW</th><th>OTL</th><th>L</th><th>PTS</th><th>GD</th><th class="wide">L10</th></tr>
    ${rows.map((r, i) => `<tr class="${fav.has(r.abbr) ? "fav" : ""}">
      <td class="rank">${r.clinched ? esc(r.clinched) : i + 1}</td>
      <td class="team"><span class="tm">${mark(r.abbr)}<a href="#/team/${r.abbr}">${esc(r.short || r.code)}</a></span></td>
      <td>${r.gp}</td><td>${r.w}</td><td>${r.otw}</td><td>${r.otl}</td><td>${r.l}</td><td><b>${r.pts}</b></td>
      <td>${r.gd > 0 ? "+" : ""}${r.gd}</td><td class="wide">${esc(r.l10)}</td></tr>`).join("")}
  </table></div>${season}`;
}

// College: overall records (ESPN's college points are always 0), one table per conference, by win percentage.
function collegeStandings(rows, lg) {
  const fav = favs(), confs = [...new Set(rows.map(r => r.conf || "Other"))].sort((x, y) => (x === "Other") - (y === "Other") || x.localeCompare(y));
  const pct = v => v.toFixed(3).replace(/^0/, "");
  const table = list => `<div class="card scroll"><table>
    <tr><th colspan="2">Team</th><th>GP</th><th>W</th><th>L</th><th>T</th><th>PCT</th><th>Poll</th></tr>
    ${list.map((r, i) => `<tr class="${fav.has(r.abbr) ? "fav" : ""}"><td class="rank">${i + 1}</td>
      <td class="team"><span class="tm">${mark(r.abbr)}<a href="#/team/${r.abbr}">${esc(r.short || r.code)}</a></span></td>
      <td>${r.gp}</td><td>${r.w}</td><td>${r.l}</td><td>${r.t}</td><td><b>${pct(r.pct)}</b></td><td>${r.rank || ""}</td></tr>`).join("")}
  </table></div>`;
  const body = confs.map(c => `<h2>${esc(c === "Other" ? "Other teams" : rows.find(r => (r.conf || "Other") === c)?.conf_name || c)}</h2>${table(rows.filter(r => (r.conf || "Other") === c))}`).join("");
  return body + `<p class="help">${esc(LEAGUE_NAME[lg])}${rows[0]?.season ? `, ${esc(rows[0].season)}` : ""}: every game's record, not conference standings (ESPN doesn't publish those). Poll: this week's USCHO ranking.</p>`;
}

// Your teams as shortcuts above the standings, as team-colour cards like Tonight's: the place and record from the team
// cards when the phone has them (/api/myteams), else the points from the table. Every team name in the tables opens
// its page too.
function yourTeamTiles(lg, rows = []) {
  const mine = [...favs()].filter(a => leagueOf(a) === lg);
  const line = a => {
    const c = myTeams.data?.teams?.find(t => t.abbr === a), r = rows.find(x => x.abbr === a);
    if (c?.standing?.place) return `${c.standing.place}${c.record ? ` · ${c.record}` : ""}`;
    return r?.pts != null ? `${r.pts} pts` : "";
  };
  return mine.length ? `<div class="grid tiles-top">${mine.map(a => { const t = TEAMS[a] || {};
    return `<a class="tile team-tile${t.light ? " light" : ""}" href="#/team/${a}" style="--c:${esc(t.color || "#3a3f47")}">
      <span class="ghost" aria-hidden="true">${esc((t.code || a).slice(0, 4))}</span>${mark(a)}
      <span class="tt-n">${esc(teamName(a))}</span>${line(a) ? `<span class="tt-k">${esc(line(a))}</span>` : ""}</a>`; }).join("")}</div>` : "";
}

// The table for a mode, from any list of rows: the real one, or What if?'s.
let whatIfOn = false;
const whatIfPicks = new Map();
function standingsBody(rows, mode) {
  const by = (key, list) => list.reduce((m, r) => ((m[r[key]] ||= []).push(r), m), {});
  let body = "";
  if (mode === "league") {
    body = standingsTable([...rows].sort((x, y) => x.league_rank - y.league_rank));
  } else if (mode === "conference") {
    for (const [conf, list] of Object.entries(by("conf", rows)).sort()) {
      body += `<h2>${esc(conf)}</h2>` + standingsTable(list.sort((x, y) => x.conf_rank - y.conf_rank));
    }
  } else if (mode === "wildcard") {
    for (const [conf, list] of Object.entries(by("conf", rows)).sort()) {
      body += `<h2>${esc(conf)} Conference</h2>`;
      for (const [div, dl] of Object.entries(by("div", list)).sort()) {
        body += `<h2 style="margin-top:12px">${esc(div)}</h2>` + standingsTable(dl.filter(r => r.div_rank <= 3).sort((x, y) => x.div_rank - y.div_rank));
      }
      const wc = list.filter(r => r.div_rank > 3).sort((x, y) => x.wildcard - y.wildcard);
      body += `<h2 style="margin-top:12px">Wild card</h2>` + standingsTable(wc, { cutAfter: 2, rank: (r, i) => i < 2 ? `WC${i + 1}` : "" });
    }
    body += `<p class="help">Top three in each division plus two wild cards per conference make the playoffs. The dashed line is the cut.</p>`;
  } else {
    for (const [div, list] of Object.entries(by("div", rows)).sort()) {
      body += `<h2>${esc(div)}</h2>` + standingsTable(list.sort((x, y) => x.div_rank - y.div_rank));
    }
  }
  return body;
}

async function standingsView(mode = "division") {
  setNav("league");
  showLoading(`Loading standings…`);
  const lg = pageLeague();
  standings(lg).catch(() => null);  // start loading the table while the spoiler check runs
  const hid = (await hiddenToday().catch(() => [])).filter(g => g.state === "final" && leagueOf(g.home.abbr) === lg);
  if (hid.length) {
    view.innerHTML = leagueTabs("standings") + leaguePicker(lg) + spoilCover(hid, "These standings", "include");
    bindLeaguePicker(() => standingsView(mode));
    return;
  }
  if (lg === "pwhl" || isCollege(lg)) {
    let rows;
    try { rows = await standings(lg); } catch (e) { view.innerHTML = failed(e); return; }
    view.innerHTML = leagueTabs("standings") + leaguePicker(lg) + yourTeamTiles(lg, rows) + (lg === "pwhl" ? pwhlStandings(rows) : collegeStandings(rows, lg));
    bindLeaguePicker(() => standingsView(mode));
    return;
  }
  let rows;
  try { rows = await standings(); } catch (e) { view.innerHTML = failed(e); return; }
  view.innerHTML = `${leagueTabs("standings")}${leaguePicker("nhl")}${yourTeamTiles("nhl", rows)}<div class="seg">${STANDING_MODES.map(([k, l]) => `<button data-mode="${k}" class="${k === mode ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="wi-open"><button class="btn small" id="whatif">🔮 What if?</button></div><div id="wi-slot"></div><div id="table">${standingsBody(rows, mode)}</div>`;
  bindLeaguePicker(() => standingsView(mode));
  const opener = view.querySelector(".wi-open");
  const whatIf = async () => {
    opener.hidden = true;
    let games, m;
    try {
      m = await import(`./whatif.js${V}`);
      let day = await api("/api/games?league=nhl");
      const left = d => d.games.filter(g => g.state === "pre" || g.state === "live");
      if (!left(day).length && day.next) day = await api(`/api/games?league=nhl&date=${day.next}`);
      games = left(day);
    } catch (e) { opener.hidden = false; toast(e.detail || "Couldn't load tonight's games.", true); return; }
    m.open({ slot: document.getElementById("wi-slot"), table: document.getElementById("table"), rows, games, picks: whatIfPicks,
      render: next => standingsBody(next, mode), mark, esc, code: abbr => TEAMS[abbr]?.code || abbr, favs, motionOn,
      colour: abbr => TEAMS[abbr]?.color || "#666", light: abbr => TEAMS[abbr]?.light, onClose: () => { opener.hidden = false; whatIfOn = false; } });
    whatIfOn = true;
  };
  document.getElementById("whatif").addEventListener("click", whatIf);
  if (whatIfOn) whatIf();  // the mode switch redraws the page: stay in What if?
  view.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
    try { localStorage.setItem("standingsMode", b.dataset.mode); } catch { /* fine */ }
    standingsView(b.dataset.mode);
  }));
}

const MS_WORD = { goals: ["goal", "goals"], assists: ["assist", "assists"], points: ["point", "points"], gp: ["game", "games"],
  wins: ["win", "wins"], shutouts: ["shutout", "shutouts"] };

// One line per game on a team page: date, opponent, then the time, the live score or the result (spoiler-free aware).
function teamGameRow(g, abbr) {
  const home = g.home.abbr === abbr, opp = home ? g.away.abbr : g.home.abbr;
  const us = home ? g.home : g.away, them = home ? g.away : g.home, extra = g.outcome && g.outcome !== "REG";
  let right;
  if (spoilerHidden(g)) right = `<span class="muted small">🙈 Hidden</span>`;
  else if (g.state === "final") {
    const won = us.score > them.score, tie = us.score === them.score, ot = extra && g.outcome !== "T";
    right = `<b class="${won ? "res-w" : tie ? "" : "res-l"}">${tie ? "T" : won ? "W" : ot && !isCollege(g.league) ? "OTL" : "L"}</b> ${us.score}–${them.score}${ot ? ` <span class="muted small">${esc(g.outcome)}</span>` : ""}`;
  } else if (g.state === "live") right = `<span class="live">LIVE</span> ${us.score ?? 0}–${them.score ?? 0}`;
  else if (g.state === "postponed") right = `<span class="muted small">Postponed</span>`;
  else right = g.start ? esc(time(g.start)) : `<span class="muted small">TBD</span>`;
  return `<a class="grow" href="${gameHref(g)}"><span class="grow-date">${esc(shortDate(g.date))}</span>
    <span class="tm grow-opp">${home ? "vs" : "@"} ${mark(opp)} <span>${rankTag(them)}${esc(TEAMS[opp] ? teamName(opp) : them.name || opp)}</span></span><span class="grow-r">${right}</span></a>`;
}

// The roster and this season's numbers in one table per group, best first: who's who and how they're doing, together.
function rosterTables(d, abbr, lg) {
  const stats = new Map([...d.stats.skaters, ...d.stats.goalies].filter(p => p.pid).map(p => [String(p.pid), p]));
  const who = (p, s) => `<td><span class="pcell">${photo(lg, abbr, p.id, 28)}<span>${plink(p.name, p.id, lg)}
    <span class="muted small">${p.number != null ? `#${p.number}` : ""}${p.group !== "G" && p.pos ? ` ${esc(p.pos)}` : ""}</span></span></span></td>`;
  const dash = `<td class="muted">–</td>`;
  let html = "";
  for (const [k, label] of [["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]]) {
    const rows = d.roster.filter(p => p.group === k).map(p => ({ p, s: stats.get(String(p.id)) }));
    if (!rows.length) continue;
    if (k === "G") {
      rows.sort((x, y) => (y.s?.gp ?? -1) - (x.s?.gp ?? -1));
      html += `<h2>${label}</h2><div class="card scroll"><table class="roster"><tr><th>Player</th><th>GP</th><th>W-L-OT</th><th>GAA</th><th>SV%</th></tr>
        ${rows.map(({ p, s }) => `<tr>${who(p, s)}${s ? `<td>${s.gp}</td><td>${s.w}-${s.l}-${s.otl}</td><td>${s.gaa.toFixed(2)}</td><td>${pct3(s.svpct)}</td>` : dash.repeat(4)}</tr>`).join("")}</table></div>`;
    } else {
      rows.sort((x, y) => (y.s?.p ?? -1) - (x.s?.p ?? -1) || (y.s?.g ?? 0) - (x.s?.g ?? 0) || (x.p.number || 99) - (y.p.number || 99));
      html += `<h2>${label}</h2><div class="card scroll"><table class="roster"><tr><th>Player</th><th>GP</th><th>G</th><th>A</th><th>P</th><th>+/-</th></tr>
        ${rows.map(({ p, s }) => `<tr>${who(p, s)}${s ? `<td>${s.gp}</td><td>${s.g}</td><td>${s.a}</td><td><b>${s.p}</b></td><td>${signed(s.pm)}</td>` : dash.repeat(5)}</tr>`).join("")}</table></div>`;
    }
  }
  return html ? html + `<p class="help">This season. Tap a player for their page.</p>` : `<div class="card pad muted small">No roster yet.</div>`;
}

const TEAM_TABS = [["games", "Games"], ["players", "Players"], ["news", "News"]];
const nw = s => `<span class="nw">${esc(s)}</span>`;   // a phrase that wraps as one piece

// College team pages: the season worked out from the schedule (sog/ncaa.py season_summary), the roster ESPN has (no
// player stats exist for college) and the game videos, each final matched to its game.
function collegeSeason(s) {
  if (!s) return "";
  const word = { W: "Won", L: "Lost", T: "Tied" };
  const cell = (label, value) => value ? `<div class="sstat"><span class="muted small">${esc(label)}</span><b>${esc(value)}</b></div>` : "";
  return `<h2>This season</h2><div class="card pad"><div class="sgrid">
      ${cell("Home", s.home)}${cell("Away", s.away)}${cell(CONF_NAME[s.conf_name] || s.conf_name ? `${CONF_NAME[s.conf_name] || s.conf_name} games` : "", s.conf)}
      ${cell("Goals a game", `${s.gf} for · ${s.ga} against`)}</div>
    ${s.last?.length ? `<div class="form5"><span class="muted small">Last ${s.last.length}</span>${s.last.map(c =>
      `<span class="f5 f5-${c.toLowerCase()}" title="${word[c]}">${c}</span>`).join("")}</div>` : ""}</div>`;
}
function collegeRoster(list) {
  let html = "";
  for (const [k, label] of [["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]]) {
    const rows = list.filter(p => p.group === k);
    if (!rows.length) continue;
    html += `<h2>${label}</h2><div class="card scroll"><table class="croster"><tr><th>#</th><th>Player</th><th>Year</th><th>Hometown</th><th class="wide">Ht</th></tr>
      ${rows.map(p => `<tr><td class="muted">${p.number ?? ""}</td><td><b>${esc(p.name)}</b></td><td>${esc(p.year || "")}</td>
        <td>${esc(p.home || "")}</td><td class="wide">${esc(p.height || "")}</td></tr>`).join("")}</table></div>`;
  }
  return html + `<p class="help">From ESPN. College player stats aren't published there.</p>`;
}
function collegeVideos(list, schedule, abbr) {
  const games = new Map(schedule.map(g => [g.id, g]));
  return `<div class="card" style="margin-top:12px">${list.slice(0, 15).map(v => {
    const g = games.get(v.game), hide = g && spoilerHidden(g);
    const when = g ? shortDate(g.date) : v.time ? shortDate(new Date(v.time).toLocaleDateString("en-CA")) : "";
    const opp = g && (g.home.abbr === abbr ? `vs ${g.away.name || teamName(g.away.abbr)}` : `at ${g.home.name || teamName(g.home.abbr)}`);
    return `<a class="prow" href="${esc(v.url)}" target="_blank" rel="noopener"><span class="prow-main"><b>▶ ${esc(opp || v.title)}</b>
      <span class="muted small">${esc(when)}${hide ? " · 🙈 hidden game" : ""} · ESPN ↗</span></span></a>`;
  }).join("")}</div>`;
}

// The season, game by game: wins above the line, losses below, taller for a bigger margin. The chart is plain boxes and
// its puck is a range input (like Replay's), so dragging, arrow keys and a screen reader all work for nothing.
const RIBBON_MAX = 5;     // goals: anything bigger is drawn the same height
const RIBBON_STEP = 7;    // px per goal
const ribbonPlayed = list => list.filter(g => g.r);
function ribbonBlock(list) {
  const played = ribbonPlayed(list);
  if (played.length < 2) return "";
  const bar = (g, i) => {
    if (!g.r) return `<i class="rb-next" data-i="${i}"></i>`;
    const m = Math.min(Math.abs(g.u - g.t), RIBBON_MAX) * RIBBON_STEP || RIBBON_STEP / 2;   // a tie still gets a mark
    return `<i class="rb-${g.r === "W" ? "w" : g.r === "T" ? "t" : g.r === "OT" ? "o" : "l"}" data-i="${i}" style="--m:${m}px"></i>`;
  };
  return `<h2>This season</h2><div class="card rb">
      <div class="rb-read" id="rb-read"></div>
      <div class="rb-chart"><div class="rb-bars" aria-hidden="true">${list.map(bar).join("")}</div>
        <input type="range" min="0" max="${played.length - 1}" value="${played.length - 1}" step="1" aria-label="Game of the season"></div>
      <p class="rb-key">Above the line: wins. Below: losses. Taller means a bigger margin.</p></div>`;
}
function ribbonRecord(list, upto) {
  const n = k => list.slice(0, upto + 1).filter(g => g.r === k).length, extra = n("OT") + n("T");
  return `${n("W")}-${n("L")}${extra ? `-${extra}` : ""}`;
}
function bindRibbon(list, abbr) {
  const box = view.querySelector(".rb");
  if (!box) return;
  const played = ribbonPlayed(list), range = box.querySelector("input"), read = box.querySelector("#rb-read"), lg = leagueOf(abbr);
  const bars = new Map([...box.querySelectorAll(".rb-bars i")].map(el => [+el.dataset.i, el]));
  let on = null;
  const show = i => {
    const g = played[i], el = bars.get(list.indexOf(g));
    on?.classList.remove("on"); (on = el).classList.add("on");
    const word = { W: "Won", L: "Lost", OT: "Lost", T: "Tied" }[g.r], extra = g.x && !["REG", "T"].includes(g.x) ? ` (${esc(g.x)})` : "";
    read.innerHTML = `<span class="rb-k">Game ${list.indexOf(g) + 1} · ${esc(shortDate(g.d))} · ${esc(ribbonRecord(list, list.indexOf(g)))}</span>
      <a class="rb-g" href="${gameHref({ id: g.id, league: lg })}"><b>${word} ${g.u}–${g.t}</b> ${g.h ? "vs" : "at"} ${esc(teamName(g.o))}${extra}<span aria-hidden="true"> ›</span></a>`;
  };
  range.addEventListener("input", () => show(+range.value));
  // With a mouse the read-out follows the pointer; a finger drags the puck.
  range.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse") return;
    const r = range.getBoundingClientRect(), i = Math.round((e.clientX - r.left) / r.width * (list.length - 1));
    const at = played.findLastIndex(g => list.indexOf(g) <= i);
    if (at >= 0 && at !== +range.value) { range.value = at; show(at); }
  });
  show(played.length - 1);
}

async function teamView(abbr) {
  setNav("league");
  showLoading(`Loading ${esc(fullName(abbr))}…`);
  let d, rows = [];
  let hidden = [];
  try { [d, rows, hidden] = await Promise.all([fast(`/api/team/${encodeURIComponent(abbr)}`, () => teamView(abbr)), standings(leagueOf(abbr)).catch(() => []), hiddenToday().catch(() => [])]); }
  catch (e) { view.innerHTML = failed(e); return; }
  const hid = hidden.filter(g => g.state === "final" && (g.away.abbr === abbr || g.home.abbr === abbr));
  if (hid.length) { view.innerHTML = `<div style="margin-top:12px">${spoilCover(hid, `The ${teamName(abbr)} page`)}</div>`; return; }
  const st = rows.find(r => r.abbr === abbr);
  const fav = favs(), lg = leagueOf(abbr);
  const done = d.schedule.filter(g => g.state === "final").reverse();
  const ahead = d.schedule.filter(g => g.state !== "final");
  const [next, ...later] = ahead;
  const isFav = fav.has(abbr);
  let tab = "games";
  try { tab = localStorage.getItem("teamTab") || tab; } catch { /* fine */ }
  // College: ESPN has rosters for about half the men's teams (none of the women's) and game videos for about half.
  const C = d.college || {};
  const tabs = isCollege(lg) ? [["games", "Games"], ...(C.roster?.length ? [["roster", "Roster"]] : []), ...(C.highlights?.length ? [["videos", "Highlights"]] : [])]
    : TEAM_TABS;
  if (!tabs.some(([k]) => k === tab)) tab = "games";
  const body = {
    games: () => `${later.length ? `<h2>Coming up</h2><div class="card">${later.slice(0, 8).map(g => teamGameRow(g, abbr)).join("")}</div>` : ""}
      ${done.length ? `<h2>Recent results</h2><div class="card">${done.slice(0, 10).map(g => teamGameRow(g, abbr)).join("")}</div>` : ""}
      ${!later.length && !done.length ? `<div class="card pad muted small">No games scheduled.</div>` : ""}`,
    players: () => `${d.milestones?.length ? `<h2>Close to a milestone</h2><div class="card">${d.milestones.map(m =>
      `<div class="ms-row"><div><b>${plink(m.name, m.id)}</b><div class="muted small">${m.now.toLocaleString()} career ${MS_WORD[m.stat][1]} · next: ${m.target.toLocaleString()}</div></div>
        <span class="pill info">${m.left} to go</span></div>`).join("")}</div>` : ""}${rosterTables(d, abbr, lg)}`,
    news: () => d.wire?.length ? `<div class="card" style="margin-top:12px">${d.wire.slice(0, 12).map(i => wireItem(i, new Set(), hidden)).join("")}</div>`
      : `<div class="card pad muted small">No news or moves lately.</div>`,
    roster: () => collegeRoster(C.roster),
    videos: () => collegeVideos(C.highlights, d.schedule, abbr),
  };
  const pollMove = p => !p ? "" : !p.previous ? " (new)" : p.previous > p.rank ? ` (▲${p.previous - p.rank})` : p.previous < p.rank ? ` (▼${p.rank - p.previous})` : "";
  // The number that matters most, big: points, or a college team's place in the poll.
  const big = isCollege(lg) ? (C.poll ? [`${C.poll.rank}`, "in the poll"] : null) : st ? [`${st.pts}`, "points"] : null;
  view.innerHTML = `${backLink("#/league", "League")}<div class="card banner team-head" style="--c:${esc(TEAMS[abbr]?.color || "#444")}">
      ${mark(abbr, true)}
      <div class="bn-text"><h1>${esc(fullName(abbr))}</h1>
      ${isCollege(lg) ? `<div class="muted small">${[C.season?.record || (st ? `${st.w}-${st.l}-${st.t}` : ""),
          C.poll ? `No. ${C.poll.rank} in the poll${pollMove(C.poll)}` : "", leagueLabel(abbr)].filter(Boolean).map(nw).join(" · ")}</div>
        ${C.venue ? `<div class="muted small">${[C.venue.name, C.venue.town].filter(Boolean).map(nw).join(" · ")}</div>` : ""}`
        : st && lg === "pwhl" ? `<div class="muted small">${st.w}-${st.otw}-${st.otl}-${st.l} · ${st.pts} pts · ${esc(ordinal(st.league_rank))} in the PWHL${st.season ? ` (${esc(st.season)})` : ""}</div>`
        : st ? `<div class="muted small">${st.w}-${st.l}-${st.otl} · ${st.pts} pts · ${esc(ordinal(st.div_rank))} in the ${esc(st.div)}${st.streak ? ` · ${esc(st.streak)}` : ""}</div>` : ""}
      <div class="bn-acts"><button class="btn small" id="fav">${isFav ? "★ Favorite" : "☆ Favorite"}</button><a class="btn small" href="#/compare/${encodeURIComponent(abbr)}">⇄ Compare</a></div></div>
      ${big ? `<div class="bn-big"><b>${esc(big[0])}</b><span>${esc(big[1])}</span></div>` : ""}
    </div>
    ${isCollege(lg) ? collegeSeason(C.season) : ""}
    ${next ? `<h2>${next.state === "live" ? "On now" : "Next game"}</h2><div class="card">${gameCard(next, fav)}</div>` : ""}
    ${ribbonBlock(d.ribbon || [])}
    ${tabs.length > 1 ? `<div class="seg" role="tablist">${tabs.map(([k, l]) => `<button data-ttab="${k}" class="${k === tab ? "on" : ""}">${l}</button>`).join("")}</div>` : ""}
    <div id="ttab">${body[tab]()}</div>`;
  bindRibbon(d.ribbon || [], abbr);
  view.querySelectorAll("[data-ttab]").forEach(b => b.addEventListener("click", () => {
    tab = b.dataset.ttab;
    try { localStorage.setItem("teamTab", tab); } catch { /* fine */ }
    view.querySelectorAll("[data-ttab]").forEach(x => x.classList.toggle("on", x === b));
    document.getElementById("ttab").innerHTML = body[tab]();
  }));
  document.getElementById("fav").addEventListener("click", async () => {
    const list = new Set(ME.settings.favorites);
    list.has(abbr) ? list.delete(abbr) : list.add(abbr);
    ME.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify({ ...ME.settings, favorites: [...list] }) });
    teamView(abbr);
  });
}

// ---- players: pages, leaders, search -------------------------------------------------------------
// Photos and logos come from the app's own /img/ (shrunk once on the server, then kept by the phone). Text never
// waits for them: they load lazily into fixed-size spots, and one that's missing just leaves the spot empty.
const photosOn = () => ME?.settings?.photos !== false;
const playerHref = (league, pid) => `#/${league === "pwhl" ? "pplayer" : "player"}/${pid}`;
const plink = (name, pid, league = "nhl") => pid ? `<a class="plink" href="${playerHref(league, pid)}">${esc(name)}</a>` : esc(name);
function photo(league, team, pid, size = 32) {
  if (!photosOn() || !pid || !team) return "";
  return `<img class="ph" src="/img/p/${league}/${encodeURIComponent(team)}/${pid}-${size > 48 ? 192 : 96}.webp" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`;
}
// One listener for every photo on every page: one that won't load just leaves its spot empty.
document.addEventListener("error", e => { if (e.target.classList?.contains("ph")) e.target.classList.add("gone"); }, true);

const ageOf = born => {
  if (!born) return null;
  const b = new Date(born), n = new Date();
  return n.getFullYear() - b.getFullYear() - (n < new Date(n.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
};
const pct3 = v => (v || 0).toFixed(3).replace(/^0/, "");
const signed = v => `${v > 0 ? "+" : ""}${v}`;
const POS_NAME = { C: "Center", L: "Left wing", R: "Right wing", D: "Defense", G: "Goalie", F: "Forward" };
let playerTab = "games", allLeagues = false;

function statLine(s, goalie) {
  const cells = goalie
    ? [["GP", s.gp], ["W", s.w], ["L", s.l], ["OT", s.otl], ["GAA", s.gaa.toFixed(2)], ["SV%", pct3(s.svpct)], ["SO", s.so]]
    : [["GP", s.gp], ["G", s.g], ["A", s.a], ["P", s.p], ["+/-", signed(s.pm)], ...(s.toi ? [["TOI", s.toi]] : [])];
  return `<div class="statline">${cells.map(([k, v]) => `<div><b>${esc(v)}</b><span>${k}</span></div>`).join("")}</div>`;
}

// The last games as bars: points for skaters, save % for goalies (from .800 up). Oldest on the left, like reading a
// season. Plain boxes, not a drawing, so the labels stay text-sized at any screen width.
function formChart(log, goalie) {
  const games = log.slice(0, 10).reverse();
  if (games.length < 2) return "";
  const top = goalie ? 0.2 : Math.max(3, ...games.map(g => g.p));
  const height = g => goalie ? Math.max(0, (g.svpct || 0) - 0.8) / top : g.p / top;
  return `<div class="card pad"><div class="muted small">${goalie ? "Save % — last games" : "Points — last games"}</div>
    <div class="form" role="img" aria-label="${goalie ? "Save percentage" : "Points"} in the last ${games.length} games">${games.map(g => `
      <div class="form-col"><div class="form-area"><span class="form-v">${goalie ? pct3(g.svpct) : g.p}</span>
        <span class="form-bar${(goalie ? g.dec === "W" : g.p) ? " hit" : ""}" style="height:${Math.max(3, Math.round(height(g) * 100))}%"></span></div>
        <span class="form-x">${esc(TEAMS[g.opp]?.code || g.opp)}</span></div>`).join("")}</div></div>`;
}

function gameLogTable(log, goalie, league) {
  if (!log.length) return `<div class="card pad muted small">No games yet this season.</div>`;
  const opp = g => `<span class="tm">${g.home ? "vs" : "@"} ${mark(g.opp)}</span>`;
  const link = g => g.game ? ` data-href="${league === "pwhl" ? "#/pgame/" : "#/game/"}${g.game}"` : "";
  return `<div class="card scroll"><table class="log">${goalie
    ? `<tr><th>Date</th><th>Opp</th><th>Dec</th><th>SA</th><th>GA</th><th>SV%</th><th>TOI</th></tr>
      ${log.map(g => `<tr${link(g)}><td class="muted">${esc(shortDate(g.date))}</td><td>${opp(g)}</td><td>${esc(g.dec || "–")}</td><td>${g.sa}</td><td>${g.ga}</td><td>${pct3(g.svpct)}</td><td>${esc(g.toi || "")}</td></tr>`).join("")}`
    : `<tr><th>Date</th><th>Opp</th><th>G</th><th>A</th><th>P</th><th>+/-</th><th>S</th><th>TOI</th></tr>
      ${log.map(g => `<tr${link(g)}><td class="muted">${esc(shortDate(g.date))}</td><td>${opp(g)}</td><td>${g.g}</td><td>${g.a}</td><td><b>${g.p}</b></td><td>${signed(g.pm)}</td><td>${g.shots}</td><td>${esc(g.toi || "")}</td></tr>`).join("")}`}
  </table></div><p class="help">Tap a game to open it.</p>`;
}

function careerBlock(d) {
  const goalie = d.goalie, c = d.career || {};
  const totals = [["Regular season", c.regular], ["Playoffs", c.playoffs]].filter(([, s]) => s && s.gp)
    .map(([label, s]) => `<div class="subhead">${label}</div><div class="pad-x">${statLine(s, goalie)}</div>`).join("");
  const head = goalie ? "<th>GP</th><th>W</th><th>L</th><th>OT</th><th>GAA</th><th>SV%</th>" : "<th>GP</th><th>G</th><th>A</th><th>P</th><th>+/-</th>";
  const cells = s => goalie ? `<td>${s.gp}</td><td>${s.w}</td><td>${s.l}</td><td>${s.otl}</td><td>${s.gaa.toFixed(2)}</td><td>${pct3(s.svpct)}</td>`
    : `<td>${s.gp}</td><td>${s.g}</td><td>${s.a}</td><td><b>${s.p}</b></td><td>${signed(s.pm)}</td>`;
  const pro = d.league === "pwhl" ? "PWHL" : "NHL";
  const others = d.seasons.filter(s => s.league !== pro).length;
  const rows = d.seasons.map(s => `<tr class="${s.league === pro ? "" : "minor"}"><td>${esc(s.season)}</td><td>${esc(s.team || "")}${s.league !== pro ? ` <span class="muted small">${esc(s.league || "")}</span>` : ""}</td>${cells(s)}</tr>`).join("");
  return `${totals ? `<h2>Career</h2><div class="card">${totals}</div>` : ""}
    ${rows ? `<h2>Season by season</h2><div class="card scroll"><table class="seasons${allLeagues ? " all" : ""}"><tr><th>Season</th><th>Team</th>${head}</tr>${rows}</table></div>
      <p class="help">Regular season${allLeagues ? `, every league (grey rows: before or besides the ${pro})` : ` in the ${pro}`}.
      ${others ? `<button class="linkish" data-allleagues>${allLeagues ? `Just the ${pro}` : `Show every league (${others} more)`}</button>` : ""}</p>` : ""}
    ${d.awards?.length ? `<h2>Awards</h2><div class="card">${d.awards.map(a => `<div class="ms-row"><b>${esc(a.name)}</b><span class="muted small">${esc(a.seasons.join(", "))}</span></div>`).join("")}</div>` : ""}`;
}

// MoneyPuck's numbers, each with how it ranks among the league's regulars at that position group.
function advancedBlock(d) {
  const a = d.advanced;
  if (!a) return `<div class="card pad muted small">No advanced stats for this player yet this season.</div>`;
  const bar = (label, value, pct, note) => `<div class="adv"><div class="adv-top"><span>${label}</span><b>${value}</b></div>
    ${pct == null ? "" : `<div class="adv-bar"><span style="width:${Math.max(3, pct)}%"></span></div><div class="muted small">${note ? `${esc(note)} · ` : ""}better than ${pct}% of regulars</div>`}</div>`;
  let rows;
  if (a.goalie) {
    rows = bar("Goals saved above expected", signed(a.gsax), a.pct?.gsax, `${a.ga} allowed on ${a.xga} expected`)
      + (a.hdsv != null ? bar("High-danger save %", pct3(a.hdsv), a.pct?.hdsv, `${a.hd} high-danger shots faced`) : "");
  } else {
    const diff = Math.round((a.goals - a.xg) * 10) / 10;
    const finish = Math.abs(diff) < 0.5 ? "scoring about as expected" : diff > 0 ? `${signed(diff)} more than expected` : `${Math.abs(diff)} fewer than expected`;
    rows = bar("Expected goals", a.xg.toFixed(1), a.pct?.xg, `${a.goals} actual goals: ${finish}`)
      + bar("Expected goals share (5-on-5)", `${a.xgf}%`, a.pct?.xgf, "of the chances while on the ice")
      + bar("Shot attempts share (5-on-5)", `${a.cf}%`, a.pct?.cf, `${a.attempts} own attempts`);
  }
  return `<div class="card pad">${rows}</div>
    <p class="help">Expected goals count each shot by how often shots like it go in (distance, angle, rebound, rush).
      Advanced stats: <a href="${esc(d.credit || "https://moneypuck.com")}" target="_blank" rel="noopener">MoneyPuck.com</a>.</p>`;
}

async function playerView(id, league = "nhl") {
  setNav("league");
  showLoading("Loading player…");
  const path = league === "pwhl" ? `/api/pwhl/player/${id}` : `/api/player/${id}`;
  let d, hidden = [];
  try { [d, hidden] = await Promise.all([fast(path, () => playerView(id, league)), hiddenToday().catch(() => [])]); }
  catch (e) { view.innerHTML = e.status === 404 ? `${backLink("#/league", "League")}<div class="card pad">That player isn't in the league's records.</div>` : failed(e); return; }
  const hid = d.team ? hidden.filter(g => g.state === "final" && (g.away.abbr === d.team || g.home.abbr === d.team)) : [];
  if (hid.length) { view.innerHTML = `<div style="margin-top:12px">${spoilCover(hid, `${d.name}'s page`)}</div>`; return; }
  const f = d.facts || {}, age = ageOf(f.born);
  const chips = [age != null ? `${age} yrs` : "", f.height || "", f.weight ? `${f.weight} lb` : "",
    f.shoots ? `${d.goalie ? "Catches" : "Shoots"} ${f.shoots}` : "", f.country || ""].filter(Boolean);
  const hasAdv = league === "nhl";
  if (playerTab === "advanced" && !hasAdv) playerTab = "games";
  const tabs = [["games", "Games"], ["career", "Career"], ...(hasAdv ? [["advanced", "Advanced"]] : [])];
  const body = { games: () => formChart(d.log, d.goalie) + gameLogTable(d.log, d.goalie, league), career: () => careerBlock(d), advanced: () => advancedBlock(d) };
  view.innerHTML = `${backLink("#/league", "League")}
    <div class="card banner phero" style="--c:${esc(TEAMS[d.team]?.color || "#444")}">
      ${photosOn() ? `<div class="phero-ph">${photo(league, d.team || "", d.id, 96)}</div>` : ""}
      <div class="phero-main bn-text">
        <h1>${esc(d.name)}</h1>
        <div class="muted small">${esc(POS_NAME[d.pos] || d.pos || "")}</div>
        ${d.team ? `<a class="tm phero-team" href="#/team/${d.team}">${mark(d.team)}<span>${esc(fullName(d.team))}</span></a>` : `<div class="muted small">${d.active ? "" : "Not active"}</div>`}
        <div class="bn-acts"><a class="btn small" href="#/compare/${league === "pwhl" ? "q" : "p"}${esc(d.id)}">⇄ Compare</a></div>
      </div>
      ${d.number != null ? `<div class="bn-big bn-num" aria-label="Number ${esc(d.number)}"><b>${esc(d.number)}</b></div>` : ""}
    </div>
    ${chips.length ? `<div class="chipsrow">${chips.map(c => `<span class="chip">${esc(c)}</span>`).join("")}</div>` : ""}
    ${f.birthplace || d.draft ? `<p class="help">${f.birthplace ? `Born in ${esc(f.birthplace)}${f.born ? `, ${esc(new Date(f.born + "T12:00").toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }))}` : ""}.` : ""}
      ${d.draft ? ` Drafted ${esc(d.draft)}.` : ""}</p>` : ""}
    ${d.season ? `<h2>${esc(d.season.label)} season</h2><div class="card pad">${statLine(d.season, d.goalie)}</div>` : ""}
    <div class="seg" role="tablist">${tabs.map(([k, l]) => `<button data-ptab="${k}" class="${k === playerTab ? "on" : ""}">${l}</button>`).join("")}</div>
    <div id="ptab">${body[playerTab]()}</div>`;
  const bindRows = () => {
    view.querySelectorAll("tr[data-href]").forEach(r => r.addEventListener("click", () => { location.hash = r.dataset.href; }));
    view.querySelector("[data-allleagues]")?.addEventListener("click", () => {
      allLeagues = !allLeagues;
      document.getElementById("ptab").innerHTML = body[playerTab]();
      bindRows();
    });
  };
  bindRows();
  view.querySelectorAll("[data-ptab]").forEach(b => b.addEventListener("click", () => {
    playerTab = b.dataset.ptab;
    view.querySelectorAll("[data-ptab]").forEach(x => x.classList.toggle("on", x === b));
    document.getElementById("ptab").innerHTML = body[playerTab]();
    bindRows();
  }));
}

// League tab: Standings | Leaders, as one row above either page.
const leagueTabs = current => `<div class="seg seg-top" data-swaps>${[["#/league", "standings", "Standings"], ["#/leaders", "leaders", "Leaders"]].map(([href, k, l]) =>
  `<a href="${href}" class="${k === current ? "on" : ""}">${l}</a>`).join("")}</div>`;
const LEADER_CATS = [["points", "Points"], ["goals", "Goals"], ["assists", "Assists"], ["wins", "Wins"], ["savePctg", "SV%"], ["goalsAgainstAverage", "GAA"]];

async function leadersView(quiet = false) {
  setNav("league");
  if (!quiet) showLoading("Loading leaders…");
  const lg = pageLeague();
  if (isCollege(lg)) {
    view.innerHTML = `${leagueTabs("leaders")}${leaguePicker(lg)}<div class="card pad muted small">No leaders for college hockey: ESPN doesn't publish college player stats.</div>`;
    bindLeaguePicker(() => leadersView());
    return;
  }
  let cat = "points";
  try { cat = localStorage.getItem("leadersCat") || cat; } catch { /* fine */ }
  let d, hid = [];
  try { [d, hid] = await Promise.all([fast(`/api/leaders?league=${lg}`, () => leadersView(true)), hiddenToday().catch(() => [])]); }
  catch (e) { view.innerHTML = leagueTabs("leaders") + failed(e); return; }
  hid = hid.filter(g => g.state === "final" && leagueOf(g.home.abbr) === lg);
  if (hid.length) {
    view.innerHTML = leagueTabs("leaders") + leaguePicker(lg) + spoilCover(hid, "The leaders", "include");
    bindLeaguePicker(() => leadersView());
    return;
  }
  const rows = d.cats[cat] || [];
  const fmt = v => cat === "savePctg" ? pct3(v) : cat === "goalsAgainstAverage" ? (+v).toFixed(2) : v;
  const fav = favs();
  view.innerHTML = `${leagueTabs("leaders")}${leaguePicker(lg)}
    <div class="seg">${LEADER_CATS.map(([k, l]) => `<button data-cat="${k}" class="${k === cat ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="card">${rows.length ? rows.map((r, i) => `<a class="prow${fav.has(r.team) ? " fav" : ""}" href="${playerHref(lg, r.pid)}">
      <span class="rank">${i && fmt(rows[i - 1].value) === fmt(r.value) ? "" : i + 1}</span>${photo(lg, r.team, r.pid, 36)}
      <span class="prow-main"><b>${esc(r.name)}</b><span class="muted small">${mark(r.team)} ${esc(r.pos || "")}</span></span>
      <span class="prow-val">${fmt(r.value)}</span></a>`).join("") : `<div class="pad muted small">No numbers yet this season.</div>`}</div>
    <p class="help">${esc(d.season)} regular season.${["savePctg", "goalsAgainstAverage"].includes(cat) ? " Goalies with enough starts to count." : ""} Your teams' players are highlighted.</p>`;
  bindLeaguePicker(() => leadersView());
  view.querySelectorAll("[data-cat]").forEach(b => b.addEventListener("click", () => {
    try { localStorage.setItem("leadersCat", b.dataset.cat); } catch { /* fine */ }
    leadersView(true);
  }));
}

// Search: players (every roster, both leagues), teams, and the next and last game of the team you typed. The
// player list arrives once (~10 KB); every key press after that is searched on the phone, with no waiting.
let searchText = "";
const fold = s => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// What fans call teams beyond city and nickname.
const TEAM_ALIASES = { MTL: ["habs"], TOR: ["leafs"], BOS: ["bs"], PIT: ["pens"], WSH: ["caps"], TBL: ["bolts", "tampa"], COL: ["avs"],
  CAR: ["canes"], OTT: ["sens"], NSH: ["preds"], VAN: ["nucks"], NYI: ["isles"], CHI: ["hawks"], CBJ: ["jackets"], VGK: ["knights"],
  DET: ["wings"], LAK: ["la"], NJD: ["jersey"], PHI: ["philly"] };

// Edit distance, giving up past `max` (typo matching only needs "is it within 1 or 2").
function near(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...row) > max) return false;
    prev = row;
  }
  return prev[b.length] <= max;
}

// "pastrnak vs kaprizov", "bruins v leafs": the top match on each side, as a Compare link.
const VS = /\s+(?:vs?\.?|versus|against)\s+/i;
const playerSide = ([pid, , team]) => `${leagueOf(team) === "pwhl" ? "q" : "p"}${pid}`;
function versusLink(text, players) {
  const parts = text.split(VS);
  if (parts.length !== 2 || parts.some(p => p.trim().length < 2)) return "";
  const [x, y] = parts.map(p => searchResults(p, players));
  const row = (href, left, right) => `<h2>Compare</h2><div class="card"><a class="prow" href="${href}"><span class="prow-main"><b>${esc(left)} vs ${esc(right)}</b><span class="muted small">Side by side</span></span><span aria-hidden="true">⇄</span></a></div>`;
  if (x.teams[0] && y.teams[0] && x.teams[0] !== y.teams[0]) return row(`#/compare/${x.teams[0]}/${y.teams[0]}`, fullName(x.teams[0]), fullName(y.teams[0]));
  if (x.players[0] && y.players[0] && x.players[0][0] !== y.players[0][0]) return row(`#/compare/${playerSide(x.players[0])}/${playerSide(y.players[0])}`, x.players[0][1], y.players[0][1]);
  return "";
}

function searchResults(q, players) {
  const plain = s => fold(s).replace(/['’.]/g, "");   // "B's", "St. Louis", "O'Reilly" typed either way
  const f = plain(q.trim());
  if (f.length < 2) return { teams: [], players: [] };
  const score = s => { const t = plain(s); return t.startsWith(f) ? 0 : t.split(/[\s-]/).some(w => w.startsWith(f)) ? 1 : t.includes(f) ? 2 : -1; };
  const teams = Object.entries(TEAMS).map(([abbr, t]) => [abbr, Math.min(...[t.name, t.place, `${t.place} ${t.name}`, t.code || abbr, ...(TEAM_ALIASES[abbr] || [])]
    .map(score).map(x => x < 0 ? 9 : x))])
    .filter(([, s]) => s < 9).sort((x, y) => x[1] - y[1] || teamName(x[0]).localeCompare(teamName(y[0]))).map(([a]) => a);
  const fav = favs();
  let found = players.map(p => [p, score(p[1])]).filter(([, s]) => s >= 0);
  // A misspelling ("pastranak", "mcdavis"): names with a word within 1 letter (2 for long words) of what was typed.
  if (found.length < 3 && f.length >= 4 && !f.includes(" ")) {
    const max = f.length >= 7 ? 2 : 1, have = new Set(found.map(([p]) => p));
    found = found.concat(players.filter(p => !have.has(p) && plain(p[1]).split(/[\s-]/).some(w => near(f, w, max))).map(p => [p, 3]));
  }
  found = found.sort((x, y) => x[1] - y[1] || (fav.has(y[0][2]) - fav.has(x[0][2])) || x[0][1].localeCompare(y[0][1])).slice(0, 30).map(([p]) => p);
  return { teams: teams.slice(0, 6), players: found };
}

async function searchView() {
  setNav("search");
  view.innerHTML = `<h1>Search</h1>
    <input class="field search-box" id="q" type="search" placeholder="Players and teams" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(searchText)}">
    <div id="results"></div>`;
  const box = document.getElementById("q"), out = document.getElementById("results");
  if (!searchText) box.focus();
  let players = null;
  const draw = async () => {
    searchText = box.value;
    if (!players) { out.innerHTML = searchText.trim().length >= 2 ? `<div class="empty">Loading players…</div>` : ""; return; }
    const r = searchResults(searchText, players);
    if (searchText.trim().length < 2) { out.innerHTML = `<p class="help">Type a name: Pastrnak, Keller, Bruins, Fleet… or two with "vs" between them to compare.</p>`; return; }
    const versus = versusLink(searchText, players);
    if (versus) { out.innerHTML = versus; return; }
    if (!r.teams.length && !r.players.length) { out.innerHTML = `<div class="card pad muted small">Nothing matches “${esc(searchText.trim())}”.</div>`; return; }
    out.innerHTML = `${r.teams.length ? `<h2>Teams</h2><div class="card">${r.teams.map(a => `<a class="prow" href="#/team/${a}">${mark(a, true)}<span class="prow-main"><b>${esc(fullName(a))}</b><span class="muted small">${esc(leagueLabel(a))}</span></span></a>`).join("")}</div>
      <div id="teamgames"></div>` : ""}
      ${r.players.length ? `<h2>Players</h2><div class="card">${r.players.map(([pid, name, team, pos]) => `<a class="prow" href="${playerHref(leagueOf(team), pid)}">${photo(leagueOf(team), team, pid, 36)}
        <span class="prow-main"><b>${esc(name)}</b><span class="muted small">${mark(team)} ${esc(teamName(team))} · ${esc(pos || "")}</span></span></a>`).join("")}</div>` : ""}`;
    if (r.teams.length) {
      const abbr = r.teams[0], want = searchText;
      const t = await fast(`/api/team/${encodeURIComponent(abbr)}`, () => {}).catch(() => null);
      const box2 = document.getElementById("teamgames");
      if (!t || !box2 || want !== searchText) return;
      const last = t.schedule.filter(g => g.state === "final").slice(-1), next = t.schedule.filter(g => g.state !== "final").slice(0, 1);
      const hidden = await hiddenToday().catch(() => []);
      const shown = [...next, ...last].filter(g => !hidden.some(h => h.id === g.id));
      if (shown.length) box2.innerHTML = `<h2>${esc(teamName(abbr))} games</h2><div class="card">${shown.map(g => `<div class="subhead">${esc(shortDate(g.date))}</div>${gameCard(g, favs())}`).join("")}</div>`;
    }
  };
  box.addEventListener("input", draw);
  draw();
  try { players = (await fast("/api/search", () => {})).players; } catch (e) { out.innerHTML = failed(e); return; }
  draw();
}

function ordinal(n) {
  if (!n) return "";
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th")}`;
}

// ---- Settings -------------------------------------------------------------------------------
// Every tap saves straight away (no Save button). Saves queue up so they land in order; a toast says how it went.
let settingsQueue = Promise.resolve();
// First-run setup, one question a screen (web/welcome.js). New friends get it once; Settings can run it again.
function openWelcome() {
  import(`./welcome.js${V}`).then(m => m.open({ teams: ME.teams, leagueOf, mark, esc, name: teamName, colour: abbr => TEAMS[abbr]?.color || "#444",
    services: ME.services, settings: ME.settings, save: saveSettings, done: route })).catch(() => {});   // the app works without it
}
function saveSettings(patch) {
  ME.settings = { ...ME.settings, ...patch };
  if ("favorites" in patch || "accent" in patch) applyAccent();
  const body = JSON.stringify(ME.settings);
  settingsQueue = settingsQueue.then(() => api("/api/settings", { method: "PUT", body }))
    .then(() => toast("Saved ✓"), () => toast("Couldn't save. Check your connection and try again.", true));
  if ("favorites" in patch || "dock" in patch) settingsQueue.then(syncDock);   // after the save: /api/live answers from it
  return settingsQueue;
}

let toastTimer = null;
function toast(text, bad = false) {
  let el = document.getElementById("toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.setAttribute("role", "status"); document.body.append(el); }
  el.textContent = text;
  el.className = `toast show${bad ? " bad" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = "toast"; }, bad ? 4000 : 1400);
}

// NHL teams by division, then the PWHL (no divisions).
function teamGroups() {
  const groups = {};
  for (const [abbr, t] of Object.entries(TEAMS)) {
    if (isCollege(leagueOf(abbr))) continue;
    const g = leagueOf(abbr) === "pwhl" ? "PWHL" : t.div || "NHL";
    (groups[g] ||= []).push(abbr);
  }
  const order = ["Atlantic", "Metropolitan", "Central", "Pacific", "NHL", "PWHL"];
  return order.filter(g => groups[g]).map(g => [g, groups[g].sort((a, b) => teamName(a).localeCompare(teamName(b)))]);
}
// One college league's teams by conference; schools outside Division I (they turn up as opponents) last.
const CONF_NAME = { HE: "Hockey East", ECAC: "ECAC Hockey", NCHC: "NCHC", CCHA: "CCHA", AHA: "Atlantic Hockey America",
  "Big Ten": "Big Ten", IND: "Independents", WCHA: "WCHA", NEWHA: "NEWHA" };
function collegeGroups(lg) {
  const groups = {};
  for (const [abbr, t] of Object.entries(TEAMS)) {
    if (leagueOf(abbr) !== lg) continue;
    (groups[CONF_NAME[t.div] || "Other schools"] ||= []).push(abbr);
  }
  return Object.entries(groups).sort(([x], [y]) => (x === "Other schools") - (y === "Other schools") || x.localeCompare(y))
    .map(([g, list]) => [g, list.sort((a, b) => teamName(a).localeCompare(teamName(b)))]);
}

let editingTeams = false;
const followsCollege = () => shownLeagues().some(isCollege) || (ME.settings.favorites || []).some(a => isCollege(leagueOf(a)));
function settingsView() {
  setNav("settings");
  const s = ME.settings;
  const fav = s.favorites || [];
  const open = editingTeams || !fav.length;
  const local = (s.local || [])[0] || "";
  const services = s.services || [];
  const country = s.country || "US", ca = country === "CA";
  const guess = !local && fav.find(a => leagueOf(a) === "nhl");
  const nhlGroups = teamGroups().filter(([g]) => g !== "PWHL");

  const mine = fav.length ? `<div class="myteams">${fav.map(a =>
    `<a class="myteam" href="#/team/${a}">${mark(a, true)}<span><b>${esc(fullName(a))}</b><span class="muted small">${esc(leagueLabel(a))}</span></span></a>`).join("")}</div>` : "";
  const chips = groups => groups.map(([g, list]) => `<div class="subhead">${esc(g)}</div><div class="chips">${list.map(a =>
    `<label>${mark(a)}<input type="checkbox" name="favorites" value="${a}" ${fav.includes(a) ? "checked" : ""}>${esc(teamName(a))}</label>`).join("")}</div>`).join("");
  // College: 160 schools, so each league folds away (open when you follow one of its teams).
  const picker = `<div class="team-picker">${chips(teamGroups())}${COLLEGE.map(lg => {
    const n = fav.filter(a => leagueOf(a) === lg).length;
    return `<details class="college-pick"${n ? " open" : ""}><summary>${esc(LEAGUE_NAME[lg])}${n ? ` · ${n} picked` : ""}</summary>${chips(collegeGroups(lg))}</details>`;
  }).join("")}</div>`;

  view.innerHTML = `
    <h1>Settings</h1>
    ${ME?.wrapped ? `<a class="card pad whatsnew-link" href="#/wrapped"><b>Your ${ME.wrapped.year} Wrapped</b><span class="muted small">Your year in Pick'em, made to screenshot →</span></a>` : ""}
    <a class="card pad whatsnew-link" href="#/new"><b>What's new</b>${changeSummary().count ? ` <span class="pill info">${changeSummary().count} new</span>` : ""}<span class="muted small">Every update to the app →</span></a>
    <p class="help">Changes save as you make them.</p>

    <div class="group-title">You</div>
    <div class="section-head"><h2>Your teams</h2>${fav.length ? `<button class="btn small" id="editteams">${open ? "Done" : "Edit"}</button>` : ""}</div>
    <div class="card">${open ? (fav.length ? "" : `<div class="pad small">Tap your teams. They're pinned to the top of Tonight, highlighted everywhere, and the ones you get alerts for.</div>`) + picker : mine}</div>
    ${open && fav.length ? `<p class="help">Tap a team again to remove it.</p>` : ""}
    <p class="help"><button class="linkish" id="rewelcome">Set up again, one question at a time</button></p>

    <h2>Your name</h2>
    <div class="card"><label class="row-field"><span><b>Name friends see</b><span class="muted small">On Pick'em and on games you're watching. Empty = "${esc(ME.email.split("@")[0])}". Your email is never shown.</span></span>
      <input class="field" id="nickname" maxlength="24" autocomplete="nickname" placeholder="${esc(ME.email.split("@")[0])}" value="${esc(s.nickname || "")}"></label></div>

    <h2>Where you watch</h2>
    <div class="card">
      <label class="row-field"><span><b>Country</b><span class="muted small">TV deals and blackouts differ</span></span>
        <select id="country" class="field">${[["US", "United States"], ["CA", "Canada"]].map(([k, l]) =>
          `<option value="${k}" ${k === country ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="row-field"><span><b>${ca ? "Home region" : "Home market"}</b><span class="muted small">${ca
        ? "Whose regional games (TSN, RDS, Sportsnet regional) you get on TV. Other regions' games are on Sportsnet+ Premium"
        : "Whose games are blacked out on ESPN+ for you and shown on local TV instead"}</span></span>
        <select id="local" class="field"><option value="">None</option>${nhlGroups.map(([g, list]) => `<optgroup label="${esc(g)}">${list.map(a =>
          `<option value="${a}" ${a === local ? "selected" : ""}>${esc(fullName(a))}</option>`).join("")}</optgroup>`).join("")}</select></label>
      ${guess ? `<div class="pad small suggest">Live near ${esc(TEAMS[guess].place)}? <button class="btn small" id="useguess">Use the ${esc(teamName(guess))}</button></div>` : ""}
      <div class="subhead">What you can watch with</div>
      <div class="checks">${Object.entries(ME.services).filter(([, v]) => (v.country || "US") === country && (!v.college || followsCollege())).map(([k, v]) =>
        `<label><input type="checkbox" name="services" value="${k}" ${services.includes(k) ? "checked" : ""}>${esc(v.label)}</label>`).join("")}</div>
    </div>
    <p class="help">Each game then says whether you have it. ${ca ? "In Winnipeg the home region is the Jets." : "In Massachusetts the home market is the Bruins."}</p>

    <div class="group-title">Alerts &amp; spoilers</div>
    <h2>Alerts</h2>
    <div class="card" id="notif"><div class="empty">Checking this device…</div></div>
    <div class="card checks" style="margin-top:10px">${[["start", "Puck drop"], ["goals", "Every goal (with career milestones)"], ["final", "Final scores"], ["trades", "Trades"], ["fights", "Fights"]].map(([k, l]) =>
      `<label><input type="checkbox" name="notify" value="${k}" ${s.notify?.[k] ? "checked" : ""}>${l}</label>`).join("")}</div>
    <p class="help">For your teams only. <a href="#/app">Getting the app and alerts on your phone</a>.</p>

    <h2>Spoiler-free</h2>
    ${fav.length ? `<div class="card checks">${fav.map(a =>
      `<label><input type="checkbox" name="spoilteams" value="${a}" ${spoilers().teams.includes(a) ? "checked" : ""}>Always hide ${esc(teamName(a))}${isCollege(leagueOf(a)) ? ` (${esc(LEAGUE_NAME[leagueOf(a)].replace("NCAA ", ""))})` : ""} scores</label>`).join("")}</div>` : ""}
    <p class="help">A hidden game stays out of sight everywhere (scores, goal and final alerts, standings, the Wire) until you tap
      "I've seen it". ${fav.length ? "Tick a team to hide all their games, or open" : "Open"} any game and tap "🙈 Watching later" to hide just that one. It switches off by itself the day after.</p>

    <div class="group-title">More</div>
    <h2>Display</h2>
    ${fav.length ? `<div class="card"><label class="row-field"><span><b>Team colours</b><span class="muted small">The app wears your team's colours. Left on the first choice, it follows the NHL | PWHL | NCAA switch.</span></span>
      <select class="field" id="accent"><option value="">My first team in each league</option>${fav.filter(a => TEAMS[a]).map(a => `<option value="${esc(a)}"${s.accent === a ? " selected" : ""}>Always ${esc(teamName(a))}</option>`).join("")}<option value="none"${s.accent === "none" ? " selected" : ""}>Off</option></select></label></div>` : ""}
    <div class="card checks"><label><input type="checkbox" id="animations" ${s.animations !== false ? "checked" : ""}>Animations between pages</label></div>
    <div class="seg" role="group" aria-label="Page motion">${[["rise", "Rise"], ["slapshot", "Slapshot"]].map(([k, l]) =>
      `<button data-motion="${k}" class="${motionStyle() === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <p class="help">Rise: each page builds in from the top. Slapshot: the page flies in from the side. Turn animations off for instant switching. They're also off whenever your phone's Reduce Motion setting is on.</p>
    <div class="seg" role="group" aria-label="Team marks">${[["badges", "Team badges"], ["logos", "Team logos"]].map(([k, l]) =>
      `<button data-marks="${k}" class="${(s.marks || "logos") === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <p class="help">How teams show up everywhere: the teams' own logos, or coloured badges with their letters (the leanest).</p>
    <div class="card checks"><label><input type="checkbox" id="photos" ${s.photos !== false ? "checked" : ""}>Player photos</label></div>
    <p class="help">Faces on player pages, leaders, rosters and the three stars. They're small and the app keeps them after the first look; turn them off for the leanest pages.</p>
    <div class="card checks"><label><input type="checkbox" id="odds" ${s.odds !== false ? "checked" : ""}>Show odds</label></div>
    <p class="help">Who's favoured to win and how many goals are expected, from DraftKings' lines. Just for fun: nothing here links to betting.</p>
    <div class="card checks"><label><input type="checkbox" id="dock" ${s.dock !== false ? "checked" : ""}>Show the live dock</label></div>
    <p class="help">The strip at the bottom of the screen that keeps your teams' scores in sight while they play, and their score under the app's name. Turn it off to hide it on all your devices. The goal horn still works.</p>
    <div class="card checks"><label><input type="checkbox" id="horn" ${hornOn() ? "checked" : ""}>Goal horn</label></div>
    <p class="help">Sounds a horn on this device when one of your teams scores while the app is open. The speaker on the menu bar turns it on and off too. You'll hear it once when you turn it on.</p>
    <div class="seg" role="group" aria-label="Buttons on touch screens">${[["right", "Right-handed"], ["left", "Left-handed"]].map(([k, l]) =>
      `<button data-hand="${k}" class="${(s.hand || "right") === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <p class="help">On phones, foldables and tablets, game page buttons sit on this side, under your thumb. On a computer they're centred.</p>
    <div class="seg" role="group" aria-label="Menu bar">${[["top", "Menu bar on top"], ["bottom", "At the bottom"]].map(([k, l]) =>
      `<button data-navat="${k}" class="${navAt() === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <p class="help">Where the menu bar sits on a phone, on this device. At the bottom it's under your thumb, and the menu reads up from it on your hand's side. Wide screens always have it on top.</p>
    <div class="seg" role="group" aria-label="Games on Tonight">${[["tiles", "Team-colour cards"], ["list", "Compact list"]].map(([k, l]) =>
      `<button data-cards="${k}" class="${cardsAs() === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <p class="help">How Tonight shows the games, on this device. Cards are painted in your team's colour, or the home team's; the list fits more on a screen.</p>
    <div class="card pad">${housePicker()}</div>
    <p class="help">How bright the app is, on this device. Auto follows your phone's light or dark setting; Lights out is true black. Also in the menu.</p>

    <h2>Calendar</h2>
    <div class="card" id="cal"><div class="empty">Loading…</div></div>
    <p class="help">Every game for your teams, with where to watch. Your phone checks it every few hours. The link is personal; don't share it.</p>

    <h2>Help</h2>
    <a class="card pad whatsnew-link" href="#/report"><b>Report a problem or suggest an idea</b><span class="muted small">Goes straight to the to-do list →</span></a>
    <div id="myreports"></div>
    ${ME.admin ? `<a class="card pad whatsnew-link" href="#/admin" style="margin-top:10px"><b>Admin</b><span class="muted small">People, invites, insiders, sources →</span></a>` : ""}
    <p class="help" style="margin-top:12px">Signed in as ${esc(ME.email)}.</p>

    <h2>This screen</h2>
    <div class="card pad small"><div id="screen-now">${esc(screenText())}</div>
      <p class="help" style="margin:6px 0 0">Space the device keeps clear on each side, in points. Handy when something looks cut off.</p></div>`;
  const screenNow = view.querySelector("#screen-now");
  const showScreen = () => { if (screenNow.isConnected) screenNow.textContent = screenText(); else removeEventListener("resize", showScreen); };
  addEventListener("resize", showScreen);
  showCalendar();
  showNotifications();
  showMyReports("myreports");

  const picked = name => [...view.querySelectorAll(`input[name=${name}]:checked`)].map(i => i.value);
  document.getElementById("editteams")?.addEventListener("click", () => { editingTeams = !open; settingsView(); });
  view.querySelectorAll("input[name=favorites]").forEach(i => i.addEventListener("change", () => {
    // Keep the order people picked them in: existing picks first, new ones on the end.
    const now = new Set(picked("favorites"));
    const had = ME.settings.favorites.length;
    editingTeams = true;
    saveSettings({ favorites: [...ME.settings.favorites.filter(a => now.has(a)), ...[...now].filter(a => !ME.settings.favorites.includes(a))] })
      .then(showCalendar);
    if (!had !== !now.size) settingsView();  // first pick / last removal: the Done button and the home-market hint change
  }));
  document.getElementById("accent")?.addEventListener("change", e => saveSettings({ accent: e.target.value }));
  document.getElementById("rewelcome").addEventListener("click", openWelcome);
  document.getElementById("country").addEventListener("change", e => { saveSettings({ country: e.target.value }); settingsView(); });
  document.getElementById("local").addEventListener("change", e => {
    saveSettings({ local: e.target.value ? [e.target.value] : [] });
    document.querySelector(".suggest")?.remove();
  });
  document.getElementById("useguess")?.addEventListener("click", () => { saveSettings({ local: [guess] }); settingsView(); });
  view.querySelectorAll("input[name=services]").forEach(i => i.addEventListener("change", () => saveSettings({ services: picked("services") })));
  document.getElementById("animations").addEventListener("change", e => saveSettings({ animations: e.target.checked }));
  document.querySelectorAll("[data-motion]").forEach(b => b.addEventListener("click", () => {
    try { localStorage.setItem("motion", b.dataset.motion); } catch { /* fine */ }
    document.querySelectorAll("[data-motion]").forEach(x => x.classList.toggle("on", x === b));
    if (motionOn()) b.dataset.motion === "rise" ? rise() : slapshot(1);   // a taste of it
  }));
  document.getElementById("odds").addEventListener("change", e => saveSettings({ odds: e.target.checked }));
  document.getElementById("dock").addEventListener("change", e => saveSettings({ dock: e.target.checked }));
  document.getElementById("photos").addEventListener("change", e => saveSettings({ photos: e.target.checked }));
  document.getElementById("horn").addEventListener("change", e => setHorn(e.target.checked));
  document.querySelectorAll("[data-navat]").forEach(b => b.addEventListener("click", () => {
    try { localStorage.setItem("navAt", b.dataset.navat); } catch { /* fine */ }
    document.querySelectorAll("[data-navat]").forEach(x => x.classList.toggle("on", x === b));
    applyNavAt();
  }));
  document.querySelectorAll("button[data-cards]").forEach(b => b.addEventListener("click", () => {
    try { localStorage.setItem("cards", b.dataset.cards); } catch { /* fine */ }
    document.querySelectorAll("button[data-cards]").forEach(x => x.classList.toggle("on", x === b));
    document.documentElement.dataset.cards = b.dataset.cards;
  }));
  view.querySelectorAll("button[data-marks]").forEach(b => b.addEventListener("click", () => {
    saveSettings({ marks: b.dataset.marks });
    applyLogos();
    settingsView();   // every mark on the page changes
  }));
  document.querySelectorAll("button[data-hand]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("button[data-hand]").forEach(x => x.classList.toggle("on", x === b));
    applyHand(b.dataset.hand); saveSettings({ hand: b.dataset.hand });
  }));
  document.getElementById("nickname").addEventListener("change", e => saveSettings({ nickname: e.target.value.trim().slice(0, 24) }));
  view.querySelectorAll("input[name=spoilteams]").forEach(i => i.addEventListener("change", () => {
    saveSettings({ spoilers: { ...spoilers(), teams: picked("spoilteams") } });
    hiddenCache = { at: 0, list: [] };
  }));
  view.querySelectorAll("input[name=notify]").forEach(i => i.addEventListener("change", () => {
    const on = new Set(picked("notify"));
    saveSettings({ notify: Object.fromEntries(["start", "goals", "final", "trades", "fights"].map(k => [k, on.has(k)])) });
  }));
}

// ---- Bug reports ------------------------------------------------------------------------------
// Filed as GitHub issues by the server, without anyone's name or email. "Your reports" shows their state.
let reportFrom = "#/";   // the page someone was on when they tapped "Report it"

// The safe areas this screen reports (CSS env() can't be read from script, so a hidden element is padded with them).
function screenEdges() {
  let probe = document.querySelector(".edge-probe");
  if (!probe) { probe = document.createElement("div"); probe.className = "edge-probe"; document.body.append(probe); }
  const cs = getComputedStyle(probe), px = side => Math.round(parseFloat(cs[`padding${side}`]) || 0);
  return { top: px("Top"), right: px("Right"), bottom: px("Bottom"), left: px("Left") };
}
function screenText() {
  const e = screenEdges();
  return `${window.innerWidth}×${window.innerHeight} · top ${e.top} · right ${e.right} · bottom ${e.bottom} · left ${e.left}`
    + (isStandalone() ? " · home-screen app" : "");
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = { ios: /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "iPad" : "iPhone",
    "ios-other": "iPhone", android: "Android", desktop: /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Computer" }[device()];
  const browser = /EdgiOS|Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari" : "browser";
  const e = screenEdges(), edges = e.left || e.right ? ` · sides ${e.left}/${e.right}` : "";
  return `${os} · ${browser}${isStandalone() ? " · home-screen app" : ""} · ${window.innerWidth}px wide${edges}`;
}

const REPORT_STATE = { open: ["Open", "info"], fixed: ["Fixed", "have"], closed: ["Closed", "need"] };
function reportList(reports) {
  if (!reports.length) return "";
  return `<div class="card">${reports.map(r => {
    const [label, cls] = REPORT_STATE[r.state] || REPORT_STATE.open;
    return `<a class="report-row" href="${esc(r.url || "#")}" target="_blank" rel="noopener">
      <span class="report-head"><span class="pill ${cls}">${label}</span><b>${esc(r.title)}</b></span>
      <span class="muted small">${r.kind === "idea" ? "Idea" : "Bug"} #${r.issue} · sent ${esc(new Date(r.created).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}</span>
      ${r.reply ? `<span class="report-reply small"><b>Reply:</b> ${esc(r.reply.length > 280 ? r.reply.slice(0, 279) + "…" : r.reply)}</span>` : ""}
    </a>`;
  }).join("")}</div>`;
}

async function showMyReports(boxId) {
  const box = document.getElementById(boxId);
  if (!box) return;
  const d = await api("/api/bugs").catch(() => null);
  if (!d) { box.innerHTML = ""; return; }
  box.innerHTML = d.reports.length ? `<h2>Your reports</h2>${reportList(d.reports)}<p class="help">Tap one to see it on GitHub. It says Fixed once it's been sorted out.</p>` : "";
}

function reportView(kind = "bug") {
  setNav("");
  const page = reportFrom;
  view.innerHTML = `${backLink(reportFrom || "#/")}
    <h1>Report a problem</h1>
    <div class="seg" role="group" aria-label="Kind">
      <button data-kind="bug" class="${kind === "bug" ? "on" : ""}">Something's wrong</button>
      <button data-kind="idea" class="${kind === "idea" ? "on" : ""}">I have an idea</button>
    </div>
    <div class="card pad">
      <textarea id="bugtext" class="field bugtext" rows="7" maxlength="4000" placeholder="${kind === "idea"
        ? "What would make the app better?" : "What happened, and what did you expect instead? Which game or team, if it's about one."}"></textarea>
      <p class="help" style="margin-top:10px">Sent with it: the page you were on (<code>${esc(page)}</code>), ${esc(deviceLabel())}, and the app version. Not your name or email.</p>
      <p class="help"><b>Reports are posted publicly on GitHub</b>, so leave out anything private.</p>
      <div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap">
        <button class="btn primary" id="bugsend">Send</button><a href="${esc(page)}" class="small">Cancel</a>
      </div>
      <p class="help" id="bugmsg" role="status"></p>
    </div>
    <div id="myreports"></div>`;
  view.querySelectorAll("[data-kind]").forEach(b => b.addEventListener("click", () => {
    const text = document.getElementById("bugtext").value;
    reportView(b.dataset.kind);
    document.getElementById("bugtext").value = text;
  }));
  const msg = t => { document.getElementById("bugmsg").textContent = t; };
  document.getElementById("bugsend").addEventListener("click", async e => {
    const text = document.getElementById("bugtext").value.trim();
    if (text.length < 10) { msg("Tell us a bit more (at least a sentence)."); return; }
    e.target.disabled = true;
    msg("Sending…");
    try {
      const r = await api("/api/bug", { method: "POST", body: JSON.stringify({ kind, text, page, device: deviceLabel() }) });
      if (r.link) {  // this install isn't connected to GitHub: hand over GitHub's own form, filled in
        window.open(r.link, "_blank", "noopener");
        msg("Opened GitHub's form in a new tab (you'll need a GitHub account there).");
        e.target.disabled = false;
        return;
      }
      view.innerHTML = `<h1>Thanks!</h1>
        <div class="card pad"><p style="margin-top:0">It's in as <a href="${esc(r.url)}" target="_blank" rel="noopener">#${r.issue}: ${esc(r.title)}</a>.</p>
        <p class="help">You can follow it under <a href="#/settings">Settings → Your reports</a>; it says Fixed once it's been sorted out.</p>
        <div class="links" style="margin-top:12px"><a class="btn primary" href="${esc(page)}">Back to where I was</a></div></div>`;
    } catch (err) {
      msg(err.detail || "Couldn't send it. Check your connection and try again.");
      e.target.disabled = false;
    }
  });
  showMyReports("myreports");
}

function b64ToBytes(b64) {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - b64.length % 4) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

async function showNotifications() {
  const box = document.getElementById("notif");
  if (!box) return;
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    box.innerHTML = `<div class="pad small">${ios && !standalone
      ? "On iPhone, alerts only work from the home-screen app. Do step 1 first, open Shots on Goal from your home screen, then come back here."
      : "This browser can't receive notifications."}${location.hash !== "#/app" ? ` <a href="#/app">Show me how</a>` : ""}</div>`;
    return;
  }
  // ready never settles if the service worker failed to install, so don't wait forever.
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 5000))]);
  if (!reg) {
    box.innerHTML = `<div class="pad small">Couldn't check this device. Reload the page and try again.</div>`;
    return;
  }
  const sub = await reg.pushManager.getSubscription();
  const info = await api("/api/push").catch(() => null);
  const blocked = Notification.permission === "denied";
  box.innerHTML = `<div class="pad">
    <p class="small" style="margin:0 0 10px">${blocked ? "Notifications are blocked for this site in your browser settings."
      : sub ? "On for this device." : "Off for this device."}${info?.devices ? ` <span class="muted">(${info.devices} device${info.devices > 1 ? "s" : ""} signed up)</span>` : ""}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      ${blocked ? "" : sub ? `<button class="btn" id="pushoff">Turn off here</button><button class="btn" id="pushtest">Send a test</button>`
        : `<button class="btn primary" id="pushon">Turn on for this device</button>`}
    </div><p class="help" id="pushmsg"></p></div>`;
  const msg = t => { document.getElementById("pushmsg").textContent = t; };
  document.getElementById("pushon")?.addEventListener("click", async e => {
    e.target.disabled = true;
    try {
      if (await Notification.requestPermission() !== "granted") { msg("Permission wasn't given."); e.target.disabled = false; return; }
      const s2 = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(info.key) });
      await api("/api/push/subscribe", { method: "POST", body: JSON.stringify({ subscription: s2.toJSON() }) });
      showNotifications();
    } catch (err) { msg(`Couldn't turn them on: ${err.message || err}`); e.target.disabled = false; }
  });
  document.getElementById("pushoff")?.addEventListener("click", async () => {
    await api("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
    await sub.unsubscribe();
    showNotifications();
  });
  document.getElementById("pushtest")?.addEventListener("click", async e => {
    e.target.disabled = true;
    const r = await api("/api/push/test", { method: "POST" }).catch(() => ({ sent: 0 }));
    msg(r.sent ? "Sent. It should pop up in a few seconds." : "Couldn't deliver it. Try turning notifications off and on again.");
    e.target.disabled = false;
  });
}

async function showCalendar() {
  const box = document.getElementById("cal");
  if (!box) return;
  const teams = ME.settings.favorites;
  if (!teams.length) { box.innerHTML = `<div class="empty">Pick some favorite teams first.</div>`; return; }
  let c;
  try { c = await api("/api/calendar"); } catch { box.innerHTML = `<div class="empty">Couldn't make a calendar link.</div>`; return; }
  const https = `${c.base}/cal/${c.token}/${teams.join("+")}.ics`;
  const webcal = https.replace(/^https?:/, "webcal:");
  box.innerHTML = `<div class="links" style="padding-top:14px"><a class="btn primary" href="${esc(webcal)}">Subscribe (${esc(teams.map(teamName).join(", "))})</a></div>
    <div class="copyrow"><input class="field" readonly value="${esc(https)}"><button class="btn" id="copycal">Copy</button></div>`;
  document.getElementById("copycal").addEventListener("click", async e => {
    try { await navigator.clipboard.writeText(https); e.target.textContent = "Copied"; } catch { prompt("Copy this link:", https); }
  });
}

// ---- Admin ---------------------------------------------------------------------------------
const ago = iso => {
  if (!iso) return "";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

// Page views (anonymous, your own not counted): which pages friends actually open.
function usageBlock(u) {
  if (!u?.pages.length) return `<h2>Page views</h2><div class="card"><div class="empty">No views counted yet.</div></div>`;
  const month = u.pages.reduce((n, p) => n + p.month, 0);
  return `<h2>Page views</h2>
    <div class="card scroll"><table><tr><th>Page</th><th>7 days</th><th>30 days</th><th>Since ${esc(u.first)}</th></tr>
      ${u.pages.map(p => `<tr><td>${esc(VIEW_NAME[p.route] || p.route)}</td><td>${p.week}</td><td>${p.month}</td><td>${p.all}</td></tr>`).join("")}
    </table></div>
    <p class="help">${month} views in the last 30 days. Counted per page and day, never who; your own views aren't counted.</p>`;
}

async function adminView() {
  setNav("settings");
  if (!ME.admin) { view.innerHTML = `<div class="empty">Admin only.</div>`; return; }
  let d;
  try { d = await api("/api/admin"); } catch (e) { view.innerHTML = failed(e); return; }
  const people = st => d.users.filter(u => u.status === st);
  const row = (u, buttons) => `<div class="person"><span class="em">${esc(u.email)}</span><span class="when">${esc(ago(u.requested || u.decided))}</span>${buttons}</div>`;
  const btn = (email, status, label, primary) => `<button class="btn small${primary ? " primary" : ""}" data-email="${esc(email)}" data-status="${status}">${label}</button>`;
  const pending = people("pending"), approved = people("approved"), other = d.users.filter(u => ["denied", "revoked"].includes(u.status));
  const openInvites = d.invites.filter(i => i.uses.length < i.max_uses);
  view.innerHTML = `${backLink("#/settings", "Settings")}
    <h1>Admin</h1>
    <h2>Waiting for approval</h2>
    <div class="card">${pending.length ? pending.map(u => row(u, btn(u.email, "approved", "Approve", true) + btn(u.email, "denied", "Deny"))).join("") : `<div class="empty">Nobody waiting.</div>`}</div>
    ${d.reports.filter(r => !r.resolved).length ? `<h2>Wrong-channel reports</h2><div class="card">${d.reports.filter(r => !r.resolved).map(r => `<div class="person">
      <span class="em">${esc(r.game)}<div class="when">Showed ${esc(r.shown)}${r.note ? ` · "${esc(r.note)}"` : ""} · ${esc(r.email)}, ${esc(ago(r.created))}</div></span>
      <a class="btn small" href="#/game/${r.game_id}">Game</a><button class="btn small" data-resolve="${r.id}">Done</button></div>`).join("")}</div>` : ""}
    <h2>Invite a friend</h2>
    <div class="card"><div class="copyrow"><input class="field" id="note" placeholder="Who it's for (optional)"><input class="field" id="uses" type="number" min="1" max="50" value="1" inputmode="numeric" aria-label="How many people" title="How many people can use it" style="flex:none;width:4.5em"><button class="btn primary" id="mkinvite">Make link</button></div>
      <div id="newlink"></div>
      ${openInvites.map(i => `<div class="person"><span class="em">${esc(i.note || "Unnamed invite")}
          <div class="when">${i.max_uses > 1 ? `${i.uses.length} of ${i.max_uses} joined` : "For one person"}${i.uses.length ? `: ${i.uses.map(u => esc(u.email)).join(", ")}` : ""}</div></span>
        <span class="when">${esc(ago(i.created))}</span>
        <button class="btn small" data-copy="${esc(i.link)}">Copy link</button><button class="btn small" data-del="${esc(i.code)}">${i.uses.length ? "Close" : "Delete"}</button></div>`).join("")}</div>
    <p class="help">Set how many people can use a link (one for a single friend, more for a group chat). Whoever signs in with it is approved straight away. Close a group link to stop it.</p>
    <h2>Approved (${approved.length})</h2>
    <div class="card">${approved.map(u => row(u, ME.email === u.email ? `<span class="pill info">You</span>` : btn(u.email, "revoked", "Revoke"))).join("")}</div>
    ${other.length ? `<h2>Denied or revoked</h2><div class="card">${other.map(u => row(u, btn(u.email, "approved", "Approve"))).join("")}</div>` : ""}
    <h2>Insiders on the Wire (${d.insiders.length})</h2>
    <div class="card">
      <div class="copyrow"><input class="field" id="handle" placeholder="Bluesky handle, e.g. russohockey">
        <select class="field" id="insleague" style="flex:none;width:auto"><option value="nhl">NHL</option><option value="pwhl">PWHL</option></select>
        <button class="btn primary" id="addins">Add</button></div>
      <div id="inserr" class="help" style="padding:0 14px"></div>
      ${d.insiders.map(i => `<div class="person"><span class="em"><span class="pill info">${esc(LEAGUE_NAME[i.league] || "NHL")}</span> ${esc(i.label)}<div class="when">@${esc(i.handle)}</div></span>
        <a class="btn small" href="https://bsky.app/profile/${esc(i.handle)}" target="_blank" rel="noopener">View</a>
        <button class="btn small" data-rmins="${esc(i.handle)}">Remove</button></div>`).join("")}
    </div>
    ${usageBlock(d.usage)}
    <h2>Data sources</h2>
    <div class="card scroll"><table><tr><th>Source</th><th>Last success</th><th>Status</th></tr>
      ${Object.values(d.sources).map(s => `<tr><td>${esc(s.source)}</td><td>${esc(ago(s.last_ok))}</td><td>${s.error ? `<span class="pill need" title="${esc(s.error)}">Failing</span>` : `<span class="pill have">OK</span>`}</td></tr>`).join("")}
    </table></div>`;
  view.querySelectorAll("[data-status]").forEach(b => b.addEventListener("click", async () => {
    b.disabled = true;
    await api("/api/admin/users", { method: "POST", body: JSON.stringify({ email: b.dataset.email, status: b.dataset.status }) });
    adminView();
  }));
  const copy = async (text, b) => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch { prompt("Copy this link:", text); }
  };
  view.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => copy(b.dataset.copy, b)));
  view.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", async () => {
    await api(`/api/admin/invites/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" });
    adminView();
  }));
  view.querySelectorAll("[data-resolve]").forEach(b => b.addEventListener("click", async () => {
    await api(`/api/admin/reports/${b.dataset.resolve}/resolve`, { method: "POST" });
    adminView();
  }));
  view.querySelectorAll("[data-rmins]").forEach(b => b.addEventListener("click", async () => {
    await api(`/api/admin/insiders/${encodeURIComponent(b.dataset.rmins)}`, { method: "DELETE" });
    adminView();
  }));
  document.getElementById("addins").addEventListener("click", async e => {
    e.target.disabled = true;
    try {
      await api("/api/admin/insiders", { method: "POST", body: JSON.stringify({ handle: document.getElementById("handle").value,
        league: document.getElementById("insleague").value }) });
      adminView();
    } catch (err) {
      document.getElementById("inserr").textContent = err.detail || "Couldn't add that account.";
      e.target.disabled = false;
    }
  });
  document.getElementById("mkinvite").addEventListener("click", async () => {
    const r = await api("/api/admin/invites", { method: "POST", body: JSON.stringify({ note: document.getElementById("note").value, uses: +document.getElementById("uses").value || 1 }) });
    await adminView();
    document.getElementById("newlink").innerHTML = `<div class="copyrow"><input class="field" readonly value="${esc(r.link)}"><button class="btn" id="copynew">Copy</button></div>`;
    document.getElementById("copynew").addEventListener("click", e => copy(r.link, e.target));
  });
}

// ---- router ---------------------------------------------------------------------------------
// ---- page transitions ------------------------------------------------------------------------
// "Slapshot": the old page goes at once, and the new one flies in from the side already at speed, overshoots its
// spot and snaps back like a puck hitting the twine. Tabs come
// from their side of the tab bar, game and team pages from the right, going back from the left. It plays only once
// the new page's content is on screen, never for live refreshes or the same page re-shown; off with Settings >
// Display or the phone's Reduce Motion.
const NAV_ORDER = { "": 0, day: 0, calendar: 0, picks: 1, wire: 2, league: 3, standings: 3, teams: 3, settings: 4, new: 5, app: 5, report: 5, admin: 5 };
const DETAIL = new Set(["game", "pgame", "team", "compare"]);
let lastHash = null, lastPage = null, pendingShot = 0, cameFromApp = false;   // pendingShot: +1 from the right, -1 from the left
// Switches between sibling addresses (League's Standings | Leaders, marked data-swaps) feel like one page: the tap
// keeps the scroll and the page height, and the content cross-fades instead of the page animation (which read as a
// bounce there).
let inPage = false, pendingFade = false, keepScroll = false;
view.addEventListener("click", e => {
  if (!e.target.closest("[data-swaps] > a:not(.on)")) return;
  inPage = true;
  view.style.minHeight = `${view.offsetHeight}px`;   // a shorter page mustn't pull the scroll up; cleared on the next page
}, true);
const applyHand = hand => { document.documentElement.dataset.hand = hand === "left" ? "left" : "right"; };
const motionOn = () => ME?.settings?.animations !== false && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// "← Back" on sub-pages: the page you came from when you got here inside the app, otherwise a sensible parent.
const backLink = (fallback, label = "Back") => `<a class="back" href="${fallback}" data-back>${BACK_ICON}<span>${esc(label)}</span></a>`;
const BACK_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function shotFrom(prev, next) {
  if (DETAIL.has(next)) return 1;
  if (DETAIL.has(prev)) return -1;
  return (NAV_ORDER[next] ?? 0) >= (NAV_ORDER[prev] ?? 0) ? 1 : -1;
}

// Page views for /admin: counted per page pattern on the phone, sent in batches (sendBeacon: never in a page's way).
// Anonymous on the server; the owner's own views aren't counted.
const VIEWS = {};
// Same checks as renderRoute: a page whose argument it rejects is counted as what it shows instead.
const VIEW_PAGE = { standings: "league", teams: "league" };
const TEAM_KEY = /^((PW-)?[A-Z]{2,3}|C[MW]-\d{1,7})$/;
const VIEW_ARG = { day: ["date", /^\d{4}-\d{2}-\d{2}$/], calendar: ["month", /^20\d{2}-(0[1-9]|1[0-2])$/], picks: ["date", /^\d{4}-\d{2}-\d{2}$/], game: ["id", /^\d+$/],
  pgame: ["id", /^\d+$/], cgame: ["league", /^ncaa[mw]$/], team: ["team", TEAM_KEY], player: ["id", /^\d+$/], pplayer: ["id", /^\d+$/] };
const VIEW_PLAIN = new Set(["channel", "passport", "calendar", "picks", "wire", "league", "settings", "app", "new", "report", "leaders", "search", "compare"]);   // fine without an argument
const VIEW_NAME = { channel: "My Hockey Channel", passport: "Hockey Passport", tonight: "Tonight", "day/:date": "Another day", calendar: "Calendar", "calendar/:month": "Calendar, another month", "game/:id": "NHL game", "pgame/:id": "PWHL game", "cgame/:league": "College game",
  picks: "Pick'em", "picks/:date": "Pick'em, another day", wire: "Wire", league: "League", "team/:team": "Team page",
  settings: "Settings", app: "Get the app", new: "What's new", report: "Report a problem",
  "player/:id": "NHL player", "pplayer/:id": "PWHL player", leaders: "Leaders", search: "Search", compare: "Compare" };

function countView() {
  if (ME?.status !== "approved" || ME.admin) return;
  const [, raw = "", arg = ""] = (location.hash || "#/").split("/");
  const page = VIEW_PAGE[raw] || raw, [kind, ok] = VIEW_ARG[page] || [];
  const key = ok?.test(arg) ? `${page}/:${kind}` : VIEW_PLAIN.has(page) ? page : "tonight";
  VIEWS[key] = (VIEWS[key] || 0) + 1;
}

// Leaving the app: sendBeacon (survives the page going away). Otherwise a fetch, and a batch that doesn't land
// (offline, an expired sign-in redirecting to the login page) goes back in the count for next time.
function sendViews(leaving = false) {
  if (!Object.keys(VIEWS).length) return;
  const batch = { ...VIEWS }, body = JSON.stringify({ views: batch });
  for (const k in VIEWS) delete VIEWS[k];
  const putBack = () => { for (const k in batch) VIEWS[k] = (VIEWS[k] || 0) + batch[k]; };
  if (leaving && navigator.sendBeacon?.("/api/views", new Blob([body], { type: "application/json" }))) return;
  fetch("/api/views", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true, redirect: "error" })
    .then(res => { if (!res.ok) putBack(); }, putBack);
}

function route() {
  if (location.hash !== lastHash) countView();   // a navigation, not a re-render (league switch, spoiler peek)
  const page = (location.hash || "#/").split("/")[1] || "";
  const changed = lastHash !== null && location.hash !== lastHash;
  pendingShot = changed && !inPage && !morphing && motionOn() && ME?.status === "approved" ? shotFrom(lastPage, page) : 0;
  pendingFade = changed && inPage && motionOn();
  keepScroll = changed && inPage;
  if (!keepScroll) view.style.minHeight = "";
  if (changed) { unwatchBug(); gameUi.replaying = false; }
  inPage = false;
  if (changed) cameFromApp = true; else if (lastHash === null) cameFromApp = false;
  lastHash = location.hash; lastPage = page;
  return renderRoute();
}

// Page motion: "rise" (default) or "slapshot", per device (Settings > Display).
const motionStyle = () => { try { return localStorage.getItem("motion") || "rise"; } catch { return "rise"; } };

// "Rise" (from OpenUI's trip planner demo): the new page's blocks fade up into place one after another, 35 ms apart,
// so it assembles top-down; the heading comes into focus. Only the first 8 stagger (the rest arrive with the 8th), so
// the whole page is in place within ~0.6 s and the top of it at once.
function rise() {
  [...view.children].slice(0, 16).forEach((el, i) => el.animate([
    { transform: "translate3d(0, 14px, 0)", opacity: 0, filter: el.tagName === "H1" ? "blur(4px)" : "none" },
    { transform: "translate3d(0, 0, 0)", opacity: 1, filter: "none" },
  ], { duration: 340, delay: Math.min(i, 7) * 35, easing: "cubic-bezier(.2, .9, .3, 1)", fill: "backwards" }));
}

// ---- shared-element page changes (View Transitions; docs/motion.md) ------------------------------------------
// A game card grows into the game page's scoreboard, and the scoreboard shrinks back into its card on the way back.
// Progressive enhancement: browsers without document.startViewTransition (or with motion off) navigate as before.
// The browser shows the old page until the new one is drawn, as the app already does while a page loads; a page that
// takes longer than MORPH_WAIT just lands without the morph.
const MORPH_WAIT = 800;
const GAME_HASH = /^#\/p?game\/\d+$/;
let morphing = false, lastTap = null;
document.addEventListener("click", e => { lastTap = e.target.closest("a[href]"); }, true);
const onScreen = el => { const r = el?.getBoundingClientRect(); return !!r && r.bottom > 0 && r.top < innerHeight && r.height > 0; };
// The card on this page that opens `hash`: the one just tapped if it does, else the first one on screen.
const cardFor = hash => [lastTap, ...view.querySelectorAll(`a.body[href="${hash}"], a.hero-top[href="${hash}"]`)]
  .find(a => a?.isConnected && a.getAttribute("href") === hash && (view.contains(a) || a.classList.contains("dock-item")) && onScreen(a));

function navigate() {
  const from = lastHash || "", to = location.hash;
  const toGame = GAME_HASH.test(to) && !GAME_HASH.test(from), fromGame = GAME_HASH.test(from) && !GAME_HASH.test(to);
  const old = toGame ? cardFor(to) : fromGame ? view.querySelector(".scorebug") : null;
  if (!old || !document.startViewTransition || !motionOn() || ME?.status !== "approved") return route();
  old.style.viewTransitionName = "matchup";
  const named = [old];
  const vt = document.startViewTransition(async () => {
    morphing = true;
    try { await Promise.race([route(), new Promise(r => setTimeout(r, MORPH_WAIT))]); } finally { morphing = false; }
    const next = toGame ? view.querySelector(".scorebug") : cardFor(from);
    if (next && onScreen(next)) { next.style.viewTransitionName = "matchup"; named.push(next); }
  });
  vt.finished.finally(() => named.forEach(el => { el.style.viewTransitionName = ""; }));
}

function slapshot(d) {
  view.animate([
    // Whole-pixel sideways moves only: no scaling or skew, so the text drawn while moving is the same as the text at
    // rest and nothing shifts when it stops.
    { transform: `translate3d(${56 * d}px, 0, 0)`, opacity: 0, offset: 0 },   // already flying
    { transform: `translate3d(${-7 * d}px, 0, 0)`, opacity: 1, offset: 0.55 }, // hits, overshoots
    { transform: `translate3d(${2 * d}px, 0, 0)`, offset: 0.8 },               // snaps back
    { transform: "translate3d(0, 0, 0)", opacity: 1, offset: 1 },
  ], { duration: 280, easing: "cubic-bezier(.12, .8, .3, 1)" });
}

// Fire when a navigation's real content lands in the page (not the "Loading…" placeholder).
new MutationObserver(() => {
  if (!pendingShot && !pendingFade) return;
  const first = view.firstElementChild;
  if (!first || (first.classList.contains("empty") && /^Loading/.test(first.textContent))) return;
  if (pendingFade) {
    pendingFade = false;
    view.animate([{ opacity: .45 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    return;
  }
  const d = pendingShot;
  pendingShot = 0;
  if (motionStyle() === "rise") rise(); else slapshot(d);
}).observe(view, { childList: true });

// Compare: two players or two teams side by side (web/compare.js, on demand).
async function compareView(a, b) {
  setNav("league");
  showLoading("Loading…");
  const page = location.hash;
  try {
    const m = await import(`./compare.js${V}`);
    if (location.hash !== page) return;
    await m.show({ view, fast, esc, mark, photo, apart, teamName, fullName, leagueOf, shortDate, gameHref, backLink, standings, spoilCover, hiddenToday, searchResults, playerSide, TEAM_KEY, teams: () => TEAMS, page: () => location.hash, playerHref }, a && decodeURIComponent(a), b && decodeURIComponent(b));
  } catch (e) { view.innerHTML = failed(e); }
}

// The live dock's code comes down once the first page is up (web/dock.js).
const hornOn = () => { try { return localStorage.getItem("horn") === "1"; } catch { return false; } };
const dockOn = () => ME?.settings?.dock !== false;
let dock = null;
const loadDock = () => dock ||= import(`./dock.js${V}`).then(m => { m.start({ api, esc, mark, gameHref, spoilerHidden, motionOn, lamp, teamName, apart, onScreen, hornOn, dockOn, dimOn, favs, onLive, menuIsOpen: () => menuOpen, V, teams: () => TEAMS }); return m; }).catch(() => { dock = null; });
// Hidden in Settings with no horn on this device, it isn't even downloaded.
function syncDock() {
  if (dock) dock.then(m => m?.refresh());
  else if (dockOn() || hornOn() || dimOn()) loadDock();
}

function renderRoute() {
  clearTimeout(refreshTimer);
  viewOff.abort();
  setCompact(false);
  if (ME.status !== "approved") return gateView();
  document.body.classList.remove("gated");
  closeMenu();
  brandLine();
  const [, page, arg, arg2] = (location.hash || "#/").split("/");
  if (page !== "settings") editingTeams = false;
  if (page !== "report") reportFrom = location.hash || "#/";
  document.getElementById("foot").hidden = page === "report";
  document.getElementById("foot").classList.toggle("no-house", page === "settings");   // Settings has its own
  if (!keepScroll) window.scrollTo(0, 0);
  keepScroll = false;
  if (page === "day" && /^\d{4}-\d{2}-\d{2}$/.test(arg || "")) return tonightView(arg);
  if (page === "channel") return channelView(/^\d{4}-\d{2}-\d{2}$/.test(arg || "") ? arg : undefined);
  if (page === "passport") return passportView();
  if (page === "calendar") return calendarView(CAL_MONTH.test(arg || "") ? arg : undefined, arg2 === "picks" ? "picks" : "");
  if (page === "game" && /^\d+$/.test(arg || "")) return gameView(arg);
  if (page === "pgame" && /^\d+$/.test(arg || "")) return gameView(arg, false, "pwhl");
  if (page === "cgame" && isCollege(arg) && /^\d+$/.test(arg2 || "")) return gameView(arg2, false, arg);
  if (page === "picks") return pickemView(/^\d{4}-\d{2}-\d{2}$/.test(arg || "") ? arg : undefined);
  if (page === "wire") return wireView();
  if (page === "standings" || page === "league" || page === "teams") {  // Standings and Teams became one League tab
    let mode = "division";
    try { mode = localStorage.getItem("standingsMode") || mode; } catch { /* fine */ }
    return standingsView(mode);
  }
  if (page === "team" && TEAM_KEY.test(arg || "")) return teamView(arg);
  if (page === "player" && /^\d+$/.test(arg || "")) return playerView(arg);
  if (page === "pplayer" && /^\d+$/.test(arg || "")) return playerView(arg, "pwhl");
  if (page === "leaders") return leadersView();
  if (page === "search") return searchView();
  if (page === "compare") return compareView(arg, arg2);
  if (page === "settings") return settingsView();
  if (page === "app") return appView();
  if (page === "new") return whatsNewView();
  if (page === "wrapped") return wrappedView(arg);
  if (page === "report") return reportView();
  if (page === "admin") return adminView();
  return tonightView();
}

async function start() {
  try {
    ME = await api("/api/me");
    applyHand(ME.settings?.hand);
    applyLogos();
  } catch {
    view.innerHTML = `<div class="notice error">Couldn't reach Shots on Goal. Check your connection and reload.</div>`;
    return;
  }
  TEAMS = Object.fromEntries(ME.teams.map(t => [t.abbr, t]));
  startBar();

  updateNewDot();
  const asked = new URLSearchParams(location.search).get("league");  // a shared link can pick the league
  if (["nhl", "pwhl", "ncaa", "both"].includes(asked)) { LEAGUE = asked; try { localStorage.setItem("league", asked); } catch { /* fine */ } }
  applyLeague();
  document.querySelectorAll("[data-league]").forEach(b => b.addEventListener("click", () => setLeague(b.dataset.league)));
  // The menu bar's league drop-down: the second line opens it; a pick switches (and redraws the page).
  // A sideways swipe on that line steps to the next league (left) or the previous one (right), wrapping round; an
  // up-or-down drag stays a page scroll. Touch only: a mouse has the list.
  const ORDER = ["nhl", "pwhl", "ncaa", "both"], line = document.getElementById("brand-line");
  let swipe = null, swiped = false;
  line.addEventListener("pointerdown", e => { swiped = false; swipe = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY } : null; });
  line.addEventListener("pointermove", e => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.abs(dy) > 24) { swipe = null; return; }                 // a scroll, not a swipe
    if (Math.abs(dx) < 36 || Math.abs(dx) < 2 * Math.abs(dy)) return;
    swipe = null; swiped = true;
    const dir = dx < 0 ? 1 : -1, next = ORDER[(ORDER.indexOf(LEAGUE) + dir + ORDER.length) % ORDER.length];
    leaguePop(false);
    setLeague(next);
    const pill = line.querySelector(".bl-lg");
    if (pill && motionOn()) pill.animate([{ transform: `translateX(${dir * 14}px)`, opacity: .2 }, { transform: "none", opacity: 1 }], { duration: 200, easing: "ease-out" });
  });
  ["pointerup", "pointercancel"].forEach(t => line.addEventListener(t, () => { swipe = null; }));
  document.addEventListener("click", e => {
    if (swiped && e.target.closest("#brand-line")) { swiped = false; return; }   // the swipe's own tap doesn't open the list
    swiped = false;
    const pick = e.target.closest("[data-pick-league]");
    if (pick) { leaguePop(false); if (pick.dataset.pickLeague !== LEAGUE) setLeague(pick.dataset.pickLeague); return; }
    const btn = e.target.closest("#brand-line");
    if (btn) { leaguePop(btn.getAttribute("aria-expanded") !== "true", e.detail === 0); return; }
    if (!e.target.closest("#league-pop")) leaguePop(false);   // a tap anywhere else closes it
  });
  addEventListener("scroll", () => leaguePop(false), { passive: true });   // the bar tucks away on scroll: don't leave the list floating
  document.addEventListener("keydown", e => {
    const pop = document.querySelector("#league-pop:not([hidden])");
    if (!pop) return;
    if (e.key === "Escape") { leaguePop(false); document.getElementById("brand-line")?.focus(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {   // move through the list
      const items = [...pop.querySelectorAll("button")], i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      e.preventDefault();
    }
  });
  window.addEventListener("hashchange", navigate);
  // Spoiler-free buttons can sit on any page (cards, game page, covers); one listener handles them all.
  view.addEventListener("click", e => {
    if (e.target.closest("[data-back]") && cameFromApp) { e.preventDefault(); history.back(); return; }
    const b = e.target.closest("[data-spoil]");
    if (b) { e.preventDefault(); spoilerAction(b.dataset.spoil, b.dataset.k); return; }
    const u = e.target.closest("[data-unspoil]");
    if (u) { u.closest(".witem").classList.remove("spoil"); u.remove(); }
  });
  // Phones keep the app's last page in memory for days: coming back after a while shows today, not last night.
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { hiddenAt = Date.now(); sendViews(true); return; }
    if (hiddenAt && Date.now() - hiddenAt > 5 * 60000) { countView(); route(); }   // coming back = a fresh open
  });
  route();
  if (ME.status === "approved" && !ME.settings.favorites?.length && !ME.settings.welcomed) openWelcome();  // a new friend
  setTimeout(() => { prefetch(); loadMorph(); }, 2500);  // the other tabs, quietly, once the first page is up
  if (ME.status === "approved") setTimeout(syncDock, 1200);
  setInterval(sendViews, 60000);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}

start();
