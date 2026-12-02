// Who may see the calendar, and who may change how it is set up. Phase 0 starts this small: it only decides about
// the read-only "From Google" copy. The calendar PRs that follow build the rest of the see-order on top of it, so every
// calendar route and search path asks here and nowhere else.
import { rank } from './auth.js';
import { sourceRow } from './calendar-source.js';

// Who can open the Google copy. Staff and up unless an admin chose otherwise.
export const VISIBLE_TO = ['admins', 'staff', 'leaders'];
const MIN_ROLE = { admins: 'admin', staff: 'staff', leaders: 'leader' };

export function googleVisibleTo(db) {
  const v = sourceRow(db)?.visible_to;
  return VISIBLE_TO.includes(v) ? v : 'staff';
}

// A person with no account, a waiting account (user.limited) and a volunteer never pass: they are below every level.
// Campus limits don't apply: Google events carry no campus, so a campus-limited staff member sees all of them.
export function canSeeGoogle(db, user) {
  if (!user || user.limited) return false;
  return rank(user.role) >= rank(MIN_ROLE[googleVisibleTo(db)]);
}

// Refresh now, confirm an empty answer, change who sees it: admins for now (the Calendar editor switch comes in PR 1).
// Changing who sees it, or confirming that an emptied calendar is real, covers every campus: church-wide admins only.
export const canRefreshGoogle = (user) => Boolean(user) && !user.limited && user.role === 'admin';
export const canConfigureGoogle = (user) => canRefreshGoogle(user) && !user.campusIds;
