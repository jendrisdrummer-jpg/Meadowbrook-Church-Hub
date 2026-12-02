// Website: the church's own website space (R1). Under #/website/... the Hub sidebar is replaced by the Website menu
// (see website/space.js and app.js). This file picks the screen: Overview, Pages, Theme, Images and Settings (R1 to R8), and a
// kind note for an address that doesn't exist. The page editor (#/website/edit/<id>) takes the whole screen.
import { html, mount } from '../lib.js';
import { setTitle, go } from '../app.js';
import { frame, normalise } from '../website/space.js';

export default async function website(el, a, b) {
  // Old bookmarks: #/website/12 opened the editor.
  if (/^\d+$/.test(a || '')) return go(`/website/edit/${a}`);
  if (a === 'edit') return (await import('../website/editor.js')).default(el, Number(b));
  const path = normalise(['/website', a, b].filter(Boolean).join('/'));
  const body = frame(el, path);
  if (path === '/website') {
    setTitle('Website: Overview');
    return (await import('../website/overview.js')).default(body);
  }
  if (path === '/website/pages') return (await import('../website/pages.js')).default(body);
  if (path === '/website/settings/general' || path === '/website/settings/seo') { setTitle(`Website: Settings: ${path.endsWith('seo') ? 'SEO' : 'General'}`); return (await import('../website/site-settings.js')).default(body, path.endsWith('seo') ? 'seo' : 'general'); }
  if (path === '/website/images') { setTitle('Website: Images'); return (await import('../website/images.js')).default(body); }
  if (path === '/website/theme') { setTitle('Website: Theme'); return (await import('../website/theme.js')).default(body); }
  setTitle('Website');
  mount(body, html`<div class="empty">That part of the website doesn’t exist.</div>`);
}
