// Applies this device's light/dark choice and the church's brand colour before the page paints.
// The choice lives only on the device ('mb.themeChoice': light, dark or device); with none stored it is
// "device", which follows the phone's or computer's own setting (CSS media queries, so it updates live).
(function () {
  var KEY = 'mb.themeChoice';
  var root = document.documentElement;
  var OK = { light: 1, dark: 1, device: 1 };

  function get() {
    try {
      var v = localStorage.getItem(KEY);
      if (OK[v]) return v;
      // One-time carry-over from the old account-synced key, so a device looks the same after the change.
      var old = localStorage.getItem('mb.theme');
      if (OK[old]) { localStorage.setItem(KEY, old); localStorage.removeItem('mb.theme'); return old; }
    } catch (e) { /* storage blocked: fall through */ }
    return 'device';
  }
  function set(choice) {
    if (!OK[choice]) choice = 'device';
    root.dataset.theme = choice;
    try { localStorage.setItem(KEY, choice); } catch (e) { /* private window: applies to this page only */ }
    return choice;
  }

  root.dataset.theme = get();
  try {
    var accent = localStorage.getItem('mb.accent');
    if (/^#[0-9a-f]{6}$/i.test(accent || '')) root.style.setProperty('--accent', accent);
  } catch (e) { /* no cached colour */ }

  window.mbTheme = { get: get, set: set };
})();
