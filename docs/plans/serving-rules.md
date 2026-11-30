# Plan: serving rules (per person, per team)

Status: proposed (chief-architect, 30 Nov 2026). Covers master roadmap item 10, "Recurring
availability" ("not on the first Sunday"), which was deferred until worship asked for it.

## Goal and scope
A volunteer on several teams can say, for each team, which Sundays they serve ("Worship: 3rd
Sundays only", "Greeters: 1st and 3rd", "Kids: every other week", "at most twice a month", "only
the 9:00"). Suggestions and autofill follow the rule. Scheduling someone by hand outside it shows a
clear warning with an override, and the override is never silent.

**Out of scope:** person-wide rules that cover every team (a "Copy to my other teams" button does
this instead), rules per position, rules for weekday services or events, telling a volunteer when
someone else changes their rule (it is audited and shown as "Set by ..."), and any tenancy work.

## 1. What exists today (reuse, don't rebuild)
| Piece | Where | How it relates |
|---|---|---|
| Away dates (`blockouts`) | `routes/people.js` `POST/DELETE /blockouts`, `blockoutPerson()` guard (self, or leader+ who can see the person) | One-off dates. Rules are the repeating version. Same guard pattern for "who may set it" |
| Campus eligibility (`serving_campuses`) | `server/eligibility.js`, `PUT /people/:id/serving-campuses` (staff) | Where someone serves. Still checked first; rules decide **when** |
| `conflictsFor()` | `routes/services.js` ~l.334 | Returns `{level, text}` (`block` / `warn`). The rule check becomes one more entry here |
| `candidates()` + sort | `routes/services.js` ~l.373 | Fair-share sort (`recent_count`, `nearby`, `last_served`). This is "suggestions"; there is no frequency preference today |
| `autofill()` | `routes/services.js` ~l.426 | Already skips anyone with **any** conflict, so a rule conflict leaves them out with no extra code |
| Manual assign + overrides | `POST /services/:id/assignments` (409 → `allow_other_campus` / `force`); `public/js/scheduling.js` `scheduleOne()` loops "confirm, retry with flag" | Add a third flag the same way |
| Month schedule members panel | `GET /schedule` `members[]` (`month_count`, `away`) | Shows the rule summary next to the person |
| Person page "Teams and serving" card | `public/js/pages/person.js` ~l.83 | Where the rule goes, one line under each team |
| Member app Serve tab, away dates | `member/main.js`, `js/myschedule.js`, `GET /my/schedule` (returns `teams`) | Where the volunteer sets their own |

No "max times a month" or frequency preference exists anywhere today; `month_count` is only a figure on screen.

## 2. Design
**One rule per person per team, made of up to three optional parts that all have to be met.**
The screen offers them as plain choices rather than "rule types", because real answers mix them
("1st and 3rd, only the 9:00").

1. **How often** (pick one):
   - *Any week* (default, the same as having no rule);
   - *Certain weeks of the month*: tick 1st to 5th. "Week N" = the Nth time that weekday falls in the
     month (`ceil(day / 7)`), so "3rd Sunday" means what people expect;
   - *Every other week from* a date: serves on weeks where `(service date - start date) / 7` is even.
     Worked out from the date strings only, never from today.
2. **At most N times a month** (optional, 1 to 5): distinct service days this calendar month on
   **this team** (not declined, drafts included, this service left out). The fair-share sort stays as it is.
3. **Only these services** (optional): tick service types (for example "Sunday 9:00 AM"). Service
   types and not clock times, so moving the 9:00 to 9:30 keeps the rule. One-time services with no
   type ignore this part (specials are scheduled by hand).

Plus a short **note** (up to 120 characters, for example "Back in the spring") shown to schedulers.

**Better idea, kept small:** one rule made of parts instead of five types; and no separate
person-wide availability model. Roadmap item 10 ("not on the first Sunday" across everything) is
covered by setting the rule on each team, with a **Copy to my other teams** button.

**Two campuses:** the rule belongs to (person, team), so it follows the team: a campus team's rule
applies at that campus; a church-wide team's rule applies at every campus it serves. The
service-type list offers types at the team's campus (all campuses, named, for a church-wide team),
and only campuses the person may serve at. Campus eligibility is checked first and is unchanged.
Week numbers use each service's own local date.

**Who may set it**
- The person, in the member app, for teams they are on (like away dates).
- A leader of that team (`ledTeamIds`), for people on that team.
- Staff and admins whose campuses cover the person (`visiblePerson` / `canCampus`).
- Everyone who can schedule the team sees the summary; the note only goes to those who see the
  team in full (`seesTeamDetail`), like away reasons.
- Changes by someone else are audited (`serving_rule.set` / `serving_rule.clear`) and the person sees
  "Set by Jo, 3 Dec" under the rule.

**What the scheduler does**
- `conflictsFor()` adds `{ level: 'rule', text: "Outside Sarah's Worship rule: 3rd Sundays only" }`.
- Candidates: people outside their rule are sorted after those inside it (still before anyone
  blocked) and show an amber pill with the text. **Show everyone** stays.
- Autofill: skipped (it already skips any conflict). "No one free" counts stay correct.
- Manual (picker, month grid, drag and drop, Find a replacement): `POST /services/:id/assignments`
  returns 409 `{ outside_rule: true, error: text }` unless `allow_outside_rule: true`. `scheduleOne()`
  asks "Outside their usual pattern" with **Schedule anyway**. Any leader who may schedule the team can
  override; the rule is a preference, not a permission.
- After an override the assignment keeps `outside_rule = 1`, so Who's serving and the month grid show a
  small "Outside rule" pill. That way it isn't silent for the next person to look, either.
- The volunteer's request email and app card say nothing about it; they can still decline.

## 3. Schema (appended migration; number left open, after 48 and anything held on other branches)
```sql
CREATE TABLE serving_rules (
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  team_id   INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  weeks TEXT NOT NULL DEFAULT '',          -- '1,3' = 1st and 3rd; '' = any week
  every_other_from TEXT,                   -- 'YYYY-MM-DD' anchor; NULL = off
  max_per_month INTEGER CHECK (max_per_month IS NULL OR max_per_month BETWEEN 1 AND 5),
  note TEXT NOT NULL DEFAULT '',
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (person_id, team_id),
  CHECK (weeks = '' OR every_other_from IS NULL)   -- one "how often"
);
CREATE TABLE serving_rule_services (
  person_id INTEGER NOT NULL,
  team_id   INTEGER NOT NULL,
  service_type_id INTEGER NOT NULL REFERENCES service_types(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, team_id, service_type_id),
  FOREIGN KEY (person_id, team_id) REFERENCES serving_rules(person_id, team_id) ON DELETE CASCADE
);
ALTER TABLE assignments ADD COLUMN outside_rule INTEGER NOT NULL DEFAULT 0;
```
- Additive only; rollback = old code ignores the tables. No backfill.
- **L2 (done):** a rule is deleted when the person leaves the team (removing them on the team screen, or
  deleting the position that was their only place), in the same transaction, audited as
  `serving_rule.clear` with `left_team`; rejoining starts with no rule. Merging and person/team deletion
  already handled it (merge moves or drops; cascades). Removing a rule = deleting the row (back to "any week").
- **Merge people** (`POST /people/:id/merge`): move rules to the kept person where they have none for
  that team; drop the duplicate's otherwise. Update the list in `docs/database.md#merging-people`.
- Multi-church: both tables hang off `people`/`teams`, so a future `church_id` on those carries over.
  No church-specific values; week numbers and limits are generic.

## 4. API and UI
**Server:** new `server/serving-rules.js` with pure functions `summary(rule)` ("3rd Sundays only",
"1st and 3rd Sundays · at most 2 a month · 9:00 only") and `outsideRule(db, personId, teamId, service)`
→ text or null; unit-tested without a database for the week maths.
| Route | Guard | Notes |
|---|---|---|
| `GET /people/:id` | unchanged | `teams[].rule` = `{ summary, weeks, every_other_from, max_per_month, service_type_ids, note?, updated_by_name, updated_at }`; note per `seesTeamDetail` |
| `PUT /people/:id/teams/:teamId/rule` | volunteer+, then self, team leader, or staff with `visiblePerson`; person must be on the team | Validates; 400 with plain text ("Pick at least one week.") |
| `DELETE /people/:id/teams/:teamId/rule` | same | Back to any week |
| `GET /my/schedule` | unchanged | `teams[].rule` added |
| `GET /services/:id/candidates` | unchanged | `rule` conflicts and `rule_summary` per candidate |
| `POST /services/:id/assignments` | unchanged | 409 `outside_rule`; `allow_outside_rule` sets `assignments.outside_rule = 1` |
| `GET /schedule` | unchanged | `members[].rule_summary`; cells carry `outside_rule` |
| `POST /services/:id/autofill`, `/schedule/autofill` | unchanged | Skip via existing conflict check |

**Hub, person page** (`pages/person.js`, "Teams and serving" card): under each team one muted line,
"Any week" or "3rd Sundays only · 9:00 only", with **Change** for those allowed. The dialog, phone
first, one column:
- "How often does Sarah serve with Worship?" with *Any week* / *Certain weeks* (five large tick boxes
  labelled 1st to 5th) / *Every other week, starting* (date);
- "At most ___ times a month" (optional);
- "Only these services" (ticks, shown only when the team's campus has more than one service type);
- Note;
- a live preview line in plain words. Save / Remove rule.

**Hub, scheduling** (`js/scheduling.js`, `pages/schedule.js`, `pages/service.js`): amber pill in the
picker; confirm on override; "Outside rule" pill on the assignment; the members panel shows the summary
under the name.

**Member app** (Serve tab, next to Away dates): "My teams", each with its rule line and **Change**
(same dialog, worded "you"), plus **Copy to my other teams**. Help page: one short how-to.

Design system: existing `pill warn`, `check` and `dialog`; tap targets of 44px or more; no new components.

## 5. Permissions, tests, docs
- **Permissions:** this is a new self-service field. Volunteers already manage their own away dates;
  leaders can set rules for only the teams they lead. Needs the owner's OK (rule 7) and a short
  `security-specialist` review of the PUT guard (IDOR: someone else's person id, a team the person
  isn't on, a leader of team A editing team B, a campus-limited staff member editing outside their campuses).
- **API tests** (`test/`, fixed dates only): week-of-month incl. 5th Sunday and month edges; every
  other week across a month boundary and before the anchor; max per month counts only this team, drops
  declined, includes drafts, leaves out this service; service types match and untyped services are
  ignored; autofill skips; manual 409 then override sets `outside_rule`; candidate sort order; each
  guard edge above; the note is hidden from a non-leading leader; merge moves rules; deleting a team or
  service type cascades.
- **UI smoke:** `npm run test:ui` adds the person card line and the member app dialog at phone size.
- **Docs:** `database.md` (tables, merge list), `api.md` (routes and fields), `permissions.md` (who
  sets rules, who sees notes), `features.md` (replace the "Recurring availability: Not built" row),
  `master-product-roadmap.md` item 10 (product-manager), help content (training-writer). Release
  checklist applies (it changes scheduling, a verified area).

## 6. Size
About 12 to 16 hours, in **2 PRs** (both touch `routes/services.js` and `js/scheduling.js`; check the
order against the hot-file notes in the roadmap).

| Step | Agent | Read-only? | Depends on |
|---|---|---|---|
| 0. Owner answers the questions below | owner | yes | - |
| 1. Check migration numbering across held branches | database-engineer | yes | 0 |
| 2. PR 1, server: migration, `serving-rules.js`, routes, `conflictsFor`/assign/autofill/schedule, merge, API tests, database/api/permissions docs | senior-developer | no | 1 |
| 3. Guard review of PR 1 | security-specialist | yes | 2 (can run alongside 4) |
| 4. Real-Sunday check of the wording and choices | church-operations | yes | 2 (can run alongside 3) |
| 5. PR 2, UI: person card and dialog, picker/grid pills, override confirm, member app, help text | senior-developer, then ui-ux-specialist for polish | no | 2, 3 |
| 6. Workflow and phone test | qa-engineer | tests only | 5 |
| 7. Accessibility pass on the dialog | accessibility-specialist | yes | 5 (alongside 6) |
| 8. Final review against this plan, features.md and roadmap updated | chief-architect, product-manager | docs only | 6, 7 |

## 7. Owner questions
1. **Go ahead now?** Item 10 was deferred until worship confirmed a need; this request is that need.
   *Recommend:* yes, after the current milestone PRs that touch `services.js` have merged.
2. **May volunteers set their own rule in the app,** or only leaders and staff? *Recommend:* yes, like
   away dates; it is audited and leaders see it before scheduling.
3. **When a leader overrides, should the volunteer's request say so** ("This is outside your usual
   3rd Sundays")? *Recommend:* not in v1. The "Outside rule" pill shows leaders, and the volunteer can decline.

## Owner answers (30 November 2026)
1. **Build now: yes.**
2. **Who can set a rule:** volunteers (for themselves), that team's leaders, and staff. **But keep it low-key for volunteers**: the owner does not want the option "flashed in front of" volunteers, because if everyone sets restrictive rules some teams could end up with no one able to serve. So:
   - no announcement, banner, Home tile or onboarding prompt about it;
   - in the member app it sits quietly inside the team's own detail (My teams → team → "When I can serve"), not on the Home screen or the main availability screen;
   - each team has a leader/staff setting **"Members can set their own serving rule"**, default **on**, so a team that needs coverage can turn self-set rules off (leaders and staff can still set rules for people on that team);
   - leaders see a small count on the team page ("3 people have serving rules") so they notice coverage risk early.
3. **Overrides: yes, be clear both ways.** People outside their rule are left out of autofill and shown last with an "Outside rule" tag; scheduling one by hand shows a warning the leader must confirm. **And** the request the volunteer receives says so ("This is outside your usual serving rule for Worship: 3rd Sundays"), so they can decline easily.

## Owner approvals needed
- New self-service data and who may edit it (permissions, rule 7): question 2.
- Schema: two new tables and one column (additive, no backfill).
- No new dependencies, services or costs.
