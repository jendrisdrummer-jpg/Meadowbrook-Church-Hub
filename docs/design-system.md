# Design system and UI conventions

How the hub and the app look, read and behave. Keep new screens consistent with this; change the
system itself only with a reason (UI/UX Specialist, approved by the owner). CSS:
`public/css/app.css` (hub, shared), `member.css` (member app), `checkin.css` (tablet).

## Principles

1. **Simple, calm, obvious.** One primary action per screen. Show what matters first; put the rest
   one tap away.
2. **Built for real church people**: staff on laptops, volunteers on phones, greeters on tablets.
   Assume people are busy and not technical.
3. **Phone first for anything a volunteer or member touches.** No sideways scrolling, tap targets
   at least 44px, forms that work with a thumb.
4. **Plain words.** Say what happens, in the church's language ("Can't make it", "Away dates",
   "Order of service"), never developer words ("entity", "record", "sync failed: 500").
5. **Consistent over clever.** Reuse a pattern below before inventing a new one.

## Look and feel

Warm and editorial, but plain to use. Light mode is **ivory and cream** (page `#f3ede4`, cards
`#fbf8f3`); dark mode is **warm charcoal** (page `#1c1915`, cards `#25211c`). The church's **brand
blue** is the one accent: primary buttons, links, the selected tab, the current nav icon, focus
rings, charts. Status colours are muted: **sage** for good, **amber** for warnings and open
positions, a soft red for problems. Cards have a 16px radius, 20px padding, a hairline border and
a soft warm shadow (none in dark mode). Controls have a 10px radius.

## Type

Fonts are self-hosted in `public/fonts/` (latin subset, woff2, `font-display: swap`); no CDN and
no request to a third party. Fallbacks: `Iowan Old Style`/Georgia for the serif, the system UI
stack for the sans, so layouts survive a missing file.

