# Design spec: the church website builder

Website Designer · 29 November 2026 · **Status: draft for the owner and the chief architect. The builder is being built in steps (see plan.md); the owner’s decisions of 29 November 2026 are recorded in plan.md and applied here.**
The technical plan is written in parallel at [plan.md](plan.md); where the two disagree, the plan decides how
it is stored and served, and this spec decides what the editor and the public site look and feel like.

## In plain words (for the owner)

1. **A page is a stack of sections, and a section holds blocks.** A section is a band across the page (a big
   welcome photo, service times, a kids band). Blocks are the things inside it (a heading, a photo, a button,
   the live service times).
2. **You edit on the page itself.** Click a heading and type. Click a photo and swap it. Drag a section up or
   down by its handle. A panel on the right holds that section's style choices. It works like Squarespace and
   will feel familiar to anyone who uses Canva.
3. **Six starter themes look clearly different from each other**: Daybreak (bright and modern), Hearth (warm
   and editorial), Chapel (classic), Signal (bold and dark), Meadow (soft and friendly) and Studio (minimal,
   photo-led), plus a seventh, **Signature** (bold, dark and moving, the look of the owner's example sites).
   Your brand colour, fonts, corners, buttons and section layouts change the look further. That is how no two
   churches' sites end up looking alike.
4. **Colours are always readable.** You pick one brand colour. The builder works out the rest and adjusts
   shades so text always passes the accessibility standard (WCAG 2.2 AA). It also warns about small text and
   photos with no description.
5. **"Create my site" builds a first draft in under a minute** from what the Hub already knows: campuses,
   addresses, service times, the latest message, events, small groups and giving. It creates 12 pages with warm
   starter wording you can edit. It never writes your beliefs. Those pages keep a clear placeholder until you
   paste your own (for Meadowbrook, from the current site).
6. **Every page leads to Sunday.** A guest on a phone sees service times and **Plan your visit** without
   scrolling. Each page has one main next step. One general site has a **Find a campus** button that leads to
   a Howard page and a Luxemburg page, each with its own address, times and map.
7. **Nothing goes live by accident.** You work on a draft, preview it on phone and laptop, share a private
   preview link, then press **Publish**. Undo works for every change, and earlier published versions can be
   brought back.
8. **Your first use:** press "Create my site", pick Daybreak, add your brand colour and a few photos, and judge
   how easy it is. Section 8 sketches that test site.
9. **Motion and effects are switches, not code.** Effects like the example sites' are options on a section
   or block, with no libraries:
   - reveals as you scroll, highlighted and circled words, and scrolling text bands;
   - grainy or duotone photos, and hover zoom;
   - background video, drifting photo mosaics and video inside the logo;
   - counting numbers and a shrinking header.
   Every effect stops for people who turn motion off on their device, and anything that keeps moving has a
   pause button. Section 9 has the details, and what ships first.

What I did not check: no browser runs (nothing is built yet); the contrast numbers below were computed with the
Hub's own `public/js/contrast.js`, but not with real Meadowbrook brand colours (not sent yet). The architect's
plan was not written yet when this spec was written, so the token and data names below are proposals.

---

## Contents

1. [Building blocks of a site](#1-how-a-site-is-built)
2. [Section library](#2-section-library)
3. [Block library](#3-block-library)
4. [Theme system](#4-theme-system)
5. [Editor experience](#5-editor-experience)
6. ["Create my site" starter](#6-create-my-site-starter)
7. [The guest journey](#7-the-guest-journey)
8. [Meadowbrook's test site](#8-meadowbrooks-test-site)
9. [Motion and effects](#9-motion-and-effects)
10. [Open questions](#10-open-questions)
11. [Handoff](#11-handoff)

---

## 1. How a site is built

```
Site ─ theme (tokens) + settings (name, logo, domain, nav, footer credit)
 └─ Page  (title, address /plan-your-visit, SEO, one main next step, draft/published)
     └─ Section  (type, variant, background tone, spacing, anchor, visible on phone/laptop)
         └─ Block  (type, fields, a few style choices)
```

- **Sections are the unit people drag.** Blocks move inside their section (reorder within a column, or between
  the columns a variant offers). We do not offer free x/y positioning: it breaks on phones and is the main way
  Squarespace 7.1's "Fluid Engine" sites end up messy. Sections plus variants give the Squarespace feel without
  that risk.
- **Every section type has variants** (layouts). Changing a variant keeps the blocks and their content and only
  rearranges them. A block that the new variant has no place for is kept and shown under "Hidden in this
  layout" in the panel, never deleted.
- **Background tone** is a section setting, not a free colour: `page`, `alt`, `soft` (brand tint), `brand`,
  `dark` (inverse) or `image`. Each tone switches the text, muted, line and link tokens together, so
  contrast is decided once per tone, not per block (section 4.2).
- **Live blocks** read Hub data when the page is served (service times, campuses, latest message, events,
  groups, giving link, forms). They show the church's real data in the editor too, never lorem ipsum.
- Reuse from the App Builder (`public/js/app-widgets.js`): the same idea of a closed list of kinds, each with
  `label`, `hint`, allowed sizes or variants, default style and `fields`, shared by server (to check saves) and
  browser (to draw). The website gets its own module, proposed `public/js/site-blocks.js`, in the same shape:
  `SECTIONS`, `BLOCKS`, `TONES`, `THEMES`, `FONTS`. Live kinds map onto existing App widgets: `times`,
  `sermon`, `events`, `watch`, `countdown`, `announcement`, `linklist`, and the `isHex` and `isAppImage`
  checks.

---

## 2. Section library

Each type: **purpose**, **blocks** it holds, **variants** (3–5), **style controls**. Every section also has the
common controls: background tone, spacing (Compact / Normal / Roomy), content width (Narrow / Normal / Wide),
an anchor name (for "Jump to" links) and "Show on" (Phone and laptop / Laptop only / Phone only). Live
blocks are marked **(live)**.

Variant names are what the editor shows, with a small picture of each.

### 2.1 Header / navigation
- **Purpose:** the church's name or logo, the menu, and the one button that always leads to Sunday.
- **Blocks:** Logo, Navigation (menu), Button (default "Plan your visit"), optional Announcement bar above it.
- **Variants:** *Classic* (logo left, menu right, button at the end) · *Centred* (logo centred, menu
  underneath) · *Split* (menu items either side of a centred logo) · *Over the photo* (transparent over the
  first section's image, turns solid on scroll) · *Minimal* (logo and a Menu button on every screen size).
- **Style controls:** solid / blurred / transparent, sticky on scroll (on/off), logo height (S/M/L), button
  style follows the theme. On phones every variant becomes logo + **Menu** button + the main button (shortened
  to "Visit" if space is short); the menu opens as a full-screen sheet with large links.
- **Limits:** 7 top-level items, one level of drop-down, 6 items per drop-down.

### 2.2 Hero
- **Purpose:** the first impression. A striking photo or colour, one headline, one main button. On the home page
  it also shows the next service times.
- **Blocks:** Heading (H1), Text (one or two lines), Button (main), Button (secondary, shown as a quieter
  style), Service times (live, "compact" style), Image or Video (background).
- **Variants:** *Full photo* (image fills the screen, text over a scrim) · *Split* (photo one side, text on a
  plain background the other; stacks with the photo on top on phones) · *Framed* (text on the page colour,
  a large rounded photo underneath) · *Big type* (no photo; a huge headline on the brand or dark tone) ·
  *Video* (a muted background loop with a poster and a pause button) · *Mosaic* (drifting photos, v1, built in W6) and, in the Signature pack, *Logo window* (video inside the logo shape). All in section 9.
- **Style controls:** height (Medium / Tall / Full screen; on phones Full screen means 85% of the screen so the
  next section peeks in), text position (left / centre / bottom-left), overlay (theme treatment, section 4.8),
  focal point of the photo (drag a dot), headline size (L / XL).
- **Guard-rails:** one hero per page, always first after the header. The heading inside is the page's only H1.

### 2.3 Service times
- **Purpose:** when and where, in one glance. The most important section after the hero.
- **Blocks:** Heading, Service times (live), Text, Button.
- **Variants:** *Cards* (one card per campus: name, times, address, Directions) · *Strip* (one line per campus,
  for a band under the hero) · *Table* (days down, campuses across; laptop only, becomes cards on phones) ·
  *Single campus* (big times for one chosen campus, used on campus pages).
- **Style controls:** which campuses (all / chosen), show address (on/off), show "Directions" (on/off), show
  "Next: Sunday 9:00" countdown line (on/off), time format follows church settings.

### 2.4 Plan your visit
- **Purpose:** take the worry out of a first visit and collect a "we're coming" note for the First Impressions
  team.
- **Blocks:** Heading, Text, "What to expect" list (Feature list block), Image, Form (live; the plan-your-visit
  form), Button.
- **Variants:** *Form beside photo* · *Steps* (three or four numbered steps: Park, Come in, Kids, After the
  service; then the form) · *Questions* (a FAQ list then the form) · *Short band* (one line and a button to the
  Plan your visit page, for use on other pages).
- **Style controls:** form fields shown (name, email, phone, campus, date, kids' ages, a question), which form it
  sends to, the thank-you message.

### 2.5 Find a campus
- **Purpose:** for multi-campus churches, choose a campus after arriving, not before. Leads to campus pages.
- **Blocks:** Heading, Text, Campus cards (live), Map (live).
- **Variants:** *Cards* (photo, name, town, next time, "Visit Howard" button) · *Map and list* (a map with
  pins beside a list; list only on phones) · *Simple list* (name, address and times, no photos) · *Buttons*
  (one big button per campus, for a header drop-down or a small band).
- **Style controls:** campus photo shown (on/off), card style (flat / raised / outlined), order (the Hub's campus
  order or alphabetical).
- Shown only when the church has 2+ active campuses; "Create my site" leaves it out otherwise.

### 2.6 Welcome / about
- **Purpose:** who we are, in a few warm sentences, with a face.
- **Blocks:** Heading, Text, Image, Quote, Button, Video.
- **Variants:** *Photo left* · *Photo right* · *Centred text* (no photo, roomy) · *Pastor's welcome*
  (round portrait, name and role, signature-style line) · *Video welcome* (video with a short caption).
- **Style controls:** image shape (theme / square / rounded / circle), text size (Normal / Large lead).

### 2.7 Ministries grid
- **Purpose:** what we offer (kids, students, groups, care, serving, music) as tiles that lead deeper.
- **Blocks:** Heading, Text, Card (repeated, 2–9), Button.
- **Variants:** *Photo tiles* (photo with the name over a scrim) · *Cards* (photo above, title, one line,
  link) · *Icons* (icon, title, line; no photos) · *List* (a tidy list with arrows) · *Carousel* (sideways
  scroll on phones, grid on laptops).
- **Style controls:** columns on a laptop (2 / 3 / 4; always 1 or 2 on phones), image ratio (square / 4:3 /
  3:4), card style.

### 2.8 Kids
- **Purpose:** reassure parents: what kids do, how check-in works, how children are kept safe.
- **Blocks:** Heading, Text, Image, Feature list (class styles by age), Steps ("How check-in works"),
  Feature list ("Keeping kids safe"), Button.
- **Variants:** *Three columns* (Classes · Check-in · Safety) · *Photo and steps* · *Age groups* (one card per
  age range from the Hub's kids rooms (live, names and ages only)) · *Short band* (one line and a button to the
  Kids page).
- **Style controls:** tone (playful theme accents on/off: rounder corners and the soft tone), icons on/off.
- **Content rule:** safety wording comes only from the church; starter copy has placeholders (section 6).

### 2.9 What we believe
- **Purpose:** the church's beliefs, in its own words.
- **Blocks:** Heading, Text, Accordion (one item per belief), Button (e.g. "Read our full statement").
- **Variants:** *Accordion* (short headings that open) · *Long read* (narrow, comfortable reading column with
  sub-headings) · *Two columns* (headings left, text right; stacks on phones) · *Summary cards* (3–6 short
  cards, each opening its section on the full page).
- **Style controls:** reading width, numbered headings on/off.
- **Content rule:** never pre-filled with doctrine. "Create my site" inserts a placeholder and an
  "Import from your old site" helper (paste text, keeps headings and lists).

### 2.10 Leadership
- **Purpose:** put faces to names so guests know who they'll meet.
- **Blocks:** Heading, Text, Person card (repeated), Button.
- **Variants:** *Grid* (portraits, name, role) · *Featured* (lead pastor large, others smaller) · *List*
  (small round photos and a line each) · *Carousel* (phones swipe).
- **Style controls:** portrait shape (theme / square / circle), show email button (off by default), columns.
- **Privacy:** person cards are typed in (or copied once from People with "Fill from People"); nothing about a
  person is shown live from People, and no email or phone appears unless typed into that card.

### 2.11 Latest message / watch
- **Purpose:** let a curious guest hear the church before visiting, and members catch up.
- **Blocks:** Heading, Latest message (live), Media grid (live), Livestream (live), Button ("Watch online").
- **Variants:** *Featured* (the newest message large, with title, speaker, series, date) · *Player* (the
  player on the page; "Live now" badge while live) · *Series* (newest series' artwork and its messages) ·
  *Grid* (the last 3, 6 or 9 messages) · *Live countdown* (counts to the next service, then shows the stream).
- **Style controls:** how many, show speaker/date/series, artwork ratio (16:9 / square).
- Data: only videos that are **In the app** in Media (the same rule the member app uses).

### 2.12 Groups / courses
- **Purpose:** the next step after Sunday: find a group or a class.
- **Blocks:** Heading, Text, Groups list (live), Card, Button ("Find a group", "Ask about groups").
- **Variants:** *Cards* (group name, day, area, campus) · *Steps* (how to join, then the button) · *Feature*
  (a photo and one invitation) · *List*.
- **Style controls:** filter by campus, show meeting day (on/off).
- Data: small groups exist in the Hub, but a public finder and join requests are **not built**
  (`docs/features.md`). Until they are, this section shows only groups marked "Show on the website" with
  name, day and area, and the button opens a form. Courses/classes are planned separately; until then the
  block is plain cards.

### 2.13 Events (small)
- **Purpose:** a few upcoming events. Deliberately small: the site is not an events catalogue.
- **Blocks:** Heading, Events list (live), Button ("See all events" opens the member app's events).
- **Variants:** *Three cards* · *List* (date badge, title, time) · *Single feature* (the next featured event
  with its picture).
- **Style controls:** how many (1–4, never more), campus filter, "Featured only" (on by default).

### 2.14 Giving
- **Purpose:** a calm, trustworthy way to give.
- **Blocks:** Heading, Text, Give button (live; opens the Hub's giving page), Feature list ("Other ways to
  give"), Quote.
- **Variants:** *Centred* (one sentence and the Give button) · *With photo* · *Ways to give* (online, in
  person, by text or by post as cards).
- **Style controls:** button label ("Give online" by default).
- No gift amounts, totals or giving data ever appear on the website (the Finance rule).

### 2.15 Contact / map
- **Purpose:** how to reach and find the church.
- **Blocks:** Heading, Address (live, per campus), Map (live), Contact details (typed: phone, email, office
  hours), Form (live), Social links.
- **Variants:** *Map and details* · *Form and details* · *Campus columns* (one column per campus) · *Simple*
  (details only).
- **Style controls:** map height, show form (on/off), which form.

### 2.16 Testimonial / quote
- **Purpose:** one real voice, short.
- **Blocks:** Quote, Image (optional portrait), Text (name and line).
- **Variants:** *Big quote* (large centred type) · *With portrait* · *Three quotes* (cards) · *Slider* (one at a
  time with Previous/Next buttons; never auto-advancing).
- **Style controls:** quote marks (on/off), type size (L / XL).

### 2.17 Gallery
- **Purpose:** show the life of the church in photos.
- **Blocks:** Image (repeated, 3–24), Heading, Text.
- **Variants:** *Grid* (even squares) · *Mosaic* (mixed sizes) · *Strip* (one row, sideways scroll on phones)
  · *Feature and two* (one large, two small).
- **Style controls:** gap (none / small / normal), corners follow theme, open large on tap (on/off).

### 2.18 Call-to-action band
- **Purpose:** the page's main next step, repeated near the bottom.
- **Blocks:** Heading, Text, Button (main), Button (secondary).
- **Variants:** *Centred* · *Split* (text left, button right) · *Photo band* (image behind, scrim) · *Card*
  (a raised card on the page colour).
- **Style controls:** tone (default `brand`).

### 2.19 Footer
- **Purpose:** the essentials for people who scroll to the end.
- **Blocks:** Logo, Text (one line about the church), Address and times (live, per campus), Link list
  (columns), Social links, Small print (copyright, privacy link), **"Powered by Steeple"** credit.
- **Variants:** *Columns* (logo and line, campuses, links, social) · *Centred* (stacked, centred) · *Big
  sign-off* (a large "See you Sunday" line above the columns) · *Minimal* (one line).
- **Style controls:** tone (default `dark`), show service times (on/off).
- The credit is small (body-small size, muted), at the very end, and reads "Powered by Steeple". It links to
  the Steeple site, opens in the same tab and has no tracking. Whether a church can hide it is an open
  question.

**Also needed, not on the brief's list:** a plain **Text** section (heading and text, for any page), an
**FAQ** section (Accordion), and an **Embed / spacer** pair (spacer heights S/M/L only; embed restricted to
YouTube and Vimeo addresses). The editor lists them under "Basics".

---

## 3. Block library

Sixteen blocks. **Live** blocks read Hub data at serve time; **plain** blocks hold what the editor typed or
uploaded. Every block's text sizes come from the theme scale; editors choose from named sizes, never pixels.

| # | Block | Kind | Fields | Style choices | On phones | Accessibility |
|---|---|---|---|---|---|---|
| 1 | **Heading** | plain | text (≤ 120 chars), level (set by the editor automatically: see rule below), optional eyebrow line | size (S/M/L/XL), alignment, eyebrow on/off, accent underline on/off | XL drops one step; never wraps one word per line (balanced wrapping) | Real `h1`–`h4`. One H1 per page (the hero's). No skipped levels: a section's title is H2, a card title inside it H3. The editor picks the level; size is a separate choice, so "big" never means "wrong level". |
| 2 | **Text** | plain | rich text: bold, italic, link, bulleted and numbered lists, small heading (H3/H4 by the same rule) | size (Normal / Large lead / Small), alignment (left / centre; centre only up to 3 lines suggested) | full width; long centred text becomes left-aligned | Links must have text (no "click here": the editor warns). Underlined links in body text. Minimum 16px body, 14px small. |
| 3 | **Button** | plain | label (≤ 32 chars), link (page, section anchor, form, phone, email, website), opens new tab (only for other websites) | main / secondary / text link (the theme decides what each looks like) | full width when stacked; 48px tall | Real link (`a`) styled as a button. 44×44px minimum target. A new-tab link says "(opens in a new tab)" to screen readers. |
| 4 | **Image** | plain | picture, **description (required unless marked "decorative")**, caption, link, focal point, crop | shape (theme / square / 4:3 / 16:9 / 3:4 / circle), corners follow theme, frame/shadow from theme | sized from `srcset` (480, 960, 1600, 2400 wide); focal point keeps faces in crop | Alt text required to publish; "decorative" gives `alt=""`. Text baked into images is discouraged (a hint when an image looks like a flyer). |
| 5 | **Video** | plain | YouTube or Vimeo address, title (required), poster picture | ratio (16:9 / 9:16 / square), corners | full width | Title used as the iframe `title`. Loads only when tapped (a poster and a play button), so the page stays fast and no third-party request happens until then. |
| 6 | **Card** | plain | image, title, text (≤ 200 chars), link | style (flat / raised / outlined / photo-with-title-over), ratio | 1 column, or 2 for small cards | Whole card is one link (the title is the link; the card is clickable via the stretched-link pattern). Title is H3. |
| 7 | **Feature list** | plain | items (2–8): icon or number, title, text | layout (rows / columns / numbered steps), icon style (outline / filled circle) | stacks | Real list (`ul` / `ol` for steps). Icons are decorative (`aria-hidden`). |
| 8 | **Accordion** | plain | items (1–20): question, answer (rich text) | divider style, first item open (on/off) | full width | `<details>`/`<summary>` (works without script); answers indexable. |
| 9 | **Quote** | plain | quote (≤ 400 chars), name, line (e.g. "Member since 2019"), portrait | size, marks on/off | smaller type | `<blockquote>` + `<figcaption>`. Portrait alt: the person's name or decorative. |
| 10 | **Person card** | plain | photo, name, role, short bio (≤ 300), optional email | portrait shape | 2 columns of small cards or 1 of large | Name as H3; photo alt defaults to the name. |
| 11 | **Service times** | **live** | campuses (all / chosen), title, show address, show directions, show next-service line | style (cards / strip / compact chip / big), | strip becomes stacked lines | Times as text in a list (never an image); "Directions" link names the campus ("Directions to Howard"). |
| 12 | **Campus card** | **live** | campus, photo, button label | style (photo / plain) | full width | Card title = campus name (H3); address in `<address>`. |
| 13 | **Map** | **live** | campus or all campuses, height | height (S/M/L), corners | no map on phones by default: a "Get directions" button and the address instead (map optional) | Map always paired with the address in text and directions links; the map itself is `aria-hidden` with a text alternative. Loads only on tap (privacy and speed). |
| 14 | **Latest message / media** | **live** | mode (latest / series / grid / livestream), count, show speaker, date, series | artwork ratio, card style | grid becomes 1 column, or a sideways strip | Video `title`; date as `<time>`; "Live now" in words, not just a red dot. |
| 15 | **Events list** | **live** | count (1–4), campus, featured only | cards / list / feature | list | Dates as `<time>`; each event one link. |
| 16 | **Form** | **live** | which Hub form (Forms), thank-you message | field style follows theme (outlined / filled) | single column, 16px fields so iPhones don't zoom | Every field has a visible label; errors next to the field (`aria-describedby`); required fields say "required" in words; honeypot, not a puzzle captcha. |

Small supporting pieces the editor treats as part of a section rather than free blocks: **Logo**,
**Navigation**, **Link list** (same 8-link limit as the App's `MAX_LINKS`), **Social links** (icons with
labels), **Give button** (a Button whose link is fixed to the giving page), **Groups list** (live, section
2.12), **Spacer** (S/M/L only), **Small print**.

**Live data sources** (for the architect to confirm against the schema):

| Block | Reads | Notes |
|---|---|---|
| Service times, Campus card, Map, Address | `campuses` (name, short name, address, time zone, active, sort), repeating services (series) | Same source as the App's `times` widget. Upcoming skips (e.g. "No 9:00 on 27 December") shown as a line. |
| Latest message / media | Media items **In the app** | Same rule as `sermon`/`watch` widgets. |
| Events list | Events marked public (and featured) | Links into the member app's event page. |
| Form | `forms` with `audience = 'public'` and `active` | Plan your visit and Contact are ordinary Forms. |
| Give button | the giving page (`give.html`) | No giving data. |
| Groups list | small groups with a new "Show on the website" switch | New field; architect to decide. |
| Kids age groups | kids `rooms` (name, ages/grades only) | Never children's names or counts. |

**Heading-order rule (automatic):** the hero heading is H1. Each later section's first heading is H2. Headings
inside cards, lists and person cards are H3. Text block sub-headings are H3/H4 under their section. The editor
never shows a level picker; it shows a size picker. If an editor deletes the hero, the first section heading
becomes the H1 and the panel says so.

---

## 4. Theme system

### 4.1 How it works
A **theme** is a named set of token values plus a few layout choices (header variant, footer variant, hero
treatment, button style). The church changes any of them in **Site styles** (the right panel with nothing
selected). A section never stores colours or fonts directly; it stores a tone and named sizes, so switching
theme restyles the whole site at once and nothing is stranded.

Tokens are CSS custom properties on the public site's `:root`, prefixed `--w-` so they never clash with the
Hub's tokens. Choices that aren't a single value become `data-` attributes on `<html>` (CSS then reads them).

### 4.2 Colour tokens (built from one brand colour, with contrast guaranteed)

The church picks a **brand colour** (from Settings → Church by default) and optionally a **second colour**
(used for small accents only: eyebrows, icon circles, dividers). The theme supplies the neutrals. Everything
else is derived:

| Token | Meaning | Rule |
|---|---|---|
| `--w-brand` | the brand colour as typed | for reference and decoration only |
| `--w-brand-fill` | colour of solid buttons and the `brand` tone | `--w-brand`, or the nearest shade (same hue, lightness moved) where `--w-brand-ink` reaches 4.5:1 |
| `--w-brand-ink` | text on `--w-brand-fill` | white or the theme's darkest text, whichever contrasts more; must be ≥ 4.5:1 |
| `--w-brand-text` | links and brand-coloured text on `page` and `alt` | brand shade adjusted until ≥ 4.5:1 on **both** `--w-bg` and `--w-alt` |
| `--w-brand-soft` | the `soft` tone background | brand mixed ~8% into `--w-bg` (light themes) or ~18% (dark themes); `--w-text` and `--w-brand-text` must still pass on it |
| `--w-accent-2` | second colour | decoration only (never text), or checked like `--w-brand-text` if used for text |
| `--w-bg`, `--w-alt` | page and alternate section backgrounds | theme |
| `--w-text`, `--w-muted` | main and quiet text | theme; `--w-muted` ≥ 4.5:1 on `--w-bg`, `--w-alt` and `--w-brand-soft` |
| `--w-line` | borders of inputs and outlined buttons | ≥ 3:1 on `--w-bg` and `--w-alt` (non-text contrast) |
| `--w-hairline` | decorative dividers | no minimum (decorative) |
| `--w-inv`, `--w-inv-text`, `--w-inv-muted`, `--w-inv-brand-text` | the `dark` tone | `--w-inv-brand-text` is the brand lightened until ≥ 4.5:1 on `--w-inv` |
| `--w-scrim` | overlay colour for text over photos | see 4.8 |
| `--w-focus` | focus ring | `--w-brand-text` on light tones, `--w-inv-brand-text` on dark; 2px solid + 2px offset; ≥ 3:1 against its background |

**Each tone sets these four for its contents:** `--t-bg`, `--t-text`, `--t-muted`, `--t-link`, plus
`--t-btn-bg`/`--t-btn-ink` (main button) and `--t-line`. Blocks only ever use `--t-*`. That is what makes
"any block in any section" safe.

| Tone | `--t-bg` | `--t-text` | `--t-link` | main button |
|---|---|---|---|---|
| `page` | `--w-bg` | `--w-text` | `--w-brand-text` | `--w-brand-fill` / `--w-brand-ink` |
| `alt` | `--w-alt` | `--w-text` | `--w-brand-text` | same |
| `soft` | `--w-brand-soft` | `--w-text` | `--w-brand-text` | same |
| `brand` | `--w-brand-fill` | `--w-brand-ink` | `--w-brand-ink` (underlined) | inverted: `--w-brand-ink` bg, `--w-brand-fill` text |
| `dark` | `--w-inv` | `--w-inv-text` | `--w-inv-brand-text` | `--w-brand-fill` if ≥ 3:1 against `--w-inv`, else inverted (light) button |
| `image` | the photo + `--w-scrim` | white (or the theme's ink for light scrims) | same as text, underlined | as `dark` |

**Shade adjustment** reuses `hexToHsl`, `hslToHex` and `contrast` from `public/js/contrast.js` (a
`suggestShade`-style search against the theme's surfaces, nearest lightness first), run in the browser for
the live preview and on the server when saving, so a published site can't fail. The panel shows what
happened in plain words: "Your blue is a little light for text, so links use a deeper shade (#2e7abc)." with
"Use my exact colour anyway" available **only for decoration** (it never weakens text or buttons; this is
stricter than the Hub, because the public site must pass AA).

Worked examples (computed with `contrast.js`): a bright yellow `#f2c230` gets dark ink on buttons (11:1) and
links in `#8f6e09` on white; a red `#e63946` gives only ~4.0:1 with white and 4.4:1 with near-black, so
`--w-brand-fill` moves to a slightly deeper red until white passes.

### 4.3 Type tokens
| Token | Meaning |
|---|---|
| `--w-font-head`, `--w-font-body` | families from the font list (4.10), with system fallbacks |
| `--w-head-weight`, `--w-head-case` (`none` / `uppercase`), `--w-head-tracking`, `--w-head-leading` | heading character |
| `--w-body-size` | 1.0625rem (17px) default; 1rem minimum; 1.125rem option ("Larger text") |
| `--w-scale` | ratio between heading sizes: 1.2 (calm), 1.25 (standard), 1.333 (bold) |
| `--w-h1` … `--w-h4`, `--w-small`, `--w-eyebrow` | computed from body size and scale with `clamp()` so phones get smaller headings (e.g. H1 `clamp(2.25rem, 6vw + 1rem, 4.5rem)` at the 1.333 scale) |
| `--w-measure` | 68ch reading width for text blocks |

Sizes are `rem` so the visitor's own text size setting works (as in the Hub).

### 4.4 Shape tokens
`--w-radius-sm`, `--w-radius-md`, `--w-radius-lg` (cards, images), `--w-radius-btn`. Choices in the panel:
**Square** (0/0/0, btn 0) · **Soft** (6/10/16, btn 10) · **Round** (10/18/28, btn 999 = pill).

### 4.5 Button styles
`data-btn` = `solid` (filled) · `pill` (filled, fully round) · `outline` (2px `--t-line`… main is still filled,
secondary outlined) · `underline` (main filled; secondary is text with an animated underline) · `block`
(square, uppercase label, heavy weight). Plus `--w-btn-weight`, `--w-btn-case`, `--w-btn-pad` (Normal /
Generous). Every style: 48px minimum height, 44px minimum target, visible focus ring.

### 4.6 Spacing scale
`--w-space-1` … `--w-space-8` = 4, 8, 12, 16, 24, 32, 48, 64px (in rem). `--w-section-y` (section top and
bottom padding) per **Density**: Compact (48px phone / 64px laptop), Normal (64 / 96), Roomy (80 / 128).
`--w-gutter` 16px on phones (as the design system's phone gutter), 24px tablet, 32px laptop. `--w-max`
content width: Narrow 720, Normal 1120, Wide 1320.

### 4.7 Header and footer styles
`data-header` = `classic` · `centred` · `split` · `over-photo` · `minimal`; `--w-header-bg` (`solid` / `blur`
/ `transparent`), `--w-header-h` 64px phone / 80px laptop, sticky on/off. `data-footer` = `columns` ·
`centred` · `big` · `minimal`, with a footer tone (default `dark`).

### 4.8 Hero treatments and image overlays
`data-hero` = `full-photo` · `split` · `framed` · `big-type`. `--w-scrim` and `data-overlay`:
- **Shade** (default): a gradient from 60% `--w-inv` at the text side to 10% at the other.
- **Even**: 45% black all over.
- **Brand wash**: the brand fill at 70% blended as `multiply`, for a one-colour look (Signal, Studio).
- **Light**: 70% white for dark text on light photos (Meadow).
- **None**: allowed only for `split` and `framed` (text isn't over the photo).

**Text over photos guard-rail:** the editor samples the photo under the text box (in the browser, on a small
canvas) and computes the worst contrast against the scrim. Under 4.5:1 it offers "Make the shade stronger"
(one click) and blocks Publish only if it is under 3:1 for a large heading. Image treatments: `--w-img-filter`
(none / warm / mono for Studio), `--w-img-frame` (none / thin border / soft shadow).

### 4.9 Starter themes

Six themes, each clearly different in type, colour, shape and layout. A seventh, **Signature**, is built
around the motion effects and is specified in 9.4. All values below were checked with
`public/js/contrast.js`: body text 11–20:1; muted text 6.2–8.3:1 on page and alt; input borders 3.1–3.9:1;
the default brand passes as links and buttons. Each theme's default brand is replaced by the church's.

**1. Daybreak: bright and modern.** White space, big full-bleed photography and confident sans-serif
headings. It feels current, like a well-made product site, without being cold. Pill buttons, generous
spacing, a transparent header over the hero that turns white on scroll. Best for churches that want "clean,
modern and simple". *(Proposed for Meadowbrook's test.)*
`--w-bg #ffffff · --w-alt #f3f5f8 · --w-text #111418 · --w-muted #535b67 · --w-line #7d8592 · --w-inv
#0f1720 / text #f5f7fa / muted #b3bcc9 · default brand #1f5fd6 · head Plus Jakarta Sans 700, none, -0.02em ·
body Inter 17px · scale 1.333 · shape Round · btn pill · density Roomy · header over-photo · footer columns
(dark) · hero full-photo, overlay Shade.`

**2. Hearth: warm and editorial.** The Hub's own personality on the web: ivory pages, a soft serif with
character, terracotta accents and photos with soft rounded corners. Reads like a well-designed magazine about
community. Calm, welcoming, a little literary. Uses the fonts the Hub already ships (no extra download).
`--w-bg #f7f1e8 · --w-alt #efe5d6 · --w-text #241d16 · --w-muted #5c5145 · --w-line #8d7f6c · --w-inv
#2a221b / text #f6efe4 / muted #cbbfae · default brand #9a4426 · head Fraunces 500, none, -0.01em, italic
for eyebrows · body Inter 17px · scale 1.25 · shape Soft · btn solid · density Normal · header classic
(solid) · footer big ("See you Sunday") · hero framed · overlay Shade.`

**3. Chapel: classic and timeless.** A traditional serif, navy and stone, thin gold rules and square
corners. Centred headers, outlined secondary buttons, lots of symmetry. Feels established and trustworthy;
suits liturgical or historic churches without looking dated.
`--w-bg #fbfaf7 · --w-alt #edf0f4 · --w-text #1b2230 · --w-muted #4e5767 · --w-line #7f8796 · --w-inv
#15213a / text #f3f1ea / muted #b8c0d0 · default brand #1d3a6e · accent-2 #a8842c (rules only) · head EB
Garamond 500, none, 0 · eyebrow small caps with 0.12em tracking · body Source Sans 3 17px · scale 1.25 ·
shape Square · btn outline · density Normal · header centred · footer centred · hero split · overlay Even.`

**4. Signal: bold and dark.** A dark page, huge uppercase headings and the brand colour as a vivid band.
Energetic and youthful, like a concert poster; great for church plants and student-heavy churches. Block
buttons, no corners, tight spacing, brand-wash photos.
`--w-bg #0e0f11 · --w-alt #1b1d21 · --w-text #f4f4f2 · --w-muted #a7abb2 · --w-line #6c717a · --w-inv
(the light band) #f4f4f2 / text #0e0f11 / muted #4d5058 · default brand #ff6a3d (dark ink on buttons, 6.7:1)
· head Archivo 800, uppercase, 0.01em, leading 0.95 · body Inter 17px · scale 1.333 · shape Square · btn block
· density Compact · header minimal · footer minimal · hero big-type · overlay Brand wash. Dark is its natural
mode; it does not switch with the visitor's device setting.`

**5. Meadow: soft and friendly.** Rounded type, pale green tints, very round corners and light overlays.
Gentle and approachable, strong for family-focused churches and kids pages. Icons in soft circles, cards
with pastel backgrounds.
`--w-bg #fbfdf9 · --w-alt #e8f2e4 · --w-text #1c2a20 · --w-muted #4a5a4e · --w-line #7a8a7d · --w-inv
#1f3d2b / text #f2f8ef / muted #bcd3c1 · default brand #2b7a4b · head Nunito 800, none, 0 · body Nunito
Sans 17px · scale 1.2 · shape Round · btn pill · density Roomy · header classic (blur) · footer columns (dark
green) · hero split · overlay Light.`

**6. Studio: minimal and photo-led.** Black, white and one colour; a high-contrast display serif; photos
large and edge to edge, sometimes in black and white. Feels like a gallery or an architect's portfolio.
Underline-style secondary buttons, thin lines, lots of air. For churches with strong photography.
`--w-bg #ffffff · --w-alt #f1f0ed · --w-text #0a0a0a · --w-muted #555452 · --w-line #8a8986 · --w-inv
#0a0a0a / text #fafafa / muted #b0afab · default brand #b23a12 · head DM Serif Display 400, none, -0.01em ·
body DM Sans 17px · scale 1.333 · shape Square · btn underline · density Roomy · header split · footer
minimal · hero full-photo, overlay Even, image filter mono option.`

Measured (default brand, `contrast.js`):

| Theme | text/page | muted/page | muted/alt | input line/alt | brand text/page | button ink/brand | brand text on dark tone |
|---|---|---|---|---|---|---|---|
| Daybreak | 18.5 | 6.9 | 6.3 | 3.4 | 5.7 | 5.7 (white) | `#447ce4` 4.5 |
| Hearth | 14.8 | 6.9 | 6.2 | 3.1 | 5.8 | 6.5 (white) | `#d3704e` 4.6 |
| Chapel | 15.3 | 7.0 | 6.4 | 3.2 | 10.7 | 11.2 (white) | `#5f89d5` 4.6 |
| Signal | 17.4 | 8.3 | 7.3 | 3.4 | 6.7 | 6.7 (dark) | `#d13000` 4.6 on the light band |
| Meadow | 14.6 | 7.2 | 6.4 | 3.2 | 5.1 | 5.3 (white) | `#40b670` 4.6 |
| Studio | 19.8 | 7.6 | 6.6 | 3.1 | 6.0 | 6.0 (white) | `#d74616` 4.5 |

**Dark mode for visitors:** light themes are not auto-darkened in v1 (a public site is a brand piece; an
auto-dark version of someone's photos and colours often looks wrong). Signal is dark by design. A "Follow the
visitor's dark mode" switch can come later, using the `dark` tone values as the page values.

**Making sites different:** theme × brand colour × font pair × shape × button style × density × header ×
hero treatment × each section's variant and tone. With six themes and the panel's choices that is thousands
of combinations that each still pass AA. "Create my site" also **shuffles section variants and tones** a
little per church (a seeded choice among the variants that suit the theme), so two churches pressing the same
button on the same theme don't get the same home page.

### 4.10 Font list (free, self-hostable, open licence)

All are on Google Fonts' open repository and can be downloaded once and **served from our own server**
(woff2, latin subset, `font-display: swap`), as the Hub already does with Fraunces and Inter. No CDN, no
request to Google from a visitor's browser. Ship the licence file next to each font (as
`public/fonts/OFL-*.txt` does today). Only the two families a site uses are loaded (≤ ~150 KB total target).

| Family | Style | Licence | Good for |
|---|---|---|---|
| Inter | sans | SIL OFL 1.1 | body (already shipped) |
| Fraunces | soft serif | SIL OFL 1.1 | headings (already shipped) |
| Plus Jakarta Sans | geometric sans | SIL OFL 1.1 | headings, body |
| Manrope | modern sans | SIL OFL 1.1 | headings, body |
| DM Sans | geometric sans | SIL OFL 1.1 | body |
| DM Serif Display | display serif | SIL OFL 1.1 | headings only |
| Work Sans | grotesque | SIL OFL 1.1 | headings, body |
| Source Sans 3 | humanist sans | SIL OFL 1.1 | body |
| Source Serif 4 | text serif | SIL OFL 1.1 | headings, long reading |
| EB Garamond | classic serif | SIL OFL 1.1 | headings, long reading |
| Cormorant Garamond | display serif | SIL OFL 1.1 | large headings only |
| Lora | text serif | SIL OFL 1.1 | headings, body |
| Libre Baskerville | text serif | SIL OFL 1.1 | headings |
| Playfair Display | display serif | SIL OFL 1.1 | headings only |
| Nunito | rounded sans | SIL OFL 1.1 | headings |
| Nunito Sans | sans | SIL OFL 1.1 | body |
| Archivo | grotesque (with widths) | SIL OFL 1.1 | bold headings |
| Space Grotesk | quirky grotesque | SIL OFL 1.1 | headings |
| Outfit | geometric sans | SIL OFL 1.1 | headings |
| Atkinson Hyperlegible Next | high-legibility sans | SIL OFL 1.1 (confirm with the downloaded licence file) | body, for churches that want maximum readability |

Rules: display-only families (DM Serif Display, Cormorant Garamond, Playfair Display) are never offered for
body text. The panel shows **suggested pairs first** (each theme's pair plus about ten more, e.g. Lora + Work
Sans, Source Serif 4 + Source Sans 3, Space Grotesk + Inter, Manrope + Manrope, Libre Baskerville + DM Sans),
then "Choose any heading and body font". The licence of every file must be confirmed when the developer
downloads it.

---

## 5. Editor experience

The editor is a hub page (proposed **Church app → Website**, next to App Builder), laptop first for building
and fully usable on a tablet. On a phone it offers quick edits (text, photos, times, publish) but not
building whole pages; it says so kindly.

### 5.1 Layout

```
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ ← Hub   Meadowbrook website ▾   Home ▾     [💻 Laptop | 📱 Phone]   ↶ ↷   Saved ·  [Preview] [Publish] │  top bar
├──────────────┬────────────────────────────────────────────────────┬───────────────────┤
│ PAGES        │                                                    │ SITE STYLES       │
│ ● Home       │   ┌──────────── header ────────────────────────┐   │ (nothing selected)│
│   Plan your  │   │ LOGO     About Kids Watch   [Plan a visit] │   │                   │
│   visit      │   └────────────────────────────────────────────┘   │ Theme   Daybreak ▾│
│   Times and  │  ┌ ⋮⋮ Hero · Full photo ──────── ↑ ↓ ⧉ 🗑 ┐        │ Colours ■ ■       │
│   locations  │  │                                          │        │ Fonts   Aa / Aa   │
│    ├ Howard  │  │   Welcome home                           │        │ Corners ○ ◔ ●     │
│    └ Luxemb. │  │   Sundays 9:00 & 10:45                   │        │ Buttons ▭ ◯ ―     │
│   Kids       │  │   [Plan your visit]  Find a campus →     │        │ Spacing ▪ ▪▪ ▪▪▪  │
│   …          │  └──────────────────────────────────────────┘        │ Header  …         │
│              │            ─────── ＋ Add section ───────             │ Footer  …         │
│ ＋ Add page  │  ┌ ⋮⋮ Service times · Cards ─────────────────┐       │                   │
│              │  │ …                                          │       │                   │
│ Site settings│  └──────────────────────────────────────────┘        │                   │
└──────────────┴────────────────────────────────────────────────────┴───────────────────┘
```

- **Top bar:** back to the Hub; site name (menu: Site settings, Domain, Versions); current page picker (also
  in the left list); device toggle **Laptop / Phone** (and Tablet in the menu); Undo / Redo; a save state
  ("Saved", "Saving…", "Not saved: check your connection" with Retry); **Preview**; **Publish** (main button;
  reads "Published" and greys out when there's nothing new).
- **Left: Pages.** The page list in menu order; drag to reorder (also up/down buttons for keyboard and
  touch, as the Hub's `.cust-list`); indent to make a drop-down. Each page shows a dot: green = published and
  up to date, amber = has unpublished changes, grey = hidden from the menu. Page menu (⋯): Page settings
  (title, address, description, share picture, main next step), Duplicate, Hide from menu, Delete (confirm;
  goes to "Deleted pages" for 30 days). Below: **＋ Add page** (blank, or from a page template) and **Site
  settings**. The panel collapses to icons to give the canvas room.
- **Centre: canvas.** The real page, drawn with the real CSS and real Hub data, at the chosen device width
  (phone is a 390px frame; laptop fills the space up to 1440px, scaled down if needed). Not an iframe
  imitation: the same renderer as the public site plus editing handles.
- **Right: style panel.** Shows what is selected: nothing → **Site styles**; a section → its **Layout**
  (variant pictures), **Background** (tone swatches, image), **Spacing**, **Show on**, and its blocks list
  (with "Hidden in this layout"); a block → its fields and few style choices. Tabs at the top of the panel:
  **Content · Style** (for sections) so content edits and look edits don't mix. On a tablet the panel is a
  sheet from the right, like the Media side panel (`dialog.md-panel`).

### 5.2 Selecting and editing in place
- **Hover** a section: a thin outline and a label tab "Hero · Full photo". **Click**: the outline is solid,
  a toolbar appears at its top-right: **⋮⋮** drag handle, **↑ ↓** move, **⧉** duplicate, **🗑** remove (with
  Undo toast, no confirm dialog), and the panel shows the section.
- **Click a text block** to type directly. A small floating toolbar: **B**, *I*, link, list, size (Normal /
  Large / Small), align. Enter makes a new paragraph; pasting strips formatting except bold, italic, links and
  lists (pasting from Word or the old site comes out clean).
- **Click a heading** to type; its size picker is in the floating toolbar. The level is automatic (3).
- **Click a button** to edit its label in place; a popover asks "Where does it go?" with a searchable list:
  pages, sections on this page ("Jump to Kids"), forms, phone, email, other website.
- **Click a live block** (service times, latest message): the panel explains where it comes from and links
  there: "These times come from Services → Repeating services. Change them there and the website updates by
  itself." No in-place typing on live data.
- **Esc** selects the parent (block → section → nothing). **Tab** moves between sections and blocks for
  keyboard users; every handle is a real button with a label.

### 5.3 Adding sections from a visual library
- **＋ Add section** lines appear between every two sections on hover (and always on touch), and at the end.
- It opens the **section library**: a large panel over the canvas with categories on the left (**Start
  here** (hero, service times, plan your visit, find a campus), **About** (welcome, what we believe,
  leadership, testimonial), **Ministries** (ministries grid, kids, groups), **Media** (latest message, gallery),
  **Next steps** (call-to-action, giving, events, contact), **Basics** (text, FAQ, spacer, embed)) and, on the
  right, **thumbnails drawn in the site's current theme and colours**, one per variant, with the church's real
  data in them. Hover shows a bigger preview. Click inserts; drag drops it where you want.
- A search box ("kids", "map", "times").
- **Saved sections:** any section can be "Saved to my library" (e.g. a custom "Kids band" to reuse on several
  pages).

### 5.4 Drag handles and drop indicators
- Drag a section by **⋮⋮**. While dragging: the section shrinks to a labelled bar, other sections show a
  **4px brand-coloured line with a ＋ dot** where it will land, and the canvas auto-scrolls near the edges.
  Drop outside the canvas cancels. The header always stays first and the footer last; the hero can only sit
  first (the line doesn't appear above it).
- Blocks drag within their section the same way, with a line inside the column. A variant with two columns
  shows both as drop targets.
- Pointer events (mouse, pen and touch), no library. Every drag has a keyboard and button equivalent
  (↑ ↓ buttons; "Move to…" in the ⋯ menu), and reduced-motion users get no animation.

### 5.5 Picking and cropping images
- Click an image (or the image well of a section) → **Choose a picture** sheet with tabs: **Your photos**
  (everything uploaded to the site, newest first, with search by description), **Upload** (drag in or browse;
  many at once), **From Media** (message artwork), and **Free photos** (left out of v1: an outside photo
  service is a new dependency; open question).
- After choosing: the **crop** view shows the shapes this spot uses (e.g. the hero's laptop 16:9 **and**
  phone 4:5 crops side by side) and a **focal point** dot to drag. One focal point serves every shape;
  "Crop separately for phones" is an option.
- **Description** field right there, required: "Describe the photo for people who can't see it (for example,
  ‘Families talking in the lobby after the service’)". A "This photo is only decoration" tick makes it empty.
- Upload rules: JPG, PNG, WebP; up to 15 MB in; the browser resizes and compresses before upload (canvas,
  no dependency) to 2400px wide WebP plus smaller sizes; HEIC from iPhones is converted where the browser can.
  A photo under 1200px wide used in a full-width spot shows "This photo may look blurry on large screens".

### 5.6 Undo and redo
- Every change (typing in a block counts as one change per pause) goes on an undo list for the session,
  up to 100 steps. ↶ ↷ buttons, Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z, and "Undo" on the toast after a removal.
- Changes save to the **draft** automatically (a second after the last edit). Undo works across saves.
- **Versions** (site menu): every Publish is a version with date and who published; "Restore this version"
  copies it into the draft (it doesn't publish until you press Publish). Keep the last 30.

### 5.7 Device preview
- **Laptop / Phone** toggle (Tablet in its menu). The phone frame is 390×844 with the real phone header and
  menu. Switching keeps the selection and scroll position.
- Some settings are per-device and marked with a small device icon: image crop, "Show on", hero height,
  text alignment. Everything else is shared.
- **Preview** opens the page full-screen with no editing handles, with the device toggle and "Back to
  editing".

### 5.8 Draft, publish and preview link
- There is one **draft** of the whole site and one **published** version. Edits never touch the published
  site.
- **Publish** opens a short check: pages changed since last publish (list), and any **problems** that block
  publishing (missing photo descriptions, text over a photo below 3:1, a button with no link, an empty
  required placeholder such as "[Paste your beliefs here]") each with "Show me". **Warnings** (blurry photo,
  long headline, a page with no main next step) don't block. Then **Publish site**. A toast: "Your site is
  live. View it".
- "Publish this page only" is in the Publish button's menu (for a quick fix while other pages are mid-edit).
- **Share a preview link:** makes a private link to the current draft (`/preview/<long random code>`),
  marked `noindex`, which anyone with the link can view without signing in. It stops working after 14 days
  or when turned off. A banner on the preview says "Preview: not published yet".
- Scheduling a publish (e.g. Easter page) is left for later.

### 5.9 Empty state
A church with no site sees one calm screen in the editor area:

```
          ┌──────────────────────────────────────────────┐
          │      [ a picture of three sample site cards ] │
          │                                              │
          │   Your website, built from what the Hub      │
          │   already knows                              │
          │                                              │
          │   We’ll make a first draft with your service │
          │   times, campuses, messages and giving. You  │
          │   can change everything, and nothing goes    │
          │   live until you press Publish.              │
          │                                              │
          │            [ Create my site ]                │
          │            Start from a blank page            │
          └──────────────────────────────────────────────┘
```

An empty **page** shows the ＋ Add section line with "Start with a hero" suggested. An empty **section**
(all blocks removed) shows "This section is empty. Add a block or remove the section."

### 5.10 Guard-rails
| Guard-rail | What happens |
|---|---|
| Contrast | Tones make text contrast automatic. Text over photos is measured (4.8). The brand colour is shade-adjusted for text and buttons (4.2). There is no free text-colour picker. |
| Minimum text size | Body 16px minimum (default 17px), small text 14px, captions never below 14px. Sizes are named, not numbers. |
| Alt text | Required to publish for every non-decorative image; the Publish check lists them. The panel shows a red dot on images missing one. |
| Heading order | Automatic (3). One H1 per page. |
| Link text | Warns on "click here", "here", "read more" alone, and on bare web addresses as link text. |
| One main next step | Each page's settings has **Main next step** (a button). The editor warns if a page has more than one main-style button in its first screen, and offers to turn extras into secondary. |
| Sensible limits | 30 pages; 30 sections per page; nav 7 items; hero headline 80 characters (warning at 60); button label 32; cards 9 per section; gallery 24 photos; events 4. Limits are shown as a gentle message, not a silent refusal. |
| Motion | Every effect follows section 9: reduced motion shows the final state; anything that moves on its own has a pause button; at most two moving things per page; no auto-advancing carousels. |
| Required pages | Home can't be deleted or hidden. Campus pages can be hidden but warn if a Find a campus card links to them. |
| Empty placeholders | Bracketed placeholders in starter copy ("[…]") block publishing on that page until replaced or deleted, and show amber in the editor. |
| Deleting | Removing a section or block is undoable; deleting a page goes to Deleted pages for 30 days. |

### 5.11 The first five minutes (for someone who knows Canva and Squarespace)
**Minute 0–1.** Priya, the church's communications volunteer, opens **Church app → Website**. She sees the
empty state and presses **Create my site**. A short, three-step sheet:
1. "Pick a starting look": six large theme cards, each showing a home page **already filled with her
   church's name, times and one of her uploaded photos** (or a tasteful sample photo if none yet). She taps
   Daybreak.
2. "Your colours and logo": brand colour pre-filled from Settings → Church, with "Add a second colour"
   and "Upload your logo" (SVG or PNG). A live mini-preview updates. If the colour needs a deeper shade for
   text, one plain sentence says so.
3. "Which pages do you want?": the twelve pages ticked (section 6), campus pages listed by name. She leaves
   them all ticked and presses **Build my site**. A 3–5 second progress line ("Adding your service times…",
   "Bringing in your latest message…").

**Minute 1–2.** The editor opens on Home, laptop view, with a one-time **three-tip tour** (dismissable,
never shown again): "Click any text to change it", "Drag ⋮⋮ to move a section, ＋ to add one", "Nothing is
live until you Publish". She clicks the hero headline, types "You belong here", and it changes in place. She
clicks the hero photo, chooses **Upload**, drags in a photo of the lobby, drags the focal point onto a
family's faces, and types a description. The Publish button now shows a dot: there are changes.

**Minute 2–3.** She toggles **Phone**. The hero is still striking; under the headline she sees "Sundays 9:00
& 10:45 · Howard & Luxemburg" and the **Plan your visit** button without scrolling. She switches back. She
hovers between two sections, presses ＋, opens **About → Testimonial**, sees three thumbnails already in
Daybreak's style, and drags "Big quote" in above the footer. She types a quote from a member.

**Minute 3–4.** With nothing selected, she opens **Site styles → Fonts**, tries "Lora + Work Sans", dislikes
it and presses Ctrl+Z; it's back. She tries **Corners → Soft** and keeps it. She clicks the Service times
section and the panel explains the times come from the Hub; "Change them in Services" opens in a new tab.

**Minute 4–5.** She presses **Preview**, scrolls the phone view, then **Publish**. The check says "2 things to
fix first: ‘What we believe’ still has a placeholder; one photo needs a description." She chooses "Show me",
adds the description, and on What we believe chooses **Hide this page for now**. She publishes. The toast
says "Your site is live. View it". Total: under five minutes, without reading help.

What makes this feel like Squarespace for a Canva user: real content from the first second, editing directly
on the page, a visual library instead of a list of names, styles in one panel, and instant, undoable
changes.

---

## 6. "Create my site" starter

### 6.1 What it builds
Pages, in menu order (menu shows Home, Plan your visit, Times & locations, Kids, Ministries, About, Watch,
Give; Contact and What we believe sit under About and in the footer):

| Page | Address | Main next step | Sections (in order) | From Hub data |
|---|---|---|---|---|
| Home | `/` | Plan your visit | see 6.3 | church name, logo, times, campuses, latest message, events, giving |
| What we believe | `/what-we-believe` | Plan your visit | Hero (big-type), What we believe (placeholder), CTA | none |
| Plan your visit | `/plan-your-visit` | Let us know you're coming (form) | Hero (split), Steps (what to expect), Service times, Kids band, FAQ, Plan your visit form | times, campuses, the plan-your-visit form |
| Times and locations | `/times-and-locations` | Plan your visit | Hero (short), Find a campus (cards), Service times (table), CTA | campuses, times, maps |
| Campus page (one per campus) | `/locations/howard`, `/locations/luxemburg` | Plan your visit (campus pre-filled) | Hero (campus photo), Service times (single campus, big), Map and address, Welcome (campus pastor), Kids band, Events (that campus), CTA | campus name, address, time zone, times, events |
| Kids | `/kids` | Plan your visit | Hero, Kids (three columns: classes · check-in · safety), Age groups, FAQ, CTA | kids room names and ages |
| Ministries | `/ministries` | Plan your visit | Hero, Ministries grid, Groups, CTA | groups (shown ones) |
| About / leadership | `/about` | Plan your visit | Hero, Welcome, Leadership, Testimonial, CTA | none (person cards typed or filled once from People) |
| Contact | `/contact` | Send us a message (form) | Hero (short), Contact and map (campus columns), Form | campuses, a contact form |
| Give | `/give` | Give online | Hero (short), Giving (centred), Ways to give, FAQ | the giving page link |
| Watch | `/watch` | Plan your visit | Latest message (featured / live countdown), Media grid by series, CTA | Media library, livestream |

If the church has one campus: no campus pages and no Find a campus section; Times and locations shows the
single campus with its map. If there is no plan-your-visit form, "Create my site" creates a public Form called
"Plan your visit" (name, email, phone, campus, date, number of kids and ages, a question) and asks who should
be told (section 10).

### 6.2 Starter copy
Warm, plain, second person, short. `{church}` and other braces are filled from settings; **[square
brackets]** are placeholders that must be replaced before that page can be published. None of it states a
belief or doctrine.

**Home**
- Hero: **"You’re welcome here."** / "Whoever you are and wherever you’re coming from, there’s a place for
  you at {church}." / [Plan your visit] · Find a campus → · *(live: Sundays {times} · {campus names})*
- Welcome: **"A church family for real life"** / "We’re a community of ordinary people learning to follow
  Jesus together. Come as you are, ask your questions and take your time. We’d love to meet you."
- Plan your visit band: **"New here? We’ll save you a seat."** / "Let us know you’re coming and someone will
  be looking out for you, to help with parking, kids and finding your way." / [Plan your visit]
- Kids band: **"Kids love it here, and parents can relax"** / "Safe, fun classes for every age while you
  enjoy the service." / [About kids]
- Latest message: **"Watch the latest message"** / [Watch online]
- CTA: **"See you Sunday"** / "{next service line}" / [Plan your visit]

**What we believe**
- Hero: **"What we believe"** / "The things that shape who we are and how we live together."
- Body: **[Paste or write what your church believes here. If your current website has a beliefs page, you
  can copy it in: headings and lists are kept.]**
- CTA: **"Have questions? We’d love to talk."** / [Plan your visit] · Contact us →

**Plan your visit**
- Hero: **"Plan your visit"** / "Your first visit should feel easy. Here’s what to expect, and you can let
  us know you’re coming so we can say hello."
- Steps:
  1. **"Find us"**: "{campus addresses}. [Add a parking tip, for example ‘Park near the main entrance;
     guest spaces are marked’.]"
  2. **"Come on in"**: "Friendly people at the door will help you find your way, and there’s coffee waiting."
  3. **"Bring the kids"**: "Check-in is quick, and kids head to classes made for their age. [Add one line
     about where to check in.]"
  4. **"Stay and say hello"**: "After the service, we’d love to meet you. [Add where guests can go, for
     example a welcome desk.]"
- FAQ starters: "What should I wear?" — "Whatever you’re comfortable in. You’ll see everything from jeans to
  dresses." · "How long is the service?" — "[About 75 minutes.]" · "Is there something for my kids?" —
  "Yes. [One line on ages and classes.]" · "Do I have to do anything?" — "Not at all. Come, sit back and take
  it in."
- Form: **"Let us know you’re coming"** / "We’ll keep an eye out for you and help with anything you need."
  Thank-you: "Thank you! We can’t wait to meet you. Someone from our welcome team will be in touch before
  Sunday."

**Times and locations**
- Hero: **"Times and locations"** / "Join us in person on Sunday, at the campus nearest you."
- Each campus card: "{campus} · {times} · {address}" / [Visit {campus}]

**Campus page (per campus)**
- Hero: **"{church} {campus}"** / "Sundays at {times}. We’d love to see you."
- Welcome: **"Welcome to {campus}"** / "[A few warm lines about this campus: the people, the building, what
  makes it home. Add your campus pastor’s photo and name.]"
- Map block heading: **"Find us"** / "{address}" / [Directions]

**Kids**
- Hero: **"Kids"** / "Fun, safe and made just for them, so you can enjoy the service knowing they’re in good
  hands."
- Classes: **"Classes for every age"** / "[Describe your classes, for example: babies and toddlers, preschool,
  and elementary, with what a typical morning looks like.]"
- Check-in: **"Easy check-in"** / "Checking in takes a minute. [Describe how it works at your church, for
  example: where to go, what you’ll receive and how pick-up works.]"
- Safety: **"Keeping kids safe"** / "Your child’s safety matters to us more than anything. [List the safety
  measures your church has in place, in your own words.]"
- CTA: **"Coming with kids this Sunday?"** / "Let us know and we’ll help you get checked in." / [Plan your
  visit]

**Ministries**
- Hero: **"Find your place"** / "There’s more to church than Sunday. Here are some ways to grow, belong and
  serve."
- Cards (one per ministry): "[Ministry name]" / "[One line about who it’s for and when it meets.]"
- Groups: **"Groups"** / "Groups are smaller circles of people who meet to share life, pray and grow
  together." / [Ask about groups]

**About / leadership**
- Hero: **"About {church}"** / "Who we are, and the people you’ll meet."
- Welcome: **"Our story"** / "[Tell your church’s story in a few sentences: how it began and what you hope
  for your community.]"
- Leadership: **"Our team"** / person cards "[Name] · [Role]".

**Contact**
- Hero: **"Get in touch"** / "Questions, prayer requests or just want to say hello? We’d love to hear from
  you."
- Details: "{campus} · {address}" · "[Phone]" · "[Email]" · "[Office hours]"
- Form thank-you: "Thanks for getting in touch. We’ll reply soon."

**Give**
- Hero: **"Give"** / "Thank you for your generosity. Your giving helps {church} serve our community and
  welcome new people every week."
- Giving: [Give online] / "Giving online is safe and takes a minute."
- Ways to give: "Online" · "In person on Sunday [where]" · "[By post: address]"
- FAQ: "Can I set up a regular gift?" — "Yes, choose how often when you give online." · "Will I get a
  statement?" — "[Yes, once a year, by email.]"

**Watch**
- Live/latest: **"Watch online"** / "Join us live on Sundays at {times}, or catch up on recent messages."
- Grid: **"Recent messages"** (by series)
- CTA: **"Even better in person"** / [Plan your visit]

### 6.3 The Home page (default order)
1. Header (theme's variant; main button "Plan your visit")
2. Hero (theme's treatment) with live service times line and **Plan your visit** + "Find a campus"
3. Service times (strip or cards; Find a campus cards when 2+ campuses)
4. Welcome / about
5. Plan your visit (short band)
6. Kids (short band)
7. Latest message
8. Ministries grid (3 tiles)
9. Events (small, featured only; left out if none)
10. Call-to-action band ("See you Sunday")
11. Footer (with Powered by Steeple)

### 6.4 Moving in from an old site
"Create my site" offers **Import text from your old site**: paste a page's text (or later, its address) into
a page; headings, paragraphs and lists are kept, everything else is dropped. A checklist page in Site
settings lists the old site's addresses with the new page each one should redirect to (so search ranking
isn't lost when Meadowbrook leaves Subsplash by August 2027). Building redirects is the architect's call.

---

## 7. The guest journey

### 7.1 Above the fold on a phone (390×844)
```
┌──────────────────────────────┐
│ [LOGO]           Visit  ☰ Menu│  64px header (main button + menu)
├──────────────────────────────┤
│                              │
│  (photo, shade overlay)      │
│                              │
│  You’re welcome here.        │  H1, 2 lines max at 36–40px
│  There’s a place for you at  │  1–2 lines
│  Meadowbrook.                │
│                              │
│  ◷ Sundays 9:00 & 10:45      │  live times chip (or "Next: Sun 9:00")
│    Howard · Luxemburg        │
│                              │
│  [   Plan your visit    ]    │  main button, full width, 48px
│   Find a campus →            │  secondary text link
│                              │
├──────────────────────────────┤  next section peeks in (85% hero)
│ Service times …              │
└──────────────────────────────┘
```
- Must be visible without scrolling: church name or logo, a headline, **service times**, **Plan your visit**.
  The editor's phone preview draws a faint "fold" line at 700px to show this, and warns if the main button
  falls below it.
- Hero photo: served at 960px wide WebP for phones, `fetchpriority="high"`, no lazy load; all other images
  lazy. Target: the first screen is readable in under 2.5 seconds on a mid-range phone on 4G (LCP), page
  weight under 1 MB for Home with photos.
- **Sticky next step (option, on by default):** once the hero scrolls away on a phone, a slim bar at the
  bottom shows "Plan your visit" (respecting the home indicator safe area). Hidden on the Plan your visit page
  itself and while the menu is open.

### 7.2 One main call to action per page
Each page has a **Main next step** in its settings (defaults in 6.1). It drives: the header button on that
page (on Plan your visit it switches to "Watch online" or the page's own form), the sticky phone bar and the
CTA band. Guests are always one tap from Sunday: Plan your visit, a campus page or Watch online.

### 7.3 Campus pages
- One page per active campus, generated from `campuses`, at `/locations/<campus-short-name>`, each with its
  own **address** (`<address>`), **times** (live, the campus's time zone), **map** and directions links
  (Apple Maps and Google Maps addresses built from the street address; no API key), campus photo, campus
  pastor and that campus's events.
- **No campus picker on arrival**, as Meadowbrook asked. "Find a campus" (header menu, hero link, Times and
  locations page) leads to the campus pages. The Plan your visit form on a campus page pre-fills that campus.
- A campus page's title: "{church} {campus} · Sundays at {times}".

### 7.4 Search and sharing basics
- **Titles:** `<title>` = page title + " · " + church name (Home: "{church} · Church in {town}" by default,
  editable). 30–60 characters suggested; the page settings show a Google-style preview.
- **Descriptions:** one per page, 120–160 characters, starter text pre-filled (e.g. Plan your visit: "Plan your
  first visit to {church}: service times, parking, kids and what to expect."). Warn if empty or duplicated.
- **Headings:** one H1 per page (3).
- **schema.org (JSON-LD):** on Home, `Church` (a `PlaceOfWorship`) for the church with `name`, `url`,
  `logo`, `sameAs` (social links), and `location`/`department` listing each campus; on each campus page a
  `Church` with `address` (`PostalAddress`), `geo` if known, `telephone`, `openingHoursSpecification` for
  service times, and `url`; `Event` for each event shown (name, `startDate`, `location`, `eventStatus`,
  `eventAttendanceMode`); `VideoObject` for the featured message on Watch (name, `uploadDate`,
  `thumbnailUrl`, `embedUrl`); `BreadcrumbList` on campus pages. Built from live data at serve time, never
  typed.
- **Open Graph and sharing:** `og:title`, `og:description`, `og:image` (1200×630, auto-cropped from the page's
  hero using its focal point, or the site's share picture), `og:url`, `og:type=website`, `twitter:card=
  summary_large_image`. A share preview in page settings shows how a link looks in a message.
- **Also:** `sitemap.xml` (published pages only), `robots.txt`, canonical URLs on the church's own domain,
  `noindex` on preview links and hidden pages, `lang` on `<html>`, clean addresses, 301s for renamed pages.
- **Google Business Profile:** a short help guide for the church (one profile per campus, same name, address,
  phone and times as the site, link to the campus page). Guidance, not an integration.

### 7.5 Accessibility for every published page
WCAG 2.2 AA: contrast by tone; visible focus (2.4.7, 2.4.11 focus not obscured: the sticky header and phone
bar must not cover the focused element; use `scroll-padding-top`); target size 24px minimum (2.5.8), and we
use 44px; skip link "Skip to content"; landmarks (`header`, `nav`, `main`, `footer`); menus work with the
keyboard and close on Escape; reduced motion respected; no auto-advancing content; forms with visible labels
and errors next to fields; text resizes to 200% without loss (rem sizes, no fixed heights on text boxes);
reflow at 320px with no sideways scroll; language set. Hand each theme to `accessibility-specialist` before
launch.

---

## 8. Meadowbrook's test site

The owner's first use is to judge how intuitive the builder is, so the test site should take under an hour
with real photos and no help.

- **Theme:** **Daybreak** (clean, modern, simple; a striking full-photo hero). Brand colour and logo from
  Meadowbrook's brand files when they arrive (until then the Hub's brand colour). Fonts: Daybreak's Plus
  Jakarta Sans + Inter, unless the brand files name fonts (if those are paid fonts, pick the nearest free one
  from 4.10 and note it). Corners Round, buttons pill, density Roomy.
- **Second choice to compare:** Hearth (same content, one click), so the owner can see how different the
  themes really are.
- **Pages:** Home · Plan your visit · Times and locations · Howard · Luxemburg · Kids · Ministries · About
  (with leadership) · What we believe (pasted from the current site) · Watch · Give · Contact.
- **Home, top to bottom:**
  1. Header *Over the photo*: logo, menu (Plan your visit, Times & locations, Kids, Ministries, About, Watch,
     Give), main button **Plan your visit**.
  2. Hero *Full photo*, Full screen: their best wide photo of a Sunday (people, not an empty stage), Shade
     overlay. "You’re welcome here." / one line / live "Sundays {times} · Howard · Luxemburg" / **Plan your
     visit** · Find a campus →.
  3. Find a campus *Cards* (Howard, Luxemburg): campus photo, town, next service time, "Visit Howard" /
     "Visit Luxemburg".
  4. Welcome *Pastor's welcome*: portrait, three warm sentences, "Meet our team →".
  5. Plan your visit *Steps* (tone `soft`): Park · Come in · Kids · Say hello, then **Plan your visit**.
  6. Kids *Three columns*: Classes · Easy check-in · Keeping kids safe, with a photo; "About kids →".
  7. Latest message *Featured* (tone `dark`): newest message from the media library; "Watch online".
  8. Ministries grid *Photo tiles*, 3 tiles (e.g. Students, Groups, Serving).
  9. Testimonial *Big quote*: one member's line.
  10. Events *Three cards*, featured only (left out if none).
  11. CTA band *Photo band*: "See you Sunday" / **Plan your visit**.
  12. Footer *Columns* (dark): logo and one line, Howard and Luxemburg addresses and times, links, social,
      small print, **Powered by Steeple**.
- **Plan your visit form** goes to the First Impressions team (section 10, question 1).
- **Watch** page: featured latest/live, then the media library by series (In the app only).
- **What the owner should try** (a short script to judge intuitiveness): change the hero photo and crop it;
  reword the headline; add a Testimonial; move Kids above Plan your visit; switch theme to Hearth and back;
  undo twice; check the phone view; share a preview link; publish. Note anything that needed help.

---

## 9. Motion and effects

The owner sent five example sites. What he likes most about them is their motion: thewayhouston.church,
tabjoy.church, newlifeterrehaute.com, greaterfaithlc.church and unveilyourstory.com. This section turns the
effects the coordinator found there into **switches staff can turn on**, per section or per block. Everything
is built with CSS and a little plain JavaScript. There are no animation libraries and no new dependencies.

### 9.1 Rules every effect follows
1. **An option, never a default that can't be undone.** Each effect is a switch in the section's or block's
   **Style → Motion** group. Turning it off leaves the content exactly where it was.
2. **Site-wide motion level** (Site styles → Motion): **Off · Calm · Lively**. Each theme sets a default
   (Signature: Lively; Chapel: Calm). The level sets the default speeds and distances, and Off disables every
   effect at once. A per-section switch can't be livelier than the site level.
3. **`prefers-reduced-motion: reduce` shows the final state with no movement.** Reveals are already
   revealed, words are already highlighted, scribbles are already drawn and counters show their final number.
   Marquees become one still line. Videos and mosaics show their poster or a still grid, with a **Play**
   button so the visitor can choose. Parallax and hover zoom are off. This is one rule in `site-motion.css`
   plus an early check in `site-motion.js`, not a choice for each effect.
4. **Anything that moves on its own for more than 5 seconds has a visible pause button** (WCAG 2.2.2). That
   means background video, the photo mosaic, marquees and logo-window video. The control is a real
   `<button>`, at least 44×44px. It is always visible (not only on hover), in the bottom-right corner of the
   moving thing, with an icon and words: "Pause video", "Pause photos", "Pause scrolling text". It toggles
   to "Play" and `aria-pressed` follows. Things that move once and stop (reveals, scribbles, counters) don't
   need a pause button.
5. **"Pause all motion" in the footer** of every site with moving content. It is remembered for that visitor
   in `localStorage` (in a try/catch; if storage is blocked it works for the current page only) and
   turns everything into the reduced-motion version.
6. **Content never depends on the animation.** Text and images are in the HTML and visible without
   JavaScript: the hiding class is only added once `site-motion.js` has run (`html.motion`). Search engines,
   print and screen readers always get the final content.
7. **Only `transform` and `opacity` animate**, so nothing shifts the layout (CLS ≤ 0.1). Anything taller
   than a few pixels keeps its space reserved before it animates.
8. **The hero must not wait for motion.** Hero text and the hero photo are never hidden by a reveal. At most
   they get a 300ms fade that starts at once, so the largest content still paints quickly (LCP ≤ 2.5s).
9. **No flashing**: nothing flashes more than 3 times a second (2.3.1), and there is no animated grain flicker.
10. **At most two things move on their own at once.** If a page has more, the editor shows "This page has
    3 moving sections. Guests may find it busy." Only one video plays at a time, and anything off screen
    pauses.
11. **Effects share one small script.** `site-motion.js` (target ≤ 8 KB gzipped, plain JS, one
    `IntersectionObserver`, one `requestAnimationFrame` loop used only by parallax and counters) loads
    only on pages that use an effect, with `defer`.

### 9.2 The effects

Release key: **v1** means it ships with the builder (the photo mosaic hero and the circle scribble moved here by the owner’s decision of 29 November 2026; both are built in W6). **Signature pack** means v1.1, the effects needed for
the Signature look (9.4), straight after v1. **Later** means after that. **Custom** means it is not a builder
option (9.5).

#### Entrance reveals (fade, slide up, scale, stagger) · v1
- **Applies to:** any section except the header, hero and footer. Stagger applies to sections with repeated
  items: cards, ministries tiles, person cards, gallery, feature lists, numbers.
- **Options:** style **Fade / Slide up / Scale up (0.96→1) / Stagger children**. Distance (Calm 12px,
  Lively 32px). Duration (Calm 400ms, Lively 700ms). Stagger step (60–120ms, capped so the last item starts
  within 600ms). Each element reveals once and doesn't replay.
- **Trigger:** `IntersectionObserver` at 15% visible. Elements already on screen at load show at once.
- **Phones:** same effect, with the distance halved and the stagger capped at 4 items.
- **Accessibility:** reduced motion shows everything at once. Content is focusable while hidden, and focus
  forces a reveal, so keyboard users never tab onto invisible things.

#### Highlight swipe · v1
- **Applies to:** Heading and Text blocks. In the floating text toolbar, select words, then **Highlight**,
  which renders as `<mark class="w-hl">`.
- **Options:** colour (**Brand soft / Second colour / Brand**). Shape (**Block / Marker**, a slightly
  tilted brush edge drawn with a background gradient). Animate (**Swipe in on view**, default, or
  **Static**). Duration 600ms. Delay after the heading appears 200ms.
- **How:** `background-size` animates from 0% to 100% on a linear gradient behind the words. It wraps
  correctly over several lines (`box-decoration-break: clone`).
- **Phones:** same.
- **Accessibility:** the text on top of the highlight must reach 4.5:1 against the highlight colour (3:1 for
  large headings). The editor picks the text colour from the highlight's tone and won't offer a highlight
  colour that fails. `<mark>` is announced by some screen readers; that's acceptable because the highlight
  means emphasis. Limit: 2 highlights per page (warning).

#### Scribble that draws itself (circle, underline, squiggle, double underline) · v1 (circle first, built in W6)
- **Applies to:** Heading blocks (one or two words). It is the effect from tabjoy.church's "Disciples".
- **Options:** shape **Circle / Underline / Squiggle / Double underline / Arrow**. Colour **Brand / Second
  colour / Text**. Stroke **Thin / Bold**. Draw on view (900ms), or Static.
- **How:** about 5 hand-drawn SVG paths ship in code. Each is stretched over the word with
  `preserveAspectRatio="none"` and `vector-effect: non-scaling-stroke`, and drawn with
  `stroke-dashoffset`. No uploads and no drawing tool.
- **Phones:** same. Circles are re-fitted when a word wraps. If the word breaks across lines, the editor
  suggests shorter text or Underline.
- **Accessibility:** decorative (`aria-hidden`). It must not cover the letters (the shape sits outside the
  text box with padding). Reduced motion shows it already drawn. Limit: 1 per page.

#### Word-by-word reveal · Signature pack
- **Applies to:** the hero heading and the Big quote heading. One per page.
- **Options:** **Word by word / Line by line**. Step 80–140ms. Rise **0 / 12px**.
- **How:** the server wraps each word in a `<span>`. The real text stays intact and is read normally, and
  the spaces are kept.
- **Phones:** line by line is used automatically for headings over 8 words.
- **Accessibility:** the whole heading is finished within 1.2s. In the hero it starts at once, so the LCP
  isn't delayed (rule 8). Reduced motion shows it all at once.

#### Text marquee · v1
- **Applies to:** a new **Marquee band** section (between sections, like "Welcome to The Way ·" or
  "WELCOME HOME ·"), and an optional strip along the bottom edge of the Hero.
- **Options:** text (≤ 60 characters, e.g. "Welcome home"). Separator (**• / ✦ / — / the logo mark**). Speed
  **Slow 40 / Normal 70 / Fast 110 px per second**. Direction **Left / Right**. Size **M / L / XL**. Tone
  (any). Style **Solid / Outline text** (outline only at XL, where it is still at least 3:1).
- **How:** the text is repeated to fill twice the width. A CSS `@keyframes` animation on `translateX` loops
  seamlessly. Copies after the first are `aria-hidden`.
- **Phones:** same speed in px per second, so it feels the same, with smaller type.
- **Accessibility:** a pause button ("Pause scrolling text"). It also pauses on hover and while anything
  inside has focus. Screen readers hear the text once. Reduced motion shows one still, centred line. The text
  is never the only place important information appears.

#### Photo treatments: grain, duotone or colour wash, black and white · v1
- **Applies to:** any image: hero, photo band, cards, gallery, mosaic and video posters. Set per image, or
  for the whole section ("Apply to all photos in this section"). Themes can set a site-wide default
  (Signature: grain on heroes).
- **Grain:** a static noise texture (an inline SVG `feTurbulence` tile as a data URI, about 1 KB) on a
  `::after` layer with `mix-blend-mode: overlay`. Intensity **Light 6% / Medium 10% / Strong 14%**
  (capped). It is static only; flickering grain is left out because it would move on its own and could
  flash.
- **Duotone:** the photo in greyscale, coloured from a **shadow colour** (default the theme's dark) to a
  **highlight colour** (default the brand fill), with CSS blend layers so it follows a theme change. This is
  the thewayhouston.church blue. Presets: **Brand / Dark and brand / Second colour / Custom pair**.
- **Colour wash:** the brand fill at 40–70% with `multiply` (the Brand wash overlay from 4.8).
- **Black and white:** `filter: grayscale(1)` plus a slight contrast boost.
- **Phones:** same. They are cheap and add no image weight.
- **Accessibility:** text over a treated photo still goes through the text-over-photo check (4.8), with
  the grain layer included. A check against a white photo with a black shade shows the shade needs about
  **55% where the text sits for 4.5:1** (45% for 3:1 large text). The editor raises the shade if it is
  too weak.

#### Image hover zoom · v1
- **Applies to:** Card (photo style), Ministries grid photo tiles, Campus cards, Gallery, Latest message
  cards. It is the tabjoy.church Give / Watch / Visit tiles.
- **Options:** **Off / Gentle (1.04) / Noticeable (1.08)**. 500ms ease-out. Optionally the overlay darkens
  slightly at the same time.
- **How:** the image scales inside an `overflow: hidden` frame on `:hover` and on `:focus-visible` of the
  card's link, so keyboard users see it too.
- **Phones:** no hover, so it is off. Tapping gives a brief press state (darken) instead.
- **Accessibility:** reduced motion uses only the overlay darkening. The label stays at its contrast in
  both states (checked at the darker and lighter overlay).

#### Parallax background · Signature pack
- **Applies to:** the Hero (Full photo), the Photo band call-to-action, and sections with an image
  background. Only background images move; never text, never cards.
- **Options:** **Subtle (moves at 90% of scroll) / Medium (80%)**. Laptop only, or also on phones (off by
  default).
- **How:** CSS scroll-driven animation (`animation-timeline: view()`) where the browser supports it, else
  one shared `requestAnimationFrame` loop setting `translate3d`. Never `background-attachment: fixed`, which
  is broken on iPhones. The image is cropped about 20% taller, so the editor's crop view shows the extra
  margin.
- **Phones:** off by default (battery, and it's jerky on older phones).
- **Accessibility:** off with reduced motion. It moves only while the visitor scrolls, so no pause button is
  needed.

#### Background video hero · v1
- **Applies to:** the Hero, as the **Video** variant (which replaces "Video loop, later" in 2.2), and the
  Photo band call-to-action. It is the newlifeterrehaute.com, greaterfaithlc.church and
  unveilyourstory.com style.
- **Required:** a poster picture, which is also the share image and the first paint; a description of the
  scene for the poster's alt text; and an MP4 (H.264) loop of **≤ 20 seconds and ≤ 6 MB** for laptops. A
  smaller phone version (**≤ 2 MB**, about 540p) is optional. The editor reads the length and size in the
  browser and refuses files over the limits with a plain message ("This video is 14 MB. Please export it
  under 6 MB, for example at 720p; here's how").
- **Options:** shade (as 4.8). Grain (on/off). Playback speed **0.75× / 1×**. On phones **Play the small
  version / Show the photo only**: show the photo when no small version was uploaded.
- **How:** `<video muted loop playsinline preload="none" poster="…">`. The poster is in the HTML. The video
  source is attached only after the page has loaded and only if: reduced motion is off, Save-Data is off,
  "Pause all motion" is off, and the hero is on screen. It pauses when scrolled off screen.
  Only one background video plays per page.
- **Phone data:** browsers don't reliably say whether a phone is on mobile data (iPhones don't share
  connection type). We therefore play only the small version on phones, respect `Save-Data` where it is
  sent, and let the church choose "photo only on phones". This is honest about what we can and can't
  detect.
- **Accessibility:** no sound and no captions needed, because it's decorative. A video that carries
  information belongs in a Video block with captions. The pause button reads "Pause background video",
  and pausing is remembered like "Pause all motion". Text contrast is checked against the poster frame plus
  the shade.

#### Photo mosaic hero (drifting) · v1 (built in W6)
- **Applies to:** the Hero, as the **Mosaic** variant. It is the greaterfaithlc.church look.
- **Content:** 8–24 photos (each needs a description, or "decorative") in 3–5 columns. The headline,
  service-times line and button sit on a **solid or 70% panel** in the centre, because a moving, busy
  background can't be relied on for contrast.
- **Options:** columns 3 / 4 / 5. Drift **Up / Down / Alternate columns**. Speed **Slow (one loop 90s) /
  Normal (60s)**. Corners and gap from the theme. Treatment (any from above: duotone and B&W look
  especially good).
- **How:** each column is a CSS `translateY` animation over a duplicated set of its photos. Photos are
  served at 480px width and lazy-decoded (`decoding="async"`). The first screenful is in the HTML.
- **Phones:** 2–3 columns, slower, 12 photos at most.
- **Weight:** ≤ 800 KB of photos for the whole mosaic. The editor shows the total.
- **Accessibility:** a "Pause photos" button. Reduced motion shows a still grid. Images repeated in the loop
  are `aria-hidden`, so each photo is described once.

#### Logo-window video (logo-shape mask) · Signature pack, with limits
- **Applies to:** the Hero, as a "signature" variant called **Logo window**. Video, or a photo, plays inside
  the church's logo shape on a plain background. As the visitor scrolls it grows until it fills the screen
  and becomes a normal full-screen background (the newlifeterrehaute.com idea).
- **Is it feasible from an uploaded logo? Yes, with conditions.** CSS `mask-image` uses the logo's
  **transparency**:
  - An **SVG** works best: sharp at any size and small.
  - A **PNG with a transparent background** works too (at least 1200px wide).
  - A JPG, or a PNG with a white box behind the logo, does not.
  - Thin wordmarks look weak through a mask, so it works best with a bold, chunky mark.
  - In the browser the editor measures how much of the logo's box is filled (alpha on a small canvas). Below
    about 25% it says "Your logo is quite thin, so the video won't show much through it. A bolder mark or a
    simple shape works better," and offers the built-in shapes instead (circle, arch, cross, rounded
    square).
  - An **SVG is cleaned on upload**: no scripts and no outside references; the architect owns this.
- **Options:** source (video or photo). Growth on scroll **On / Off** (Off keeps the logo window at a
  fixed size). Background tone around the logo. Headline below or beside.
- **How:** `mask-size` grows from about 40% to 2500%, driven by a scroll-driven animation where supported,
  else the shared rAF loop. The section is sticky for about one screen-height of scrolling. When fully open
  it becomes a Background video hero (same rules as above).
- **Phones:** no scroll growth. It shows the logo window, then the content below.
- **Accessibility:** reduced motion shows the opened, full-screen state (or a still poster in the logo
  shape) without the growing animation. The same pause button as the video hero. The church name is always
  in real text (the H1), never only in the shape.
- **Custom, not a builder option:** New Life's full sequence (an X-shaped mask, then a run of different
  full-screen videos, ten in total) is a bespoke build (9.5).

#### Number counters · v1
- **Applies to:** a new **Big number** block (a number, a prefix or suffix such as "+", "M" or "%", and a
  label), used in a new **Numbers** section (3–4 numbers) and allowed in Welcome/about and the
  call-to-action band. For example: "2 campuses", "40+ groups", "1,200 meals served".
- **Options:** count up on view (default) or static. Duration 1.2s, ease-out. Starting value 0 or 80% of
  the final number (smaller jumps for big numbers).
- **How:** `requestAnimationFrame` counting, with `font-variant-numeric: tabular-nums` and the final number's
  width reserved, so nothing shifts.
- **Phones:** same; numbers stack 2 per row.
- **Accessibility:** screen readers get the final number only (the counting text is `aria-hidden`, with a
  visually hidden final value). Reduced motion shows the final number. The numbers are typed by the church,
  not live; the editor's help text says "Use numbers you're happy to keep up to date."

#### Sticky and shrinking header · v1
- **Applies to:** the Header (all variants).
- **Options:** **Stays at the top** (default on). **Shrinks on scroll** (80px to 60px on laptops, the logo
  to about 80%, an Over-the-photo header turns solid). **Hides when scrolling down, shows when scrolling
  up** (phones only, off by default).
- **How:** one `IntersectionObserver` on a 1px sentinel at the top of the page adds a class. Transitions
  are `height` on the header only, so the page below doesn't jump (its space is reserved at the larger
  size).
- **Accessibility:** focus is never hidden under it (2.4.11): `scroll-padding-top` matches the header
  height. Reduced motion changes it instantly. The menu stays reachable.

#### Colour-block sections · v1
- **Applies to:** any section, through its background tone. It is the tabjoy.church teal.
- **Adds to the tones in 4.2:** a **`second` tone** (the second colour as a fill, with its own derived ink,
  checked like `--w-brand-fill`). A **Bold** style for `brand` and `second` tones (larger type and extra
  padding, for statement bands). Optional **edge shapes** between sections: **Straight / Angle / Curve /
  Torn** (simple SVG dividers), which is **Later**.
- **Phones:** same.
- **Accessibility:** contrast is guaranteed by the tone tokens. The editor warns when the same colour block
  sits next to itself (the two sections merge visually).

#### Also seen on the example sites
- **Scroll statements** (newlifeterrehaute.com's huge headline that changes as you scroll) · **Later.** A
  sticky section with 2–5 short lines that replace each other as the visitor scrolls. Reduced motion and
  phones show the lines stacked as a normal list. Scroll-linked, so no pause button is needed, but it must
  not trap scrolling (no scroll-jacking).
- **Scroll-progress indicator** (unveilyourstory.com's side bar) · **Later**, and only for long pages
  (What we believe, About). A thin bar or side line, decorative (`aria-hidden`).
- **Staggered rounded photo pairs** (greaterfaithlc.church's photo-and-text sections) · **v1**, as a new
  layout for Welcome/about called **Photo pair**: two overlapping, offset photos that may reveal with a
  stagger.

### 9.3 Summary table

| Effect | Where | Moves on its own? | Pause button | Phones | Release |
|---|---|---|---|---|---|
| Entrance reveals | most sections, repeated items | no (once) | no | shorter | v1 |
| Highlight swipe | Heading, Text | no (once) | no | same | v1 |
| Scribble draw | Heading | no (once) | no | same | **v1** (circle; the other shapes follow, W6) |
| Word-by-word | hero heading, big quote | no (once) | no | line by line | Signature pack |
| Text marquee | Marquee band, hero edge | **yes** | **yes** | same | v1 |
| Grain, duotone, wash, B&W | any image | no | no | same | v1 |
| Hover zoom | photo cards, tiles, gallery | no | no | off | v1 |
| Parallax | hero, photo bands | only while scrolling | no | off by default | Signature pack |
| Background video hero | hero, photo band | **yes** | **yes** | small file or photo | v1 |
| Photo mosaic hero | hero | **yes** | **yes** | 2–3 columns | **v1** (W6) |
| Logo-window video | hero | **yes** (video) | **yes** | no growth | Signature pack |
| Number counters | Big number block | no (once) | no | same | v1 |
| Sticky / shrinking header | header | no | no | optional hide-on-scroll | v1 |
| Colour-block sections | any section | no | no | same | v1 (edge shapes later) |
| Scroll statements, progress bar | hero / long pages | only while scrolling | no | stacked / hidden | Later |

### 9.4 The Signature theme (seventh theme)

**Signature: bold, dark and moving.** Big condensed uppercase headlines, dark sections, grain on every
photo, a marquee band, and a video or drifting-photo hero. It takes the confident, cinematic feel of the
owner's examples and makes it something staff switch on rather than code. The motion level is Lively, and
it pairs well with one vivid brand colour or a duotone.

`--w-bg #0b0b0c · --w-alt #161618 · --w-text #f5f3ef · --w-muted #a9a6a0 · --w-line #6f6c67 · --w-inv
(the light band) #f5f3ef / text #0b0b0c / muted #55524d · default brand #d7f25a (dark ink on buttons) ·
head Archivo 800 at width 75 (condensed; the font is already in 4.10), uppercase, -0.01em, leading 0.9 ·
alternative head DM Serif Display, for a thewayhouston.church-style serif · body Inter 17px · scale 1.333
(H1 up to 6rem on laptops) · shape Soft (photos 16px, buttons pill) · btn pill · density Roomy · header
over-photo, sticky and shrinking · footer big ("See you Sunday") · hero Video (or Mosaic) · overlay Shade +
grain Medium · motion Lively: slide-up reveals, a marquee band after the hero, hover zoom on tiles,
parallax on photo bands.`

Measured with `contrast.js`: text on page 17.8:1, muted on page 8.1 and on alt 7.4, input line 3.8 on page
and 3.5 on alt, the light band's muted text 7.0, dark ink on the lime brand 15.7. As in Signal, the brand
on the light band fails (1.1), so there `--w-inv-brand-text` is derived (darkened) automatically, and that
tone's buttons are dark.

Any other theme can reach most of this look by turning on the same effects. The difference is that
Signature has them on by default and its type is built for them.

**Meadowbrook's test site on Signature** (an alternative to Daybreak in 8, one click away):
1. Header *Over the photo*, sticky and shrinking. Main button **Plan your visit**.
2. Hero **Video** (a 15-second Sunday clip, with a poster photo; a still photo on phones unless a small
   version is uploaded), Shade + grain. "WELCOME HOME" in condensed caps, word-by-word. The live line
   "SUNDAYS {times} · HOWARD · LUXEMBURG". Pills **Plan your visit** and **Watch online**. Pause
   background video button.
   *Or* the **Mosaic** variant using their recent photos, with "Pause photos".
3. **Marquee band** in the brand tone: "Welcome home ✦ Howard ✦ Luxemburg ✦", Slow.
4. Find a campus: *Cards* with hover zoom.
5. Welcome *Photo pair*. The heading has a highlight swipe on one phrase and a circle scribble on one word.
6. Kids, in the `second` colour-block tone, Bold.
7. Latest message *Featured*, dark.
8. Photo tiles **Visit / Watch / Give** with hover zoom and centred labels (as tabjoy.church).
9. Numbers (optional, only if the church has numbers it wants to share).
10. Call-to-action *Photo band* with parallax: "See you Sunday".
11. Footer *Big sign-off*, with Pause all motion and Powered by Steeple.

### 9.5 Custom build, not a builder option
- New Life's full **multi-video sequence** (a logo mask opening into a run of different full-screen videos,
  ten autoplaying videos on one page). The builder gives one logo-window hero and one playing video per
  page. More than that is heavy on phones and breaks rule 10.
- **Scroll-jacking** storytelling (the page scrolls sideways or locks while a story plays).
- **WebGL or 3D** effects, cursor-following text, custom shaders, and Lottie or other animation files (Lottie
  would also need a library).
- **Animated (flickering) grain** and auto-advancing slideshows. They are deliberately left out (rules 4
  and 9).
- **Choreographed sequences** where several sections animate together on a timeline.

A church that wants one of these would need it as custom work. The builder's job is the 90% look with
no risk of a broken or inaccessible page.

### 9.6 Performance budget
| Item | Budget |
|---|---|
| Home page before video (HTML, CSS, JS, fonts, photos) | **≤ 1 MB** on a phone; **≤ 1.5 MB** on a laptop |
| Site CSS + JS (including `site-motion.css`/`.js`) | ≤ 150 KB, of which motion JS ≤ 8 KB gzipped, loaded only when used |
| Fonts | ≤ 150 KB (two families, latin subset) |
| Hero poster or photo | ≤ 200 KB on phones (960w WebP), ≤ 400 KB on laptops |
| Background video | laptop ≤ 6 MB and ≤ 20 s; phone ≤ 2 MB or none. Loaded after the page has loaded, only when on screen and motion is allowed. One playing per page, at most 3 videos per page in total (the others play on tap) |
| Photo mosaic | ≤ 800 KB in total (480w images) |
| Speed targets (phone, 4G) | LCP ≤ 2.5 s (the poster or photo, never the video), CLS ≤ 0.1, INP ≤ 200 ms |

The editor shows a **page weight meter** in Page settings: "This page is about 1.3 MB. Guests on phones
may wait." It names the biggest items, for example "Hero video 5.8 MB" or "Gallery photos 600 KB". It warns
over budget and never blocks publishing.

**Video files:** there is no video converter on the server, because one (for example ffmpeg) would be a new
dependency, so staff upload ready-to-use MP4s. The help guide gives export settings for phones and common
apps. Whether to add server-side conversion later, or allow a dormant Mux path, is an open question
(10, owner 10).

---

## 10. Open questions

**For the owner**
1. **Plan your visit → First Impressions team:** should the form notify everyone on the First Impressions team
   (a new "tell a team" option on Forms), or one named person per campus? Forms today notify one account.
2. **Who can edit the website?** Admins plus a new **Edit the website** flag (like Edit the app), or reuse the
   Edit the app flag? Either is a permissions change and needs your approval.
3. **"Powered by Steeple":** always shown, or may a church turn it off (e.g. on a paid plan later)? Where
   should it link?
4. **Free stock photos** in the picture picker would need an outside service (e.g. Unsplash's API, free but a
   new outside dependency and key). Leave out for now?
5. **Maps:** a tap-to-load OpenStreetMap embed (free, no key) plus directions links, or directions links only?
   Google's embedded map is free to embed but sends visitor data to Google.
6. **Motion releases:** *answered by the owner on 29 November 2026.* The **photo mosaic hero** and the **circle
   scribble** are in v1 (built in W6, for the Meadowbrook test site), alongside reveals, highlight, marquee, photo
   treatments, hover zoom, background video hero, counters, sticky header and colour blocks. The Signature pack
   (v1.1) keeps word-by-word, parallax, the logo window and the other scribble shapes. Both new v1 effects keep the
   motion rules in 9.1 (reduced motion shows the final state, a pause control, at most two moving things on a page).
7. **Brand fonts:** if Meadowbrook's brand files use paid fonts, may we substitute the nearest free family?
8. **Visitor dark mode:** keep light themes light (my recommendation), or offer "Follow the visitor's device"?
9. **Testimonials and photos of people:** does the church have consent practice for using members' photos and
   words on the public site (especially children)? The kids page should use photos where children aren't
   identifiable unless consent is recorded.
10. **Video files:** staff upload ready-made MP4s (≤ 6 MB laptop, ≤ 2 MB phone, ≤ 20 s) with export help. Or
    should we later add server-side conversion? That needs a converter such as ffmpeg (a new dependency) or
    the dormant Mux path (paid).

**For the chief architect**
1. **Where the site is served:** the church's own domain (and a default `<church>.steeple…` address?), a
   separate Express route group, caching of published pages, and how live blocks are refreshed (render at
   request time with a short cache, or re-render on Hub changes).
2. **Storage:** one draft and one published JSON document per site (pages → sections → blocks), plus
   versions (30) and preview links; or rows per page. Undo stays client-side.
3. **Shared vocabulary module:** `public/js/site-blocks.js` shared by server and browser (like
   `app-widgets.js`) holding `SECTIONS`, `BLOCKS`, `TONES`, `THEMES`, `FONTS` and the token derivation
   (reusing `contrast.js`). Agree the names in 4.2–4.8.
4. **Images:** browser-side resizing before upload (no dependency) to WebP sizes 480/960/1600/2400; storage
   under `/uploads/site/`; HEIC handling; disk budget per church.
5. **Fonts:** ~20 families as static woff2 files under `public/fonts/site/` (about 2–4 MB in the repo), each
   with its licence; only the chosen two are linked on a site.
6. **Groups on the website:** a "Show on the website" switch on small groups (new column) and what is public
   (name, day, area, campus only).
7. **Forms:** "tell a team" for Plan your visit; public forms on the church's domain (CORS / same-origin, the
   `x-mb` header rule for posts from the public site, spam protection with a honeypot and rate limit).
8. **Redirects** from the old Subsplash addresses, and `sitemap.xml` / `robots.txt` per domain.
9. **Text-over-photo contrast check** is done in the browser (canvas sampling); should the server re-check on
   publish, or trust the stored result?
10. **Rich text:** a small, closed set (p, h3, h4, strong, em, a, ul, ol, li) stored as structured data or
    sanitised HTML, with the server enforcing the allow-list (rule 4).
11. **Multi-church:** all of this is per-church site data and settings (rule 8); confirm it fits the
    mobile-and-multichurch plan.
12. **Motion and media (section 9):**
    - Serving video uploads from the disk with range requests and a cache.
    - The per-church video disk budget.
    - Cleaning uploaded SVG logos (no scripts or outside references) before they're used as masks.
    - Where `site-motion.js`/`.css` live, and how a page declares which effects it uses so the script loads
      only when needed.
    - Whether the editor's page-weight meter is computed on the server.

---

## 11. Handoff

```
Summary: Design spec for the website builder: pages → sections → blocks, 19 section types (+ basics) with
  3–5 variants each, 16 blocks (7 live from Hub data), a token system that derives every colour from one
  brand colour with AA contrast guaranteed per section tone, six distinct starter themes with measured
  contrast, 20 OFL fonts, the editor (layout, add/drag/edit/crop/undo/preview/publish, guard-rails, first
  five minutes), "Create my site" with starter copy for 12 pages (no doctrine), guest journey and SEO,
  Meadowbrook's test site sketch (Daybreak), and Motion and effects (§9: 15 effects, each with where, options,
  phones, accessibility and release; reduced-motion and pause rules; Signature theme; custom-only list;
  performance budget).
Files: docs/plans/website/design.md (new). Read: docs/design-system.md, public/js/app-widgets.js,
  public/js/contrast.js, docs/features.md, docs/architecture.md, .claude/agents/website-designer.md.
Decisions needed: (owner) questions 1–10 in §10, especially who can edit, First Impressions routing, the
  Steeple credit and maps.
Next: chief-architect reconciles §10 architect questions with plan.md; accessibility-specialist reviews §4.9
  §7.5 and §9; training-writer polishes §6.2 starter copy; senior-developer builds after approval.
Evidence: contrast ratios computed with public/js/contrast.js (node script, values in §4.9 and §9.4). No browser
  runs; nothing built; Meadowbrook brand colours not yet received.
```
