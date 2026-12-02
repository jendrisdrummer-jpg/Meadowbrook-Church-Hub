# Rework spec: the website space, the full-screen editor and four starter sites

Website Designer · 30 November 2026 · **Status: draft for the owner. Docs only; nothing is built from this until the
owner approves it and the decisions in section 11 are answered.**
Builds on [plan.md](plan.md) (engineering, security, owner decisions) and [design.md](design.md) (sections, blocks,
themes, motion, starter copy). Where this page and design.md disagree about the **editor shell and the screens around
it**, this page wins. Where they disagree about **tokens, motion, copy rules or security**, design.md and plan.md win.
Related: [design-system.md](../../design-system.md), [art-director agent](../../../.claude/agents/art-director.md).

## In plain words (for the owner)

1. **The website gets its own space.** Pick **Online → Website** in the Hub and the Hub's sidebar is replaced by a
   short Website menu: **Overview, Pages, Theme, Images, Settings, Forms**. Overview is a big picture of your home page
   (laptop and phone side by side) with one button, **Edit this page**.
2. **The editor takes the whole screen.** No Hub sidebar, no cramped three panels. A thin top bar (Page and Theme tabs,
   the page name, Undo and Redo, Preview, Save version, Publish, close), a slim icon rail on the left (Blocks,
   Sections, Pages, Settings, Screen) and your page at its real size. Click a section and a small toolbar appears on it.
3. **Four complete starter sites to pick from.** Each is a whole site: every standard page, a theme and sections already
   arranged. They look clearly different (bright and photo-led, warm and editorial, dark and moving, flat colour blocks).
   You pick one, add your colour, logo and photos, and edit from there. You can switch later without losing your words
   or photos.
4. **No stock photos from us.** The templates ship with **no photos**. Until your own photos are in, pages use a
   tidy type-led look, and the editor shows plain "Add your photo" spots that never appear on the public site.
5. **Versions.** Every Publish, every "Save version" and every automatic checkpoint is kept, and you can bring any of
   them back. This needs a new table in the database, so it needs your approval (section 8).
6. **What we left out on purpose:** a Code block (a security risk), page passwords and a blog (not in version 1), and
   file and font storage (later). Section 4 and section 11 say why.
7. **It is built in 21 small steps**, each looked at by the art director before you see it. You can try the editor's
   feel after step 5, and see a real test site at its own address after step 12.

What I did **not** check: the five reference sites did not load from this session (their hosts are outside its network
allow-list), so their patterns here come from the earlier look recorded in design.md section 9, not a fresh visit. I
saw SnapPages only through your description. No browser runs (docs only). Nothing was tested with Meadowbrook's real
photos or brand files. The Hub sidebar rework is in progress elsewhere, so section 2.1 states what the Website needs
from it, not what it looks like.

---

## Contents

