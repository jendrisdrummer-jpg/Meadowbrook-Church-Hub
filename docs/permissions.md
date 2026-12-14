# Roles and permissions

How access works. Any change here is a security change: it needs the Security Specialist's review
and the owner's approval (see [agent-workflow.md](agent-workflow.md)). Code: `server/auth.js`.

## Who is asking

| Caller | How they're recognised | What they can reach |
|---|---|---|
| **Guest** (no account) | No session | Public app config, events and sign-ups, Watch library and live, giving checkout, connect cards, email reply links, announcements push for guests, the podcast feed |
| **Signed-in account** | `mb_session` cookie (HTTP-only) from Google sign-in, an emailed code or a password; the server keeps only a hash of it. Open live chat pages end when the account signs out, is deactivated or deleted, or has its role, campuses or linked person changed (they reconnect with the new access) | By role, flags and campuses below |
| **Check-in station** (iPad) | `x-station` header with a paired token (stored hashed) | Check-in endpoints, campuses and adding families, at its own campus only (`stationAuth`) |
| **Webhook** (Stripe) | Signature on the raw body | `/stripe/webhook` only |

All non-GET API requests need `x-mb: 1` (`requireAppHeader`), which stops other sites from
posting on a signed-in person's behalf.

## Linking accounts to people

