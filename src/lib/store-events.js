// Sends phones straight to their own store, and counts taps on store links.
//
// Shared by the header (on every page) and the store badges. Both import it, and it runs once.

/** 'ios', 'android' or null for anything else. iPads that call themselves Macs count as null. */
export function phoneStore(userAgent) {
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  return null;
}

if (typeof document !== 'undefined') {
  // "Get the app" goes to the two badges on the home page. On a phone there is only one store that
  // fits, so the link goes there. The addresses are written into the header at build time and name
  // the page they are on, like the badges' own. The taps get their own event names, so they can be
  // told apart from badge taps. Until this shipped (December 2026) the same visitor went to the badges and
  // counted there, so compare the two added together with earlier weeks. Without JavaScript the link works as before.
  const button = document.querySelector('[data-get-app]');
  const store = phoneStore(navigator.userAgent);
  const url = store && button?.getAttribute(store === 'ios' ? 'data-app-store' : 'data-play');
  if (url) {
    for (const link of document.querySelectorAll('a[href="/#download"]')) {
      link.setAttribute('href', url);
      link.setAttribute('data-store-event', store === 'ios' ? 'get-app-appstore' : 'get-app-play');
    }
  }

  // Count taps on store links as GoatCounter events. This is the one number the page view count
  // cannot give us: whether the site actually sends anyone to a store. It records that a click
  // happened, nothing about who clicked. It delegates from the document because the badges render
  // more than once on a page.
  //
  // Everything is guarded: if count.js is blocked or still loading, the click proceeds untracked.
  // Navigation is never delayed or blocked on the beacon.
  document.addEventListener('click', (e) => {
    const link = e.target?.closest?.('[data-store-event]');
    if (!link) return;
    const gc = window.goatcounter;
    if (!gc?.count) return;
    gc.count({ path: link.getAttribute('data-store-event'), title: 'Store link click', event: true });
  });
}