| Font | Files | Used for |
|---|---|---|
| **Fraunces** (variable weight 400-600, plus italic 400), `--serif` | `fraunces-roman.woff2` 66 KB, `fraunces-italic.woff2` 41 KB | Page titles (`h1`, 30px; 26px on phones), card and section headings (`h2`, 18px), big numbers (`.stat b`, widget `.w-big`), the avatar initials on a profile, the brand mark letter (shown only when no app icon is uploaded; with one, the sidebar corner shows the church's logo from Settings → Church), the dashboard greeting (44px, the name in italic). Never body text, buttons, table cells or fields. |
| **Inter** (variable weight 400-700), `--font` | `inter.woff2` 47 KB | Everything you read and click: 14px body (15px on phones), 13px small text, controls at weight 550. |

Total 158 KB (154 KiB), cached for the check-in tablet by the service worker so it looks the
same offline. Licences: `public/fonts/OFL-Fraunces.txt` and `public/fonts/OFL-Inter.txt` (SIL Open
Font Licence 1.1; free to self-host and ship).

**Small labels.** Table headers, nav group names, calendar weekdays and menu headings use Inter
11px, weight 650, uppercase, 0.12em tracking, in `--muted` (one rule near the top of `app.css`).
There is no monospace font: spaced caps are used sparingly and never for sentences or names.

**Dashboard greeting.** `js/greeting.js` `greetingForHour(hour)` (tested in `test/greeting.test.js`):
5:00-11:59 "Good morning", 12:00-16:59 "Good afternoon", otherwise "Good evening", from the
device's local time and the person's first name. `home.js` adds `.greeting` to the title.

## Tokens (CSS custom properties in `:root`)

| Token | Light / dark | Use |
|---|---|---|
| `--accent` (#135fd1 default) | brand blue | The church's brand colour (Settings → Church), set at run time by `js/theme.js`. Buttons, links, selection. Never hard-code a blue. |
| `--accent-text` | = accent / accent mixed 60% with white | Blue text and icons (links, current tab). Derived, so a church's own colour keeps working. |
| `--accent-soft`, `--accent-ink` | 10% accent on card (22% on dark) / white | Tinted backgrounds, text on accent |
| `--bg` | `#f3ede4` / `#1c1915` | Page and sidebar |
| `--panel`, `--panel-2` | `#fbf8f3`, `#efe8dd` / `#25211c`, `#201d18` | Cards and inputs; table header, inset areas |
| `--hover`, `--sel` | `#f0e9de`, `#ece4d6` / `#2f2a24`, `#332d26` | Hover; selected nav item or row |
| `--line`, `--line-2`, `--line-input` | `#e2d9ca`, `#d0c5b2`, `#8a7f6e` / `#383128`, `#4d463c`, `#8a8070` | Hairlines; button borders; input and checkbox borders (3:1) |
| `--text`, `--text-2`, `--muted` | `#1e1a16`, `#4a433a`, `#6b6256` / `#f1eadf`, `#c9c0b2`, `#a39a8b` | Main, secondary, quiet text (muted is at least 4.5:1 on every surface) |
| `--good` / `--warn` / `--bad` (+ `-soft`) | `#3f5c3b` on `#e3ebdb`; `#7a5200` on `#f7ebc4`; `#b3342a` on `#f8e3dd` / `#a5c29c` on `#26302a`; `#e3b057` on `#33291a`; `#f08278` on `#3a211e` | Status text and tints (pills, alerts). Fills for bars: `--good-fill` (sage), `--warn-fill` (amber) |
| `--on-bad` | `#fff` / `#1a1512` | Text on a solid `--bad` fill (error toast, bell count); white on dark-mode `--bad` is only 2.6:1 |
| `--kids` | sage | Kids series in charts |
| `--radius` 16px, `--r-ctl` 10px | | Cards; controls |
| `--shadow`, `--shadow-pop` | warm brown, soft / none in dark | Cards; menus |
| `--font`, `--serif` | Inter, Fraunces | See Type |

Measured contrast (default accent): body text 13-16:1; muted on page 5.2, on table header 4.9, on
selected row 4.7; accent text on card 5.5, on page 5.0, on selected row 4.6; white on accent 5.9;
status pills 4.9-7.2; input border 3.7 (4.1 dark); dark accent text 5.0-6.5. Status always carries a
word or icon, never colour alone. Focus: `:focus-visible` draws a 2px `--accent-text` ring.

**Brand palette (WD1):** Settings → Church has the primary colour (the rule below) and, under it, “More colours (optional)”: secondary, accent, dark and light, each a native colour input (56 x 44 px) with the words “Worked out from your primary” until chosen, a Clear button (44 px), and a two-band preview (`.pal-preview`, light band with a link and an accent button, dark band with a secondary chip). Fill rules live in `public/js/palette.js`, pinned by `test/brand-palette.test.js`. The line “Your primary colour also changes how the Hub and the member app look.” sits beside the primary picker. The Hub and the app use the primary only; secondary, accent, dark and light are for the website (WD2 onward) and are not contrast-checked in Settings (the website enforces readability when it uses them).

**Brand colour rule:** the church's colour must give 4.5:1 for white text on it (primary buttons),
for itself as link text on the light selected-row surface (`#ece4d6`), and, after dark mode's 60%-white
lightening (`--accent-text`), on the dark selected-row surface (`#332d26`). Settings → Church checks
this live (`public/js/contrast.js`, tested in `test/contrast.test.js`) and warns under the picker with a
swatch and a one-click "Use #xxxxxx" shade (same hue, lightness adjusted). Saving a low-contrast colour
is still allowed: it is the church's choice, but it is warned. Never hard-code text colours over `--accent`;
use `--accent-ink`.

**Dark mode:** `html[data-theme="dark"]` and `data-theme="device"` (follows the OS). The choice (Light, Dark, Match my device) is **per device**, stored in `localStorage` `mb.themeChoice` and applied by `js/theme.js` (`window.mbTheme.get/set`); it is never saved to the account, and with nothing stored the page uses `device`. Pickers say “On this device” beside Appearance. Every new
colour must come from tokens so both themes work. Check both.

Breakpoints in use: `820px` (hub switches to the phone layout with bottom navigation), `900px`,
`520px`. The member app is a single 640px column, centred on wide screens.

## Building blocks

Use these before writing new CSS.

| Need | Use |
|---|---|
| Container | `.card` (with `.card-head` for a title row), `.grid.two` for two columns that stack on phones |
| Buttons | `.btn`, `.btn.primary`, `.btn.ghost`, `.btn.small`, `.btn.danger`; `.icon-btn` for icon-only (always with `aria-label`) |
| Status | `.pill` (+ `.good` sage, `.warn` amber, `.bad`, `.info`), `.alert` (+ `.good`, `.bad`). Neutral pills have a hairline; sentence case. |
| Tabs | `.tabs` with buttons (`.on` = current) in the hub; `.seg` segmented control in the app |
| Forms | `.form` grid with `label.field` (label text, then the input, then `span.muted.small` help); `label.check` for checkboxes; `.switch` |
| Lists | `table.list` (rows become clickable with `.clickable`), `.m-list` in the app |
| Chips | `.chip` (`.on` selected); `chips()` in `lib.js` for an editable list |
| Dropdowns | Every `<select>` is drawn by the app (`appearance: none` and the `--chevron` image, per theme), so Safari matches other browsers. A page's main filter uses the larger `.sched-pick` (label, `.pick` wrapper, optional `.dot`, the `down` icon), as on the Volunteer schedule and Who's serving. Prefer a dropdown to a row of chips when the list can grow |
| Progress | `.meter > span` (accent; `.good` sage when full, `.warn` amber) |
| Empty states | `.empty` / `.m-empty` with one helpful sentence and, when possible, the action |
| Icons | `icon(name)` from `lib.js` (Lucide-style inline SVG). Add new icons to `PATHS` there. |
| Dialogs and feedback | `dialog()`, `confirm()`, `toast()`, `toastAction()` (undo), `pickPerson()` from `lib.js` |
| Page frame | `setTitle(title, actions)` in the hub puts the title and the page's buttons in the top bar |

Member app home screen widgets have their own system (`js/app-widgets.js`): each card is **full or half width**
(`WIDGETS[type].full` / `.half`, drawn from the SIZES grid cells; older saved sizes S/M/T/W/L/F are mapped by `normaliseSize`),
on a four-column grid. **Highlight** (the church color, `st-accent`) replaces the old looks; a saved Custom color keeps drawing.
Every card has an **audience** (`AUDIENCES`: Everyone, Visitors, Signed in, Leaders, Staff) shown as a `.b-tag` in the App Builder (it reads as the levels when a church chose its own set, `.b-tag-custom`); `canSeeCard` decides who gets it.
Quick links and Quick actions are `.w.w-bare` cards (a `.w-sec` heading and a row of `.w-quick` tiles on the page itself, 44px+ high); Needs your attention, Bible studies and Life groups use `.w-attn` tiles (the staff cards Last Sunday, Bible studies and Life groups also show a kind sentence when there is nothing to count, and Last Sunday uses `.w-stat` for the big number and `.w-rows` for one line per campus); Quick links tiles are 2 to 6 and wrap on the `.w-quick` grid; in the App Builder the tile editor reuses `.b-ll` rows and the `.b-icon` icon picker; the `.b-tag-staff` tag marks Staff cards; services use `.w-svc` with a `.w-meter`; **Please reply** is `.m-reply-card` (one `.m-req` row per request, Accept and Can't make it 44px). The Home header is a small uppercase `.m-eyebrow` (the date, or "Welcome") over a serif `h1` whose name is italic in the accent. In the real app (not the App Builder

**My teams (member app, `member/my-teams.js`, classes `.mt-*`):** a chip picker (`.m-chips`, 44px), an optional full-width **Message {team}** button (`.mt-msg`), a **Needs you** card (`.mt-needs`: groups `.mt-group` with an `h3`, one `.mt-block` per team with its Remind or Send button, `.mt-gap` rows with a bold date and role, a status pill and a 44px action, and `<details class="mt-more">` “See who” / “Show all N” rows 44px tall), then **Coming up**: one `.card.mt-svc` per service with a header (date and time, campus only when there are several, pills for open and waiting or a green Filled), a `.mt-team` per team and a `.mt-pos` per role listing `.mt-person` rows. Status is always words as well as colour (Accepted with a check, Waiting for a reply, Declined, dashed Not asked yet, amber Open spot). Names and role names wrap (`hyphens: manual`); every row is a wrapping flex so nothing scrolls sideways at 320px with 130% text. When nothing needs the leader a green check and a kind sentence replace the groups. The UI smoke checks this screen at 390px in light and dark and at 320 and 360px with 130% text for no overflow, 44px targets and the Remind, Find a replacement and Send dialogs.
**People lookup (member app, `member/people.js`, classes `.pp-*`):** a search card (`.pp-search`, a 16px `type=search` field) over a `.m-list` of people (`.pp-list`, rows at least 56px: avatar, bold name, the household in muted text, a chevron), a hint or a kind “No one found” note under it. The person card (`.pp-card`) has a 72px avatar and the name in a serif `h2`, then **Call / Text / Email** as an equal-width row of 56px buttons (`.pp-actions`, icon over label; 1, 2 or 3 columns by `data-n`, so no button sits alone), then the details written out (`.pp-contact`, wraps anywhere so long emails never push the page sideways); Household, Teams and Groups are separate `.card`s of 44px rows (`.pp-lines`, a colour dot or icon, bold name, muted role, a Leader pill); **Open in Hub** is a full-width 44px button. Names wrap and never hyphenate. The `mail` icon was added to `lib.js`. The UI smoke checks the screen at 390px in light and dark and at 320 and 360px with 130% text.

**Small phones and larger text (320 to 390px, text up to 160%).** Names never auto-hyphenate (`hyphens: manual`); the Home greeting is `clamp()`ed and held to two lines; the date in the header has a long and a short form (`.d-long`, `.d-short`: "Wed, Dec 2" at 440px and under) and never wraps. Quick tiles stack the icon over a label that may wrap (`overflow-wrap: anywhere`) and fit their columns to the tile count with `data-n` and container queries in rem, so larger text folds the grid sooner: 2 gives 2 columns, 3 gives 3 (2 and a full-width one when narrow), 4 gives 4 across if they fit else 2 by 2, 5 and 6 give 3. No tile sits alone on a row. Service rows keep the title and campus line on one line with an ellipsis (the full text is in `title`) and the pill wraps beneath on narrow rows. The Welcome hero's big time is `clamp()`ed so it stays on one line. The UI smoke checks Home at 320 and 360px at 100% and 130% text for no sideways scroll and no overflow in these parts.
preview), a Medium or Square button tile left alone beside an empty half (say "Give" for a visitor, when Serving is
hidden) is drawn Wide instead (`widenLoneButtons` in `member/widgets.js`), so it never sits tall and half-empty.

## Patterns

- **Page:** title + actions in the top bar → optional `.tabs` → cards. Search and filters sit
  above the list they filter.
- **Editing:** a dialog for small objects; a page with a **Save** button for big ones. Warn before
  leaving with unsaved changes when losing work would hurt.
- **Destructive actions:** `confirm()` that names the thing and the consequence, the red button
  says the verb ("Remove", "Delete"). Prefer hide/archive over delete for anything with history.
- **Lists:** newest or soonest first, with a sensible `LIMIT` and a search box once lists get long.
- **Loading and errors:** errors arrive as the server's message via `fail(err)` → toast. A page
  that fails to load shows an `.alert.bad` with the message.
- **Settings-style pages:** a checklist of steps (done ✓ / to do) with the next action as a button,
  as in Settings → Backups and Media → Setup.
- **Sidebar (hub):** a short top level: Home, My schedule, Calendar (when allowed), Chat and Tasks, a gap, then six areas
  (People, Sundays, Grow, Outreach, Online, Giving), defined in `NAV` in `app.js` (an area is a group with a
  `key` and an `icon`). An area with two or more visible items opens its own sub-menu (Subsplash style; the area entry is a `button.nav-area` with `aria-expanded`): the
  sidebar swaps to a back control (`.nav-back`, "← All" with the grid icon, `aria-label` "Back to the main menu"), with a **Home** link (`.nav-home`, house icon) beside it in one row (`.nav-top`) so Home is one click from inside any area,
  the area's name as an `h2.nav-title` then its items. Clicking an area only swaps the sidebar: the page stays until a page is picked, and focus moves to the
  first item (or the back control). An area with one visible item is just that item's link (Giving for finance users,
  Grow for someone who sees only Courses); with none it is hidden. The sidebar follows the route: opening
  `#/songs` (a link, a reload, search) shows Sundays, and moving to Home or another top-level page returns to the top level; "All"
  leaves the page where it is. A badge on an item (chat, tasks, forms, connect, media) also shows as a dot (`.nav-dot`,
  with hidden "Something new inside" text) on its area entry. The active item has `aria-current="page"`; the slide
  between views (`.nav-pane`) is skipped under `prefers-reduced-motion: reduce`. Menu filters live in `visibleNav()` and apply to
  every view, the bottom bar, the More sheet and search. The campus picker is the first thing under the church name, and a campus-filtered
  page shows a "North only" pill beside its title (`.page-campus`, drawn by `drawCampusTag()` in
  `app.js`, only when the account can see more than one campus). Settings (admins), Help and Feedback are a row of
  labelled links under the user's name (`HELP_LINKS`, not areas, but still found by search), and the
  name and that row stay pinned at the bottom. Menu words: Volunteer schedule (not "Schedule"), Check-in iPads (not
  "stations"), Take attendance (not "roll call"), Order of service (not "plan items"), Not asked yet
  (not "Not sent"), Can serve at (not "Serves at"). Every NAV item has its own icon; give a new page
  one nothing else uses. `badge: 'connect'`, `badge: 'forms'` and `badge: 'media'` (videos that need a look) are reserved: they stay hidden
  until something calls `setBadge(kind, n)`.
- **Website space (`public/js/website/space.js`, `.site-menu`):** under `#/website/...` (not the editor) the sidebar’s `.nav-pane` is replaced by the Website menu: a “Back to the Hub” link, the serif title “Website” with the church name under it, then links with the usual `.nav a` look (current one `.on` with `aria-current="page"`), Settings folding open to General and SEO, a Forms link that opens another part of the Hub (with a screen-reader note), a rule and Help. Under 820 px the same list is one `.sched-pick` dropdown (`.site-pick`) at the top of the page, labelled “Website”. Screens not built yet use `.site-soon`: an icon, “… isn’t ready yet” and a way back, never a blank page. The Overview (`.site-ov`) is a page picker and the one primary button, then two `.site-shot` frames (the page at real width, scaled down, both boxes the same height, a short fade toward white inside the frame and a `--shadow` so the edge shows in dark mode, never clickable; the phone one at 390 wide, in `sandbox=""` iframes that never get `allow-same-origin` with `allow-scripts`) under the “Add a page · Upload photos · Change the theme” links, beside a `.card` status card whose warnings are one line per page with a “Show me” link; under 1100 px the card goes below, under 700 px only the phone picture shows, the card comes first and “Edit this page” is hidden (editing needs a laptop or tablet). The menu slides in once on entering the space, not on every click inside it. Nothing in the pictures is a stand-in: they are the real page.
- **Website Pages screen (`.pg`, `public/js/website/pages.js`):** a search field (`.pg-search`), then a `.card.pg-list` and, from 1100 px, the selected page drawn large beside it (`.pg-prev`, sticky: the page’s name and address, one primary **Edit this page**, then a `.site-shot.plain` frame with no fade, `sandbox=""` and `inert`; its address changes in place, so nothing replays). The list has two quiet headings (**In the menu**, **Not in the menu**) and rows in one grid so columns line up everywhere: a 32 px handle (`.pg-grip`, 44 px tall, `touch-action: none`), the title over a muted address (`.pg-main`, one line each, ellipsis), a status pill and a 40 px “…” `.icon-btn`. From 1100 px the selected row has `--sel` and a 3 px accent bar (`::before`, inset 10 px top and bottom); under that width there is no preview, so no selected styling and a row tap opens its actions. The deleted-pages group opens with the Hub chevron. “Add a folder” is `aria-disabled` with a quiet note when the menu is full. Empty folders are dashed only while dragging. A folder row has a chevron, a folder icon and a page count; its pages sit under it in `.pg-kids` indented behind a hairline; an empty one shows a dashed “Empty. Move pages here.” Dragging marks the row being dropped on with an accent line (before, after) or an accent outline (into a folder); there is no motion. The “…” menu is the `.kebab-menu` pop-up (`--panel-2`, `--line-2`, at most 280 px wide and 70vh tall, opens upward with `.up` near the bottom of the screen; arrow keys, Home, End, Escape returns focus; with two or more folders one “Move to a folder…” item opens a short radio dialog) and under 700 px a `dialog.sheet` of full-width 48 px actions with no handle and no Edit. Status words show only after something has been published. Moves are spoken through a polite live region (`role=status`, `.sr-only`).
- **Website page editor (`.site-ed`, `public/js/website/`, rework section 3):** full screen (`position: fixed`; `body.site-editing` hides the Hub's sidebar, title bar and bottom bar). A 48 px top bar on `--panel` with a hairline under it: a `.seg` **Page | Theme** switch (plain buttons with `aria-pressed`, never `role="tablist"`), the page name as an `h1` button with a chevron that opens a short searchable list, Undo and Redo as `.icon-btn`s, a plain-text save state (`.se-save`: a small icon and a word, and the word hides below 900 px unless something is wrong), then Preview and ✕ at the right. A 64 px rail (56 px under 1100 px) of `.se-rb` buttons, an icon with its word under it, one `role="toolbar"` with a single Tab stop and arrow keys; the open one is `--accent-soft` with `--accent-text` (one selected state, never a second bar or ring), and Screen sits at the bottom. The canvas area is `--panel-2` and the page is the church's own site drawn in a frame at real size, never scaled and never styled with Hub tokens; on Tablet and Phone the frame is a centred sheet with a 1 px hairline and a soft shadow. Drawers (`.se-drawer`, 340 px; 320 px under 1100 px; the full width under 800 px) slide over the page and never resize it; they slide only under `prefers-reduced-motion: no-preference`, are `inert` when closed, take focus to their heading when opened by the person and give it back to the rail when closed. A drawer has a head (title and a close `.icon-btn`), an optional `.seg`, a scrolling body and an optional foot. Rows in drawers are one grid so the select button and the two Move buttons line up on every row; the current row (`aria-current`) is `--accent-soft`, with a check in the page list. Pop-ups (`.se-pop`: the page list, the Screen choices) are `position: fixed`, flip above when there is no room below and are clamped inside the window on every side (`placePop` in `shell.js`); Escape closes the innermost one, then the drawer, then the selection moves up a level. Below 1100 px every control is 44 px. The selection outline inside the frame is a white ring inside a blue one so it shows on any colour. Below 700 px there is no builder: an "Edit text" list (`.set-row`, a 56 px tap target with the kind in small capitals above the words) and one form per item.
  **R4 additions:** the floating toolbars (`.se-fbar`, `.se-gutter`) are small `--panel` pills with a `--line-2` hairline and `--shadow-pop`, drawn in `.se-overlay` over the frame; their buttons (`.se-fb`) are 34 px (44 px on touch and under 1100 px), icon plus word for Edit and Style and icon only for the rest, a 2 px `--accent-text` focus ring, no animation, no selected state of their own (the one selection is the ring inside the frame; the open Style or Width button is `--accent-soft`). They are placed by `placeBar` / `placeGutter` (`rects.js`) so they never leave the visible canvas, and they hide when the item is out of sight. The Blocks drawer's tiles (`.se-tile`) are 88 px squares with a 24 px icon and one word, `--line-2` hairline, dimmed (not removed) with a reason when a block can't go in. The Sections gallery (`dialog.se-gallery`) has a 200 px category column, a search box in its head and a grid of cards (`.se-card`: a hairline, a small picture of the real section in an inert frame, its name and one sentence; the whole card is one button); the pictures show the site's own look in both Hub themes. Page settings (`dialog.md-panel.se-settings`) is the 420 px side-panel pattern with a `.seg` of tabs (unbuilt ones disabled), fields, a plain error line and Cancel / Save in its foot; it asks before throwing away changes. `.se-work` is `overflow: clip` so a sliding drawer can never scroll the canvas sideways. **R5 additions:** the drag handle is a `.se-fb.sq.se-grip` (grab cursor, `touch-action: none`) in the gutter pill and at the left of the block toolbar; while a drag is live the toolbars fade out (`opacity` only, and only with motion welcome), the dragged item fades to 40% in the frame, **one** accent line (`.se-dropline`, 3 px, `--accent` with a pale halo so it reads on dark and brand sections) shows the drop, and a small `--panel` name tag floats **above** the pointer, kept inside the visible canvas (`.se-ghost`; when the drop is refused it becomes the `--bad-soft` reason in words, and the line turns dashed in a **fixed** strong red `#b3342a` that keeps the white halo, because the theme's `--bad` is faint on dark; nothing relies on colour alone). The accent line has a 10 px round cap at each end (none on a refused line); the dragged item's own name pill is hidden while it is carried. The reason for a refusal is said once (the tag and the live region), never also as a pop-up message. A full section or column says “This section is full (30 blocks).”. The “+” between blocks is a 24 px `--accent` circle on a 2 px line; **between sections it is a pill with the words “Add section”** (28 px high). Both are 44 px high under a coarse pointer **or** under 1100 px, with a larger invisible target. Auto-scroll while dragging is capped at 8 px a frame under `prefers-reduced-motion`. The formatting bar is an ordinary `.se-fbar` of `.se-fb.sq` buttons with `aria-pressed` (a pressed button is `--accent-soft` with a 2 px `--accent-text` inset ring, so it isn't colour alone); it goes in the empty space beside the words (a row, or standing on end, icons with **Done kept as a word under its icon**, when the room is narrow), and **below** them when neither fits (above only when there is no room below), so it never covers the words it formats. A formatting button leaves the keyboard on the bar (a keyboard user can press Bold, then Italic); Done, Esc and a closed link box return it to the words, and when typing finishes the keyboard goes to the block that was typed in (never the page body). While typing, the words carry `role="textbox"` and a name (“Heading text”, “Text, press Escape to finish”, “Button label”). The link box is the same bar with a **visible “Web address” label** over its text field (44 px high under touch), a plain refusal in `--bad` (“That link won’t work. Use a page on this site, like /kids, or a full web address starting with https://. Email and phone links work too.”) with `aria-invalid` and a `--bad` border on the field until the next keystroke, and Apply, Remove and Close. A block's toolbar has Move up and Move down beside the drag handle, so moving never needs a drag. Selected words in the field being typed in get a tint of the words' own colour, so they show on a coloured section. Words being typed keep the block’s one selected ring; the field gets no second outline.
- **Website Images screen and photo drawer (R6, `.im`, `public/js/website/images.js`, `picker.js`):** a head with the meter (`.im-count` “212 of 500 photos”, a thin `.im-bar` that turns amber at 90% and says so in words) and the primary **Add photos** button (44 px; full width on a phone), then a search field and `.seg` filter chips with counts (`.im-n`), then a grid of `.im-card` buttons (a 4:3 thumbnail, the name, size, an `.im-pill` that always carries its words: **Needs a description** in `--warn-soft`, **Described** in `--good-soft`, **Decoration only** neutral, and “Used 3 times” or “Not used”). The grid is `auto-fill` from 190 px and two columns under 700 px; dropping files on it shows an accent outline. The empty state is one kind sentence with an icon. The **photo drawer** is the `dialog.md-panel` pattern at 460 px (a full-width sheet on a phone): the picture in a crop frame with a round focus dot (clicking or tapping sets it; two 44 px range sliders do the same for the keyboard), name, description with a counter, “only decoration” check, crop select, where it is used (links), Replace and a danger Delete that is disabled, with the reason in its tooltip, while the photo is in use. Fields are 16 px on a phone. The **photo chooser** (`.im-pick`) is a wide `dialog()` over the same grid (radio or check cards, the card’s whole face is the control, `:has(:focus-visible)` draws the ring) with an “Add new photos” button; in the editor’s panel a chosen photo is a 64 px thumbnail row (`.se-photo`) and a gallery is a numbered list of rows (`.se-galrow`) with Move up, Move down and Remove (named by number). The editor-only empty photo is `.img-spot` (flat `--c-surface`, dashed `--c-line`, two lines of words); the Sections gallery’s sketch is the same flat tile with a solid hairline (`.img-sketch`). Never a gradient, a blob or a stock picture.
- **Website Settings screens (R7, `.st`, `public/js/website/site-settings.js`):** a `.seg` of two links (General, SEO; the current one `aria-current="page"`), then one `.card.stack.st-sec` per group, each with a plain `h2`: fields are the Hub’s own `.field` labels with hints in `.muted.small` and one `.st-err` sentence (bold, `--bad`) under a field that was refused, with `aria-invalid` on the input; switches are the Hub’s `.toggle-row` with the explanation under the name. The announcement fields and the **live strip** appear only while the switch is on; the strip (`.st-strip`, the accent colour with `--accent-ink` words, a small close mark at its right edge when guests can close it, with room so words never sit under it) shows exactly the words guests will see, as plain text. The photo rows are the same `.se-photo` rows as the editor’s panel. The **share preview** (`.st-share`) is a card with the picture at 1.91:1 (or a quiet “No picture” tile), the address in small muted words, the title in bold and the description. A sticky foot holds the “changes not saved” note and one **Save** (44 px). Everything is one column, 760 px at most; fields are 16 px on a phone. On the preview page the **announcement bar** (`.ann`) uses the brand scheme tokens, centred text, and a 44 px close control that is a label for a visually hidden checkbox; its keyboard focus shows as a 3 px ring on the label.
- **Website Theme (R8, `.th`, `public/js/website/theme.js`, `theme-tab.js`; the screen is hidden from every menu and link while `THEME_SCREEN_ENABLED` is false in `website/space.js`, until WD4):** cards (`.th-card`, the Hub’s panel and `--line-2` border, the one in use outlined in `--accent-text` with an “In use” `.pill.good`) in an auto-fill grid; each card is a picture (the Overview’s `.site-shot` frame, inert and sandboxed) above its name, a line and swatches, then **Use this theme** (primary) and **Try it**, all at 44 px. The Theme tab’s drawers use the existing `.se-drawer` furniture with native radios in `.th-opt` rows (44 px, the chosen one on `--accent-soft`), `.toggle-row` switches, `.field` selects, a native colour input beside a code box, and a `.th-note` alert that says in plain words when a colour was moved to a readable shade. The Hub’s own fonts and colours are never changed by a theme; the theme only styles the site. The second colour is decoration only (icons, thin lines): where it would be fainter than 3 to 1 on a section, that section uses its own accent instead. The site’s header is sticky only from 760 x 640 px up (a sticky header on a phone or at high zoom would cover much of the screen), with `scroll-padding-top` of 80 px; on a phone the menu is one native Menu button whose panel opens in the page. While a Theme drawer is open the canvas sits beside it instead of under it.
- **Account menu and "My profile" (hub and app):** the name and role in the sidebar corner (and the avatar in the phone top bar) is a real button (`.me-btn`, `aria-haspopup="menu"`, `aria-expanded`). It opens `.menu` with **My profile**, Appearance and Sign out; arrow keys move between items, Escape closes it and focus returns to the button. My profile goes to the person's own People page for leaders and up (`#/people/:id`), and to the member app's My info for volunteers (they can't open People); an account with no linked person sees it disabled with a short kind note. The phone More sheet starts with the same person row (`.sheet-me`). In the member app the header avatar (`.m-me-btn`) and the name on More open My info.
- **Phone bottom bar and More sheet (hub):** the bar is Home, My schedule, Chat, People (leaders
  and up) and **More**. More opens a `dialog.sheet` (native `<dialog>`, so focus is trapped,
  Escape closes it and focus returns to the button) built from `visibleNav()`, so it can never show
  more than the sidebar would: the same area names as headings (People, Sundays, and so on; no swapping on a phone), items as 3-column tiles (`.sheet-tile`), the campus picker when the
  desktop would show it, Appearance as a segmented control, then Help, Feedback and Sign out (the same links as under the name on a laptop). Pages
  already on the bar are left out of the tiles. Unread counts use `data-badge` so they show on the
  bar, on More (for pages not on the bar) and on the tiles. A page that lives under More lights up
  More. To put a page on the bar, give its NAV item `mobile: true` (keep the bar to five).
- **Account menu:** on phones it opens under the avatar and is nudged back inside the screen if
  anything would clip it. The header (title plus search, bell and avatar) stays on one line.
- **Banner with folded options:** a one-line state plus its button, with the extra choices in a
  `<details>` underneath (`.notify-banner`, `.notify-options`), as for notifications on My schedule.
- **Customise Home (member app):** the same `.cust-list` dialog (rows with a `.switch`, a name, a one-line description and 44px up/down buttons), with a fixed first row for the always-on Please reply card (`.cust-fixed`, a lock and “Always on”), locked announcements without a switch, and a “Use the church’s layout” button under the list.
- **Show/hide and reorder list (`.cust-list`, Customise Home):** a dialog list of rows, each a `.switch` with the name and two 44px `.cust-move` up/down icon buttons (no dragging, so it works with a thumb or a keyboard; the end rows disable the button that cannot move). Reset changes the dialog only; Save writes.
- **Side panel / sheet (`dialog.md-panel`, Media):** to edit one item from a grid without leaving it. A native `<dialog>` (focus trapped, Escape closes) pinned to the right edge, 540px wide on a laptop and the whole screen on a phone (≤700px). Head (title and a 44px close button), a scrolling body, and a foot with the actions (on a phone Cancel and Save come first, full width). Closing with unsaved changes asks first. The address keeps the item (`#/media/12`, set with `history.replaceState`, so a deep link opens the panel over its page). Rarely used fields fold into `.md-more` details.
- **Filter chips with counts (`.md-fchip`):** big (44px) pill buttons that switch one list between groups, each with a count (`.md-n`); a group that needs action turns amber (`.needs`) until opened. A one-line hint under the chips says what the group means.
- **Card grid (`.md-grid`, `.md-card`):** a 16:9 picture with a length badge, then title (two lines at most), date, a quiet details line and a status pill with the reason underneath; two columns on a phone, three from 700px, four from 1180px.
- **Rows with one action (`table.list.pair`):** details on the left (words never break mid-word),
  status or action on the right; use this instead of 3+ narrow columns on phones.
- **Courses (hub; code name classes):** wording comes from `labels.js` (`course()`, `courses()`, `courseLc()`; Settings → Church sets them), never typed into a page. The menu icon is `cap`. The list is a `table.list.stack-sm`. A course page is `.tabs` made of links (`.tabs a`, so a tab has its own address) over cards. The roster is a `table.list.class-roster.stack-sm` inside `.table-scroll` (name column sticky on a laptop; on a phone each person becomes a card and each step cell carries `data-label`); a "Take attendance" row of session buttons sits above it, because the table headings are hidden on a phone; each cell is a `.pill` with a word ("Here", "Absent", "Passed 100%"), never colour alone. Steps are `.step-row` lines (icon tile, title, move up/down, edit, remove). Attendance is `.att-row`s with a two-button `.seg` (Here / Absent, 44px) and a "Mark everyone here" button. The quiz builder is `.q-card`s with a tick for each right answer. Copy for staff about videos: "Upload the recording to YouTube as Unlisted (not Public)…" (once, under the link field).
- **Courses (member app):** My courses (the church's word) is an `.m-list` card with a `.meter` per class; a class page lists steps as `.m-list` rows with a pill ("Make-up" amber, "Done" sage); a quiz is one screen of `fieldset.q` questions with 44px `.q-opt` answers. Wording is never "failed": "Not quite — try again", then "Have another look at question 2, 4."
- **Dialogs and page changes:** any change of address (a link, the bottom bar, the back button, a typed address) closes every open `<dialog>` (`closeOpenDialogs()` in `lib.js`, on `hashchange`), so a dialog never sits over a page it wasn't opened from. The browser returns focus to the opener if it is still on the page; otherwise the router moves focus to the new page's title. Don't keep a dialog open across a route; use a page, or `history.replaceState` for a deep link as the Media panel does.
- **Toasts:** an identical message already on screen (same words and kind) is shown once and its timer restarts, so several refused requests at once make one "You don’t have access to that."
- **No access screen:** every page someone may not open shows the same screen, `noAccessScreen()` in `app.js` (`.no-access`: a lock, "You don’t have access to this page", how to get access, and a "Back to Home" button), whether the page is hidden by `PAGE_RULES` (the same minimum roles as the server guards) or the server answers 403 while the page loads. Never an empty frame, a "Something went wrong" error or a toast. A new page that needs more than volunteer access adds a `PAGE_RULES` entry.
- **Count badges in the More sheet:** the dot on More is explained by a pill on the tile it counts, with words (`SHEET_WORDS` in `app.js`: "1 new" on Connect cards and Forms, "2 due" on Tasks, "3 to review" on Media).
- **A button that needs a choice first** (Fill the month before a team is picked) stays tappable: it moves you to the choice (the team picker) and a short hint sits beside it, rather than looking disabled.
- **Dates:** always `fmtDate`/`fmtTime`; for database timestamps in UTC use `fmtUtcDate`.
  Never call `toLocaleDateString` on a raw date.
- **Card spacing:** cards directly inside `.grid` and `.stack` have no extra top margin; the grid
  or stack gap does the spacing.
- **Help text:** one short line under the field, saying why or what happens, not how the code works.

## Writing style (UI copy)

- Sentence case for titles and buttons. Verbs on buttons ("Send requests", "Add a station").
- Second person, warm and direct: "You're up to date." "Sign in to see when you're serving."
- Say what happened and what to do next: "That email doesn't look right." not "Invalid input."
- Use curly quotes and apostrophes (’ “ ”) in UI text, as the existing code does.
- Never show internal ids, stack traces or HTTP codes to people.

## Accessibility checklist

- Every icon-only control has `aria-label`; images have `alt` (empty when decorative).
- Text contrast at least 4.5:1 (3:1 for large text and control borders) in both themes (check `--muted` on `--panel-2` and `--sel`).
- Everything works with the keyboard; focus is visible; dialogs trap focus and close on Escape.
- Don't rely on colour alone: pills carry words.
- Respect `prefers-reduced-motion` for any new animation.
- **Text size follows the person.** Font sizes are `rem`, never `px` (line-heights unitless). The member app and
  login set the root from the phone's own setting (`font: -apple-system-body` inside
  `@supports (-webkit-touch-callout: none)`, so desktop Safari stays at 16px), so iOS Larger Text and browser text
  size both work. Give text-bearing boxes `rem`/`min-` sizes, not fixed `px` widths, and check at 150% root size and
  320px wide: no sideways scroll, no clipped labels. Tap targets stay px (44px minimum).
- **State attributes must say `false`.** The `html` template drops `false`, so write `aria-pressed="${String(on)}"`
  (same for `aria-expanded`, `aria-selected`, `aria-checked`).
- **Form errors go next to the field**, not only in a toast: use `fieldError()`, `formError()` and `clearFieldErrors()`
  from `lib.js` (message under the field with `.field-error`, `aria-invalid`, `aria-describedby`, focus moves there).
  Wrap every control in `<label class="field">`; groups of choices (yes/no, tick boxes) are
  `<fieldset class="field"><legend>`. Search boxes with only a placeholder need an `aria-label`.
- **Navigation:** after a page change focus moves to the title (`[data-title]` has `tabindex="-1"`); after re-drawing a
  list in place, return focus to the item or control. Links that switch views are plain links with
  `aria-current="page"` (no `role="tablist"` unless it is a real tab widget); the active bottom tab has `aria-current`.
  The hub has a "Skip to content" link. Don't put an `href="#id"` on anything in the hub or app (the hash is the router).
- Calendar day buttons carry a full `aria-label` ("Sunday 29 November, 2 services"). Unread items say "New" in words,
  not just bold. Scroll with `behavior: scrollBehavior()` (respects reduced motion). Dialogs are labelled by their title.
- Secondary button borders use `--line-input` (3:1 against the page in both themes). Heading colours that use the
  brand colour on dark backgrounds use `--accent-text`, not `--accent`.
- **Hub button groups** (`.seg`, `.tabs`, `.md-fchip`, People/Teams filter chips) are plain buttons, not `role="tablist"`.
  The active one has class `on`; `watchPressed()` in `lib.js` (started in `app.js`) mirrors that to `aria-pressed`, and gives
  any icon-only button that has a `title` the same text as its `aria-label`. Still write `aria-label` on new icon buttons.
- **Tables:** header cells are `<th scope="col">`; the first cell of a row that names the row (Schedule position) is
  `<th scope="row">`. The People list is a `role="list"` whose rows hold a real link on the person's name (the whole row also
  opens it for mouse users). Fields in a `.field` div (no `<label>`) need their own `aria-label`.
- **Dialogs:** `dialog()` and the Media side panel call `trapTab()` so Tab wraps inside; the browser returns focus to the
  opener on close. A new `<dialog>` built by hand must do the same and set `aria-labelledby`.
- **44px touch rule (hub):** under 820px wide, and on any touch screen (`@media (max-width: 820px), (pointer: coarse)` near the end of `app.css`), every button, `.icon-btn`, `.btn.small`, filter chip (`.chip.link`), `.seg` and `.tabs` button, the header search, bell and avatar are at least 44px both ways; desktop with a mouse is unchanged. A small control that must keep its look (the round × in a chip) keeps it and grows an invisible 44px `::after` target. Dense grids (the Volunteer schedule, the People status picker) stay at 32-36px. Tick boxes are 22px (`label.check`, `.toggle-row`) and the whole label row is the target. The smoke run measures this (`scripts/ui-smoke.mjs`, "phone touch targets"). The member app's Events calendar has seven day buttons across, each at least 44px wide (tighter card padding under 520px).
- Not covered by code: the brand colour chosen in Settings can fail contrast; a server-side check is a separate task.

## Mobile checklist

- No horizontal scroll at 390px wide (`npm run test:ui` checks every main page).
- Fixed bottom bars leave room for the iPhone home indicator (`env(safe-area-inset-bottom)`).
- Inputs use the right `type`/`inputmode` so phones show the right keyboard.
- Long tables collapse or scroll inside their card, never the page. A card holding a `table.list`
  scrolls it sideways on phones as a safety net (Connect → App sign-ups uses `stack-sm signups`: name and status, date, then the action on its own 44px row). Add `stack-sm` to the table (the Away list uses it, so it is a card list on phones) (`table.list.stack-sm`) when
  rows carry long text: on a phone each row becomes a small card (first cell is the title line, the rest wrap
  after it, `data-label="Key"` on a cell shows a label before its value, empty cells hide). Desktop is
  unchanged. Repeating services (`series-list`) use the same idea with a fixed title / rhythm / campus ·
  positions · next-date order and 44px edit and delete buttons. Never use `overflow-wrap: anywhere` on table
  cells: it lets a column shrink to one letter wide.
- `npm run test:ui` seeds long names, titles, emails and repeating services (`scripts/ui-smoke-seed.mjs`) and
  fails a phone page where text under 40px wide runs past 3 lines (the letter-by-letter symptom). Add new
  list screens' long-content rows to that seed.
- Member app, on touch screens (`@media (pointer: coarse)` in `member.css`): fields are 16px so iPhones
  don't zoom on focus, and buttons, chips, tabs and calendar arrows are at least 44px tall. Login does the same.
  The staff hub does the same for buttons, icon buttons, the bell and fields on touch screens (end of `app.css`).
- Member app detail screens (anything deeper than a tab) get one top-left **Back** (`.m-back`, 44px):
  `route()` in `member/main.js` sets `backTo`, `setTitle` draws it. Don't add a Back button of your own to a
  member page. Back uses `history.back()` when the app has history, else goes to the parent tab. In the chat
  thread (which hides the title bar) the chat header's own Back does the same.
- Hub opened from the member app: a sticky **Back to the app** bar (`.app-back`, 44px, plain words) sits at the top of `.main`
  and the Hub's Home leads to `/app/` (`js/from-app.js`). It never shows on a Hub opened directly.
- **Pull to refresh (member app, `member/pull-refresh.js`):** a small pill (`.m-ptr`: a spinner and “Pull down to refresh”, then
  “Release to refresh”, then “Refreshing…”) slides down under the title bar. Touch only; about 70px after 60% resistance, capped at 110px.
  It never starts with a dialog or sheet open, a focused field, selected text, the page scrolled down, or the finger on an inner scroll area,
  and only takes over once the move is clearly downward (`touchmove` is added for that touch alone, so other touches scroll as before).
  `overscroll-behavior-y: contain` turns the browser's own pull-to-refresh off in the app. The screen is redrawn in place by
  `route({ soft: true })`: the new copy is built out of sight (`.m-soft-new`) beside the old one and swaps in when ready, so there is no
  blank flash and the scroll stays. Reduced motion: no transition or spinning. For screen readers and keyboards there is a Refresh row in
  More and a “Refresh this screen” button (`.m-sr-refresh`, off-screen until focused) with a polite live region (`role="status"`).
- **Take attendance in the app (`#/attendance`, `member/attendance.js`):** one big card (`.m-att-hero`, 52px button) for the service to count, other
  services as 56px `.m-list` rows grouped by day, then “Another date”. The roll call is the Hub's (`rollcall.js`) in one column: people are 60px rows
  with a 32px tick, headcount fields 52px, a sticky 54px **Done** above the tab bar. Done shows `.m-att-done` (a green tick, “Attendance saved”,
  the counts, then Back to Home, Edit this service, Other services). Everything saves as you tap, so the page says so under the date.
- Member app theme: no saved choice (guests, new visitors) means follow the device (`data-theme="device"`).

## Help guides

How-to text lives in `public/js/help-content.js` (one list, hub and app wording, a minimum role per
section). Sections are `details.card.help-sec` with a numbered `.help-steps` list of 3 to 7 steps.
Name buttons exactly as they appear on screen; when a button is renamed, update the guide.

## Summary cards (Home “at a glance”, `.g-*`)

Calm, not bulky: cards use the Hub's own card padding (20px) and heading font (Fraunces, 1.125rem). The header icon is a
bare 16px icon in `--muted`; quick actions are a bare icon over a short label (no circles, 44px tall, two lines of
room), with a verb for adding (“Add a person”, no “+ ”). Never show a big 0: show the next real fact or one plain
sentence, and draw a sparkline only with two or more non-zero points. Donut colours are accent, sage
(`--good-fill`), `--text-2` and `--line-2` (four at most); amber means “needs attention” and is never a category colour.
A number and its chart must count the same thing, or the chart says what it counts in a caption. The grid is a wrapping flex row (`flex: 1 1 290px` per card) so a short last row stretches to fill the width.

## Home cards (`.home-card`, `.home-cards`)

Home's sections stack in one column (`.home-sec`). The small cards of a section sit in `.home-cards`, a grid whose columns follow the
column's own width (container queries: 3 across from 800px when there are three cards, 2 from 560px, otherwise 1; an odd last card
spans the row) and whose cards stretch to one height, so there are no gaps. A card has a serif title that is a link stretched over the
whole card (`.home-card-link::after`), one big fact (`.home-big`: a number or headline), a line or two of detail, and a quiet
“See … ›” line pinned to the bottom (`.home-go`, hidden from screen readers; the title link is the one real link). Buttons and rows
inside a card (`.home-act`, `.home-line`) sit above the stretched link with their own targets, at least 44px tall. Don't put a
second card pattern on Home: new cards use this one. The glance cards (`.g-*`) are unchanged and run the full width.

