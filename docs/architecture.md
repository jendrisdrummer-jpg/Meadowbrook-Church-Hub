# Architecture

How the Church Hub is built and how its parts fit together. Read this before proposing a
structural change. Related: [database.md](database.md), [api.md](api.md),
[permissions.md](permissions.md), [features.md](features.md).

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Node.js ≥ 22.13 (ES modules) | `package.json` → `"type": "module"` |
| Web server | Express 5 | The **only** runtime dependency. Keep it that way unless a dependency clearly earns its place (see [development.md](development.md)). |
| Database | SQLite via Node's built-in `node:sqlite` | One file (`MB_DB`, `/data/meadowbrook.db` on Render), WAL mode, foreign keys on. Nothing native to compile. |
| Front end | Plain JavaScript modules, no framework, no build step | `html` tagged templates from `public/js/lib.js` render escaped HTML. CSS is hand-written with custom properties. |
| Tests | `node:test` | `npm test` (API, end-to-end against in-memory SQLite), `npm run test:ui` (browser smoke, needs Playwright, see [development.md](development.md)). |
| Hosting | Render, one Docker container (`Dockerfile`) with a persistent disk at `/data` | DB, uploads and local backup copies live on the disk. `GET /healthz`. |

## Three front ends, one server

| App | Entry | Who | Router |
|---|---|---|---|
| **Hub** (staff dashboard) | `public/app.html`, `public/js/app.js` | Volunteers up to admins | Hash router: `ROUTES` in `app.js` → `public/js/pages/<page>.js` (lazy `import()`) |
| **Member app** (PWA) | `public/app/index.html`, `public/js/member/main.js` | Everyone, including guests with no account | Hash router in `member/main.js`; tabs and the widget home screen come from App Builder config |
| **Kids' check-in** | `public/checkin.html`, `public/js/checkin.js` | Leaders, or iPads paired as stations | Single page; `public/js/checkin-rules.js` is shared with the server |

Smaller pages: `login.html`, `respond.html` (accept/decline from an email link), `give.html`
(guest giving), `privacy.html`. The service worker `public/sw.js` caches the check-in app and
handles push notifications. The member app can live at its own address (`MB_APP_URL`, e.g.
`app.<church>.church`) and always at `/app/`.

