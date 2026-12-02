// Public demo only: the "all names and data are made up" bar, plus a "Switch role" menu so a visitor
// can hop between the demo accounts without going back to the sign-in page. The server adds this
// script to the pages when MB_PUBLIC_DEMO=1; on the live Hub nothing loads it. Switching uses the
// existing /auth/logout and /auth/demo (fixed keys only). Plain text only, nothing from the network
// is put into the page as markup.
(function () {
  if (document.querySelector('.demo-banner')) return;
  var bar = document.createElement('div');
  bar.className = 'demo-banner';
  bar.setAttribute('role', 'note');
  var tag = document.createElement('b');
  tag.textContent = 'Demo';
  var text = document.createElement('span');
  text.textContent = 'All names and data are made up. Changes reset every night.';
  bar.append(tag, text);
  document.body.prepend(bar);
  // The bar can wrap on a phone; the pages' sticky parts follow its real height.
  var fit = function () { document.documentElement.style.setProperty('--demo-bar', bar.offsetHeight + 'px'); };
  fit();
  addEventListener('resize', fit);
  if (window.ResizeObserver) new ResizeObserver(fit).observe(bar);

  // ---- Switch role (only when signed in as one of the demo accounts)
  var post = function (url, body) {
    return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); });
  };
  var inMemberApp = /^\/app(\/|$)/i.test(location.pathname);
  Promise.all([
    fetch('/api/me').then(function (r) { return r.ok ? r.json() : null; }),
    fetch('/auth/options').then(function (r) { return r.ok ? r.json() : null; }),
  ]).then(function (res) {
    var me = res[0], list = res[1] && res[1].demo;
    // Signed out (a visitor in the demo) still gets the menu, so they can pick a role again.
    if (!Array.isArray(list) || (me && !me.demo)) return;
    if (!me) me = { email: '' };
    var current = String(me.email || '').split('@')[0];
    var label = function (a) { return a.note ? a.label + ' (' + a.note + ')' : a.label; };
    var now = list.filter(function (a) { return a.key === current; })[0];
    var who = now ? now.label : 'a visitor';
    text.textContent = 'All names and data are made up. Changes reset every night. ';
    var here = document.createElement('span');
    here.className = 'demo-here';
    here.textContent = !now && !inMemberApp ? 'You’re not signed in.'
      : 'You’re exploring ' + (inMemberApp ? 'the member app as ' + (now ? now.label : 'a visitor') : 'as ' + who) + '.';
    text.append(here);

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'demo-switch';
    btn.textContent = 'Switch role';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'demo-switch-panel');
    var panel = document.createElement('div');
    panel.className = 'demo-panel';
    panel.id = 'demo-switch-panel';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Switch role');
    panel.hidden = true;
    var head = document.createElement('p');
    head.className = 'demo-panel-head';
    head.textContent = inMemberApp ? 'See the member app as' : 'Explore as a different role';
    var msg = document.createElement('p');
    msg.className = 'demo-panel-msg';
    msg.setAttribute('role', 'status');
    panel.append(head);
    // In the Hub each role opens the Hub; in the member app each role stays in the member app, so the app can be
    // seen as an admin, staff, a team leader or a volunteer. "Visitor" signs out and opens the app as a guest.
    // Moving between the Hub and the app keeps the current role (no new sign-in).
    var choices = list.map(function (a) { return { key: a.key, text: label(a), to: inMemberApp ? '/app/' : '/', on: a.key === current }; });
    if (inMemberApp) choices.push({ key: '', text: 'Visitor (not signed in)', to: '/app/', on: !now });
    // A waiting account is sent to the member app wherever it goes, so "Open the Hub as" would only bounce back.
    if (now && !(inMemberApp && now.key === 'waiting')) choices.push({ go: true, text: inMemberApp ? 'Open the Hub as ' + (now ? now.label : 'this role') : 'Open the member app as ' + (now ? now.label : 'this role'), to: inMemberApp ? '/' : '/app/' });
    var buttons = choices.map(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.text;
      if (c.on) { b.setAttribute('aria-current', 'true'); b.textContent += ' (you’re here)'; }
      b.addEventListener('click', function () {
        buttons.forEach(function (x) { x.disabled = true; });
        msg.textContent = 'Switching…';
        if (c.go) { location.href = c.to; return; }
        post('/auth/logout').then(function () { return c.key ? post('/auth/demo', { who: c.key }) : { ok: true }; }).then(function (r) {
          if (r.ok) { location.href = c.to; return; }
          buttons.forEach(function (x) { x.disabled = false; });
          msg.textContent = (r.data && r.data.error) || 'That didn’t work. Please try again.';
        }).catch(function () { buttons.forEach(function (x) { x.disabled = false; }); msg.textContent = 'That didn’t work. Please try again.'; });
      });
      panel.append(b);
      return b;
    });
    panel.append(msg);
    var close = function (back) { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (back) btn.focus(); };
    btn.addEventListener('click', function () {
      if (!panel.hidden) return close(true);
      panel.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      buttons[0].focus();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) close(true); });
    document.addEventListener('click', function (e) { if (!panel.hidden && !bar.contains(e.target)) close(false); });
    bar.append(btn, panel);
    fit();
  }).catch(function () { /* the plain bar is enough */ });
})();