1. [What we take from SnapPages, what we change](#1-what-we-take-from-snappages-what-we-change)
2. [The website space](#2-the-website-space)
3. [The full-screen editor](#3-the-full-screen-editor)
4. [Block library](#4-block-library)
5. [Section gallery](#5-section-gallery)
6. [Templates: four complete starter sites](#6-templates-four-complete-starter-sites)
7. [What carries over from W1 to W3, and what changes](#7-what-carries-over-from-w1-to-w3-and-what-changes)
8. [Versions](#8-versions)
9. [New build order](#9-new-build-order)
10. [The art director's checklist, applied](#10-the-art-directors-checklist-applied)
11. [Owner decisions](#11-owner-decisions)
12. [Handoff](#12-handoff)

---

## 1. What we take from SnapPages, what we change

Patterns and structure only: no wording, artwork or layouts copied.

| Take | Change | Leave out |
|---|---|---|
| The site as its own space with a short menu | Our menu is built for guests: Overview shows the phone view next to the laptop view | Blog (v1); Storage > Files and Fonts (see 2.5) |
| Home as a big preview with one edit button | Preview is the live renderer on the church's real data, not a picture | A "Code" block and a page "Code" tab (4.4) |
| A Pages tree split into "in the menu" and "not in the menu", folders for dropdowns | Plain words; draft or published status on every row; deleted pages kept 30 days | Per-page passwords and per-page themes (2.3, 3.6) |
| A full-screen editor with a thin top bar and slim left rail | Autosave by default; "Save version" is a named checkpoint, not a must-press | Lorem ipsum and mountain stock photos in the section gallery (5) |
| A floating toolbar on the selected section and icons in the gutter | No duplicated buttons: toolbar and gutter do different jobs (3.4) | "Subsplash" blocks (Giving, Media, App promo) become our own Hub live blocks |
| Blocks as an icon grid in groups; sections as a big gallery | Gallery previews are drawn in the church's own theme with its own name and times | |
| Page settings drawer with General, SEO and Versions | Versions keep drafts as well as publishes (8) | |
| Theme cards with thumbnails, a badge for the current one and "Create theme" | Thumbnails are the church's real Home in each theme | |

Four things SnapPages does not have and the owner asked for: **fully built starter sites** (section 6), live Hub data in
blocks (section 4.3), guard-rails against unreadable pages (3.9), and a phone view that is part of the main
workflow rather than a toggle.

---

## 2. The website space

### 2.1 Getting there from the Hub

- The Hub sidebar is being reworked now. This spec needs one thing from it: an item **Website** in the **Online**
  group, going to `#/website`, shown only to people with the **Edit the website** switch (admins with no campus limit
  always have it). That is today's `NAV` item (`siteEditor: true`, `PAGE_RULES.website`); **no permission or sign-in
  change**.
- While you are anywhere under `#/website/...` the Hub's sidebar steps aside and the **Website menu** takes its place
  (same column, same width, same Hub tokens). At its top: the church name and a **← Back to the Hub** link. The Hub
  header (page title, search, bell, avatar) stays.
- The full-screen editor goes one step further: the Hub header disappears too (3.1).
- Addresses (all inside the Hub's hash router):

| Address | Screen |
|---|---|
| `#/website` | Overview |
| `#/website/pages` | Pages |
| `#/website/theme` | Theme |
| `#/website/images` | Images |
| `#/website/settings/general`, `/seo`, `/domain` | Settings |
| `#/website/edit/<page id>` | The editor (the old `#/website/<id>` redirects here) |
| Forms | the Hub's own `#/forms` (a menu link with an "opens another part of the Hub" icon) |

- The Hub's search finds "Website: Pages", "Website: Theme" and so on.
- **Phone and small tablets (under 820 px, the Hub's own breakpoint):** the Website menu becomes one dropdown under the
  page title (the `.sched-pick` pattern: "Website: Overview"), not a second bottom bar. The bottom bar keeps More.

### 2.2 The menu

```
Website
  Overview
  Pages
  Theme
  Images
  Settings
     General
     SEO
     Domain          (admins; appears when domains are built, step 12)
  Forms  [opens Hub Forms]
  ------
  Help
```

Six items and one help link. **Blog** and **Storage** are not here (v1). A short line under "Images": "Photos for your
site." Sub-items of Settings fold open under it; the current one is marked with `aria-current="page"`.

### 2.3 What each screen shows

**Overview**

```
┌ Website · Overview ─────────────────────────────────────────────────────────────────────┐
│  Home ▾                                                      [ Edit this page ]         │
│ ┌───────────────────────────────────────────────┐  ┌─────────────┐   Your site           │
│ │  the church's own Home, first screen,         │  │ the phone   │   Draft: 4 changes    │
│ │  laptop width, drawn by the real renderer     │  │ view of the │   Published 24 Nov    │
│ │  (not clickable)                              │  │ same page   │   by Amy              │
│ │                                               │  │             │   [ Publish ]         │
│ └───────────────────────────────────────────────┘  └─────────────┘   Before you publish  │
│                                                                      · 2 photos need a   │
│  Add a page · Upload photos · Change the theme                         description       │
│                                                                      · 1 placeholder     │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

- **One primary button: Edit this page.** The page picker above the preview changes both previews; the button then says
  "Edit this page" for whichever page is shown. **Publish** is a secondary button in the status card.
- The laptop and phone previews are the same sandboxed frame the editor uses (`sandbox="allow-scripts"`, no
  same-origin), with pointer events off and the first screen only, faded toward white inside the frame. They show the **draft**; a
  small switch "Draft | Published" shows what guests see now.
- The status card: published or not, who and when, how many changes since, and the **Before you publish** list from
  `publishWarnings` (each line has "Show me", which opens the editor on that item). "Publish history" opens the
  site-wide versions list (8.4).
- A guest-first reminder under the phone preview, only when something is missing: "On a phone, guests should see your
  service times and Plan your visit without scrolling." with the check result (the fold line from design 7.1).
- **Empty state (no site yet):** the template picker (6.8) instead of the previews.
- Below laptop width (700 to 1099): the two previews stack and the buttons are 44 px. Under 700: the phone preview only.

**Pages**

```
┌ Website · Pages ─────────────────────────────────────────────────────────────────────────┐
│ [ Search pages          ]                         [ + Add a page ]                       │
│  In the menu                                          ┌──────────────────────────────┐   │
│   ⋮⋮ Home                         Published     …     │  large preview of the        │   │
│   ⋮⋮ Plan your visit              Published     …     │  selected page               │   │
│   ⋮⋮ Times and locations ▾        folder        …     │                              │   │
│        Howard                      Published     …     │   [ Edit this page ]         │   │
│        Luxemburg                   Draft         …     └──────────────────────────────┘   │
│   ⋮⋮ Kids and students ▾          folder        …                                        │
│  On the site, not in the menu                                                            │
│   What we believe                  Published     …                                       │
│  Deleted (kept 30 days)                                                                  │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

- Two lists in plain words: **In the menu** (with folders that become dropdowns) and **On the site, not in the menu**
  (SnapPages calls the second "Online"; ours says what it means). **Deleted** is a folded third group.
- Each row: handle, title, address on a quiet second line, a pill (**Published**, **Draft**, **Changed since publish**,
  **Not published yet**; always a word), and a **…** menu: *Edit*, *Settings* (opens the editor's Page settings),
  *Rename*, *Duplicate*, *Show in the menu / Hide from the menu*, *Move to a folder*, *Copy link*, *Preview*, *Delete*
  (undo toast; page goes to Deleted for 30 days; Home can't be deleted or hidden).
- **Folders** are menu groups: a label and children, no page of their own (one level only; 7 top-level items, 6 per
  folder, as design 2.1). Folder structure is stored in the site globals' menu (plan.md section 3: "menu order lives in
  globals"), not in each page, so a page keeps its address when it moves.
- **Reorder:** drag by the handle (pointer events, as the editor) **and** Move up / Move down in the **…** menu, so it
  works by keyboard and thumb.
- **Search** filters by title and address as you type; "No page called that. Add one?" when empty.
- The preview beside the tree follows the selected row (laptop and wider). Selecting is a click or Enter; Edit opens
  the editor. On a phone the preview is dropped and a row tap opens a bottom sheet of the **…** actions.
- A campus page shows its campus as a pill ("Howard"). Campus pages live in the **Times and locations** folder by
  default (changeable).

**Theme**

- A grid of **theme cards** (the seven themes in design.md 4.9 and 9.4, plus the church's own saved themes). Each card is
  a thumbnail of **the church's own Home drawn in that theme** (not stock, not a sketch), the theme's name, a one-line
  description ("Bright and modern"), and a **Current** pill on the one in use.
- Click a card: a full-width **Try it** view (laptop and phone frames, a few pages to flip through) with **Use this
  theme** and **Back**. "Use" applies theme tokens and header/footer choices; page content and photos are untouched
  (the section looks follow, 6.9). The change is a normal draft change: undoable, and the previous look is kept as a
  version.
- **Make my own** (the "Create Theme" card): copies the current theme, asks for a name, and opens the editor's **Theme
  tab** (3.7), where colours, fonts, shape, buttons, spacing, header, footer and motion are changed with a live page.
  Saved themes are listed under "My themes" with Rename, Duplicate and Delete (the one in use can't be deleted).
- Copy under the cards: "Changing the theme changes how the whole site looks. Your words and photos stay."

**Images** (the owner's "Storage"; photos only in v1)

- A grid of the church's uploaded photos (`site_assets`): thumbnail, name, size, **description status** ("Needs a
  description" in amber with the word), and "Used on 3 pages".
- Upload by drag or button, many at once (browser resizes before upload; limits are plan.md section 9, W5).
- A photo panel (the `dialog.md-panel` side-panel pattern from design-system.md): description (required unless marked
  decorative), focal point, replace-file (keeps the description; refuses if aspect is very different), where it is used,
  Delete (refused while in use: "Used on Kids and Home. Remove it there first.").
- Filter chips with counts: **All**, **Needs a description**, **Not used**.
- A quota meter ("320 MB of 1 GB").
- **Files and Fonts are not in v1.** Fonts come only from the built-in free list (owner decision 3: one module,
  `FONTS`), so there is nothing to upload. Downloads (PDFs) need a new safe upload route and are listed in 4.2 as later.

**Settings**

- **General:** site name (default: the church name from Settings → Church), logo (default from Settings → Church),
  **favicon** (square upload; if none, drawn from the logo), **announcement bar** (switch, text up to 120 characters, an
  optional link, "Guests can close it" switch; shows a live preview strip), contact details typed once (phone, email,
  office hours; used by the footer and the Contact blocks), social links (https only), app store links (for the App promo
  block; https only), test address and link-sharing (step 12). "Powered by Steeple" is shown, read-only, with the
  owner decision in section 11.
- **SEO:** the title pattern (default "Page title · Church name"), the default description, the default share picture
  (with a share-preview card showing how a link looks in a message), "Hide the whole site from search engines" (on for
  a staging site, off for the live one), and the **Google Business guidance** (a short checklist: one profile per campus,
  same name, address, phone and times as the site, link to the campus page). Per-page title, description and share picture
  live in the editor's Page settings > SEO.
- **Domain (later, admins only):** the status of the church's own address and the steps to connect it. Until step 12 this
  item is hidden. DNS notes from plan.md decision 7 apply (keep MX, SPF and DKIM).
- **Extras** (SnapPages has this): not in v1. Anything that would live there (analytics, embeds) is a security and
  privacy decision, not a settings tick.

### 2.4 Roles and the rest

- Everything in the space is behind the existing `requireSiteEditor` routes. Domain and share-link settings stay
  admin-only (plan.md decision 2). **No new permission.**
- A person without the switch who opens `#/website` sees the Hub's usual "You don't have access" page.
- Unsaved work: none can be lost silently. The editor autosaves; if the connection is down the editor shows
  "Not saved yet, your changes are kept on this device" and keeps the local copy (existing `saver.js`).

### 2.5 Left out of the space, and why

Blog (a second content type with its own list, feed and spam surface; not needed to get a guest to Sunday), Files and
Fonts storage (see Images), Extras (see Settings), "Help" content beyond a link (training-writer writes the guide at the
end, step 21).

---

## 3. The full-screen editor

### 3.1 Layout at a laptop (1280 x 800)

```
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│ [Page | Theme]  Home ▾        ↶  ↷      Saved       [Preview] [Save version] [Publish]   ✕  │ 48px
├────┬────────────────────────────────────────────────────────────────────────────────────────┤
│ ▦  │                                                                                        │
│Blocks                      the page, at its real size,                                       │
│ ▤  │                        scrolls inside this area                                        │
│Sections                                                                                      │
│ ⧉  │      ┌──────────────── section (selected) ────────────────┐ ◂ gutter                   │
│Pages      [Edit][Style][Duplicate][Delete]   toolbar floats on  │ [Width]                    │
│ ⚙  │      │ the section's top edge                              │ [Copy]                     │
│Settings   └─────────────────────────────────────────────────────┘ [Move]                     │
│ ⌗  │                                                                                        │
│Screen                                                                                        │
└────┴────────────────────────────────────────────────────────────────────────────────────────┘
 64px rail
```

- **Full screen.** Entering `#/website/edit/<id>` adds a class that hides the Hub sidebar, header and phone bottom bar;
  the editor owns the viewport (`100dvh`, no page scroll; only the canvas scrolls). **✕** returns to the screen you came
  from (Overview or Pages). Browser Back does the same after flushing the save.
- **The editor's own chrome uses the Hub's design system** (ivory or charcoal, brand-blue accent, Inter, 10 px controls,
  hairlines; light and dark follow the Hub's setting). The page being edited is the church's own site and is never styled
  with Hub tokens (as today).

### 3.2 The top bar (48 px)

Left to right:

| Control | Behaviour |
|---|---|
| **Page** and **Theme** tabs | Two buttons in a `.seg`-style group (not `role="tablist"`, per design-system.md; the active one has `class="on"` and `aria-pressed`). **Page** gives the rail below. **Theme** swaps the left drawer for the theme panels (3.7); the canvas keeps showing the same page so changes are seen live |
| Page name with a ▾ | Opens a short list of pages (the same as the Pages drawer) with a search box; picking one saves and switches. The name is also the heading the screen reader lands on |
| **Undo** and **Redo** | `.icon-btn`s with `aria-label`; 100 steps; `Ctrl/Cmd+Z`, `Shift+Ctrl/Cmd+Z`; disabled with a reason in the tooltip |
| Save state | Plain text with an icon: "Saving…", "Saved", "Not saved yet, kept on this device", "Someone else changed this page. Reload". Announced politely (never assertively) |
| **Preview** | Opens the page full-screen with no handles, with the Screen switch and "Back to editing". Opens at the current Screen |
| **Save version** | A secondary button. Creates a named checkpoint (asks for an optional note: "Before the Easter changes"). Autosave still runs; this is for "I like this, keep it" (section 8) |
| **Publish** | The primary button (brand blue). Shows a dot when there are unpublished changes. Opens the publish check (design 5.8): pages changed, problems that block (placeholders, photos with no description, text under 3:1 over a photo), warnings that don't. In the button's menu: "Publish this page only". Step 11; before then it is hidden |
| **✕** | "Close the editor". If saving is failing, asks first and names what will be kept on this device |

At 1100 to 1279 px the labels "Save version" and "Preview" collapse to icons with `aria-label` and tooltips; Publish keeps
its word. The page name truncates with the full name in a tooltip.

### 3.3 The left rail (64 px)

Five buttons, icon above a small word (words always shown; icon-only rails fail the "plain words" principle):

| Button | Opens | Notes |
|---|---|---|
| **Blocks** | The Blocks drawer (3.5) | Stays open until closed, so several blocks can be added |
| **Sections** | The Sections gallery, a large modal (3.5, section 5) | Closes after one is added |
| **Pages** | The Pages drawer: tabs **Pages** and **This page** (an outline) | The outline is the keyboard and screen-reader route to every section and block (3.8) |
| **Settings** | The Page settings drawer on the right (3.6) | |
| **Screen** | A small popover: **Desktop, Tablet, Phone** (3.10) | The current one shows in the rail icon |

The rail is one `role="toolbar"` with roving tabindex (arrow keys), each button `aria-expanded` for its drawer. In the **Theme**
tab the rail shows **Colours, Fonts, Shape and buttons, Header and footer, Motion** instead (3.7) plus the same Screen
button.

### 3.4 The canvas: real size

- The page is drawn **at real size**: a Desktop screen is as wide as the area right of the rail (so a 1440 px window
  shows a 1376 px page, exactly as a visitor's browser would), capped at 1600 px and centred. **No scaling** (today's
  W3 editor scales a 1100 px page down to fit between three panels; that goes away).
- The page lives in the existing sandboxed frame (`sandbox="allow-scripts"`, no same-origin) and is drawn by the shared
  renderer, so what you edit is what is published (plan.md section 4).
- **Drawers overlay the canvas; they never resize it.** A 340 px drawer slides over the canvas's edge with a soft shadow
  (the page does not reflow, so the layout you are judging does not change when you open a drawer). A click or tap on the
  page, or Escape, closes the Blocks and Pages drawers; the Sections gallery and Page settings are dialogs (3.5, 3.6). If
  the owner finds covering the page annoying, the Blocks drawer gets a **Pin** that pushes the canvas, allowed only
  while the canvas stays at least 1100 px wide.
- **At laptop widths (1100 px and over)** all of the above. **At tablet widths (700 to 1099 px)** the Desktop screen
  is disabled with a plain reason ("Your window is narrower than a laptop screen, so this shows the tablet layout"),
  the editor opens on Tablet, the rail drops to 56 px, drawers are 320 px (or the whole width under 800 px), and every
  control is 44 px. Under 700 px see 3.11.
- Hover and selection outlines are drawn inside the frame by `edit.js` at scale 1 (a white ring inside a blue one, so
  they show on any colour; sized for real size, no scale fudge). Section name tags show on hover and selection.
- **Scroll position and selection are kept** when you change Screen, open or close a drawer, or undo.

### 3.5 Selecting, toolbars and the gutter

Clicking a **section** selects it. Two sets of controls appear, doing different jobs (SnapPages repeats some buttons
in both places; we do not):

- **Floating toolbar** (on the section's top edge, centred; flips to the inside when the section is at the top of the page
  or would cover the section above): **Edit** (focus the first text, or open the content form), **Style** (opens a small
  popover: layout/variant, background tone, spacing, "Show on" phone and laptop, anchor name), **Duplicate**, **Delete**
  (undo toast, no confirm).
- **Gutter icons** (a vertical pill on the section's right edge, inside it by 8 px so it never needs a gutter outside
  the page): **Width** (Narrow, Normal, Wide, Full; a popover of four), **Copy to another page** (copy or paste a section
  across pages), **Move** (a drag handle with Move up and Move down buttons beneath), and nothing else.

Clicking a **block** selects it with a smaller toolbar above it (**Edit, Style, Duplicate, Delete** and a drag handle).
Text is edited in place (the W4 rich-text step). **Insertion points:** a "+" appears between sections and between blocks
on hover and focus; it opens the Blocks drawer or Sections gallery already aimed at that spot.

Rules for the controls:

- **Where they are drawn.** The toolbar, gutter pill and popovers are drawn **in the editor shell**, not inside the
  sandboxed frame, so they are ordinary focusable buttons in the Tab order with normal `aria-label`s. They are
  positioned over the frame from a rectangle the frame reports. **This adds numbers (the selected item's rectangle and
  scroll offset) to the existing frame-to-editor `select` message.** plan.md section 9 says any new data from the frame to
  the editor needs a security review, so this is a flagged item for `security-specialist` (validate as finite numbers,
  clamp to the frame's size, ignore the rest).
- Touch targets 44 px. Focus never hidden under the toolbar (WCAG 2.4.11): when a focused element would sit under it,
  the toolbar flips below.
- A section the church can't style that way (for example Footer, whose tone and variants come from the Theme) shows the
  Style button disabled with the reason in plain words.

### 3.6 The drawers

**Blocks drawer** (left, 340 px). A search box, then icon tiles in groups (section 4 has the list):
**Basics**, **Extras**, **From your church** (the live Hub blocks), **Forms and giving**. A tile is 88 x 88 px with an
icon (one set, the Hub's Lucide-style `icon()` set; new icons added to `PATHS`) and a word. **Click** adds the block after
the selected block (or at the "+" you came from) and selects it; **drag** drops it anywhere. A tile for a block that
can't go here (a second hero, a block with no live data yet) is dimmed with the reason in a tooltip and `aria-describedby`.
Live tiles show a small "Live" word on them.

**Sections gallery** (a large native `<dialog>`, focus trapped, Escape closes). Left column: the categories
(**Start here, Visit, About us, Grow, Watch and give, Reach us, Basics**); right: a grid of previews. Each preview is the
real section **drawn in the church's own theme with its name, times and campuses** (section 5). A "Search sections" box.
Choosing one asks nothing: it adds it below the selected section (or at the "+"), scrolls to it and closes. "Add and keep
open" for adding several. The gallery loads previews lazily and caches them for the session.

**Pages drawer** (left, 340 px). Tab **Pages**: the page list with search, the current page marked
(`aria-current="page"`), **Add a page** (a short dialog: from a starter page or blank), and a link "Manage pages"
(to the Pages screen). Tab **This page**: the outline (sections and blocks, named by kind and first heading, as today's
left list) with Move up / Move down and a select button on every row. This is the accessible alternative to the canvas
and the way to reach a section that is hidden or off screen.

**Page settings drawer** (right, a native `<dialog>` in the `md-panel` pattern: 420 px, head with title and a 44 px close,
scrolling body, foot). Tabs (plain buttons, not `role="tablist"`):

- **General:** page title; **address** (checked live: lower case, no clash with reserved words, shows the full address);
  **In the menu** switch and the menu label; **Folder** (which dropdown); **Main next step** (the one button this page
  steers to: "Plan your visit", "Watch online"; design 7.2); **Hide this page for now**; campus (for campus pages). The
  **theme is site-wide** (see Theme); a page cannot carry its own theme, because two themes on one site is how a site
  starts to look inconsistent. Password protection is **not** offered (11, decision 7).
- **SEO:** page title and description with a Google-style preview and counters (30 to 60, 120 to 160 characters), share
  picture (default: the hero photo using its focal point) with a share preview, "Ask search engines not to list this
  page" (noindex). Warns on empty or duplicated descriptions. Also the **page weight meter** (design 9.6).
- **Versions:** see section 8.

Closing with unsaved field edits asks first (the design-system pattern); fields apply on blur, so most close silently.

### 3.7 The Theme tab

Switching the top-bar tab to **Theme** swaps the rail to **Colours, Fonts, Shape and buttons, Header and footer,
Motion**. Each opens a drawer of the controls in design.md section 4 (brand and second colour with the plain-words contrast
explanation, suggested font pairs first, corners Square/Soft/Round, button style, density, header and footer variants,
motion level Off/Calm/Lively). The page stays on the canvas and restyles live. **Guard-rails are the same as design 4.2**:
no free colour for text, shade adjustment explained in a sentence, "Use my exact colour anyway" only for decoration.
Everything is one undo step per control change. A "Reset to the theme's look" link sits at the foot of each drawer.

### 3.8 Keyboard and accessibility

The editor is a **tool for staff**, but it holds to the same bar as the Hub (design-system.md accessibility checklist) and
the site it produces holds to WCAG 2.2 AA. `accessibility-specialist` reviews step 3 and step 5 before the owner sees them.

- **Landmarks and order.** Skip link "Skip to the page" first; then the top bar (`header`), the rail (`nav`
  `aria-label="Editor tools"`), the drawer when open (`aside` or `dialog`, labelled by its heading), the canvas
  (`main`, the frame titled "Home page, editing"). **F6 / Shift+F6** move between those regions.
- **Focus.** Opening a drawer moves focus to its heading; Escape closes it and returns to the rail button. Dialogs trap
  focus (`trapTab()`), return it to the opener on close, and are labelled by their title. After deleting, focus goes to
  the next item; after undo it goes to what was restored.
- **Canvas keys** (the W3 set, kept): Tab and Shift+Tab step through the page's sections and blocks (past the last item,
  focus moves to the drawer or the top bar); Enter edits; **Alt+Up / Alt+Down** move; **Ctrl+D** duplicate; **Delete**
  remove; **Esc** select the parent; **Ctrl/Cmd+Z** undo; **Shift+Ctrl/Cmd+Z** redo; **Ctrl+/** lists shortcuts. No
  single-letter shortcuts (WCAG 2.1.4). Every drag has a button alternative (Move up/down, the outline, the "+" menu).
- **Announcements.** One polite live region: "Moved Kids above Plan your visit", "Added Service times", "Deleted. Undo".
- **Text size and zoom.** Editor chrome uses `rem`, never `px`, for text; at 200% zoom on a 1280 px window the
  viewport is 640 CSS px, which is the narrow band (3.11): the editor must not trap a person there, so that band offers the
  outline-and-form route to edit text (3.11).
- **Motion.** Drawers slide only with `prefers-reduced-motion: no-preference`; otherwise they appear.
- **Colour.** No state by colour alone: save state, pills and warnings carry words. Focus ring 2 px `--accent-text`.
- **Canvas frame.** The outline colours stay visible on any section tone (white ring inside a blue one).

### 3.9 Guard-rails in the editor

Unchanged from design.md 5.10 and plan.md (`publishWarnings`, limits, heading order automatic, alt text required, link
text warnings, one main button in the first screen, bracket placeholders block publishing). New in this rework:

- **Editor-only photo spots.** An empty photo shows a flat, labelled spot ("Add your photo: 3:2, at least 1600 px wide")
  in the editor only. The published renderer **never** draws an empty photo box: a section with an empty photo falls back
  to its type-led look (6.8) and Publish lists it as a warning ("Kids shows no photo, so it uses the plain look").
- **Photo checks at the time of choosing** (blurry at this size, crop cuts off the focal point, text-heavy flyer) come from
  design.md 5.5, now shown in the photo drawer.

### 3.10 The Screen switch

- **Desktop, Tablet, Phone.** Desktop = the available width (at least 1100). Tablet = **820 px** frame, centred, a thin outline.
  Phone = **390 px** frame, centred, with the 700 px fold line drawn faintly (design 7.1) and a warning if the main button is
  below it.
- The page is the same document; only the frame width changes, so the site's own media queries do the rest. The site's three
  layouts are phone (under 700), tablet (700 to 1099) and laptop (1100 and over); `site.css` carries these breakpoints.
- Per-device settings (hero height, text alignment, "Show on", image crop) show a small device icon and are edited while
  that Screen is selected (design 5.7).
- The Screen switch remembers its value for the session and for Preview. It never changes what is published.

### 3.11 Below laptop width

| Window width | What the editor does |
|---|---|
| 1100 px and over | Everything above |
| 700 to 1099 px (tablets, small windows) | Full editing. Desktop screen disabled with a reason; rail 56 px; drawers 320 px or full width under 800 px; no hover (taps select; toolbars open on tap); drag only by the handle with long-press, with Move buttons always visible |
| Under 700 px (phones, or 200% zoom on a laptop) | **No page builder.** The Website space still works: Overview (phone preview), Pages (list, preview, show/hide, unpublish nothing), **Images (upload from the camera, add descriptions)**, Settings > General (announcement bar on or off and its text) and Publish. And a simple **"Edit text" route** per page: the Pages drawer's outline as a full-screen list; tap a text item to change its words in a form. This keeps phone edits to words and photos, which is design.md Q2's recommendation, and gives zoomed-in keyboard users a way in |

The notice (plain, kind): "Building pages works best on a laptop or tablet. Here you can change words, add photos and
publish." Not a dead end.

---

## 4. Block library

Blocks live in `public/js/site/registry.js` (`BLOCKS`), shared by the editor, the preview frame and the server's
`cleanDoc`. Each has a closed set of props and a few named style choices (never free CSS). **Built** blocks exist today.
The step that adds a block is in brackets (section 9).

### 4.1 Basics (the Blocks drawer's first group)

| Block | Purpose | Notes |
|---|---|---|
| **Heading** | A title | Built. Level is automatic; size S/M/L/XL, alignment, eyebrow, optional highlight or circle effect |
| **Text** | Paragraphs, lists, links | Built (rich text in place, R5) |
| **Picture** | A photo | Built as placeholder; photos arrive R6. Description required unless decorative; focal point; shape |
| **Button** | One action | Built. Main, secondary or text link. Link target: a page, a section on this page (the "Anchor" job), a form, a phone, an email, another site |
| **Spacer** | Vertical space | New (R4). S/M/L only |
| **Icon** | A small symbol with an optional caption | New (R4). From the built-in `icon()` set; decorative (`aria-hidden`) unless it has a caption |
| **Divider** | A line | Built |
| **Video** | A YouTube or Vimeo video | New (R9). The provider and id only (never a pasted URL), click to load, a title required |

### 4.2 Extras

| Block | Notes |
|---|---|
| **Columns** | Built (2 to 4, fixed ratios, one level) |
| **Social links** | Icons with labels from Settings > General; https only |
| **Gallery** | 3 to 24 photos; grid, mosaic, strip; opens large on tap; every photo needs a description |
| **Map and directions** | Address text plus "Get directions" links (Apple and Google, no API key). An embedded map is owner decision D9 (plan.md), not v1 |
| **Accordion** | `<details>`; for FAQs and beliefs |
| **Feature list and steps** | Icon or number, title, text; rows, columns or numbered steps |
| **Card** and **Person card** | Photo, title, text, link; person cards typed in (nothing about a person is pulled from People) |
| **Quote** | A quote with a name; `<blockquote>` |
| **Big number** | A typed number that counts up once (reduced motion shows the final number) |
| **Marquee band** | One line of slow scrolling words, with a visible pause button (design 9) |
| **Link list** | Up to 8 links (the SnapPages "Menu" block, as a list of links in a section) |
| **Download** | **Later.** Needs a safe file upload (type check by magic bytes, size cap, served with a fixed type), which does not exist; until then link to a page |

**Blog** group: not in v1.

### 4.3 From your church (live Hub blocks)

These read the Hub when the page is served, so they cannot go stale, and they show the church's real data in the editor
too (never lorem ipsum). Public data only, named columns, never `SELECT *` (plan.md section 9). Wording the church can
change (what it calls small groups or courses) comes from its settings, not from the block.

| Block | Shows | Options | Step |
|---|---|---|---|
| **Service times** | Each campus: days, times, address, Directions; "Next: Sunday 9:00"; a line for a skipped service | Which campuses; cards, strip, compact, big, table; show address | R10 |
| **Find a campus** (campus cards) | One card per active campus, leading to its campus page | Photo on/off; cards or buttons or list; only appears for 2+ campuses | R10 |
| **Latest message** | Newest message that is "In the app" in Media: title, speaker, series, date, player | Featured, player, series, grid of 3/6/9; **"Live now"** (in words) while live | R10 |
| **Events** | The next 1 to 4 public, featured events (never more: the site is not a catalogue) | Campus; cards, list, single feature; "Featured only" | R10 |
| **Life groups** (the church's own word) | Groups marked "Show on the website": name, **type**, when it meets, area, a line, a photo. Never member names, never a home address | **Types to show** (a list of the church's own "Kinds of groups" from Settings → Church; none shows all), **show the type filter** (chips: All, Serve, Growth, Social, whatever the church defined), campus, cards or list, "Ask about groups" button to a Hub Form. Types appear as a word pill, never colour alone. If the church defined no types the type options are hidden | R14 |
| **Courses** (the church's own word) | Events the church marked as a course: title, start, sessions, "Sign up" link | Cards or list; campus | R14 |
| **Giving** | A calm sentence and a **Give** button to the Hub's giving page; "Other ways to give" is plain text | Label; centred, with a photo. **No amounts, totals or gift data, ever** (the Finance rule) | R14 |
| **Message archive** | A grid of messages by series | Count; series filter | R10 |
| **Plan your visit form** | The Hub form that tells the First Impressions team scheduled for the service the guest chose (plan.md decision 6) | Fields shown; thank-you message | R13 |
| **I'm new** (the connect card) | The existing connect card, recorded as coming from the website | Fields, thank-you | R13 |
| **Form** (any public Hub Form) | Contact, prayer request, anything the church built in Forms | Which form; thank-you message | R13 |
| **Kids age groups** | Names and ages of kids rooms only; never a child's name or counts | Layout | R14 |
| **Leadership** | Person cards the church typed (no live link to People) | Grid, featured, list | R14 |
| **App promo** | A short "Get the church app" band with the church's own store links and, on a laptop, a QR code made in the browser | Which stores; the links come from Settings > General (https only). Uses plain labelled buttons, not store badge artwork, until the owner agrees to each store's badge rules | R14 |

### 4.4 Left out on purpose: a Code block

There is no **Code** or **Embed HTML** block, and no page-level Code tab. Reasons:

1. **It would put arbitrary script on the church's public address.** The public site is served by the same Hub server
   (plan.md decision 1). Stored script on a page is the definition of stored XSS: it could rewrite the page, redirect
   guests, phish them, or load trackers. plan.md section 9 builds the site so it cannot happen (no HTML stored, a strict
   CSP with `script-src 'self'`, no free CSS from editors). A Code block either would be blocked by that policy (useless) or
   would force us to weaken it (unacceptable).
2. **The people who would use it are not the people who can judge it.** A volunteer who pastes a widget from a website cannot
   tell if it is safe. One bad paste would put a church's name on something harmful.
3. **It breaks the guard-rails.** Pasted code ignores contrast, text size, focus and reduced-motion rules (WCAG 2.2 AA).
4. **It slows the page and invites tracking** that the privacy page promises we do not do (plan.md section 9, point 13).

What staff get instead: Video (YouTube and Vimeo), Map and directions, Social links, Forms, Gallery and the live
blocks. If a church needs something else, the answer is a **reviewed provider** added to an allow-list by us (a new block
type, click-to-load, with its own CSP entry and a security review), never a text box. That is a request for the
product-manager, not a setting.

---

## 5. Section gallery

A section is a ready-arranged stack of blocks (design.md section 2 for the full descriptions and variants). The gallery
shows each one **drawn live in the church's own theme, with its own name, times, campuses and photos**.

**Previews: no lorem ipsum, no stock photos.** Every preview uses plain sentences like the ones below. Where the church has
uploaded photos, previews use them (the gallery picks by shape and focal point). Until it has, photo spots in a
preview are a **flat tone block with a small camera icon and a word** ("Your photo"). That is deliberately a layout sketch
and is never styled to look like a finished photo. Each preview also shows whether it needs a photo ("Works without a
photo" or "Looks best with a photo"). Sample wording is the starter-copy bank (design 6.2): plain, church-neutral,
with `[brackets]` for facts only the church knows.

### 5.1 The groups and what each preview shows

| Group | Section (variants) | The preview shows | Hub data |
|---|---|---|---|
| **Start here** | Hero: full photo, split, framed, big type, video, mosaic | "Welcome to {church}", one line, "Sundays 9:00 and 10:45", a main button and a quieter link | times, campuses |
| | Page title band (plain, framed, big type) | "Plan your visit" and one sentence, for inner pages | |
| **Visit** | Service times: cards, strip, table, single campus | One card per campus: name, "Sundays 9:00 and 10:45", address, Directions | times, address |
| | Plan your visit: steps, form beside photo, questions, short band | Four steps (Find us, Come on in, Bring the kids, Stay and say hello) then a form | the plan-your-visit form |
| | Find a campus: cards, map and list, simple list, buttons | Two cards with the campus name, town, next service and "Visit {campus}" | campuses |
| | Map and directions | The address in text, Get directions links | address |
| | What to expect | Short list: parking, what to wear, how long, what about kids | |
| **About us** | Welcome: photo left, photo right, centred, pastor's welcome, photo pair, video | A warm paragraph, a name and role | |
| | Leadership: grid, featured, list | Photo, name, role, two lines | |
| | What we believe: accordion, long read, two columns, summary cards | Headings that open; an amber "[Paste your beliefs here]" placeholder | |
| | Our story (timeline: three dated steps) | "How it began", "Where we are now" with `[brackets]` | |
| | Quote: big, with portrait, three, slider | One short quote and a name | |
| | Numbers | "2 campuses", "[40] groups" counting up once | typed |
| **Grow** | Kids: three columns, photo and steps, age groups, short band | Classes, Easy check-in, Keeping kids safe | kids room names and ages |
| | Students (same layouts as Kids) | What a week looks like: when, where, what happens | |
| | Ministries: photo tiles, cards, icons, list, carousel | Three tiles with names and a line | |
| | Life groups: cards with type filter, steps, feature, list | Group cards with name, type pill, when, area | groups marked for the website, types |
| | Courses: cards, list | Course name, start date, "Sign up" | courses |
| | Ways to serve (steps) | Find a team, Say hello, Get started | |
| **Watch and give** | Latest message: featured, player, series, grid, live countdown | The newest title, speaker, date | media |
| | Events: three cards, list, single feature | Date badge, title, time | events |
| | Giving: centred, with photo, ways to give | A sentence and a **Give** button | the giving page |
| **Reach us** | Contact and map: map and details, form and details, campus columns, simple | Address, phone, hours, a form | campuses, forms |
| | Call to action: centred, split, photo band, card | "This Sunday" with the next service line and a button | next service |
| | Announcement bar (site-wide, set in Settings) | One line with an optional link | |
| **Basics** | Heading and text · Text beside a picture · Three columns · FAQ · Gallery (grid, mosaic, strip) · Marquee band · Spacer · Empty section | | |

### 5.2 Gallery behaviour

- Thumbnails are built by the renderer at a fixed 360 px wide and scaled; at most 40 are drawn at once.
- The gallery marks sections that do not fit the page ("Only one hero per page"; "Find a campus needs two or more
  campuses") as disabled with the reason.
- Header and footer are not in the gallery; they are chosen in the Theme tab (3.7).
- A "Use this on every page" shortcut is not offered (that is what a Theme choice does).

---

## 6. Templates: four complete starter sites

### 6.1 What a template is

A **template** is a complete site, kept as data in one shared module (proposed `public/js/site/templates.js`, pure data like
`app-widgets.js`, checked by `cleanDoc` on apply). It holds:

- a **theme**: the token values (design.md section 4) and the header, footer, hero and motion choices;
- the **site globals**: menu with folders, footer, announcement bar defaults;
- a **page list** and, for each page, a **section stack**: section kind, variant, tone, spacing, width and the starter
  blocks with their copy;
- **photo slots** (6.7): where photos go, their shape, and the type-led fallback when there is no photo.

There is **no church-specific value** in a template (CLAUDE.md rule 8): the church name, campuses, times and brand
colour are filled from the Hub and settings when the template is applied, and `[brackets]` mark every fact only the
church knows. Starter wording is the shared copy bank (design 6.2, written with `training-writer`), never doctrine; the
beliefs page is a placeholder in every template.

The four templates differ in **structure and rhythm**, not just paint: different section variants, page extras,
header, type pairing, image treatment and motion. Theme tokens listed here were measured with `public/js/contrast.js`
using an **example brand colour for the test only**; in practice the church's own colour replaces it, shade-adjusted
by the rules in design.md 4.2. (Colour combinations the art director's checklist flags as "defaults", such as cream with
terracotta or near-black with one acid accent, are deliberately avoided: neutrals here are tuned and the accent is always the church's.)

### 6.2 The standard pages (all four templates)

Home · Plan your visit · Times and locations (one page per campus when there are 2 or more) · What we believe · Kids ·
Students · Life groups · Ministries · About · Watch · Give · Contact. That is the starter set of design 6.1 plus **Students**
and **Life groups** as their own pages (the owner's list names kids, youth, groups and ministries); today's built starter set has ten pages,
so two are added. Templates may add pages beyond these (Colour Blocks adds **Next steps**).
If the church has one campus: no campus pages and no Find a campus section.

Every page ends with **one** main next step (design 7.2); the header's button is **Plan your visit** everywhere except
that page itself (where it becomes **Watch online**).

### 6.3 Template 1: Open Doors (bright, modern, photo-led)

**Feel.** White space, big full-bleed photography, confident geometric sans, round corners and pills. Current and
clean, like a well-made product site, without being cold. Closest to greaterfaithlc.church's rounded, staggered photo pairs and
to the airy sections of tabjoy.church. **Rhythm:** full-bleed photo, a tight times strip, an open two-photo section, a soft
tinted band, a photo tile row, a full-bleed photo band.

**Theme tokens** (from Daybreak, design 4.9):

| Token | Value |
|---|---|
| Page, alternate, text, muted, line | `#ffffff`, `#f3f5f8`, `#111418`, `#535b67`, `#7d8592` |
| Dark tone | `#0f1720`, text `#f5f7fa`, muted `#b3bcc9` |
| Example brand (test only) | `#1f5fd6` |
| Type | Plus Jakarta Sans 700, no case change, -0.02em; body Inter 17 px; scale 1.333 |
| Shape, buttons | Round (6/18/28, pill buttons); solid fill |
| Density | Roomy |
| Header, footer | Over the photo, sticky, shrinks on scroll; footer Columns on the dark tone |
| Hero | Full photo, Tall; overlay Shade |
| Image treatment | Natural colour, 28 px corners, no grain, thin shadow on photo pairs |
| Motion | Calm: reveals and hover zoom Gentle on tiles |

Measured (example brand): text on page 18.5:1, muted 6.9 and 6.3 (page, alternate), line 3.7 and 3.4, brand as text 5.7, white on
brand 5.7. The header's Over-the-photo state needs the Shade overlay behind the menu; checked in the browser step.

**Menu:** Plan your visit · Times and locations ▾ (campuses) · Kids and students ▾ · Get involved ▾ (Life groups,
Ministries) · About ▾ (About, What we believe, Contact) · Watch · Give. Header button: Plan your visit.

**Home stack:**

| # | Section (variant, tone, space) | Notes |
|---|---|---|
| 1 | Header: over the photo | |
| 2 | Hero: **full photo**, tall, shade | "Welcome to {church}", one line, live "Sundays {times} · {campuses}", **Plan your visit** + link Find a campus. *No photo:* Big type on the brand tone |
| 3 | Service times: **strip**, page, compact | |
| 4 | Find a campus: **cards**, page | Only with 2+ campuses; else skipped |
| 5 | Welcome: **photo pair**, page, roomy | Two offset rounded photos, a paragraph, "About us" |
| 6 | Plan your visit: **steps**, soft, normal | Find us, Come on in, Bring the kids, Stay and say hello; then the button |
| 7 | Kids: **photo and steps**, page | "Kids on Sunday" |
| 8 | Latest message: **featured**, dark | "Latest messages", Watch online |
| 9 | Ministries: **photo tiles**, 3, page | Students, Life groups, Serving |
| 10 | Events: **three cards**, alt, featured only | Skipped if none |
| 11 | Call to action: **photo band**, brand tone | "This Sunday" and the next service line |
| 12 | Footer: **columns**, dark | Campus addresses and times, links, social, small print, Powered by Steeple |

**Other pages** (section: variant):

| Page | Stack |
|---|---|
| Plan your visit | Hero: split · Plan your visit: steps · Service times: cards · Plan your visit: form beside photo (with the questions list) |
| Times and locations | Title band: framed · Find a campus: map and list · Service times: table · Call to action: centred |
| Campus (each) | Hero: full photo (medium) · Service times: single campus · Map and directions · Welcome: pastor's welcome · Events: single feature · Call to action: card |
| What we believe | Title band: big type · What we believe: long read (placeholder) · Call to action: centred |
| Kids | Hero: split · Kids: three columns · Kids: age groups · FAQ · Call to action: card |
| Students | Hero: framed · Feature list (what a week looks like) · Gallery: strip · Events: list · Call to action: centred |
| Life groups | Hero: split · Life groups: cards with type filter · Plan your visit: steps ("How to join") · Call to action: centred |
| Ministries | Title band: framed · Ministries: photo tiles · Ways to serve: steps · Call to action: centred |
| About | Hero: framed · Welcome: photo left · Leadership: grid · Quote: with portrait · Call to action: centred |
| Watch | Latest message: player · Latest message: series grid · Call to action: short band |
| Give | Title band: big type · Giving: centred · Ways to give · FAQ |
| Contact | Title band: framed · Contact and map: campus columns · Form |

**Photos needed (minimum 6, best 11):**

| Where | Shape | Required? | Without it |
|---|---|---|---|
| Home hero (also the share picture) | Wide 16:9, at least 2000 px, people not an empty stage; focal point on faces | Strongly | Big type on brand tone |
| Each campus (Home cards, campus hero) | 4:3 | Per campus | Plain cards |
| Welcome photo pair | Two 4:5 portraits | Optional | Text only, centred |
| Pastor portrait | 1:1 | Optional | Name and role only |
| Kids | 3:2 | Optional | Steps without a photo |
| Ministries tiles | Three 4:5 | Optional | Icon tiles |
| Call-to-action band | 21:9 | Optional | Brand-tone band |

### 6.4 Template 2: Story (warm, editorial, unhurried)

**Feel.** Reads like a good magazine about a community. A serif voice, a narrow reading column, large single photographs
with captions, pull quotes, plenty of neutral air. It takes its patience from unveilyourstory.com's story-led pages and
the warmth of the Hub's own look, without its cream and terracotta. **Rhythm:** slow and single-column, one big photo per
section, alternating left and right, a dark pause near the end.

**Theme tokens** (from Hearth, retuned to avoid the cream-and-terracotta default):

| Token | Value |
|---|---|
| Page, alternate, text, muted, line | `#fbfaf7`, `#efede8`, `#1c1a17`, `#5a5650`, `#8a857c` |
| Dark tone | `#1f1c19`, text `#f4f1ea`, muted `#c4beb3` |
| Example brand (test only) | `#2c5d63` (a deep teal) |
| Type | Source Serif 4 600, -0.01em, leading 1.1, italic eyebrows; body Source Sans 3 18 px; scale 1.25 |
| Reading width | 62 characters |
| Shape, buttons | Soft (4/10/14); solid, 10 px corners |
| Density | Normal; roomy around photos |
| Header, footer | Classic, solid, not sticky; footer Big sign-off ("See you Sunday") on the dark tone |
| Hero | Framed (text on the page colour, a large photo below) |
| Image treatment | Natural colour, 12 px corners, a 1 px frame, captions under photos; portraits may be black and white |
| Motion | Calm: gentle reveals only; a scroll-progress line on long pages is "Later" (design 9) |

Measured (example brand): text on page 16.6, muted 7.0 and 6.2, line 3.5 and 3.1, brand as text 7.1 and 6.3, white on brand 7.4, dark tone text 15.0 and muted 9.2.

**Menu:** Plan your visit · Our story (About) · Times and locations · Kids and students ▾ · Life groups · Watch · Give ▾
(Give, Contact, What we believe in the footer too). Header button: Plan your visit.

**Home stack:**

| # | Section | Notes |
|---|---|---|
| 1 | Header: classic | |
| 2 | Hero: **framed**, page tone | A longer lead paragraph; the times line; **Plan your visit**; one large 3:2 photo. *No photo:* the framed block without the picture (still a complete hero) |
| 3 | Welcome: **pastor's welcome**, page | A letter-like paragraph, round portrait, name and role |
| 4 | Service times: **cards**, alt | |
| 5 | Quote: **big quote**, page | One member's words (the church's own) |
| 6 | Plan your visit: **questions** (FAQ then a short band), page | |
| 7 | Kids: **photo and steps**, alt | |
| 8 | Ministries: **list** (title, line, arrow), page | Type only, no photos needed |
| 9 | Latest message: **featured**, page | |
| 10 | Events: **list** with date badges, alt | Skipped if none |
| 11 | Call to action: **centred**, dark tone | "This Sunday" and the next service line |
| 12 | Footer: **big sign-off**, dark | |

**Other pages:**

| Page | Stack |
|---|---|
| Plan your visit | Title band: framed · What to expect (numbered) · Service times: cards · Plan your visit: questions · Plan your visit: form |
| Times and locations | Title band: plain · Find a campus: simple list · Service times: table · Map and directions |
| Campus (each) | Hero: framed (campus photo) · Service times: single campus · Welcome: photo right · Map and directions · Call to action: centred |
| What we believe | Title band: plain · What we believe: **long read** with a sticky contents list (placeholder) · Call to action: centred |
| Kids | Title band: framed · Kids: photo and steps · Kids: age groups · FAQ |
| Students | Title band: framed · Welcome: photo left · Feature list · Events: list |
| Life groups | Title band: plain · Life groups: list with type filter · Plan your visit: steps · Call to action |
| Ministries | Title band: plain · Ministries: list · Ways to serve: steps |
| About (Our story) | Hero: framed · Our story: timeline (three steps) · Welcome: photo left · Quote · Leadership: featured · Call to action |
| Watch | Latest message: featured · series grid · Call to action: short band |
| Give | Title band: plain · Giving: centred · Ways to give · FAQ |
| Contact | Title band: plain · Contact and map: map and details · Form |

**Photos needed (minimum 3, best 8):**

| Where | Shape | Required? | Without it |
|---|---|---|---|
| Home hero (and share picture) | 3:2, at least 1800 px | Strongly | Framed text block, no picture |
| Pastor portrait | 1:1 | Optional | Name and role only |
| Kids | 3:2 | Optional | Steps only |
| Our story: one photo per timeline step | 4:3 | Optional | Text steps |
| Leadership portraits | 4:5 | Optional | Name and role list |
| Campuses | 3:2 | Per campus | Text only |

### 6.5 Template 3: Bold (dark, big type, moving)

**Feel.** A confident night-time page: huge condensed capitals, dark sections, photos with grain and a colour wash,
a slow marquee band, a full-screen video or drifting photo mosaic at the top. It takes the cinematic video heroes of
newlifeterrehaute.com, the duotone photography of thewayhouston.church, the three large photo tiles of tabjoy.church and the
drifting mosaic of greaterfaithlc.church. **Rhythm:** full-screen opener, a moving band, tiles, a huge statement, one light
break, a photo band. It is the theme **Signature** (design 9.4), dark by design (it does not follow the visitor's device setting).

**Theme tokens:**

| Token | Value |
|---|---|
| Page, alternate, text, muted, line | `#0b0b0c`, `#161618`, `#f5f3ef`, `#a9a6a0`, `#6f6c67` |
| Light band | `#f5f3ef`, text `#0b0b0c`, muted `#55524d` |
| Example brand (test only) | `#e0462f` (a red-orange). The church's colour replaces it; it is never a fixed "acid" accent |
| Type | Archivo 800 at width 75 (condensed), uppercase, -0.01em, leading 0.9; body Inter 17 px; scale 1.333, H1 up to 6 rem on laptops |
| Shape, buttons | Soft corners (16 px photos), pill buttons |
| Density | Compact to Normal; tight between bands |
| Header, footer | Over the photo, sticky, shrinking; footer Big sign-off with **Pause all motion** |
| Hero | **Video** (15 to 20 s, poster required) or **Mosaic** (drifting photos); overlay Shade plus static grain, Medium |
| Image treatment | Grain; **duotone** (dark and the church's colour) on portraits and tiles; hover zoom Noticeable on tiles |
| Motion | Lively: reveals, marquee, hover zoom. At most two moving things a page; pause buttons on video, mosaic and marquee; reduced motion shows the final state |

Measured (example brand): text on page 17.8, muted 8.1 and 7.4, line 3.8 and 3.5, light band text 17.8 and muted 7.0. The example brand as text on the dark page is
4.8, but **white on it is 4.1, so main buttons use the dark ink (4.8)**; on the light band it is 3.7, so there the brand text is
darkened by the shade rule. This is exactly why the church's colour is always shade-adjusted, not used as typed.

**Menu:** Plan your visit · Times and locations · Kids and students · Life groups · Watch · Give. A short menu (six). About,
What we believe, Ministries and Contact sit in the footer and under a "More" folder. Header button: Plan your visit.

**Home stack:**

| # | Section | Notes |
|---|---|---|
| 1 | Header: over the photo, sticky, shrinking | |
| 2 | Hero: **video** (or mosaic), full screen, shade and grain | "{CHURCH}" in condensed capitals, "Sundays {times}", **Plan your visit** and **Watch online**; pause button. *No video:* the hero photo; *no photo:* Big type on the dark page |
| 3 | Marquee band: brand tone, slow | The church name and campus names, separated by a plain dot. Pause button |
| 4 | Service times: **strip** (one line per campus), alt | |
| 5 | Find a campus: **cards** with hover zoom, page | 2+ campuses only |
| 6 | Welcome: **photo pair** with a highlight swipe on one phrase, page | |
| 7 | Tiles: **Visit / Watch / Give** (three tall photo tiles with centred labels), page | Links to Plan your visit, Watch, Give |
| 8 | Latest message: **featured**, on the light band | The one light break |
| 9 | Kids: three columns, on the `second` colour tone (only if the church adds a second colour, else alt) | |
| 10 | Numbers (optional, hidden until the church types some) | |
| 11 | Call to action: **photo band** | "This Sunday" |
| 12 | Footer: **big sign-off**, with Pause all motion | |

**Other pages** are shorter and type-led, three or four sections each:

| Page | Stack |
|---|---|
| Plan your visit | Title band: big type · Plan your visit: steps · Service times: cards · Plan your visit: form |
| Times and locations | Title band: big type · Service times: table · Find a campus: buttons · Map and directions |
| Campus (each) | Hero: full photo · Service times: single campus · Map and directions · Call to action |
| What we believe | Title band: big type · What we believe: long read (placeholder) · Call to action |
| Kids | Title band: big type · Kids: three columns · Kids: age groups · Call to action |
| Students | Title band: big type · Feature list · Gallery: mosaic · Events: list |
| Life groups | Title band: big type · Life groups: cards with type filter · Call to action |
| Ministries | Title band: big type · Ministries: photo tiles · Ways to serve: steps |
| About | Hero: framed (duotone) · Welcome: photo left · Leadership: grid (duotone) · Call to action |
| Watch | Latest message: player · series grid |
| Give | Title band: big type · Giving: centred · Ways to give |
| Contact | Title band: big type · Contact and map · Form |

**Photos and video needed (minimum 1, best 10):**

| Where | Shape | Required? | Without it |
|---|---|---|---|
| Hero | A 15 to 20 s MP4 (H.264, up to 6 MB; 2 MB phone version optional) with a poster; or 8 to 24 photos for the mosaic | Strongly | The poster photo, or Big type on the dark page |
| Tiles Visit / Watch / Give | Three 3:4 | Optional | Large type-only tiles |
| Welcome pair, portraits | 4:5 | Optional | Text only |
| Call-to-action band | 21:9 | Optional | Brand-tone band |

Video and mosaic follow design.md 9 exactly: a visible pause button, a poster first, reduced motion shows the poster or a still grid, one video playing per page.

### 6.6 Template 4: Colour Blocks (friendly, flat, saturated)

**Feel.** Big blocks of confident flat colour, large rounded type, round cards that overlap block edges, a row of large
**Visit, Watch, Give** tiles, and numbers that count up once. Friendly and clear for families, from tabjoy.church's teal colour blocks and
tiles. **Rhythm:** alternating full-width colour blocks (brand, second colour, white, soft tint), each with a single idea and very large type.

**Theme tokens** (from Meadow, design 4.9, retuned toward colour blocks):

| Token | Value |
|---|---|
| Page, alternate, text, muted, line | `#ffffff`, `#f2f4f1`, `#14201f`, `#4b5857`, `#75827f` |
| Dark tone | `#0d3b3d`, text `#f2faf8`, muted `#bcd9d6` |
| Example brand and second colour (test only) | `#0f6b6e` (teal); `#f2b134` (a golden second colour, used as a fill with dark ink; as text only for large numerals that pass AA, for example 6.5:1 on the dark tone `#0d3b3d`, never for body text) |
| Type | Outfit 700, no case change, leading 1.05; body DM Sans 17 px; scale 1.25 (large headings on colour blocks use the Bold style) |
| Shape, buttons | Round (10/18/28), pill buttons, solid |
| Density | Roomy |
| Header, footer | Classic with a blurred solid; footer Columns on the dark tone |
| Hero | Split on the brand tone (text left, a rounded photo right) |
| Image treatment | Natural colour, 28 px corners, a thick (6 px) page-colour border so photos sit on the blocks; no grain |
| Motion | Calm plus number counters; edge shapes between blocks are "Later" |

Measured (example brand): text on page 16.7, muted 7.4 and 6.7, line 4.0 and 3.6, brand as text 6.3 and 5.7, white on brand 6.3, dark tone text 11.6 and muted 8.2, dark ink on the golden fill 8.8.

**Menu:** Plan your visit · Next steps · Times and locations ▾ · Kids and students ▾ · Life groups · Watch · Give.
Header button: Plan your visit.

**Home stack:**

| # | Section | Notes |
|---|---|---|
| 1 | Header: classic, blurred solid | |
| 2 | Hero: **split** on the brand tone, Bold | "Welcome to {church}", the times, **Plan your visit**. *No photo:* the text block centred on the brand tone |
| 3 | Tiles: **Visit / Watch / Give** (three large rounded cards overlapping the hero edge), page | Icon tiles; photo tiles if the church has photos |
| 4 | Service times: **cards**, page | |
| 5 | Welcome: **centred text** on the `second` colour (alt if none), Bold | One highlighted phrase |
| 6 | Numbers (optional, soft tone) | |
| 7 | Next steps: **numbered steps** (Visit, Join a group, Serve), page | |
| 8 | Kids: **three columns**, soft | |
| 9 | Latest message: **grid of 3**, page | |
| 10 | Events: **three cards**, alt | |
| 11 | Call to action: **card** on the brand tone | |
| 12 | Footer: **columns**, dark | |

**Other pages** (plus **Next steps**: Title band · Next steps: numbered steps · Life groups: cards · Ways to serve: steps · Call to action):

| Page | Stack |
|---|---|
| Plan your visit | Hero: split (brand) · Plan your visit: steps · Service times: cards · Plan your visit: form beside photo |
| Times and locations | Title band: big type on brand · Find a campus: cards · Service times: table · Call to action |
| Campus (each) | Hero: split · Service times: single campus · Map and directions · Welcome: centred · Call to action: card |
| What we believe | Title band: big type on the second colour · What we believe: summary cards (placeholder) · Call to action |
| Kids | Hero: split on the second colour · Kids: three columns · Kids: age groups · FAQ · Call to action: card |
| Students | Hero: split · Feature list · Events: cards · Call to action |
| Life groups | Title band: brand · Life groups: cards with type filter (type pills in the second colour) · Plan your visit: steps |
| Ministries | Title band · Ministries: icons · Ways to serve: steps |
| About | Hero: split · Welcome: centred · Leadership: grid · Numbers |
| Watch | Latest message: player · grid · Call to action |
| Give | Title band: second colour · Giving: ways to give (cards) · FAQ |
| Contact | Title band · Contact and map · Form |

**Photos needed (minimum 1, best 7):**

| Where | Shape | Required? | Without it |
|---|---|---|---|
| Home hero | 4:5 portrait or 1:1, at least 1400 px | Optional | The text block centred on brand colour |
| Visit / Watch / Give tiles | Three 1:1 | Optional | Icon tiles |
| Kids, Leadership | 3:2; 4:5 | Optional | Type only |
| Campuses | 4:3 | Per campus | Text cards |

This template is the one that works best with **no photos at all**; it is the honest answer for a church that wants to launch before a photo shoot.

### 6.7 Photos: the safe option (an owner decision)

**No template ships any photograph.** Templates reference *photo slots*, and each slot has a type-led fallback (6.3 to
6.6, last column). The owner asked for the safe option, and the options are:

| Option | What it means | Recommendation |
|---|---|---|
| **A. The church's own photos, tasteful fallbacks until then** | Slots are empty at the start. In the editor each empty slot is a flat, labelled spot ("Add your photo: 3:2"), editor-only. On the public site and in previews the section uses its type-led fallback, so there is never an empty box and nothing looks unfinished. Publish lists missing photos as warnings. The template picker previews show the fallback look, and fill in with the church's own photos as soon as they are uploaded | **Recommended.** No rights risk, no consent risk for anyone pictured, no "stock photo" look, honest about what the church has |
| **B. Bundle a small set of free-licence photos** | A few images shipped in the repository to fill the slots | **Owner decision, and I advise against people photos.** If wanted, use **CC0 / public-domain only** (for example public-domain items in Wikimedia Commons), with the source and licence recorded next to each file. I would **not** use Unsplash, Pexels or Pixabay photos in a bundled template: each uses its own licence, and as far as I know their terms restrict redistributing photos as part of a product that competes with them and do not clear model or property releases for recognisable people, which is the risk that matters for a church. **I have not verified their current terms**, and the owner (or a lawyer) should read them before any such photo is bundled. Even with CC0, photos of identifiable people, and especially children, are a consent problem; keep to landscapes, hands, architecture and objects |
| **C. Commission a small set** | The owner or a volunteer photographer takes about 10 plain, church-neutral photos (a doorway, a coffee table, a Bible on a chair, an empty sanctuary, a parking lot, hands) that the owner owns and licenses to Steeple churches | Good later, once there are several churches |
| **D. Generated images** | No. They read as "AI-made", the art director's first failure, and they would show people who do not exist | Not recommended |

**Meadowbrook's own photos** (the Luxemburg lobby, the Howard building) belong to Meadowbrook. They are used on Meadowbrook's
site and in the art director's review of it, and are **not** copied into another church's template without its OK.
Children's faces on any site need the church's own consent practice (design.md open question 9).

### 6.8 How picking a template works

**On first setup** (no pages yet, or "Start over" from Settings):

1. **Pick a starting site.** Empty state of the Overview: four large cards (Open Doors, Story, Bold, Colour Blocks) and a
   smaller "Start from a blank page". Each card previews **that template's Home filled with the church's name, times and campuses**
   in the church's colour, in its type-led fallback state until photos exist (labelled "Your photos go here"), at laptop and
   phone widths. A card opens a full preview with its page list and a short "What this is good for".
2. **Your colour and logo.** The brand colour and logo are pre-filled from Settings → Church; a second colour is optional
   (the plain sentence explaining any shade change appears here).
3. **Your pages.** All pages ticked (campus pages named), untick what you don't want; "Build my site".
4. A few seconds of progress ("Adding your service times…"), and the editor opens on Home, with the three-tip tour once.

If the church already has the ten W2 starter pages (Meadowbrook does), the Pages screen offers **Apply a template's look**
instead (section 6.9), and the old starter pages stay as the neutral "plain" starting point. They are never overwritten.

### 6.9 Switching templates later without losing content

Section kinds carry through: every section keeps `template` (the kind, e.g. `hero`, `times`, `welcome`) and every starter
block carries a `slot` name (`headline`, `lead`, `photo`, `cta`). These are the only document additions; they let content find its place in a different layout
(additive to the page document; `cleanDoc` allow-lists them; the chief architect confirms the shape).

Two options, offered in this order, from **Theme → Change template**:

1. **Change the look only** (the default and the safe one). Applies the new theme and globals (header, footer, menu
   style, fonts, colours, shape) and, for every section the church has **not restyled** (its variant, tone and spacing
   still equal the previous template's recipe for that page), moves it to the new template's variant for that kind. Sections
   the church restyled by hand are left alone. **Words, photos, pages and the page order do not change.**
2. **Rebuild my pages in the new template** (opt-in, with a preview). For each standard page, builds the new section stack
   and pours the church's content into it by kind and slot. Anything that does not fit goes to a **Parked** tray on that
   page ("2 sections from your old layout: Put back or Delete"), kept and not published. Pages the church added itself are
   untouched; sections the church added by hand stay at the end of their page. The preview shows each page before and after.

In both cases, **a version named "Before switching to Bold" is saved first** (section 8), so a switch is one click to undo.
Nothing publishes: the change is a draft until Publish. The change is audited as `site.theme`.

---

## 7. What carries over from W1 to W3, and what changes

W1 to W3 are merged (migration 47 and 48, `public/js/site/`, `public/js/website/`, `server/routes/website.js`,
`server/site/preview.js`). The rework is mostly **shell and screens**; the engine stays.

### 7.1 Carries over unchanged

| Piece | Where | Why it stays |
|---|---|---|
| `users.site_editor`, `requireSiteEditor`, audit, grant rules | W1, `server/auth.js` | No permission change (CLAUDE.md rule 7) |
| Tables `site_pages` (draft, `draft_rev`, published, soft delete, `nav`, `seo`), `site_publishes`, `site_assets` | migration 48 | Versions add one table (section 8); nothing existing is edited (rule 1) |
| The page document v1 and its limits | `registry.js` | Template data is built from it |
| `cleanDoc`, `cleanLink`, `cleanRich`, `publishWarnings`, `slugProblem`, reserved slugs | `registry.js` | The one write gate; the editor and server both call it |
| `renderPage`, `escape.js`, `site.css` | `render.js` | One renderer, two runtimes: preview and publish match |
| The sandboxed canvas (`sandbox="allow-scripts"`, no same-origin, `postMessage` types `ready`, `select`, `key`, origin `null`, one `innerHTML` fed by `renderPage`) | `edit.js`, `editor.js` | plan.md section 9 W3 rule; **only change is the flagged rectangle fields in `select` (3.5)** |
| Autosave with `draft_rev` and 409, and the local copy | `saver.js` | Already built and tested |
| Undo and redo (100 steps), ops (move, duplicate, remove) | `history.js`, `ops.js` | Same operations behind new buttons |
| The rich-text model and walker | `richtext.js` | W4 builds on it |
| Starter pages and `SECTION_TEMPLATES` | `registry.js` | Become the "plain" starting point and the seed of the gallery |
| Preview route `/site-preview/<slug>`, `?edit=1` only for editors on the Hub host | `server/site/preview.js` | Unchanged |
| All security rules in plan.md section 9 (W5 uploads, W6 CSS and fonts, W8 hosts and redirects, W11 headers) | | Unchanged; this spec adds nothing that weakens them |
| Keyboard map from W3 (Alt+arrows, Ctrl+D, Delete, Esc, Ctrl+Z) | `editor.js` | Kept (3.8) |

### 7.2 Changes

| Piece | Today | After |
|---|---|---|
| `public/js/website/editor.js` | Three panels inside the Hub chrome, canvas scaled to 0.6 to 1 | Full-screen shell: top bar, rail, real-size canvas, drawers, toolbars |
| `public/js/website/panel.js` | One right-hand panel for everything | Split into the Style popovers, the block "Edit" forms, the Page settings drawer and the Theme drawers |
| `public/js/pages/website.js` | A list of pages and a Create starter button | A routed space: Overview, Pages, Theme, Images, Settings (R1, R2, R6, R7, R8) |
| Hub chrome | Sidebar steps aside only on `#/website/<id>` | Sidebar replaced by the Website menu under `#/website/...`; everything hidden in the editor |
| `public/site/edit.css` | Outline sizes for a scaled canvas | Real-size outlines; no scale factor |
| Section picker (seven sections, text list with sketches) | In the panel | The Sections gallery modal with live, themed previews |
| Phone | Editor hidden below 700 px | A small "edit text and photos" route (3.11) |
| `docs/design-system.md` "Website page editor" paragraph | Describes the three-column editor | Replaced in R3 with the new shell; the Website space menu pattern added in R1 |
| `docs/features.md`, `api.md`, `database.md` (versions), `architecture.md` | | Updated with each step (CLAUDE.md rule 10) |

New server pieces (all behind `requireSiteEditor` and the `x-mb` header): the menu structure in site globals (R2), versions
(R11), template apply and switch (R15), and Overview data. **No change to sign-in, roles or permissions.**

---

## 8. Versions

This answers the owner's open question ("can I go back to an earlier draft?"). **Yes, with a new table. It needs the owner's approval and a database-engineer migration.**

### 8.1 What is kept and when

| Kind | Created when | Kept |
|---|---|---|
| **Published** | Every Publish (the whole site: each changed page and the globals) | The last 30 publishes |
| **Saved** | The person presses **Save version** (with an optional note) | Until deleted by hand, at most 30 a page |
| **Checkpoint** | Automatically, at most one every 10 minutes while editing, and when the editor is closed after changes | The last 20 a page; oldest removed first |
| **Before a big change** | Automatically before **Restore**, **Change template** (6.9) and **Delete page** | The last 10 a page |

### 8.2 What the person sees

- **Page settings → Versions** (and the Overview's **Publish history**, for the whole site): a list grouped by day, each
  row a time, who, and a word for the kind (**Published**, **Saved**, **Checkpoint**, **Before restore**), plus the note. A
  **Preview** opens that version in a full-screen frame; **Restore this version** asks: "This replaces your draft with the
  version from Tuesday 24 November, 3:42 pm. Your current draft is kept as a version first, so you can come back."
- **Restore never publishes.** It copies the version into the draft and says so; the person presses Publish when happy. A
  restore is itself undoable (a "Before restore" version is saved first).
- A deleted page and its versions stay for 30 days (the existing soft delete), then versions go with it.

### 8.3 The schema need (for `database-engineer` to number and `chief-architect` to review)

One additive migration at the end of `MIGRATIONS` (never an edit of a shipped one):

```
site_versions (
  id INTEGER PRIMARY KEY,
  page_id INTEGER REFERENCES site_pages(id) ON DELETE CASCADE,  -- NULL = the site globals (theme, menu, footer)
  kind TEXT NOT NULL,            -- 'published' | 'saved' | 'checkpoint' | 'before-restore' | 'before-template' | 'before-delete'
  note TEXT NOT NULL DEFAULT '',
  doc TEXT NOT NULL,             -- the page document, or the globals, as JSON (already cleaned)
  meta TEXT NOT NULL DEFAULT '{}',   -- title, nav, seo at that time
  draft_rev INTEGER,
  publish_id INTEGER REFERENCES site_publishes(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)
-- index on (page_id, created_at)
```

- **Relation to `site_publishes`:** migration 48 says each `site_publishes` row stores "what was live before this Publish".
  Publish is not built yet, so semantics can still be chosen: recommended, `site_publishes` stays the site-wide publish record
  (who, when, summary) and `site_versions` is the authority for page content and for restoring; the architect may decide to
  reuse it.
- **Size:** a page document is capped at 300 KB and is typically 15 to 40 KB. With 60 pages and the retention above the worst
  case is large, so the table has a **size ceiling** (a setting, default 25 MB) and pruning removes the oldest checkpoints first,
  never published or saved versions. Rows are written only when the document actually changed.
- **Security:** versions hold already-cleaned documents; a restore runs `cleanDoc` again with the current context (an asset
  that was deleted or a form that no longer exists is dropped, not trusted), refuses a page with `[bracket]` placeholders on
  publish as usual, and is audited (`site.restore`, already named in plan.md). Routes need `requireSiteEditor`, the `x-mb`
  header and tests (unauthorised, wrong page, restore of a deleted asset, ceiling pruning).
- **Not destructive:** nothing existing is changed or removed. It does grow the database on the shared `/data` disk, which is
  why the owner approves it (CLAUDE.md rule 7: architectural change).

### 8.4 Where versions appear in the build

Page settings → Versions and "Save version" arrive in **R11** with Publish. Until then the **Save version** button is hidden
and **Undo** and the draft's autosave are all there is. Template switching (R15) depends on R11.

---

## 9. New build order

This **replaces W4 onward in plan.md section 15.** W1 to W3 stand. Each step is one small pull request on its own branch, passes `npm test`, updates its docs (CLAUDE.md rule 10), and is **reviewed by the `art-director` agent from real screenshots (1280 and 390 px, light and dark where it applies) before the owner sees it**. `accessibility-specialist` reviews R3, R5 and R9; `security-specialist` reviews R4's frame message change, R6, R11, R12 and R19. Hours are rough and agent-assisted; `senior-developer` re-estimates before starting.

| Step | What | Replaces | Owner can see when it lands | Hours |
|---|---|---|---|---|
| **R1** (built; see [features](../../features.md)) | The website space: Website menu replacing the Hub sidebar under `#/website/...`, routes, **Overview** (live laptop and phone previews, "Edit this page", status card) | | The new Website space | 8-10 |
| **R2** (built; see [features](../../features.md)) | **Pages** screen: tree with menu folders, "…" menu, search, large preview, reorder with keyboard alternative, menu structure in site globals | | Manage pages the SnapPages way | 12-16 |
| **R3** (built; see [features](../../features.md)) | **Full-screen editor shell**: top bar, rail, real-size canvas, Screen switch, Page and Theme tabs (Theme tab empty), Pages drawer with outline, close; Hub chrome hidden; today's panel carried across; phone "edit text" route | The editor no longer cramped | 20-26 |
| **R4** (built; see [features](../../features.md)) | Floating section and block toolbars, gutter icons, **Blocks drawer** (icon grid, current blocks plus Spacer and Icon), **Sections gallery** v1 (today's sections with themed thumbnails), Page settings drawer General tab | part of W4 | Feels like the reference builder | 14-18 |
| **R5** (built; see [features](../../features.md)) | Drag and drop for sections and blocks, "+" insertion points, in-place text with the rich-text toolbar, live-region announcements | W4 | **First hands-on try of the editor** | 16-22 |
| **R6** | Images: upload (resize, checks), **Images** screen, photo drawer (crop, focal point, description), Picture and Gallery blocks, section backgrounds, editor-only photo spots and type-led fallbacks | W5 | Your own photos on the page | 14-18 |
| **R7** | **Settings**: General (site name, logo, favicon, announcement bar, contact, social, app links) and SEO (title pattern, default description, share picture, share preview, Google Business guidance) | | The announcement bar and site basics | 8-12 |
| **R8** (built; see [features](../../features.md)) | **Theme**: tokens, the seven themes, fonts (free, self-hosted), contrast guard, **Theme screen** (cards with real thumbnails, Try it, Make my own), editor Theme tab | W6 part 1 | Switch themes and watch the whole site change | 18-24 |
| **R9** | Section variants from design.md, the Sections gallery to about 35 themed previews, effects (reveals, highlight, circle scribble, mosaic hero, marquee, grain and duotone) | W6 part 2 | A varied, crafted-looking page | 16-22 |
| **R10** | Hub live blocks 1: service times, find a campus, latest message and archive, watch live, events; Video; `data.js` | W7 | Real times and messages on the page | 16-20 |
| **R11** | **Versions and Publish**: migration for `site_versions` (needs approval), Save version, Versions tab, restore, publish check, `site.publish` audit | part of W8 | Publish, and go back to earlier drafts | 12-16 |
| **R12** (note: the public header draws the R2 menu, so it must show only published pages, escape every name and drop empty folders) | Hosts: test address, share links, staging with noindex, 404 page, redirects table, **Domain** settings screen | rest of W8 | **A real test site at its own address** | 16-20 |
| **R13** | Forms blocks: plan-your-visit routed to the scheduled First Impressions team chat, I'm new, any public Form; **Forms** menu link | W9 | Guests can say they're coming | 12-16 |
| **R14** | Life groups (with types), courses, Kids age groups, Leadership, Giving and App promo blocks | W10 | Groups, courses, leaders on the site | 14-18 |
| **R15** | **Template engine**: `templates.js`, first-run picker, apply, switch (look only and rebuild with Parked), plus **Open Doors** | | Pick a complete site | 18-24 |
| **R16** | Template **Story** | | A second, different site | 8-12 |
| **R17** | Template **Bold** (video and mosaic hero, marquee, duotone) | | | 8-12 |
| **R18** | Template **Colour Blocks** | | | 8-12 |
| **R19** | Cache, ETag, site CSP and headers, limiter, sitemap, robots, JSON-LD, Open Graph, page-weight meter, speed and accessibility pass | W11 | Fast pages, good sharing previews | 12-16 |
| **R20** | Redirects UI and CSV paste, Missing pages list, Subsplash move-in checklist and go-live runbook | W12 | Old addresses mapped | 8-12 |
| **R21** | QA regression, security fixes, release checklist, staff guide (`training-writer`) | W13 | Ready to decide on going live | 8-12 |
| | **Total** | | | **about 265-360** |

Notes:

- The old plan had 177 to 235 hours for the whole of W1 to W13; roughly 100 to 150 more hours here is the price of the
  space, the full-screen editor, the gallery, versions and four complete templates. `senior-developer` should re-estimate.
- **R3 as built** (what differs from section 3, and what is left for R4 onward). The rail has **Sections** (today's picker), **Pages**, **Edit** (today's panel, a 340 px drawer on the right that opens when something is selected) and **Screen**; Blocks and Settings arrive with R4. **Save version** and **Publish** are not in the top bar yet (R11); Preview opens the draft in a new tab and does not yet follow the Screen. Desktop is offered when the area beside the rail is at least 1100 px (the site's own laptop breakpoint), not the window. The phone fold line and its warning wait for R4's frame-reported rectangles. Floating toolbars, the gutter, the Blocks drawer, drag and drop and the Page settings drawer are R4 and R5. The frame message protocol changed in two small ways, for `security-specialist`: the `scale` message and field are gone (the page is never scaled), and the canvas script now also forwards **Enter**, **F6** and **Ctrl+/** to the editor (the editor still checks the origin, the source window and a fixed list of key names).
- **R4 as built** (what differs from sections 3.5, 3.6, 4.1 and 5, and what is left). **Built:** the floating section and block toolbars; the gutter pill; the **Blocks drawer** (icon grid with Basics and Extras, search, a tile adds after the selected block); **Spacer** and **Icon** (a fixed list of 24 symbols, a caption, three sizes); the **Sections gallery** v1 (today's seven sections, drawn live by the renderer in inert sandboxed frames, with categories All, Start here, About, Next steps and Basics, search and “Keep this open to add several”); the **Page settings drawer, General tab**. **Differences from the plan:** (1) selecting no longer opens the Edit panel by itself (it covered the gutter and toolbars); **Edit** on the toolbar, Enter or the rail's Edit opens it. (2) The section toolbar's **Style** is the small pop-up (layout, colours, space, jump-to name); the section's **Width** is in the gutter, as planned; the block toolbar's Style lists the block's own style choices; words and links stay in the panel. “Show on phone and laptop” waits for a field to hold it. (3) The gutter has **Width, Move up and Move down** only; **Copy to another page** and the drag handle come with R5, and so does the block toolbar's drag handle. (4) The Blocks drawer **stays open** after a page click (3.3 says so; 3.4's “a click closes the Blocks drawer” is not followed); the Pages drawer still closes. There is no “Pin”. (5) The gallery shows the seven sections that exist (so its categories are the four they use, plus All); the other 20-odd sections arrive with their steps, and its pictures use the default site look until themes (R8). The “disabled with a reason” state for sections that don't fit (one hero) is not needed yet. (6) **Page settings, General**: title, address (live check), in the menu, menu name and folder. **Not yet:** main next step, “hide this page for now” and campus (they need a place to be stored), the **Search** and **Versions** tabs (shown, disabled). It saves through the existing `PATCH /site/pages/:id` and `PUT /site/menu` (with the menu's `rev`); there is no migration. (7) “+” insertion points between sections and blocks, and the phone fold line, are not built. (8) An Icon is decoration (`aria-hidden`); its caption is the words. **Review fixes (PR #198):** see the “Review fixes” sentence in the features row (hover, block toolbar position, gallery samples and search, panel no longer duplicating the toolbar, outside-the-frame gutter, Icon grid, Page settings `from` check, focus after redraw, 24 icons). **Frame protocol, for `security-specialist`:** one new frame-to-editor message, `rects` (numbers only, token on it, strictly checked by `cleanRects` and only for ids on the page, never any HTML), described in security.md; the R3 token, origin and source checks, the key list, the held-key guards and the Delete focus rule are unchanged. The editor-to-frame messages are unchanged.
- **R3 is the owner's make-or-break step**: it must look right before anything else is built on it. The art director reviews it with
  the existing starter pages and Meadowbrook's real photos (which the owner supplies), at 1280 and 1440 px, tablet and phone.
- The four template steps (R15 to R18) are each reviewed by the art director with **real photos for that church** and again with
  **no photos at all** (the fallback look), at 1280 and 390 px, because the no-photo state is what a new church sees first.
- **Parallel work:** R10 can start after R4 (it needs only the renderer and registry). R16 to R18 are independent of each other after R15.
- **R5 as built** (what differs from sections 3.5 and 3.8, and what is left). **Built:** drag and drop for sections (the gutter's handle) and blocks (the block toolbar's handle, into any section or column), with one accent drop line, a name tag that turns into the reason when a drop is refused, auto-scroll at the top and bottom edge, **Esc to cancel** and one undo step per move; “+” insertion points between sections (opens the Sections gallery at that place) and between blocks (opens the Blocks drawer aimed at that gap); **typing in place** for headings, text blocks and button labels (second click, F2, or Edit on the toolbar) with a small formatting bar (bold, italic, link, bulleted and numbered lists, Done) and a link box that checks addresses like every link field; plain-text paste; one undo step per pause in typing; announcements for every move, drop, insert, duplicate and format change (“Moved Kids above Plan your visit.”, “Added Spacer between Heading “Sundays” and Text.”, “Bold on.”). **Differences from the plan:** (1) The formatting bar **replaces** a text block's toolbar while it is typed in (one bar at a time) and goes in the empty space **beside** the words, standing on end when the room is narrow, and above or below only if neither fits; it never covers the words it formats at 900 or 1280 px, but a very full page can still make it sit above. (2) Edit on a block that has words **types on the page**; Enter and the rail's Edit still open the panel (links, picture and the rest are there). (3) The “+” between sections and blocks is a **pointer helper**; the keyboard and screen-reader way to the same two places is the “+” (add after) on each selected item's toolbar, the rail's Sections and Blocks buttons, and the outline. (4) Dragging is **within a page** only: Copy to another page is not built. (5) Typeable fields are a heading's words, a text block's body and a button's label; a picture's or icon's caption, a heading's small line above and links are in the panel. (6) Dragging uses a clear sheet laid over the canvas for its length (the canvas is a frame from another origin and takes over the mouse otherwise). **After review (PR #199):** `text` is taken only for the field the frame said it is typing in; no length cut splits a character, and a paragraph longer than one run becomes several runs instead of being cut; a redraw in the middle of typing sends the words and “stopped typing” first. A formatting button leaves the keyboard on the bar (only Done, Esc and a closed link box go back to the words); the typed words are a named text box; after typing the keyboard goes to the block and “Finished typing. <block> is selected.” is said; blocks have Move up and Move down on their toolbar; the link box has a visible label, `aria-invalid` and a clearer refusal; the formatting bar prefers below the words over above; the refused drop line is a fixed red with its halo, drop lines have end caps, the section “+” is an “Add section” pill; a columns block no longer refuses a drop over its own columns; “This section is full (30 blocks).”; the drag tag floats above the pointer; reduced motion slows auto-scroll. **Left as it was:** the section toolbar can still cover the section's name label in a narrow (900 px) window (the label's width is not known to the editor; a fix would move the whole bar), and the link box does not stand on end (it needs its width). **Not tested here:** a real touch screen, Safari, Firefox, a screen reader, and the 200% text-zoom band. **Frame protocol, for `security-specialist`:** frame to editor, `edit`, `text`, `ptr` are new and `rects` now lists every section, block and column; editor to frame, `edit`, `format`, `drag`, `scroll`; one more plain script, `site/edit-rich.js`, in the canvas page; `F2` and Ctrl+K joined the key list. **A `text` message carries plain lines and mark ranges, never HTML**, and goes through `cleanTextMessage` and `cleanDoc`; see security.md. The CSP and sandbox are unchanged.
- **R6 as built** (photos; migration **52**). **Owner decisions applied:** 10 MB largest file someone may choose; only resized copies are stored (never the original); 500 photos per church site (“212 of 500”, a kind message when full that suggests deleting unused ones); no Meadowbrook (or any) photos ship in templates or seeds. **Resizing and metadata, for `security-specialist`:** the Hub has one dependency and Node has no image decoder, so the **browser** shrinks each photo (createImageBitmap with its orientation, canvas, WebP at 0.8 or JPEG on white where WebP isn't offered, longest side 1920 and 800, never enlarged), which drops EXIF/GPS before the photo leaves the device; the **server** then reads each file as a container and rebuilds it from an allow-list (`server/site/images.js`), so metadata is removed even from a hand-made request. Pixels are never decoded or re-encoded on the server, so a colour profile is dropped (browsers treat untagged files as sRGB) and EXIF orientation is not kept (the browser has already applied it). **HEIC:** not decoded on the server; it works where the browser can open it (Safari/iOS) because the browser re-draws it before upload, and elsewhere says how to save a JPEG. GIF, SVG, AVIF and animated WebP are refused (an animated PNG keeps its first frame). **Differences from the plan:** (1) the library is a flat count (500), not a megabyte meter; (2) **crop** is stored on the photo as a default shape applied on the page (a picture block set to “As it is” uses it); the original is never cut and there is no per-use crop yet; (3) the **focus point** is on the photo (used by Picture and Gallery) and per section for backgrounds, in steps of 5, because the page's CSP forbids inline styles, so focus and cover strength are fixed classes in `site.css`; (4) every section layout may have a background (not only Big welcome); a dark or light cover also flips the words to the light or dark colours; (5) **tapping a gallery photo** opens the large copy in a new tab (a pop-up viewer needs a script file, which comes with effects, R9); (6) the guarded file route serves the website team only (a signed-in editor, or a 6-hour signed link per photo, because the preview and the editor canvas are sandboxed documents that carry no cookie); **public serving of published photos is R12**; (7) the “photo checks at the time of choosing” are only a “this photo is small” note for now (blur and flyer checks are later); (8) **Publish warnings** (shown in the Overview now) gained: a gallery photo with no words, a gallery with fewer than three photos, and a background cover that is too light. **Editor-only spots:** an empty Picture or Gallery draws a flat labelled spot in the editor; the published page and the preview draw nothing there; the Sections gallery draws a flat “Your photo” sketch. **Frame protocol:** unchanged (no new message, nothing for `security-specialist` to re-read there); photos reach the frame only inside the HTML the editor draws from the validated document. **Review fixes:** delete protection also counts the published copy and deleted pages’ drafts; rollback snapshots (`site_publishes`) are left for R12 to count. **Left:** public serving and caching (R12/R19), a pop-up viewer, per-use crop, blur and text-heavy checks, `site_versions` awareness of photos (R11), the Theme-driven image treatments (R8/R9). **Not tested here:** a real iPhone or Safari, a real camera, a screen reader, 200% zoom.
- **R7 as built** (Settings; **no migration**). **Built:** General (site name, logo, favicon, announcement bar with a live strip, contact, social links, app links, the “Powered by Steeple” switch) and SEO (title pattern, default description with a length hint, share picture and share preview, hide from search, Google Business guidance), stored per church in the `settings` table as `site_settings` (one document with a `rev`), checked by one shared pure function on both sides. The preview page and the editor canvas draw the **announcement bar** above the page (escaped, no script, closes with a hidden checkbox) and use the **title pattern** and **favicon**. **Differences from the plan:** (1) no “test address and link-sharing” yet (R12) and no Domain screen; (2) “Powered by Steeple” is a **switch** (decision 8: shown by default, any church can turn it off) rather than read-only; (3) the bar’s link text is always “Learn more”; the whole message is not the link; (4) closing the bar is not remembered between visits (that needs a script file on the public host, R12/R19; the preview has none), so it comes back on the next page load; (5) the footer, header and Contact blocks that *use* the contact details, logo and social links arrive with themes and blocks (R8, R14); the values are stored and validated now; (6) the share picture, description, `noindex` and title pattern are stored and shown in the preview and in the share-preview card; they reach the public page's head with R19; (7) Settings does not warn when the site name differs from the church’s name. **Frame protocol:** unchanged; the bar sits outside `main`, which is all the frame redraws. **Left:** the above, plus per-page SEO in Page settings. **Not tested here:** a screen reader on the close control (a visually hidden checkbox labelled “Close this announcement”, with a visible “×” label that is hidden from assistive technology), real search or sharing previews.
- **R8 as built** (Theme; **no migration**). **What R8 is:** the plan’s R8 is the **Theme** step (tokens, the seven themes, free self-hosted fonts, the contrast guard, the Theme screen and the editor’s Theme tab). R7’s report expected “site header, site footer and a Contact block” from R8; the plan assigns the **header and footer choices** to the Theme tab (3.7), so the header and footer are drawn (they have to be, for the choices to show), but the **Contact block belongs to the “Reach us” section (R9)** and is not built here. **Built:** `public/js/site/theme.js` (seven starter themes with the design’s values, twelve fonts, `derive` for the readable shades, `cleanLook`, `themeCss`); the stylesheet at `/site/theme.css` and the fonts at `/site/fonts/`; `chrome.js` (header and footer); the Theme screen; the Theme tab with five drawers and theme-level undo; saved themes (up to 12). Stored as `site_theme` in `settings`. **Differences from the plan:** (1) tokens keep the existing `--c-*` and `--f-*` names (the five colour schemes are the tones: Page, Soft, Contrast, Brand colour and Tint, relabelled because a dark theme’s page is dark) rather than the `--w-*` names in design.md; (2) the stylesheet is a separate **linked file** (`style-src 'self'`) with a signed address for the sandboxed pages, not an inline hashed style; (3) **header “Over the photo” and “Split”** and the hero treatments wait for R9, so Daybreak and Signature start from the Classic header and Studio from Classic too; the footer “Big sign-off” shows the site’s name large instead of a fixed phrase; (4) there is no header button (the page’s main next step has nowhere to be stored yet) and no search; (5) the “Powered by Steeple” credit is text until the Steeple address is decided; (6) **Motion** only sets hover timing today, real effects are R9; (7) Archivo is not offered in its condensed width, and fonts are not preloaded; (8) the theme applies to the preview at once; **publishing it with the site is R11**, and the public site’s own stylesheet is R12. (9) The editor shows the theme after each saved change by loading the canvas page again (the frame protocol is unchanged); the reader’s place is put back using the frame’s existing `scroll` message, driven by the item positions it already reports. While a Theme drawer is open the page sits beside it (laptop widths) instead of under it. **Frame protocol:** unchanged (a test checks that `edit.js` knows nothing of themes and that the frame-to-editor message types are the same). **Review fixes (art director, security, accessibility):** the brand-colour sections now differ by theme (a `band` per starter theme: full colour, a deep shade of it, or a stronger tint; Signature keeps off-white buttons on its full band); Signal starts from the Classic header; the header always has a native Menu button on a phone (the menu is inline from 760 px for Classic and Centred), the panel opens in the page under 760 px and closes with the same button, **“Escape to close” would need a tiny script on the public site and waits for an owner decision**; the sticky header applies only from 760 x 640 px; footer links are plain text-coloured with 44 px targets, the Columns footer has its own grid and the Centred one stacks, the Big sign-off drops the logo column; Studio’s underline buttons have no side padding; a thin rule in the second colour sits under section headings when one is chosen (Chapel); a lone last gallery tile on a phone spans the width; the stylesheet’s signing name is now `css:theme` (no photo name can contain a colon); an email with `? # & = % /` before the @ is refused; the second colour falls back to the accent where it would be fainter than 3 to 1; the guard notes are firm and say once when buttons and links moved opposite ways; the Theme tab keeps focus across saves, says each saved choice aloud, and marks a bad colour code invalid with the message under the box; error pop-ups are cleared when the screen changes; the Theme screen’s pictures show the theme’s own page colour while they load and are cropped to the header and the first sections. **Not done:** the footer’s address and service times (R9/R14, they need the live campus and times blocks); a possible Studio gallery layout bug could not be reproduced (the starter pages have no gallery); the smoke fixture’s test content is only used by tests (the Theme checks write a church-like Home first and put the old one back). **Left:** the above, and a real iPhone, a screen reader, and 200% zoom were not tried.
- **Order within the owner's path:** try the editor feel after R5, see photos at R6, see the test site at R12, pick a template at R15.
- Steps R11 and R12 need the owner's decisions on the version table (11, decision 2) and on the test address (plan.md D3).
- Before any step starts, plan.md section 15 and the plan's "Steps" table are updated to point here (a one-line change in plan.md).

---

## 10. The art director's checklist, applied

| Checklist item | How this spec answers it |
|---|---|
| Stand-ins shown as design (gradient boxes, blobs, stock-looking filler) | No photos shipped; empty photo spots are flat, labelled and editor-only; the public site and the template previews use type-led fallbacks, never an empty box; the gallery sketches are plainly layout sketches |
| Stock copy | Starter copy is plain and descriptive from the shared bank, no slogans; `[brackets]` for facts only the church has; headlines like "Welcome to {church}" and "This Sunday" say what is there |
| Sameness | Four templates with different section variants, tones, rhythm, header, footer, type and image treatment; no template is "three cards under three cards"; Story is single-column, Bold is full-bleed, Colour Blocks alternates saturated blocks, Open Doors is photo-led |
| Default palettes and looks | Neutrals are tuned (no cream and terracotta, no near-black with one acid accent); the accent is always the church's own colour, shade-adjusted; example brands are for testing contrast only |
| Weak type | Each template has its own heading and body pair, a scale (1.25 or 1.333), weight and leading decisions, a 62 to 68 character measure for text, balanced headings |
| Motion for its own sake | Calm in three templates; Bold is Lively but follows design 9.1: reduced motion shows the final state, pause buttons on anything moving, at most two moving things a page |
| Sloppy detail | One icon set, one button height (48 px) per row, 44 px targets, focal points, text over photos always through a checked overlay |
| Builder chrome | The editor uses the Hub's tokens and patterns (tabs as `.seg`, dialogs, `md-panel`), controls float on the section instead of crowding it, and the page is shown at real size |

---

## 11. Owner decisions

| # | Decision | My recommendation |
|---|---|---|
| 1 | Approve the rework: the Website space, the full-screen editor and the new build order (R1 to R21) | Yes |
| 2 | **Versions**: approve the new `site_versions` table, the retention (30 publishes, 30 saved and 20 checkpoints a page) and the 25 MB ceiling (section 8) | Yes |
| 3 | **Photos** in templates: A (the church's own plus type-led fallbacks), B (bundle CC0 only) or C (commission later) | A. Do not bundle photos of people; if any are bundled, CC0 only and read each licence first |
| 4 | **The four templates**: Open Doors, Story, Bold, Colour Blocks. Swap or drop any; add Chapel (traditional) as a fifth later? | Approve four; add Chapel after launch if traditional churches ask |
| 5 | **Standard pages**: add Students and Life groups pages to the starter set (twelve instead of ten) | Yes |
| 6 | **Left out of version 1**: Code block, page passwords, blog, file uploads (Downloads) and font uploads | Agree; revisit with a security review |
| 7 | **Phone**: no page builder under 700 px, but Overview, Pages, Images upload, announcement bar, Publish and an "edit text" route | Yes |
| 8 | **Powered by Steeple** credit: always shown, or removable on a paid plan (open since design.md question 3) | Decide before the footer is built (R8) |
| 9 | **Theme per page**: not offered (one theme per site) | Agree |
| 10 | **Store badges** in the App promo block: plain buttons for now, or the official badge artwork under each store's rules | Plain buttons first |

**Recorded 30 November 2026 (owner):**
1. Rework and build order R1–R21: **approved**.
2. Versions (`site_versions`, retention and 25 MB ceiling): **approved**.
3. Photos: **option A**. No Meadowbrook photos in any Steeple template, ever. The owner may later **buy stock photos** for the templates; before any bundled photo ships, its licence must allow use inside a product given to many churches (often an "extended" or redistribution licence), and no recognisable people without model releases.
4. The four templates: **owner wants to see them first.** Visual previews of all four home pages are being made (art-director reviewed) before this is decided.
5. Students and Life groups pages (twelve standard pages): **approved**.
6. Left out of v1 (Code block, page passwords, blog, file and font uploads): **agreed**.
7. Phone (no page builder under 700 px; quick edits only): **agreed**.
8. "Powered by Steeple": **decided**. Shown by default as a small, quiet footer link; any church can turn it off in Settings at no extra cost.

Still open from plan.md and unchanged: test address and DNS (D3), maps (D9), spam service (D10), visitor numbers (D11), Cloudflare at go-live (D12).

---

## 12. Handoff

```
Summary: Rework spec for the website builder. A routed Website space (Overview, Pages, Theme, Images, Settings,
  Forms link) reached from Online -> Website; a full-screen editor (top bar, left rail, real-size canvas,
  Screen switch, floating section and block toolbars, Blocks / Sections / Pages / Page settings drawers with
  General, SEO and Versions, keyboard and accessibility rules, behaviour below laptop width); the block library with
  Hub live blocks (Life groups with types, courses, giving, plan-your-visit, app promo) and the reasons for no Code
  block; a section gallery with no lorem ipsum or stock photos; four complete starter templates (Open Doors, Story,
  Bold, Colour Blocks) with themes, page stacks, photo slots, safe no-photo fallbacks, and first-run and
  switch-later flows; what carries over from W1 to W3 and what changes; the Versions schema (needs approval); and a
  21-step build order replacing W4 onward.
Files: docs/plans/website/rework.md (new). Read: CLAUDE.md, docs/design-system.md, docs/plans/website/plan.md and
  design.md, .claude/agents/art-director.md, public/js/site/registry.js, public/js/contrast.js, server/db.js
  (migrations 47, 48), the mbclife inventory.
Decisions needed: owner decisions 1 to 10 in section 11, especially 2 (versions table), 3 (photos), 4 (templates).
Next: owner reviews; chief-architect reviews sections 3.5 (frame message), 6.9 (doc additions `slot`, parked) and 8.3;
  database-engineer numbers the versions migration; security-specialist notes the flagged items; art-director reviews R3 first.
Evidence: contrast figures for the four templates computed with public/js/contrast.js (example brand colours only).
  Not checked: the five reference sites (hosts not reachable from this session), any browser run, Meadowbrook's real
  photos or brand files, the in-progress Hub sidebar rework, current licence terms of any photo service.
```
