// Browser checks for Streamer Mode (v0.5.1): the dialog that makes an overlay's address, and the overlay page that OBS
// shows. Run by tests/smoke.mjs, in the same Chrome, with its helpers. The page's own schedule code says what each
// moment should show. This is Chrome, not OBS: a run in real OBS is done by hand and noted in the release's report.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { previewCheck } from './streamer-preview.mjs';

const require = createRequire(import.meta.url);

/** The pixels of a PNG as Chrome writes it (8 bits, RGB or RGBA, not interlaced): at(x, y) gives [r, g, b, a]. */
export function readPng(buf) {
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20), bpp = { 2: 3, 6: 4 }[buf[25]];
  assert.ok(buf[24] === 8 && bpp && buf[28] === 0, 'a plain PNG');
  const parts = [];
  for (let p = 8; p < buf.length;) { const n = buf.readUInt32BE(p); if (buf.toString('latin1', p + 4, p + 8) === 'IDAT') parts.push(buf.subarray(p + 8, p + 8 + n)); p += n + 12; }
  const raw = inflateSync(Buffer.concat(parts)), line = width * bpp, px = Buffer.alloc(line * height);
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (line + 1)];
    for (let i = 0; i < line; i++) {
      const a = i >= bpp ? px[y * line + i - bpp] : 0, b = y ? px[(y - 1) * line + i] : 0, c = i >= bpp && y ? px[(y - 1) * line + i - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[y * line + i] = (raw[y * (line + 1) + 1 + i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][kind]) & 255;
    }
  }
  return { width, height, at: (x, y) => { const i = y * line + x * bpp; return [px[i], px[i + 1], px[i + 2], bpp === 4 ? px[i + 3] : 255]; } };
}

