// Bible study sessions in the Hub: the "Log a session" form (quick on a phone), the list of recent sessions,
// the numbers card, and the teacher's own view of their studies. The server decides who may do what; this only
// hides what someone can't use.
import { get, post, patch, del, addDays as shift, html, mount, icon, dialog, formData, options, toast, fail, confirm, fmtDate, $ } from './lib.js';
import { state, can } from './app.js';
import { sparkline } from './attendance-chart.js';

const LESSON_MAX = 120;
const NOTE_MAX = 280;
const BACK_DAYS = 60;
export const isCoordinator = () => Boolean(state.me.studies) || can('staff');

// The church's own today (not the browser's), so "today" and the 60-day window match the server.
export const churchToday = () => { try { return new Date().toLocaleDateString('en-CA', { timeZone: state.campuses[0]?.timezone || undefined }); } catch { return new Date().toLocaleDateString('en-CA'); } };
const range = (a, b) => `${fmtDate(a, { month: 'short', day: 'numeric' })} to ${fmtDate(b, { month: 'short', day: 'numeric' })}`;

// The studies someone may log a session for, in one shape: a teacher's own, or every study for a coordinator.
export async function loggableStudies() {
  if (isCoordinator()) {
    const rows = (await get('/studies')).filter((s) => s.status !== 'finished');
    return rows.map((s) => ({ id: s.id, material: s.material_title || '', teachers: s.teachers.map((t) => ({ id: t.id, name: t.name })), students: s.students.map((t) => ({ id: t.id, name: t.name })) }));
  }
  const mine = await get('/me/studies');
  return mine.as_teacher.filter((s) => s.status !== 'finished').map((s) => ({ id: s.id, material: s.material_title || '', teachers: [], students: s.students.map((t) => ({ id: t.id, name: t.name })) }));
}
const label = (s) => `${s.students.map((p) => p.name).join(', ') || 'No students'}${s.material ? ` · ${s.material}` : ''}`;

// Log a session, or edit one (`session` given). Resolves true when saved.
export async function logSessionForm({ studies = null, studyId = null, session = null } = {}) {
  const list = studies || (session ? [] : await loggableStudies());
  let study = session ? await get(`/studies/${session.study_id}`) : list.find((s) => s.id === studyId) || (list.length === 1 ? list[0] : null);
  if (session) study = { id: study.id, material: study.material_title || '', teachers: study.teachers, students: study.students };
  if (!study && !list.length) { toast('You don’t have a Bible study to log yet.', 'bad'); return false; }
  const coordinator = isCoordinator();
  const t = churchToday();
  const picked = new Set(session ? session.students.map((p) => p.id) : []);
  let result = false;
  await dialog({
    title: session ? 'Edit this session' : 'Log a Bible study',
    submit: session ? 'Save' : 'Log it',
    body: html`<div class="form">
      ${session ? html`<div class="wide"><b>${label(study)}</b></div>` : (list.length === 1 ? html`<div class="wide"><b>${label(list[0])}</b></div>`
        : html`<label class="field wide">Which study?<select name="study_id" required>${options(list.map((s) => ({ value: s.id, label: label(s) })), study?.id ?? '', { blank: 'Choose…' })}</select></label>`)}
      <label class="field">Date<input type="date" name="held_on" required value="${session?.held_on || t}" min="${shift(t, -BACK_DAYS)}" max="${t}"></label>
      <label class="field" data-teacher-field hidden>Taught by<select name="teacher_id"></select></label>
      <label class="field wide">Lesson (optional)<input type="text" name="lesson" maxlength="${LESSON_MAX}" value="${session?.lesson || ''}" placeholder="Lesson 3, Who is God"></label>
      <fieldset class="field wide" data-students style="border:0;padding:0;margin:0"><legend>Who took part</legend><div data-student-list></div></fieldset>
      <label class="field wide">A short note (optional)<textarea name="note" rows="2" maxlength="${NOTE_MAX}" placeholder="Anything worth remembering">${session?.note || ''}</textarea>
        <small class="muted">Practical things only. The note isn’t posted in the chat.</small></label></div>`,
    onOpen: (d) => {
      const current = () => (session ? study : list.find((s) => s.id === Number(d.querySelector('[name=study_id]')?.value || study?.id)) || null);
      const draw = () => {
        const s = current();
        const box = $('[data-student-list]', d);
        const people = s ? [...s.students, ...(session ? session.students.filter((p) => !s.students.some((x) => x.id === p.id)) : [])] : [];
        mount(box, s ? people.map((p) => html`<label class="check"><input type="checkbox" name="s_${p.id}" ${(session ? picked.has(p.id) : true) ? 'checked' : ''}> ${p.name}</label>`) : html`<span class="muted small">Choose a study first.</span>`);
        // A coordinator says which teacher it was for when there is a choice; a teacher's own sessions are theirs.
        const tf = $('[data-teacher-field]', d);
        const many = coordinator && s && s.teachers.length > 1;
        tf.hidden = !many;
        if (many) mount($('select', tf), options(s.teachers.map((x) => ({ value: x.id, label: x.name })), session?.teacher?.id ?? ''));
      };
      draw();
      d.addEventListener('change', (e) => { if (e.target.name === 'study_id') draw(); });
    },
    onSubmit: async (f) => {
      const v = formData(f);
      const s = session ? study : list.find((x) => x.id === Number(v.study_id || study?.id));
      if (!s) throw new Error('Choose which study this was.');
      const ids = s.students.concat(session ? session.students : []).map((p) => p.id).filter((id, i, a) => a.indexOf(id) === i).filter((id) => v[`s_${id}`]);
      if (!ids.length) throw new Error('Choose at least one student.');
      const body = { held_on: v.held_on, lesson: v.lesson, note: v.note, student_ids: ids, ...(v.teacher_id ? { teacher_id: Number(v.teacher_id) } : {}) };
      if (session) { await patch(`/studies/sessions/${session.id}`, body); toast('Saved.'); } else {
        const r = await post(`/studies/${s.id}/sessions`, body);
        toast(r.posted ? 'Logged, and posted in the chat.' : 'Logged.');
      }
      result = true;
    },
  });
  return result;
}

