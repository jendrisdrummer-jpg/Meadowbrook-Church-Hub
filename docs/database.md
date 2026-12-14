# Database

SQLite through `node:sqlite`, one file per church (`MB_DB`). The schema is defined only by the
`MIGRATIONS` array in `server/db.js` (55 migrations). This page is a map; when it and
`db.js` disagree, `db.js` is right, and this page should be fixed in the same pull request.

## Rules for changing the schema

1. **Append a new migration** at the end of `MIGRATIONS`, with a comment saying what it is for.
   **Never edit or reorder a migration that has shipped**: every church's database has already
   run it (`PRAGMA user_version` counts them).
2. Additive changes (`CREATE TABLE`, `ALTER TABLE … ADD COLUMN` with a default, new indexes) are
   the norm. SQLite can't drop or rename columns easily; avoid needing to.
3. **Destructive changes** (dropping tables/columns, deleting or rewriting existing rows, data
   back-fills that lose information) need the owner's explicit approval (see
   [agent-workflow.md](agent-workflow.md)) and a backup first (Settings → Backups → Back up now).
4. Dates: `TEXT`. UTC timestamps as `YYYY-MM-DD HH:MM:SS` (`datetime('now')`); local service
   and event times as `YYYY-MM-DDTHH:MM` in the campus's time zone. Money: integer cents.
   Flags: `INTEGER 0/1`. Lists/objects: JSON in `TEXT` (`'[]'`, `'{}'`).
