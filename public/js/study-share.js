// "Share a summary" on the Bible studies page: pick a period, see the numbers, download the sheet as a CSV
// or post it in a chat (for example one for all team leads). The server decides who may; this only hides it.
import { get, post, html, mount, icon, dialog, options, toast, fail, fmtDate, $ } from './lib.js';
import { state, can } from './app.js';
import { churchToday } from './study-sessions.js';

// Same rule as changing the chat setting: the coordinator switch, or an admin who covers every campus.
export const canShare = () => Boolean(state.me.studies) || (can('admin') && !state.me.campusIds);

const PERIODS = [['last_week', 'Last week'], ['last_month', 'Last month'], ['custom', 'Choose dates']];
const back = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
const query = (q) => new URLSearchParams(q.period === 'custom' ? q : { period: q.period }).toString();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function shareSummary() {
  const settings = await get('/studies/settings');
  const chats = settings.chats.filter((c) => c.member); // only chats you belong to
  const t = churchToday();
  const q = { period: 'last_week', from: back(t, 6), to: t };
  let sheet = null;
  let busy = 0;

  async function load(d) {
    const mine = ++busy;
    const box = $('[data-sheet]', d);
    try {
      const s = await get(`/studies/sessions/sheet?${query(q)}`);
      if (mine !== busy) return;
      sheet = s;
    } catch (e) {
      if (mine !== busy) return;
      sheet = null;
      mount(box, html`<p class="alert" role="alert">${e.message}</p>`);
      draw(d);
      return;
    }
    draw(d);
  }
  function draw(d) {
    const box = $('[data-sheet]', d);
    const post_ = $('button[type=submit]', d);
    const dl = $('[data-download]', d);
    if (!sheet) { post_.disabled = true; dl.setAttribute('aria-disabled', 'true'); dl.removeAttribute('href'); return; }
    const tot = sheet.totals;
    const none = !tot.sessions;
    const tile = (n, label) => html`<div class="stat" style="padding:10px 12px"><b style="font-size:1.6rem">${n}</b><span>${label}</span></div>`;
    mount(box, html`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:0 0 10px">${tile(tot.sessions, tot.sessions === 1 ? 'Session' : 'Sessions')}${tile(tot.people, tot.people === 1 ? 'Person' : 'People')}${tile(tot.studies, tot.studies === 1 ? 'Study' : 'Studies')}</div>
      <p class="muted small" style="margin:0 0 8px">${sheet.label}. ${plural(tot.active_studies, 'study is', 'studies are')} active right now.</p>
      ${none ? html`<p class="muted">No sessions were logged in this period, so there’s nothing to share yet.</p>`
        : html`<ul style="list-style:none;margin:0;padding:0;max-height:200px;overflow:auto;border:1px solid var(--line);border-radius:12px">${sheet.sessions.slice(0, 50).map((x) => html`<li style="padding:8px 12px;border-bottom:1px solid var(--line)">
            <b>${fmtDate(x.held_on)}</b> <span class="muted small">taught by ${x.teacher || 'no one noted'}</span>
            <div class="small wrap">${x.students.join(', ') || '—'}</div>
            <div class="muted small wrap">${[x.material, x.lesson].filter(Boolean).join(', ')}</div></li>`)}</ul>
          ${sheet.sessions.length > 50 ? html`<p class="muted small">Showing the first 50. The sheet has all ${sheet.sessions.length}.</p>` : ''}
          ${sheet.truncated ? html`<p class="muted small">That’s a lot of sessions, so the sheet stops at the first ${sheet.sessions.length}. Try a shorter period.</p>` : ''}`}`);
    post_.disabled = none || !$('[name=chat_id]', d).value;
    dl.removeAttribute('aria-disabled');
    dl.href = `/api/studies/sessions/sheet.csv?${query(q)}`;
  }

  await dialog({
    title: 'Share a summary',
    submit: 'Post to chat',
    cancel: 'Close',
    wide: true,
    body: html`<div class="form">
      <p class="wide muted small" style="margin:0">A sheet of who met, with students’ names, the material and the lesson. Notes and contact details are never in it. Everyone in the chat you choose can open it, including people who join later, until you delete the message. Only post it where those people should see these names.</p>
      <label class="field">Period<select name="period">${options(PERIODS.map(([value, label]) => ({ value, label })), q.period)}</select></label>
      <div class="wide" data-custom hidden style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <label class="field">From<input type="date" name="from" value="${q.from}" max="${t}"></label>
        <label class="field">To<input type="date" name="to" value="${q.to}" max="${t}"></label>
        <small class="muted" style="grid-column:1/-1">Up to a year at a time.</small></div>
      <div class="wide" data-sheet aria-live="polite"><div class="muted">Loading…</div></div>
      <div class="wide"><a class="btn" data-download href="#" download>${icon('download')} Download CSV</a></div>
      <label class="field wide">Post it in<select name="chat_id">${options(chats.map((c) => ({ value: c.id, label: c.name })), '', { blank: 'Choose a chat…' })}</select>
        ${chats.length ? '' : html`<small class="muted">You don’t belong to any team or group chats yet. Download the sheet instead, or ask to be added to one.</small>`}</label>
    </div>`,
    onOpen: (d) => {
      const custom = $('[data-custom]', d);
      const sync = () => {
        q.period = $('[name=period]', d).value;
        q.from = $('[name=from]', d).value;
        q.to = $('[name=to]', d).value;
        custom.hidden = q.period !== 'custom';
        custom.style.display = custom.hidden ? 'none' : 'grid';
        if (q.period === 'custom' && (!q.from || !q.to)) return;
        load(d);
      };
      d.addEventListener('change', (e) => { if (e.target.name === 'chat_id') draw(d); else sync(); });
      $('[data-download]', d).addEventListener('click', (e) => { if (e.currentTarget.getAttribute('aria-disabled') === 'true') e.preventDefault(); });
      sync();
    },
    onSubmit: async (f) => {
      const chat = f.elements.chat_id.value;
      if (!chat) throw new Error('Choose a chat to post in.');
      const r = await post('/studies/sessions/share', { ...(q.period === 'custom' ? q : { period: q.period }), chat_id: Number(chat) });
      toast(r.file ? 'Posted in the chat, with the sheet attached.' : 'Posted in the chat. The sheet can’t be attached in the demo.');
    },
  });
}

export const shareButton = () => (canShare() ? html`<button class="btn" data-share>${icon('download')} Share a summary</button>` : '');
export function bindShare() {
  const b = document.querySelector('[data-share]');
  if (b) b.onclick = () => shareSummary().catch(fail);
}
