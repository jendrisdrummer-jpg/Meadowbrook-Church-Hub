// Small groups (the church may call them Life groups or the like): staff and the small groups team see
// every group at their campuses and make new ones; everyone else sees the groups they're in.
import { get, post, html, mount, icon, dialog, formData, options, toast, displayName, lowerLabel } from '../lib.js';
import { state, setTitle, go, campusName, visibleCampuses, groupWords } from '../app.js';

export default async function groups(el) {
  const { one, many } = groupWords();
  const showArchived = location.hash.includes('archived=1');
  const d = await get(`/groups${showArchived ? '?archived=1' : ''}`);
  const staff = d.can_create; // staff, admins, or the small groups team: the server decides
  if (!el.isConnected) return;
  setTitle(many, staff ? html`<button class="btn primary" data-add>${icon('plus')} New ${lowerLabel(one)}</button>` : '');
  const types = state.settings.group_types || [];
  const intro = state.settings.group_intro;
  let pick = ''; // the type filter; blank is All
  const draw = () => {
    const list = d.groups.filter((g) => (!state.campusId || g.campus_id == null || g.campus_id === state.campusId) && (!pick || g.group_type === pick));
    mount(el, html`${intro ? html`<p class="group-intro" style="margin:0 0 14px;max-width:70ch;white-space:pre-line">${intro}</p>` : ''}
      ${staff ? html`<div class="row" style="margin-bottom:12px"><a class="btn small ${showArchived ? 'ghost' : ''}" href="#/groups">Active</a>
        <a class="btn small ${showArchived ? '' : 'ghost'}" href="#/groups?archived=1">Archived</a></div>` : ''}
      ${types.length ? html`<div class="row" style="margin-bottom:12px;flex-wrap:wrap" role="group" aria-label="Filter by type">
        ${['', ...types].map((t) => html`<button type="button" class="btn small ${pick === t ? '' : 'ghost'}" data-type="${t}" aria-pressed="${pick === t}">${t || 'All'}</button>`)}</div>` : ''}
      ${list.length ? html`<div class="grid three">${list.map((g) => html`<a class="card" href="#/groups/${g.id}" style="color:inherit;text-decoration:none">
        <h2>${g.name}</h2>
        ${g.group_type ? html`<div style="margin:0 0 6px"><span class="pill">${g.group_type}</span></div>` : ''}
        <div class="muted small">${g.campus_id ? campusName(g.campus_id) : 'All campuses'} · ${g.members} ${g.members === 1 ? 'person' : 'people'}</div>
        ${g.description ? html`<p class="small" style="margin:8px 0 0">${g.description}</p>` : ''}
        ${g.leaders.length ? html`<div class="row small" style="margin-top:10px">${g.leaders.map((l) => html`<span class="pill info">${displayName(l)}</span>`)}</div>` : ''}
      </a>`)}</div>`
        : html`<div class="card empty">${showArchived ? `No archived ${lowerLabel(many)}.` : pick ? `No ${lowerLabel(many)} of this type yet.` : staff
          ? `No ${lowerLabel(many)} yet. ${many} are for connecting with others in smaller groups. Each one gets its own chat.`
          : `You’re not in a ${lowerLabel(one)} yet. When someone adds you to one, it will show up here.`}</div>`}`);
    el.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => { pick = b.dataset.type; draw(); }));
  };
  draw();

  document.querySelector('[data-add]')?.addEventListener('click', async () => {
    let created;
    await dialog({
      title: `New ${lowerLabel(one)}`,
      body: html`<div class="form">
        <label class="field wide">${one} name<input type="text" name="name" required maxlength="80" placeholder="Tuesday Bible study"></label>
        ${types.length ? html`<label class="field wide">Type<select name="group_type">${options(types.map((t) => ({ value: t, label: t })), '', { blank: 'No type' })}</select></label>` : ''}
        <label class="field wide">Campus<select name="campus_id">${options(visibleCampuses().map((c) => ({ value: c.id, label: c.name })), state.campusId, state.me.campusIds && !state.me.lifeGroups ? {} : { blank: 'All campuses (church-wide)' })}</select></label>
        <label class="field wide">About<textarea name="description" placeholder="When and where it meets, who it’s for"></textarea></label>
      </div>`,
      onSubmit: async (f) => { created = await post('/groups', formData(f)); },
    });
    if (created) { toast(`${one} created. Add a leader and members next.`); go(`/groups/${created.id}`); }
  });
}