5. Foreign keys are on. Choose `ON DELETE CASCADE` (child can't exist alone) or `SET NULL`
   (history should survive) deliberately.
6. Settings that are per church go in the `settings` table (`getSetting`/`setSetting`, JSON
   values), not new tables or env vars. See SaaS notes in [architecture.md](architecture.md).
7. Update this page and add tests for the new tables in the same change.

## Tables by area

Arrows show the main references.

### Church, people and access
| Table | Purpose |
|---|---|
| `settings` | Key → JSON value: church name, brand colour (`brand_color`, the primary), `brand_palette` (`{v: 1, secondary, accent, dark, light}`, `#rrggbb` or `''` = derived from the primary at read time by `public/js/palette.js`; no migration), app config (migration 37 put the "This week" card first on a saved Home layout once), media/podcast/mux settings, backup state, live state… |
| `campuses` | Campuses with time zone, colour, address, and `attendance_mode` (migration 36: `names`, `headcount` or `both`, which screen Take attendance opens first). Most data is campus-scoped. |
| `serving_campuses` → people, campuses | Campuses a volunteer can serve at (migration 32). No rows = home campus only (`people.campus_id`); no rows and no home campus = any campus. Rules in `server/eligibility.js`. |
| `households` → campuses | Families: address, phone, notes. |
| `people` → households, campuses | Everyone in the directory (names up to 100 characters; birthdate a real past date; email shaped like `x@y.z`): contact, birthdate, grade, status, photo, **allergies, medical notes**, sign-up/welcome dates. |
| `household_pickups` → households | Who may pick up the kids. Only `people.household_id` (set null) and this table (cascade) point at `households`; the empty-families tool (Settings → Checks) reads the foreign keys from the schema, so it never removes a household anything still uses. |
| `users` → people | Sign-in accounts: `role`, `campus_ids` (JSON or NULL = all), `finance`, `announce`, `courses` (migration 44: the Course managers switch), `app_layout` (migration 54: the member app's own Home choice, JSON `{order, hidden}` of the church's card ids, NULL = follow the church's layout; separate from `home_layout`, which is the hub's), `attendance` (migration 36: may take attendance at its campuses), `studies` (migration 41: the Bible studies coordinator flag), `life_groups` (migration 45: the small groups team flag; may run small groups at its campuses and see members’ phone and email, nothing else; off for everyone at first), `home_layout` (migration 39: JSON `{order:[cardId], hidden:[cardId]}`, one person's Customise Home choice; NULL = the standard Home), `app_editor` (migration 38: may open the App Builder and save the app; admins always can; off for everyone at first), `site_editor` (migration 47: may open the Website page and, in later steps, build and publish the church website; admins always can; off for everyone at first), `role_auto` (leader via team), `password_hash`, `notify` prefs, `theme` (no longer used by the UI: light/dark is now per device in the browser; the column and `PATCH /me {theme}` remain; `light`, `dark` or `device`; new accounts start as `device`, and migration 37 moved accounts still on the old `light` default to `device`), `link_requested_at` (an unlinked account last asked the office to link it), `deletion_requested_at` (migration 53: when the account asked, in the app, to be deleted, or NULL. It only marks a request for an admin to review; it deletes nothing and is cleared by Cancel or by the person, and goes with the account if an admin deletes it. No separate table: the request, who decided and when are in `audit_log` as `user.deletion_request`, `user.deletion_withdraw`, `user.deletion_approve`, `user.deletion_cancel`). One account per person: index `users_person_unique` (unique where `person_id` is set) is created at startup by `ensureAccountLinkIndex` in `db.js` only when no duplicates exist, not by a migration (see [account-links.md](account-links.md)). |
| `sessions` → users | Sign-in sessions. `token` is the sha256 hex of the cookie value (never the cookie itself); rows from before hashing are converted on startup. Index `sessions_user` on `user_id` (migration 42). Expired rows are deleted once a day (`purgeStale` in `db.js`). |
| `sessions.mfa_at`, `sessions.via` | **Migration 59.** `mfa_at`: when this session passed the two-step second step (NULL: not yet; test sign-in and the demo start sessions with it set). `via`: `google` when the first step was Google (so the setup screen can suggest Google's own 2-Step Verification), else NULL. `purgeStale` deletes both with the session. |
| `user_mfa` → users | **Migration 59.** One row per person who has begun two-step setup: `method` (`email` or `totp`), `secret_enc` (the authenticator secret, AES-256-GCM with a key from `MB_MFA_KEY`; format `v1.iv.tag.ciphertext`, bound to the user id; NULL for the email method), `last_step` (last time step used, so a code can't be replayed), `enabled_at` (NULL while setup waits for its first code), `pending_session` (hash of the session that started setup; only that session sees or confirms the waiting key), `created_at`. Cascades with the user. |
| `mfa_email_codes` → users | **Migration 59.** Emailed second-step codes: `session_hash` (the session that asked; only it can use the code), `salt` and `code_hash` (SHA-256 of salt, user and code; never the code), `expires_at` (10 minutes), `used_at` (single use; a new code spends the old one), `created_at`. Index `mfa_email_codes_user`. `purgeStale` deletes rows over a day old. |
| `user_mfa_backup` → users | **Migration 59.** Ten rows per set-up person: `code_hash` (HMAC-SHA256 with a key derived from `MB_MFA_KEY`, never the code), `used_at` (set when spent; each works once). Index `user_mfa_backup_user`. |
| `login_codes` | Hashed one-time email sign-in codes. Rows older than a day are deleted by the same daily job, except the newest row, so ids never go back (the sign-in cap compares them). |
| `profile_fields`, `profile_values` → people | Custom profile fields (milestones, spiritual journey, classes) with a `visibility` of leader or staff. |
| `audit_log` → users | Who changed what (`audit()` in `http.js`). |
| `feedback` → users, campuses | Feedback from staff and leaders: category, severity, text, page, status, an admin-only note, and `done_note` (what was done, shown to everyone as "You said, we did"). |
| `forms` → campuses, users | Simple staff-configured forms: unique `slug` (the public link; never changes), `title`, `intro`, `campus_id` (NULL = church-wide), `questions` JSON `[{id, label, type, options, required}]` (types text, longtext, choice, multichoice, yesno, date), `audience` (`public` or `signed_in`), `ask_contact` JSON (name/email/phone each `off`, `optional` or `required`), `active` (off = archived: link stops working, responses stay), `notify_user_id`. |
| `form_responses` → forms (cascade), users, people | One response: typed `name`/`email`/`phone`, `answers` JSON, `status` (`new`/`done`) with `done_by`/`done_at`. `user_id` and `person_id` are set **only** from the signed-in account (its linked person), never from a typed email or name. Staff-only. |

### Teams, services and scheduling
| Table | Purpose |
|---|---|
| `teams`, `positions`, `team_members` → people | Ministry teams, their positions, members and leaders (`is_leader`). `teams.members_set_rules` (migration 49, default 1): whether volunteers may set their own serving rule for the team; leaders and staff always may. |
| `blockouts` → people | Dates a volunteer is away. |
| `serving_rules` (+ `serving_rule_services`) → people, teams, service types | **Serving rules** (migration 49): one row per person per team saying which weeks they serve with that team. `weeks` (`'1,3'` = 1st and 3rd of the month, `''` = any week), or `every_other_from` (a `YYYY-MM-DD` anchor; the two can't both be set, enforced by a CHECK), `max_per_month` (1 to 5 distinct service days this month on this team), a short `note` (120 characters), `updated_by`/`updated_at` (shown as "Set by …"). `serving_rule_services` lists the service types the rule is limited to (none = any); deleted with the rule or the service type. No row = any week. Leaving a team deletes the person's rule for that team (removing them on the team screen, or deleting the position that was their only place on it), in the same transaction and audited as `serving_rule.clear` with `left_team`; rules on other teams and already-scheduled assignments stay, and rejoining starts with no rule. Changing someone's positions on a team keeps their rule. Removing a rule deletes the row. "Week N" is `ceil(day / 7)`; every-other-week counts whole weeks from the anchor and works before it too. Logic in `server/serving-rules.js` (pure week maths, `outsideRule`), routes in `routes/serving-rules.js`. |
| `service_types` (+ `service_type_needs`, `service_skips`) | Repeating services ("every Sunday 9:00 at North") that create services ahead of time. |
| `services` → campuses, service_types | Each service: time, title, series, `locked`. |
| `service_needs` → services, positions | How many of each position a service needs. |
| `plan_items` → services, songs, people | Order of service (headers, songs, items; `category`, `info`, `is_start`, `placeholder`). |
| `service_templates`, `template_items`, `template_needs` | Reusable orders of service with fill-in slots. |
| `songs`, `song_files` → songs | Song library and charts/lyrics/audio files. |
| `assignments` → services, positions, people | Who serves where; `status` pending/accepted/declined; draft until `sent_at`; `outside_rule` = 1 when a leader scheduled the person by hand outside their serving rule (migration 49; the tag stays on the assignment and the request says so), `reminded_at` = automatic reminder sent, `nudged_at` = leader’s manual “Remind” (kept apart so a nudge never cancels the automatic one; migration 34). |

### Attendance and check-in
| Table | Purpose |
|---|---|
| `attendance` → services, people | Roll call (marked by the attendance team). |
| `headcounts` → services | Counts per area. |
| `rooms` → campuses | Kids' rooms by age/grade. |
| `checkins` → people, rooms, services | Kids' check-ins with security codes and check-out. Indexes: `checkins_day`, `checkins_code`, `checkins_person` on `person_id` (migration 42), and `checkins_service` on `(service_id, person_id, kind)` (migration 43: the weekly attendance page looks up kids checked in per service). |
| `checkin_devices`, `device_pairings` | iPads paired as check-in stations (token stored as a hash). `app_version` / `app_version_at` (migration 40): the check-in app version the iPad last reported in `x-checkin-version` (`''` = never, or not a whole number), and when. |
| `checkin_events` | **Append-only** record of what happened at kids' check-in (migration 40): `at` (server time), `day` (the campus's local date), `client_at`, `campus_id`, `action` (a closed list in `server/checkin-events.js`), plain ids (`checkin_id`, `person_id`, `household_id`, `device_id`, `user_id`) with name snapshots (`device_name`, `user_name`), `security_code`, `app_version` and a small JSON `detail`. Written by `recordEvent` in the same transaction as the change it records. Read through `GET /checkin/events` (staff and up). |

### Bible studies (migration 41)
Personal studies, mostly one-on-one. Their own small module: nothing here is a small group, and no chat or roster is shared with groups. Studies belong to the whole church; a campus is optional and only for reporting. Every lesson number is optional.

| Table | Purpose |
|---|---|
| `study_materials` | The approved list: `title`, `author`, `lessons` (optional), `teacher_notes`, `active` (retiring keeps history; **never deleted**, `RESTRICT` from completions and studies). Church-wide; no built-in titles |
| `studies` → study_materials, campuses | One study: `material_id` (NULL until a teacher or coordinator picks one), `campus_id` (NULL = church-wide), `status` (`active`, `paused`, `finished`), `started_on`, `finished_on`, `rhythm` (≤ 120), `planned_lessons`, `lesson`, `sessions` (all optional), `coordinator_note` (≤ 280, coordinators and staff only), `request_id`, and groundwork columns for studies a teacher reports without approval (unused so far): `source` (`coordinator` default, or `self`), `reviewed_at`, `material_text` (a material typed in until a coordinator approves it). Never hard-deleted in the app except by an admin for a mistake with nothing finished |
| `study_people` → studies, people | Who teaches and who studies: `role`, `share_contact` (a student agreed to share their phone and email with their teachers), `added_at`, `removed_at` (leaving is soft, so "studies taught" stays). Primary key `(study_id, person_id)`: one role per person per study |
| `study_pending_people` → studies | Groundwork for the member-app PR (no route uses it yet): a student or teacher listed by `display_name` only, not yet linked to a person; `person_id` is set when a coordinator links them |
| `study_completions` → people, study_materials | What profiles read; **outlives the study** (`study_id` is `SET NULL`). `material_title`, `teacher_names` and `teacher_ids` (JSON) are snapshots; `source` (`teacher`, `coordinator`, `profile`, `import`); `revoked_at` / `revoked_by` make an undo soft and audited. A partial unique index allows one live completion per `(study_id, person_id)` |
| `study_requests` → people | The interest queue from the app: always the signed-in person's own record, `format`, `material_id` or `topic`, `times`, `share_contact`, `status` (`waiting`, `matched`, `closed`), `close_reason` (a short list), `study_id`, `handled_by`, `handled_at` |

| `study_sessions` → studies, people, users | **Session logging (migration 50).** One row per meeting: `held_on` (the church's local date), `material_id` / `material_title` (the study's material, saved as text), `lesson` (optional, up to 120), `note` (optional, up to 280), `students` (JSON `[{id, name}]` snapshot of who took part), `logged_for` (the teacher, a person who may have no account), `logged_by` (the account that typed it in), `created_at`, `updated_at`. Cascades with its study (an admin can't delete a study that has sessions, so it only happens by hand). Indexes on `held_on`, `(study_id, held_on)` and `(logged_for, held_on)`. Weekly numbers are counted from `held_on` |

Where a logged session is posted in chat is two settings, not columns: `study_chat_post` (default on), `study_chat_id` and `study_chat_campuses` (the campus list of whoever last saved it; null = all) (a team or group chat; no name is built in). A post is a `messages` row with `kind = 'study'` and no user (shown as "Bible studies"), or an ordinary message from the teacher when they are in that chat. Merging two people moves `study_sessions.logged_for` too. Migration 50, after serving rules (49).
**Share a summary** (Bible studies) adds no table or column: the sheet is built from `study_sessions` on request, and a posted one is an ordinary `messages` row with a `message_files` row (stored under the chat uploads folder like any chat file, so it is in the nightly backup and goes when the chat or message is deleted).

Merging two people moves their `study_people`, `study_completions` (and the teacher ids inside them) and `study_requests`.

### Communication
| Table | Purpose |
|---|---|
| `chats`, `chat_members`, `chat_reads` | Team chats (members follow the roster) and groups. |
| `groups`, `group_members` → people | **Small groups** (Bible study, home groups), separate from serving teams. `groups.campus_id` NULL = church-wide; `group_members.is_leader` marks the people who run the roster. A group never touches `users.role`. Each group has one chat: `chats.group_id` (unique), `chats.kind = 'smallgroup'`; its members are read live from `group_members` (no copy), so leaving the group leaves the chat. `chats.name` mirrors the group name for task and call cards. `groups.group_type` (migration 46; `''` = no type) holds one of the church’s type names as text, not a foreign key, so a type dropped from the list stays on the group. Migration 33. The church’s name for them (“Life groups”…) is not in these tables: it is the settings `group_label` and `group_label_plural`; the list of types is the setting `group_types` (default empty) and the page description is `group_intro` (default “Groups are where people connect, grow and do life together.”). |
| `messages` (+ `message_files`, `message_reactions`) | Messages with replies, mentions, files, reactions, task and call cards. **Private.** Indexes (migration 43): `messages_reply` on `reply_to` (only rows that are replies) and `message_files_message` on `message_id`, so deleting a group chat doesn’t scan every message and file. |
| `calls` → chats | Video calls/meetings (Daily rooms). |
| `tasks`, `task_items`, `task_comments` | Personal, team and chat tasks with checklists, comments, repeats. |
| `notifications` → users | Each account's inbox. The daily job (`purgeStale`) deletes ones **read** more than 90 days ago (by `created_at`, the same text format); unread ones are never deleted. |
| `push_subscriptions` → users, `guest_push` | Devices that allowed push (accounts and guests). Index `push_subscriptions_user` on `user_id` (migration 43). |
| `announcements` | Congregation announcements (audience, schedule, reach). |
| `connect_cards` → people | Cards guests fill in from the app. |

### Courses (code name: classes; migration 44)
The feature was built as Classes and shown as **Courses**; tables and routes keep the `class_` names. What a church calls them is two settings, `course_label` ("Course") and `course_label_plural` ("Courses"), not columns. Migration 44 follows 41 (Bible studies), 42 and 43 (indexes); it was first written as 40 and renumbered when merged onto milestone-1. It also adds `users.courses` (INTEGER, default 0): the "Course managers" switch (added to 44 while 44 was unshipped, so no 45). An optional `classes` settings value can override the defaults `pass_pct` (80), `watch_pct` (90) and `quiz_attempts_per_hour` (20) (`server/classes.js`); nothing in the UI sets it yet.

| Table | Purpose |
|---|---|
| `classes` | Title, description, `campus_id` (NULL = church-wide), `archived`. Archived, never deleted, once anyone enrolled. |
| `class_steps` → classes (CASCADE; only reachable for a class nobody joined) | `kind` session / video / quiz, `sort`, `body`; session: `starts_on` and an optional make-up (`makeup_video_id`, `makeup_video_sec`, `makeup_questions` JSON); video: `video_id` (YouTube) and `video_sec`; quiz: `questions` JSON `[{id, text, choices, correct}]`. `correct` is never sent to anyone but staff. `archived` retires a step that has history. |
| `class_managers` → classes, users (both CASCADE) | Accounts staff named to see one class's roster and take its attendance. |
| `class_enrolments` → classes (RESTRICT), people (CASCADE) | One row per class and person; `removed_at` is a soft removal. |
| `class_progress` → enrolments (CASCADE), steps (RESTRICT) | One row per enrolment and step: `state` started/done, `method` (attended, absent, makeup, watched, passed, manual), video `position_sec`/`max_sec`/`duration_sec`/`watched`, quiz `score` (best percent)/`attempts`/`passed`, `makeup_notified_at`. **Quiz answers are not stored.** |
| `class_completions` → classes (RESTRICT), people (CASCADE) | Append-only history: `completed_at` (church date), `method` steps/manual, `by_user`, `note` (why, for a manual one), `revoked_at`/`revoked_by` (soft). |

### Website builder (migration 48)
| Table | Purpose |
|---|---|
| `site_pages` → campuses (SET NULL), users (SET NULL) | One row per page: `slug` (UNIQUE; `''` is the home page; lower-case a-z0-9 and `-`, one `/` at most; first segments such as `api`, `app`, `uploads` are reserved in code), `title`, optional `campus_id`, small JSON `nav` and `seo`, `draft` (the page document, JSON, rebuilt by `cleanDoc` on every save, 300 KB at most), `draft_rev` (bumped on each save; an older copy can’t overwrite), `published` and `published_at` (empty until the Publish step), `deleted_at` (soft delete; the address stays taken). |
| `site_publishes` → users (SET NULL) | What each Publish replaced, so a publish can be rolled back. Empty until the Publish step. |
| `site_assets` → users (SET NULL) | The photo library (R6, migration **52** adds most columns). `name` is random (18 hex characters, never the uploaded file name) and is how pages name a photo; `width`/`height`/`bytes` and `ext` (`jpg`, `png` or `webp`) describe the big copy, `small_ext`/`small_bytes` the 800 px copy (`''` until it is uploaded); `alt` is the photo’s description (up to 200 characters), `decorative` says it needs none, `title` is the name shown on the Images screen (never on the site), `focal_x`/`focal_y` (0 to 100, steps of 5) and `crop` (`''`, `square`, `4-3`, `16-9`, `3-4`), and `rev` (bumped when the file is replaced, so browsers fetch the new one). At most 500 rows (checked in code with the insert, not by the database). Files are `<uploads>/site/<name>-1920.<ext>` and `-800.<ext>`: only the resized copies, never the original. A page can only name a photo that has a row here; deleting is refused while a page, gallery or background uses it. |

**Website settings (R7)** are not a table: they are one JSON document in `settings` under the key `site_settings` (`{ v: 1, rev, general, seo }`, see `public/js/site/site-settings.js` for the fields and limits). They are not in `SETTINGS`, so `GET/PATCH /settings` never touch them; `GET/PUT /site/settings` do. No migration.

**Website theme (R8)** is also one JSON document in `settings`, under `site_theme` (`{ v: 1, rev, active, mine_id, mine: [{ id, name, look }] }`, see `public/js/site/theme.js` for the look’s fields; `server/site/theme.js` reads it back through `tidyLook`). `GET/PUT /site/theme` and the routes beside them change it; `GET/PATCH /settings` never touch it. The church’s own colour is read from `settings.brand_color`. No migration (the next free number is still 53).

### Giving (Finance permission only)
| Table | Purpose |
|---|---|
| `funds` | Funds in sections. |
| `gifts` → people, funds, gift_batches, recurring_gifts | Every gift: online (Stripe) or cash/check, amount and fee in cents. **Sensitive.** |
| `recurring_gifts`, `giving_customers` | Stripe subscriptions and customers. |
| `gift_batches` | Offering counts. |
| `statement_sends` | Year-end statements sent. |

### Member app staff cards (migration 56)

No new table. A church whose `settings.app_config` already has a saved Home layout gets the staff cards (`lastsunday`, `biblestudies`, `lifegroups`; staff and admins only) once, right after This week's services (or first when there is none), unless a card of that kind or with that id is already there. A damaged `app_config` is left alone. Owner decision, 2 Dec.

### Calendar (migration 55)
| Table | Purpose |
|---|---|
| `calendar_sources` | One row (id 1): the read-only Google copy's shown `name` ("From Google"), `visible_to` (`admins`, `staff` default, `leaders`), `last_fetch_at`, `last_ok_at` (ISO UTC), `error_code` (a short code, `''` when fine), `event_count`, `tz` (the calendar's own zone name), `held_at` (an empty answer held for an admin to confirm) and `row_errors` (JSON counts of events the last good copy couldn't read). **The secret iCal address is not here or anywhere in the database**: it is only the `MB_CALENDAR_SOURCE_URL` environment variable. The settings table is not used (it holds non-secret state only). |
| `calendar_source_events` → calendar_sources | The copy, replaced whole in one transaction on each good fetch (and kept as it was on a failed or held one). One row per event; a repeating event is one row with its `rrule` and `exdates`, expanded when read. `starts_at`/`ends_at` are `YYYY-MM-DD` (all day, the end is the day after) or the wall-clock `YYYY-MM-DDTHH:MM:SS` in `tzid`; `recurrence_id` marks a changed copy of one date of a series (with the same `uid`); `private` events are stored as "Busy" with no place or description. Kept whole so the later "Bring these into the Hub" import can read it. |

Numbering note: 53 (account deletion) and 54 (member-app Home redesign) were already taken when this was built, so the calendar tables are number 55.
### Hub calendar (migration 57)
Inserts and added columns only. Release batches are created here so the "not released yet" check exists from the start; their screens come in the next PR.
| Table | Purpose |
|---|---|
| `calendars` | The church's own calendars: `name`, `color`, `campus_id` (NULL = church-wide), `team_id` (the team this is the calendar of, unique), `kind`, `audience` (`public` anyone incl. signed out, `members` signed in and not waiting, `rules` only the see-rules), `sensitive`, `archived`. Seeded: Church events (public), Members (members), one per team |
| `calendar_rules` → calendars | See-rules (`action` `see`, `subject` role / team / team_leaders / team_families / campus / level, `value`). Team calendars get `team = id` |
| `event_calendars` → events, calendars | The other calendars an event also shows on (a tagged team's calendar is one) |
| `event_people` → events, people | Who sees a private event's details |
| `event_exceptions` → events | One date of a repeating event: skipped, cancelled, or changed (time, title, place) |
| `calendar_releases`, `calendar_release_teams` | Release batches and their planning-group teams (used by the releases PR) |
| `events` (new columns) | `calendar_id` (home), `status` (`live`, `draft`, `suggested`, `declined`, `cancelled`), `suggested_by`, `review_note`, `private`, `kind`, `rrule`, `recur_until`, `copy_rule`, `easter_offset`, `notes` (editors only), `source`, `import_uid`, `seq`, `updated_at`, `series_of`, `release_id` (RESTRICT) |
| `users.calendar_editor` | The Calendar editor switch (admins always have it) |

`events.published` and `events.visibility` stay as honest legacy flags: `published = 1` only while the event is live, not private, released, and on a public or members calendar, so an older version can never show a team-only, private or unreleased event. Existing events were put on Church events or Members to match their old visibility. Merge list: `event_people.person_id` moves to the kept person when two people are merged. 

### Calendar releases (migration 58)
`calendar_releases.reminded_at`: when the day-before reminder went out (once per batch; cleared when the time changes). The batch tables came with 57. Settings keys (per church, in `settings`, not `SETTINGS`): `calendar_planning_teams` (team ids the planning group starts as), `calendar_timezone` (release-time zone; default the first campus's), `calendar_suggest_roles`. Unreleased = `events.release_id` set and that batch's `released_at` NULL. A batch with events can't be deleted by accident (`release_id` is RESTRICT; the route moves or deletes the events first).

### Events
| Table | Purpose |
|---|---|
| `events` | Calendar events with optional sign-ups, questions, capacity, price. |
| `event_signups` → events, people | Sign-ups (guest key, answers, payment status). |

### Media
| Table | Purpose |
|---|---|
| `media` | The library: YouTube or Mux source, the app's own title/picture/trim/tags, upload state, trimmed copy (`clip_*`), podcast audio (`audio_*`), `status` published / hidden / skipped (left out by a rule) / **review** (“Needs a look”: `skip_reason` holds why). `status` is free text, so adding `review` needed no migration. The playlist, skip words and minimum length are keys inside the `media` settings value (`playlist_id`, `playlist_input`, `playlist_title`, `skip_words`, `min_minutes`). |
| `media_views` | **Media stats** (migration 51): anonymous daily play counts. Primary key `(media_id, day, source, live)`, plus `count`. `media_id` is the library video (0 for a live stream that isn’t a library video), `day` the church’s own date, `source` `app` or `website` (CHECK), `live` 0 or 1. Counted by an upsert; **no person, address, device or time of day is stored**. Index `media_views_day`. Migration 51 also writes the setting `media_views_since` (the day counting began, shown on an empty Media stats page). Numbering: 51 because Bible study sessions (#194) took 50; the held Mux archive PR (#163) must renumber after this. The number is written once, in the migration’s comment, and in the undo lists in `test/app-choices-migration.test.js` and `test/courses.test.js`. |
| `settings` `church_name` | No default in code. Read through `churchName(db)`: the saved name, else the organisation name in `statement_info` (giving statements), else the neutral word “Church”. Settings → Checks warns while no name is saved. |

### Operations
| Table | Purpose |
|---|---|
| `backups`, `backup_files` | Nightly encrypted backup runs and which uploaded files are in Drive. |

### Merging people

`POST /people/:id/merge` runs in one transaction and moves the duplicate's rows to the kept person: assignments, check-ins, blockouts,
plan items, team, group and serving-campus membership, Bible-study rows, `users.person_id`, **and** `gifts`, `recurring_gifts`,
`tasks.assignee_id`, `connect_cards`, `form_responses`, `event_signups`, `study_pending_people` and `template_items`. **Serving rules** move to the kept person for each team where they have none; where both have one, the kept person's wins and the duplicate's is deleted (with its chosen services). Rows keyed by
person are merged: `chat_members` and `profile_values` keep the kept person's row when both have one (the duplicate's leftovers are
deleted); `giving_customers` (person is the key) moves only if the kept person has none, otherwise it stays on the archived duplicate
and the `person.merge` audit line says so. The duplicate's non-empty notes are appended to the kept person's notes as
“From merged record: …”. `checkin_events` is append-only (plain ids) and is not changed. Any new table that references `people(id)` must be added to this list.

## Append-only tables

Some records must outlive the things they describe, and must never be quietly changed. `checkin_events`
is the first. The pattern:

- **Triggers refuse `UPDATE` and `DELETE`** (`BEFORE UPDATE` / `BEFORE DELETE` ... `RAISE(ABORT, '... is append-only')`).
  Corrections are new rows, never edits.
- **No foreign keys** to people, users, households or devices, so deleting a person, account, family or station
  never cascades into the record (and is never blocked by it). Rows hold plain ids plus a **name snapshot**, so they
  still read correctly after the thing they name is gone. A name is joined from `people` at read time only for display.
- The one reference that stays is `campus_id`, with no `ON DELETE` action: a campus with history can't be deleted.
- Times are set in JavaScript (`new Date().toISOString()`), never `datetime('now')`, so tests can fix the clock.
- Rolling the code back leaves the table in place; nothing else reads it.

## Sensitive data

Where the sensitive data lives, so reviews know where to look (standards in
[security.md](security.md)):

| Class | Tables / columns |
|---|---|
| Children's medical and safety | `people.allergies`, `people.medical_notes`, `household_pickups`, `checkins.security_code`. `checkin_events` holds ids, codes and name snapshots only: **never allergies, medical notes, phone numbers, addresses or birthdates** (the recorder truncates an oversized `detail` rather than failing, and accepts free text only as `by_claimed` ≤ 100 and `station_label` ≤ 60 characters, and `audit_log` gets ids and actions only for check-in events) |
| Contact details | `people`, `households`, `connect_cards`, `event_signups`, `form_responses` (typed name, email, phone) |
| Pastoral / spiritual | `studies`, `study_people`, `study_requests` and `study_completions` (who studies with whom, and what they finished; coordinators and staff only, plus each person's own), `profile_values` (staff-visibility fields), `households.notes`, `connect_cards.message`, `form_responses.answers` (free text; may be pastoral or medical, staff-only) |
| Giving | `gifts`, `recurring_gifts`, `giving_customers`, `statement_sends` |
| Private communication | `messages`, `message_files`, `task_comments`, `notifications` |
| Training records | `class_progress` (attendance, quiz scores), `class_completions` (including the staff's `note`), `class_enrolments`; visible to staff, that class's managers (not the note) and the person themselves |
| Credentials | `users.password_hash`, `sessions` (hashed), `login_codes`, `checkin_devices.token_hash`, Drive refresh token in `settings` |
