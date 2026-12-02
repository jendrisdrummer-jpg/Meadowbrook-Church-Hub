// The theme registry (website-designs plan, WD2): the designs a church can choose, as product data. Imported by the renderer, the
// server and the editor. Today only Classic exists; Harbor, Paper and the rest are added here one at a time (WD5 onward).
//
// CSS rules that keep layouts mixable across themes (owner decision, 2 Dec): a layout's CSS may only use the shared tokens (the
// `--c-*` colours of its section's scheme, `--f-*` type, `--space-*`, shape), never a colour, font or size of its own theme.
// Header, footer, the token block and the plain skin belong to `public/site/themes/<id>.css` (linked for the active theme only);
// each layout will live in `public/site/layouts/<theme>-<layout>.css` and be linked only when a page uses it (WD3).
import classic from './classic.js';

export const THEMES = Object.freeze({ classic });
export const THEME_ORDER = Object.freeze(['classic']);
export const DEFAULT_THEME = 'classic';

export const isTheme = (id) => typeof id === 'string' && Object.hasOwn(THEMES, id);
// An unknown id (a theme that was removed, or a hand-edited value) is Classic.
export const themeFor = (id) => THEMES[isTheme(id) ? id : DEFAULT_THEME];

const ID = /^[a-z][a-z0-9]{1,23}$/;
// The stylesheets a page needs for a theme and, later, for each layout it uses ("theme/layout"). Only registry ids ever reach a
// web address; anything else is dropped.
export const themeCssHref = (id) => `/site/themes/${themeFor(id).id}.css`;
export const layoutCssHref = (ref) => {
  const m = typeof ref === 'string' ? /^([a-z][a-z0-9]{1,23})\/([a-z][a-z0-9-]{1,31})$/.exec(ref) : null;
  return m && isTheme(m[1]) ? `/site/layouts/${m[1]}-${m[2]}.css` : null;
};
export const themeClass = (id) => `th-${themeFor(id).id}`;
export const stylesheetLinks = (id, layouts = []) => [themeCssHref(id), ...layouts.map(layoutCssHref).filter(Boolean)];
export { ID as THEME_ID_PATTERN };
