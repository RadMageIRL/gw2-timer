// Starts the overlay page: nothing but the timers its address asks for. See streamer-core.js.
(function () {
  'use strict';

  if (window.Streamer && window.StreamerSource) { window.Streamer.boot(window.StreamerSource); return; }
  // Part of the page did not arrive, for example because OBS started before the network did. Ask again,
  // less and less often, and load the page anew only once this site answers.
  const again = (wait) => setTimeout(() => {
    const next = () => again(Math.min(wait * 2, 600000));
    fetch(location.href, { method: 'HEAD', cache: 'no-store', credentials: 'omit' }).then((r) => { if (r.ok) location.reload(); else next(); }, next);
  }, wait);
  again(10000);
})();
