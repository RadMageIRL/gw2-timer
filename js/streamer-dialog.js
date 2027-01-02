// Streamer Mode, the dialog: picks timers and a look, shows the overlay live and gives out its address.
// The same file in every RadMage Labs tracker (see streamer-core.js). It opens over the page as a modal
// dialog and leaves the page as it was: nothing is saved, and the page's address does not change.
//
//   const dialog = StreamerDialog.create({ source, now, options });   then   dialog.open(button)
//     source   the tracker's StreamerSource
//     now      the page's corrected clock, the one its own countdowns use (a page that rounds seconds down can read one less)
//     options  optional: the page's current region and the like, to start from
//     button   what opened it, and gets the focus back
(function (root) {
  'use strict';

  const CSS = `
html.sm-lock { overflow: hidden; padding-right: var(--sm-room); }
dialog.sm-dialog { box-sizing: border-box; width: min(1040px, calc(100vw - 32px)); max-width: none; height: fit-content; max-height: min(860px, calc(100vh - 32px)); margin: auto; padding: 0; overflow: hidden;
  border: 1px solid var(--sm-line); border-radius: 12px; background: var(--sm-surface); color: var(--sm-text); font-size: 14px; line-height: 1.45; text-align: left; }
dialog.sm-dialog[open] { display: flex; flex-direction: column; }
dialog.sm-dialog::backdrop { background: rgba(0, 0, 0, .6); }
.sm-dialog *, .sm-dialog *::before { box-sizing: border-box; }
.sm-dialog [hidden] { display: none !important; }
.sm-dialog .sm-head { flex: none; display: flex; align-items: flex-start; gap: 12px; padding: 14px 18px 10px; border-bottom: 1px solid var(--sm-line); }
.sm-dialog .sm-head > div { flex: 1; min-width: 0; }
.sm-dialog .sm-title { margin: 0; font-size: 19px; line-height: 1.25; color: var(--sm-text); }
.sm-dialog .sm-lead { margin: 2px 0 0; font-size: 13px; color: var(--sm-dim); }
.sm-dialog .sm-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; overscroll-behavior: contain; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 20px; padding: 14px 18px 18px; }
.sm-dialog .sm-side { position: sticky; top: 0; align-self: start; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
.sm-dialog .sm-controls { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; align-content: start; min-width: 0; }
.sm-dialog .sm-foot { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 18px 12px; border-top: 1px solid var(--sm-line); }
.sm-dialog .sm-status { flex: 1 1 160px; margin: 0; font-size: 13px; color: var(--sm-dim); }
.sm-dialog .sm-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 34px; margin: 0; padding: 5px 13px; border: 1px solid var(--sm-line); border-radius: 8px; background: var(--sm-raised); color: var(--sm-text); font: inherit; font-size: 14px; text-decoration: none; cursor: pointer; }
.sm-dialog .sm-btn:hover { border-color: var(--sm-accent); }
.sm-dialog .sm-btn.sm-main { border-color: var(--sm-accent); background: var(--sm-accent); color: var(--sm-ink); font-weight: 600; }
.sm-dialog .sm-btn.sm-icon { min-height: 28px; min-width: 30px; padding: 0 6px; }
.sm-dialog .sm-btn:disabled { opacity: .4; cursor: default; }
.sm-dialog :focus-visible { outline: 2px solid var(--sm-focus); outline-offset: 2px; }
.sm-dialog fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.sm-dialog legend, .sm-dialog .sm-h { display: block; margin: 0 0 6px; padding: 0; font-size: 13px; font-weight: 600; color: var(--sm-dim); }
.sm-dialog .sm-group { border: 1px solid var(--sm-line); border-radius: 8px; margin: 0 0 6px; background: var(--sm-raised); }
.sm-dialog .sm-group > summary { padding: 7px 10px; cursor: pointer; color: var(--sm-text); }
.sm-dialog .sm-n { float: right; font-size: 12px; color: var(--sm-dim); }
.sm-dialog .sm-items { max-height: 210px; overflow-y: auto; overscroll-behavior: contain; padding: 2px 10px 8px; }
.sm-dialog .sm-filter { width: calc(100% - 20px); margin: 0 10px 6px; }
.sm-dialog .sm-check { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; margin: 0; font-size: 14px; color: var(--sm-text); cursor: pointer; }
.sm-dialog .sm-check input { flex: none; width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--sm-accent); }
.sm-dialog .sm-note { display: block; font-size: 12px; color: var(--sm-dim); }
.sm-dialog .sm-order { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.sm-dialog .sm-order li { display: flex; align-items: center; gap: 4px; margin: 0; font-size: 14px; color: var(--sm-text); }
.sm-dialog .sm-order span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-dialog .sm-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px 14px; }
.sm-dialog .sm-field { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; margin: 0; font-size: 13px; color: var(--sm-dim); align-content: start; }
.sm-dialog .sm-value { float: right; color: var(--sm-text); }
.sm-dialog .sm-input { width: 100%; min-height: 34px; margin: 0; padding: 5px 8px; border: 1px solid var(--sm-line); border-radius: 8px; background: var(--sm-raised); color: var(--sm-text); font: inherit; font-size: 14px; }
.sm-dialog input[type="color"].sm-input { padding: 3px; cursor: pointer; }
.sm-dialog input[type="range"] { width: 100%; height: 24px; margin: 0; accent-color: var(--sm-accent); cursor: pointer; }
.sm-dialog .sm-more { border-top: 1px solid var(--sm-line); padding-top: 4px; }
.sm-dialog .sm-more > summary { padding: 6px 0; cursor: pointer; font-size: 14px; color: var(--sm-text); }
.sm-dialog .sm-more > div { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding-top: 10px; }
.sm-dialog .sm-about { margin: 0 10px 6px; }
.sm-dialog .sm-stage { position: relative; margin: 6px 0 4px; max-height: 42vh; min-height: 96px; overflow: hidden auto; overscroll-behavior: contain; padding: 10px; border: 1px solid var(--sm-line); border-radius: 8px; }
.sm-dialog .sm-stage[data-scene="dark"] { background: linear-gradient(160deg, #1d2a35, #3a2d26 60%, #15181d); }
.sm-dialog .sm-stage[data-scene="bright"] { background: linear-gradient(160deg, #9fc6e6, #e9e3c8 55%, #86a865); }
.sm-dialog .sm-stage[data-scene="check"] { background: repeating-conic-gradient(#8a8a8a 0% 25%, #b5b5b5 0% 50%) 0 0 / 20px 20px; }
.sm-dialog .sm-fit { overflow: hidden; }
.sm-dialog .sm-host { transform-origin: 0 0; }
.sm-dialog .sm-measure { position: absolute; left: 0; top: 0; width: 0; height: 0; overflow: hidden; visibility: hidden; }
.sm-dialog .sm-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
.sm-dialog .sm-bar .sm-h { margin: 0; }
.sm-dialog .sm-bar select { width: auto; min-height: 30px; padding: 2px 6px; font-size: 13px; }
.sm-dialog .sm-size { margin: 0; font-size: 14px; color: var(--sm-text); }
.sm-dialog .sm-steps { margin: 0; padding-left: 20px; font-size: 13px; color: var(--sm-dim); }
.sm-dialog .sm-steps li { margin: 0 0 4px; font-size: 13px; color: var(--sm-dim); }
.sm-dialog .sm-row { display: flex; gap: 6px; }
@media (max-width: 760px) {
  dialog.sm-dialog { width: 100vw; height: 100vh; height: 100dvh; max-height: none; margin: 0; border: 0; border-radius: 0; }
  .sm-dialog .sm-body { grid-template-columns: minmax(0, 1fr); padding: 12px 14px 16px; }
  .sm-dialog .sm-side { position: static; }
  .sm-dialog .sm-head { padding: 12px 14px 8px; }
  .sm-dialog .sm-foot { padding: 8px 14px 10px; }
  .sm-dialog .sm-status { flex-basis: 100%; order: 3; }
}
`;

  const WORDS = {
    layout: { vertical: 'Vertical', horizontal: 'Horizontal', compact: 'Compact' },
    bg: { transparent: 'Transparent', semi: 'Semi-transparent', solid: 'Solid' },
    fx: { shadow: 'Shadow', outline: 'Outline', none: 'None' },
  };
  const FILTER_FROM = 13; // a group this long gets a filter box

  function create({ source, now, options: pageOptions }) {
    const S = root.Streamer, win = root.window, doc = win.document;
    const sheet = new win.CSSStyleSheet();
    sheet.replaceSync(CSS);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];

    /** h('p', { class: 'x', onclick: f }, 'text', node): attributes, on... listeners, children. */
    function h(tag, attrs, ...kids) {
      const n = doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs || {})) {
        if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (v === true) n.setAttribute(k, '');
        else if (v !== false && v != null) n.setAttribute(k, v);
      }
      n.append(...kids.filter((x) => x != null));
      return n;
    }
    const known = new Map(S.itemsOf(source).map((i) => [i.id, i]));
    const param = (key) => S.PARAMS.find((p) => p.key === key);
    /** A tracker with several game versions says which timers the chosen one has; the others offer all of theirs. */
    const offered = (id) => !source.available || source.available(id, config.options);

    function fresh() {
      const c = S.defaults(source), from = pageOptions ? pageOptions() : {};
      for (const o of source.options || []) if (o.values.some((v) => v.id === from[o.id])) c.options[o.id] = from[o.id];
      return c;
    }
    let config = fresh(), view = null, size = { width: 0, height: 0 }, timer = 0, sizeTimer = 0, opener = null, place0 = [0, 0];
    const syncs = []; // each puts one control in step with the settings

    const address = () => {
      const url = new URL('overlay.html', win.location.href.replace(/[?#].*$/, ''));
      url.search = `?${S.serialize(config, source)}`;
      // Commas are allowed in a query and read better in OBS than %2C.
      return url.href.replace(/%2C/gi, ',');
    };

    // ---- Controls ----

    const set = (key) => (value) => { config[key] = value; refresh(); };
    function select(label, values, get, put) {
      const box = h('select', { class: 'sm-input', onchange: () => put(box.value) }, ...values.map(([id, name]) => h('option', { value: id }, name)));
      syncs.push(() => { box.value = get(); });
      return h('label', { class: 'sm-field' }, h('span', null, label), box);
    }
    const choice = (key, label) => select(label, param(key).values.map((v) => [v, WORDS[key][v]]), () => config[key], set(key));
    function range(key, label, unit) {
      // Not an <output>: a label belongs to the first such element in it, which would leave the slider without a name.
      const p = param(key), out = h('span', { class: 'sm-value', 'aria-hidden': 'true' }), box = h('input', { type: 'range', min: p.min, max: p.max, step: 1, 'data-key': key, oninput: () => { config[key] = Number(box.value); refresh(); } });
      const field = h('label', { class: 'sm-field' }, h('span', null, label, out), box);
      syncs.push(() => { box.value = String(config[key]); out.textContent = `${config[key]}${unit}`; box.setAttribute('aria-valuetext', out.textContent); });
      return field;
    }
    function color(key, label) {
      const box = h('input', { type: 'color', class: 'sm-input', 'data-key': key, oninput: () => set(key)(box.value.slice(1).toLowerCase()) });
      syncs.push(() => { box.value = `#${config[key]}`; });
      return h('label', { class: 'sm-field' }, h('span', null, label), box);
    }
    function check(key, label, note) {
      const box = h('input', { type: 'checkbox', 'data-key': key, onchange: () => set(key)(box.checked) });
      syncs.push(() => { box.checked = config[key]; });
      return h('label', { class: 'sm-check' }, box, h('span', null, label, note ? h('span', { class: 'sm-note' }, note) : null));
    }

    // Timers: one closed section per group, its checkboxes made when it is first opened.
    function toggle(id, on) {
      if (on && !config.events.includes(id)) {
        if (config.events.length >= S.MAX_EVENTS) { say(`An overlay holds up to ${S.MAX_EVENTS} timers.`); refresh(); return; }
        config.events = [...config.events, id];
      } else if (!on) config.events = config.events.filter((x) => x !== id);
      refresh();
    }
    function group(g, first) {
      const count = h('span', { class: 'sm-n' }), list = h('div', { class: 'sm-items' }), boxes = new Map();
      let find = null;
      const node = h('details', { class: 'sm-group', open: first, 'data-group': g.id }, h('summary', null, count, g.name));
      const build = () => {
        if (boxes.size) return;
        for (const i of g.items) {
          const box = h('input', { type: 'checkbox', value: i.id, onchange: () => toggle(i.id, box.checked) });
          const label = h('label', { class: 'sm-check' }, box, h('span', null, i.name, i.note ? h('span', { class: 'sm-note' }, i.note) : null));
          boxes.set(i.id, { box, label, text: `${i.name} ${i.note || ''}`.toLowerCase() });
          list.append(label);
        }
        if (g.items.length >= FILTER_FROM) {
          find = h('input', { type: 'search', class: 'sm-input sm-filter', placeholder: 'Filter', 'aria-label': `Filter ${g.name}`, autocomplete: 'off', spellcheck: 'false' });
          find.addEventListener('input', () => { sync(); });
          node.append(find);
        }
        if (g.note) node.append(h('p', { class: 'sm-note sm-about' }, g.note));
        node.append(list);
      };
      if (first) build();
      node.addEventListener('toggle', () => { if (node.open) { build(); sync(); } });
      const sync = () => {
        const n = g.items.filter((i) => config.events.includes(i.id)).length;
        count.textContent = n ? `${n} selected` : '';
        const q = find ? find.value.trim().toLowerCase() : '';
        for (const [id, b] of boxes) { b.box.checked = config.events.includes(id); b.label.hidden = !offered(id) || !b.text.includes(q); }
        node.hidden = !g.items.some((i) => offered(i.id));
      };
      syncs.push(sync);
      return node;
    }

    const order = h('ul', { class: 'sm-order' }), orderBox = h('fieldset', null, h('legend', null, 'Shown in this order'), order);
    let orderKey = null;
    function move(i, by) {
      const ids = config.events.slice(), [id] = ids.splice(i, 1);
      ids.splice(i + by, 0, id); config.events = ids; refresh();
      const again = order.querySelector(`[data-move="${id}:${by}"]:not(:disabled)`) || order.querySelector(`[data-move^="${id}:"]:not(:disabled)`);
      if (again) again.focus();
      say(`${known.get(id).name} is now number ${i + by + 1}.`);
    }
    syncs.push(() => {
      orderBox.hidden = !config.events.length;
      const key = config.events.join(',');
      if (key === orderKey) return;
      orderKey = key;
      const last = config.events.length - 1;
      order.replaceChildren(...config.events.map((id, i) => {
        const name = known.get(id).name, b = (label, text, off, f, move_) => h('button', { type: 'button', class: 'sm-btn sm-icon', 'aria-label': `${label} ${name}`, title: label, disabled: off, 'data-move': move_, onclick: f }, text);
        return h('li', null, h('span', { title: name }, name), b('Move up', '\u2191', i === 0, () => move(i, -1), `${id}:-1`), b('Move down', '\u2193', i === last, () => move(i, 1), `${id}:1`),
          b('Remove', '\u00d7', false, () => { toggle(id, false); const rest = order.querySelectorAll('button[aria-label^="Remove"]'); (rest[Math.min(i, rest.length - 1)] || closeBtn).focus(); }, null));
      }));
    });

    const bgFields = [color('bgcolor', 'Background color'), range('opacity', 'Background opacity', '%')], rowsField = range('rows', 'Entries in each list', '');
    syncs.push(() => {
      bgFields[0].hidden = config.bg === 'transparent'; bgFields[1].hidden = config.bg !== 'semi';
      rowsField.hidden = !config.events.some((id) => known.get(id).list);
    });

    const loadBox = h('input', { class: 'sm-input', type: 'text', placeholder: 'Paste an overlay address', 'aria-label': 'Overlay address to change', autocomplete: 'off', spellcheck: 'false' });
    function load() {
      const text = loadBox.value.trim(), q = text.indexOf('?');
      if (q < 0) { say('That is not an overlay address: it has no settings in it.'); return; }
      const r = S.parse(text.slice(q).replace(/#.*$/, ''), source);
      config = r.config; refresh(); loadBox.value = '';
      say(r.problems.length ? `Loaded. ${r.problems.length === 1 ? 'One setting was' : `${r.problems.length} settings were`} not understood and left out or changed.` : 'Loaded.');
    }

    const controls = h('div', { class: 'sm-controls' },
      h('fieldset', null, h('legend', null, 'Timers'), ...source.groups.map((g, i) => group(g, i === 0))),
      (source.options || []).length ? h('div', { class: 'sm-pair' }, ...source.options.map((o) => select(o.name, o.values.map((v) => [v.id, v.name]), () => config.options[o.id], (v) => {
        config.options[o.id] = v;
        const gone = config.events.filter((id) => !offered(id));
        config.events = config.events.filter(offered); refresh();
        if (gone.length) say(`Removed, because it is not in this one: ${gone.map((id) => known.get(id).name).join(', ')}.`);
      }))) : null,
      orderBox,
      h('details', { class: 'sm-more' }, h('summary', null, 'More appearance settings'), h('div', null,
        h('div', { class: 'sm-pair' }, color('color', 'Text color'), color('accent', 'Accent color'), choice('fx', 'Text shadow or outline'), ...bgFields, range('gap', 'Space between timers', ' px'), range('pad', 'Space around the overlay', ' px'), rowsField),
        h('div', null, check('labels', 'Timer names'), check('details', 'Second line with the place or details'), check('icons', 'Icons'), check('heading', `Heading (${source.name})`)))),
      h('details', { class: 'sm-more' }, h('summary', null, 'Change an overlay you already have'), h('div', null,
        h('div', { class: 'sm-row' }, loadBox, h('button', { type: 'button', class: 'sm-btn', onclick: load }, 'Load')))));
    loadBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); load(); } });

    // ---- Preview, address and size ----

    const host = h('div', { class: 'sm-host' }), fit = h('div', { class: 'sm-fit' }, host), measure = h('div', { class: 'sm-measure', 'aria-hidden': 'true' });
    const stage = h('div', { class: 'sm-stage', 'data-scene': 'dark', tabindex: '0', role: 'group', 'aria-label': 'Live preview of the overlay' }, fit, measure);
    const scene = h('select', { class: 'sm-input', 'aria-label': 'Preview background', onchange: () => { stage.dataset.scene = scene.value; } },
      h('option', { value: 'dark' }, 'On a dark scene'), h('option', { value: 'bright' }, 'On a bright scene'), h('option', { value: 'check' }, 'On a checkerboard'));
    const shadow = host.attachShadow({ mode: 'open' }), measureRoot = measure.attachShadow({ mode: 'open' });
    const scaleNote = h('span', { class: 'sm-note' }), sizeText = h('strong');
    const url = h('input', { class: 'sm-input', type: 'text', readonly: true, 'aria-label': 'Overlay address', onfocus: () => url.select() });
    const side = h('div', { class: 'sm-side' },
      h('div', null, h('div', { class: 'sm-bar' }, h('span', { class: 'sm-h' }, 'Live preview'), scene), stage, scaleNote),
      h('p', { class: 'sm-size' }, 'Recommended browser source size: ', sizeText),
      h('div', { class: 'sm-pair' }, choice('layout', 'Layout'), choice('bg', 'Background'), range('font', 'Text size', ' px')),
      check('brand', 'Show RadMage Labs branding', `A small ${S.BRAND} line. Turn it off and nothing is left in its place.`),
      h('label', { class: 'sm-field' }, h('span', null, 'Overlay address'), url),
      h('details', { class: 'sm-more' }, h('summary', null, 'How to add it to OBS'), h('div', null, h('ol', { class: 'sm-steps' },
        h('li', null, 'Copy the OBS URL.'), h('li', null, 'In OBS, under Sources, choose + and then Browser.'), h('li', null, 'Paste the URL and enter the width and height shown here.'),
        h('li', null, 'Leave the custom CSS as OBS fills it in, and confirm.'), h('li', null, 'For another set of timers, add another browser source with its own URL.')))));

    const status = h('p', { class: 'sm-status', role: 'status' });
    const say = (text) => { status.textContent = text; };
    const copyBtn = h('button', { type: 'button', class: 'sm-btn sm-main', onclick: copy }, 'Copy OBS URL');
    const openLink = h('a', { class: 'sm-btn', target: '_blank', rel: 'noopener' }, 'Open Overlay');
    openLink.setAttribute('aria-label', 'Open Overlay in a new tab');
    const resetBtn = h('button', { type: 'button', class: 'sm-btn', onclick: () => { config = fresh(); refresh(); say('Back to the defaults.'); } }, 'Reset to defaults');
    const closeBtn = h('button', { type: 'button', class: 'sm-btn', onclick: () => box.close() }, 'Close');

    const box = h('dialog', { class: 'sm-dialog', 'aria-labelledby': 'sm-title' },
      h('div', { class: 'sm-head' }, h('div', null, h('h2', { class: 'sm-title', id: 'sm-title' }, 'Streamer Mode'), h('p', { class: 'sm-lead' }, 'Make an overlay of these timers for OBS. Everything is in its address: no account, and nothing is saved here.')), closeBtn),
      h('div', { class: 'sm-body' }, controls, side),
      h('div', { class: 'sm-foot' }, copyBtn, openLink, resetBtn, status));
    const theme = source.theme;
    for (const k of ['surface', 'raised', 'line', 'text', 'dim', 'accent', 'ink', 'focus']) box.style.setProperty(`--sm-${k}`, theme[k]);
    doc.body.append(box);

    async function copy() {
      const text = address();
      let ok = false;
      try { await win.navigator.clipboard.writeText(text); ok = true; } catch (e) {
        // No clipboard access (a page opened from a file, or a browser setting): the older way, then by hand.
        url.focus(); url.select();
        try { ok = doc.execCommand('copy'); } catch (e2) { ok = false; }
        if (ok) copyBtn.focus();
      }
      say(ok ? `Copied. In OBS, set the browser source to ${size.width} x ${size.height}.` : 'Copying is blocked here. The address is selected: press Ctrl+C.');
    }

    /**
     * Scales the preview into its box. One that is taller than the box brings a scroll bar, and where that takes
     * width, the preview is scaled once more, into what is left. Once is enough: it only gets smaller, and the
     * dialog's own scroll bar always has its room (.sm-body), so a section or a note that opens moves nothing.
     */
    function place() {
      const full = stage.offsetWidth - 2 * stage.clientLeft; // the width without a scroll bar, whether there is one now or not
      let k = draw(full);
      if (stage.clientWidth < full) k = draw(stage.clientWidth);
      scaleNote.textContent = k < 1 ? `Shown at ${Math.round(k * 100)}% of its size to fit here.` : '';
    }
    function draw(width) {
      const k = Math.min(1, Math.max(60, width - 20) / size.width);
      host.style.width = `${size.width}px`; host.style.height = `${size.height}px`; host.style.transform = k < 1 ? `scale(${k})` : 'none';
      fit.style.width = `${Math.floor(size.width * k)}px`; fit.style.height = `${Math.ceil(size.height * k)}px`;
      return k;
    }
    function resize() {
      size = S.recommend(measureRoot, source, config, now());
      sizeText.textContent = `${size.width} x ${size.height}`;
      place();
    }
    /** After any change: controls, address and preview at once; the size a moment later, once typing and dragging pause. */
    function refresh() {
      for (const f of syncs) f();
      const text = address();
      url.value = text; openLink.href = text;
      if (view) view.update(config); else view = S.mount(shadow, source, config);
      view.draw(now());
      win.clearTimeout(sizeTimer);
      if (size.width) sizeTimer = win.setTimeout(resize, 120); else resize();
    }
    function tick() {
      const t = now();
      view.draw(t);
      timer = win.setTimeout(tick, 1000 - (((t % 1000) + 1000) % 1000) + 5);
    }

    // ---- Opening and closing ----

    // The browser keeps focus inside a modal dialog and the page behind it inert; this also wraps Tab, so focus
    // does not go through the browser's own buttons between the last control and the first.
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
      const all = [...box.querySelectorAll('a[href], button, input, select, summary, [tabindex="0"]')].filter((n) => !n.disabled && n.checkVisibility());
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    let pressed = false; // closes on a click that both starts and ends on the backdrop
    box.addEventListener('pointerdown', (e) => { pressed = e.target === box; });
    box.addEventListener('click', (e) => { if (pressed && e.target === box) box.close(); pressed = false; });
    const onResize = () => place();
    box.addEventListener('close', () => {
      win.clearTimeout(timer); win.clearTimeout(sizeTimer); win.removeEventListener('resize', onResize);
      doc.documentElement.classList.remove('sm-lock');
      doc.documentElement.style.removeProperty('--sm-room');
      // A page at its very end can lose a few pixels while its scroll bar comes back.
      win.scrollTo({ left: place0[0], top: place0[1], behavior: 'instant' });
      say('');
      if (opener) opener.focus({ preventScroll: true });
    });

    return {
      element: box,
      get config() { return config; },
      open(from) {
        if (box.open) return;
        opener = from;
        const html = doc.documentElement;
        // The page behind does not scroll, and keeps the room its scroll bar took, so nothing there moves. (Padding,
        // because scrollbar-gutter would change what the page's own vw lengths come to.)
        place0 = [win.scrollX, win.scrollY];
        html.style.setProperty('--sm-room', `${win.innerWidth - html.clientWidth}px`);
        html.classList.add('sm-lock');
        box.showModal();
        win.addEventListener('resize', onResize);
        size = { width: 0, height: 0 };
        refresh(); tick();
        closeBtn.focus({ preventScroll: true });
      },
    };
  }

  const StreamerDialog = { create };
  if (typeof module === 'object' && module.exports) module.exports = StreamerDialog;
  else root.StreamerDialog = StreamerDialog;
})(typeof globalThis !== 'undefined' ? globalThis : this);
