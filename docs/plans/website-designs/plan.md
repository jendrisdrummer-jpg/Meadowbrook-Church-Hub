# Plan: genuinely different website designs, and a church brand palette

Status: **proposal for the owner** (chief-architect, 2 December 2026). Nothing here is built.
Cut from `milestone-1` at `9ff7fae` (R8 merged, not deployed).

Inputs: the website-designer's concepts (Harbor, Paper, Marquee, Mosaic, Quiet, Split; Cinema and Atlas in progress) with
their block-variant matrix and palette proposal; [rework.md](../website/rework.md) (R1 to R21);
[design.md](../website/design.md) section 4 (colour guard-rails); `public/js/site/theme.js`, `registry.js`, `render.js`,
`chrome.js`; `server/site/theme.js`, `server/routes/site-theme.js`, `server/routes/setup.js` (`/settings`);
`public/js/app.js` and `public/js/member/main.js` (`applyTheme`); [architecture.md](../../architecture.md#multi-church-saas-readiness).

---

## In plain words (for the owner)

1. **A theme becomes a real design, not a paint job.** Each theme brings its own header, footer and its own layout for
   each kind of section (welcome, service times, about, ministries, events, latest message, giving, contact). Harbor's
   welcome is a big photo with a glass "This Sunday" card; Paper's is a newspaper front page; Quiet's is a calm letter.
2. **Your words and photos never move.** A theme only changes how a section is *drawn*. The page itself is not rewritten,
   so you can switch from Harbor to Paper and back and get exactly what you had.
3. **Nothing is ever hidden without telling you.** If a layout has no place for something (a second photo, an extra
   button), it is shown in a plain row under that section, and the editor says so.
4. **Every theme comes with its own colours, or uses yours.** Each theme has two or more colour sets of its own. One
   switch, "Use my church colours", applies your church's palette instead, always adjusted so words stay readable.
5. **Your church palette lives in Settings → Church.** Primary (today's brand colour), secondary, accent, a dark and a
   light. Only primary is needed; the rest fill in by themselves. The Hub and the app keep using primary exactly as
   today, so nobody sees a change until you add more colours.
6. **The seven R8 themes become one theme, "Classic",** with seven colour-and-font styles. It is also the plain layout
   any section can fall back to.
7. **About 14 small pull requests**, each one usable on its own: the palette, the engine, the editor, then one PR per
   theme. No new database tables, no new dependencies, nothing paid.

---

## 1. Goal and scope

**Goal.** Eight themes (Harbor, Paper, Marquee, Mosaic, Quiet, Split, Cinema, Atlas) plus Classic, each with its own
header, footer, per-kind section layouts and default palettes; a church brand palette with five roles shared by the
website, Hub and member app; switching themes never changes or loses content.

**In scope**
- Theme catalogue as product data (`public/js/site/themes/`), one stylesheet per theme.
- A section *kind* and block *slot* content contract, read at render time.
- The brand palette in `settings`, the contrast engine that maps palette roles onto theme slots.
- Theme gallery and a simplified Theme tab in the editor.
- Folding R8 into Classic.

**Out of scope** (later, or other plans)
- Templates (whole starter sites with page lists) stay R15; they become "a theme plus a page list" (section 8).
- Live Hub blocks (times, events, messages) are R10; themes *style* them, they don't build them.
- Mixing one theme's layout into another theme's page. Per-page themes (already declined, rework decision 9).
- Analysing photo pixels for contrast (no image decoder on the server; see 6.3).
- Using secondary or accent in the Hub's own screens (decision 7).
- Multi-tenancy (only kept open, section 7).

## 2. What exists and is reused (nothing rebuilt)

| Piece | Where | Reused as |
|---|---|---|
| Sections already carry a kind: `section.template` (`hero`, `times`, `welcome`, `watch`, `giving`, `cta`, …), allow-listed in `cleanDoc` | `registry.js` (`cleanDoc`, starter pages) | **The kind** a theme picks a layout for. Meadowbrook's ten starter pages already have it |
| `slot` per block, planned in rework 6.9 | rework.md 6.9 | The content contract (section 3.3) |
| Five colour schemes per page (`scheme-light/alt/dark/brand/accent`, `--c-*` tokens) | `site.css`, `theme.js` `derive()` | Kept as the scheme names; the engine fills them from palette roles |
| `derive()`, `shade()`, `checkSchemes()`, `contrast.js` | `theme.js`, `public/js/contrast.js` | Generalised into the palette engine (section 4.3), same nudge rule |
| Twelve OFL fonts, `@font-face` written by `themeCss()` | `public/site/fonts/`, `theme.js` | All six concepts use only these |
| `/site/theme.css` (signed, generated, `style-src 'self'`) | `server/site/preview.js` | Still the per-church token file |
| `site_theme` setting (`rev`, `active`, `mine`), 409 on stale `rev`, `tidyLook` | `server/site/theme.js`, `site-theme.js` | Same key, shape v2 (section 3.1) |
| Header and footer renderer, native `<details>` Menu (no script) | `chrome.js` | Gains the theme header and footer variants |
| `settings.brand_color` and its Settings → Church check (`brandWarnings`, `suggestShade`) | `setup.js`, `pages/settings.js` | **Stays the primary colour.** Nothing that reads it changes |
| `applyTheme` (Hub and member app) | `app.js`, `member/main.js` | Unchanged (primary only) |
| Planned first-party `public/site/site.js` | plan.md "Live bits" | Progressive enhancement for menus, tabs and ticker (decision 5) |
| Planned R9 effects (marquee band, mosaic hero, duotone, grain) | rework.md R9 | Absorbed into the themes that use them |

## 3. Data model

No database migration is needed: everything new is a value in `settings` (JSON) or an allow-listed field in the page
document (JSON). Section 9 lists the one place where a migration could appear, and its number rule.

### 3.1 A theme, and the church's choice of it

**Theme definition** (product data, in code, identical for every church):

```js
// public/js/site/themes/harbor.js  (pure data; no DOM, no clock, no church values)
export default {
  id: 'harbor', name: 'Harbor', tagline: 'A warm, confident welcome with a photo behind it.',
  suits: 'Growing, multi-campus, family churches',
  fonts: { head: 'manrope', body: 'dm-sans' },
  palettes: {                                    // two or more; same five roles as the church palette
    warm:  { label: 'Clay and amber', primary: '#…', secondary: '#…', accent: '#…', dark: '#…', light: '#…' },
    ocean: { label: 'Ocean and amber', … },
  },
  slots: {                                       // which palette role fills which slot, per scheme (section 4.3)
    light:  { bg: 'light', text: 'dark', heading: 'dark', link: 'primary', button: 'accent', deco: 'primary' },
    dark:   { bg: 'dark', text: 'light', button: 'accent', … },
    brand:  { bg: 'accent', … },                 // Harbor's amber give band
    …
  },
  header: 'overlay', footer: 'columns-dark',     // ids in the theme's own CSS
  kinds: {                                       // the layout this theme draws for each section kind
    hero: 'photo-glass', times: 'glass-card', welcome: 'zigzag', beliefs: 'three-col',
    ministries: 'photo-band-rail', events: 'date-rows', watch: 'poster-thumbs', giving: 'band',
    contact: 'columns', cta: 'band', /* unknown kinds → 'plain' */
  },
  blocks: { times: 'glass', events: 'date-rows', media: 'poster' }, // default style of live blocks set to "Theme's choice"
  shape: { radius: 'soft', button: 'pill' }, photo: { radius: 16, treatment: 'none', scrim: 'gradient' },
  motion: 'calm',
  css: '/site/themes/harbor.css',
};
```

The registry `public/js/site/themes/index.js` lists them (`THEMES`, `THEME_ORDER`) and is imported by the renderer,
the server and the editor, like `registry.js` today.

**The church's choice** stays one document in `settings` under `site_theme`, shape **v2**:

```js
{ v: 2, rev,
  active: {
    theme: 'harbor',                 // an id in THEMES; unknown → 'classic'
    colours: 'theme',                // 'theme' | 'church'
    palette: 'warm',                 // which of the theme's palettes when colours = 'theme'
    style: null,                     // Classic only: one of the seven R8 styles (section 5)
    fonts: null,                     // null = the theme's pair; or { head, body } from FONT_PAIRS
    size: 'standard', motion: 'calm' // kept from R8 (accessibility and comfort)
  },
  mine_id, mine: [{ id, name, look }] }  // "My themes" kept: a saved combination of the above
```

- `tidyLook` becomes `tidyChoice`: anything stored is re-read through it, so a bad or old value falls back to the theme's
  own values. A **v1 look** (R8: `preset`, `brand`, `accent2`, shape, buttons, header, footer…) is read as
  `{ theme: 'classic', style: <preset>, colours: brand ? 'church' : 'theme', … }`; its knob values are kept under the
  Classic theme (section 5). Nothing is written until the next save. R8 is not deployed, so only test and demo data
  carry v1.
- **Removed knobs** (per-theme identity, not per-church choices): shape, button style, density, header, footer,
  footer tone, caps, scale. They stay as choices *inside Classic only*.
- **Header and footer** are part of the theme. Each theme declares **one** header and **one** footer, each with a
  phone form (section 6.4). They are drawn by `chrome.js` from the theme's id; the content (name, logo, menu, contact,
  social, app links, "Powered by Steeple") still comes from `site_settings` (R7) and the R2 menu.

### 3.2 How a theme selects a layout per section

At render time, for each section:

```
kind = section.template (if a known kind)          // set by the starter pages and the Sections gallery
if kind and section.layout !== 'plain'  → draw THEMES[active].kinds[kind] (or 'plain' if the theme has none)
else                                    → draw today's generic layout: section.variant (stack | centered | hero),
                                          section.scheme, space, width, bg, styled by the theme's "plain" skin
```

- **One new optional section field, `layout`**: absent = follow the theme; `'plain'` = "Use a plain layout here"
  (the escape hatch). Allow-listed in `cleanDoc`; the page document stays `v: 1` (an older reader simply ignores it).
- **Themed sections ignore the stored `variant`, `scheme` and `space`** but keep them, so "Use a plain layout" and
  switching to Classic bring the church's own choices back. Width and background photo are read by variants that
  use them.
- **Every theme has a "plain" skin** for sections without a kind (a church's own "Heading and text"), so a whole page
  looks like one design: Paper rules and serif, Mosaic rounded tiles, Marquee type scale, and so on.
- **v1: one layout per kind per theme**, no cross-theme mixing (decision 4). It keeps each theme coherent, keeps CSS
  per theme, and keeps the Style popover small ("Layout: Harbor's welcome · Use a plain layout instead").
- **Live blocks** (R10) get a style `auto` = "Theme's choice" (the default for new blocks); a church that picked
  "table" keeps the table in every theme.

### 3.3 The content contract (why content survives any switch)

Each kind declares the slots its content may fill; each variant declares what it **shows**, what it **needs** and how
it **degrades**. Kinds and slots live in `registry.js` (`KINDS`), next to `BLOCKS`:

| Kind | Slots (block type) | Live data (R10) |
|---|---|---|
| `hero` | `eyebrow`, `headline` (heading), `lead` (text), `cta` ×2 (button), `photo` (image, or section background), `photos` (gallery) | next service line |
| `times` | `headline`, `lead`, `cta`, `note` (text) | service times block |
| `welcome` / `about` | `headline`, `lead`, `body` (text), `photo`, `quote` (quote, R9/R14), `cta` | |
| `beliefs` | `headline`, `items` (accordion or columns) | |
| `ministries` / `next-steps` | `headline`, `lead`, `items` (columns of image + heading + text + button, or card blocks) | groups (R14) |
| `events` | `headline`, `cta` | events block |
| `watch` | `headline`, `lead`, `cta` | latest message block |
| `giving` | `headline`, `lead`, `cta`, `photo` | giving block (R14) |
| `contact`, `cta`, `kids`, `plan-your-visit`, `find-us`, `leadership`, `groups` | same pattern | as listed in rework 4.3 |

Rules:
1. **The renderer never edits the document.** A variant receives the section's blocks grouped by slot and draws them.
   Switching theme is a change to `site_theme` only; no page's `draft_rev` moves. Switching back is exact by construction.
2. **Blocks without a slot** (the church added them) are matched by type in order: first heading → `headline`, first
   text → `lead`, buttons → `cta`, first image → `photo`. Matching is computed, never written back.
3. **Anything the variant can't show is drawn after it, never dropped**: an "extras" row in the theme's plain skin,
   in document order. The editor marks those blocks with a quiet tag, "Shown below this layout in Harbor", and the
   Overview lists them as a note (not a publish blocker).
4. **Missing optional content degrades by design**: no photo → each variant's type-led fallback (rework 6.7 A); one
   photo where Marquee wants two stickers → one sticker; no second button → none; no pull quote → Paper drops the
   column rule. Each variant documents its fallback in its theme file, and a test renders every variant with empty
   slots (section 10).
5. **Required content** (a headline) missing → the variant draws the plain layout and the editor says why.

The heavier "Rebuild my pages in the new template" flow with a Parked tray (rework 6.9 option 2) stays with R15
templates; it is not needed to switch themes.

### 3.4 Theme palettes versus "Use my church colours"

- Each theme ships **two or more palettes** in the same five roles as the church palette (primary, secondary, accent,
  dark, light). Theme palettes are tuned by the website-designer and checked by the tests.
- `colours: 'theme'` uses `theme.palettes[palette]`; `colours: 'church'` uses the church's filled palette (4.2).
  **Same engine, same slot map**: a theme declares slots, never raw colours, so either palette goes through one path.
- A theme may mark slots **fixed** where its identity depends on them (Marquee's near-black page; Paper's cream). Fixed
  slots keep the theme's neutral even with church colours; the Theme screen says "Marquee keeps its black page."
- **No website-only custom palette in v1** (decision 2). R8's per-site `brand` override goes away; a church that wants
  different colours on the site picks a theme palette.

## 4. The brand palette

### 4.1 Storage (no church-specific values in code)

- **Primary stays `settings.brand_color`.** It already feeds the Hub, the member app, push and email colour
  (`notify.js`), the web app manifest `theme_color` (`server/index.js`) and the site. Keeping it as the single source of
  primary means none of those readers changes.
- **New key `brand_palette`**: `{ v: 1, secondary: '', accent: '', dark: '', light: '' }`. `''` means "work it out from
  primary". Added to the `SETTINGS` allow-list in `server/routes/setup.js` with its own validator (each value `''` or
  `#rrggbb`, unknown keys refused), so it rides on `PATCH /settings` (admin, all campuses: `requireRole('admin')`,
  `requireAllCampuses`) and is audited by `settings.update`. Readable by `GET /settings` as today.
- Default in code is the empty object; **no colours in code** except the existing neutral fallback primary
  (`#135fd1`), which is product default, not a church value.

### 4.2 Migration from `brand_color`: none needed, no visible change

- No data migration and no schema migration: a church without `brand_palette` gets every role derived from
  `brand_color` at read time. Hub and member app read only `brand_color`, so they cannot change.
- The website only changes when a church picks a new theme or turns on "Use my church colours".
- R8's website `accent2` (second colour) is undeployed; a v1 look's `accent2` is kept inside Classic as its decoration
  colour. It is **not** copied into `brand_palette` (a site editor's choice must not silently change church-wide settings).
- Fill rules (pure, deterministic, one shared module `public/js/palette.js`, used by server and browser):
  - **secondary**: primary's hue rotated 30° (analogous), saturation kept, lightness clamped to 0.30 to 0.55.
  - **accent**: the secondary if given; else primary's hue rotated 180°, saturation at least 0.6, lightness 0.5 to 0.6.
  - **dark**: primary's hue, saturation at most 0.25, lightness 0.12.
  - **light**: primary's hue, saturation at most 0.30, lightness 0.97.
  - The website-designer may tune these numbers in PR WD1; the tests pin whatever is chosen.

### 4.3 Contrast engine rules

Home: `palette.js` (fill) plus `theme.js` (`derive` generalised to `derivePalette(theme, palette)`). Pure, no DOM, run
by the server when writing `theme.css` and by the browser to explain choices. The rules:

1. **Every theme declares its schemes as slots** (`bg`, `surface`, `text`, `muted`, `heading`, `link`, `button`,
   `button-text`, `line`, `deco`, `overlay`), each naming a palette role or a tint (`mix(light, primary, 0.12)`). The
   existing `--c-*` token names are kept and three are added (`--c-heading`, `--c-overlay`, `--c-overlay-a`).
2. **Neutrals are clamped where they carry text**: a role used as a page or band background behind body text is moved
   to lightness ≥ 0.93 (light) or ≤ 0.20 (dark) and saturation ≤ 0.35, keeping hue. A role used as body text is moved
   to the darkest or lightest end the same way.
3. **Words need 4.5:1** against their background and surface: body, muted, links, headings, button words. (Large
   text could use 3:1 under WCAG; we keep 4.5 everywhere, which is simpler and holds at 200% zoom.)
4. **Non-text needs 3:1**: borders, focus ring, icons, the outline of an outline button, a coloured tile against the
   page when the tile carries no words.
5. **The nudge**: move the foreground's lightness only (hue and saturation kept) to the nearest value that passes on
   every surface it sits on. If none passes, use the scheme's dark or light neutral, then black or white.
6. **Buttons**: the fill is nudged until white or the dark neutral reads at 4.5 on it; the better of the two is the
   button words.
7. **Decoration** (rules, blobs, stickers, the drop cap's colour if not a word) is used exactly, unless under 3:1
   against its background, then it falls back to the scheme's accent.
8. **Text on photos**: no pixel analysis. The scrim is computed against the **worst case** (a white photo under light
   words, a black photo under dark words): its colour is the dark (or light) neutral and its opacity is raised until
   the words pass 4.5. Themes may limit the scrim to the text area (gradient or card, as Harbor's glass card), but the
   area under words always passes. This is the overlay guard; it replaces R6's "cover too light" heuristic for themed
   sections.
9. **Plain words when something moved**, once per role: "Your accent is a little darker on buttons so the words read
   well (#c4691a → #a85512)". Shown on the Theme screen and in Settings → Church.
10. **The server is the gate**: `checkSchemes` must return no problems for the saved choice, or the save is refused
    with the reason (as R8). Tests sweep every theme against its own palettes and a fixed grid of church palettes
    (section 10).
11. **Hub screens keep today's rule**: warn, never block (design-system "Brand colour rule"). The website enforces.

### 4.4 Hub and member app

- **Primary drives the accent exactly as today** (`applyTheme(brand_color)` in `app.js` and `member/main.js`, and the
  existing `--accent-text` and dark-mode mixes in `app.css`). No change to either file is required.
- Secondary and accent are **not** used in the Hub or app in this plan (decision 7). If wanted later: chart second
  series, badges; each would follow design-system and need its own contrast check against `SURFACES`.
- `GET /app/config` and the member app keep `brand_color`; no new field is sent until something uses it.

### 4.5 Where it lives: Settings → Church (not the Website area)

- It is the church's identity, used by Hub, app, emails and site; Settings → Church already holds the brand colour and
  logo, and only church-wide admins may change church settings.
- The editor's **Colours** drawer and the Theme screen show the palette as read-only swatches with "Use my church
  colours" and, for admins, a link "Change in Settings → Church". Site editors who aren't admins see "Ask an admin to
  change the church colours". **No permission changes.**
- Settings → Church UI: primary (the current picker, unchanged), then "More colours (optional)": four pickers each
  showing "Worked out from your primary" until set, a "Clear" per colour, and a small preview strip (button, link,
  dark band, light band). Phone first, 44 px targets, labels in words.

## 5. What happens to R8's seven themes

**Recommendation: fold them in, as one theme called "Classic" with seven styles.**

- Classic is the current shared layout (R8's renderer and `site.css`). It is needed anyway: it is the **plain layout**
  every theme falls back to for unknown kinds and for "Use a plain layout here", and it is where today's sections and
  Meadowbrook's starter pages already look right.
- Daybreak, Hearth, Chapel, Signal, Meadow, Studio and Signature become **Classic's styles** (palette + fonts + the
  R8 knobs: shape, button, density, header, footer, footer tone). Their neutrals become Classic palettes; their `brand`
  sample becomes the palette's primary. All R8 knobs stay available, but only inside Classic.
- In the gallery Classic is **one card** (not seven), placed last: "Classic: a simple layout with seven styles". This
  answers the owner's objection (seven near-identical cards) without throwing away tested code.
- Dropping them would delete working, reviewed code (fonts, guard, tidy, Theme tab) and leave no plain fallback.
  Keeping them as seven top-level themes repeats the problem the owner named.

**Can R8's Theme screen deploy before this work? Yes.** It has no migration, the public site is not served until R12,
only site editors see it, and any saved look (v1) is read into Classic by WD2 without loss. The only cost is that staff
may see a screen that will be reorganised; if that matters, hold the website menu's Theme link until WD4. Deploying
`milestone-1` still needs the owner's approval as always.

## 6. Design details that matter

### 6.1 Stylesheets and performance

- **Per-theme static CSS**: `public/site/site.css` (base, shared, today ~21 KB) plus `public/site/themes/<id>.css` linked
  **only for the active theme**, plus the per-church generated `/site/theme.css` (tokens, under 4 KB). No build step,
  no inline styles (`style-src 'self'` unchanged), cacheable across churches.
- **Budgets enforced by a test** (file sizes on disk, uncompressed): base ≤ 26 KB; each theme file ≤ 20 KB;
  generated tokens ≤ 4 KB; at most 2 font files per theme (3 if a theme needs an italic, decided per theme).
- The gallery's previews load each theme's CSS only inside its own inert preview frame, lazily (at most 4 drawn at once).
- Theme CSS is written against stable hooks: `.th-<id> .k-<kind>.v-<layout>`, header `.hd-<id>`, footer `.ft-<id>`.
  The renderer adds `th-<id>` to `<html>`; nothing in base CSS knows a theme's name.

### 6.2 Decoration primitives (shared, in base CSS)

Bento grid, offset stagger, timeline, ticker band, drop cap (`::first-letter`), tilted sticker, diagonal photo edge,
date block, numbered rows, ruled list. Each is a class in `site.css`, used by several themes, so theme files stay small.

### 6.3 Accessibility

- Contrast: section 4.3 for every scheme of every theme, under both its palettes and the church sweep.
- **Ticker (Marquee)**: off under `prefers-reduced-motion`; otherwise has a visible Pause (WCAG 2.2.2), which needs
  `site.js`; without it the ticker is a static line.
- **Full-screen Menu (Marquee) and left rail (Quiet)**: native `<details>` and a `<nav>` landmark; skip link first;
  the rail is a top bar under 760 px; focus order follows reading order. Escape-to-close and focus return via `site.js`.
- **Campus choice (Split)**: campus "tabs" are links to the campus sections or pages (real links, work without
  script). With `site.js`, they may become ARIA tabs with arrow keys; without it, nothing breaks.
- Stickers, blobs and photo slots in decoration are `aria-hidden`; real photos keep the R6 description rule.
- Headings keep their automatic levels; a variant may never change the order of headings in the document.
- 44 px targets, visible focus (`--c-accent`, 3:1 checked), 200% zoom and 320 px reflow without sideways scroll.

### 6.4 Phone layouts

Every header, footer and kind variant declares its phone form and is tested at 390 and 320 px: overlay header →
solid bar on scroll is not needed (the hero starts under it); masthead → centred name, Menu button; rail → top bar;
pill bar → full-width pill; bento → one column in reading order; 50/50 split → stacked (text first, photo after);
horizontal snap cards → a visible "scroll" affordance and never a page-wide sideways scroll; huge type → `clamp()` with a
minimum that fits "INVITED." at 320 px. The concepts' phone shots are the reference.

### 6.5 `site.js` (first-party, already in plan.md)

One small same-origin file, `script-src 'self'`, no dependency, no inline script, loaded `defer`, doing only:
Escape and focus return for menus, campus tabs, ticker pause. Every page works without it. It does not run inside the
editor canvas (the editor's frame has its own `edit.js`; the frame protocol is unchanged). Bringing it forward from R12
is decision 5.

### 6.6 Editor

- **Theme screen** (Website → Theme): a gallery of nine cards (eight themes and Classic), each drawn **with the
  church's own name, times and photos** in its default palette, at laptop and phone size; "Try it" previews the whole
  site; "Use this theme" saves. Each card shows "Suits: …" and its palettes as swatch buttons.
- **Theme tab** drawers become: **Theme** (switch), **Colours** (theme palettes or "Use my church colours", with the
  plain-words notes), **Fonts** (the theme's pair or a suggested pair), **Text size and motion**. Classic adds
  **Shape and buttons** and **Header and footer** (R8's drawers, unchanged).
- **Section Style popover**: on a themed section, "Layout: <Theme>'s <kind> (from the theme) · Use a plain layout
  here"; scheme, spacing and variant controls appear only when plain.
- **Extras tag** on blocks the layout doesn't show (3.3 rule 3).
- **Sections gallery** previews draw in the active theme's layout, so what you insert is what you see.

## 7. Risks

| Risk | What could go wrong | Mitigation |
|---|---|---|
| **Performance and CSS size** | Nine themes in one stylesheet would be 150 KB+; extra fonts; big hero photos | Per-theme CSS linked only when active; size budget test; ≤ 2 fonts; shared primitives in base; hero photo sizes from R6; preload and LCP work stays R19 |
| **Editor complexity** | Two layers (theme layout and plain section styles) confuse editors; the gallery is heavy on a laptop | One layout per kind per theme; one clear escape ("plain layout"); the Style popover hides controls that don't apply; lazy gallery frames; ui-ux-specialist reviews WD3 and WD4 |
| **Accessibility** | Dramatic designs (ticker, rail, overlay menu, text on photos, giant type) are where WCAG fails | Engine and server gate (4.3); worst-case scrim; reduced motion; tests over all themes and a palette sweep; accessibility-specialist reviews WD2, WD4 and every theme PR with motion or a new header |
| **Phone layouts** | A desktop-first concept breaks at 320 px or scrolls sideways | Phone form declared per variant; test:ui smoke at 320/390/1280 per theme with a no-sideways-scroll check; art-director reviews phone shots |
| **Content loss on switch** | A variant silently hides a block | Render-time only; extras row; test that every block's words appear in the output for every theme |
| **Drift between R9/R15 plans and this one** | Two ways to vary sections | This plan replaces R9's section variants and makes R15–R18 thin (section 8); rework.md is updated in WD3 |
| **Live data not ready** | Times, events, messages variants need R10 | Recommend R10 before WD5 (decision 6); until then those kinds draw the typed fallback in the theme's style |
| **Steeple multi-church** | Church values leak into theme files; a per-church CSS file per theme; settings keys that assume one church | Themes are product data with no church words (sample text comes from settings and `[brackets]`; a test greps theme files for church-like words); per-church state is two `settings` keys; static theme CSS is shared by every church; all readers take `db`. Nothing here closes the database-per-church or `church_id` paths |
| **New dependencies** | A colour library, a carousel, a font service | Not needed: `contrast.js` and `palette.js` are ours, carousels are CSS scroll-snap, fonts are OFL files already in the repo. If Cinema or Atlas want a font we don't have, it is an OFL file added to `public/site/fonts/` with its licence (decision 8), not a package |
| **Security** | Generated CSS or new fields becoming an injection path; `site.js` | Only validated hex and ids reach CSS (as R8); `layout` and `slot` are enums in `cleanDoc`; `site.js` is static, no `eval`, no inline, CSP unchanged; security-specialist reviews WD1, WD2 and the `site.js` PR |
| **Rollback** | A theme PR is bad after deploy | No migration anywhere; a theme can be removed from `THEME_ORDER` and churches on it fall back to Classic via `tidyChoice` |

## 8. Relationship to the rework plan (R9 to R21)

- **R9 (section variants and effects) is replaced** by WD3 plus the theme PRs. Its effects ship inside the themes that
  use them (marquee band in Marquee, mosaic in Mosaic, duotone or grain where a theme asks for it). Generic Basics
  sections in the Sections gallery stay.
- **R10 (live blocks)** is unchanged and should land **before WD5** (decision 6).
- **R15 to R18 (templates)** become thin: a template = a theme + a page list + starter sections with kinds and slots.
  Open Doors, Story, Bold and Colour Blocks map onto Harbor, Paper, Marquee and Mosaic. The owner's open rework
  decision 4 ("see the four templates first") is answered by these concepts.
- R11 (versions), R12 (hosts), R13, R14, R19 to R21 are unchanged. R11's "Before switching to …" version is still
  useful but no longer required for safety, because switching never edits pages.

## 9. Migrations

**None planned.** The palette is a `settings` key; the theme choice is the existing `site_theme` key (shape v2, read
tolerantly); `layout` and `slot` are allow-listed fields inside page documents. If the senior-developer finds a
real schema need while building (for example an index), it takes **the next free number at build time** (55 is calendar
Phase 0, so 56 or later), is additive, goes through database-engineer, and is named in that PR.

## 10. Tests (all with `node:test`; none depends on today's date)

- **Palette** (`test/brand-palette.test.js`): fill rules are deterministic for fixed inputs; `''` roles derive;
  `PATCH /settings` with `brand_palette` works for an unrestricted admin, is refused for staff and for a campus-limited
  admin, refuses bad hex and unknown keys, is audited; `GET /settings` without the key returns derived defaults;
  **Hub and app config unchanged**: `/app/config` and the manifest still send `brand_color` byte for byte.
- **Engine** (`test/website-palette-engine.test.js`): for every theme × each of its palettes, and × a fixed sweep of
  church palettes (24 hues × 3 lightnesses for primary, plus `#ffffff`, `#000000`, `#ffff00`, `#00ff00`, and four
  hand-picked "awkward" full palettes), `checkSchemes` returns no problems; scrim opacity passes 4.5 against the
  worst case; notes appear only when a role moved.
- **Choice** (`test/website-theme.test.js`, extended): v1 looks read into Classic with every R8 knob kept; unknown
  theme → Classic; stale `rev` → 409; a choice can't name a colour or free CSS; `/site/theme.css` only for a signed URL.
- **Content contract** (`test/website-kinds.test.js`): for every theme × every kind, a fixed sample section renders,
  and **every text run and button label in the document appears in the HTML** (in the variant or the extras row);
  empty slots render the documented fallback; switching theme leaves every page's `draft`, `draft_rev` and
  `published` unchanged; `cleanDoc` keeps a valid `layout`/`slot` and strips anything else.
- **Budgets** (`test/website-css-budget.test.js`): base, each theme file and a generated `theme.css` under their sizes;
  each theme uses at most its allowed fonts; every font a theme names exists in `FONTS`.
- **No church values**: theme files contain no church name, street, campus or service time (a word list check like the
  existing "Meadowbrook" check).
- **Events and times** variants are rendered with fixed dates passed in `data` (never `new Date()` in tests).
- **UI smoke** (`npm run test:ui`): per theme, Home at 1280, 390 and 320 px: no sideways scroll, Menu opens, focus
  visible, axe-style colour checks on the rendered page; ticker static under reduced motion.

## 11. Docs to update (CLAUDE.md rule 10)

| Doc | When |
|---|---|
| `docs/database.md` (settings: `brand_palette`; `site_theme` v2; page doc `layout`, `slot`) | WD1, WD2, WD3 |
| `docs/api.md` (`/settings` `brand_palette`; `/site/theme` shape; `/site/themes/<id>.css`) | WD1, WD2 |
| `docs/design-system.md` (Brand palette rule in Hub; Settings → Church colours UI; website Theme screen and tab) | WD1, WD4 |
| `docs/architecture.md` (site renderer: theme layer, kinds and slots, per-theme CSS, `site.js`) | WD2, WD3, WD-JS |
| `docs/features.md` (each theme as it lands) | every PR |
| `docs/security.md` (`site.js`, generated CSS inputs) | WD2, WD-JS |
| `docs/plans/website/rework.md` (R9 replaced, R15–R18 thinned, link here) | WD3 |
| `docs/guides/` staff guide "Choosing your website's look" (training-writer) | WD12 |
| `docs/release-checklist.md` applies to WD4 (the gallery goes to staff) and WD12 (all themes) | |

## 12. Steps

Every PR: own branch from `milestone-1`, `npm test` passes, docs in the same PR, art-director review from real
screenshots (1280 and 390 px) for anything visible, then chief-architect final review. Hours are rough;
senior-developer re-estimates.

| PR | What | Shippable alone because | Size |
|---|---|---|---|
| **WD1** | **Brand palette**: `public/js/palette.js` (fill, pure), `brand_palette` in `SETTINGS` with validator, Settings → Church "More colours" UI with preview and notes; Hub and app untouched | Settings gain optional colours; nothing else reads them yet | S (8-10 h) |
| **WD2** | **Theme engine and Classic**: `themes/` registry, `site_theme` v2 and `tidyChoice` (v1 → Classic), `derivePalette` and slot schemes, scrim guard, per-theme CSS loading and `th-<id>` hook, R8's seven become Classic styles; Theme screen shows Classic only | The site looks exactly as today under Classic | M (14-18 h) |
| **WD3** | **Kinds and slots**: `KINDS` contract, `layout` and `slot` in `cleanDoc`, render-time slot matching, extras row, the Style popover's "plain layout", editor extras tag; Classic draws every kind as today | No visual change; editor gains the plain-layout switch | M (12-16 h) |
| **WD4** | **Theme gallery and Theme tab v2**: cards with live church previews, palettes, "Use my church colours", new drawers; first new theme behind it is WD5 | Usable with Classic alone; each later theme appears when it lands | M (12-16 h) |
| **WD5** | **Harbor**: header (overlay) and footer, all kinds, plain skin, two palettes, scrim on photos | A complete theme | M (12-16 h) |
| **WD6** | **Paper**: masthead header, colophon footer, drop cap, ruled lists, agenda | A complete theme | M |
| **WD7** | **Quiet**: left rail header (top bar on phone), plain footer, hairline lists | A complete theme | M |
| **WD8** | **Mosaic**: pill header, bento hero, tile cycle (adds `secondary` and `tint2` schemes) | A complete theme | M |
| **WD-JS** | **`site.js`**: menu Escape and focus return, campus tabs, ticker pause; CSP unchanged (if decision 5 is yes) | Enhances existing headers; nothing depends on it | S (6-8 h) |
| **WD9** | **Split**: utility bar with campus choice, 50/50 hero with campus cards, timeline | A complete theme (links without `site.js`) | M |
| **WD10** | **Marquee**: Menu overlay, giant type, stickers, ticker | A complete theme (static ticker without `site.js`) | M |
| **WD11** | **Cinema** and **Atlas** (after the website-designer's concepts are approved; one PR each if large) | Complete themes | M each |
| **WD12** | **Finish**: accessibility and phone pass across all themes, staff guide, release checklist, features and rework docs | Polish only | S (8-10 h) |

Total roughly 150-200 hours, against about 16-22 for the R9 it replaces plus 24-36 saved from R16-R18.

### Agents per step

| Step | Agent | Read-only? | Depends on |
|---|---|---|---|
| 0. Finish Cinema and Atlas concepts; tune palettes and fill numbers; one-page spec per theme (kinds, fallbacks, phone form) | website-designer | yes (docs and mock-ups) | owner decisions |
| 0b. Review this plan's editor parts (Theme tab, Style popover, Settings colours) | ui-ux-specialist | yes | none (parallel with 0) |
| WD1 build | senior-developer | no | decisions 2, 7 |
| WD1 review | security-specialist (settings validation), accessibility-specialist (colour pickers), qa-engineer | yes, parallel | WD1 |
| WD2 build | senior-developer | no | WD1 |
| WD2 review | security-specialist (generated CSS, signed URLs), accessibility-specialist (engine), art-director (Classic unchanged) | yes, parallel | WD2 |
| WD3 build | senior-developer | no | WD2 |
| WD3 review | ui-ux-specialist, qa-engineer | yes, parallel | WD3 |
| WD4 build | senior-developer with ui-ux-specialist | no | WD3 |
| WD4 review | accessibility-specialist, art-director, qa-engineer | yes, parallel | WD4 |
| R10 (live blocks, existing plan) | senior-developer | no | WD3 (can run in parallel with WD4) |
| WD5–WD11 build, one at a time | senior-developer, from website-designer's spec and CSS sketches | no | WD4, R10, step 0 for that theme |
| Each theme review | art-director (screenshots), accessibility-specialist, qa-engineer | yes, parallel | that PR |
| WD-JS build / review | senior-developer / security-specialist, accessibility-specialist | no / yes | decision 5; before WD9 |
| WD12 | qa-engineer (regression and test:ui), accessibility-specialist, training-writer (guide), senior-developer (fixes) | mixed | WD5–WD11 |
| Final review per PR | chief-architect | yes | each PR |

## 13a. Owner answers (2 Dec, night)

1. Approach: **yes**.
2. Palette in Settings → Church: **yes, with a change**. A site may also use **custom colours**: the editor offers
   "theme colours", "my church colours" or "custom", where each palette role can be picked for the website alone
   (contrast-checked like the rest). Custom lands with the Theme tab v2 (WD4); WD1 stores the church palette only.
3. Fold R8's seven into **Classic**: **yes**. So the gallery has **nine designs**: Classic (with seven styles) plus
   Harbor, Paper, Marquee, Mosaic, Quiet, Split, Cinema and Atlas.
4. **Mixing layouts: the owner wants freedom.** A church may pick, for any section, a layout from **any** theme (for
   example Atlas's times table inside a Harbor site), not only its theme's own layout or "plain". Guardrails: the
   borrowed layout is drawn with the **active theme's palette, fonts and spacing tokens**, so the site stays coherent;
   the theme's own layout stays the default and the picker shows it first; "Reset to theme layout" is one click.
   Engineering consequence: layout CSS must be written against shared tokens (not theme-specific values) and loaded
   per layout in use, not only per theme; WD3 (kinds and slots) must store a per-section `layout` reference of the form
   `<theme>/<kind>` and the Style popover becomes a layout picker. Chief-architect to fold this into sections 3, 6 and
   12 before WD3 starts.
5. `site.js` and order: **yes**. Work may continue overnight.
6. Hub and app use primary only: **yes**, and Settings must say plainly that **the primary colour also changes how
   the Hub and the member app look**.
7. R8 deploy: **hide the Theme screen** until WD4.
8. Fonts for Cinema and Atlas: not asked separately; follow the recommendation (OFL, self-hosted, one family per theme).

9. **Church-uploaded fonts (owner idea, 2 Dec night): website only, never the Hub or member app.** The Hub keeps its
   fixed design (only the primary colour follows the church) so churches can't break its UI. Proposed later step
   (after WD4, before WD12), to be planned and security-reviewed first:
   - Admins and website editors upload WOFF2 (or WOFF) files only: up to 4 files per family (regular, italic, bold,
     bold italic), about 500 KB each; magic-byte check, no SVG or other font formats, stored and signed like site images.
   - A required "We have a licence to use this font on our website" tick, recorded with who uploaded it and when.
   - The family name is cleaned to letters, numbers and spaces; every use has a safe fallback stack, so a bad file only
     falls back to the theme font. A legibility check warns if body text would be too thin or small.
   - Used as "heading" or "body" (or "label") in place of the theme's font, per site.

## 13. Owner decisions needed

1. **Approve the approach**: themes are render-time layouts per section kind with one header and footer each; pages are
   never rewritten; this replaces R9's section variants and makes templates (R15–R18) thin. *Recommend: yes.*
2. **Brand palette in Settings → Church**, admin-edited, primary = today's brand colour, the other four optional; the
   website offers "theme colours" or "my church colours", and no website-only custom palette in v1. *Recommend: yes.*
3. **R8's seven themes**: fold them into one "Classic" theme with seven styles (rather than drop them or keep seven
   cards). *Recommend: fold in.*
4. **One layout per kind per theme in v1**, with "Use a plain layout here" as the only alternative; no mixing layouts
   across themes. *Recommend: yes; revisit alternates per theme after launch.*
5. **Bring the planned first-party `site.js` forward** (menu Escape, campus tabs, ticker pause; no dependency; pages
   work without it). *Recommend: yes, as WD-JS before Split and Marquee.*
6. **Order**: R10 live blocks before the first new theme; themes in the order Harbor, Paper, Quiet, Mosaic, Split,
   Marquee, Cinema, Atlas. *Recommend: yes (change the order freely; each theme stands alone).*
7. **Hub and member app use primary only** (no visible change); secondary and accent in the Hub later, if at all.
   *Recommend: yes.*
8. **New fonts** for Cinema or Atlas, if their concepts need one: OFL only, self-hosted, licence file alongside.
   *Recommend: allow, one family per theme at most.*
9. **R8 deploy**: may ship with the next `milestone-1` deploy as is. *Recommend: yes, or hold only the Theme link until
   WD4 if you'd rather staff not see the old cards.*

## 14. Handoff

```
Summary: Plan for eight genuinely different website themes plus Classic, and a church brand palette. Themes are
  product data choosing one header, one footer and a layout per section kind; content is matched to layouts by slot
  at render time, so switching never edits pages and nothing is dropped (extras row). Palette = brand_color (primary,
  unchanged readers) + optional brand_palette setting; one contrast engine maps roles to theme slots. R8's seven
  themes fold into Classic. No migrations, no dependencies. 13 PRs + Cinema/Atlas.
Files: docs/plans/website-designs/plan.md (new). Read: theme.js, registry.js, render.js, chrome.js, server/site/theme.js,
  server/routes/site-theme.js, server/routes/setup.js, app.js, member/main.js, contrast.js, rework.md, design-system.md,
  architecture.md, the concepts README and contact sheet.
Decisions needed: owner decisions 1-9 (section 13).
Next: owner decides; website-designer finishes Cinema and Atlas and writes per-theme specs; ui-ux-specialist reviews
  section 6.6; senior-developer starts WD1.
Evidence: docs only; no code run. Not checked: Cinema and Atlas (not drawn yet), real page weight, any browser run.
```
