/* The entrance, in Telegram: once a day, never under reduce-motion or in a background tab.
 * (In Telegram every opening is a new session, so the dashboard's "once per session" would play it every time.)
 * tools/build-web.mjs checks that the dashboard's own intro still switches it on the same way. */
  try {
    var hkNow = new Date(), hkDay = hkNow.getFullYear() + '-' + (hkNow.getMonth() + 1) + '-' + hkNow.getDate(); // her local day
    if (!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) && !document.hidden && localStorage.getItem('hk_intro_day') !== hkDay) {
      localStorage.setItem('hk_intro_day', hkDay); document.documentElement.className = 'intro';
    }
  } catch (e) {}