**Long values on phones.** Contact values (email on a profile) and roll call names use `overflow-wrap: anywhere` inside a `min-width: 0` flex/grid child (`.person-info`, `.roll-name`, `.roll-family`), so one unbroken string wraps inside its card and never stretches the page. Grid tracks use `minmax(min(280px, 100%), 1fr)`. The smoke run checks a long email and long roll names at 390px. **Favicon:** `public/icons/favicon.svg` is deliberately neutral (no church mark); `/favicon.ico` redirects to it. **Inline notice under a field:** `.chat-limit` (warn-soft) is the pattern for a limit message above the composer.

- **App Builder, Who sees it:** a `.lv-boxes` group of six `.lv-opt` checkbox rows (44px high, level name with a small `.lv-who` line only where it helps), in order Visitors, Waiting accounts, Volunteers and members, Team leaders, Staff, Admins. Levels the card can't reach are `.off` (disabled, 60% opacity) with the reason underneath, never hidden. One Quick links tile or Link list link folds it into a `.lv-item` `<details>` whose summary reads “Who sees it: *Everyone*” (it stays open when the list redraws). At least one level must stay ticked. “See it as” above the preview is one `select` (Me, or a level).
- **App Builder (Publish bar and Add a card sheet):** a sticky `.b-foot` bar holds the plain state (“3 changes, not published yet” or “Everything is published”), Discard and a primary **Publish N changes**; on a phone it sits above the bottom bar. “Add a card” is a dialog of `.b-addcard` rows grouped under small uppercase headings, each with an icon, name, one-line description and `.b-tag`. Tabs have a `To More` or `Put on bar` / `Swap onto bar` button instead of a checkbox.
