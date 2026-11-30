# Plan: the church website builder

Chief Architect · 29 November 2026 · **Status: building approved by the owner on 29 November 2026; this technical
plan awaits the owner's sign-off, and the decisions at the end are still open.**
Design (sections, blocks, variants, themes, the editor's look, starter content): [design.md](design.md), written in
parallel by `website-designer`. This plan is the engineering side; where the two meet, this plan names the slot and
design.md fills it. Related: [architecture.md](../../architecture.md), [security.md](../../security.md),
[permissions.md](../../permissions.md), [mobile-and-multichurch plan](../mobile-and-multichurch/plan.md).

## In plain words (for the owner)

1. **We build the website builder ourselves, inside the Hub.** No new software to install, no monthly fee. It
   lives on a new **Website** page in the Hub, for people you give a new **Edit the website** switch.
2. **It works like Squarespace.** A page is a stack of **sections** (a big welcome picture, a row of three cards,
   service times...). Each section holds **blocks** (a heading, some text, a button, a picture, the latest
   message...). You drag sections up and down, drag blocks around, click text to type over it, and use a panel
   on the side for colours, fonts and backgrounds. There is no "drop anything at any pixel"; things snap into
   tidy rows, so pages always look neat on a phone.
3. **Nothing goes public until you press Publish.** Your edits save themselves as a draft every few seconds.
   Undo works as you'd expect. You can flip between a phone view and a laptop view at any time, and go back to an
   earlier published version if something goes wrong.
4. **The site fills itself from the Hub.** Service times, campus addresses, the latest message and the archive,
   "We're live", a few upcoming events, groups, the "I'm new" card and giving all come straight from the Hub,
   so they are never out of date.
5. **First you get a test site** at a private preview address (and, if you want, a test address such as
   `new.mbclife.church`), so you can judge how easy it is **without touching mbclife.church**, which stays on
   Subsplash. The real switch happens later, when you are happy, before August 2027.
6. **You can start trying the editor after the first four small steps** (roughly 60 to 80 hours of agent work);
   the test site with live Hub data comes a few steps after that. The whole first version is about
   **175 to 235 agent-assisted hours** in 13 small pieces.
7. **Other churches later (Steeple):** each church will connect its own web address through Cloudflare. We design
   for that now but don't build it.
8. You'll be asked to decide a few things (end of this page): the new switch, fonts, a test address, how groups
   and courses appear, who gets "I'm new" cards from the website, and a few smaller ones.

---

## 1. Goal and scope

**Goal (v1):** an editor in the Hub that lets a non-technical person build a good-looking, guest-first church site
from sections and blocks, preview it on phone and laptop, keep drafts, undo, publish; and a fast public site,
server-rendered from that, on its own host name, fed live by Hub data.

**First milestone:** the owner builds a test Meadowbrook site and judges how intuitive it is.

**In scope:** data model; editor (drag with pointer events and a keyboard alternative, selection and side panel,
in-place text, undo, autosave, preview, publish, version history); a shared block registry; theme tokens; the
public renderer with caching; host routing with a preview and a staging address; images; forms and spam
protection; SEO basics; redirects and the Subsplash move; tests.

**Out of scope (v1):** raw HTML, scripts or custom code blocks; free-position (pixel) layout; blogs; online store;
member sign-in on the website (that's the app); multiple languages; analytics with cookies; per-page passwords;
the Cloudflare for SaaS custom-hostname setup; self-service domain connection; site templates marketplace;
importing Subsplash page content automatically (we map URLs and copy text by hand).

## 2. Existing pieces to reuse (don't rebuild)

| Need | Reuse | Where |
|---|---|---|
| Registry shared by server and browser | The `app-widgets.js` pattern: one module of plain data plus pure checks, imported by both | `public/js/app-widgets.js`, `cleanConfig` in `server/routes/app.js` |
| Pointer-event drag | `editHome`: 6 px threshold, pointer capture, `elementFromPoint` slotting, `postMessage` to the builder page | `public/js/member/home-edit.js` |
| Editor-in-a-frame | App Builder previews the app in a same-origin frame (`X-Frame-Options: SAMEORIGIN`) | `pages/appbuilder.js`, `server/index.js` |
| Per-account flag | `users.app_editor` → `requireAppEditor`, church-wide grant rules, audit | `server/auth.js`, `routes/setup.js`, migration 38 |
| "I'm new" card | `POST /api/public/connect`: honeypot, IP limits, campus check, generic push words, staff inbox | `server/routes/app.js` |
| Plan-your-visit form | Basic forms: public forms by slug, questions incl. `date` and `choice`, who's told, responses, CSV, per-form hourly caps | `server/routes/forms.js`, `server/questions.js` |
| Service times and campuses | The guest query behind `GET /app/config` (active series, one row per slot) | `server/routes/app.js` |
| Latest message, archive, live | `GET /watch`, `liveNow(db)`, `publicItem` | `server/routes/media.js`, `server/media.js` |
| Events | Guest path of `GET /events` (published, `visibility = 'public'`) | `server/routes/events.js` |
| Giving | Guest giving page `/give` (Stripe live) | `public/give.html`, `routes/giving.js` |
| Image checks | Magic-byte type check, random names, per-account hourly cap | `POST /app/images` |
| Rate limits | `createLimiter`, `ipAllowed` (IPv6 /64 and /48) | `server/ratelimit.js` |
| Contrast check | `contrast.js` | `public/js/contrast.js` |
| Self-hosted fonts | Inter and Fraunces (OFL) already in `public/fonts/` | `public/fonts/` |
| Settings with own endpoint | The `checkin_safety` pattern for keys kept out of `PATCH /settings` | `routes/checkin.js` |

**Gaps the Hub doesn't fill today:** groups have no public fields (no meeting day, area or blurb; listing them
today would expose nothing useful and risks member names); **courses don't exist** in the Hub; **leadership** has
no public data (people photos are private to volunteers and up). See §11 and the owner decisions.

## 3. Data model (additive migrations, appended to `MIGRATIONS`)

Numbers are illustrative; `database-engineer` assigns them across held branches. W1 is migration **47** (after Courses 44, Life groups 45 and group types 46); the held Mux PR #163 becomes 48, and W2's pages table (the next number, 48 here) is renumbered whichever of W2 and Mux merges second (all additive).

**M-a (PR W1): the switch.** `ALTER TABLE users ADD COLUMN site_editor INTEGER NOT NULL DEFAULT 0;`

**M-b (PR W2): pages, publishes, assets.**
```
site_pages (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,            -- '' is the home page; lower-case a-z0-9 and '-', '/' for one level
  title TEXT NOT NULL,
  campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,  -- a campus page (Howard, Luxemburg)
  nav TEXT NOT NULL DEFAULT '{}',       -- {show, label, sort, parent} kept small; menu order lives in globals
  seo TEXT NOT NULL DEFAULT '{}',       -- {title, description, image_asset, noindex}
  draft TEXT NOT NULL,                  -- the page document (JSON, see below)
  draft_rev INTEGER NOT NULL DEFAULT 1, -- bumped on every save; optimistic locking
  draft_at TEXT, draft_by INTEGER,
  published TEXT,                       -- NULL = never published
  published_at TEXT,
  deleted_at TEXT                       -- soft delete; restorable; hidden from the site at next publish
)
site_publishes (id, created_at, user_id, summary TEXT, snapshot TEXT)  -- what each Publish changed; keep 30
site_assets (id, name TEXT UNIQUE, width, height, bytes, alt TEXT, uploaded_by, created_at)
```
**M-c (PR W8/W12): redirects and misses.**
```
site_redirects (id, from_path TEXT UNIQUE, to_url TEXT, code INTEGER DEFAULT 301, hits, last_hit_at, created_by, created_at)
site_misses (path TEXT PRIMARY KEY, hits, last_at)  -- capped at 500 rows, so bots can't grow it
```
**M-d (PR W9):** `ALTER TABLE connect_cards ADD COLUMN source TEXT NOT NULL DEFAULT 'app';` (`app` | `website`).
**M-e (PR W10, after decisions D5/D6):** groups: `web_listed`, `web_blurb`, `web_meets` (e.g. "Tuesdays, 7 pm"),
`web_area` (a neighbourhood, never a home address), `web_image`; courses as events: `events.kind TEXT DEFAULT 'event'`
(`event` | `course`).

**Settings keys (not in `SETTINGS`, so not in `GET/PATCH /settings`):**
- `site_globals_draft` / `site_globals`: theme (preset + token overrides), header (logo, menu order, call-to-action
  button), footer, social links, default sharing image, announcement bar. Draft and published, like pages.
- `site_domains`: `{ primary, staging, live }` (host names only). Own admin endpoint, audited (§8).
- `site_preview_key`: random secret for share links; rotating it revokes every link.

**Page document (JSON), version 1.** Shape owned here; the type and variant ids come from design.md.
```
{ v: 1,
  sections: [{
    id, template?,                 -- which starter section it came from (design.md), for analytics of use only
    variant,                       -- layout variant id, e.g. 'stack' | 'split-left' | 'cards-3' (design.md)
    scheme,                        -- colour scheme id from the theme: 'light' | 'alt' | 'dark' | 'brand' | 'accent'
    bg: { asset?, focal: [x%, y%], overlay: { tone: 'scheme' | 'black' | 'white', opacity: 0..80 } },
    space: 's' | 'm' | 'l', width: 'narrow' | 'normal' | 'wide' | 'full', anchor?,
    blocks: [{ id, type, props: {...}, style: { align?, size?, ... } }]   -- style keys allowed per block type
  }] }
```
- **Columns** is a block whose props hold `cols: [[blocks], [blocks], ...]` (2 to 4, a fixed ratio preset).
  One level only: no columns inside columns. That gives side-by-side layouts without pixel placement.
- **Rich text** is stored as a small model, never HTML: paragraphs, headings h2/h3, bulleted and numbered lists,
  each a list of runs `{ t, b?, i?, href? }`. Rendered by escaping each run.
- **Limits** (checked on save): 40 sections a page, 30 blocks a section, 300 blocks a page, 300 KB per document,
  60 pages, ids `[a-z0-9]{6,12}` unique in the page.

## 4. The block registry (shared, like `app-widgets.js`)

`public/js/site/registry.js`, imported by the editor, the preview frame and the server. Plain data plus pure
functions, no DOM, no clock.
- `BLOCKS`: per type `{ label, hint, group ('basic' | 'hub' | 'layout'), props: {name: kind}, styles: [...],
  defaults, hub?: 'times' | 'media' | ... }` where `kind` is one of a closed set: `text(max)`, `rich`, `link`,
  `asset`, `enum(list)`, `int(min,max)`, `bool`, `campus`, `form`, `video`.
- `SECTION_VARIANTS`: variant ids with what they allow (e.g. which accept a background image).
  **Hook for design.md:** the variant list, names and the CSS for each.
- `SECTION_TEMPLATES`: ready-made sections (a welcome hero, "Plan your visit", service times strip...) as JSON
  snippets. **Hook for design.md:** these are the starter sections.
- `PAGE_TEMPLATES`: the starter pages (home, plan your visit, what we believe, times and locations, a campus page,
  kids, youth, groups, about and leadership, contact, give, watch). **Hook for design.md** (content written with
  `training-writer`; neutral, never a specific church's beliefs).
- `THEME_TOKENS`, `PRESETS`, `FONTS` (§6).
- `cleanDoc(doc, ctx)` and `cleanGlobals(g, ctx)`: the one validator. Unknown types, props or styles are dropped;
  enums checked; lengths cut; links pass `cleanLink` (§9); `ctx` supplies known asset names, campus ids and form
  slugs so a page can't point at something that doesn't exist. The server calls it on every save and again on
  publish; the editor calls it to show problems early.
- `publishWarnings(doc)`: things to fix before publishing, shown in plain words (an image with no alt text, a
  button with no link, text too light on its background).

**v1 blocks (17):** basic: heading, text, image, button, video (YouTube and Vimeo only), gallery, divider,
accordion; layout: columns; Hub-fed: service times, address and map, latest message, message archive, watch live,
events (3 to 6), groups, courses, connect card, plan-your-visit form, give, leadership. (Leadership is
website-owned content; see §11.) The exact list, names and style options are **design.md's to confirm** (Q1).

`public/js/site/render.js`, also shared: `renderPage(doc, globals, data, opts) → { html, css }`, pure, using its
own tiny escaping tag (the `html` tag in `lib.js` touches the DOM, so the escaping core moves to a small
`public/js/escape.js` that both import; `lib.js` keeps its API). `opts.edit` adds `data-sid` / `data-bid` and
`data-field` attributes for the editor and nothing else. `data` is the Hub data bundle (§7). One renderer, two
runtimes: the editor never shows something the public site renders differently.

## 5. The editor (plain JS, no build step)

**Where:** Hub route `#/website` → `public/js/pages/website.js`, with modules under `public/js/website/`
(`state.js`, `history.js`, `panel.js`, `pages-list.js`, `theme-panel.js`, `images.js`). The canvas is a
same-origin frame at `/site-preview/<slug>?edit=1`, which loads the site CSS and `public/js/site/edit.js`.
The frame keeps the site's theme CSS away from the Hub's, exactly as the App Builder does.

**Layout:** top bar (page picker, phone/laptop switch, Undo/Redo, "Saved" status, Preview, Publish); left rail
(Pages, Add section, Theme, Site header and footer); canvas in the middle; side panel on the right for whatever is
selected. On a phone the Hub shows the editor read-only with a "use a laptop or tablet to edit" note in v1 (Q2).

**State and selection.** The page holds one state object: `{ page, doc, globals, data, selection, rev, dirty }`.
`selection` is `{ kind: 'page' | 'section' | 'block' | 'globals', id, field? }`. The frame draws from `doc` via
`render.js` and reports clicks as `{type:'select', kind, id}` over `postMessage` (origin checked both ways). The
side panel is generated from the registry (`props` → fields, `styles` → style controls), so adding a block type
needs no new panel code. Esc selects the parent (block → section → page).

**In-place editing.** Fields marked `data-field` in edit mode become `contenteditable` when their block is
selected. Plain fields use `contenteditable="plaintext-only"` (falling back to stripping on input). Rich text uses
`contenteditable="true"` with a fixed toolbar (bold, italic, link, list, heading); on every input the DOM is
read back through an allow-list walker (`p, h2, h3, ul, ol, li, strong/b, em/i, a, br`) into the rich-text model;
anything else is flattened to text. Paste is always plain text. The model, not the DOM, is the truth.

**Drag (pointer events),** generalising `home-edit.js`, inside the frame:
- Sections: a drag handle on the section's toolbar; dragging shows a placeholder line between sections; drop
  posts `{type:'move', kind:'section', id, index}`.
- Blocks: drag a block's handle within its section, into another section, or into a column slot. Drop targets are
  computed from the block list geometry (before/after the nearest block; an empty section or column shows a
  "Drop here" target). Auto-scroll when the pointer is within 60 px of the frame's top or bottom.
- 6 px threshold so a click still selects; `touch-action: none` only on handles so tablets still scroll;
  `pointercancel` restores the original order.
- Adding: "+" insertion points between sections and between blocks open the block or section picker; the new
  item lands there and is selected. Dragging from the left-rail palette into the frame is optional (W4 stretch).

**Keyboard alternative (WCAG 2.5.7):** every move has a non-drag way. With a block or section selected:
Move up / Move down buttons and Alt+↑/↓; "Move to section..." in the side panel; Duplicate (Ctrl+D), Delete (Del,
with undo), Tab and Shift+Tab move the selection through blocks in order; Enter starts editing text. A polite live
region announces results ("Heading moved to position 2 of 4 in Welcome").

**Undo.** A snapshot stack of `{target: page id | 'globals', doc}` (documents are small): every operation pushes
the previous snapshot; typing coalesces into one step after 800 ms idle; 100 steps; Ctrl+Z / Ctrl+Shift+Z and the
buttons. Undo is for this editing session; after publishing, "Version history" restores an earlier publish into
the draft (§5 publish).

**Autosave.** 1.5 s after the last change, `PUT /api/site/pages/:id/draft { doc, rev }`. The server checks the doc
with `cleanDoc`, compares `rev` and answers 409 if someone else saved in between ("Someone else changed this page.
Reload to see their changes; yours are kept on this computer."). Before each send the doc is also kept in
`localStorage` (keyed by page and rev) so a lost connection loses nothing; it is cleared after a successful save.
Status: Saving... / Saved / Not saved, retrying. A `beforeunload` warning while unsaved.

**Preview.** Phone (390 px) and laptop (1280 px, scaled to fit) are the same frame at two widths. "Preview" opens
the draft full screen without editing handles. "Share preview" makes a signed link (§8) for leaders without
accounts.

**Publish.** One **Publish** button for the whole site, listing what will change ("3 pages, theme"). It runs
`cleanDoc` and `publishWarnings` (warnings can be published past; errors can't), copies each changed draft and the
globals draft into `published`, writes one `site_publishes` row with the previous published copies, audits
`site.publish`, and clears the render cache. **Discard changes** copies published back into draft. **Version
history** lists the last 30 publishes; "Restore" loads that version into the draft (you then publish it).

## 6. Theme tokens

A theme = a **preset** (from design.md) + the church's **overrides**, stored in `site_globals`. The server turns it
into CSS custom properties; sections and blocks use only tokens, never raw colours. **Token names (the hook for
design.md, which supplies preset values):**
- Colour: `--c-bg`, `--c-surface`, `--c-text`, `--c-muted`, `--c-primary`, `--c-on-primary`, `--c-accent`,
  `--c-line`; repeated per **colour scheme** (`light`, `alt`, `dark`, `brand`, `accent`), each a full set so a
  section switches scheme with one class (`.scheme-dark`). Schemes are built from the church's brand colour with
  contrast checked by `contrast.js` (text ≥ 4.5:1, large text and buttons ≥ 3:1); a colour that fails is shown in
  red and can't be published.
- Type: `--f-head`, `--f-body`, `--f-head-weight`, `--f-head-case`, `--f-scale` (ratio), `--f-base` (≥ 16 px).
- Shape and space: `--radius`, `--btn-shape` (`square` | `rounded` | `pill`), `--btn-fill` (`solid` | `outline`),
  `--space` (density `s` | `m` | `l`), `--max-w`.
- Images: `--img-radius`, image treatment (`none` | `soft-shadow` | `frame`), overlay defaults.

**Fonts:** a curated list of 10 to 12 open-licence (SIL OFL) families, self-hosted as WOFF2 under
`public/site/fonts/` with their licence files (as Inter and Fraunces are today), latin subset, `font-display: swap`,
only the families a site uses get `@font-face` and a preload. No Google Fonts calls. **Owner to confirm (D4); the
list is design.md's (Q3).** Adding them is static files, not a code dependency.

**Section variants** are CSS classes `.v-<variant>` in `public/site/site.css`; a theme may restyle them, so the
same variant looks different in two themes. Customisation for "no two sites alike" = preset × scheme per section ×
variant × fonts × colours × backgrounds.

The theme CSS is served as `/site.css?v=<hash>` (one shared file, cached a year) plus a small per-site
`/theme.css?v=<publish id>` with the tokens. Per-section settings that need values (background image, focal point,
overlay opacity) go into one `<style>` block in the page, allowed by its hash in the page's CSP (§9), never in
`style=""` attributes.

## 7. Public renderer, Hub data and caching

**Server layout:** `server/site/` holds the public side: `index.js` (`siteApp(db, opts)`, the router for site hosts
and `/site-preview`), `data.js` (Hub data loaders), `cache.js`, `seo.js`. The editor's API is one router,
`server/routes/website.js`, mounted under `/api` like the others.

**Hub data loaders** (`data.js`) build only what the page's blocks need, always on the **guest** path (never pass
a signed-in user, so member-only events or hidden media can't appear), selecting only guest-safe columns:
- times and campuses: the `/app/config` query (name, short name, address, day, time, title) per campus or all;
- latest message and archive: published media only, `publicItem` fields, paged by series;
- live: `liveNow(db)` (public only), but rendered client-side (below);
- events: `published = 1 AND visibility = 'public'`, upcoming, capped at the block's 3 to 6;
- groups and courses: only rows marked for the website, and only the web fields (§11);
- giving: whether online giving is on, and the Give page address.
`now` is injected (church time zone via `localNow`) so tests never depend on today's date.

**Rendering:** `GET /<slug>` on a site host → look up the published page → `renderPage` → full HTML (header, page,
footer, JSON-LD, meta tags). Campus pages default their Hub blocks to the page's campus. The **"Find a campus"**
pattern is a button or a campus-cards block linking to the campus pages; no picker on arrival (design.md).

**Live bits without breaking the cache:** pages are cached, so "We're live" is fetched by `public/site/site.js`
(small, no framework, `defer`) from `GET /site-api/live` (answer cached 30 s in memory; `{live, title, url}` only).

**Cache** (`cache.js`): in memory, per `db` (a `WeakMap`, so several churches later each get their own), key
`host|path`, value `{ html, etag, csp, at }`, LRU capped at 500 entries or 20 MB. Cleared on publish, on a theme
change, on a redirect change. Pages with Hub-fed blocks expire after 5 minutes, so a new message, time change or
event shows within minutes without hooking every Hub write route; the YouTube sync and service-series writes also
call `siteCache.bump(db)` for instant updates (two call sites). Responses send `ETag` (304 on match) and
`Cache-Control: public, max-age=60, stale-while-revalidate=300`; assets are cached a year with hashed names.

**SEO:** `<title>` and description per page (defaults from the page title and church name), canonical URL from
`site_domains.primary` (never from the Host header), Open Graph and Twitter tags with the page or default image,
schema.org `Church` JSON-LD (name, address per campus, `url`, `sameAs` socials, service times as
`Event`/`openingHours` where design.md agrees), `/sitemap.xml` (published, not `noindex`, not deleted),
`/robots.txt` (staging and preview: `Disallow: /`), a themed 404 page, `<html lang>`. JSON-LD is serialised with
`<`, `>` and `&` escaped as `<` etc. so text can't close the script.

## 8. Routing: the site on its own host name, beside the Hub

One process, one database, one disk, as today. A small **host switch** runs first in `createApp`, before the
static files and the existing `MB_APP_URL` redirect:
```
host = req.hostname (after trust proxy), compared with the configured hosts only
if host ∈ { site_domains.primary, site_domains.staging, their www. forms } → siteApp(db)
else → the Hub exactly as today
```
- The configured hosts come from `site_domains` (read through a 30 s cache). `req.hostname` is trusted only to
  pick between configured hosts; anything unknown is the Hub, as now. Canonical links, the sitemap and cache keys
  use the configured name, so a forged Host header can't poison the cache or links.
- **On a site host only these exist:** pages, `/site.css`, `/theme.css`, `/site/*` static (site.js, fonts),
  `/uploads/site/*`, `/site-api/live`, `/site-api/token`, `/site-api/connect`, `/site-api/forms/:slug`, `/robots.txt`,
  `/sitemap.xml`, `/favicon.ico`, redirects. **Everything else is the site's 404**: no `/api/*`, `/app`, `/login`,
  `/uploads/<photos>`, `/checkin`, `/healthz` details. The two form posts call the same handlers as
  `/api/public/connect` and `/api/public/forms/:slug` (exported from their routers; not copied).
- **Cookies:** `mb_session` is host-only on the Hub's host, so the browser never sends it to the site's host. The
  site also ignores any cookie it receives. Nothing on the site is personalised.
- **Hub host additions:** `/site-preview/<slug>` renders the **draft**, only for site editors or with a valid
  share link; it always sends `X-Robots-Tag: noindex` and shows a "Preview, not public" ribbon.
  Share links: `?k=<expiry>.<hmac(site_preview_key, expiry)>`, 14 days, all revoked by rotating the key.

**Addresses for Meadowbrook**
| Stage | Address | How | Indexed? |
|---|---|---|---|
| Building (W2 on) | `meadowbrook-church-hub.onrender.com/site-preview/` | Signed-in site editors, or a share link | No |
| Test site (W8 on) | e.g. `new.mbclife.church` (recommended), or no test host, previews only | A CNAME at the domain's DNS → Render custom domain; set as `site_domains.staging`. Doesn't touch the Subsplash site on `mbclife.church`/`www` | No (`noindex`, robots disallow, "Test site" ribbon) |
| Live (later, before Aug 2027) | `mbclife.church` and `www.mbclife.church` | Owner moves DNS from Subsplash to Render; Render issues the certificate; `site_domains.primary` + `live: true` | Yes |

Needs from the owner (D3): who controls `mbclife.church`'s DNS today (the registrar, or Subsplash?), and whether a
subdomain may be added now. If Subsplash manages DNS, previews and share links still give a full test.

**Steeple later (design only):** with Cloudflare for SaaS, each church's hostname is a "custom hostname" pointing
to one fallback origin; the origin sees the church's own `Host`. The planned dispatcher (directory → church file)
gains site hosts: `directory.churches` lists each church's site hosts as well as its Hub host, and the host switch
above becomes "host → church → that church's `siteApp(db)` or Hub". Nothing in v1 may assume a single church:
`siteApp` takes `db` and options, caches are per `db`, assets live under `MB_UPLOADS/site/` (per-church upload
folders later), domains are in settings, no host names in code. Certificates and DNS checks stay at Cloudflare.

## 9. Security review points (new public surface)

`security-specialist` reviews W2, W8, W9 and W11 before they merge, and the whole at W13.

**W3 rule (decided with the W2 review):** the editor's canvas is an `<iframe sandbox="allow-scripts">` **without**
`allow-same-origin`, on a page with `script-src 'self'` (no inline script) and `sandbox allow-scripts`. It talks to the
editor only by `postMessage`; the editor checks `event.source` (the frame) and `event.origin` (`null`), accepts a fixed set
of message types and ignores the rest, and trusts nothing in them. The server's `cleanDoc` stays the only write gate. The
rich-text walker (W4) rebuilds the model from an allow-list of tags and never uses `innerHTML` read from the DOM.

**Forward rules from the W2/W3 security reviews (apply to the step named):**
- W3 canvas (standing): the canvas stays `sandbox="allow-scripts"` (attribute AND CSP header); never add allow-same-origin, allow-popups, allow-forms, allow-modals or allow-top-navigation. The editor accepts only event.source === the frame, origin 'null', types ready/select/key, and validates every field; the frame accepts only its parent. Exactly one innerHTML (edit.js), fed only by renderPage output. Any new message type, or any data flowing frame → editor (e.g. on-page typing), needs a security review; text from the frame is plain strings rebuilt into the run model, links through cleanLink, and paste never inserts HTML. `?edit=1`, edit.js and edit.css exist only on the Hub host, only for site editors, never via share links or site hosts. The renderer must stay safe on UNcleaned docs (live editing), so no raw() of any prop value, ever.
- Local drafts: keyed by user and page, cleared on sign-out, run through cleanDoc on restore. The client-side cleanDoc must not drop asset names it can't verify (the server decides existence).
- W5 uploads: WebP/JPEG by magic bytes only (no SVG, HTML, GIF or PNG); MP4 for background video by magic bytes (ftyp/H.264), ≤ 6 MB, ≤ 20 s, poster required; images ≤ 1.5 MB, width ≤ 1920 read from the header. Server-generated random names matching /^[a-z0-9-]{1,80}$/ (never the client's file name); strip EXIF/GPS. Stored under MB_UPLOADS/site/; served from /uploads/site/ by a dedicated mount that can reach only that folder (normalised path, no ../), with fixed Content-Type, nosniff and immutable cache. All other /uploads stay behind requireRole. 60 an hour per account, a site-wide disk quota, in-use pictures can't be deleted, audited `site.image`, requireSiteEditor plus an x-mb test. Look up only the asset names a page uses (no 5000-name cap). Section backgrounds and focal points go out only through the renderer's `css` channel from validated integers and asset names, never style="" attributes or free text in url().
- W6 theme/CSS: no free CSS from editors. Every theme value is an enum or a validated token (colour /^#[0-9a-f]{6}$/i, numbers in fixed ranges). Generated CSS contains no url() except site asset or FONTS paths, no @import, and no "<" or "</style"; it is a 'self' stylesheet or an inline style allowed only by the sha256 hash of the final text. Fonts only through FONTS, self-hosted, font-src 'self'. Effects (mosaic, scribble) are 'self' script files only, never inline, and respect reduced motion with a pause control. Audited `site.theme`. media-src 'self' when video lands.
- W8 publish/hosts/redirects: publish and restore run cleanDoc again with the current context, refuse pages with [bracket] placeholders, store a version in site_publishes, and are audited (`site.publish`, `site.restore`). Site hosts are an exact allow-list from site_domains; on a site host no cookie is read or set, and /api/*, /app/, /login, /auth/*, /uploads/<non-site>, /site-preview and /js/site/edit.js all 404 (tested). Redirects: from a site path to a site path or https: URL only, never from a query parameter, never a Location built from req.path (`/.//evil.com` → open redirect), loops and chains over 1 hop refused, audited `site.redirects`. Share links: random tokens of 128 bits or more, stored hashed, compared with timingSafeEqual, expiring, revocable, read-only (never ?edit=1). Staging: noindex meta, X-Robots-Tag and robots Disallow. 404 pages never echo the path unescaped. site_domains are for admins with no campus limit only (audited `site.domains`).
- W11 headers/cache/SEO: the site CSP as above, frame-ancestors 'none', with HSTS, nosniff, Referrer-Policy and Permissions-Policy. Never cache a response that varies by user, sets a cookie, or is 401/403. Cache keys use the configured host only, and publish clears the cache. JSON-LD is built as an object and JSON.stringify'd, then "<", ">", "&", U+2028 and U+2029 are escaped as \uXXXX; it holds only public settings fields and never names people unless an editor typed them. Open Graph values are escaped attributes; og:image comes only from site assets on the configured https host. The sitemap lists published, non-deleted pages only. A site-wide rate limiter goes in front of everything.

**Standing rules from the W1 security review (apply to every later step):** public rendering uses an allow-list of
public data only (named guest-safe columns, never `SELECT *`); a strict sanitiser, with rich text only through the
run model and every string escaped; links limited to `https:` or site-relative paths (plus `mailto:`, `tel:` and
`#anchor` as in `cleanLink`); no inline SVG and no uploaded HTML or SVG. Every editing and publishing route sits
behind `requireSiteEditor` and has a test for the `x-mb` header. Publishing is its own audited action
(`site.publish`) and stores a version (`site_publishes`), so it can be rolled back.

1. **Stored XSS.** No HTML is stored. `cleanDoc` on every save and publish; `render.js` escapes every string;
   rich text only through the run model; tests feed XSS payloads into every prop type.
2. **Links.** `cleanLink` allows `https:`, `mailto:`, `tel:`, site paths `/...`, and `#anchor`; refuses
   `javascript:`, `data:`, plain `http:` and protocol-relative `//`.
   External links get `rel="noopener"`.
3. **Embeds.** Video blocks store the provider and id (`/^[\w-]{11}$/` YouTube, digits for Vimeo), never a URL;
   rendered as `youtube-nocookie.com` / `player.vimeo.com` frames, **click to load** (a poster first, so no
   third-party cookie until the guest presses play). Maps: an address with "Get directions" links; an embedded
   map only if D9 says yes, also click to load.
4. **Headers on site hosts:** `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'
   'sha256-<page style hash>'; img-src 'self' https://i.ytimg.com https://i.vimeocdn.com; frame-src
   https://www.youtube-nocookie.com https://player.vimeo.com; form-action 'self'; base-uri 'none';
   object-src 'none'; frame-ancestors 'none'`, plus HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`.
   The CSP is stored with the cached page. Preview on the Hub host keeps `frame-ancestors 'self'`.
5. **Isolation from the Hub:** site hosts expose only the allow-list in §8 (tested: `/api/people`, `/app/`,
   `/login`, `/uploads/<a photo>` all 404 on the site host).
6. **Data exposure:** loaders use guest paths and explicit column lists; tests assert the exact fields; no names
   of group members, no leader contact details unless typed into the website by an editor.
7. **Uploads:** WebP or JPEG only (magic bytes), no SVG, no PNG with transparency tricks needed; ≤ 1.5 MB each;
   width ≤ 1920 read from the file header; random names; served from `/uploads/site/` with fixed `Content-Type`,
   `nosniff`, immutable cache; per-account cap 60 an hour; a site-wide disk quota setting (default 1 GB) with a
   clear message. A picture still used on a page (draft or published) can't be deleted.
8. **Forms and spam** (§10): honeypot, timing token, IP and per-form limits, length caps, generic push words.
9. **Host header and cache poisoning:** only configured hosts are trusted; cache keys and canonicals use them.
10. **Redirects:** editors set them (audited); targets are site paths or `https:` URLs; loops and chains over 1 hop
    refused; no redirect from a query parameter.
11. **Permissions:** `site_editor` granted like `app_editor` (church-wide; campus-limited admins can't grant it;
    audited). `site_domains` and the preview key: admins with no campus limit only.
12. **Audit:** `site.publish`, `site.restore`, `site.theme`, `site.domains`, `site.redirects`, `site.image`
    (upload, delete), `site.page` (create, rename, slug change, delete).
13. **Privacy:** no analytics or cookies on the public site in v1 (D11); the privacy page links from the footer.

## 10. Forms and spam protection

- **"I'm new" connect card block** posts to `/site-api/connect` → the existing handler, with `source = 'website'`.
  Campus: from the page's campus, or the guest picks. Routing "to a team" (D7): a site setting naming one team
  whose leaders also get the inbox notice (staff at the campus keep getting it as today). Push words stay generic.
- **Plan-your-visit block** embeds a Basic form by slug (public audience only). W9 creates a starter "Plan your
  visit" form (campus, which Sunday as a `date` or `choice` of the next service dates, adults, children's ages,
  questions) that staff edit in Forms as today, with "who's told" choosing the team. No new form system.
- **Spam, in layers:** existing honeypot field and IP limits (connect 5 per 10 min per address, /48 × 16; forms'
  per-address and per-form hourly caps); a **timing token**: the page includes a signed timestamp (HMAC with a
  server secret) in each form; posts under 3 s or older than 24 h, or with a bad signature, get the same friendly
  "please try again" (the token is rendered by `site.js` from `/site-api/token` so cached pages don't freeze it);
  field length caps; more than 2 links in a message is held as "Needs a look" (D10). If spam still gets through,
  Cloudflare Turnstile (free, but a new outside service) is the next step, only with the owner's yes.
- Giving block: a button (and optional fund chips) to the Hub's existing `/give` page (D8). Event cards link to
  the event in the member app for sign-up.

## 11. Groups, courses, leadership

- **Groups (W10, D5):** staff tick "Show on the website" on a group and fill in a short blurb, "meets" text, an
  area and a picture (new fields, Hub groups page). The groups block lists only ticked groups, filterable by
  campus; "I'm interested" opens a small form that tells that group's leaders and staff (reuses the connect-card
  path with the group's name as an interest, or a form; developer's choice, tested). Never member names.
- **Courses (W10, D6):** recommended as **events marked "course"** (`events.kind`), so dates, descriptions,
  pictures, sign-ups and payments already work; the courses block lists upcoming public courses.
- **Leadership:** a website-owned block (photo uploaded in the builder, name, role, short bio, order). Not linked
  to People in v1: People photos are private, and a public page shouldn't depend on private records.

## 12. Images

- In the browser: `createImageBitmap` (respecting EXIF orientation) → canvas → two sizes, **800 px and 1920 px**
  wide (never upscaled) → `canvas.toBlob('image/webp', 0.8)`. **Safari may return PNG instead of WebP** from
  `toBlob`; the code checks the blob's type and falls back to JPEG 0.82 (risk R4). Re-encoding drops EXIF, so
  phone photos lose GPS location before they leave the device.
- Upload: `POST /api/site/images?size=1920` then `?size=800&asset=<id>` (raw body, like `/app/images`). Server checks magic
  bytes and dimensions, stores `MB_UPLOADS/site/<random>-800.webp` and `-1920.webp`, writes `site_assets`.
- Use: `<img srcset="…-800 800w, …-1920 1920w" sizes=... width height loading="lazy" alt>`; the first section's
  image is `fetchpriority="high"` and not lazy. Backgrounds use `image-set()` in the page's style block and a
  focal point (`object-position` / `background-position`). Alt text is asked for on upload and on each use;
  decorative images may be marked so.
- An image library panel in the editor: pick, replace, search by name, delete when unused.

## 13. Performance and isolating public traffic

- Targets on a mid-range phone over 4G: LCP < 2.5 s, CLS < 0.1, first load < 120 KB before images
  (HTML + `site.css` + `theme.css` + `site.js` < 10 KB + two font files).
- Most requests are a memory lookup: no database work on a cache hit. Rendering is synchronous and bounded by the
  document limits (§3), so a miss costs a few milliseconds.
- A site-wide limiter per address (e.g. 300 requests a minute, /48 × 8) on site hosts, separate from the Hub's
  limiters; `site_misses` and redirect hit counts are written at most once a minute per path (batched).
- The Hub keeps priority: the site shares the process, so the protections are the cache, the limits and the
  bounded render. At go-live, a free Cloudflare proxy in front of `mbclife.church` (D12) can cache pages at the
  edge and absorb bursts; Steeple's Cloudflare for SaaS does the same for every church.
- Watch: Settings → Checks gets a "Website" line (domains set, last publish, cache size) in W11.

## 14. Moving from Subsplash (redirects)

1. **Inventory** (W12, owner and `website-designer`): Subsplash's `sitemap.xml`, Google Search Console's top
   pages (if the church has it; otherwise set it up now on the current site), and the top links people share
   (bulletins, social bios).
2. **Map** each old path to a new page in **Website → Redirects** (one by one or a CSV paste), including patterns
   Subsplash uses for media and events (e.g. old message pages → `/watch`). Prefix rules (`/media/*` → `/watch`)
   are allowed as a fixed kind, not free regex.
3. **Before the switch:** test every redirect on the test address; lower the DNS TTL a few days before; publish
   the final pages; prepare Render custom domains for `mbclife.church` and `www`.
4. **Switch day:** owner changes DNS; check HTTPS, the home page, service times, forms (send a test card), Give.
   Submit the new sitemap in Search Console.
5. **After:** watch **Website → Missing pages** (`site_misses`) for a few weeks and add redirects for anything
   people still hit. Keep the redirects for at least a year.
6. Check with Subsplash which parts of the current setup depend on the website (app links, giving links, the
   Subsplash app's "website" tabs) before cancelling (`subsplash-cutover.md` covers check-in only).

## 15. Phased pull requests

Each PR is small, passes `npm test`, updates its docs, and lands behind the Edit the website switch, so members
see nothing until a site host is configured. Hours are agent-assisted.

| PR | What | Owner can see when it lands | Hours |
|---|---|---|---|
| **W1** | `users.site_editor` (M-a), `requireSiteEditor`, grant rules and audit like Edit the app, Settings → Accounts switch, empty **Website** page and menu item | The new switch; a Website page for those who have it | 5–7 |
| **W2** | M-b; `registry.js` (types, 6 basic blocks: heading, text, image placeholder, button, divider, columns), `escape.js`, `render.js`, `site.css` with a default theme; pages API (list, create from template, rename, soft delete, draft get/put with rev); `/site-preview/<slug>` for editors; starter pages from design.md | A list of starter pages; open any of them as a real web page (phone or laptop browser) | 18–24 |
| **W3** | Editor shell: frame canvas, selection, side panel from the registry, add/duplicate/delete, Move up/down and keyboard moves, undo/redo, autosave with 409 and local copy, phone/laptop switch | **Build pages by clicking**: add sections and blocks, change words in the panel, undo, see it on phone and laptop | 22–28 |
| **W4** | Pointer drag for sections and blocks (within, between sections, into columns), insertion "+" points, in-place text and the rich-text model, live-region announcements | **True drag and drop and typing on the page. First hands-on try (about 61–81 h in).** | 16–22 |
| **W5** | Images: browser resize, upload API, library, image and gallery blocks, section backgrounds with overlay and focal point | Your own photos, backgrounds with overlays | 12–16 |
| **W6** | Theme panel: presets, colour schemes per section, fonts (after D4), buttons, spacing; section variants from design.md; contrast guard | Make it look like *your* church; switch themes and see the whole site change | 18–24 |
| **W7** | Hub-fed blocks part 1: service times, address and map, latest message, message archive and the Watch page, watch live (`/site-api/live`), events (3–6); `data.js` | The site shows real service times, messages and events | 16–20 |
| **W8** | Publish, discard, version history (`site_publishes`), header and footer and menu editor, host switch and `siteApp`, `site_domains` admin endpoint, share links, staging host with noindex, 404 page, M-c | **The test site at its own address** (or a share link) to show leadership | 16–20 |
| **W9** | Connect card block (M-d, team routing), plan-your-visit form block and starter form, timing token, give block | Guests can send "I'm new" and plan a visit; cards arrive in the Hub marked "website" | 12–16 |
| **W10** | Groups web fields and block, courses as events and block (M-e), leadership block | Groups, courses and leaders on the site | 14–18 |
| **W11** | Render cache, ETag, site CSP and headers, site-wide limiter, sitemap, robots, JSON-LD, Open Graph, Checks line; speed and accessibility pass with `website-designer` and `accessibility-specialist` | Faster pages; good sharing previews | 12–16 |
| **W12** | Redirects UI and CSV paste, prefix rules, Missing pages list, Subsplash inventory checklist and go-live runbook (`devops-engineer`) | Old Subsplash addresses mapped and tested on the test site | 8–12 |
| **W13** | Security review fixes, QA regression and phone/laptop runs, release checklist, staff guide (`training-writer`) | Ready to decide on going live | 8–12 |
| | **Total** | | **177–235** |

The total is a little above the research's 150–210 because it includes the Hub-side groups and courses fields
(W10) and the test address and share links (W8). Steeple extras (Cloudflare for SaaS hostnames, per-church
asset folders, self-service domain connection, a theme gallery) are about 100–150 more and wait for the
multi-church work.

Order notes: W5 and W6 may swap; W7 can start after W3 (it only needs the renderer and registry) and run in
parallel with W4 to W6 on a separate branch; W9 to W11 need W8.

## 16. Tests to add

- **Registry (unit):** `cleanDoc` drops unknown types/props/styles, enforces limits, refuses bad ids, colours,
  variants, schemes, campus ids, asset names and form slugs; `cleanLink` table of good and bad links (incl.
  `JaVaScRiPt:`, `//evil`, `data:`, whitespace tricks); rich-text model round trip; `publishWarnings`.
- **Renderer (unit):** an XSS payload in every prop kind renders inert; JSON-LD can't close its script; edit
  attributes appear only with `opts.edit`; the same doc renders the same HTML in Node as in the editor (snapshot).
- **API:** every `/api/site/*` route 403 without the switch (volunteer, leader, staff), allowed with it and for
  admins; campus-limited admin can't grant the switch or set domains; draft rev conflict 409; publish copies
  drafts, writes a publish row and audits; discard; restore; soft delete and the home page can't be deleted;
  reserved slugs (`api`, `site-api`, `site-preview`, `uploads`, `site`, `robots.txt`, `sitemap.xml`, `app`,
  `login`) refused; slug uniqueness.
- **Host routing:** with `site_domains` set, the site host serves published pages only (a draft never shows);
  Hub paths 404 on the site host; the Hub host is unchanged (existing tests keep passing); unknown hosts are the
  Hub; a forged Host doesn't change canonicals or cache keys; preview needs an editor or a valid, unexpired,
  untampered share link; noindex on preview and staging; `www.` forms.
- **Hub data:** member-only events and unpublished or hidden media never appear even with a cookie present; events
  capped; groups only when listed, with no member names; times follow series start and end dates using an
  injected `now`.
- **Forms:** connect card from the site records `source = 'website'` and notifies the team's leaders with generic
  push words; honeypot; timing token too fast, too old, forged; IP limits; plan-your-visit through forms.
- **Images:** SVG, PNG-as-WebP, over 1.5 MB, over 1920 px refused; hourly cap; quota; delete refused while used.
- **Redirects and misses:** 301 works; loops refused; `https:` only; misses capped at 500 rows.
- **Cache:** publish clears; ETag gives 304; Hub-fed pages expire (clock injected).
- **UI smoke (`npm run test:ui`):** open the editor, add a section, drag a block between sections, undo, switch to
  phone, publish, see it on the preview host; keyboard-only move; at desktop and iPhone widths.

## 17. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| R1 Editor quality is the whole bet: if it feels clumsy, the owner won't move the real site | High | Get it in the owner's hands at W4; one round of fixes from that try before W7; keep the block count small and polished |
| R2 A new public surface on the Hub's server | High | Host allow-list, no cookies, strict CSP, cache, limits, security reviews at W2/W8/W9/W11 |
| R3 Public traffic slows the Hub (one process) | Medium | Cache hits avoid the database; bounded render; per-site limiter; Cloudflare in front at go-live |
| R4 Safari's canvas may not encode WebP | Low | Detect and fall back to JPEG; server accepts both |
| R5 `contenteditable` quirks (iPad, paste, IME) | Medium | Plain-text paste, model as truth, allow-list walker, Playwright tests on WebKit |
| R6 Disk fills with images | Low | Quota setting, per-hour cap, delete unused, sizes capped |
| R7 DNS for `mbclife.church` is controlled by Subsplash | Medium | Previews and share links work without DNS; confirm early (D3) |
| R8 Scope creep toward a full CMS (blog, store, custom code) | Medium | v1 scope above; new block types go through design.md and the product manager |
| R9 Master roadmap lists "a website builder" under Avoid | Low | `product-manager` updates the roadmap to the owner's 29 Nov approval |
| R10 Migration numbering across held branches | Low | `database-engineer` assigns numbers; all migrations additive |
| R11 Losing search ranking at the switch | Medium | Redirect table, missing-pages log, Search Console, keep redirects a year |

Rollback: every migration is additive; the site turns off by clearing `site_domains` (the Hub never depended on it).

## 18. Open questions for the design side (`website-designer`, in design.md)

- Q1 Confirm the v1 block list, their names, props and style options per block (the `BLOCKS` slots above).
- Q2 Editing on a phone: read-only in v1, or a simplified editor (text and photos only)?
- Q3 The font list (10 to 12 OFL families) and the theme presets with values for every token in §6.
- Q4 Section variants per kind of section, and which allow a background image.
- Q5 The five colour-scheme names and roles (or a different count).
- Q6 Header and footer variants; the phone menu pattern; the always-visible "Plan your visit" button.
- Q7 Starter pages and sections, and the "Find a campus" → campus page pattern.
- Q8 Guard-rail numbers: minimum text size, overlay limits, heading length.
- Q9 Which schema.org shape for service times (`Event` series vs `openingHours`).

## 19. Owner decisions

| # | Decision | Recommendation |
|---|---|---|
| D1 | Approve this plan (a public site served by the same Hub server, by host name) | Yes |
| D2 | New **Edit the website** switch (a permission change), same rules as Edit the app; whoever has it can also publish | Yes; one switch in v1 |
| D3 | Test address: a subdomain such as `new.mbclife.church` (needs DNS access) or preview links only. Who controls the domain's DNS today? | Subdomain if DNS is at your registrar |
| D4 | Fonts: a curated list of free, open-licence fonts stored on our server (no Google Fonts) | Yes |
| D5 | Groups on the website: add "show on website" and public fields to groups; show leader first names or not | Yes; no leader names in v1 |
| D6 | Courses: treat as events marked "course" (recommended) or a new courses area | Events marked "course" |
| D7 | "I'm new" cards from the website: which team's leaders hear about them (staff still do) | Your Guest/Connect team |
| D8 | Giving on the website: a button to the existing Give page in v1 (an embedded form later) | Button |
| D9 | Maps: address and "Get directions" only, or also an embedded Google map (click to load) | Directions only in v1 |
| D10 | Spam: honeypot, timing and limits first; Cloudflare Turnstile (free, new outside service) only if needed | Yes |
| D11 | Visitor statistics: none in v1, or simple counts kept on our own server (no cookies) | Simple counts, later |
| D12 | At go-live: a free Cloudflare account in front of `mbclife.church` | Decide at go-live |
| D13 | Render: confirm the plan allows the extra custom domains and the disk has room for images (1 GB quota) | Check with `devops-engineer` |
| D14 | Go-live timing against Subsplash's contract (Aug 2027), and whether the Subsplash app also leaves then | Plan the switch for spring 2027, outside Easter |

### Decisions recorded by the owner (29 November 2026)

These answer or refine the table above. Where one changes the plan, the change is noted; the step that builds it is in brackets.

1. **Hosting (D1): the public site runs on the Hub server**, by host name, using the host switch in §8. No separate
   host, no second deploy. [W8]
2. **Who can edit (D2): a separate "Edit the website" account switch** (`users.site_editor`) decides who can edit the
   site. Modelled on `app_editor`: admins grant it, church-wide (a campus-limited admin can't give or take it),
   audited, and admins who cover every campus always have it. **29 Nov: campus-limited admins need the switch** too (the owner's decision on the review's M1); only an unrestricted admin can grant it. Whoever has it can also publish. **Built in W1** (migration, `requireSiteEditor`,
   Settings → Accounts switch, Website page and menu item). Domains and the preview key stay admin-only, no campus limit (W8).
   **29 Nov: anyone with the switch edits every page**, campus pages and shared pages alike: there is no per-campus limit for editors.
3. **Fonts (D4): self-hosted free (SIL OFL) fonts only for now.** The font source may change later, so everything that
   names a font family or its files goes through one module (`FONTS` in `public/js/site/registry.js`, plus the one
   function that builds `@font-face` and preloads). No font host appears anywhere else in code, CSS or the CSP. [W6]
4. **First-version effects:** the **photo mosaic hero** and the **circle scribble** are in v1 for the Meadowbrook test
   site. This moves them out of design.md's "Signature pack (v1.1)" (design.md question 6) into v1. Both follow the
   motion rules in design.md section 9 (reduced motion shows the final state, a pause control, at most two moving things
   a page). Not part of W1; they belong with the theme and variants work. [W6]
5. **Background video: MP4 upload only.** No YouTube, Vimeo or other link as a hero background. Limits stay as in
   design.md (H.264, ≤ 20 s, ≤ 6 MB laptop, poster required, one playing per page). **This needs something the plan
   doesn't have yet:** §9 item 7 and §12 allow only WebP and JPEG uploads, so W5 or W6 adds an MP4 upload route (magic-byte
   check, size cap, random name, the same hourly cap and disk quota) and the site CSP gains `media-src 'self'`.
   The video *block* (YouTube and Vimeo, click to load) is separate and unchanged.
6. **Plan your visit: a guest's form is sent to the First Impressions team scheduled for the service they chose.** If
   the guest gives a date, only that day's scheduled team is told. It is sent as a **chat notification: a message in the
   team's existing team chat**, so the team can follow up together (they use chat a lot on Sunday mornings). If no one is
   scheduled, it falls back to the whole team, and to admins when there is no team. This replaces the single "who's told"
   user of Basic forms (`forms.notify_user_id`) for this form, and changes §10: W9 needs a "notify the scheduled team in their
   chat" path (look up who is scheduled for the chosen service and date, post to the team's `chats` row, push with generic
   words, no guest details in the push). Built in W9, not before.
7. **Domain (D3):** `mbclife.church` is **not controlled by Subsplash**; it is shared with **Google Workspace**. Any DNS
   change for the test subdomain or the later switch must **keep the MX, SPF and DKIM records** (and any other TXT/CNAME
   records Google uses) so church email keeps working. Edit only the website records (the web A/AAAA/CNAME records
   for the host being moved), never replace the whole zone. This makes R7 a low risk, and the go-live runbook (W12) starts with an export of
   the current DNS records and a mail test before and after. [W8, W12]

### W2 as built (29 November 2026): choices made where the plan was silent

Built: migration 48 (`site_pages`, `site_publishes`, `site_assets`), `public/js/escape.js`, `public/js/site/registry.js`
and `render.js`, `public/site/site.css`, the pages API in `server/routes/website.js`, the draft preview in
`server/site/preview.js`, and a Website page that lists pages. Choices (each the simplest safe option; change any
of them by telling the next step):

- **Migration number.** W1 is 47 (after group types, 46); W2's tables are 48. The held Mux PR #163 is also
  written as 48, so whichever of the two merges second renumbers to 49 (additive either way).
- **Blocks in W2:** heading, text, picture placeholder, button, divider, columns (as the plan says). A picture
  block renders a calm placeholder box until the image step (W5); a page can only name a picture that has a
  `site_assets` row, and nothing creates one yet.
- **Section layouts in W2:** three (`stack`, `centered`, `hero`) and five colour schemes (`light`, `alt`, `dark`,
  `brand`, `accent`). W6 brings the full variant list from design.md. The default theme uses a system font
  stack; fonts arrive with `FONTS` in W6 (owner decision 3).
- **Starter pages** use only those blocks, so the "live" parts (service times, message, form, give link) are
  `[square bracket]` placeholders. `publishWarnings` flags any bracket still left, and W8 should refuse to
  publish a page that has one. The beliefs page is a single placeholder: nothing doctrinal is written.
- **Headings:** the editor never picks a level. The first heading on a page is the H1, the first in each later
  section is H2, the rest H3, so levels never skip.
- **Preview.** `/site-preview/<address>` is on the Hub host, for the website team only (no share links until W8),
  runs no scripts, and its CSP allows only this site's stylesheet and pictures. Links to the site's own pages stay
  inside the preview.
- **Deleted pages keep their address** (a new page can't take it until the old one is restored or its address
  changed). At most 60 live pages and 200 rows in all.
- **"Create the starter pages"** is one button that makes every missing starter page (and one page per campus when
  there are two or more). A page the church deleted is not quietly made again.
- **Saving.** The server answers a save with the cleaned document, so the editor always shows what was kept.
  Saves are not audited one by one (autosave would flood the log); page create, rename, address change, delete,
  restore and the starter set are. Publishing will be its own audited action, `site.publish`, with a stored
  version in `site_publishes` so it can be rolled back (W8).
- **The service worker cache for kids' check-in** now lists `/js/escape.js` (it is imported by `lib.js`) and its
  cache name moved to v6, so offline check-in keeps starting.

### W3 as built (29 November 2026): choices made where the plan was silent

Built: the page editor (`#/website/<id>`), `public/js/website/*`, `public/js/site/ops.js`, `richtext.js`, `edit.js`, the
canvas CSS `public/site/edit.css`, and `?edit=1` on the draft preview. The pieces the owner can try: pick a section or block,
change it in the panel, add and remove sections and blocks, move them with buttons or the keyboard, undo and redo, switch
between Laptop and Phone, and see it save by itself. Choices:

- **Canvas.** The frame is sandboxed without same-origin (see the W3 rule). Because a sandboxed frame can't load modules or
  read the Hub, the editor draws the page itself with the shared renderer and sends the frame its HTML; the frame only
  outlines the selection and reports clicks and keys. Laptop view is a 1100 px page scaled to fit; Phone is a 390 px frame.
- **Sections to add.** Seven ready-made ones (`SECTION_TEMPLATES`), listed with a sentence each. Thumbnails drawn in the
  site's theme (design.md 5.3) wait for the theme step (W6), when there are real variants to show. Their wording is plain,
  with `[brackets]` where the church must write its own.
- **Text in the panel.** The Text block is a text box with a tiny markup (bullets, numbers, small headings, bold, italic,
  links). The on-page rich-text toolbar is W4.
- **Links** are checked when the person finishes typing (so half an address isn't wiped); an address the site can't use is
  refused with a message, and `cleanDoc` filters again on save.
- **Adding blocks and sections** is by buttons in the panel and a bar button (the "+" points between sections and drag are W4).
  New sections go after the selected one.
- **Keyboard.** Alt+↑/↓ move, Ctrl+D duplicate, Delete remove, Esc selects the parent, Tab and Shift+Tab step through the
  page in the canvas (past the last item it moves focus to the panel), Ctrl+Z / Ctrl+Shift+Z undo and redo, and results are
  spoken through a polite live region. Shortcuts are ignored while typing in a field.
- **Removing** has no confirm dialog (an Undo toast instead, as design.md 5.2 says).
- **Phones.** Below 700 px the Website page offers the list and Preview but not the editor (design Q2: read-only in v1).
- **Left list** (the page's sections and blocks) is shown on wide screens and can be toggled; the Hub's own sidebar takes room.
- **Not in W3:** publishing and Preview-as-visitors with share links (W8), pictures (W5), site-wide styles (W6).

### Notes for W6 from the art director's review of the starter pages and canvas (record only; not built in W3)

The theme and variants step should settle these before anything is shown as the church's site:
- Cap running text at about 65 characters a line.
- A main button beside a text link (not two equal pills stacked).
- Varied section layouts, not the same width, padding and card shape all the way down.
- A clearer heading scale (the jump between a section title and a card title is too small today).
- Each answer close to its question (the Plan your visit questions run together).
- Header and footer built before the site is shown to anyone.
- The church's real photos in place of the empty picture boxes.
- Don't repeat "Plan your visit" three or four times on Home; one main next step per screen.

### W3 art-director fixes (29 November 2026)

The Hub's sidebar steps aside on `#/website/<id>` (laptop widths) and the page sits straight on the background, never
scaled below 0.6 (where there isn't room, the editor shows the Phone view instead and the Laptop button says why); outlines and name tags are sized for the scale (the editor sends it to the
frame); a section is named by its kind and first heading everywhere; the picker has a sketch per layout under design 5.3's
headings; the page list is in menu order with Home first; starter copy says what a page is rather than selling it
(and nothing church-specific: `{church}` and `[brackets]` only).

### W3 polish (29 November 2026)

Where a readable laptop-width page doesn't fit (under about 660 px of room: a tablet, or a narrow window with the list open)
the editor opens the Phone view and the Laptop button explains why; it returns to Laptop when there is room. Only sections
carry a name tag on the canvas (the panel names a selected block). The picker lets a lone card span the row and draws the
Next step sketch as a dark band. Undo selects what it restores. "Watch online" is no longer both the heading and the button
in the starter Home page. The save state is plain text with an icon. The pages-list intro says "use a laptop or tablet to
change a page" below 700 px, where Edit is hidden. Section rows in the list show just the first heading.

## Steps

| # | Step | Agent | Read-only? | Depends on |
|---|---|---|---|---|
| 1 | Approve this plan; answer D2–D4 first | owner | — | — |
| 2 | Design spec (block list, variants, tokens, presets, starter content); answer Q1–Q9 | website-designer (+ training-writer for text) | No (docs) | in parallel |
| 3 | Review the design spec against this plan's slots | chief-architect | Yes | 2 |
| 4 | Migration numbering and review of M-a/M-b | database-engineer | Yes | 1 |
| 5 | W1 switch | senior-developer | No | 1, 4 |
| 6 | Review W1 (permission change) | security-specialist | Yes | 5 |
| 7 | W2 registry, renderer, preview | senior-developer | No | 3, 5 |
| 8 | W3, W4 editor and drag | senior-developer (+ ui-ux-specialist for the editor look) | No | 7 |
| 9 | Owner's first hands-on try; feedback | owner (+ church-operations, accessibility-specialist reviews, in parallel, read-only) | Yes | 8 |
| 10 | W5, W6 images and theme | senior-developer + website-designer (theme files) | No | 9 |
| 11 | W7 Hub-fed blocks (may start after W3 on its own branch) | senior-developer | No | 7 |
| 12 | W8 publish and hosts; DNS steps for the test address | senior-developer + devops-engineer | No | 10, 11, D3 |
| 13 | Security review of W2/W8 surface | security-specialist | Yes | 12 |
| 14 | W9–W11 forms, groups/courses, cache/SEO | senior-developer | No | 12, D5–D10 |
| 15 | W12 redirects and go-live runbook | senior-developer + devops-engineer + website-designer | No | 14 |
| 16 | W13 QA regression, security pass, staff guide | qa-engineer, security-specialist, training-writer | Partly | 15 |
| 17 | Final review against this plan | chief-architect | Yes | 16 |
| 18 | Roadmap update (website builder approved) | product-manager | No (docs) | 1 |

Each PR updates `docs/features.md`, `docs/api.md`, `docs/database.md` (when it adds a migration),
`docs/permissions.md` (W1), `docs/security.md` (W8, W9, W11) and `docs/architecture.md` (W2, W8: the site,
`server/site/`, the host switch). W8 onward uses the [release checklist](../../release-checklist.md).

## Owner approvals needed

This plan (architecture: the public site on the Hub's server, by host name) · the Edit the website switch
(permission change) · fonts (D4) · a DNS change for a test subdomain (D3) and, later, the live domain switch ·
any new outside service (Turnstile, Cloudflare, an embedded map) · any Render plan or disk increase.
