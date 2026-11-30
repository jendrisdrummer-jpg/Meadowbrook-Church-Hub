// Public demo only: the "all names and data are made up" bar. The server adds this script to the
// pages when MB_PUBLIC_DEMO=1; on the live Hub nothing loads it. Plain text only, nothing from the
// network is put into the page.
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
})();
