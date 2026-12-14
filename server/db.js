// SQLite database (Node's built-in node:sqlite, so there is nothing native to compile).
// One file holds everything; back it up by copying it (see scripts/backup.js).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Each entry runs once, in order. Never edit a shipped migration: add a new one.
const MIGRATIONS = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE campuses (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    short_name TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT 'America/Chicago',
    color TEXT NOT NULL DEFAULT '#2f7d4f',
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE households (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    address TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    zip TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE people (
    id INTEGER PRIMARY KEY,
    household_id INTEGER REFERENCES households(id) ON DELETE SET NULL,
    household_role TEXT NOT NULL DEFAULT 'adult',      -- adult | child
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL DEFAULT '',
    nickname TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    birthdate TEXT,                                    -- YYYY-MM-DD
    gender TEXT NOT NULL DEFAULT '',
    grade INTEGER,                                     -- school grade, -1 = pre-K, 0 = K
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'guest',              -- guest | regular | member | inactive
    photo TEXT,
    allergies TEXT NOT NULL DEFAULT '',
    medical_notes TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    external_id TEXT,                                  -- id from an import (e.g. Faith Teams)
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX people_household ON people(household_id);
  CREATE INDEX people_campus ON people(campus_id);
  CREATE INDEX people_email ON people(email);

  -- Adults outside the household allowed to pick children up (grandparents, sitters).
  CREATE TABLE household_pickups (
    id INTEGER PRIMARY KEY,
    household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    relationship TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    role TEXT NOT NULL DEFAULT 'volunteer',            -- admin | staff | leader | volunteer
    campus_ids TEXT,                                   -- JSON array; NULL = every campus
    active INTEGER NOT NULL DEFAULT 1,
    last_login TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE teams (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE CASCADE,   -- NULL = church-wide
    color TEXT NOT NULL DEFAULT '#4f6bed',
    description TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE positions (
    id INTEGER PRIMARY KEY,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE team_members (
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    position_id INTEGER REFERENCES positions(id) ON DELETE CASCADE,
    is_leader INTEGER NOT NULL DEFAULT 0,
    UNIQUE (team_id, person_id, position_id)
  );

  CREATE TABLE blockouts (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT ''
  );

  -- A kind of service at a campus ("Sunday 9:00 AM"), with the positions it needs.
  CREATE TABLE service_types (
    id INTEGER PRIMARY KEY,
    campus_id INTEGER NOT NULL REFERENCES campuses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    day_of_week INTEGER,                               -- 0 = Sunday
    start_time TEXT NOT NULL DEFAULT '09:00',
    duration_min INTEGER NOT NULL DEFAULT 75,
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE service_type_needs (
    service_type_id INTEGER NOT NULL REFERENCES service_types(id) ON DELETE CASCADE,
    position_id INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    count INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (service_type_id, position_id)
  );

  CREATE TABLE services (
    id INTEGER PRIMARY KEY,
    campus_id INTEGER NOT NULL REFERENCES campuses(id) ON DELETE CASCADE,
    service_type_id INTEGER REFERENCES service_types(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    series TEXT NOT NULL DEFAULT '',
    starts_at TEXT NOT NULL,                           -- local "YYYY-MM-DDTHH:MM"
    duration_min INTEGER NOT NULL DEFAULT 75,
    notes TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX services_start ON services(starts_at);

  CREATE TABLE songs (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    ccli TEXT NOT NULL DEFAULT '',
    default_key TEXT NOT NULL DEFAULT '',
    bpm INTEGER,
    notes TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE plan_items (
    id INTEGER PRIMARY KEY,
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    sort INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'item',                 -- header | song | item
    title TEXT NOT NULL DEFAULT '',
    song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL,
    song_key TEXT NOT NULL DEFAULT '',
    length_sec INTEGER NOT NULL DEFAULT 0,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE assignments (
    id INTEGER PRIMARY KEY,
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    position_id INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',            -- pending | accepted | declined
    decline_reason TEXT NOT NULL DEFAULT '',
    responded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (service_id, position_id, person_id)
  );
  CREATE INDEX assignments_person ON assignments(person_id);

  -- Kids' rooms, assigned at check-in by age or grade.
  CREATE TABLE rooms (
    id INTEGER PRIMARY KEY,
    campus_id INTEGER NOT NULL REFERENCES campuses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    min_age_months INTEGER,
    max_age_months INTEGER,
    min_grade INTEGER,
    max_grade INTEGER,
    capacity INTEGER,
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE checkins (
    id TEXT PRIMARY KEY,                               -- created by the station, so offline check-ins never collide
    campus_id INTEGER NOT NULL REFERENCES campuses(id) ON DELETE CASCADE,
    service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'kid',                  -- kid | adult | volunteer
    security_code TEXT NOT NULL DEFAULT '',
    station TEXT NOT NULL DEFAULT '',
    day TEXT NOT NULL,                                 -- campus-local date, YYYY-MM-DD
    checked_in_at TEXT NOT NULL,                       -- ISO timestamp (UTC)
    checked_out_at TEXT,
    checked_out_by TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX checkins_day ON checkins(campus_id, day);
  CREATE INDEX checkins_code ON checkins(security_code);

  -- Whole-room counts (sanctuary, overflow, online) for a service.
  CREATE TABLE headcounts (
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    area TEXT NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (service_id, area)
  );

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 2: each person's light/dark choice.
  `ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'light';`,
  // 3: repeating services. A service type is now a series ("every Sunday 9:00 at North") that
  // creates its services ahead of time; each service keeps its own copy of the positions it
  // needs, so one Sunday can differ without changing the rest.
  `
  ALTER TABLE service_types ADD COLUMN every_weeks INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE service_types ADD COLUMN starts_on TEXT;
  ALTER TABLE service_types ADD COLUMN ends_on TEXT;
  ALTER TABLE service_types ADD COLUMN default_title TEXT NOT NULL DEFAULT '';

  CREATE TABLE service_skips (
    service_type_id INTEGER NOT NULL REFERENCES service_types(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    PRIMARY KEY (service_type_id, day)
  );

  CREATE TABLE service_needs (
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    position_id INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    count INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (service_id, position_id)
  );
  INSERT INTO service_needs (service_id, position_id, count)
    SELECT s.id, n.position_id, n.count FROM services s JOIN service_type_needs n ON n.service_type_id = s.service_type_id;
  `,
  // 4: who was at each service, marked by the attendance team (roll call).
  `
  CREATE TABLE attendance (
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    marked_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (service_id, person_id)
  );
  CREATE INDEX attendance_person ON attendance(person_id);
  `,
  // 5: order-of-service details (type, who's leading as free text, where the service starts)
  // and a per-service lock.
  `
  ALTER TABLE plan_items ADD COLUMN category TEXT NOT NULL DEFAULT '';
  ALTER TABLE plan_items ADD COLUMN info TEXT NOT NULL DEFAULT '';
  ALTER TABLE plan_items ADD COLUMN is_start INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE services ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
  UPDATE plan_items SET category = 'Song' WHERE kind = 'song';
  `,
  // 6: custom profile fields (milestones, classes, leadership track…) grouped into sections.
  `
  CREATE TABLE profile_fields (
    id INTEGER PRIMARY KEY,
    section TEXT NOT NULL DEFAULT 'Other',
    label TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text',                -- text | longtext | date | yesno | choice | multi | number
    options TEXT NOT NULL DEFAULT '[]',               -- JSON list, for choice and multi
    visibility TEXT NOT NULL DEFAULT 'leader',        -- leader | staff: lowest role that can see it
    sort INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE profile_values (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    field_id INTEGER NOT NULL REFERENCES profile_fields(id) ON DELETE CASCADE,
    value TEXT NOT NULL,                              -- JSON
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (person_id, field_id)
  );
  CREATE INDEX profile_values_field ON profile_values(field_id);
  INSERT INTO profile_fields (section, label, type, options, sort) VALUES
    ('Spiritual journey', 'New birth', 'choice', '["Not started","Repented","Baptized","Received the Holy Ghost"]', 0),
    ('Spiritual journey', 'Baptism date', 'date', '[]', 1),
    ('Spiritual journey', 'Holy Ghost date', 'date', '[]', 2),
    ('Discipleship', 'Classes completed', 'multi', '["New Believers","Foundations","Membership"]', 3),
    ('Leadership', 'Leadership track', 'choice', '["Not started","Serving","In training","Leader","Leader of leaders"]', 4);
  `,
  // 7: service templates. A template is a reusable order of service (with "fill in" slots) and
  // the positions it needs; repeating services can fill each new service from one.
  `
  CREATE TABLE service_templates (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE CASCADE,   -- NULL = every campus
    description TEXT NOT NULL DEFAULT '',
    start_time TEXT NOT NULL DEFAULT '10:00',                       -- for showing times while editing
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE template_items (
    id INTEGER PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES service_templates(id) ON DELETE CASCADE,
    sort INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'item',
    category TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL,
    song_key TEXT NOT NULL DEFAULT '',
    length_sec INTEGER NOT NULL DEFAULT 0,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    info TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    is_start INTEGER NOT NULL DEFAULT 0,
    placeholder INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE template_needs (
    template_id INTEGER NOT NULL REFERENCES service_templates(id) ON DELETE CASCADE,
    position_id INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
    count INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (template_id, position_id)
  );
  ALTER TABLE service_types ADD COLUMN template_id INTEGER REFERENCES service_templates(id) ON DELETE SET NULL;
  ALTER TABLE plan_items ADD COLUMN placeholder INTEGER NOT NULL DEFAULT 0;
  `,
  // 8: notifications. An inbox per account, the phones/browsers that allowed push, each
  // person's notification choices, and when a serving reminder went out.
  `
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                                -- scheduled | reminder | declined | test
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}',                   -- JSON, e.g. { "assignment_ids": [..] }
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    read_at TEXT
  );
  CREATE INDEX notifications_user ON notifications (user_id, created_at);
  CREATE TABLE push_subscriptions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_used TEXT
  );
  ALTER TABLE users ADD COLUMN notify TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE assignments ADD COLUMN reminded_at TEXT;
  `,
  // 9: the member app. Connect cards guests fill in, and which app a push device belongs to
  // (the member app or the staff dashboard), so notification taps open the right one.
  `
  CREATE TABLE connect_cards (
    id INTEGER PRIMARY KEY,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    first_time INTEGER NOT NULL DEFAULT 0,
    interests TEXT NOT NULL DEFAULT '[]',              -- JSON array of what they ticked
    message TEXT NOT NULL DEFAULT '',                  -- prayer request or question
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    done_at TEXT,
    done_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  ALTER TABLE push_subscriptions ADD COLUMN ui TEXT NOT NULL DEFAULT 'hub';
  `,
  // 10: email sign-in. Passwords (scrypt), the one-time codes emailed to prove an address, and
  // people who created their own account in the app (for staff to welcome).
  `
  ALTER TABLE users ADD COLUMN password_hash TEXT;
  CREATE TABLE login_codes (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX login_codes_email ON login_codes (email, created_at);
  ALTER TABLE people ADD COLUMN signed_up_at TEXT;        -- made their own account in the app
  ALTER TABLE people ADD COLUMN welcomed_at TEXT;         -- staff followed up on that
  `,
  // 11: scheduling requests are drafts until the scheduler sends them; leader access that came
  // from leading a team (so it can be taken back when they stop).
  `
  ALTER TABLE assignments ADD COLUMN sent_at TEXT;
  UPDATE assignments SET sent_at = created_at;
  ALTER TABLE users ADD COLUMN role_auto INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET role = 'leader', role_auto = 1
    WHERE role = 'volunteer' AND person_id IN (SELECT person_id FROM team_members WHERE is_leader = 1);
  `,
  // 12: who sent each request, so they hear the reply even if they don't lead that team.
  `
  ALTER TABLE assignments ADD COLUMN sent_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  `,
  // 13: chat. Every team has a chat (members come from the team roster); leaders and staff also
  // make groups. Messages can reply to another, @mention people, carry files and reactions.
  `
  CREATE TABLE chats (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,                                -- team | group
    team_id INTEGER UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',                     -- groups only; team chats use the team's name
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_message_at TEXT
  );
  CREATE TABLE chat_members (                          -- groups only
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    is_admin INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (chat_id, person_id)
  );
  CREATE TABLE chat_reads (                            -- what each account has seen, and muting
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_id INTEGER NOT NULL DEFAULT 0,
    muted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, user_id)
  );
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL DEFAULT '',
    reply_to INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    mentions TEXT NOT NULL DEFAULT '[]',               -- JSON array of person ids
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    edited_at TEXT,
    deleted_at TEXT
  );
  CREATE INDEX messages_chat ON messages (chat_id, id);
  CREATE TABLE message_files (
    id INTEGER PRIMARY KEY,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,  -- NULL until the message is sent
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    file TEXT NOT NULL,                                -- name on disk, under uploads/chat
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE message_reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );
  `,
  // 14: tasks. A team task can be given to anyone on that team; a personal one is just for you.
  // Due dates bring reminders, a repeating task makes its next one when it's done.
  `
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,     -- NULL = personal
    assignee_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    due_date TEXT,                                     -- YYYY-MM-DD
    due_time TEXT,                                     -- HH:MM, optional
    service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
    repeat TEXT NOT NULL DEFAULT '',                   -- '' | daily | weekly | biweekly | monthly
    next_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,  -- the next one, once this repeating task is done
    done_at TEXT,
    done_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reminded INTEGER NOT NULL DEFAULT 0,               -- 1 = "due tomorrow" sent, 2 = "due today" sent
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX tasks_assignee ON tasks (assignee_id, done_at);
  CREATE INDEX tasks_team ON tasks (team_id, done_at);
  CREATE TABLE task_items (                            -- the checklist
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE task_comments (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 15: tasks inside chats. A group's tasks belong to the group (teams' tasks to the team), and
  // giving one posts a card in the chat that stays up to date.
  `
  ALTER TABLE tasks ADD COLUMN chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE;
  CREATE INDEX tasks_chat ON tasks (chat_id, done_at);
  ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT '';     -- '' | task
  ALTER TABLE messages ADD COLUMN task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL;
  CREATE INDEX messages_task ON messages (task_id);
  `,
  // 16: video calls and meetings in chats (Daily rooms are made when the first person joins).
  `
  CREATE TABLE calls (
    id INTEGER PRIMARY KEY,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    starts_at TEXT,                                    -- a scheduled meeting (UTC ISO); NULL = started now
    started_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    room_name TEXT,
    room_url TEXT,
    room_created_at TEXT,                              -- first join
    room_exp INTEGER,                                  -- unix seconds
    empty_since TEXT,
    reminded INTEGER NOT NULL DEFAULT 0,
    ended_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX calls_chat ON calls (chat_id, ended_at);
  ALTER TABLE messages ADD COLUMN call_id INTEGER REFERENCES calls(id) ON DELETE SET NULL;
  `,
  // 17: giving. Funds in sections, every gift (online through Stripe, or entered by hand),
  // recurring gifts, and a Finance permission: only accounts with it see who gave what.
  `
  ALTER TABLE users ADD COLUMN finance INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE funds (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    section TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    is_default INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO funds (name, section, sort, is_default) VALUES
    ('Tithe', 'Main', 1, 1), ('General Offering', 'Main', 2, 0), ('Kingdom Building Pledge', 'Main', 3, 0),
    ('Missions - Ukraine', 'Missions', 11, 0), ('Missions - General', 'Missions', 12, 0),
    ('Bible Quizzing', 'Special Offering', 21, 0), ('Building Fund', 'Special Offering', 22, 0), ('Special Speaker', 'Special Offering', 23, 0),
    ('Youth', 'Special Offering', 24, 0), ('Other', 'Special Offering', 25, 0);
  CREATE TABLE giving_customers (                      -- a person's Stripe customer
    person_id INTEGER PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL UNIQUE
  );
  CREATE TABLE recurring_gifts (
    id INTEGER PRIMARY KEY,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL,
    amount_cents INTEGER NOT NULL,                     -- the gift (fee added on top when covered)
    fee_cents INTEGER NOT NULL DEFAULT 0,
    every TEXT NOT NULL,                               -- week | 2week | month
    subscription_id TEXT NOT NULL UNIQUE,
    customer_id TEXT,
    status TEXT NOT NULL DEFAULT 'active',             -- active | past_due | canceled
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    canceled_at TEXT
  );
  CREATE TABLE gifts (
    id INTEGER PRIMARY KEY,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    name TEXT NOT NULL DEFAULT '',                     -- as given (guests may not be in People)
    email TEXT NOT NULL DEFAULT '',
    fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL,
    amount_cents INTEGER NOT NULL,                     -- to the fund
    fee_cents INTEGER NOT NULL DEFAULT 0,              -- extra the giver added to cover fees
    method TEXT NOT NULL DEFAULT 'card',               -- card | bank | cash | check | other
    source TEXT NOT NULL DEFAULT 'online',             -- online | recurring | manual
    status TEXT NOT NULL DEFAULT 'succeeded',          -- pending | succeeded | failed | refunded
    given_on TEXT NOT NULL,                            -- YYYY-MM-DD
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    recurring_id INTEGER REFERENCES recurring_gifts(id) ON DELETE SET NULL,
    stripe_ref TEXT UNIQUE,                            -- payment intent or invoice id
    stripe_pi TEXT,                                    -- the payment intent (for refunds of recurring gifts)
    check_number TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX gifts_date ON gifts (given_on);
  CREATE INDEX gifts_person ON gifts (person_id, given_on);
  `,
  // 18: cash and checks entered in batches (an offering count), and year-end statements sent.
  `
  CREATE TABLE gift_batches (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    given_on TEXT NOT NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  ALTER TABLE gifts ADD COLUMN batch_id INTEGER REFERENCES gift_batches(id) ON DELETE CASCADE;
  CREATE TABLE statement_sends (
    year TEXT NOT NULL,
    donor TEXT NOT NULL,                               -- "p:<person id>" or "e:<email>"
    email TEXT NOT NULL,
    total_cents INTEGER NOT NULL,
    sent_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (year, donor)
  );
  `,
  // 19: Spiritual journey as two check marks (baptized in Jesus' name, filled with the Holy Ghost)
  // instead of the "New birth" steps. Answers carry over; "New birth" is hidden, not deleted.
  `
  UPDATE profile_fields SET sort = sort * 10;
  INSERT INTO profile_fields (section, label, type, sort)
    SELECT 'Spiritual journey', 'Baptized in Jesus'' name', 'yesno',
      COALESCE((SELECT sort FROM profile_fields WHERE label = 'Baptism date' AND archived = 0 ORDER BY id LIMIT 1) - 5, (SELECT COALESCE(MAX(sort), 0) + 10 FROM profile_fields));
  INSERT INTO profile_fields (section, label, type, sort)
    SELECT 'Spiritual journey', 'Filled with the Holy Ghost', 'yesno',
      COALESCE((SELECT sort FROM profile_fields WHERE label = 'Holy Ghost date' AND archived = 0 ORDER BY id LIMIT 1) - 5, (SELECT COALESCE(MAX(sort), 0) + 10 FROM profile_fields));
  INSERT OR IGNORE INTO profile_values (person_id, field_id, value)
    SELECT pv.person_id, (SELECT id FROM profile_fields WHERE label = 'Baptized in Jesus'' name'), 'true'
    FROM profile_values pv JOIN profile_fields f ON f.id = pv.field_id
    WHERE (f.label = 'New birth' AND f.type = 'choice' AND pv.value IN ('"Baptized"', '"Received the Holy Ghost"'))
       OR (f.label = 'Baptism date' AND f.type = 'date');
  INSERT OR IGNORE INTO profile_values (person_id, field_id, value)
    SELECT pv.person_id, (SELECT id FROM profile_fields WHERE label = 'Filled with the Holy Ghost'), 'true'
    FROM profile_values pv JOIN profile_fields f ON f.id = pv.field_id
    WHERE (f.label = 'New birth' AND f.type = 'choice' AND pv.value = '"Received the Holy Ghost"')
       OR (f.label = 'Holy Ghost date' AND f.type = 'date');
  UPDATE profile_fields SET archived = 1 WHERE label = 'New birth' AND type = 'choice';
  `,
  // 20: events (revivals, youth nights, potlucks…) on the app's calendar, with optional sign-ups:
  // custom questions, a cap, and a price paid through Stripe.
  `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',                    -- /uploads/app/… (public, like the app)
    location TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,   -- NULL = the whole church
    starts_at TEXT NOT NULL,                           -- local time, YYYY-MM-DDTHH:MM
    ends_at TEXT,
    all_day INTEGER NOT NULL DEFAULT 0,
    visibility TEXT NOT NULL DEFAULT 'public',         -- public | members (signed in)
    published INTEGER NOT NULL DEFAULT 0,
    signup INTEGER NOT NULL DEFAULT 0,
    capacity INTEGER,                                  -- people; NULL = no limit
    max_per INTEGER NOT NULL DEFAULT 10,               -- people on one sign-up
    signup_closes TEXT,                                -- local time; NULL = when it starts
    price_cents INTEGER NOT NULL DEFAULT 0,            -- per person
    questions TEXT NOT NULL DEFAULT '[]',              -- [{id, label, type: text|choice|yesno, options, required}]
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX events_start ON events (starts_at);
  CREATE TABLE event_signups (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    key TEXT NOT NULL,                                 -- lets a guest see or cancel their own sign-up
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    count INTEGER NOT NULL DEFAULT 1,
    answers TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'confirmed',          -- pending (paying) | confirmed | canceled | refunded
    amount_cents INTEGER NOT NULL DEFAULT 0,
    stripe_session TEXT,
    stripe_pi TEXT,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    canceled_at TEXT
  );
  CREATE INDEX event_signups_event ON event_signups (event_id, status);
  CREATE INDEX event_signups_pi ON event_signups (stripe_pi);
  `,
  // 21: files on songs: chord charts, lyrics, sheet music and audio, optionally for one key.
  `
  CREATE TABLE song_files (
    id INTEGER PRIMARY KEY,
    song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'chart',                -- chart | lyrics | sheet | audio | other
    name TEXT NOT NULL,
    song_key TEXT NOT NULL DEFAULT '',                 -- e.g. G; blank = any key
    file TEXT NOT NULL,                                -- stored name under uploads/songs
    mime TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX song_files_song ON song_files (song_id);
  `,
  // 22: announcements to the congregation (push + inbox), sent now or scheduled, by accounts with
  // the Announcements permission; and phones that get announcements without an account.
  `
  ALTER TABLE users ADD COLUMN announce INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE announcements (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',                     -- app path (#/events/3) or https:// address
    audience TEXT NOT NULL DEFAULT '{"type":"everyone"}',  -- {type: everyone|campus|team|volunteers|staff, ids}
    send_at TEXT NOT NULL,                             -- UTC, YYYY-MM-DD HH:MM:SS
    status TEXT NOT NULL DEFAULT 'scheduled',          -- scheduled | sent | canceled
    sent_at TEXT,
    people INTEGER NOT NULL DEFAULT 0,                 -- accounts it went to
    devices INTEGER NOT NULL DEFAULT 0,                -- phones and browsers pushed to
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX announcements_due ON announcements (status, send_at);
  CREATE TABLE guest_push (
    id INTEGER PRIMARY KEY,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    device TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_used TEXT
  );
  `,
  // 23: check-in stations: iPads paired with a code from the hub, so they check kids in without
  // anyone signed in. A station can only use check-in, at its own campus.
  `
  CREATE TABLE checkin_devices (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    campus_id INTEGER NOT NULL REFERENCES campuses(id) ON DELETE CASCADE,
    print INTEGER NOT NULL DEFAULT 1,
    token_hash TEXT NOT NULL UNIQUE,
    device TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen TEXT
  );
  CREATE TABLE device_pairings (
    code TEXT PRIMARY KEY,                             -- shown on the iPad, typed into the hub
    secret TEXT NOT NULL UNIQUE,                       -- only the iPad knows it; it collects the token with it
    device TEXT NOT NULL DEFAULT '',
    token TEXT,                                        -- set once paired, handed over once, then the row goes
    device_id INTEGER REFERENCES checkin_devices(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
  `,
  // 24: nightly backups. Each database copy, and which uploaded files are already backed up.
  `
  CREATE TABLE backups (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    files INTEGER NOT NULL DEFAULT 0,                  -- uploaded files sent with this run
    status TEXT NOT NULL,                              -- ok | failed
    error TEXT NOT NULL DEFAULT '',
    drive_id TEXT,                                     -- the copy in Google Drive
    local INTEGER NOT NULL DEFAULT 0,                  -- a copy is on this server's disk too
    reason TEXT NOT NULL DEFAULT 'nightly',            -- nightly | manual
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE backup_files (
    path TEXT PRIMARY KEY,                             -- relative to the uploads folder
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,
    drive_id TEXT,
    backed_up_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 25: the media library. Past services, picked up from the church's YouTube channel (later also
  // the hub's own recordings), each with its own title, trim and tags for the app; YouTube's copy
  // is never changed.
  `
  CREATE TABLE media (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'youtube',
    video_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'published',          -- published | hidden | skipped (not a full service)
    skip_reason TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,                               -- the app's title
    yt_title TEXT NOT NULL DEFAULT '',                 -- the title on YouTube, for reference
    description TEXT NOT NULL DEFAULT '',              -- shown under the video in the app
    thumbnail TEXT NOT NULL DEFAULT '',                -- YouTube's picture
    image TEXT NOT NULL DEFAULT '',                    -- our own picture instead (/uploads/app/…)
    duration INTEGER,                                  -- seconds, the whole video
    start_sec INTEGER NOT NULL DEFAULT 0,              -- the trim: the app plays from here…
    end_sec INTEGER,                                   -- …to here (NULL = the end)
    recorded_at TEXT NOT NULL,                         -- UTC, when it was streamed or uploaded
    day TEXT NOT NULL,                                 -- the church's date for it, YYYY-MM-DD
    service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    speaker TEXT NOT NULL DEFAULT '',
    series TEXT NOT NULL DEFAULT '',
    scripture TEXT NOT NULL DEFAULT '',
    topics TEXT NOT NULL DEFAULT '[]',
    was_live INTEGER NOT NULL DEFAULT 0,
    edited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    edited_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX media_day ON media (status, day);
  `,
  // 26: services streamed through Mux (the church's own video host): the recording, and the
  // trimmed copy made from it (the full recording can go after a while to save storage).
  `
  ALTER TABLE media ADD COLUMN mux_asset_id TEXT;
  ALTER TABLE media ADD COLUMN playback_id TEXT;
  ALTER TABLE media ADD COLUMN clip_asset_id TEXT;
  ALTER TABLE media ADD COLUMN clip_playback_id TEXT;
  ALTER TABLE media ADD COLUMN clip_start INTEGER;
  ALTER TABLE media ADD COLUMN clip_end INTEGER;
  ALTER TABLE media ADD COLUMN clip_status TEXT NOT NULL DEFAULT '';   -- '' | making | ready | failed
  ALTER TABLE media ADD COLUMN clip_ready_at TEXT;
  ALTER TABLE media ADD COLUMN raw_deleted INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX media_mux_asset ON media (mux_asset_id) WHERE mux_asset_id IS NOT NULL;
  `,
  // 27: videos skipped only because YouTube didn't show their length go into the library after all.
  `
  UPDATE media SET status = 'published', skip_reason = ''
    WHERE status = 'skipped' AND skip_reason LIKE 'Not on a service day%' AND edited_at IS NULL;
  `,
  // 28: video files uploaded from the hub to Mux (a past service downloaded from YouTube, or any
  // video), so it plays in our own player.
  `
  ALTER TABLE media ADD COLUMN upload_id TEXT;
  ALTER TABLE media ADD COLUMN upload_status TEXT NOT NULL DEFAULT '';    -- '' | uploading | processing | failed
  ALTER TABLE media ADD COLUMN upload_at TEXT;
  `,
  // 29: the podcast. Each message streamed or uploaded through Mux gets an audio-only file (of
  // its trimmed copy when trimmed), listed in the podcast feed podcast apps check on their own.
  `
  ALTER TABLE media ADD COLUMN podcast INTEGER NOT NULL DEFAULT 1;          -- in the podcast
  ALTER TABLE media ADD COLUMN audio_asset_id TEXT;                         -- the Mux video the audio is made from
  ALTER TABLE media ADD COLUMN audio_playback_id TEXT;
  ALTER TABLE media ADD COLUMN audio_status TEXT NOT NULL DEFAULT '';       -- '' | making | ready | failed
  ALTER TABLE media ADD COLUMN audio_size INTEGER;
  `,
  // 30: when an account that isn't linked to a person last asked the office to link it, so admins
  // are told once (not on every visit).
  `
  ALTER TABLE users ADD COLUMN link_requested_at TEXT;
  `,
  // 31: feedback from staff and leaders (bugs, frustrations, ideas), triaged by admins, with what
  // was done ("You said, we did"). Deliberately small: not a project tracker.
  `
  CREATE TABLE feedback (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    role TEXT NOT NULL DEFAULT '',                        -- the sender's role when they sent it
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    page TEXT NOT NULL DEFAULT '',                        -- where they were in the hub or app
    category TEXT NOT NULL,                               -- bug | frustration | missing | workflow | request | idea
    severity TEXT NOT NULL,                               -- blocks_sunday | slows_me_down | nice_to_have
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'received',              -- received | looking | planned | done | not_now
    admin_note TEXT NOT NULL DEFAULT '',                  -- for admins only
    done_note TEXT NOT NULL DEFAULT '',                   -- what we did / why not now; shown to everyone
    done_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX feedback_status ON feedback(status, created_at);
  `,
  // 32: the campuses each volunteer can serve at. Teams can be shared across campuses, people can't
  // be everywhere. No rows = their home campus only (people.campus_id); see server/eligibility.js.
  `
  CREATE TABLE serving_campuses (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    campus_id INTEGER NOT NULL REFERENCES campuses(id) ON DELETE CASCADE,
    PRIMARY KEY (person_id, campus_id)
  );
  `,
  // 33: small groups (Bible study, home groups, men's/women's ministry). Their own model, apart from
  // serving teams: a group never grants leader access and is never scheduled. Each group has a chat
  // (chats.group_id, kind 'smallgroup') whose members are the roster. campus_id NULL = church-wide.
  `
  CREATE TABLE groups (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE group_members (
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    is_leader INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, person_id)
  );
  CREATE INDEX group_members_person ON group_members (person_id);
  ALTER TABLE chats ADD COLUMN group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE;
  CREATE UNIQUE INDEX chats_group ON chats (group_id) WHERE group_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS audit_log_action_user ON audit_log (action, user_id, at);
  `,
  // 34: when a leader last nudged someone who hadn't replied (Remind people), kept apart from
  // reminded_at so a manual nudge never cancels the automatic reminder.
  `
  ALTER TABLE assignments ADD COLUMN nudged_at TEXT;
  `,
  // 35: basic forms. Staff set up simple forms (volunteer interest, a request, a survey) in the hub;
  // guests or signed-in people fill them in on a phone. One model, not a form builder. Every
  // response is staff-only. person_id is set only from a signed-in account's linked person, never
  // from a typed name or email.
  `
  CREATE TABLE forms (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,                            -- in the public link; never changes
    title TEXT NOT NULL,
    intro TEXT NOT NULL DEFAULT '',
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,   -- NULL = church-wide
    questions TEXT NOT NULL DEFAULT '[]',                 -- [{id, label, type, options, required}]
    audience TEXT NOT NULL DEFAULT 'public',              -- public | signed_in
    ask_contact TEXT NOT NULL DEFAULT '{"name":"required","email":"optional","phone":"off"}',  -- off | optional | required
    active INTEGER NOT NULL DEFAULT 1,
    notify_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE form_responses (
    id INTEGER PRIMARY KEY,
    form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,   -- only from the signed-in account's linked person
    name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    answers TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'new',                   -- new | done
    done_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    done_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX form_responses_form ON form_responses(form_id, created_at);
  `,
  // 36: attendance access. users.attendance is a per-account flag like finance and announce: a
  // volunteer-level account with it may take attendance (roll call, families, new guests,
  // headcounts) for services at its campuses, and nothing more. campuses.attendance_mode is which
  // screen the phone opens first: 'names', 'headcount' or 'both' (the default, today's behaviour).
  `
  ALTER TABLE users ADD COLUMN attendance INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE campuses ADD COLUMN attendance_mode TEXT NOT NULL DEFAULT 'both';
  `,
  // 37: the owner's choices for the phone app. Accounts still on the original 'light' default now
  // match their device (anyone can pick light again in Appearance; new accounts are created as
  // 'device'). A member app Home layout the church already saved gets the "This week" card at the
  // top, once, unless it already has one.
  `
  UPDATE users SET theme = 'device' WHERE theme = 'light';
  UPDATE settings SET value = json_set(value, '$.home', json((
      SELECT json_group_array(json(v) ORDER BY k) FROM (
        SELECT '{"id":"thisweek","type":"thisweek","size":"F","style":"card"}' v, -1 k
        UNION ALL SELECT value, key FROM json_each(settings.value, '$.home')
      ))))
    WHERE key = 'app_config' AND json_type(value, '$.home') = 'array'
      AND NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'thisweek');
  `,
  // 38: "Edit the app" access. users.app_editor is a per-account flag like finance, announce and
  // attendance: an account with it (whatever its role) may open the App Builder and save the member
  // app's layout and pictures. Admins always can; staff no longer can without it.
  `
  ALTER TABLE users ADD COLUMN app_editor INTEGER NOT NULL DEFAULT 0;
  `,
  // 39: Customise Home. users.home_layout is one person's choice of which Home cards to show and in
  // what order, as JSON {order:[cardId], hidden:[cardId]}. NULL = the standard Home.
  `
  ALTER TABLE users ADD COLUMN home_layout TEXT;
  `,
  // 40: kids' check-in record (child-safety V1, PR 1). checkin_events is append-only (triggers refuse
  // UPDATE and DELETE) and holds plain ids with name snapshots, no foreign keys to people, users,
  // households or devices, so it outlives anything it mentions. It never holds medical text, phone
  // numbers or addresses. checkin_devices gains the check-in app version each iPad last reported.
  `
  CREATE TABLE checkin_events (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,                              -- server time, ISO UTC, set in JS (never datetime('now'))
    day TEXT,                                      -- campus-local date of "at"; NULL for church-wide events
    client_at TEXT,                                -- when the iPad says it happened (ISO UTC), if it said
    campus_id INTEGER REFERENCES campuses(id),     -- no ON DELETE action: a campus with history can't be deleted
    action TEXT NOT NULL,                          -- closed list in server/checkin-events.js
    checkin_id TEXT,                               -- plain id: the event outlives the check-in
    person_id INTEGER,                             -- plain id
    household_id INTEGER,                          -- server-derived when recorded; plain id
    security_code TEXT NOT NULL DEFAULT '',
    device_id INTEGER,                             -- plain id, with a name snapshot
    device_name TEXT NOT NULL DEFAULT '',
    user_id INTEGER,                               -- plain id, with a name snapshot
    user_name TEXT NOT NULL DEFAULT '',
    app_version TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '{}'              -- JSON object
  );
  CREATE INDEX checkin_events_day ON checkin_events (campus_id, day, action);
  CREATE INDEX checkin_events_checkin ON checkin_events (checkin_id);
  CREATE INDEX checkin_events_person ON checkin_events (person_id, id);
  CREATE TRIGGER checkin_events_no_update BEFORE UPDATE ON checkin_events
    BEGIN SELECT RAISE(ABORT, 'checkin_events is append-only'); END;
  CREATE TRIGGER checkin_events_no_delete BEFORE DELETE ON checkin_events
    BEGIN SELECT RAISE(ABORT, 'checkin_events is append-only'); END;
  ALTER TABLE checkin_devices ADD COLUMN app_version TEXT NOT NULL DEFAULT '';
  ALTER TABLE checkin_devices ADD COLUMN app_version_at TEXT;
  `,
  // 41: Bible studies. Personal studies (mostly one-on-one) are their own small module, not small
  // groups. Studies belong to the whole church (campus_id is optional, for reporting only), and every
  // lesson/progress number is optional. users.studies is the "Bible studies coordinator" flag, like
  // attendance. study_completions outlives the study (snapshots, SET NULL) and is revoked softly.
  // Additive only. (Number 41 is its place on milestone-1; renumber at merge if another migration lands first.)
  `
  CREATE TABLE study_materials (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    lessons INTEGER,                                -- number of lessons, optional
    teacher_notes TEXT NOT NULL DEFAULT '',         -- shown to teachers
    active INTEGER NOT NULL DEFAULT 1,              -- retired materials stay on history but can't start new studies
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE study_requests (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,   -- always the signed-in account's own person
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,         -- from the person; for reporting
    format TEXT NOT NULL DEFAULT 'either' CHECK (format IN ('one_on_one', 'small_group', 'either')),
    material_id INTEGER REFERENCES study_materials(id) ON DELETE SET NULL,
    topic TEXT NOT NULL DEFAULT '',
    times TEXT NOT NULL DEFAULT '',
    share_contact INTEGER NOT NULL DEFAULT 0,       -- ok to share contact details with the teacher
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'matched', 'closed')),
    close_reason TEXT NOT NULL DEFAULT '',
    study_id INTEGER REFERENCES studies(id) ON DELETE SET NULL,   -- the study it became
    handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    handled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX study_requests_status ON study_requests(status, created_at);
  CREATE INDEX study_requests_person ON study_requests(person_id);
  CREATE TABLE studies (
    id INTEGER PRIMARY KEY,
    material_id INTEGER REFERENCES study_materials(id) ON DELETE RESTRICT,   -- NULL until the teacher or coordinator picks one
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,            -- NULL = church-wide; reporting only
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'finished')),
    started_on TEXT NOT NULL,
    finished_on TEXT,
    rhythm TEXT NOT NULL DEFAULT '',                -- free text, 120 max: "Tuesdays, coffee shop"
    planned_lessons INTEGER,                        -- optional; falls back to the material's lesson count
    lesson INTEGER,                                 -- optional: the lesson they are on
    sessions INTEGER,                               -- optional: how many times they have met
    coordinator_note TEXT NOT NULL DEFAULT '',      -- 280 max; coordinators and staff only
    request_id INTEGER REFERENCES study_requests(id) ON DELETE SET NULL,
    -- Groundwork for studies a teacher starts and reports without approval (member-app PR; nothing uses these yet):
    source TEXT NOT NULL DEFAULT 'coordinator' CHECK (source IN ('coordinator', 'self')),
    reviewed_at TEXT,                               -- when a coordinator looked at a 'self' study
    material_text TEXT NOT NULL DEFAULT '',         -- a material typed in by a teacher, until a coordinator approves it into the list
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX studies_status ON studies(status);
  CREATE INDEX studies_material ON studies(material_id);
  CREATE TABLE study_people (
    study_id INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('teacher', 'student')),
    share_contact INTEGER NOT NULL DEFAULT 0,       -- students only: ok to show their phone and email to the teachers
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    removed_at TEXT,                                -- leaving is soft, so "taught" history stays
    PRIMARY KEY (study_id, person_id)
  );
  CREATE INDEX study_people_person ON study_people(person_id);
  CREATE TABLE study_pending_people (
    id INTEGER PRIMARY KEY,
    study_id INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,                     -- a student listed by name only, not yet linked to a person in People
    role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('teacher', 'student')),
    share_contact INTEGER NOT NULL DEFAULT 0,
    person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,   -- set when a coordinator links them
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX study_pending_study ON study_pending_people(study_id);
  CREATE TABLE study_completions (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    material_id INTEGER NOT NULL REFERENCES study_materials(id) ON DELETE RESTRICT,
    study_id INTEGER REFERENCES studies(id) ON DELETE SET NULL,   -- NULL for history added by hand or imported
    material_title TEXT NOT NULL DEFAULT '',        -- snapshots, so it reads right after renames
    teacher_names TEXT NOT NULL DEFAULT '',
    teacher_ids TEXT NOT NULL DEFAULT '[]',         -- JSON array of people ids at completion
    completed_on TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'teacher' CHECK (source IN ('teacher', 'coordinator', 'profile', 'import')),
    by_user INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    revoked_at TEXT,
    revoked_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX study_completions_person ON study_completions(person_id, completed_on);
  CREATE INDEX study_completions_material ON study_completions(material_id);
  CREATE UNIQUE INDEX study_completions_once ON study_completions(study_id, person_id) WHERE study_id IS NOT NULL AND revoked_at IS NULL;
  ALTER TABLE users ADD COLUMN studies INTEGER NOT NULL DEFAULT 0;
  `,
  // 42: indexes for the check-in history of a person and for ending all of a user's sessions.
  `
  CREATE INDEX IF NOT EXISTS checkins_person ON checkins(person_id);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  `,
  // 43: indexes only. The weekly attendance page looks up check-ins by service, and deleting a chat
  // looks up replies, attached files and push subscriptions by the row being removed.
  `
  CREATE INDEX IF NOT EXISTS checkins_service ON checkins(service_id, person_id, kind);
  CREATE INDEX IF NOT EXISTS messages_reply ON messages(reply_to) WHERE reply_to IS NOT NULL;
  CREATE INDEX IF NOT EXISTS message_files_message ON message_files(message_id);
  CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id);
  `,
  // 44: Classes v1 (Life Group Training and the like). A class is an ordered list of steps: an
  // in-person session (with a date, and an optional make-up recording plus test), a video (a
  // YouTube link, ideally Unlisted) or a quiz. Staff enrol people; class managers (any account
  // staff name) see the roster and mark attendance. Training history is never lost: classes and
  // steps are archived, not deleted, and enrolments and completions are soft-removed.
  `
  CREATE TABLE classes (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,   -- NULL = church-wide
    archived INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE class_steps (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    sort INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL CHECK (kind IN ('session', 'video', 'quiz')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    starts_on TEXT,                                  -- session date, YYYY-MM-DD
    video_id TEXT,                                   -- video step: the YouTube video id
    video_sec INTEGER,                               -- its length, when YouTube told us
    video_title TEXT NOT NULL DEFAULT '',
    questions TEXT NOT NULL DEFAULT '[]',            -- quiz: [{id, text, choices[], correct:[i]}]
    makeup_video_id TEXT,                            -- session make-up recording
    makeup_video_sec INTEGER,
    makeup_video_title TEXT NOT NULL DEFAULT '',
    makeup_questions TEXT NOT NULL DEFAULT '[]',     -- session make-up test
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX class_steps_class ON class_steps (class_id, sort);
  CREATE TABLE class_managers (
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (class_id, user_id)
  );
  CREATE TABLE class_enrolments (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    enrolled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
    removed_at TEXT,                                 -- un-enrolling is soft
    UNIQUE (class_id, person_id)
  );
  CREATE INDEX class_enrolments_person ON class_enrolments (person_id);
  CREATE TABLE class_progress (
    enrolment_id INTEGER NOT NULL REFERENCES class_enrolments(id) ON DELETE CASCADE,
    step_id INTEGER NOT NULL REFERENCES class_steps(id) ON DELETE RESTRICT,
    state TEXT NOT NULL DEFAULT 'started' CHECK (state IN ('started', 'done')),
    method TEXT CHECK (method IN ('attended', 'absent', 'makeup', 'watched', 'passed', 'manual')),
    position_sec INTEGER NOT NULL DEFAULT 0,         -- where the video was left
    max_sec INTEGER NOT NULL DEFAULT 0,              -- furthest point we believe was watched
    duration_sec INTEGER,                            -- length used when YouTube didn't tell us
    watched INTEGER NOT NULL DEFAULT 0,              -- the video part is finished
    passed INTEGER NOT NULL DEFAULT 0,               -- the quiz part is passed
    score INTEGER,                                   -- best quiz score (percent); answers are not kept
    attempts INTEGER NOT NULL DEFAULT 0,
    last_ping_at TEXT,
    makeup_notified_at TEXT,
    done_at TEXT,
    marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (enrolment_id, step_id)
  );
  CREATE TABLE class_completions (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    completed_at TEXT NOT NULL,                      -- the church's date
    method TEXT NOT NULL CHECK (method IN ('steps', 'manual')),
    by_user INTEGER REFERENCES users(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    revoked_at TEXT,
    revoked_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX class_completions_person ON class_completions (person_id, class_id);
  -- users.courses: the "Course managers" switch. An account with it (whatever its role) can run courses at its
  -- campuses: create, edit, enrol and take attendance. Like attendance, it is campus-scoped.
  ALTER TABLE users ADD COLUMN courses INTEGER NOT NULL DEFAULT 0;
  `,
  // 45: the small groups team switch. users.life_groups lets an account run small groups at its
  // campuses (create, edit, archive, leaders, roster with phone and email) and nothing else.
  `
  ALTER TABLE users ADD COLUMN life_groups INTEGER NOT NULL DEFAULT 0;
  `,
  // 46: group types. groups.group_type is one of the church's own type names (setting group_types), or ''
  // for no type. Not a foreign key: a church can later drop a type and existing groups keep what they had.
  `
  ALTER TABLE groups ADD COLUMN group_type TEXT NOT NULL DEFAULT '';
  `,
  // 47: "Edit the website" access (website builder, step W1). users.site_editor is a per-account flag
  // like app_editor: an account with it (whatever its role) may open the Website page and, in later
  // steps, edit and publish the church's public site. Admins always can. Off for everyone at first.
  `
  ALTER TABLE users ADD COLUMN site_editor INTEGER NOT NULL DEFAULT 0;
  `,
  // 48: the website builder's pages (step W2). A page has a draft (what editors work on) and, from the
  // Publish step on, a published copy; edits are checked against the block registry before they are stored.
  // site_publishes keeps what each Publish replaced so it can be rolled back; site_assets is for the picture
  // library (later steps). Pages are soft-deleted so an address and its content can be brought back.
  `
  CREATE TABLE site_pages (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,                 -- '' is the home page; lower-case a-z0-9 and '-', one '/' at most
    title TEXT NOT NULL,
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,
    nav TEXT NOT NULL DEFAULT '{}',            -- {show, label, sort}
    seo TEXT NOT NULL DEFAULT '{}',            -- {title, description, noindex}
    draft TEXT NOT NULL,                       -- the page document (JSON), validated by cleanDoc on every save
    draft_rev INTEGER NOT NULL DEFAULT 1,      -- bumped on every save; a save from an older copy is refused (409)
    draft_at TEXT,
    draft_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    published TEXT,                            -- NULL = never published
    published_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    deleted_at TEXT
  );
  CREATE TABLE site_publishes (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    summary TEXT NOT NULL DEFAULT '',
    snapshot TEXT NOT NULL                     -- what was live before this Publish, so it can be restored
  );
  CREATE TABLE site_assets (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    width INTEGER, height INTEGER, bytes INTEGER,
    alt TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  `
  -- Serving rules: which Sundays someone serves with a team (weeks of the month, every other week,
  -- a monthly cap, certain services). One row per person per team; no row = any week.
  CREATE TABLE serving_rules (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    team_id   INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    weeks TEXT NOT NULL DEFAULT '',                -- '1,3' = 1st and 3rd; '' = any week
    every_other_from TEXT,                         -- 'YYYY-MM-DD' anchor for every other week; NULL = off
    max_per_month INTEGER CHECK (max_per_month IS NULL OR max_per_month BETWEEN 1 AND 5),
    note TEXT NOT NULL DEFAULT '',
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (person_id, team_id),
    CHECK (weeks = '' OR every_other_from IS NULL)
  );
  CREATE TABLE serving_rule_services (
    person_id INTEGER NOT NULL,
    team_id   INTEGER NOT NULL,
    service_type_id INTEGER NOT NULL REFERENCES service_types(id) ON DELETE CASCADE,
    PRIMARY KEY (person_id, team_id, service_type_id),
    FOREIGN KEY (person_id, team_id) REFERENCES serving_rules(person_id, team_id) ON DELETE CASCADE
  );
  -- Scheduled by hand outside the person's rule (kept so it is never silent).
  ALTER TABLE assignments ADD COLUMN outside_rule INTEGER NOT NULL DEFAULT 0;
  -- Whether volunteers may set their own serving rule for this team (leaders and staff always may).
  ALTER TABLE teams ADD COLUMN members_set_rules INTEGER NOT NULL DEFAULT 1;
  `,
  // 50: Bible study session logging. One row per meeting between a teacher and their student(s). `held_on` is
  // the church's local date. `material_title` and `students` are snapshots, so the history still reads right
  // after a material is retired or a person leaves the study. `logged_for` is the teacher the session is for
  // (they may have no account); `logged_by` is who typed it in. The chat post is a copy and is not tracked here.
  `
  CREATE TABLE study_sessions (
    id INTEGER PRIMARY KEY,
    study_id INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    held_on TEXT NOT NULL,
    material_id INTEGER REFERENCES study_materials(id) ON DELETE SET NULL,
    material_title TEXT NOT NULL DEFAULT '',
    lesson TEXT NOT NULL DEFAULT '',                 -- optional lesson taught, e.g. "Lesson 3, Who is God" (up to 120)
    note TEXT NOT NULL DEFAULT '',                   -- optional short note (up to 280)
    students TEXT NOT NULL DEFAULT '[]',             -- JSON [{id, name}] who took part
    logged_for INTEGER REFERENCES people(id) ON DELETE SET NULL,
    logged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT
  );
  CREATE INDEX study_sessions_held ON study_sessions (held_on);
  CREATE INDEX study_sessions_study ON study_sessions (study_id, held_on);
  CREATE INDEX study_sessions_teacher ON study_sessions (logged_for, held_on);
  `,
  `
  -- Media stats: the Hub counts video plays itself, anonymously. One row per video, church day,
  -- place it was played and live-or-recorded, with a running count. No person, address or device is
  -- stored, so nobody's viewing can be looked up. media_id 0 is a live stream that isn't a library video.
  -- Number 51 (after Bible study sessions, 50). The Mux archive PR (#163) will need renumbering to 52 or later.
  CREATE TABLE media_views (
    media_id INTEGER NOT NULL DEFAULT 0,
    day TEXT NOT NULL,                              -- YYYY-MM-DD, the church's own date
    source TEXT NOT NULL CHECK (source IN ('app', 'website')),
    live INTEGER NOT NULL DEFAULT 0 CHECK (live IN (0, 1)),
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (media_id, day, source, live)
  ) WITHOUT ROWID;
  CREATE INDEX media_views_day ON media_views (day);
  -- The day counting began, so an empty page can say "views are counted from ...".
  INSERT OR IGNORE INTO settings (key, value) VALUES ('media_views_since', json_quote(date('now')));
  `,
  // 52: website photos (R6). site_assets (48) gets what a photo needs: the file type of each stored size (only resized copies are
  // kept, never the original), whether the small copy exists, a shown name, "decoration only", the focal point and default crop,
  // and a version number that changes when the file is replaced (so browsers fetch the new one). `alt` is the photo's description.
  `
  ALTER TABLE site_assets ADD COLUMN ext TEXT NOT NULL DEFAULT 'webp';
  ALTER TABLE site_assets ADD COLUMN small_ext TEXT NOT NULL DEFAULT '';
  ALTER TABLE site_assets ADD COLUMN small_bytes INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE site_assets ADD COLUMN title TEXT NOT NULL DEFAULT '';
  ALTER TABLE site_assets ADD COLUMN decorative INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE site_assets ADD COLUMN focal_x INTEGER NOT NULL DEFAULT 50;
  ALTER TABLE site_assets ADD COLUMN focal_y INTEGER NOT NULL DEFAULT 50;
  ALTER TABLE site_assets ADD COLUMN crop TEXT NOT NULL DEFAULT '';
  ALTER TABLE site_assets ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
  `,
  // 53: "Delete my account" requests (Apple 5.1.1(v)). The moment an account asked to be deleted, or NULL. It only
  // marks a request for an admin to review: nothing is deleted by it, and it goes away with the account.
  `
  ALTER TABLE users ADD COLUMN deletion_requested_at TEXT;
  `,
  // 54: the member app's redesigned Home (phase 1). users.app_layout is one account's choice of which member-app Home cards to
  // show and in what order, as JSON {order:[cardId], hidden:[cardId]}; NULL follows the church's layout. A church that already
  // saved its Home layout gets the new cards once, if it has none of that kind and none already using the same id: the leaders' cards (Quick
  // actions, This week's services; nobody else can see them; Needs your attention is left out by the owner's choice, 2 Dec) and Quick links, so Events is one tap from Home.
  `
  ALTER TABLE users ADD COLUMN app_layout TEXT;
  UPDATE settings SET value = json_set(value, '$.home', json((
      SELECT json_group_array(json(v) ORDER BY k) FROM (
        SELECT '{"id":"quickactions","type":"quickactions","size":"F","style":"card"}' v, -2.0 k
          WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'quickactions' OR json_extract(value, '$.id') = 'quickactions')
        UNION ALL SELECT '{"id":"weekservices","type":"weekservices","size":"F","style":"card"}', 0.2
          WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'weekservices' OR json_extract(value, '$.id') = 'weekservices')
        UNION ALL SELECT '{"id":"quicklinks","type":"quicklinks","size":"F","style":"card"}', 0.3
          WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'quicklinks' OR json_extract(value, '$.id') = 'quicklinks')
        UNION ALL SELECT value, key FROM json_each(settings.value, '$.home')
      ))))
    WHERE key = 'app_config' AND CASE WHEN json_valid(value) THEN json_type(value, '$.home') = 'array' ELSE 0 END;
  `,
  // 55: the read-only copy of the church's Google calendar (calendar plan, Phase 0). calendar_sources holds ONE row (id 1) of
  // plain facts: its shown name, who sees it (admins, staff or leaders; staff by default), when it was last fetched and last fetched
  // well, a short error code (http_404, timeout, too_big, parse_failed ...), how many events the copy holds, the calendar's own time
  // zone name, and when an empty answer was held for an admin to confirm. The calendar's secret address is NOT here or anywhere in
  // the database: it lives only in the MB_CALENDAR_SOURCE_URL environment variable. calendar_source_events is the copy itself, one
  // row per event (a repeating event is one row, expanded when read). starts_at/ends_at are "YYYY-MM-DD" (all day, ends_at the day
  // after) or the wall-clock "YYYY-MM-DDTHH:MM:SS" in tzid; recurrence_id marks a changed copy of one date of a series. Private
  // events are stored as "Busy" with no place or description. Kept whole so a later "Bring these into the Hub" can import it.
  `
  CREATE TABLE calendar_sources (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL DEFAULT 'From Google',
    kind TEXT NOT NULL DEFAULT 'ics_url' CHECK (kind IN ('ics_url')),
    visible_to TEXT NOT NULL DEFAULT 'staff' CHECK (visible_to IN ('admins', 'staff', 'leaders')),
    last_fetch_at TEXT,                              -- ISO time of the last try, good or not
    last_ok_at TEXT,                                 -- ISO time of the last good copy
    error_code TEXT NOT NULL DEFAULT '',             -- '' when the last try was fine
    event_count INTEGER NOT NULL DEFAULT 0,
    tz TEXT NOT NULL DEFAULT '',                     -- the calendar's own time zone name, e.g. America/Chicago
    held_at TEXT,                                    -- an empty answer is being held for an admin to confirm
    row_errors TEXT NOT NULL DEFAULT '{}'            -- JSON {code: count} of events the last good copy couldn't read
  );
  INSERT INTO calendar_sources (id) VALUES (1);
  CREATE TABLE calendar_source_events (
    id INTEGER PRIMARY KEY,
    source_id INTEGER NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
    uid TEXT NOT NULL DEFAULT '',
    recurrence_id TEXT NOT NULL DEFAULT '',          -- '' for the event itself; else the date of the series it replaces
    title TEXT NOT NULL DEFAULT '',
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL DEFAULT '',
    all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
    tzid TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',            -- plain text, 2,000 characters at most
    rrule TEXT NOT NULL DEFAULT '',
    exdates TEXT NOT NULL DEFAULT '[]',              -- JSON list of skipped dates
    status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED', 'TENTATIVE', 'CANCELLED')),
    private INTEGER NOT NULL DEFAULT 0 CHECK (private IN (0, 1))
  );
  CREATE INDEX calendar_source_events_uid ON calendar_source_events (source_id, uid);
  `,
  // 56: the staff cards on the member app Home (Last Sunday, Bible studies, Life groups; staff and admins only, owner 2 Dec).
  // A church that already saved its Home layout gets each of them once, right after This week's services (or first, if
  // it has none), when it has no card of that kind and none already using the same id. Nobody else can see them.
  `
  UPDATE settings SET value = json_set(value, '$.home', json((
      SELECT json_group_array(json(v) ORDER BY k) FROM (
        SELECT '{"id":"lastsunday","type":"lastsunday","size":"F","style":"card"}' v,
               COALESCE((SELECT CAST(key AS REAL) FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'weekservices' LIMIT 1), -1.0) + 0.1 k
          WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'lastsunday' OR json_extract(value, '$.id') = 'lastsunday')
        UNION ALL SELECT '{"id":"biblestudies","type":"biblestudies","size":"F","style":"card"}',
               COALESCE((SELECT CAST(key AS REAL) FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'weekservices' LIMIT 1), -1.0) + 0.2
          WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'biblestudies' OR json_extract(value, '$.id') = 'biblestudies')
        UNION ALL SELECT '{"id":"lifegroups","type":"lifegroups","size":"F","style":"card"}',
               COALESCE((SELECT CAST(key AS REAL) FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'weekservices' LIMIT 1), -1.0) + 0.3
          WHERE NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.home') WHERE json_extract(value, '$.type') = 'lifegroups' OR json_extract(value, '$.id') = 'lifegroups')
        UNION ALL SELECT value, key FROM json_each(settings.value, '$.home')
      ))))
    WHERE key = 'app_config' AND CASE WHEN json_valid(value) THEN json_type(value, '$.home') = 'array' ELSE 0 END;
  `,
  // 57: the Hub's own calendar (calendar plan, V1 PR 1). Inserts and added columns only; nothing existing changes except the new
  // columns. `calendars` are the church's own named calendars (church events, members, one per team). `audience`: public = anyone
  // including signed out, members = any signed-in account that is not waiting, rules = only calendar_rules decide. calendar_rules say
  // who may see a calendar by role, team, team leaders, families of a team or campus. Events gain a home calendar, a status (live,
  // draft, suggested, declined, cancelled), private (busy or hidden), a kind, a repeat rule, notes (editors only) and a release batch;
  // event_calendars are the other calendars an event also shows on, event_people who may see a private event's details, and
  // event_exceptions change or skip one date of a repeating event. Releases (calendar_releases, calendar_release_teams, events.release_id)
  // are created here so the "not released yet" check exists from the start; their screens come in the next PR.
  // users.calendar_editor is the exclusive Calendar editor switch: only admins (and accounts a church-wide admin gave it) add and edit events.
  // events.published and events.visibility stay as honest legacy flags (set only for live, non-private, released events on a public or
  // members calendar), so a rollback to older code can never show a team-only, private or unreleased event.
  `
  CREATE TABLE calendar_releases (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    release_at TEXT NOT NULL,                        -- church-local "YYYY-MM-DDTHH:MM"
    released_at TEXT,                                -- ISO time it was released; NULL until then
    announce INTEGER NOT NULL DEFAULT 0 CHECK (announce IN (0, 1)),
    announce_title TEXT NOT NULL DEFAULT '',
    announce_body TEXT NOT NULL DEFAULT '',
    announcement_id INTEGER,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE calendar_release_teams (
    release_id INTEGER NOT NULL REFERENCES calendar_releases(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    PRIMARY KEY (release_id, team_id)
  );
  CREATE TABLE calendars (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    campus_id INTEGER REFERENCES campuses(id) ON DELETE SET NULL,   -- NULL = church-wide
    team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,         -- the team this is the calendar of
    kind TEXT NOT NULL DEFAULT 'events' CHECK (kind IN ('events', 'services', 'team', 'busy')),
    audience TEXT NOT NULL DEFAULT 'rules' CHECK (audience IN ('public', 'members', 'rules')),
    sensitive INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
    sort INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX calendars_team ON calendars (team_id) WHERE team_id IS NOT NULL;
  CREATE TABLE calendar_rules (
    calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('see', 'add')),
    subject TEXT NOT NULL CHECK (subject IN ('role', 'team', 'team_leaders', 'team_families', 'campus', 'level')),
    value TEXT NOT NULL,
    PRIMARY KEY (calendar_id, action, subject, value)
  );
  ALTER TABLE users ADD COLUMN calendar_editor INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE events ADD COLUMN calendar_id INTEGER REFERENCES calendars(id) ON DELETE SET NULL;
  ALTER TABLE events ADD COLUMN status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'draft', 'suggested', 'declined', 'cancelled'));
  ALTER TABLE events ADD COLUMN suggested_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE events ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN private TEXT NOT NULL DEFAULT '' CHECK (private IN ('', 'busy', 'hidden'));
  ALTER TABLE events ADD COLUMN kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'closure', 'away', 'rental'));
  ALTER TABLE events ADD COLUMN rrule TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN recur_until TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN copy_rule TEXT NOT NULL DEFAULT '' CHECK (copy_rule IN ('', 'weekday', 'date', 'easter'));
  ALTER TABLE events ADD COLUMN easter_offset INTEGER;
  ALTER TABLE events ADD COLUMN notes TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN source TEXT NOT NULL DEFAULT 'hub' CHECK (source IN ('hub', 'import', 'csv'));
  ALTER TABLE events ADD COLUMN import_uid TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE events ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN series_of INTEGER REFERENCES events(id) ON DELETE SET NULL;
  ALTER TABLE events ADD COLUMN release_id INTEGER REFERENCES calendar_releases(id) ON DELETE RESTRICT;
  CREATE INDEX events_calendar ON events (calendar_id);
  CREATE INDEX events_import_uid ON events (import_uid) WHERE import_uid != '';
  CREATE INDEX events_recur_until ON events (recur_until);
  CREATE INDEX events_release ON events (release_id) WHERE release_id IS NOT NULL;
  CREATE TABLE event_calendars (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, calendar_id)
  );
  CREATE INDEX event_calendars_calendar ON event_calendars (calendar_id);
  CREATE TABLE event_people (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, person_id)
  );
  CREATE INDEX event_people_person ON event_people (person_id);
  CREATE TABLE event_exceptions (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    on_date TEXT NOT NULL,                           -- the date of the occurrence this changes, YYYY-MM-DD
    skip INTEGER NOT NULL DEFAULT 0 CHECK (skip IN (0, 1)),
    cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
    starts_at TEXT,
    ends_at TEXT,
    title TEXT,
    location TEXT,
    PRIMARY KEY (event_id, on_date)
  );
  -- Starter calendars. Each existing event goes on the one that matches how it was shared before, so nothing becomes more visible.
  INSERT INTO calendars (name, kind, audience, sort) VALUES ('Church events', 'events', 'public', 10);
  INSERT INTO calendars (name, kind, audience, sort) VALUES ('Members', 'events', 'members', 20);
  INSERT INTO calendars (name, color, campus_id, team_id, kind, audience, sort)
    SELECT name, color, campus_id, id, 'team', 'rules', 100 FROM teams WHERE archived = 0;
  INSERT INTO calendar_rules (calendar_id, action, subject, value)
    SELECT c.id, 'see', 'team', CAST(c.team_id AS TEXT) FROM calendars c WHERE c.team_id IS NOT NULL;
  UPDATE events SET calendar_id = (SELECT id FROM calendars WHERE name = CASE visibility WHEN 'members' THEN 'Members' ELSE 'Church events' END AND kind = 'events' LIMIT 1),
    status = CASE WHEN published = 1 AND archived = 0 THEN 'live' ELSE 'draft' END,
    updated_at = created_at;
  `,
  // 58: release batches (calendar plan, section 4a). reminded_at is when the day-before reminder went to the planning group
  // (once per batch); the batch tables themselves came with 57.
  `ALTER TABLE calendar_releases ADD COLUMN reminded_at TEXT;`,
  // 59: two-step sign-in (an emailed code or authenticator codes) for admins and Finance holders. Additive only.
  // sessions.mfa_at is when that session passed the second step (NULL: not yet). user_mfa holds one row per person: the secret
  // encrypted with MB_MFA_KEY (never plain), the last time step used (so a code can't be replayed), and enabled_at, which stays
  // NULL while setup is waiting for the first code. Backup codes are stored only as hashes and each is used once.
  `
  ALTER TABLE sessions ADD COLUMN mfa_at TEXT;
  ALTER TABLE sessions ADD COLUMN via TEXT;                   -- how the first step was done ('google' for Google), so setup can say what suits
  CREATE TABLE user_mfa (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    method TEXT NOT NULL DEFAULT 'totp',   -- 'email' (a code emailed each sign-in) or 'totp' (an authenticator app)
    secret_enc TEXT,                       -- the app's secret, encrypted; NULL for the email method
    last_step INTEGER NOT NULL DEFAULT 0,
    enabled_at TEXT,
    pending_session TEXT,            -- hash of the session that started setup: a waiting secret is shown only to that session
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE user_mfa_backup (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX user_mfa_backup_user ON user_mfa_backup (user_id);
  -- Emailed second-step codes: stored salted and hashed, tied to the session that asked, good for 10 minutes, used once.
  CREATE TABLE mfa_email_codes (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX mfa_email_codes_user ON mfa_email_codes (user_id, id);
  `,
];

// The schema version a fully migrated database has (PRAGMA user_version).
export const SCHEMA_VERSION = MIGRATIONS.length;

export function openDb(file = process.env.MB_DB || 'data/meadowbrook.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  migrate(db);
  hashSessionTokens(db);
  ensureAccountLinkIndex(db, { log: true });
  return db;
}

// One person, one account. A unique index on users.person_id enforces it, but only when no person
// already has two accounts: creating it over duplicates would fail, and a migration that fails
// would stop the deploy. So this runs after the migrations, changes no data, and when it finds
// duplicates it skips the index and warns (Settings → Accounts shows the same list to admins).
// Safe to call repeatedly; docs/account-links.md explains how to resolve duplicates.
export function duplicateAccountLinks(db) {
  const people = db.prepare('SELECT person_id FROM users WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) > 1 ORDER BY person_id LIMIT 100').all();
  const accounts = db.prepare(`SELECT u.id, u.email, u.role, u.active, u.last_login, u.created_at FROM users u WHERE u.person_id = ? ORDER BY u.id`);
  const person = db.prepare('SELECT first_name, last_name FROM people WHERE id = ?');
  return people.map(({ person_id }) => {
    const p = person.get(person_id);
    return { person_id, name: p ? `${p.first_name} ${p.last_name}`.trim() : null, accounts: accounts.all(person_id) };
  });
}

export function ensureAccountLinkIndex(db, { log = false } = {}) {
  // Count and create under one write lock; never stops the server from starting.
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = linkIndexStep(db, log);
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  } catch (e) {
    console.warn(`One-account-per-person index not created this time (${e.code || e.message}). No data was changed.`);
    return { indexed: false, error: true };
  }
}

function linkIndexStep(db, log) {
  const dupes = db.prepare('SELECT COUNT(*) n FROM (SELECT 1 FROM users WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) > 1)').get().n;
  if (dupes) {
    if (log) {
      const ids = db.prepare('SELECT person_id FROM users WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) > 1 ORDER BY person_id LIMIT 50').all().map((r) => r.person_id);
      console.warn(`WARNING: ${dupes} ${dupes === 1 ? 'person has' : 'people have'} more than one account (person ids: ${ids.join(', ')}). `
        + 'The one-account-per-person rule is not enforced by the database until this is fixed. See Settings → Accounts and docs/account-links.md. No data was changed.');
    }
    return { indexed: false, duplicates: dupes };
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_person_unique ON users (person_id) WHERE person_id IS NOT NULL');
  return { indexed: true, duplicates: 0 };
}


// Sign-in tokens are stored as sha256 hex, so a copy of the database holds no usable cookie values.
export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

// Daily tidy-up: sessions past their end, sign-in codes more than a day old (they last 15 minutes), and
// notifications that were read more than 90 days ago (unread ones are never deleted).
// The newest code row always stays: ids aren't reused, and the sign-in cap compares code ids (capMarks in auth.js).
export function purgeStale(db, now = new Date(), { uploadDir } = {}) {
  const sessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString()).changes;
  const dayAgo = new Date(now.getTime() - 864e5).toISOString().slice(0, 19).replace('T', ' '); // the format datetime('now') stores
  const codes = db.prepare('DELETE FROM login_codes WHERE created_at < ? AND id < (SELECT MAX(id) FROM login_codes)').run(dayAgo).changes;
  db.prepare('DELETE FROM mfa_email_codes WHERE created_at < ?').run(new Date(now.getTime() - 864e5).toISOString());
  const ninetyAgo = new Date(now.getTime() - 90 * 864e5).toISOString().slice(0, 19).replace('T', ' ');
  db.prepare('DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?').run(ninetyAgo);
  // Chat files uploaded but never attached to a message (the person gave up) go after a day, with their files.
  let orphans = 0;
  const old = db.prepare('SELECT id, file FROM message_files WHERE message_id IS NULL AND created_at < ?').all(dayAgo);
  for (const f of old) {
    db.prepare('DELETE FROM message_files WHERE id = ?').run(f.id);
    if (uploadDir) { try { fs.rmSync(path.join(uploadDir, 'chat', path.basename(f.file)), { force: true }); } catch { /* already gone */ } }
    orphans++;
  }
  return { sessions, codes, orphans };
}

// One-off conversion for sessions made before tokens were hashed: any token that isn't a 64-char
// hex hash is replaced by its hash. Real tokens are 43-char base64url, so the shape can't be
// confused. Runs on every start, in one transaction, and does nothing once everything is hashed;
// it keeps people signed in, and leaves no plaintext fallback in the sign-in path.
// Converted sessions also end within a day, so a backup or copy made before this release (which
// still holds the raw tokens) stops being usable within 24 hours. BEGIN IMMEDIATE takes the write
// lock up front, so two servers starting at once can't trip each other. If it fails anyway, the
// server still starts: unconverted sessions simply don't match any more (those people sign in again).
export function hashSessionTokens(db, now = new Date()) {
  const cap = new Date(now.getTime() + 24 * 3600e3).toISOString();
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const upd = db.prepare('UPDATE sessions SET token = ?, expires_at = MIN(expires_at, ?) WHERE token = ?');
      for (const { token } of db.prepare('SELECT token FROM sessions').all()) {
        if (!/^[0-9a-f]{64}$/.test(token)) upd.run(hashToken(token), cap, token);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  } catch (e) {
    console.error(`Session conversion failed (${e.message}); people signed in before this release will need to sign in again.`);
  }
}
function migrate(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    tx(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

// Runs fn inside a transaction; rolls back if it throws.
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// The church's name: what it saved in Settings → Church, else the organisation name on its giving
// statements, else a neutral word. Nothing church-specific lives in code.
export function churchName(db) {
  const own = getSetting(db, 'church_name', '');
  if (typeof own === 'string' && own.trim()) return own.trim();
  const org = getSetting(db, 'statement_info', {})?.org;
  return (typeof org === 'string' && org.trim()) || 'Church';
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

// Builds "UPDATE table SET a = ?, b = ? WHERE id = ?" from whichever allowed fields are present.
export function updateFields(db, table, id, body, allowed) {
  const keys = allowed.filter((k) => body[k] !== undefined);
  if (!keys.length) return;
  const extra = ['people', 'households'].includes(table) ? ", updated_at = datetime('now')" : '';
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}${extra} WHERE id = ?`)
    .run(...keys.map((k) => normalize(body[k])), id);
}

export function normalize(v) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '') return v;
  return v ?? null;
}
