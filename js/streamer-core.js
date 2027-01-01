// Streamer Mode, the part that is the same in every RadMage Labs tracker: what an overlay address
// means, and the drawing of an overlay. Each tracker carries its own copy of this file and loads
// nothing from the others, so a fault in one never reaches another.
//
// The tracker's own streamer-source.js says which timers exist and answers for each one from the
// tracker's own schedule code. No event time is worked out here.
(function (root) {
  'use strict';

  /** The version of the address format. Only ever add to it: an address in someone's OBS has to keep working. */
  const VERSION = 1;
  const MAX_QUERY = 4000; // longer addresses are not read at all
  const MAX_EVENTS = 24;
  const SECOND = 1000, MINUTE = 60000, HOUR = 3600000;
  const BRAND = 'radmagelabs.com';

  // ---- The address format ----
  //
  // overlay.html?v=1&events=a,b&layout=vertical&bg=transparent&font=20&brand=1
  // These defaults are part of version 1: a setting left out of an address means the value here, for good.

  const LAYOUTS = ['vertical', 'horizontal', 'compact'];
  const PARAMS = [
    { key: 'layout', type: 'choice', values: LAYOUTS, def: 'vertical', about: 'How the timers are arranged' },
    { key: 'bg', type: 'choice', values: ['transparent', 'semi', 'solid'], def: 'transparent', about: 'Background behind the timers' },
    { key: 'bgcolor', type: 'color', def: '0b0d12', about: 'Background color for semi and solid' },
    { key: 'opacity', type: 'int', min: 0, max: 100, def: 60, about: 'How solid the semi background is, in percent' },
    { key: 'font', type: 'int', min: 10, max: 72, def: 20, about: 'Text size in pixels' },
    { key: 'color', type: 'color', def: 'ffffff', about: 'Text color' },
    { key: 'accent', type: 'color', def: null, about: "Color of running timers, icons and the heading (each tracker's own by default)" },
    { key: 'gap', type: 'int', min: 0, max: 60, def: 8, about: 'Space between timers in pixels' },
    { key: 'pad', type: 'int', min: 0, max: 60, def: 8, about: 'Space around the timers in pixels' },
    { key: 'labels', type: 'bool', def: true, about: 'Timer names' },
    { key: 'details', type: 'bool', def: true, about: 'The second line: place, weather and the like' },
    { key: 'icons', type: 'bool', def: true, about: 'Icons' },
    { key: 'heading', type: 'bool', def: false, about: "The tracker's name on top" },
    { key: 'fx', type: 'choice', values: ['shadow', 'outline', 'none'], def: 'shadow', about: 'Shadow or outline that keeps text readable over a game' },
    { key: 'rows', type: 'int', min: 1, max: 10, def: 3, about: 'How many entries a list shows (timers that are lists only)' },
    { key: 'brand', type: 'bool', def: true, about: `The small ${BRAND} line` },
  ];
  // Written into every address, so the usual settings can be read and changed by hand.
  const ALWAYS = new Set(['layout', 'bg', 'font', 'brand']);

  const itemsOf = (source) => source.groups.flatMap((g) => g.items);
  const indexOf = (source) => new Map(itemsOf(source).map((i) => [i.id, i]));
  const optionsOf = (source) => source.options || [];
  const defaultOf = (p, source) => (p.key === 'accent' ? source.accent : p.def);

  /** The settings an address with no settings has. */
  function defaults(source) {
    const c = { events: source.defaults.slice(), options: {} };
    for (const p of PARAMS) c[p.key] = defaultOf(p, source);
    for (const o of optionsOf(source)) c.options[o.id] = o.def;
    return c;
  }

  const COLOR = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const fullColor = (v) => { const h = v.replace('#', '').toLowerCase(); return h.length === 3 ? [...h].map((x) => x + x).join('') : h; };
  const YES = new Set(['1', 'true', 'on', 'yes']), NO = new Set(['0', 'false', 'off', 'no']);

  /** One setting's value from its text: { value } or { value, problem } when it had to be changed. */
  function readValue(p, text, def) {
    const t = text.trim().toLowerCase();
    if (p.type === 'choice') return p.values.includes(t) ? { value: t } : { value: def, problem: `is not one of ${p.values.join(', ')}` };
    if (p.type === 'color') return COLOR.test(t) ? { value: fullColor(t) } : { value: def, problem: 'is not a color such as ffcc00' };
    if (p.type === 'bool') return YES.has(t) ? { value: true } : NO.has(t) ? { value: false } : { value: def, problem: 'is not 1 or 0' };
    if (!/^[+-]?\d{1,9}(?:\.\d+)?$/.test(t)) return { value: def, problem: 'is not a number' };
    const n = Math.round(Number(t)), value = Math.min(p.max, Math.max(p.min, n));
    return value === n ? { value } : { value, problem: `is outside ${p.min} to ${p.max}` };
  }

  /**
   * Settings from an address's query. Never throws and never passes the address's text on: every value
   * in the result is a number, a color, a yes or no, or one of the ids and words this page knows.
   *   events missing      the tracker's default timers
   *   unknown timers      left out; if none is left, the overlay says that no timers are selected
   *   bad values          that setting's default (numbers outside the range: the nearest allowed)
   *   unknown settings    ignored, so an address made by a newer version still works as far as it can
   * problems says what was changed or ignored, for the dialog and the console.
   */
  function parse(search, source) {
    const c = defaults(source), problems = [];
    const note = (param, value, reason) => { if (problems.length < 20) problems.push({ param, value: String(value).slice(0, 40), reason }); };
    let text = typeof search === 'string' ? search.replace(/^[?#]/, '') : '';
    if (text.length > MAX_QUERY) { note('address', `${text.length} characters`, `is longer than ${MAX_QUERY}`); text = ''; }
    const given = new Map();
    for (const [k, v] of new URLSearchParams(text)) { const key = k.trim().toLowerCase(); if (!given.has(key)) given.set(key, v); }

    if (given.has('v')) {
      const v = given.get('v').trim();
      if (v !== String(VERSION)) note('v', v, /^\d+$/.test(v) && Number(v) > VERSION ? 'is newer than this page; read as version 1' : 'is not a version; read as version 1');
    }
    if (given.has('events')) {
      const known = indexOf(source), ids = [];
      for (const raw of given.get('events').split(',')) {
        const id = raw.trim().toLowerCase();
        if (!id || ids.includes(id)) continue;
        if (!known.has(id)) { note('events', id, 'is not a timer of this tracker'); continue; }
        if (ids.length >= MAX_EVENTS) { note('events', id, `is more than ${MAX_EVENTS} timers`); break; }
        ids.push(id);
      }
      c.events = ids;
    }
    for (const p of PARAMS) {
      if (!given.has(p.key)) continue;
      const r = readValue(p, given.get(p.key), c[p.key]);
      c[p.key] = r.value;
      if (r.problem) note(p.key, given.get(p.key), r.problem);
    }
    for (const o of optionsOf(source)) {
      if (!given.has(o.id)) continue;
      const t = given.get(o.id).trim().toLowerCase();
      if (o.values.some((x) => x.id === t)) c.options[o.id] = t; else note(o.id, t, `is not one of ${o.values.map((x) => x.id).join(', ')}`);
    }
    return { config: c, problems };
  }

  /** The query for these settings, in one fixed order, so equal settings always give the same address. */
  function serialize(config, source) {
    const out = [`v=${VERSION}`, `events=${config.events.join(',')}`];
    for (const o of optionsOf(source)) out.push(`${o.id}=${config.options[o.id]}`);
    for (const p of PARAMS) {
      const v = config[p.key];
      if (!ALWAYS.has(p.key) && v === defaultOf(p, source)) continue;
      out.push(`${p.key}=${p.type === 'bool' ? (v ? 1 : 0) : v}`);
    }
    return out.join('&');
  }

  // ---- What the overlay shows at a moment ----

  const pad2 = (n) => String(n).padStart(2, '0');
  /** "4:05", "1:02:03", "2d 04h". Seconds round up, so 0:00 is reached exactly when the event starts. */
  function countdown(ms) {
    const s = Math.max(0, Math.ceil(ms / SECOND));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d) return `${d}d ${pad2(h)}h`;
    return h ? `${h}:${pad2(m)}:${pad2(s % 60)}` : `${m}:${pad2(s % 60)}`;
  }

  // A tracker answers for a timer with rows:
  //   { name, short?, detail?, tag?, icon?, state, until?, word?, text?, change? }
  //   state   'on' running now, 'next' still to come, 'info' neither, 'none' nothing known
  //   until   the moment counted down to; word goes before the countdown ("ends in", "in")
  //   text    shown instead of a countdown ("Now", "14:32")
  //   tag     how sure the time is when it is not certain ("Predicted"); always shown, in every layout
  //   change  when the row has to be asked for again, if that is not `until`
  const WORDS = { on: 'ends in', next: 'in', info: '', none: '' };

  function rowsOf(source, item, config, now) {
    let rows;
    try {
      rows = source.rows(item.id, now, { options: config.options, count: item.list ? config.rows : 1 });
    } catch (e) {
      // One timer that fails says so and leaves the others alone.
      if (root.console) root.console.warn(`Streamer Mode: ${item.id} could not be worked out`, e);
      rows = [{ state: 'none', text: 'Unavailable' }];
    }
    if (!Array.isArray(rows) || !rows.length) rows = [{ state: 'none', text: 'None scheduled' }];
    return rows.map((r) => Object.assign({ name: item.name, short: item.short, icon: item.icon, state: 'info' }, r));
  }

  /**
   * A function of time that gives the rows to show. Rows are asked for again only when one of them
   * changes, and at least once a minute; between those moments only the countdown text moves.
   */
  function model(source, config) {
    const known = indexOf(source);
    const entries = config.events.map((id) => ({ item: known.get(id), rows: [], from: NaN, to: NaN })).filter((e) => e.item);
    return function at(now) {
      const out = [];
      for (const e of entries) {
        if (!(now >= e.from && now < e.to)) {
          e.rows = rowsOf(source, e.item, config, now);
          const changes = e.rows.map((r) => (r.change === undefined ? r.until : r.change)).filter((t) => Number.isFinite(t) && t > now);
          e.from = now;
          e.to = e.item.live ? now : Math.min(now + MINUTE, ...changes);
        }
        for (const r of e.rows) {
          out.push({
            id: e.item.id, name: r.name, short: r.short || r.name, detail: r.detail || '', tag: r.tag || '', icon: r.icon || 'clock', state: r.state,
            word: r.text !== undefined ? '' : r.word === undefined ? WORDS[r.state] : r.word,
            count: r.text !== undefined ? r.text : Number.isFinite(r.until) ? countdown(r.until - now) : '',
            until: Number.isFinite(r.until) ? r.until : null,
          });
        }
      }
      return out;
    };
  }

  // ---- Drawing ----

  // My own plain shapes on a 24 x 24 grid, filled with the accent color.
  const ICONS = {
    clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2.6a7.4 7.4 0 1 1 0 14.8 7.4 7.4 0 0 1 0-14.8zM10.8 7v5.6l4.2 2.5 1.2-2-3-1.8V7z',
    boss: 'M12 2C6.8 2 3 5.6 3 10.4c0 2.9 1.3 5 3.4 6.4V20c0 1.1.9 2 2 2h1.4v-2.6h1.4V22h1.6v-2.6h1.4V22h1.4a2 2 0 0 0 2-2v-3.2c2.1-1.4 3.4-3.5 3.4-6.4C21 5.6 17.2 2 12 2zM8.4 13.2a2.3 2.3 0 1 1 0-4.6 2.3 2.3 0 0 1 0 4.6zm7.2 0a2.3 2.3 0 1 1 0-4.6 2.3 2.3 0 0 1 0 4.6zM12 16l-1.3-2.2h2.6z',
    flame: 'M12.5 1.5c.6 3.6-1.3 5.3-3.1 7.3C7.700 10.700 6 12.700 6 15.600 6 19.400 8.700 22.500 12 22.500s6-3 6-6.700c0-2.400-1-4.300-2.200-5.900-.300 1.200-.900 2-1.900 2.500.600-3.900.200-7.800-1.400-10.900zM12 20.300c-1.600 0-2.800-1.300-2.800-3 0-1.800 1.300-2.800 2.500-4.300 1.700 1.300 3.100 2.700 3.100 4.400 0 1.600-1.200 2.900-2.800 2.900z',
    swords: 'M3 2l8.200 8.700-1.900 1.900L2 4V2zm18 0v2l-9.700 9.400-3 3 1.400 1.400-1.500 1.500-2-2-3.300 3.400L1.500 19.300l3.400-3.300-2-2 1.500-1.500 1.400 1.400L19 2zm-6.300 11.200l1.900-1.900 2.500 2.600 1.400-1.400L22 14l-2 2 2.500 3.300-1.400 1.400L17.800 18l-2 2-1.500-1.500 1.400-1.400z',
    calendar: 'M6 1.500h2.400V4h7.200V1.500H18V4h3.500v18h-19V4H6zM5 9.500v10h14v-10zm2.500 2.500H11v3.500H7.500z',
    reset: 'M12 3a9 9 0 0 1 7.800 4.500L22 5.300V12h-6.700l2.600-2.600A6.400 6.400 0 0 0 5.700 11H3.100A9 9 0 0 1 12 3zM2 12h6.700l-2.600 2.600A6.400 6.400 0 0 0 18.300 13h2.600A9 9 0 0 1 4.200 16.500L2 18.700z',
    sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM10.900 1h2.200v3.500h-2.200zm0 18.500h2.200V23h-2.200zM1 10.900h3.500v2.200H1zm18.500 0H23v2.200h-3.500zM3.400 5l1.600-1.600 2.500 2.500-1.600 1.600zm13.100 13.100l1.600-1.600 2.500 2.500-1.600 1.600zM5 20.600L3.400 19l2.500-2.500 1.600 1.600zM18.100 7.500l-1.600-1.600L19 3.400 20.600 5z',
    moon: 'M13.500 2A10 10 0 1 0 22 15.600 8.300 8.300 0 0 1 13.500 2z',
    weather: 'M7 19.500a5 5 0 0 1-.5-10 6.500 6.500 0 0 1 12.400 1.700A4.200 4.200 0 0 1 18 19.500z',
    ship: 'M11 2h2v2.500l6 7.500h-6v2h9l-3 7H5l-3-7h9v-2H5l6-7.500z',
    airship: 'M12 3c5.500 0 10 2.700 10 6s-4.500 6-10 6S2 12.300 2 9s4.500-6 10-6zM8 17h8l-1.500 4h-5z',
    leaf: 'M21 3c.5 9-3 15-10 15-2 0-3.600-.6-4.700-1.600L3.600 21 2 19.600l3.200-4.300C3 9.500 9 3.500 21 3zM7.500 14.700C10 11 13 8.800 16.500 7.300 12.500 9.800 10 12 8.700 15.400z',
    pick: 'M4.500 3.500C10 2 16.500 4 20.500 9.500l-2 1.700-2.700-2.600L5.500 21 3 18.700 13.500 6.800C10.700 5.300 7.700 4.500 4.500 4.700z',
    star: 'M12 2l3 6.600 7.200.8-5.300 4.900 1.500 7.100L12 17.800l-6.400 3.600 1.500-7.100L1.800 9.400 9 8.600z',
    shop: 'M4 3h16l2 6.500c0 1.700-1.200 3-2.800 3H19V21h-5v-6h-4v6H5v-8.500h-.2c-1.600 0-2.800-1.300-2.800-3z',
    flag: 'M5 2h2.300v1.200C12.500 1.800 14 6 20 4v10c-6 2-7.500-2.200-12.700-.8V22H5z',
    shirt: 'M8 2.500c1 1.700 2.300 2.500 4 2.500s3-.8 4-2.500l6.500 4-2.700 4.800L17.500 10v11.500h-11V10l-2.300 1.300L1.500 6.500z',
  };

  const CSS = `
.st-ov, .st-ov * { box-sizing: border-box; margin: 0; padding: 0; }
.st-ov { all: initial; display: block; box-sizing: border-box; width: 100%; padding: var(--st-pad); color: var(--st-color); font: 600 var(--st-font)/1.2 var(--st-family);
  font-variant-numeric: tabular-nums; text-align: left; overflow: hidden; background: var(--st-back); border-radius: .35em; text-shadow: var(--st-fx); -webkit-font-smoothing: antialiased; }
.st-ov[data-layout="vertical"] { max-width: 30em; }
.st-ov .st-heading { display: block; padding: .2em .2em .25em; margin: -.2em -.2em calc(max(.25em, var(--st-gap) * .75) - .25em); color: var(--st-accent); font-size: .8em; letter-spacing: .03em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.st-ov .st-rows { display: grid; gap: var(--st-gap); list-style: none; grid-template-columns: minmax(0, 1fr); }
.st-ov[data-layout="horizontal"] .st-rows, .st-ov[data-layout="compact"] .st-rows { grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--st-cell)), 1fr)); column-gap: max(var(--st-gap), 1.2em); }
.st-ov .st-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: .5em; align-items: center; min-width: 0; }
.st-ov .st-icon { display: block; grid-row: 1 / -1; width: 1.15em; height: 1.15em; fill: var(--st-accent); filter: var(--st-iconfx); }
.st-ov .st-text { display: block; grid-column: 2; min-width: 0; }
.st-ov .st-name, .st-ov .st-detail { display: block; padding: .2em .2em .25em; margin: -.2em -.2em -.25em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-ov .st-line { display: flex; align-items: baseline; gap: .4em; min-width: 0; height: 1.2em; }
.st-ov .st-line .st-name { flex: 0 1 auto; min-width: 0; }
.st-ov .st-detail { font-size: .7em; font-weight: 500; line-height: 1.25; min-height: 1.7em; opacity: .88; }
.st-ov .st-tag { flex: none; font-size: .58em; font-weight: 700; letter-spacing: .02em; line-height: 1.35; padding: 0 .4em; border: 1px solid currentColor; border-radius: .5em; opacity: .9; white-space: nowrap; }
.st-ov .st-time { display: flex; grid-column: 3; justify-content: flex-end; align-items: baseline; gap: .35em; min-width: 6.7em; white-space: nowrap; }
.st-ov .st-word { font-size: .65em; font-weight: 500; opacity: .88; }
.st-ov [data-state="on"] .st-count { color: var(--st-accent); }
.st-ov [data-state="none"] .st-count { font-size: .75em; font-weight: 500; opacity: .88; }
.st-ov[data-layout="horizontal"] .st-row { align-items: start; grid-template-columns: auto minmax(0, 1fr); }
.st-ov[data-layout="horizontal"] .st-time { grid-column: 2; justify-content: flex-start; min-width: 0; font-size: 1.15em; }
.st-ov[data-labels="0"] .st-row { grid-template-columns: auto auto minmax(0, 1fr); justify-content: start; }
.st-ov[data-labels="0"][data-layout="horizontal"] .st-row { grid-template-columns: auto minmax(0, 1fr); }
.st-ov[data-labels="0"] .st-time { justify-content: flex-start; }
.st-ov .st-empty { display: block; font-size: .8em; font-weight: 500; }
.st-ov .st-brand { display: block; padding: .1em .2em .25em; margin: calc(max(.2em, var(--st-gap) * .5) - .1em) -.2em -.25em; font-size: max(9px, .5em); font-weight: 500; letter-spacing: .03em; line-height: 1.2; text-align: right; opacity: .72; white-space: nowrap; overflow: hidden; }
.st-ov[data-measure] { width: max-content; max-width: none; }
.st-ov[data-measure] .st-rows { grid-template-columns: max-content; }
`;
  const FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  /** Dark text gets a light shadow or outline, light text a dark one. */
  const isDark = (hex) => { const [r, g, b] = rgb(hex); return (r * 299 + g * 587 + b * 114) / 1000 < 110; };
  function effect(fx, color) {
    if (fx === 'none') return { text: 'none', icon: 'none' };
    const c = isDark(color) ? '255,255,255' : '0,0,0';
    if (fx === 'shadow') return { text: `0 .05em .1em rgba(${c},.95), 0 0 .35em rgba(${c},.7)`, icon: `drop-shadow(0 .05em .1em rgba(${c},.9))` };
    const around = [[1, 0], [-1, 0], [0, 1], [0, -1], [.7, .7], [-.7, .7], [.7, -.7], [-.7, -.7]];
    const at = (k) => around.map(([x, y]) => `${(x * k).toFixed(3)}em ${(y * k).toFixed(3)}em 0 rgb(${c})`);
    return { text: [...at(.06), ...at(.035)].join(', '), icon: [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 rgb(${c}))`).join(' ') };
  }

  const sheets = new WeakMap(); // one stylesheet per window, shared by every overlay drawn in it
  function addStyles(scope) {
    const win = (scope.ownerDocument || scope).defaultView;
    let sheet = sheets.get(win);
    if (!sheet) { sheet = new win.CSSStyleSheet(); sheet.replaceSync(CSS); sheets.set(win, sheet); }
    if (!scope.adoptedStyleSheets.includes(sheet)) scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
  }

  const SVG = 'http://www.w3.org/2000/svg';
  const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const setAttr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };

  function makeRow(doc, config) {
    const el = (tag, cls) => { const n = doc.createElement(tag); n.className = cls; return n; };
    const li = el('li', 'st-row'), text = el('span', 'st-text'), line = el('span', 'st-line'), time = el('span', 'st-time');
    const row = { li, text, name: el('span', 'st-name'), tag: el('span', 'st-tag'), detail: el('span', 'st-detail'), word: el('span', 'st-word'), count: el('span', 'st-count'), path: null };
    if (config.icons) {
      const svg = doc.createElementNS(SVG, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'st-icon'); svg.setAttribute('aria-hidden', 'true');
      row.path = doc.createElementNS(SVG, 'path'); row.path.setAttribute('fill-rule', 'evenodd');
      svg.append(row.path); li.append(svg);
    }
    if (config.labels) line.append(row.name);
    line.append(row.tag); text.append(line);
    row.hasDetail = config.labels && config.details && config.layout !== 'compact';
    if (row.hasDetail) text.append(row.detail);
    time.append(row.word, row.count);
    li.append(text, time);
    return row;
  }

  function paintRow(row, r, config) {
    setAttr(row.li, 'data-state', r.state);
    setAttr(row.li, 'data-id', r.id);
    if (row.path) setAttr(row.path, 'd', ICONS[r.icon] || ICONS.clock);
    setText(row.name, config.layout === 'compact' ? r.short : r.name);
    setText(row.tag, r.tag); row.tag.hidden = !r.tag; row.tag.style.display = r.tag ? '' : 'none';
    row.text.style.display = config.labels || r.tag ? '' : 'none';
    setText(row.detail, r.detail);
    setText(row.word, r.word); row.word.style.display = r.word ? '' : 'none';
    setText(row.count, r.count);
  }

  /**
   * An overlay inside `host` (a page's body, or a shadow root for the preview). draw(now) shows that
   * moment and touches only what changed; update(config) applies other settings at once.
   */
  function mount(host, source, config) {
    const doc = host.ownerDocument || host;
    addStyles(host.adoptedStyleSheets ? host : doc);
    const box = doc.createElement('div');
    host.append(box);
    let at = null, rows = [], list = null, current = null, last = NaN;

    function build(c) {
      current = c; at = model(source, c); rows = []; last = NaN;
      const fx = effect(c.fx, c.color), set = (k, v) => box.style.setProperty(k, v);
      box.className = 'st-ov';
      for (const [k, v] of [['layout', c.layout], ['bg', c.bg], ['labels', c.labels ? '1' : '0']]) box.setAttribute(`data-${k}`, v);
      set('--st-font', `${c.font}px`); set('--st-pad', `${c.pad}px`); set('--st-gap', `${c.gap}px`);
      set('--st-color', `#${c.color}`); set('--st-accent', `#${c.accent}`); set('--st-family', source.fontFamily || FAMILY);
      set('--st-back', c.bg === 'transparent' ? 'transparent' : `rgba(${rgb(c.bgcolor).join(', ')}, ${c.bg === 'solid' ? 1 : c.opacity / 100})`);
      set('--st-fx', fx.text); set('--st-iconfx', fx.icon);
      set('--st-cell', c.labels ? (c.layout === 'compact' ? '16em' : '11em') : (c.icons ? '8.5em' : '7em'));
      box.replaceChildren();
      const add = (tag, cls, text) => { const n = doc.createElement(tag); n.className = cls; if (text) n.textContent = text; box.append(n); return n; };
      if (c.heading) add('div', 'st-heading', source.name);
      if (c.events.length) list = add('ul', 'st-rows'); else { list = null; add('p', 'st-empty', 'No timers selected. Check the overlay address.'); }
      if (c.brand) add('div', 'st-brand', BRAND);
    }

    function paint(data) {
      if (!list) return;
      while (rows.length < data.length) { const r = makeRow(doc, current); rows.push(r); list.append(r.li); }
      while (rows.length > data.length) rows.pop().li.remove();
      data.forEach((r, i) => paintRow(rows[i], r, current));
    }

    build(config);
    return {
      el: box,
      get config() { return current; },
      /** Shows the moment `now`; returns the rows shown. */
      draw(now) { if (now !== last) { last = now; this.rows = at(now); paint(this.rows); } return this.rows; },
      paint,
      rows: [],
      update(c) { build(c); },
      destroy() { box.remove(); },
    };
  }

  // ---- Size for the OBS browser source ----

  /** The longest texts each selected timer shows over the next days, as rows, so the size fits them too. */
  function widest(source, config, now) {
    const known = indexOf(source), out = [];
    for (const id of config.events) {
      const item = known.get(id);
      if (!item) continue;
      const best = [];
      for (let i = 0; i < 48; i++) {
        const t = now + i * 3.7 * HOUR;
        rowsOf(source, item, config, t).forEach((r, k) => {
          const b = best[k] || (best[k] = { id, name: '', short: '', detail: '', tag: '', icon: r.icon || 'clock', state: 'next', word: '', count: '', until: null });
          const word = r.text !== undefined ? '' : r.word === undefined ? WORDS[r.state] : r.word;
          const count = r.text !== undefined ? r.text : '23:59:59';
          for (const [f, v] of [['name', r.name], ['short', r.short || r.name], ['detail', r.detail || ''], ['tag', r.tag || ''], ['word', word], ['count', count]]) if (v.length > b[f].length) b[f] = v;
        });
      }
      out.push(...best);
    }
    return out;
  }

  /** The browser source size for these settings: { width, height }, measured with the real drawing in `host`. */
  function recommend(host, source, config, now) {
    const m = mount(host, source, config), up = (n) => Math.ceil(n / 10) * 10, MAX = 1900;
    try {
      const rows = widest(source, config, now);
      m.paint(rows);
      m.el.setAttribute('data-measure', '');
      const natural = Math.ceil(m.el.getBoundingClientRect().width) + 2;
      m.el.removeAttribute('data-measure');
      let width = natural;
      if (config.layout === 'vertical') width = Math.min(width, 30 * config.font);
      else {
        // As many cells side by side as fit. The grid itself adds a column as soon as its own minimum allows one,
        // so only a count that it also arrives at leaves every cell the room its longest text needs.
        const em = config.font, cellMin = (config.labels ? (config.layout === 'compact' ? 16 : 11) : config.icons ? 8.5 : 7) * em;
        const gap = Math.max(config.gap, 1.2 * em), cell = Math.max(natural - 2 * config.pad, cellMin);
        const n = rows.length || 1, inner = (k) => k * cell + (k - 1) * gap + 1, columns = (w) => Math.min(n, Math.floor((w + gap) / (cellMin + gap)));
        let across = Math.max(1, Math.min(n, Math.floor((MAX - 2 * config.pad + gap) / (cell + gap))));
        while (across > 1 && columns(up(inner(across) + 2 * config.pad) - 2 * config.pad) > across) across--;
        // A single column of very long texts: as wide as it can be before the grid makes two of it.
        width = (across > 1 || n === 1 ? inner(across) : Math.min(inner(1), 2 * cellMin + gap - 10)) + 2 * config.pad;
      }
      width = Math.max(120, up(width));
      m.el.style.width = `${width}px`;
      return { width, height: Math.max(40, up(m.el.getBoundingClientRect().height + 2)) };
    } finally { m.destroy(); }
  }

  // ---- The overlay page ----

  const CHECK_EVERY = 6 * HOUR, RETRY = [5 * MINUTE, 15 * MINUTE, HOUR];

  /**
   * Draws the page's address into its body and keeps it right. The times need no connection: once the
   * page is open it goes on without one. Every six hours it asks this site, and nothing else, for its
   * own headers: to check the device clock where the tracker does that (source.clock), and to see
   * whether a newer version is out, which it then loads, though not in the 30 seconds before a timer changes.
   */
  function boot(source, win = root.window) {
    const doc = win.document, { config, problems } = parse(win.location.search, source);
    for (const p of problems) win.console.info(`Streamer Mode: ${p.param}=${p.value} ${p.reason}`);
    const view = mount(doc.body, source, config);
    let offset = 0, timer = 0, lastWall = win.Date.now(), lastSteady = win.performance.now();
    let busy = false, lastCheck = -Infinity, failures = 0, nextCheck = 0, deployed = null, newer = false;
    const now = () => win.Date.now() + offset;
    const online = /^https?:$/.test(win.location.protocol);

    async function headers() {
      const url = new URL(win.location.href);
      url.hash = ''; url.search = `?clock=${win.Date.now()}`;
      const sentMs = win.Date.now();
      const res = await win.fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const when = Date.parse(res.headers.get('Last-Modified') || '');
      if (Number.isFinite(when)) { if (deployed === null) deployed = when; else if (when > deployed) newer = true; }
      return { sentMs, receivedMs: win.Date.now(), date: res.headers.get('Date'), age: res.headers.get('Age') };
    }
    async function check(minGap) {
      if (!online || busy || win.performance.now() - lastCheck < minGap) return;
      busy = true; lastCheck = win.performance.now();
      try {
        const first = await headers();
        if (source.clock) {
          await new Promise((ok) => win.setTimeout(ok, source.clock.SAMPLE_GAP_MS));
          const estimate = source.clock.estimateClock([first, await headers()]);
          offset = estimate ? estimate.offsetMs : 0;
        }
        failures = 0; nextCheck = win.performance.now() + CHECK_EVERY;
      } catch (e) {
        // No connection: the overlay goes on with the device clock and asks again later, less and less often.
        nextCheck = win.performance.now() + (RETRY[failures++] || CHECK_EVERY);
      } finally { busy = false; }
    }

    function tick() {
      const wall = win.Date.now(), steady = win.performance.now();
      const jumped = source.clock && source.clock.detectResume(lastWall, lastSteady, wall, steady);
      lastWall = wall; lastSteady = steady;
      if (jumped) check(jumped === 'clock-jump' ? 5000 : MINUTE);
      else if (steady >= nextCheck) check(MINUTE);
      const t = now(), rows = view.draw(t);
      if (newer && !rows.some((r) => r.until !== null && Math.abs(r.until - t) < 30 * SECOND)) {
        newer = false;
        // Only with the site still there: a page loaded without a connection would stay an error page in OBS.
        headers().then(() => { deployed = Infinity; newer = false; win.location.reload(); }, () => { nextCheck = win.performance.now() + RETRY[0]; });
      }
      timer = win.setTimeout(tick, SECOND - (((t % SECOND) + SECOND) % SECOND) + 5);
    }
    doc.addEventListener('visibilitychange', () => { win.clearTimeout(timer); tick(); });
    win.addEventListener('online', () => { if (failures) { failures = 0; check(5000); } });
    tick();
    return { view, config, problems, now };
  }

  const Streamer = {
    VERSION, MAX_EVENTS, MAX_QUERY, BRAND, LAYOUTS, PARAMS, ICONS, CHECK_EVERY,
    itemsOf, defaults, parse, serialize, countdown, model, mount, widest, recommend, boot,
  };
  if (typeof module === 'object' && module.exports) module.exports = Streamer;
  else root.Streamer = Streamer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