Shared front-end modules worth knowing before writing UI: `lib.js` (api calls with the `x-mb`
header, `html`/`mount`, icons, dialogs, toasts, dates, `chips`, `pickPerson`), `plan.js`
(order-of-service timeline), `chat.js`, `tasks.js`, `give.js`, `myschedule.js`, `push.js`,
`video.js` (YouTube and Mux players), `search.js`, `labels.js` (the church's word for Courses, from settings), `app-widgets.js` (shared with the server).

## Server layout (`server/`)

| File | Role |
|---|---|
| `index.js` | Builds the Express app (`createApp({ db, uploadDir, now })`; `now` is an injectable clock, used by Classes so tests can fix "today"), mounts every router under `/api`, serves static files and the pages (pages, `.js` and `.css` with `Cache-Control: no-cache`, so a browser re-checks them on every load and never runs a mix of old and new files after an update; fonts and images cache normally), and when run directly starts the **background timers** (below). |
| `db.js` | `MIGRATIONS` (append-only), `openDb`, `tx`, `getSetting`/`setSetting` (key–value JSON in `settings`), `updateFields`. |
| `auth.js` | Sessions (cookie `mb_session`), `loadUser`, `requireRole`, `canCampus`, `campusFilter`, `requireAppHeader`, Google OAuth, email codes and passwords, sign-in policy, Google Drive connect. |
| `http.js` | `HttpError`, `bad`/`notFound`/`forbidden`, input helpers (`int`, `str`, `required`, `oneOf`, `isDate`), `audit`, `localNow`, the error handler. |
| `routes/*.js` | One router per area (see [api.md](api.md)). Each exports `default function xRoutes(db, opts)`. |
| `notify.js` / `push.js` / `mail.js` | Inbox notifications, Web Push (own VAPID keys, no paid service), SMTP email. |
| `stripe.js` | Stripe calls (giving, event payments) and webhook verification. |
| `daily.js` / `live.js` | Video calls in chats (Daily), live chat updates (server-sent events). |
| `media-views.js` | Media stats: counts a play (`recordView`, anonymous daily totals in `media_views`) and builds the numbers for the Media stats page, each video’s count and Home’s Online card. |
| `media.js` / `mux.js` / `podcast.js` | YouTube sync (channel or messages playlist; each new video placed In the app / Not in the app / Needs a look) and live detection. `mux.js` and `podcast.js` are dormant (the church doesn’t use Mux; no staff screen). |
| `backup.js` | Encrypted nightly backups to the disk and Google Drive. |
| `classes.js` | Rules for Classes that need no request: marking a quiz, whether a make-up is open, how fast video credit may grow, question checks. Pure, so tests use fixed dates. |
| `site/theme.js`, `site/menu.js`, `routes/site-theme.js` | The website’s theme (R8): `theme.js` reads and writes the look in use and the church’s saved themes (the `site_theme` setting) and turns a named look into its stylesheet; `menu.js` reads the R2 menu for the header (shared with `routes/website.js`); `site-theme.js` is the API. |
| `site/preview.js` | The website builder’s draft preview (`/site-preview/<address>`): renders one page’s draft with the shared renderer, wearing the church’s theme (its stylesheet at `/site/theme.css`, and the header and footer around the page; `?theme=<name>` tries one on), for the website team only (see [security.md](security.md)). The public site and host switch arrive in later steps ([plan](plans/website/plan.md)). |
| `../public/js/site/themes/` (`index.js`, `classic.js`), `../public/js/site/choice.js`, `../public/js/site/engine.js` | The theme layer (WD2, in progress: the engine is built and tested but only Classic is registered). `themes/index.js` is the registry (`THEMES`, `themeFor`, `themeClass` = `th-<id>` on `<html>`, `themeCssHref`, `layoutCssHref`); `classic.js` holds R8's seven styles as data (the R8 renderer and `site.css` are Classic, drawn exactly as before, proved by `test/website-classic-golden.test.js`); `choice.js` reads `site_theme` v1 or v2; `engine.js` is the generic slot-scheme palette engine (`derivePalette`, `checkPalette`, scrim against the worst photo; slots incl. `kicker`, `hair`, `line`; optional palette fields `page`, `tint`, `strong`; light-neutral clamp 0.90) that new themes will use. Layout CSS must use shared tokens only so layouts can be mixed across themes. |
| `../public/js/website/space.js`, `overview.js`, `pages.js`, `menu-ops.js` + `../public/js/pages/website.js` | The Website space (R1). `pages/website.js` is the router for `#/website/...` (Overview, Pages, notes for the screens not built yet, and the editor at `#/website/edit/<id>`); `space.js` holds the menu (`SITE_MENU`), the sidebar pane `app.js` shows instead of the Hub menu while you are in the space, the phone dropdown and the search entries; `overview.js` is the Overview; the Pages screen (R2) lives in `website/pages.js` (tree, “…” menu, drag and keyboard moves, large preview) with the pure menu rules in `website/menu-ops.js`; the menu itself is stored in the settings table as `site_menu`. |
| `../public/js/website/` + `../public/js/site/ops.js` | The page editor (W3, full-screen shell in R3). `website/editor.js` is the controller (canvas frame at real size, drawers, panel, keyboard, the checked messages from the frame), `shell.js` is the furniture: top bar, rail, Pages drawer and outline, the Screen switch (`layoutFor`, pure), pop-ups placed inside the window and `closeTarget`; `panel.js` draws the right-hand panel from the registry; `edit-text.js` + `text-items.js` are the under-700 px “Edit text” route; `history.js` is undo and redo, `saver.js` is autosave (409, retry, browser copy); `site/ops.js` is every change to a page as a pure function, `site/richtext.js` is the Text block’s text-box form, `site/edit.js` runs inside the sandboxed canvas frame (a plain script; the editor sends it the page’s HTML and it reports clicks and keys back, and since R3 draws at scale 1 with no `scale` message; every message carries a one-use token from the frame's `#t=` address, which the editor checks before anything else, see security.md). While editing, `body.site-editing` hides the Hub’s own chrome (`css/app.css`); the editor is `position: fixed` over it. R4 adds: `rects.js` (the frame’s rectangle message checked by `cleanRects`, and `placeBar` / `placeGutter`, the arithmetic that keeps a floating toolbar inside the visible canvas; pure), the floating section and block toolbars and the gutter pill (drawn by `editor.js` into the `[data-overlay]` layer from `shell.js` markup, once per kind of selection and then only moved, so focus and open pop-ups survive scrolling), the Blocks drawer (`shell.js` `blockTiles`; one more `RAIL` entry), `gallery.js` (the Sections gallery: a native `<dialog>` whose pictures are the registry’s sections drawn by `site/render.js` in inert `sandbox=""` `srcdoc` frames), `settings.js` (the Page settings drawer, General tab: a native `<dialog>` in the `md-panel` pattern; `addressProblem` and `settingsPlan` are pure; saves with `PATCH /site/pages/:id` and `PUT /site/menu` with the menu’s `rev`), and `site/icons.js` (the fixed list behind the Icon block). The frame’s `site/edit.js` gained the one new message, `rects` (see security.md). Selecting something no longer opens the right-hand panel by itself (it would sit over the toolbars); the toolbar’s Edit, Enter or the rail’s Edit opens it. R5 adds: `text-msg.js` (what the editor accepts from the frame about typing in place: `cleanTextMessage`, `cleanEditMessage`, `cleanPointer`; pure, unit-tested with hostile input), `drag.js` (drop targets, auto-scroll, the “+” points and the words said after a move; pure), `site/edit-rich.js` (the frame’s second plain script: typed words to plain lines with mark ranges, never HTML, and paste cleaning), `ops.moveSectionAt` and `ops.moveBlockAt` (drag and drop as pure operations with the nesting rules), the drag handle (in the gutter and on the block toolbar), the “+” insertion points (a pointer helper that opens the Sections gallery or the Blocks drawer aimed at a gap, plus a “+” on each selected item’s toolbar for the keyboard), and the formatting bar and link box that replace a text block’s toolbar while it is typed in. The frame protocol gained `edit`, `text` and `ptr` (frame to editor) and `edit`, `format`, `drag` and `scroll` (editor to frame), and `rects` now lists every section, block and column; all of it is checked like the rest (security.md). While someone types, the editor does not redraw the frame (it would drop the caret); it draws it again from what it kept when typing stops. |
| `../public/js/site/` | `registry.js` (block types, section options, limits, starter pages, `cleanDoc`, `cleanLink`; pure) and `render.js` (`renderPage(doc, globals, data, opts)`; pure, escapes everything), imported by the server and, later, the editor, so there is one renderer and one validator. `../public/js/escape.js` is the escaping core of the `html` tag, shared with `lib.js`. `chrome.js` draws the site’s header and footer and `theme.js` holds the starter themes, the fonts, the colour checks and the stylesheet a theme becomes (both pure, shared by server and browser). `../public/site/site.css` is the default look (tokens and rules); a church’s theme is a second stylesheet that only sets tokens; `../public/site/fonts/` holds the free fonts with their licences. |
| `csv.js` | CSV parsing/writing for imports and exports. |
| `checkin-events.js` | The kids' check-in record: `recordEvent` (closed `ACTIONS` list, actor taken from the request, detail capped), called inside the same `tx()` as the change it records. |

## Patterns worth reusing

- **Area settings behind their own endpoint.** When a setting must not appear in `GET /settings` or be changeable through
  `PATCH /settings` (a safety switch, say), keep it in one `settings` key that is **not** listed in `SETTINGS` in
  `routes/setup.js`, with its own guarded endpoint that validates every key and type strictly and audits the change
  (`checkin_safety` in `routes/checkin.js`).
- **Append-only record.** A table whose rows must outlive what they mention uses triggers that refuse `UPDATE`/`DELETE`, plain
  ids and name snapshots instead of foreign keys, and a single writer module (`checkin-events.js`). See
  [database.md](database.md#append-only-tables).

- **Pages must not write shared chrome after an `await` unless they are still on screen.** The page title and header
  buttons are shared (`setTitle`). A page left while its data loads would otherwise replace the header of the page the
  person moved to (this once removed "Log a session" from Bible studies). After the last `await` and before `setTitle(`,
  a page returns early with `if (!el.isConnected) return;` (`el` is the page's own root element, replaced on every
  navigation). `test/page-chrome.test.js` scans the page sources for the pattern, and `scripts/ui-smoke.mjs` checks the Bible
  studies header after a slow Classes load.

## A request, end to end

1. `express.json` → `loadUser(db)` attaches `req.user` (or `null`) from the session cookie.
2. `requireAppHeader`: any non-GET request must carry `x-mb: 1` (blocks cross-site forgery).
3. `/api` router: `stationAuth` first (paired iPads may use check-in only), then each area's router.
4. Route guard: `requireRole('leader')`, a permission flag (`requireFinance`,
   `req.user.announce`), then campus scoping with `canCampus` / `campusFilter`.
5. Validation with `http.js` helpers; errors thrown as `HttpError` become JSON `{ error }`
   with friendly, plain-English messages that the UI shows as-is.
6. Writes that matter are recorded with `audit(db, req, action, detail)`.

## Background work (`server/index.js`, only when started as the server)

| Every | Job |
|---|---|
| 15 min | Volunteer serving reminders, task reminders |
| 1 min | Video-call housekeeping, scheduled announcements, Mux check (live state, recordings, uploads, trims, podcast audio) |
| 2 min | YouTube live check (around service times) |
| 1 hour | YouTube channel sync |
| 10 min | Nightly backup check (runs once a day after 3 a.m. church time) |

Jobs are idempotent and guarded so overlapping runs don't double up (`running ||= …`). Tests
call them directly instead of waiting.

## Integrations

All optional; each turns on with environment variables and has a test override so tests use
stand-in servers. Details and setup are in [api.md](api.md) and the README.

Google (sign-in, Drive backups) · SMTP email · Web Push · Stripe (giving, event payments) ·
Daily (video calls) · YouTube (Data API optional) · Mux (live, recordings, uploads, podcast
audio) · Render (hosting).

## Deployment

- `Dockerfile` (node:22-slim, `npm ci --omit=dev`), `PORT=8090`, `MB_DB=/data/meadowbrook.db`,
  `MB_UPLOADS=/data/uploads`. Render redeploys on every merge to `main`.
- Secrets live **only** in Render's environment settings (see [security.md](security.md)).
- `MB_TRUST_PROXY=2` on Render (Cloudflare edge + load balancer) so secure cookies work and rate limits see each visitor's address.
- Migrations run automatically on start (`openDb` → `migrate`).

## Multi-church (SaaS) readiness

Today each church runs its **own copy** of the hub: one deployment, one database, one set of
secrets. That is real isolation, and it is the supported model for now. Multi-tenancy (many
churches in one deployment) is **not** built. Until it is, new work should keep the door open:

1. **No church-specific values in code.** Names, colours, domains, times and wording come from
   `settings` (`church_name`, `brand_color`, …) or environment variables. "Meadowbrook" in code
   or default text is technical debt (tracked in [tech-debt.md](tech-debt.md)).
2. **All data access goes through `db` passed into routers**, never a module-level global, so a
   per-church database (or a `church_id` scope) can be introduced in one place.
3. **New tables hang off existing roots** (people, campuses, services, teams, users) rather than
   floating free, so a future `church_id` has an obvious home.
4. **Per-church settings belong in `settings`**, not in env vars, unless they are secrets or
   deployment concerns.
5. **Uploaded files stay under `MB_UPLOADS`** with relative paths stored in the database.
6. **Background jobs take `db` as a parameter** so they can loop over several churches later.
7. **Integrations are configured per deployment today**; when designing new ones, note which
   credentials would be per church (Stripe account, Mux environment, Google project).

Paths to SaaS, recorded so nobody builds toward the wrong one by accident:
- *Database per church* (closest to today): one process hosts several SQLite files chosen by
  host name. Strong isolation, simple backups; needs per-church settings for integrations.
- *Shared database with `church_id`*: every table and query scoped. More change, more risk of
  leaks; needs row-level checks everywhere.
Choosing between them is an architectural decision for the owner (see
[agent-workflow.md](agent-workflow.md), approvals).
The proposed plan (database per church plus a directory, and the shared store app) is in
[plans/mobile-and-multichurch/plan.md](plans/mobile-and-multichurch/plan.md).