export function streamerChecks(h) {
  const { check, open, click, text, settle, sleep, utc, unexpected, lowContrast, BASE, DIR, SHOTS, skew, LONG } = h;
  const DATA = require(join(DIR, 'events-data.js')), S = require(join(DIR, 'js', 'schedule.js'));
  const Source = require(join(DIR, 'js', 'streamer-source.js'));
  const key = (page, k) => h.key(page, k, k, { Escape: 27, Tab: 9, Enter: 13 }[k]);
  const MIN = 60000, AT = utc('2026-10-25T23:50:00Z');
  const OWN = ['js/streamer-core.js', 'js/streamer-source.js', 'js/streamer-dialog.js'];
  const DLG = 'dialog.sm-dialog';
  const isOpen = `Boolean(document.querySelector('${DLG}') && document.querySelector('${DLG}').open)`;
  /** Opens the dialog from a button and waits until its preview has rows. */
  async function openDialog(page, from = '.topbar [data-streamer]') {
    await page.eval(`(() => { const b = document.querySelector(${JSON.stringify(from)}); b.focus({ preventScroll: true }); b.click(); return 1; })()`);
    await page.waitFor(`${isOpen} && document.querySelector('.sm-host').shadowRoot.querySelectorAll('.st-row').length > 0`);
  }
  const READ = (root) => `[...${root}.querySelectorAll('.st-row')].map((r) => { const t = (c) => { const n = r.querySelector(c); return n && n.style.display !== 'none' ? n.textContent : ''; };
    return { id: r.dataset.id, state: r.dataset.state, name: t('.st-name'), tag: t('.st-tag'), detail: t('.st-detail'), word: t('.st-word'), count: t('.st-count') }; })`;
  const preview = (page) => page.eval(READ("document.querySelector('.sm-host').shadowRoot"));
  const drawn = (page) => page.eval(READ('document'));
  const address = (page) => page.eval("document.querySelector('.sm-dialog input[aria-label=\"Overlay address\"]').value");
  const button = (page, label) => page.eval(`(() => { const b = [...document.querySelectorAll('.sm-dialog button')].find((x) => x.textContent === ${JSON.stringify(label)}); b.focus(); b.click(); return 1; })()`);
  const secs = (t) => { const d = /^(\d+)d (\d+)h$/.exec(t); return d ? d[1] * 86400 + d[2] * 3600 : t.split(':').reduce((a, x) => a * 60 + Number(x), 0); };
  /** What the schedule says a list shows at a moment: [name, state, the moment counted to]. */
  const expected = (kind, now, n, running = true) => { const es = DATA.events.filter((e) => !kind || e.kind === kind);
    return [...(running ? S.happening(es, now) : []), ...S.upcoming(es, now, 360 * MIN)].slice(0, n).map((w) => [w.event.name, w.start <= now ? 'on' : 'next', w.start <= now ? w.end : w.start]); };
  /** The rows agree with the schedule: names and states exactly, countdowns within the two seconds a reading takes. */
  function agree(rows, want, now, why) {
    assert.deepEqual(rows.map((r) => [r.name, r.state]), want.map((w) => w.slice(0, 2)), why);
    rows.forEach((r, i) => { const left = (want[i][2] - now) / 1000; assert.ok(Math.abs(secs(r.count) - left) <= (left > 86400 ? 3600 : 2), `${why}: ${r.name} ${r.count}, ${left} s left`); });
  }
  const overlay = (q, o = {}) => open({ at: AT, url: `${BASE}overlay.html${q}`, wait: false, width: 420, height: 400, ...o });
  const ready = (page) => page.waitFor("document.querySelector('.st-ov') !== null");

  check('Streamer Mode: nothing of it loads until it is opened; the header and the footer open it over the page; its files come once, from this site; nothing is saved and the address stays', async () => {
    const page = await open({ at: AT });
    try {
      await sleep(600);
      assert.deepEqual(page.requests.filter((u) => /streamer|overlay/.test(u)), [], 'the first load asks for none of it');
      const before = await page.eval("JSON.stringify({ stored: { ...localStorage }, hash: location.href })"), asked = page.requests.length;
      await openDialog(page);
      const own = page.requests.slice(asked).map((u) => u.replace(BASE, '').replace(/\?.*$/, ''));
      assert.deepEqual(own.filter((u) => u !== ''), OWN, 'its three files, in order');
      assert.equal(await text(page, `${DLG} h2`), 'Streamer Mode');
      await button(page, 'Close'); await settle();
      const again = page.requests.length;
      await page.eval("window.scrollTo(0, document.documentElement.scrollHeight)"); await settle();
      await openDialog(page, '.site-footer [data-streamer]');
      assert.deepEqual(page.requests.slice(again).filter((u) => /streamer/.test(u)), [], 'the second time it is there already');
      await button(page, 'Close'); await settle();
      assert.equal(await page.eval("document.querySelectorAll('dialog.sm-dialog').length"), 1, 'one dialog, used again');
      assert.equal(await page.eval("JSON.stringify({ stored: { ...localStorage }, hash: location.href })"), before);
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode: Escape, Close and a click beside it close it; focus goes back to its button, the page has not scrolled or moved, and the timers went on', async () => {
    const page = await open({ at: AT });
    try {
      const place = () => page.eval("({ y: Math.round(scrollY), w: document.querySelector('main').getBoundingClientRect().width, x: document.querySelector('main').getBoundingClientRect().left })");
      for (const [from, scroll] of [['.topbar [data-streamer]', 0], ['.site-footer [data-streamer]', 1e6]]) {
        for (const how of ['Escape', 'Close', 'beside']) {
          await page.eval(`window.scrollTo(0, ${scroll})`); await settle();
          const was = await place(), left = await text(page, '#next-list .row .in');
          await openDialog(page, from);
          assert.deepEqual(await place(), was, `${how}: nothing behind it moved`);
          assert.equal(await page.eval(`document.querySelector('${DLG}').contains(document.activeElement)`), true, 'focus is in the dialog');
          await sleep(1200);
          assert.notEqual(await text(page, '#next-list .row .in'), left, 'the countdowns behind it go on');
          if (how === 'Escape') await key(page, 'Escape');
          else if (how === 'Close') await button(page, 'Close');
          else for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: 4, y: 450, button: 'left', clickCount: 1 });
          await page.waitFor(`!(${isOpen})`, 2000); await settle();
          assert.equal(await page.eval(`document.activeElement === document.querySelector(${JSON.stringify(from)})`), true, `${how}: focus is back on the button`);
          assert.deepEqual(await place(), was, `${how}: where it was`);
        }
      }
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode: by keyboard: Enter opens it, Tab goes round inside it both ways, every control has a name, and the order of timers can be changed without losing focus', async () => {
    const page = await open({ at: AT });
    try {
      await page.eval("document.querySelector('.topbar [data-streamer]').focus()");
      await key(page, 'Enter');
      await page.waitFor(`${isOpen} && document.querySelector('.sm-host').shadowRoot.querySelectorAll('.st-row').length > 0`);
      const stops = [], where = "(() => { const a = document.activeElement; return [Boolean(a.closest('.sm-dialog')), a.getAttribute('aria-label') || a.textContent || (a.labels && a.labels[0] && a.labels[0].textContent) || '', a.outerHTML.slice(0, 120)]; })()";
      for (let i = 0; i < 70; i++) { await key(page, 'Tab'); const [inside, name, what] = await page.eval(where); assert.ok(inside, `stop ${i} is outside the dialog`); assert.ok(name.trim(), `stop ${i} has no name: ${what}`); stops.push(name); }
      assert.ok(stops.lastIndexOf('Close') > stops.indexOf('Close'), 'Tab comes round again');
      const names = await page.eval(`[...document.querySelectorAll('${DLG} button, ${DLG} input, ${DLG} select, ${DLG} a[href]')].filter((n) => !(n.getAttribute('aria-label') || n.textContent.trim() || (n.labels && n.labels.length && n.labels[0].textContent.trim()))).length`);
      assert.equal(names, 0, 'controls without a name');
      const order = () => page.eval(`[...document.querySelectorAll('${DLG} .sm-order li > span')].map((x) => x.textContent)`);
      const was = await order();
      assert.equal(was.length, 2);
      await page.eval(`document.querySelector('${DLG} .sm-order button[aria-label^="Move down"]').focus()`);
      await key(page, 'Enter');
      assert.deepEqual(await order(), [...was].reverse());
      assert.match(await page.eval('document.activeElement.getAttribute("aria-label")'), /^Move (up|down) /, 'focus stays on the same timer');
      assert.match(await address(page), /events=next-meta,all-world-boss&/);
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode: the preview says what the page says: the running and coming events in the page\'s order, with its marks for uncertain times', async () => {
    const page = await open({ at: AT });
    try {
      await openDialog(page);
      let now = await page.eval('Date.now()');
      agree(await preview(page), [...expected('world-boss', now, 3), ...expected('meta', now, 3, false)], now, 'the default timers');
      // Against the page itself: its own first rows and cards, not only the same code.
      const shown = await page.eval("({ cards: [...document.querySelectorAll('#now-list .event')].map((c) => c.dataset.id), rows: [...document.querySelectorAll('#next-list .row')].map((r) => [r.dataset.id, Number(r.dataset.start)]) })");
      const name = (id) => DATA.events.find((e) => e.id === id).name, kind = (id) => DATA.events.find((e) => e.id === id).kind;
      const rows = await preview(page), bosses = rows.filter((r) => r.id === 'all-world-boss'), metas = rows.filter((r) => r.id === 'next-meta');
      assert.deepEqual(bosses.filter((r) => r.state === 'on').map((r) => r.name), shown.cards.filter((id) => kind(id) === 'world-boss').map(name).slice(0, 3), 'the cards');
      assert.deepEqual(metas.map((r) => r.name), shown.rows.filter(([id]) => kind(id) === 'meta').map(([id]) => name(id)).slice(0, 3), 'the coming list');
      // The four uncertain events, chosen one by one.
      const unsure = DATA.events.filter((e) => e.status !== 'documented').map((e) => e.id);
      await page.eval(`(() => { for (const d of document.querySelectorAll('${DLG} details.sm-group')) d.open = true; return 1; })()`); await settle();
      await page.eval(`(() => { for (const b of document.querySelectorAll('${DLG} .sm-items input:checked')) b.click(); for (const id of ${JSON.stringify(unsure)}) document.querySelector('${DLG} .sm-items input[value="' + id + '"]').click(); return 1; })()`); await settle();
      const marked = await preview(page);
      assert.deepEqual(marked.map((r) => [r.id, r.tag]), unsure.map((id) => [id, 'Unverified']));
      for (const layout of ['compact', 'horizontal', 'vertical']) {
        await page.eval(`(() => { const s = [...document.querySelectorAll('${DLG} select')].find((x) => x.closest('label') && /^Layout/.test(x.closest('label').textContent)); s.value = '${layout}'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`); await settle();
        assert.deepEqual((await preview(page)).map((r) => r.tag), unsure.map(() => 'Unverified'), layout);
      }
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode: Copy gives the address shown, and the overlay opened at it is the preview: the same rows at the size it recommends, nothing cut off', async () => {
    const page = await open({ at: AT });
    let over = null;
    try {
      await openDialog(page);
      await page.eval(`(() => { for (const d of document.querySelectorAll('${DLG} details.sm-group')) d.open = true; return 1; })()`); await settle();
      await page.eval(`(() => { for (const id of ['shackles-of-the-ancients', 'weekly-reset', 'tyria-time']) document.querySelector('${DLG} .sm-items input[value="' + id + '"]').click(); return 1; })()`);
      await sleep(400);
      await button(page, 'Copy OBS URL'); await settle();
      const url = await address(page), rows = await preview(page);
      assert.equal(await page.eval('navigator.clipboard.readText()'), url);
      assert.equal(url, `${BASE}overlay.html?v=1&events=all-world-boss,next-meta,shackles-of-the-ancients,weekly-reset,tyria-time&layout=vertical&bg=transparent&font=20&brand=1`);
      const [w, hi] = /(\d+) x (\d+)/.exec(await text(page, `${DLG} .sm-size strong`)).slice(1).map(Number);
      assert.match(await text(page, `${DLG} .sm-status`), new RegExp(`Copied\\. .*${w} x ${hi}`));
      assert.deepEqual(unexpected(page), []);
      over = await open({ at: await page.eval('Date.now()'), url, wait: false, width: w, height: hi });
      await ready(over);
      const pick = (rs) => rs.map(({ count, ...r }) => r);
      assert.deepEqual(pick(await drawn(over)), pick(rows));
      const fit = await over.eval("({ h: document.querySelector('.st-ov').getBoundingClientRect().height, sw: document.documentElement.scrollWidth, cut: [...document.querySelectorAll('.st-name, .st-detail, .st-time')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent) })");
      assert.ok(fit.h <= hi && fit.sw <= w, JSON.stringify([fit, w, hi])); assert.deepEqual(fit.cut, [], 'texts cut off');
      assert.deepEqual(unexpected(over), []);
    } finally { await page.close(); if (over) await over.close(); }
  });

  check('Streamer Mode overlay: asks only for its own files and its own headers; saves nothing; kept out of search; every time agrees with the schedule, also one that changes while it runs', async () => {
    const page = await overlay('?events=all-events,next-meta&rows=5', { at: utc('2026-10-25T23:59:55Z') });
    try {
      await ready(page);
      let now = await page.eval('Date.now()');
      agree(await drawn(page), [...expected(null, now, 5), ...expected('meta', now, 5, false)], now, 'five seconds before the hour');
      await page.waitFor(`Date.now() > ${utc('2026-10-26T00:00:01Z')}`, 10000); await sleep(1100);
      now = await page.eval('Date.now()');
      agree(await drawn(page), [...expected(null, now, 5), ...expected('meta', now, 5, false)], now, 'after the 00:00 starts');
      const asked = page.requests.map((u) => u.replace(BASE, '').replace(/\?.*$/, ''));
      assert.deepEqual([...new Set(asked)].sort(), ['events-data.js', 'js/clock.js', 'js/overlay.js', 'js/schedule.js', 'js/streamer-core.js', 'js/streamer-source.js', 'overlay.css', 'overlay.html']);
      assert.deepEqual([page.newsRequests, page.apiRequests.length], [0, 0], 'no news, no API');
      assert.deepEqual(await page.eval("[localStorage.length, sessionStorage.length, document.cookie, document.querySelector('meta[name=robots]').content]"), [0, 0, '', 'noindex']);
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode overlay: really transparent where no text is, in the picture itself; semi and solid backgrounds as set; no branding leaves no space', async () => {
    const shot = async (q) => {
      const page = await overlay(q, { width: 400, height: 300 });
      try {
        await ready(page);
        await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        return { png: readPng(Buffer.from(data, 'base64')), ...(await page.eval("({ h: document.querySelector('.st-ov').getBoundingClientRect().height, brand: (document.querySelector('.st-brand') || {}).textContent || null, list: document.querySelector('.st-rows').getBoundingClientRect().bottom })")) };
      } finally { await page.close(); }
    };
    const clear = await shot('?events=daily-reset,weekly-reset');
    assert.deepEqual(clear.png.at(1, 1), [0, 0, 0, 0]); assert.deepEqual(clear.png.at(395, 290), [0, 0, 0, 0]);
    let solid = 0; for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) if (clear.png.at(x, y)[3] > 200) solid++;
    assert.ok(solid > 300 && solid < 400 * 300 * 0.2, `${solid} solid pixels: the text, and not a background`);
    const semi = await shot('?events=daily-reset&bg=semi&bgcolor=ff0000&opacity=50&pad=30&fx=none'), px = semi.png.at(200, 12);
    assert.ok(Math.abs(px[3] - 128) <= 2 && px[0] >= 250 && px[1] <= 4, `half red: ${px}`);
    assert.deepEqual((await shot('?events=daily-reset&bg=solid&bgcolor=112233&pad=30&fx=none')).png.at(200, 12), [17, 34, 51, 255]);
    const bare = await shot('?events=daily-reset,weekly-reset&brand=0');
    assert.deepEqual([clear.brand, bare.brand], ['radmagelabs.com', null]);
    assert.equal(Math.round(bare.h - bare.list), 8, 'only the padding below the last timer');
    assert.ok(clear.h > bare.h + 8);
  });

  check('Streamer Mode overlay: a wrong address never breaks it: unknown timers and settings are left out, none left says so, and nothing of the address is shown', async () => {
    for (const [q, ids, says] of [
      ['?events=tequatl-the-sunless,nope,%3Cimg%20src%3Dx%3E&font=9999&color=red&layout=%22%3E%3Cscript%3E&future=1', ['tequatl-the-sunless'], null],
      ['?events=nope', [], 'No timers selected. Check the overlay address.'], ['?events=', [], 'No timers selected. Check the overlay address.'],
      ['', ['all-world-boss', 'next-meta'], null], [`?events=${'x'.repeat(5000)}`, ['all-world-boss', 'next-meta'], null]]) {
      const page = await overlay(q);
      try {
        await ready(page);
        assert.deepEqual([...new Set((await drawn(page)).map((r) => r.id))], ids, q.slice(0, 60));
        const t = (await page.eval('document.body.textContent')).trim();
        if (says) assert.ok(t.startsWith(says), t);
        assert.ok(!/nope|img|script|9999/.test(t), t);
        assert.deepEqual(unexpected(page), []);
      } finally { await page.close(); }
    }
  });

  check('Streamer Mode overlay: without a connection it goes on with the right times; a wrong device clock is corrected as on the page; a start with a file missing recovers by itself', async () => {
    let page = await overlay('?events=all-events&rows=6', { clock: 'fail' });
    try {
      await ready(page); await sleep(700);
      assert.ok(page.clockRequests >= 1, 'it asked and got no answer');
      await sleep(1200);
      const now = await page.eval('Date.now()');
      agree(await drawn(page), expected(null, now, 6), now, 'offline');
      assert.deepEqual(unexpected(page, [/^failed: net::ERR_FAILED/, /^log: Failed to load resource/]), []);
    } finally { await page.close(); }
    // The server's clock is two minutes ahead of this device: the overlay follows the server, as the page does.
    page = await open({ url: `${skew.url}overlay.html?events=daily-reset`, wait: false });
    try {
      skew.set(120000);
      await page.reload(); await ready(page);
      const off = async () => { const [r] = await drawn(page), now = await page.eval('Date.now()'); return Math.round((Math.floor(now / 86400000 + 1) * 86400000 - now) / 1000 - secs(r.count)); };
      await page.waitFor("performance.now() > 9000", 15000);
      const o = await off();
      assert.ok(Math.abs(o - 120) <= 3, `corrected by ${o} s, expected about 120`);
    } finally { skew.set(0); await page.close(); }
    // Part of the page did not arrive, as when OBS starts before the network: it asks again and then loads itself anew.
    let block = true;
    page = await overlay('?events=daily-reset', { local: { patterns: ['*js/streamer-source.js*'], handler: async (pg, p) => {
      if (block) { block = false; await pg.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'InternetDisconnected' }); } else await pg.send('Fetch.continueRequest', { requestId: p.requestId }); } } });
    try {
      assert.equal(await page.eval("document.querySelector('.st-ov')"), null, 'nothing to draw with');
      await page.waitFor("document.querySelector('.st-ov') !== null", 20000);
      assert.equal((await drawn(page)).length, 1);
    } finally { await page.close(); }
  });

  check('Streamer Mode: when its files do not load the page says so and the next press works; the timer is not affected', async () => {
    let block = true;
    const page = await open({ at: AT, local: { patterns: ['*js/streamer-dialog.js*'], handler: async (pg, p) => {
      if (block) await pg.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'InternetDisconnected' }); else await pg.send('Fetch.continueRequest', { requestId: p.requestId }); } } });
    try {
      const label = await text(page, '.topbar [data-streamer]');
      await click(page, '.topbar [data-streamer]');
      await page.waitFor("document.getElementById('toast').classList.contains('show')", 4000);
      assert.equal(await text(page, '#toast'), 'Streamer Mode could not be loaded. Check your connection and press it again. The timer is not affected.');
      assert.equal(await text(page, '.topbar [data-streamer]'), label, 'the button keeps its words');
      block = false;
      await openDialog(page);
      assert.deepEqual(unexpected(page, [/^failed: net::ERR_INTERNET_DISCONNECTED/, /^log: Failed to load resource/]), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode: at 320, 390, 768 and 1280 px in both themes: the dialog fits, nothing scrolls sideways, also with long names, its words have a contrast of 4.5:1, and the header keeps its shape with the new button', async () => {
    for (const [w, hi, mobile] of [[320, 568, true], [390, 844, true], [768, 1024, false], [1280, 900, false]]) for (const theme of ['dark', 'light']) {
      const page = await open({ at: AT, width: w, height: hi, mobile, news: { mode: LONG }, seed: { 'gw2-timer:v1:prefs': { theme } } }), at = `${w} ${theme}`;
      try {
        const head = await page.eval("({ sw: document.documentElement.scrollWidth - innerWidth, h: [...document.querySelectorAll('.topbar .share-links button, .topbar .share-links a')].map((x) => Math.round(x.getBoundingClientRect().height)), out: [...document.querySelectorAll('.topbar .share-links > *')].filter((x) => { const b = x.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth; }).length })");
        assert.deepEqual([head.sw <= 0, head.out], [true, 0], at); assert.equal(head.h.length, 3);
        if (mobile) assert.deepEqual(head.h, [36, 36, 36], at);
        await openDialog(page);
        await page.eval(`(() => { for (const d of document.querySelectorAll('${DLG} details')) d.open = true; return 1; })()`); await settle();
        const r = await page.eval(`(() => { const d = document.querySelector('${DLG}'), b = d.getBoundingClientRect(), body = d.querySelector('.sm-body');
          return { in: b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5, sideways: [d.scrollWidth - d.clientWidth, body.scrollWidth - body.clientWidth], out: [...d.querySelectorAll('button, input, select, a')].filter((x) => x.checkVisibility()).filter((x) => { const q = x.getBoundingClientRect(); return q.left < b.left - 0.5 || q.right > b.right + 0.5; }).length }; })()`);
        assert.deepEqual([r.in, r.sideways.every((x) => x <= 0), r.out], [true, true, 0], `${at}: ${JSON.stringify(r)}`);
        // Whatever the font and however long a name: it is cut short, and the buttons beside it stay in reach.
        for (const [what, put] of [['timer name', ".sm-order li span"], ['choice', ".sm-field select option:checked"]]) {
          const long = await page.eval(`(() => { const d = document.querySelector('${DLG}'), body = d.querySelector('.sm-body'), was = [...d.querySelectorAll('${put}')].map((x) => [x, x.textContent]);
            for (const [x] of was) x.textContent = 'A very long name that goes on and on, '.repeat(6);
            const edge = body.getBoundingClientRect().left + body.clientWidth - parseFloat(getComputedStyle(body).paddingRight) + 0.5;
            const r = { some: was.length > 0, sideways: body.scrollWidth - body.clientWidth, past: [...body.children, ...body.querySelectorAll('button, input, select')].filter((x) => x.checkVisibility() && x.getBoundingClientRect().right > edge).length };
            for (const [x, t] of was) x.textContent = t; return r; })()`);
          assert.deepEqual(long, { some: true, sideways: 0, past: 0 }, `${at}: a long ${what} does not widen the dialog`);
        }
        assert.deepEqual(await lowContrast(page, ['h2', 'p', 'label', 'legend', 'summary', 'button', 'a', 'li', 'strong', '.sm-note', '.sm-h'].map((x) => `${DLG} ${x}`).join(', ')), [], at);
        if (SHOTS) { await page.eval(`(() => { for (const d of document.querySelectorAll('${DLG} details')) d.open = d.matches('.sm-group:first-of-type'); document.querySelector('${DLG} .sm-body').scrollTop = 0; return 1; })()`); await settle(); await page.screenshot(join(SHOTS, `streamer-${w}-${theme}.png`)); }
        assert.deepEqual(unexpected(page), []);
      } finally { await page.close(); }
    }
  });

  check('Streamer Mode: a preview taller than its box scrolls up and down and never sideways, with scroll bars that take width and ones that do not, and with every section open and closed', async () => {
    // Enough timers to be taller than the box in every font: ten were not on a phone with Debian's (343 of 354 px).
    const many = Source.groups.flatMap((g) => g.items).filter((i) => !i.list).slice(0, 20).map((i) => i.id).join(',');
    for (const [width, height, mobile] of [[1280, 900, false], [500, 800, false], [390, 844, true], [320, 640, true]]) {
      const page = await open({ at: AT, width, height, mobile });
      try { await previewCheck(page, { many, few: 'daily-reset', bars: !mobile }); assert.deepEqual(unexpected(page), []); }
      catch (e) { e.message = `${width} x ${height}${mobile ? ' phone' : ''}: ${e.message}`; throw e; }
      finally { await page.close(); }
    }
  });

  check('Streamer Mode: a section opened after the preview was measured brings the dialog a scroll bar and moves nothing in the preview', async () => {
    const few = Source.groups.flatMap((g) => g.items).filter((i) => !i.list).slice(0, 3).map((i) => i.id).join(',');
    for (const [width, height] of [[768, 900], [1280, 900]]) {
      const page = await open({ at: AT, width, height, mobile: false });
      try {
        await openDialog(page);
        const sections = (open) => page.eval(`(() => { for (const d of document.querySelectorAll('${DLG} details')) d.open = ${open}; return 1; })()`);
        const read = () => page.eval(`(() => { const s = document.querySelector('.sm-stage'), b = document.querySelector('.sm-body'); return { over: s.scrollWidth - s.clientWidth, wide: s.clientWidth, scale: new DOMMatrix(getComputedStyle(document.querySelector('.sm-host')).transform).a, tall: b.scrollHeight > b.clientHeight }; })()`);
        // Measured with every section closed, so that the dialog itself has nothing to scroll yet.
        await sections(false);
        await page.eval(`(() => { const n = document.querySelector('.sm-dialog input[aria-label="Overlay address to change"]'); document.querySelector('.sm-size strong').textContent = '';
          n.value = '${BASE}overlay.html?v=1&events=${few}&layout=vertical&bg=transparent&font=40&brand=1'; n.closest('.sm-row').querySelector('button').click(); return 1; })()`);
        await page.waitFor("/ x /.test(document.querySelector('.sm-size strong').textContent)"); await sections(false); await settle();
        const closed = await read(); await sections(true); await settle(); const opened = await read();
        assert.deepEqual([closed.tall, opened.tall], [false, true], `${width}: the dialog is short, then taller than its window: ${JSON.stringify([closed, opened])}`);
        assert.ok(closed.over <= 0 && opened.over <= 0, `${width}: nothing sideways: ${JSON.stringify([closed, opened])}`);
        assert.deepEqual([opened.wide, opened.scale], [closed.wide, closed.scale], `${width}: the preview keeps its room and its scale`);
        assert.deepEqual(unexpected(page), []);
      } finally { await page.close(); }
    }
  });

  check('Streamer Mode: it opens over the Trading Post too, and an event link opened while it is up replaces it', async () => {
    const page = await open({ at: AT });
    try {
      await openDialog(page);
      await page.eval("location.hash = '#event/tequatl-the-sunless'");
      await page.waitFor("document.getElementById('event-dialog').open", 4000);
      assert.equal(await page.eval(isOpen), false, 'one dialog at a time');
      await key(page, 'Escape'); await settle();
      assert.equal(await page.eval("document.querySelectorAll('dialog[open]').length"), 0);
      assert.equal(await page.eval("document.documentElement.classList.contains('sm-lock')"), false, 'the page scrolls again');
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  check('Streamer Mode: a reminder that comes while it is open is said inside it, where a screen reader can hear it, and waits on the page', async () => {
    const page = await open({ at: utc('2026-10-25T23:49:52Z'), seed: { 'gw2-timer:v1:prefs': { starred: ['tequatl-the-sunless'] }, 'gw2-timer:v1:reminders': { on: true, lead: 10, notify: false } } });
    try {
      await openDialog(page);
      await page.waitFor(`document.querySelector('${DLG} [data-announce]').textContent !== ''`, 20000);
      assert.match(await text(page, `${DLG} [data-announce]`), /^Reminder: Tequatl the Sunless starts at 7:00 PM, in 10 minutes\.$/);
      assert.equal(await text(page, '#reminders-announce'), '', 'not behind the dialog');
      await key(page, 'Escape'); await settle();
      assert.equal(await page.eval("document.getElementById('reminders-tray').hidden"), false, 'the notice is there');
      assert.deepEqual(unexpected(page), []);
    } finally { await page.close(); }
  });

  if (SHOTS) check('screenshots of the overlay over a made-up scene', async () => {
    for (const layout of ['vertical', 'horizontal', 'compact']) {
      const page = await overlay(`?events=all-world-boss,next-meta,daily-reset&layout=${layout}&heading=1`, { width: layout === 'vertical' ? 460 : 1000, height: layout === 'vertical' ? 480 : 300 });
      try { await ready(page); await page.eval("(document.documentElement.style.setProperty('background', 'linear-gradient(160deg, #1d2a35, #3a2d26 60%, #15181d)'), 1)"); await page.screenshot(join(SHOTS, `overlay-${layout}.png`)); } finally { await page.close(); }
    }
  });
}