// Recent sessions, newest first, each with Edit and Delete where the person may. `onChange` redraws the page.
export function sessionList(rows, { empty = 'No sessions logged yet.' } = {}) {
  if (!rows.length) return html`<div class="card empty">${empty}</div>`;
  return html`<div class="card table-scroll"><table class="list sess-table"><thead><tr><th scope="col">Date</th><th scope="col">Studied</th><th scope="col">Taught by</th><th scope="col"></th></tr></thead>
    <tbody>${rows.map((x) => html`<tr><td data-label="Date" style="white-space:nowrap">${fmtDate(x.held_on, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
      <td data-label="Studied"><b>${x.students.map((p) => p.name).join(', ') || '—'}</b>
        <div class="muted small">${[x.material_title, x.lesson].filter(Boolean).join(', ') || 'No material or lesson noted'}</div>
        ${x.note ? html`<div class="small wrap">${x.note}</div>` : ''}</td>
      <td data-label="Taught by">${x.teacher?.name || '—'}${x.logged_by && x.logged_by !== x.teacher?.name ? html`<div class="muted small">Logged by ${x.logged_by}</div>` : ''}</td>
      <td style="text-align:right;white-space:nowrap">${x.can_edit ? html`<button type="button" class="btn small ghost" data-edit-session="${x.id}">${icon('edit')} Edit</button>
        <button type="button" class="icon-btn danger tap" data-del-session="${x.id}" aria-label="Delete this session" title="Delete">${icon('trash')}</button>` : ''}</td></tr>`)}</tbody></table></div>`;
}

// Wires Edit and Delete inside `box`; `rows` is the list it was drawn from; `after` runs once something changed.
export function bindSessions(box, rows, after) {
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.editSession) { const x = rows.find((r) => r.id === Number(b.dataset.editSession)); if (x && await logSessionForm({ session: x })) after(); }
      if (b.dataset.delSession) {
        const x = rows.find((r) => r.id === Number(b.dataset.delSession));
        if (!(await confirm('Delete this session?', 'It comes out of the weekly numbers. A message already posted in the chat stays there.', 'Delete'))) return;
        await del(`/studies/sessions/${x.id}`);
        toast('Deleted.');
        after();
      }
    } catch (err) { fail(err); }
  });
}

// Last week is the headline: people don't always log straight away, so the latest complete week is the steadier number.
export function weekNumbers(d) {
  const counts = d.weeks.map((w) => w.count);
  return html`<div class="card sess-week">
    <div class="sess-big"><span class="muted small">Last week · ${range(d.last_week.start, d.last_week.end)}</span>
      <b>${d.last_week.count}</b><span class="muted small">${d.last_week.count === 1 ? 'study met' : 'studies met'}</span></div>
    <div class="sess-side"><div><b>${d.this_week.count}</b><span class="muted small"> so far this week</span></div>
      <div><b>${d.active_studies}</b><span class="muted small"> active ${d.active_studies === 1 ? 'study' : 'studies'}</span></div></div>
    <div class="sess-trend"><div class="att-spark-wrap">${sparkline(counts, `Studies per week over the last 12 weeks: ${counts.join(', ')}`)}</div>
      <span class="muted small">Last 12 weeks</span></div></div>`;
}

// The page for a teacher who isn't a coordinator: their studies, with one tap to log, and what they've logged.
export async function teacherView(el) {
  async function draw() {
    const [studies, rows] = await Promise.all([loggableStudies(), get('/studies/sessions?limit=30')]);
    mount(el, html`${studies.length ? html`<div class="grid two">${studies.map((s) => html`<div class="card"><b>${s.students.map((p) => p.name).join(', ')}</b>
        <div class="muted small" style="margin:4px 0 10px">${s.material || 'Material not chosen yet'}</div>
        <button type="button" class="btn primary" data-log="${s.id}">${icon('plus')} Log a session</button></div>`)}</div>`
      : html`<div class="card empty">You aren’t teaching a Bible study right now.</div>`}
      <h2 style="margin:22px 0 10px">Sessions you’ve logged</h2><div data-sessions>${sessionList(rows, { empty: 'Nothing logged yet. After you meet, tap “Log a session”.' })}</div>`);
    el.onclick = async (e) => {
      const b = e.target.closest('[data-log]');
      if (b) { try { if (await logSessionForm({ studies, studyId: Number(b.dataset.log) })) draw(); } catch (err) { fail(err); } }
    };
    bindSessions($('[data-sessions]', el), rows, draw);
  }
  await draw();
}
