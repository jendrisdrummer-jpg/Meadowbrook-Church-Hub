// Migration 57 (the Hub's own calendar), and the later 58 and 59, undone, for tests that put a database back to an older version and let the later
// migrations run again. Used as a prefix: UNDO_57 + '; ' + the older undo script.
export const UNDO_57 = [
  'DROP TABLE mfa_email_codes', 'DROP TABLE user_mfa_backup', 'DROP TABLE user_mfa', 'ALTER TABLE sessions DROP COLUMN via', 'ALTER TABLE sessions DROP COLUMN mfa_at', // migration 59 (two-step sign-in), which sits on 58
  'ALTER TABLE calendar_releases DROP COLUMN reminded_at', // migration 58, which sits on 57
  'DROP INDEX events_calendar', 'DROP INDEX events_import_uid', 'DROP INDEX events_recur_until', 'DROP INDEX events_release',
  ...['release_id', 'series_of', 'updated_at', 'seq', 'import_uid', 'source', 'notes', 'easter_offset', 'copy_rule', 'recur_until', 'rrule', 'kind', 'private',
    'review_note', 'suggested_by', 'status', 'calendar_id'].map((c) => `ALTER TABLE events DROP COLUMN ${c}`),
  'DROP TABLE event_exceptions', 'DROP TABLE event_people', 'DROP TABLE event_calendars', 'ALTER TABLE users DROP COLUMN calendar_editor',
  'DROP TABLE calendar_rules', 'DROP TABLE calendars', 'DROP TABLE calendar_release_teams', 'DROP TABLE calendar_releases',
].join('; ');
