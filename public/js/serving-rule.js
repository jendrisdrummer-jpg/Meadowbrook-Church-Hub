// Serving rules on screen: the one-line summary and the editor, shared by a person's page in the hub
// (a leader or staff member setting it for someone) and the member app (a volunteer setting their own,
// inside the team's own detail). The words come from serving-words.js, the same file the server uses,
// so the preview says exactly what will be saved.
import { put, del, html, dialog, toast, fail, today, fmtUtcDate, clearFieldErrors, fieldError } from './lib.js';
import { summary, ORDINALS } from './serving-words.js';

// "Any week" or "3rd Sundays only · at most 2 a month". The server sends `summary` with each rule;
// a team with no rule reads as any week.
export const ruleText = (rule) => (rule && rule.restrictive ? rule.summary : 'Any week');

// "Set by Jo, 3 Dec" under a rule someone changed. Quiet: only when we know who.
export const setBy = (rule) => (rule && rule.updated_by_name ? `Set by ${rule.updated_by_name}, ${fmtUtcDate(rule.updated_at, { month: 'short', day: 'numeric' })}` : '');

// The editor. `who` is a first name for a leader or staff member, or null when people are setting their own
// ("you"). `team` carries { id, name, day, service_types }. Resolves to true once something was saved or removed.
// `others` (member app only): the person's other teams that let them set a rule, offered as "use this for them too".
export async function editRule({ personId, team, rule, who = null, others = [] }) {
  const you = who == null;
  const types = team.service_types || [];
  const multiCampus = new Set(types.map((t) => t.campus_id)).size > 1; // a church-wide team: say which campus each service is at
  const mode = rule?.weeks?.length ? 'weeks' : rule?.every_other_from ? 'alt' : 'any';
  const weeks = new Set(rule?.weeks || []);
  const read = (f) => {
    const how = f.querySelector('[name=how]:checked')?.value || 'any';
    return {
      weeks: how === 'weeks' ? [...f.querySelectorAll('[name=week]:checked')].map((c) => Number(c.value)) : [],
      every_other_from: how === 'alt' ? f.querySelector('[name=from]').value : null,
      max_per_month: f.querySelector('[name=max]').value ? Number(f.querySelector('[name=max]').value) : null,
      service_type_ids: [...f.querySelectorAll('[name=svc]:checked')].map((c) => Number(c.value)),
      note: f.querySelector('[name=note]').value.trim(),
    };
  };
  const preview = (f) => {
    const v = read(f);
    const names = v.service_type_ids.map((id) => types.find((t) => t.id === id)?.name).filter(Boolean);
    const words = summary(v, { day: team.day, typeNames: names });
    return `${you ? 'You’ll' : `${who} will`} be suggested for: ${words === 'Any week' ? 'any week' : words.charAt(0).toLowerCase() + words.slice(1)}.`;
  };
  let removed = false;
  const saved = await dialog({
    title: you ? `When I can serve · ${team.name}` : `Serving pattern · ${team.name}`, submit: 'Save',
    body: html`<div class="form rule-form">
      <fieldset class="field wide rule-how"><legend>${you ? `How often can you serve with ${team.name}?` : `How often does ${who} serve with ${team.name}?`}</legend>
        <label class="check rule-opt"><input type="radio" name="how" value="any" ${mode === 'any' ? 'checked' : ''}> Any week</label>
        <label class="check rule-opt"><input type="radio" name="how" value="weeks" ${mode === 'weeks' ? 'checked' : ''}> Certain weeks of the month</label>
        <div class="rule-weeks" data-weeks role="group" aria-label="Which weeks of the month">${[1, 2, 3, 4, 5].map((n) => html`<label class="check rule-week"><input type="checkbox" name="week" value="${n}" ${weeks.has(n) ? 'checked' : ''}> ${ORDINALS[n]}${team.day ? ` ${team.day}` : ''}</label>`)}</div>
        <label class="check rule-opt"><input type="radio" name="how" value="alt" ${mode === 'alt' ? 'checked' : ''}> Every other week</label>
        <label class="field rule-from" data-from>Starting the week of<input type="date" name="from" value="${rule?.every_other_from || today()}"></label>
      </fieldset>
      <label class="field">${you ? 'Serve no more than' : 'At most'}
        <select name="max"><option value="">No limit</option>${[1, 2, 3, 4, 5].map((n) => html`<option value="${n}" ${rule?.max_per_month === n ? 'selected' : ''}>${n} ${n === 1 ? 'time' : 'times'} a month</option>`)}</select></label>
      ${types.length > 1 ? html`<fieldset class="field wide rule-how"><legend>Only these services <span class="muted small">(leave all unticked for any)</span></legend>
        ${types.map((t) => html`<label class="check rule-opt"><input type="checkbox" name="svc" value="${t.id}" ${rule?.service_type_ids?.includes(t.id) ? 'checked' : ''}> ${t.name}${multiCampus && t.campus ? html` <span class="muted small">· ${t.campus}</span>` : ''}</label>`)}</fieldset>` : ''}
      <label class="field wide">Note (optional)<input type="text" name="note" maxlength="120" value="${rule?.note || ''}" placeholder="Back in the spring"><span class="muted small">${you ? 'Your team leaders will see this.' : 'Only the team’s leaders and staff see this.'}</span></label>
      <p class="rule-preview wide" data-preview aria-live="polite"></p>
      ${others.length ? html`<label class="check wide"><input type="checkbox" name="copy"> Use the same for ${others.map((t) => t.name).join(', ')}</label>` : ''}
      ${rule ? html`<button type="button" class="btn wide" data-remove>${you ? 'Go back to any week' : 'Remove this pattern'}</button>` : ''}
    </div>`,
    onOpen: (d, close) => {
      const f = d.querySelector('form');
      const show = () => {
        const how = f.querySelector('[name=how]:checked').value;
        d.querySelector('[data-weeks]').classList.toggle('hidden', how !== 'weeks');
        d.querySelector('[data-from]').classList.toggle('hidden', how !== 'alt');
        d.querySelector('[data-preview]').textContent = preview(f);
      };
      f.addEventListener('input', show);
      f.addEventListener('change', show);
      show();
      d.querySelector('[data-remove]')?.addEventListener('click', async () => {
        try {
          await del(`/people/${personId}/teams/${team.id}/rule`);
          removed = true;
          close(true);
        } catch (e) { fail(e); }
      });
    },
    onSubmit: async (f) => {
      clearFieldErrors(f);
      const v = read(f);
      const how = f.querySelector('[name=how]:checked').value;
      if (how === 'weeks' && !v.weeks.length) { fieldError(f.querySelector('[name=week]'), 'Pick at least one week.'); return false; }
      if (how === 'alt' && !v.every_other_from) { fieldError(f.querySelector('[name=from]'), 'Pick the date it starts from.'); return false; }
      await put(`/people/${personId}/teams/${team.id}/rule`, v);
      if (f.querySelector('[name=copy]')?.checked) {
        // Other teams have their own services, so only the weeks, limit and note carry across.
        const { service_type_ids: _s, ...rest } = v;
        for (const t of others) await put(`/people/${personId}/teams/${t.id}/rule`, { ...rest, service_type_ids: [] });
      }
      return true;
    },
  });
  if (saved) toast(removed ? 'Back to any week.' : 'Saved.');
  return Boolean(saved);
}