An account is linked to one person in People (`users.person_id`); that's how it sees its schedule,
teams and chats. **Only an admin links an account,** by choosing the person (Settings → Sign-in &
accounts → "Accounts not linked to a person", or the account's "Link to person…"). Nothing links by
name, email or any other guess: no automatic link by exact email, no link from the sign-in policy,
none from team leadership, imports, connect cards or forms. Every link and unlink is audited
(`user.link`, `user.unlink`, with the admin who did it). Accounts already linked stay linked.

**One person, one account.** Every write that sets a person on an account refuses with 409 when
another account already has that person (admin link, adding an account, merging two people who both
have accounts). The database enforces it too, once no duplicates exist: see
[account-links.md](account-links.md) for the audit script and what to do about duplicates.

An unlinked account sees a kind note in the member app ("Your account isn’t connected to your church
profile yet. Someone from the church office will connect it soon."), which calls `POST /me/link-request`;
one notification per account per week: admins for an account with no person, staff for a new self sign-up
(who is linked at once but waits until staff confirm them). Until then it reaches only public things (next section).

### Accounts waiting to be linked see only public things (audit M4, owner decision 1 Dec 2026)

With sign-in set to "anyone", a stranger can verify an email and get an account. So that this is not a way
to see rosters, photos or members-only events, an account is **waiting** (`limited` in `/me`, built in
`toUser`, `server/auth.js`) when its role is `volunteer`, it has **none of the admin-given switches**
(Finance, Announcements, Attendance, Bible studies, Small groups team, Course managers, Edit the app,
Website editor), and **either**:

- it is **not linked** to a person (`users.person_id` is empty), **or**
- it is linked to an **unconfirmed self sign-up**: the person has `signed_up_at` set (created by the app's
  sign-up) and a status that is **not** `regular` or `member`. `NOT IN` is used on purpose, so `guest` and
  `inactive` both stay waiting. `welcomed_at` is never used (leaders set it and it only means "we said hi").

**Staff confirm someone** by changing the person's status to Regular attender or Member, with the existing
staff-only, campus-scoped `PATCH /people/:id`. It takes effect on the account's next request; setting it
back to Guest locks it again, and the account's open chat streams reconnect. A self sign-up has no campus,
so any staff member can confirm one, whatever campuses they cover, and every staff member and admin gets the
waiting notice. **Owner decision (1 Dec 2026, O1, option a):** any staff member, at any campus, may confirm a
self sign-up, and all staff get the waiting notice. An admin's merge or import can also
confirm someone, because both can set a person's status. The status change is audited (`person.update`
with `status: { from, to }`). Push notices about waiting accounts say only that someone is waiting; the
name and email stay in the Hub.

| Who | Waiting? |
|---|---|
| A plain volunteer account with no linked person (a sign-in under "anyone" whose email already matches a person, plus accounts an admin added without choosing a person) | **Yes** |
| A volunteer whose person is a brand-new self sign-up (made by the app with a name) until staff set their status to Regular attender or Member; Guest and Inactive stay waiting | **Yes** |
| A volunteer linked to a person staff or an import added (no `signed_up_at`), even if that person is a guest | No |
| A volunteer linked to a person who is Regular attender or Member | No |
| Leader, staff and admin, linked or not | No: access granted by role stays (an admin or a staff member added by an admin is a deliberate grant) |
| A volunteer an admin gave a switch to, linked or not | No: the switch is a deliberate grant |
| A check-in station | No (it is not an account) |

**One place decides it.** `limitUnlinked` runs at the top of `/api` (`server/index.js`), so every route,
including any added later, is **closed to a waiting account by default** with a `403`
("Your account isn’t connected to your church profile yet…", `not_linked: true`). It opens only:

- **Its own account basics:** `GET /me`, `PATCH /me` (theme), `POST /me/link-request`, `GET /app/config`
  (which carries `user.limited`, so the app can say why), and `GET`, `POST` and `DELETE /me/deletion-request`
  ("Delete my account", below): an account that made its own sign-in can ask for it to go.
- **What a signed-out visitor can already reach**, handled as if signed out (the account is not passed to
  the route at all): public events (`GET /events`, `/events/:id`, sign-ups and `/event-signups/*`, so
  members-only events are 404 and a sign-up is recorded as a visitor's, never tied to the account), Watch
  (`/watch`, `/watch/:id`, `POST /media/views`), the giving page and checkout (`/giving/config`,
  `/giving/checkout`, `/giving/session/:id`), `/public/*` (connect cards, forms, email reply links) and
  the guest push routes.
- The uploaded photo folder (`/uploads`, which holds photos of children) also refuses a waiting account
  (`requireLinked`).

Everything else is closed: services and rosters, `/my/schedule`, groups, chats (including the live
stream), search, people, teams, tasks, notifications, songs, campuses, settings, forms lists, classes,
studies, giving history, feedback, dashboards.

**What the person sees.** The member app draws the visitor view plus "Almost there" with the kind note
and a Sign out button; the Serve, Chat and Tasks tabs and the serving, tasks and This week cards are hidden
(not shown as errors). The Hub sends a waiting account to the member app. The note asks the office once a
week (`POST /me/link-request`). With no person it notifies admins to link it; with a new sign-up's person it
notifies staff to confirm them (the sign-up's own "App sign-up" notice counts as the first, so the first
reminder comes a week later). A waiting sign-up reads "Someone from the church office will confirm it soon."
Staff find them in Connect → App sign-ups ("Waiting for confirmation"), and Settings → Checks counts them.

**How the office clears it.** Two cases:

- **No person:** an admin links it, by hand: Settings → Sign-in & accounts → "Accounts not linked to a
  person" lists each waiting account (the ones that asked first), with a one-click suggestion where exactly
  one person has the same email ([account-links.md](account-links.md)). Nothing links by email. Linking
  takes effect on the account's next request: no sign-out needed. Unlinking puts it back to waiting.
- **Self sign-up:** staff set the person's status (Connect → App sign-ups, or People), as above.

### Delete my account (a request an admin reviews; Apple 5.1.1(v), owner approved 1 Dec 2026)

Every signed-in account, waiting ones included, can ask for its **own** sign-in account to be deleted
(member app: More → Account → Delete my account; Hub: your name's menu → Delete my account).

- **The person's routes** (`GET`/`POST`/`DELETE /me/deletion-request`) act only on `req.user`'s own account, never on an id
  from the request, so nobody can ask for, see or take back anyone else's. `POST` needs `x-mb`, is limited to 5 tries an hour
  per account (asking again and taking it back share the limit), is idempotent (the first time stays; no second notice or audit
  line) and is refused in the public demo.
- **At once, on the first ask:** the account's *other* sessions end and its push subscriptions are removed for every device, this one
  included, so notifications are off everywhere (this device stays signed in so the person can read what happens next). Nothing else changes; the account still works until an admin decides.
- **Admins decide** (`POST /users/:id/deletion-request/approve` or `/cancel`, both `requireRole('admin')`), under the same campus
  rules as account management: a campus-limited admin sees and decides only accounts in reach (`accountInReach`), never their own
  or another admin's. Nobody can approve their own request (400, "Ask another admin"), and the only admin can't be deleted.
  Approve is refused (409) for an account that never asked, so it is not a second way to delete someone; the
  campus check comes first, so an admin outside the account's campus gets 403 either way and learns nothing.
- **Approve runs the existing account-delete code** (`removeAccount` in `routes/setup.js`, also behind `DELETE /users/:id`): the
  account row (sessions and other sign-in rows cascade), push subscriptions, open streams and check-in access are removed, and
  `user.deletion_approve` is audited with the admin who did it.
- **It never touches People.** The person's record, family, giving, attendance, serving history and notes stay. Staff archive or
  edit the person by hand. Signing in again with the same email later makes a new, empty account that waits to be linked (it is not blocked), as after any account delete.
- **Who is told:** every other active admin who could manage that account (admins covering every campus always; a campus-limited admin only in reach), at most once per account per 24 hours, in the inbox and on the lock screen, in generic words (no name or email on either);
  Settings → Sign-in & accounts lists who asked, and Settings → Checks has an "Account deletion requests" row that turns to
  "Check" while any are waiting (it counts every request, whatever the campus, as Checks does for its other rows, and shows no names).

### The sign-in policy decides who may sign in, not who they are

| Policy | May sign in | New account |
|---|---|---|
| Anyone | Anyone who can verify an email | Created as a volunteer, **unlinked** |
| People in the directory | Someone whose email is in People (or in the Workspace domain) | Created as a volunteer, **unlinked** (the directory is only checked to allow sign-in) |
| Workspace domain | Only the church's Google Workspace domain | Created as a volunteer, **unlinked** |
| Invited only | Only accounts an admin added | n/a |

`MB_ADMIN_EMAILS` and the first admin on a fresh install also start unlinked when their email is in People (otherwise they are a brand-new person, below). The only account that
is born linked is someone brand new to the church (their email is not in People, sign-ups are open):
the app adds them to People as a new person flagged "signed up from the app", and links the account to
that new person. It never attaches to an existing person, and a matching email or name only means a
new account that waits for an admin. Someone with a matching email in People signs in unlinked and sees
"We've let the church office know" until an admin links them. Settings → Accounts suggests that person (exactly one non-archived person with the same email, inside the admin's reach) with a one-click, confirmed link; the link is the ordinary admin action and nothing is linked automatically ([account-links.md](account-links.md#suggestions-serverlink-suggestionjs)).

Leading a team gives leader access to the person's account if they have a linked one; it no longer
creates an account. When an admin links an account to someone who already leads a team, the same rule
applies at that moment, also when an admin creates a linked account with Volunteer access (audited as `user.leader_auto`), unless the admin changes the access to something else in the same save.
Unlinking takes back leader access only if it came from leading a team; access set by hand stays.

## Feedback

Anyone signed in can send feedback (rate-limited) and see what they sent and what happened to it.
Admins see all of it from their campuses (and feedback with no campus), with who sent it, and set the status and notes. A sender can only tag a campus they belong to. Admin notifications say who sent it and what kind, never the text. The "You said, we did" list
(`GET /feedback/done`) shows only admins' notes on finished items: no names and no original text.

## Forms

Staff and admins set up forms (Outreach → Forms). A campus-limited account can create and edit forms only
for its own campuses, never church-wide ones, and sees another campus's forms nowhere. **Responses are
staff-only.** For a campus form they are readable by staff who can access that campus; for a church-wide
form only by staff with no campus limit (campus-limited staff see the form in the list but no counts or
answers). Marking a response done is staff; deleting one is admin and audited. Anyone can fill in a
public form without an account (rate-limited, with a hidden honeypot field); a signed-in form needs a
session of any role, and for a campus form the account must be able to access that campus (otherwise 404,
the same rule as the app's More tab). A response is linked to a person **only** through the signed-in account's own linked
person: a typed email or name never links to anyone. The "tell this person" notice carries no answers
("Open Forms in the Hub to read it."), and the person chosen must be staff who can see that form's responses. That is checked again when a response
arrives, so someone demoted, switched off or limited since is simply not told; a person gets at most one notice
per form every 15 minutes. Exporting responses to CSV is audited (`form.export`: title and row count, never
answers). Don't collect children's medical or safeguarding details in forms; check-in is the place for that.

**Retention (recommendation, agreed before any form collects sensitive information):**
- Ask only what the ministry needs to act. No children's medical, safeguarding, financial or
  identity-document details in forms; those belong in check-in, giving or a pastoral conversation.
- Pastoral or personal free text (a prayer request, a care need): mark the response done once
  followed up, and delete it (admin) within **90 days** of being done, unless a pastor asks to keep it.
- Sign-ups and interest forms (volunteer interest, event questions): keep for **12 months**, then
  export what's needed and delete the rest.
- CSV exports are copies outside the hub: download only when needed, keep them off shared drives,
  and delete them when the task is done (exports are audited as `form.export`).
- Archive a form when it closes; archiving keeps responses, so the deletion step above still applies.
- Review open forms and old responses each quarter (the same rhythm as the restore drill).

The hub doesn't delete responses automatically yet; if a form will collect sensitive information
regularly, ask for automatic deletion first.

## Courses (classes)

| Who | May |
|---|---|
| Staff and admins | Create, edit, archive classes and steps at their campuses; church-wide classes only for staff with no campus limit (the same rule as forms). Name and remove class managers, enrol and remove people (each person must be at a campus they reach), take attendance, mark someone finished with a note, undo it, and see everything including scores and the right quiz answers. |
| A class manager (any role, named per class by staff) | See **that class's** roster with each person's step states and scores; mark attendance (here or absent) for that class's session steps. They cannot enrol or search people, see another class, see the right answers or video links, or change anything else. Every mark is in the audit log with their account. |
| The enrolled person (an account linked to a person) | See their own classes, do video and quiz steps and make-ups, see their own scores. |
| Everyone else | Nothing: a class they don't run or aren't in is "not found". |

Two ways in below staff. The **Courses** menu item shows for staff and admins, for accounts with the **Course managers** switch, and for anyone named as a manager of at least one course.

**The switch (`users.courses`, labelled "{Course} managers")** is an account flag like Attendance, set by admins in Settings → Sign-in & accounts or the person's access dialog, and carried in `/me` as `courses`. It is campus-scoped: an account with it works on courses at its campuses, and on church-wide courses only when it has no campus limit (the same rule as staff). A campus-limited admin may grant or change it only for an account whose campus list sits wholly inside their own (an account with no list would reach every campus), and cannot change their own. Every grant and removal is audited (`user.courses`).

| With the switch (volunteer role, at its campuses) | |
|---|---|
| May | See all courses there; create courses (the creator is named a manager of what they make); edit any (details, steps, sessions, quiz, including which answers are right); enrol and remove people; name per-course managers; take attendance; see progress and scores. |
| May not | Mark someone finished by hand or undo it (it carries a private note: staff only); archive a course they don't manage (they can archive ones they made or are named for); open People records, accounts, Settings or any other Hub area; see anyone's email or phone through courses. |
| Search limits (same as group leaders who aren't staff) | The enrol picker (`GET /classes/:id/candidates`) and the manager search give names and photos only, from 3 letters, 10 results, 60 searches an hour per account; at most 30 new people enrolled per rolling day. Staff are not limited and see email in the picker. Rosters and manager lists show names only (no email, phone or role). |

**Taking the switch back** (Settings → accounts, `PATCH /users/:id` with `courses: false`) also removes that account's per-course manager rows, so a course they created is no longer theirs (404 on its roster); each is audited as `class.manager.remove` with `via: "switch_off"`. If their campuses narrow while the switch stays on, only the manager rows for courses outside the new campuses go (`via: "campus_change"`). Staff and admins keep their own access by role and keep their rows.

**Accepted as they are (owner's decisions):** switch holders see the right quiz answers; children appear in the enrol picker, by name and photo only, like everyone else; an admin with no campus limit may grant the switch for All campuses (a limited admin never can).

A **per-course manager** (no switch) is unchanged: one course, its roster and attendance, nothing else. Staff keep everything. Unlike Bible studies the switch is not church-wide, so an account holding it does not put it out of a campus-limited admin's reach as long as its campus list is inside theirs. v1 does not give
whoever assigned a person any extra view: only staff enrol, and staff already see everything. Team leaders see nothing of classes yet.
The right quiz answers (`correct`) go to staff and to Course managers switch holders (they build and edit the quizzes), never to a per-course manager or the enrolled person. Make-up videos and tests are not sent to a person until their make-up is open. Playback is
YouTube, so a class video is only as private as an Unlisted link (anyone with the address can watch); don't put anything confidential in one.

## Calendar: the Google copy (Phase 0)

`server/calendar-access.js` is the one place that decides. **See it:** staff and up by default; an admin can change it to admins only or
leaders and up (`calendar_sources.visible_to`, `PATCH /calendar/google/settings`, admins covering every campus). Volunteers (whatever
switches they hold), waiting accounts, guests and the member app never see it, and it is not in search. **Campus limits do not apply**: Google
events carry no campus, so a campus-limited staff member sees all of them (the page says so). **Refresh now:** any admin. **Confirm an empty
answer, change who sees it or its name:** admins who cover every campus. The Calendar editor switch and the see-order for the Hub's own events are in the section below. Every route checks `calendarAccess` after `requireRole`; the menu follows `canCalendar` in `GET /me`.

## Calendar: the Hub's events (V1 PR 1)

**One function decides:** `calendarAccess(db, user)` in `server/calendar-access.js`. Every route that returns events (`/calendar*`, `/events*`, `/admin/events*`, search, Home counts) asks it; a hidden event is a 404 and absent from lists.

**See order for an event (first answer wins):** 0. **not released yet** (a release batch with no `released_at`): gone for everyone except that batch's planners, before any other rule. 1. Signed out or a waiting account: live, non-private events on `public` calendars only. 2. Admin or Calendar editor with no campus limit: every calendar. 5. A `public` or `members` calendar. 6. See-rules (role, team, team leaders, families of a team, campus) on a `rules` calendar. 9. Campus step: a campus-limited account loses a `rules` calendar that belongs to another campus. (People's allow/deny and levels, steps 3, 4 and 7, come with the levels PR; until then staff without the switch see only public and members calendars and their own teams'.) An event is shown if its status allows (drafts only to editors in reach, suggestions only to editors and whoever suggested them) and any calendar it is on is shown. **Private:** `busy` shows others only the time and "Busy"; `hidden` shows nothing; details go only to the editor who made it, the people named on it and church-wide admins (other editors, even admins with a campus limit, see "Busy" and cannot open or change it). Notes go only to people who can edit the event.

**Add, change, cancel, delete, duplicate:** only **Calendar editors**: every admin, plus any account a church-wide admin gave the switch (`users.calendar_editor`, set in Settings → Accounts, audited as `user.calendar_editor`; a campus-limited admin cannot grant it; accounts holding it are out of a campus-limited admin's reach, and an account holding it is not "waiting"). A campus-limited editor works only on events at their campuses (church-wide events and other campuses are 403) and on calendars of their campuses or a church-wide public or members calendar. Sign-ups, questions, price, and adding or cancelling a sign-up are part of editing. **Seeing an event's sign-up list:** staff and up, and editors. **Suggest:** the roles in `calendar_suggest_roles` (default leader, staff); a suggestion is private to the suggester and the editors, carries no private/notes/sign-ups/price, is limited to 20 a day, and an editor in reach approves or declines it. **Open the Calendar page:** leaders and up, and editors (`canCalendar`); volunteers use the app's Events tab, which follows the same access function.

**Releases (V1 PR 1b):** `unreleased` is step 0 of the see order. **Planners** of a batch: members of its planning-group teams, the person who made it, and admins who cover every campus. Planners **view, add, edit and delete** events in that batch while it is unreleased, even without the Calendar editor switch (a campus-limited planner only at their campuses); they can't set private, notes, sign-ups or price, can't take an event out of the batch (live early: editors only) and can't change the batch (R3). **Other Calendar editors do not see unreleased events** (owner R3) and, outside the group, see a batch's name and time but never its events or count, and can't decide what happens to its events when deleting it. **Make, change, Release now, delete** a batch: Calendar editors who cover every campus (a campus-limited editor or admin: 403). The release announcement needs the Announcements switch or an admin. At the release time planners go back to normal rules (view-only unless editors). **Planning teams (who is on them):** a team is a *planning team* while it is in an unreleased batch's planning group or in the church's default planning teams (it is ordinary again once every batch naming it has gone out, unless it is also a default). **Only an admin can add people to, or remove people from, a planning team** (campus-limited admins too, within the usual team and campus rules); staff (including adding themselves) and the team's own leaders get 403, "Only an admin can change who is on a calendar planning team." Positions and the leader tick of someone already on the team still follow the normal team rules. Every route that changes `team_members` is covered (`PUT`/`DELETE /teams/:id/members/:personId`; the roster's "Add several…" uses the same route; merging people is admin-only already). `GET /teams/:id` returns `planning: true` and the roster hides the add and remove controls from non-admins. Ordinary teams are unchanged.

**Calendars:** Calendar editors make and change calendars; a campus-limited editor only for their own campuses.

## Two-step sign-in (owner decision, 14 Dec 2026)

Admins and anyone with the Finance switch use a second step after signing in: a **code emailed to them** (the default) or an
**authenticator-app code**. The rule is `role = admin` or `finance`, computed on every request: granting either later applies on the
person's next request, and taking it away ends it. Nobody else is asked (staff, leaders and volunteers without Finance are
unaffected). **Rollout switch** (Settings → Sign-in & accounts, setting `require_two_step`, off when this ships): while it is off nobody is
held, and required people may still set it up from their menu; once they have, it applies to them. Once it is on, required people
who haven't set it up are taken through setup at their next request. Until the second step is done, a session reaches only
`/auth/mfa/*`, sign-out and `/api/me` (answered 401 `{needs_mfa:true}`); every other `/api` route answers the same 401. Exempt: test
sign-in (laptop only) and the public demo. Without a usable `MB_MFA_KEY` the email method still works, authenticator-app people are
asked for an emailed code instead, and choosing the app is refused.

| Who | May |
|---|---|
| The person | Set it up (choosing email or the app), enter a code or a backup code, and use “Change how I get my code” (needs a current code from a signed-in session) |
| An admin | Turn the rollout switch on or off (`PUT /api/two-step/rule`, audited `mfa.rule`); off needs an admin who covers every campus |
| An admin covering every campus | Reset anyone's two-step (audited `mfa.reset`); they set it up again on their next request |
| An admin, for themselves | Cannot reset their own two-step from the account screen (403); “Change how I get my code” instead |
| A campus-limited admin | Cannot reset an admin or a Finance holder (outside their reach, `accountInReach`), so effectively nobody; cannot reset themselves |
| Anyone | Cannot reset their own two-step without first passing the second step |
| Whoever runs the server shell | `node scripts/reset-two-step.js <email>`: the last-admin escape hatch (see [development.md](development.md#two-step-sign-in-reset-last-admin-escape-hatch)) |

## Settings → Checks

Admins only (`GET /admin/production-checks`). Shows whether this server is set up safely for real use; never
shows a secret, only yes/no and non-secret values such as `MB_TRUST_PROXY`. It also shows the signed-in admin's own
address as the server sees it (so they can compare it with a “what is my IP” site); that is returned only to that admin and isn't stored.
**Empty families** (`GET /households/empty`, `POST /households/empty/remove`, admins only, campus-limited admins only for households at their own campuses, not church-wide ones): lists and removes households with no people at all (archived people count), no pickup people, no notes and no other table pointing at them. Removal is explicit (confirm naming the count), skips any family that gained a member since the list, runs in one transaction and is audited as `household.remove_empty` (ids and count).
It also has a **Google calendar copy** row: not added yet (info), or set with the last good fetch time and the last error code (warn when the last try failed, an empty answer is held, the copy is over two hours old, or the test override is set on a live server). Never the address.
It has two two-step rows: **Two-step sign-in is required** (whether the rollout switch is on, and how many admins and Finance holders haven't set it up yet; info) and **Authenticator apps are ready** (whether `MB_MFA_KEY` is set, warn when it isn't or is under 32 characters; emailed codes work either way; the key itself is never shown).
It warns for an hour after the sign-in code limit for new accounts (`max_code_emails_per_hour`) was reached.

**Sign-in policy in production:** use `invited` (or `directory`). Under `anyone`, sending a code to a new
address is by design, up to `max_code_emails_per_hour` an hour server-wide; past that, new addresses get the
usual “code sent” answer and no email (people who already have accounts are never held back by it).
`GET /settings` leaves that cap out for everyone but admins.

## Roles (ranked)

`volunteer` < `leader` < `staff` < `admin`. A route guarded with `requireRole('leader')` lets
leaders, staff and admins in. Leader access can also come **automatically** from leading a team
(`users.role_auto`), and is taken back when they stop leading, if that's where it came from.

| | Volunteer | Leader | Staff | Admin |
|---|:-:|:-:|:-:|:-:|
| Own schedule, accept/decline, away dates | ✓ | ✓ | ✓ | ✓ |
| Set **their own** serving rule for a team they are on ("When I can serve", inside the team's page in the app), only while the team's **Members can set their own serving rule** setting is on (default on) | ✓ | ✓ | ✓ | ✓ |
| Set anyone's serving rule on a team they **lead**, and turn the team's setting on or off | | ✓ (their teams) | ✓ | ✓ |
| Edit **their own** phone and birthday (More → My info; saved straight to their People record), and, for an adult in a household, that household's home address (it changes for the whole family), and send a “Tell the office” note. A teen whose record is a child can change their phone only, not their birthday (age decides check-in rooms). Never email, family, role, status, campus or notes: see `routes/me.js` | ✓ | ✓ | ✓ | ✓ |
| Order of service for services they serve at; all services in the app | ✓ | ✓ | ✓ | ✓ |
| Chat with their teams and groups; tasks | ✓ | ✓ | ✓ | ✓ |
| See their own small groups: names and photos of the roster, and the group chat (members only) | ✓ | ✓ | ✓ | ✓ |
| Create, edit, archive small groups, set their leaders, and add or remove members (at their campuses) | Only with the **small groups team** flag (any role; needs a campus list on a church with more than one campus) | | ✓ | ✓ |
| See members’ email and phone on a small group’s roster | Only with the **small groups team** flag, and only for members at the account’s campuses (or with no campus) | | ✓ | ✓ |
| Rename small groups for the whole church (Settings → Church: “Life groups”, “Connect groups”…) | | | | ✓ (every campus) |
| Set the church’s group types and the groups-page description (Settings → Church) | | | | ✓ (every campus) |
| Choose a group’s type when creating or editing it | Only with the **small groups team** flag | | ✓ | ✓ |
| See people, teams, attendance; run check-in; add families; connect cards | | ✓ | ✓ | ✓ |
| Start chat groups; schedule their teams; edit orders of service and songs | | ✓ | ✓ | ✓ |
| Add or remove people in a chat group, or make someone a group admin (also needs to be in the group and run it; campus-limited accounts only add people at their campuses) | | ✓ | ✓ | ✓ |
| Edit people, households, services, rooms, templates; schedule any team | | | ✓ | ✓ |
| Events, Forms, Media, check-in stations | | | ✓ | ✓ |
| See Media stats (views, most watched) and each video’s view count: the same as the Media area, church-wide. Counting a view is public (anonymous, no person stored) | | | ✓ | ✓ |
| Media → Setup (channel, messages playlist, skip rules, hide videos not in the playlist): church-wide, so only an admin who covers every campus changes it; staff can read it | | | | ✓ (every campus) |
| Bible studies: the Bible studies page, every study, the request queue, materials, a person's Bible studies card, and starting, matching and editing studies | Only with the **Bible studies coordinator** flag (any role) | | ✓ (at their campuses) | ✓ |
| Their own Bible studies in the app (as a student or a teacher), and asking for one | ✓ (needs a linked person) | ✓ | ✓ | ✓ |
| A teacher updating **their own** study (lesson, sessions, status, meeting time, material) and marking their students finished | ✓ (a teacher with an account, on that study only) | ✓ | ✓ | ✓ |
| App Builder (open it, save the app, upload its pictures) | Only with the **Edit the app** flag (any role) | | | ✓ (always) |
| Website page (open it; later steps: build and publish the church website) | Only with the **Edit the website** flag (any role) | | | ✓ if the admin covers every campus (always); a campus-limited admin needs the flag |
| Settings, campuses, accounts, profile fields, import, merge duplicates, backups, reset Mux key | | | | ✓ |

### Serving rules

`PUT` and `DELETE /people/:id/teams/:teamId/rule`: allowed for (1) the person themselves, only when the team's `members_set_rules` is on (otherwise a kind 403: "Your team leaders set the serving pattern for Worship…"); (2) a leader of that team, for people on that team, and only within the campuses of their account (a campus-limited leader can't reach people or teams at another campus); (3) staff and admins whose campuses cover both the person and the team. Anyone else gets 403 before anything about the person or team is revealed (reach is checked before the team-membership check, and "not found" reads as 403 for a campus-limited caller; a volunteer asking about a team they aren't on is told only "You’re not on that team"); the person must be on the team (400 otherwise). Leaders and staff can still set rules while the team setting is off. **Every change is audited** (`serving_rule.set`, `serving_rule.clear`, with `by_self`), and so is turning the team setting on or off (`team.serving_rules_setting`). The rule note is shown only to staff, that team's leaders and the person themselves. People who may schedule a team see the rule summary; a **leader of another team** sees the roster as a volunteer would (no rule count). A rule is a preference: any leader who may schedule the team can confirm a one-off override, which is tagged and told to the volunteer. Nothing about rules appears on Home or in announcements; volunteers find it only inside the team.

### Team leaders and other teams

A leader who isn't staff sees **full detail only for the teams they lead** (`team_members.is_leader = 1`):
declined people and their reasons, drafts not yet sent, member phone and email on the team page, away
reasons, open spots. For every other team they see what a volunteer sees: people who were asked and
haven't declined, names and photo only, with no needed counts. Not limited: `GET /people` and search
still return every person (with their contact details) at the leader's campuses, as leaders have always
had People; the limit is on the team page and on away reasons. The helper is `server/team-scope.js` (`ledTeamIds`, `seesTeamDetail`,
`ledPositionsClause`); staff and admins are unlimited (campus scoping still applies). This is about
what can be *seen*; who may *schedule* is still `canSchedule` and the `schedule_role` setting.

| Where | A leader sees for a team they don't lead |
|---|---|
| `GET /services/:id` | Volunteer view of its rows; needed count hidden; the team is left out when nothing is visible; each position has `detail: true/false` |
| `GET /services` | `needed`, `filled`, `accepted`, `declined` count only their teams |
| `GET /services/:id/candidates` | 403 for a team they neither lead nor may schedule |
| `GET /schedule` | Only their teams; `team_id` of another team is 403; `led_team_ids` lists theirs |
| `GET /dashboard`, `GET /attention` | Needs, counts and away dates for their teams' members only |
| `GET /away` | Leader and up. Staff: everyone at their campuses (403 for a campus outside theirs); a leader who isn’t staff: only people on teams they lead, `team_id` only for those teams (else 403); volunteers 403 |
| `GET /dashboard/glance` | People and Sundays cards only (campus-scoped); no Grow, Groups, Outreach, Online or Giving (unless the account holds that area’s flag, for example Finance for Giving) |

**Home “Your church at a glance”** (`GET /dashboard/glance`, `server/glance.js`): any signed-in account may ask, but each card is built only if the account passes that page’s own guard, with its campus scoping, and is otherwise missing from the answer. People and Sundays: leader+ (`campusFilter`). Grow: Courses for staff and admins, Course managers (campus-scoped, `staffManages`) and named course managers for their courses; Bible studies for staff, admins and the Bible studies coordinator (the same guard and campus rule as `/studies/sessions/summary`; the card’s headline is last week’s sessions and people, and a campus picked in the sidebar is strict). Course managers who can’t open Bible studies get the courses-only Grow card. Life groups: `canRunGroups` with the groups page’s own scope (`runnerGroupScope`; church-wide groups only for the small groups team). Outreach: staff, form responses only for forms the account manages (`manages`), connect cards and events by campus. Online: staff (church-wide: the Media area and its view counts are not campus-scoped). Giving: the Finance flag, even for admins, church-wide like the Giving page. A `campus_id` the account can’t see is 403; a campus picked in the sidebar only narrows. Tested in `test/glance.test.js`.

Home's attention counts (`attention()` in `dashboard.js`) are limited to the person's campuses and, for a leader who isn't staff, to the teams they lead. Connect cards and app sign-ups use the same filters as their pages (leader+, campus-scoped). New form responses are counted for staff only, and only on forms they manage (`manages()` in `forms.js`: church-wide forms need an account with no campus limit). Volunteers get zeros.

| `GET /people/:id` (upcoming) | A row only if it's their team, or it was sent and not declined |
| `GET /people/:id` (away dates) | Dates always; the `reason` only when the person is on a team the leader leads |
| `GET /teams/:id` | Members' `email` and `phone` only for teams they lead; likewise `reachable` (yes or no: a request would arrive by email or in the app) and `unreachable_reason` (`no_contact`: no email and no account; `notices_off`: emails and schedule notices both turned off; never an address), which would otherwise hint at a missing email |
| `PUT /teams/:id/members/:personId` | 403 for a person at a campus outside the leader's campuses (no campus is fine) |
| `POST /services/:id/assignments` | `allow_other_campus` works only for staff and up, or an account with no campus limit |
| `POST /services/:id/remind` | Without `team_id`, nothing they may remind gives `{reminded: 0, skipped: 0}`, not 403 |
| Decline notifications | The person who sent the request hears of a decline only while they still lead that team or are staff |
| Member app **My teams** (`#/my-teams`, Quick actions → Schedule) | Nothing new. It reads `GET /schedule` and `GET /teams` exactly as the Hub's Schedule page does (a leader's answer holds only the teams they lead, with decline reasons only for them; campus-limited staff get only their campuses) and uses the Hub's own Remind, candidates, assign and send routes with their own guards. A volunteer or waiting account is refused by those routes (403); the screen shows a kind note without asking. Tested in `test/my-teams.test.js` |
| Member app **People lookup** (`#/find-people`, Quick actions → People) | Nothing new for anyone. Search and the card use `GET /people?q=` and `GET /people/:id` as the Hub does: leader and up (volunteers and waiting accounts get 403, and the screen doesn't ask), at the account's campuses (a campus-limited account gets 403 for a person at another campus), contact details as leaders have always had them, notes and health information staff only (never shown in the app). The one new route, `GET /people/:id/groups`, is read only and no wider than the groups page: a group appears only when the caller could open it (they run it at its campus, or are in it), never an archived one, names only. Tested in `test/app-people.test.js` |

## Campus-limited admins

An admin whose `campus_ids` is a list (not NULL) manages their own campuses and nothing wider. An admin
with no campus limit keeps every power, exactly as before. The server enforces all of this (the
Settings and person-page dialogs hide what would be refused and say "Some options are for admins who
cover every campus."). Code: `accountInReach` and `requireAllCampuses` in `server/auth.js`,
`scopePatch` in `routes/setup.js`.

**Accounts in reach.** For a limited admin with campuses C, an account is in reach when it is not
their own, is not an admin, and is either a volunteer who is unlinked or linked to a person at a
campus in C or with no campus yet (as elsewhere, unassigned people are open to every campus; giving
them more access still needs a campus list inside C), or a leader or staff account whose own campus list is set and sits inside C. Everything
else is out of reach: 403 on change, delete and check-in grants, and left out of Settings → Accounts
(the main list, "not linked" and "more than one account").

Also out of reach: any account holding Finance or Announcements (church-wide), a volunteer whose own campus
list reaches beyond C (for example staff who stepped down at another campus), and deleting an account whose
email is in `MB_ADMIN_EMAILS` (its next sign-in would make it an admin again).

**What they can't do** (403 with a kind message; a value the dialog re-sends unchanged is fine):
- change their own role, campuses, Finance, Announcements, "Can sign in" or check-in, link or unlink
  their own person, or delete themselves ("Ask an admin who covers every campus to change your own access.");
- make anyone an admin, or give or take Finance, Announcements, Edit the app, Edit the website or Bible studies (giving, announcements, the app, the website and Bible studies are church-wide; an account holding any of them is out of their reach). They may give or take Attendance and the small groups team switch for accounts in reach, with a campus list inside their own campuses (403 outside);
- set campuses to "all" or to a campus outside C. Leader and staff accounts always end up with a campus
  list inside C: left out on create, or when promoting someone with no list, it becomes C.

**Team-leader rule.** When a campus-limited actor (an admin linking an account, staff or a leader changing a team, or a merge) makes someone an automatic leader, the account's campus list ends up inside the actor's campuses: the person's campus if it's one of theirs, otherwise their campuses, and an existing list that reaches further is narrowed the same way. An unrestricted actor keeps the older behaviour. The narrowing is audited (`user.leader_auto` records the campus list before and after) and stays if they later stop leading. Open questions for the owner: (1) accept that narrowing, or skip such promotions instead; (2) accounts holding Finance, Announcements or Edit the app are out of reach for campus-limited admins even inside their campuses (safe default); (3) campus-limited admins can still send announcements to the whole church (existing behaviour; their own power, not a grant). Also: campus-limited staff can make someone from another campus a leader of one of their own teams (teams can be shared across campuses); the access granted stays inside the staff member's campuses.

**Merging people** moves the duplicate's account to the kept person, so a limited admin can't merge
when that account is out of reach. The merge also moves the duplicate's gifts and recurring gifts to the kept person; it stays admin-only and
doesn't show any giving amounts, so it doesn't need the Finance flag.

**Church-wide admin routes** are for admins with no campus limit (`requireAllCampuses`):

| Route | Scope | Limited admin |
|---|---|---|
| `PATCH /settings` | Church-wide (sign-in policy, domain, code cap, reminders, name, brand, name tags, headcount areas) | 403 (Settings hides those forms and says so; kids' rooms for their campus stay editable) |
| `POST /app-icon/:size`, `DELETE /app-icon` | Church-wide (the installed app's icon) | 403 |
| `POST /campuses` | Church-wide (creates a campus) | 403 |
| `PATCH /campuses/:id` | Campus-scoped | Own campuses only |
| `POST`, `PATCH /profile-fields`, `PUT /profile-fields/order` | Church-wide (every profile) | 403 |
| `GET /backups`, `POST /backups/run`, `GET /backups/:id/download`, `DELETE /backups/drive`, Google Drive sign-in | Church-wide (a backup holds every campus) | 403 |
| `POST /import/preview`, `POST /import/people` | Church-wide (can create and update people at any campus) | 403 |
| `POST /media/mux/reset-key` | Church-wide (the live-stream key) | 403 |
| `GET /users`, `POST`, `PATCH`, `DELETE /users/:id` | Accounts | Accounts in reach only, rules above |
| `POST /people/:id/merge` | Campus-scoped | Both people in their campuses, and the duplicate's account in reach |
| `PATCH /feedback/:id` | Campus-scoped | Own campuses and feedback with no campus |
| `DELETE /admin/form-responses/:id` | Campus-scoped (the form's own rules) | As the form allows |
| `GET /admin/production-checks` | Read-only server status, no secrets | Allowed |

Read-only exposure that remains: a person's page shows their account (email, role, campuses, flags) to
any leader or above who can see that person, and the Checks page and account counts are church-wide.
Both leave the account itself unchangeable.

Older behaviour, not changed: a volunteer who becomes an automatic leader through an unrestricted
admin or an unrestricted actor keeps no campus list, so sees every campus.

## Permission flags (on top of the role)

| Flag | Grants | Notes |
|---|---|---|
| `finance` | Giving: gifts, donors, funds, batches, statements, finance dashboard, and the giving pickers’ person search `GET /finance/people` (`requireFinance`) | **Never implied by role, not even admin.** Giving data is seen only by people explicitly given Finance. `/finance/people` is how a Finance-only volunteer attaches a person to a gift without the leader-only `/people`: it returns names and email only, and (like the rest of giving) isn’t limited by campus. |
| `announce` | Sending announcements to the congregation | Admins always have it. |
| `app_editor` | Editing the member app: opening the App Builder, saving the app’s tabs and home screen (`PUT /app/config`) and uploading its pictures (`POST /app/images`), guarded by `requireAppEditor` (`canEditApp`). The Settings label is **Edit the app**. | Admins always have it (`user.appEditor`). **Staff no longer edit the app by role**: an admin turns the flag on for anyone who needs it, whatever their role (migration 38 adds it off for everyone). Reading the app’s config (`GET /app/config`) is open to everyone, trimmed to what their level may see (editors get all of it). The App Builder link in the hub menu shows only to those who can use it. Granting it is church-wide, like `announce`: only an admin who covers every campus can give or take it (403 for a campus-limited admin), an account holding it is out of a campus-limited admin’s reach, and every change is audited (`user.update`, `user.create` with “+ edit the app”). |
| `site_editor` | Editing the church website: `GET /site/status` (the Website page) is guarded by `requireSiteEditor` (`canEditSite`); later website-builder steps put every editor route behind the same guard. The Settings label is **Edit the website**. | Admins who cover every campus always have it (`user.siteEditor`: the flag, or role admin with no campus list). Anyone who has it edits **every** page (both campus pages and the shared ones): there is no per-campus limit for website editors (owner decision, 29 November 2026). A **campus-limited admin needs the flag like anyone else** (owner decision, 29 November 2026), and still can’t grant it to anyone, themselves included (only an unrestricted admin can). Off for everyone at first (migration 47 adds it). Whoever has it will also be able to publish (owner decision D2: one switch). Modelled on `app_editor`: granting it is church-wide, so only an admin who covers every campus can give or take it (403 for a campus-limited admin), an account holding it is out of a campus-limited admin’s reach, and every change is audited (`user.update`, `user.create` with “+ edit the website”, and its own `user.site_editor` line `{user_id, granted}` written only when the value really changes). The Settings dialog shows the checkbox ticked and greyed for admins with no campus limit (they always have it) and enabled for a campus-limited admin account (it updates as the Access and campuses are changed). The Website link in the hub menu (Online → Website) shows only to those who can use it. Domains and the preview key will be for admins with no campus limit only (a later step). |
| `studies` | **Bible studies coordinator**: `requireStudies` / `canStudies(user)` in `auth.js` (staff and admins pass by role; this flag lets any other account in). Opens the Bible studies page and routes (`/studies*`, `/study-completions*`, `/people/:id/studies`), the request queue and the materials list, and the "new Bible study request" notice (every coordinator is told; if nobody has the flag, active admins are, so a request is never lost) | Granted by an admin only (Settings → Accounts or the person's access dialog), audited as `user.update` and its own `user.studies` line. Church-wide: studies belong to the whole church (a campus is optional and only for reporting), so a campus-limited admin cannot grant or take it, and cannot touch an account that has it. Lists still follow `campusFilter` on a study's optional campus (a study with no campus is open to every coordinator and staff member). **Leaders and volunteers get nothing extra from it.** Several accounts may hold it. A coordinator below leader cannot open People, so names on the page are not links and the person card is reached by staff; the page has its own name search (`GET /studies/people`, names only). **Contact details:** staff and admins see every study member's phone and email. A coordinator below staff sees them only for a student who ticked "share my contact details with my teacher" or who asked through a request (their own), and for the requester in the queue; everyone else shows "Contact through the office" (teachers have no sharing choice, so theirs are always through the office). The name search returns no photos or contact details, escapes `%` and `_`, and is limited to 120 searches per 10 minutes per account (429). Children can be added to a study by anyone who can use Bible studies. Teachers and students never need it (see below) |
| `life_groups` | **Small groups team** (the Settings label is “{small groups name} team”, for example “Life groups team”): `canRunGroups(db, user)` in `auth.js` (staff and admins pass by role; this flag lets a volunteer-level account in). In `routes/groups.js` the account gets the powers of “staff with power over the group”: the groups page lists every group at its campuses (and the archived ones), it can create, rename, move, archive and bring back groups, make and remove leaders, find people to add (the same campus rules and finder as staff: adults, names and photos only), add and remove members, and **see members’ email and phone** on the roster. | Granted by admins (Settings → Sign-in & accounts, or the person’s access dialog; migration 45 adds `users.life_groups`, off for everyone). Every grant and removal is audited (`user.life_groups` `{user_id, granted}`, plus `user.update` and `user.create`). **Limited to the account’s campuses:** on a church with more than one campus the account must have a campus list (400 when granting without one), and with none it fails closed (403 on every group route). **Church-wide groups (no campus) are open to every team member, whatever their campuses:** they can list, edit, archive, move to or from church-wide, add and remove members, and set leaders there (campus-limited staff *by role* without the switch remain ordinary members of church-wide groups). The finder for a church-wide group offers people at the viewer’s own campuses (or with no campus), and the self-add ban and the other-campus contact hiding apply there too. **It opens nothing else:** not People (`/people/:id` stays 403), teams, notes, health data, check-in, attendance, Bible studies or any other area, it never changes `users.role` and never grants leader access, and team members can’t open a group’s chat unless they are on its roster. **Someone is in a group (and its chat) only because another person added them:** a team member cannot add themselves to a group they aren’t already in, as a member or as a leader (403, “Someone else needs to add you”). Admins, staff and a group’s own leaders work as before, and being added still means automatic chat membership with the full chat history. There is no one-on-one messaging. A campus-limited admin can give or take it inside their own campuses (403 outside, and for accounts out of their reach). Viewing contact details is not audited, the same as for staff today. The finder rate limit, three-letter minimum and 30-adds-a-day limit apply to it as to a group leader (staff by role are exempt). |
| `courses` | **Course managers** (labelled with the church's course word): `requireCourses` / `canCourses(user)` in `auth.js` (staff and admins pass by role); `staffManages(user, course)` in `routes/classes.js` adds the campus rule. Opens the Courses menu and the routes in [Courses](#courses-classes) at the account's campuses | Granted by an admin (Settings → Sign-in & accounts or the person's access dialog); audited as `user.update` and its own `user.courses` line; in `/me` as `courses`. **Campus-scoped, like Attendance:** a campus-limited admin may grant it only to an account whose campus list is inside theirs (403 otherwise). Does not open People, accounts, finishing by hand or any other area. |
| `attendance` | Taking attendance: the roll (`GET`/`POST /services/:id/roll`), new guests (`POST /services/:id/roll/guest`), headcounts (`PUT /services/:id/headcounts`) and the Take attendance services list (`GET /attendance/services`), for services at the account's campuses (`requireAttendance` + `canAttendCampus`) | For volunteer-level accounts; leaders and above already can, so it changes nothing for them. Opens nothing else: People, schedules, reports (`/attendance/people`, `/attendance/weekly`, a person's history) and kids' check-in (`canCheckin`, unchanged) keep their own guards. On a church with more than one campus the account must have a campus list (400 otherwise), and with none it fails closed (403). No time limit on past services; a change made after the service's own date is audited (`attendance.correct`, `headcount.correct`). New guests: a new family, or a child into a family already on that roll (never an adult), name-only duplicate check, 30 a day per account (429). A campus-limited admin can grant or take it inside their own campuses. |

### Bible studies: who sees what

| Who | Can |
|---|---|
| Coordinator (flag) or staff or admin | Everything: the page, every study at their campuses (or with no campus), materials, the request queue and notices, people in studies (phone and email for staff and admins; for a coordinator below staff only shared or self-requested ones, see above), the coordinator note (≤ 280 characters), mark a student finished, **undo** a finish (soft, audited as `study.completion_revoke`), add a completed study on a profile. Delete a study made by mistake: admins only, and never one with a finished student. CSV import of past studies: admins who cover every campus only |
| Teacher with an account (linked person on the study) | Their own studies only: progress (lesson, sessions, planned lessons), status, meeting time and place, the material (an active one), mark their own students finished (`POST /studies/:id/progress`, `/complete`). They never see the coordinator note, cannot add or remove people, and see a student's phone and email **only if that student ticked "share my contact details with my teacher"** (in the request, or when the coordinator added them; a coordinator may record it for a student, and the student can change it any time in the app with `PATCH /me/studies/:id`; every change is audited) |
| Logging sessions | A teacher with an account logs, edits and deletes **their own** sessions for studies they teach (a teacher taken off a study loses that). A coordinator or staff member (at the study's campus) logs, edits and deletes any session, including for a teacher with no account, and may read the chat setting (`GET /studies/settings`). Changing it (`PUT /studies/settings`) needs the **coordinator switch** (granted by an all-campus admin; any role, any campus reach) **or an admin who covers every campus**. Staff, leaders and teachers without the switch, and campus-limited admins, get 403 (staff can still read it: `can_change` is false and the page shows it disabled with a note on who to ask). Leading a team grants nothing, and the switch is not tied to a team roster. It is one church-wide value, so the chat must be one the person can open themselves (400 otherwise). Turning posting on needs the person to be able to open the current chat (400). The chat's name is shown only to someone who can open it. **Posts only include sessions from campuses the person who chose the chat covers** (their campus list is kept as `study_chat_campuses` each time they save; all campuses = no limit; a session from another campus still saves and is just not posted). Deleting a group chat clears the setting and turns posting off, so a reused chat id is never posted to. Every change is audited as `study.settings`. The page shows the controls to those who can change it and, to staff without the switch, disabled with a note on who to ask. Chat posts carry the lesson with links removed, and at most 10 are posted per account an hour (the session still saves). A plain volunteer, or a teacher on someone else's study, gets 403. The date can't be in the future or more than 60 days back. Notes are seen by the coordinator, the teacher and whoever logged them; the chat post carries names, the material and the lesson only, never a note or contact details. Every log, edit, delete and settings change is audited without the note's words |
| Teacher without an account | Cannot sign in, so does nothing themselves; the coordinator keeps their study up to date, and is prompted to invite them (the page points an admin to the person's page, "Give more access") |
| Share a summary | The **Share a summary** button, `GET /studies/sessions/sheet`, `/sheet.csv` and `POST /studies/sessions/share` follow the chat-setting rule exactly: the **coordinator switch** or **an admin who covers every campus**. Staff without the switch, campus-limited admins, leaders, teachers and volunteers get 403 and don't see the button. The sheet holds only sessions from the campuses the person covers (the same filter as the sessions list), with students’ names (the owner’s decision), the teacher, the material and the lesson; never a note or a contact detail. A post goes only to a team or group chat the person is an actual member of (400 otherwise; seeing a team chat as staff isn’t enough). The CSV quotes any cell with a `;` as well as the usual characters, and defuses leading `= + - @`, tab and return, as a message from them with the CSV attached; **everyone in that chat, including people who join later, can open the file until the message is deleted, whatever their own access to Bible studies** (the owner wants team leads to reference it), so the person chooses the chat knowingly (the dialog says so). Ten posts an hour per account (429). Downloads and posts are audited with the period and chat id, never a name |
| Student | Their own studies in the app (`GET /me/studies`): the material, their teachers' **names**, their own progress and what they finished. Never another student, and no contact details |
| Leader, volunteer, anyone else | Nothing beyond their own. People pages show the card only to coordinators and staff |
| Anyone signed in with a linked person | May ask for a study (`POST /me/study-request`): always their own record, one waiting request at a time, five an hour |

Push, email and the audit log never carry a name or a request's words: the notice says "Someone would like a Bible study". Who is told: every coordinator who covers the request's campus; if there is none, the active admins who cover every campus. A coordinator gets at most one email per 15 minutes (the in-app notice always arrives). "Studies taught", hand-added history and the completions count on a person's card and the overview follow the account's campuses.

## Campus limits

`users.campus_ids` (JSON list, or NULL for all campuses). Routes use `canCampus(user, id)` for one
record and `campusFilter(user, column)` for lists. Any new campus-owned data must be filtered the
same way.

**Households** hang off a campus too. Every household-level route (`PATCH /households/:id`, adding a
pickup person, removing one) refuses a campus-limited user for a household at another campus (403);
moving or adding a person into a household checks the household's campus as well as the person's.
`GET /people/:id` leaves out the household (with its notes and pickup list) when it sits at a campus
the user can't reach. Pickup changes are audited (`pickup.add`, `pickup.remove`). Households with no
campus are open to everyone, as for people.

**Roll call.** `POST /services/:id/roll` with `present: true` checks every person ID first: the person
must exist, not be archived, and pass `canCampus` (people with no campus are open to everyone, as on
the roll list). Any failing ID refuses the whole request with 403 and marks no one. Unmarking
(`present: false`) is not checked, so a wrong mark can always be undone. Check-in stations act as
a leader limited to their own campus, so they follow the same rule.

**Church-wide name search on the roll** (`GET /services/:id/roll/search?q=`, `POST /services/:id/roll/church`). For the spotter who can't find a regular from the other campus. Same guard as the roll: `requireAttendance` (the Attendance switch, or leader and above) and `canAttendCampus` for the **service's** campus (403 for a service at a campus the account can't take attendance for). The people it looks at are not limited to the account's campuses, so what it returns is deliberately small: **`id`, `first_name`, `last_name`, `nickname` and `campus` (the campus short name, empty for no campus). Nothing else** (no photo, phone, email, family, notes, health details, birthdate, age, status or role). Words under two characters are ignored (a search with none is not counted). It finds active people only (not archived, not inactive), children included (the owner decided a child from the other campus should appear, as a name and campus only like everyone else), needs two typed characters, returns at most 20, treats `%` and `_` as plain characters, and is limited to 60 searches per 10 minutes per account (429). Not audited, like the Bible studies name search. `POST /services/:id/roll/church {person_id}` marks that one person present exactly as the roll does (idempotent; the person must exist, be active and not archived; 404 otherwise), limited to 120 per 10 minutes per account, and **is audited** as `attendance.church_wide` (service, person, their home campus, whether it was a late correction). It is a separate route so `POST /services/:id/roll` keeps refusing people at campuses the account can't reach, and so it can mark one person at a time. The person stays at their home campus. Unmarking uses the normal roll route. **Duplicate check for new guests** (`POST /services/:id/roll/guest`): matches first and last name across every campus (archived people excluded) and answers `duplicate: {id, first_name, last_name, campus}`, still names only, preferring a match at the service's own campus; inactive people are left out; each check counts against the same 60-per-10-minutes search limit as `roll/search` (429); `force: true` adds anyway and isn't counted. **The roll list** (`GET /services/:id/roll`) shows anyone from a campus the account can't reach (people it marked through the church-wide search) as a name only: `id`, `first_name`, `last_name`, `nickname`, `campus_id`, with photo, status, family and role null and `recent` 0, so the screen shows a plain name with no family grouping or add-child button.

**Adding people to an existing family.** Check-in treats every adult in a household as an approved
pickup, and only staff may grant pickups (audited). So below staff, including leaders and paired
check-in stations, `POST /people` with a `household_id` is allowed only for `household_role: 'child'`;
an adult (or no role, which means adult) gets a 403. A new family (`new_household: true`) is open to
them as before. Staff are unchanged. Every join is audited: `household.member_add` / `household.member_move`
(person, household ids from and to, role), plus `household.create` / `household.update` (fields, and
`from_campus` / `to_campus` when the campus changes). The duplicate check on `POST /people` only looks at
the caller's campuses; leaders and stations see just `{id, first_name, last_name}` in the 409, staff see
email, phone and birthdate. Merging refuses (403) to bring in a household at a campus the admin doesn't cover.

**Access dialog campuses.** In the account dialogs (person page, Settings → Accounts) "All campuses"
and specific campuses are mutually exclusive. The server takes `campus_ids` as `'all'` (or null) or a
non-empty list of campuses; an empty list is refused (400), duplicates collapse.

**Serving campuses** (which campuses a volunteer may be scheduled at, `PUT /people/:id/serving-campuses`):
staff and admins only; leaders and volunteers can't change them. Campus-limited staff can only add or
remove campuses they can access (other campuses already on the list are left alone), and every change
is audited (`person.serving_campuses`). The list is shown on `GET /people/:id` (not sensitive).
Two more routes share the single route's checks (`campusIdList` and `planServing` in `routes/people.js`):
`POST /people/:id/serving-campuses/add {campus_id}` (the one-tap fix while scheduling: staff and admins only, the person and the campus must both be in the account's reach, 403 otherwise; with no list yet the home campus is written into the list too; audited as `person.serving_campuses` with `added`) and
`POST /people/bulk/serving-campuses {person_ids, campus_ids}` (People → Select → **Set serving campuses…**: staff and admins only, up to 500 people per request, 400 beyond that; replaces each person's list, an empty list means home campus only). Every person id and campus id is checked before anything is written: an unknown campus is 400, an unknown person 404, a person outside the account's campuses, or a chosen campus outside them that the person doesn't already have, 403, and any one failure refuses the whole request and changes nothing. Campuses already on someone's list that the account can't reach are kept. One audit row per request, `person.serving_campuses_bulk` (person ids, the chosen campuses, how many changed, and each changed person's previous list as `from`).
Scheduling honours it on the server: candidates are marked `eligible`, autofill skips ineligible people,
and a manual assignment for one is refused with 409 unless the request sends `allow_other_campus: true`
(the screen sends that only after the scheduler confirms a warning). That 409 also carries `campus_id`, `campus_name` and `can_add_campus` (true only for staff and admins whose campuses reach both the person and the service), which is what shows the **Add {Campus} for them** button.

## Field-level visibility

- Custom profile fields have `visibility` leader or staff.
- Allergies, medical notes, a person's private `notes`, household notes and the household pickup list
  are **staff and up** on a person's page (`GET /people/:id`). Leaders, including anyone with leader
  access only because they lead a team, see contact and serving details but not those fields.
- **Kids' check-in** (`/checkin/roster`, `/checkin/checkins`, `/checkin/active`, `/checkin/checkout`,
  deleting a check-in) is for **paired stations, staff and admins, and leader accounts an admin has
  authorised** (Settings → Sign-in & accounts → the account → "Kids' check-in"; stored in the
  `checkin_user_ids` setting; `canCheckin` in `routes/checkin.js`). Other leaders get 403. It sends
  **children's** allergies and medical notes, never an adult's. Every route checks the campus.
- **The check-in record** (`GET /checkin/events`) is for **staff and admins at that campus** (`requireRole('staff')` plus
  `canCampus`). Never a station, and not a leader even with check-in access: the log names who released which child.
  **Check-in safety settings** (`/checkin/safety`) are for admins; reading is open to campus-limited admins, changing
  needs an admin with **all campuses** (`requireAllCampuses`), because the switch affects every campus's iPads. The setting
  is kept apart from `/settings` on purpose, so the general settings endpoint can't change it.
- **The check-in roster** for a campus holds that campus's families **plus families with no campus
  set**, and never a family assigned to another campus. The rule uses the **family's** (household's)
  campus. Checking in and the list of who's checked in follow the same rule, so a check-in can't pull
  another campus's child into this campus's lists. A family visiting another campus can't be checked
  in there yet; that's a later child-safety item. Unassigned families are included on purpose,
  because Faith Teams has no campuses, so many imported households have none. Leaving them out would
  hide real children from check-in. Unassigned families are therefore visible at every campus's
  check-in to authorised people. Staff can assign a household's campus at any time (People → the
  household → edit; `PATCH /households/:id`), and from then on the family appears only at that
  campus. Assigning campuses to imported households before kids' check-in goes live (Subsplash
  cutover) narrows this further.

### Moving the interim check-in authorisation to the permanent permissions

The `checkin_user_ids` setting is temporary. Child-safety V1, PR 3 ("Access"), replaces it with the
permanent check-in access, stored as the first row type of a grants table (`user, capability =
'checkin', scope = campus`). That table was approved as part of the child-safety plan. The switch is
done in one PR:

1. **Copy the grants.** A migration creates one `checkin` grant per account in `checkin_user_ids`,
   scoped to that account's campuses (all campuses if it has no campus limit). Nobody gains or loses
   access on the day of the switch.
2. **Read from the new place.** `canCheckin` reads the grant instead of the setting. Staff, admins
   and paired stations keep access as now (or get grants by role, as V1 decides).
3. **Move the admin control.** The "Kids' check-in" checkbox writes the grant.
4. **Remove the old setting.** `checkin_user_ids` is deleted, and the tests in this PR run unchanged
   against the new storage.

Check-in authorisation is removed when the account is deleted or stops being a leader (by hand or
because it no longer leads a team), so it never comes back silently.

Until then, review the authorised list in Settings → Sign-in & accounts (accounts show a
"Check-in" tag).
- **Connect-card messages** (often prayer requests) are staff only; leaders see the card without it.
- Automatic leader access from leading a team is written to the audit log (`user.leader_auto`).
- Chats: only members (team chats follow the team roster; small-group chats follow the group roster).
  **Small-group chats are private to the group's current members, staff and admins included**
  (they often hold prayer and pastoral content); staff manage the roster from the group page. A live
  chat stream re-checks access on each message, so a removed member or an archived group stops
  receiving at once.
- **Group chats (made by leaders and staff): who is in them is a leader decision.** Adding or
  removing people and making someone a group admin need role leader or above *and* being an admin
  of the group; a volunteer, even a group admin (for example a leader later moved down a role), gets
  403 and the chat page hides the controls with “Ask a leader to change who’s in this chat.”
  Anyone can still leave a group and post. Renaming or deleting a group is unchanged (group admins).
  Team and small-group chats keep following their rosters. Adds go through the same campus filter
  as creating a group (people outside the account’s campuses are skipped). Audited as
  `chat.members.add` `{chat, added}`, `chat.members.remove` `{chat, removed, self}` and
  `chat.member.admin` `{chat, person, admin}`: ids only, no names. There is no age rule for minors
  yet (open owner decision).
- **Small groups** (`routes/groups.js`) are their own model and **never grant leader access**: no
  `role_auto`, no change to `users.role`, nothing in scheduling. Who can do what:

  | Action | Volunteer, not in the group | Group member | Group leader (any role) | Staff or small groups team with power over the group | Other staff |
  |---|:-:|:-:|:-:|:-:|:-:|
  | List groups | none shown | own groups | own groups | all they manage | only groups they're in |
  | Open a group and its roster | 403 | ✓ names + photos | ✓ names + photos | ✓ plus email and phone | 403 (unless a member) |
  | Group chat | no | ✓ | ✓ | only if they're a member | no |
  | Add or remove members (and find people to add) | 403 | 403 (may leave) | ✓ that group only, max 30 adds/day | ✓ | 403 |
  | Make or remove a leader | 403 | 403 | step down themselves only (stay a member) | ✓ | 403 |
  | Create, rename, move, archive | 403 | 403 | 403 | ✓ | 403 |

  "Staff with power over the group": staff at the group's campus; for a church-wide group (no
  campus), only staff with no campus limit. Campus-limited staff are ordinary members of church-wide
  groups. **The small groups team** (the `life_groups` flag, see the flags table) has the same
  powers as that column, limited to the account's campuses (except church-wide groups, which every team member manages) (and it needs a campus list on
  a church with more than one campus, or it gets nothing), and nothing beyond groups. Only staff and
  the team see members' email and phone (adults only: someone marked as a child shows none; and the team sees them only for members at its own campuses or with no campus, a member at another campus shows by name only); leaders do not. Accounts that run groups only through the switch keep the leader limits (3 letters, 60 finder searches an hour, 30 adds a day). The church's word for the feature is the
  `group_label` / `group_label_plural` settings (default “Small group” / “Small groups”; admins who
  cover every campus change it in Settings → Church), used in the menu, page titles, Help and the
  church app. A campus group's finder and
  adds offer only people at that campus (or with no campus); church-wide groups use the viewer's
  campuses. Group rosters never include health data, notes, birthdate or household. Adults only for
  now (a child, anyone with a school grade, or under 18 by birthdate can't be added). Archived
  groups are hidden from everyone but staff, with their chat. Audited: `group.create`,
  `group.update` (a rename or move: `{group_id, from, to}` with name and campus), `group.archive`/`unarchive`, `group.member_add`/`member_remove` (including leaving),
  `group.leader_add`/`leader_remove`. A leader who adds more than 30 people in 24 hours gets a
  kind 429 (counted from the audit log). Merging two people moves group memberships (keeping
  leadership) and serving campuses to the kept person. Leaders who aren't staff need three letters
  to search the finder and get at most 60 searches an hour. Campus and adult checks apply when
  someone joins, not to existing members (so a leader can still step down after moving campus).
  Push notifications for small-group chats never include the message text ("New message. Open the
  chat to read it."), since these chats carry prayer and pastoral news. Open chat pages stop
  receiving a small-group chat's messages as soon as the viewer is removed or the group archived;
  if that check fails, it fails closed. Open live streams also close when someone signs out or is
  deactivated (#64), and every message re-checks the viewer's session and chat access before it is sent.
- Private tasks: only the person; team tasks: the team.

## When you add a route

1. Choose the lowest role that needs it, and add campus scoping if the data has a campus.
2. Public (guest) routes need a reason, rate limiting if they write, and must return only what a
   guest should see (see `publicItem` in `routes/media.js` for the pattern).
3. Add a test that a lower role gets 403 and a campus-limited account can't see other campuses.
4. Update this page.

## Known gaps

Tracked in [tech-debt.md](tech-debt.md): a page an account can't open shows "Something went
wrong" instead of "You don't have access" (the server correctly refuses with 403).

## Member app Home cards (redesign A)

Which Home card an account gets is decided by `canSeeCard` in `public/js/app-widgets.js` (the server uses the same function to validate `PUT /me/app-layout`). Visitors and waiting accounts: the visitors' cards. Signed in: Your week, My tasks and the rest. Leaders (leader, staff, admin): Needs your attention and This week's services, which read `GET /dashboard` (its own role and campus rules decide the numbers). Quick actions: leaders, plus any account with the Attendance switch (the Take attendance link only; Schedule and People are leaders'). The cards never grant anything: each link opens a hub page, or (Take attendance) the app's own `#/attendance` screen, which calls the same routes as the hub's page, and each applies its own guard on the server (volunteer without the switch 403, another campus 403). Nothing about who may take attendance changed when it came into the app. `/app/config` now tells the app the account's own switches. A person's layout (`users.app_layout`) can only hide or reorder cards they may already see; announcements and the Please reply card can't be hidden.

**Levels on a card, a tile or a link (owner asked 2 Dec).** Six levels, in order: visitor (not signed in), waiting (`limited`), volunteer, leader, staff, admin (`levelOf` / `whoIs(...).level`). A card carries optionally `levels` (a subset); its kind's audience is the **ceiling** (`ceilingOf`: everyone is all six, visitors is visitor and waiting, signed in is volunteer and up, leaders is leader and up, staff is staff and admin). `PUT /app/config` (`cleanLevels`) trims anything above the ceiling, refuses an unknown level or a set with nothing left (400), and saves `levels` only when narrower; it replaces the older `audience` on that card, which is still read as a set when `levels` is absent. A Quick links tile or Link list link can carry `levels` too, trimmed to its **card's** levels. So narrowing never widens: a waiting account can be given only public cards (the ones whose ceiling includes it), a staff card never reaches a leader, and the data endpoints behind those cards are unchanged and still refuse the same people. The Attendance switch still opens Quick actions for a volunteer while the card has its standard audience; once a church narrows it, only the chosen levels see it. **What the server returns:** `GET /app/config` now hands each non-editor only the cards and items their level may see (`viewConfig`), so a link kept for staff isn't in what a visitor downloads; an account with the Edit the app flag gets the whole Home (the builder saves it back) and the app still draws only its own level's. This is about what the app draws, not secrecy: don't put secrets in any card, since anyone with the flag, or anyone at that level, can read it. `PUT /me/app-layout` names only cards the person's level may see. The builder's **See it as** level preview is drawn in the browser and never raised above the account's own role. Tested in `test/app-card-levels.test.js`.

**Staff cards on the member app Home (Last Sunday, Bible studies, Life groups).** Audience `staff`: `canSeeCard` shows them to staff and admins only (`whoIs(...).staff`). A leader, a volunteer, a visitor and an account waiting to be connected never get them, **whatever switches they hold** (Attendance, Bible studies coordinator, Small groups team): the owner asked that they stay hidden from leaders, and where unsure we show less. `PUT /me/app-layout` refuses to name them for anyone else (400). The cards add no endpoint; they read the hub’s own: Last Sunday from `GET /attendance/summary` (leader and up, `campusFilter`, so a campus-limited staff account sees only its campuses), Bible studies and Life groups from `GET /dashboard/glance` (each card built only when the account passes that page’s guard and campus rule: `canStudies`, `canRunGroups` with `runnerGroupScope`). If a read is refused or fails the card is hidden. Tested in `test/app-staff-cards.test.js`.

**Quick links tiles** (`tiles` on the Quick links card, saved with the rest of the app by `PUT /app/config`, which needs the Edit the app flag as before): a tile is a place in the app or an https website; the server refuses anything else (2 to 6 tiles, known places each once, label up to 20 characters, https only, an icon from the app’s set). Places meant for signed-in people (Serve, Groups, Chat, Tasks, My giving, My info) are left out for visitors and waiting accounts, and Give or My giving when giving isn’t set up. New websites are recorded in the audit log like other app links.
