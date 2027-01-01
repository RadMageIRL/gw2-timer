// Streamer Mode: the checks every tracker shares. Like the three files they test, this file is the same in every
// RadMage Labs tracker. Each tracker's own checks (its timers against its schedule code) stand beside it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The shared files as released. A fix is made once, goes to every tracker, and changes these. */
const FILES = { 'streamer-core.js': 'fd83ec0672b5dcf95d77afafdedc9d7d71b67fc702861ecd1f27c3fa5bd3b162', 'streamer-dialog.js': 'bf2894fdb69a97fb93396af88ffd57c8aac411d0ea091abf877738f617982824', 'overlay.js': 'e2a7aea81b474f94e6579b23d95e5261da80d96d8c39afdd31dd50356880e982' };
/** What starts the overlay page where nothing is bundled. */
export const SHARED = Object.keys(FILES);

/** `dir`: where the shared files are. `names`: which of them this tracker has. */
export function fileTests(test, dir, names = SHARED) {
  test('Streamer Mode: the shared files are the ones released for every tracker', () => {
    for (const f of names) assert.equal(createHash('sha256').update(readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n')).digest('hex'), FILES[f], f);
  });
}

const MIN = 60000, T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
function fake(rows = () => [{ state: 'next', until: T0 + 10 * MIN }]) {
  return {
    id: 'fake', name: 'Fake Tracker', accent: 'd6a64f', defaults: ['a', 'b'],
    options: [{ id: 'region', name: 'Region', values: [{ id: 'us', name: 'US' }, { id: 'eu', name: 'EU' }], def: 'us' }],
    groups: [{ id: 'g1', name: 'One', items: [{ id: 'a', name: 'Alpha', icon: 'boss' }, { id: 'b', name: 'Beta' }] }, { id: 'g2', name: 'Two', items: [{ id: 'list', name: 'All', list: true }] }],
    rows,
  };
}

/** The address format and the overlay's rows. `S`: streamer-core.js. */
export function coreTests(run, S) {
  const test = (name, fn) => run(`Streamer Mode: ${name}`, fn);

  test('an address without settings has the version 1 defaults', () => {
    const { config, problems } = S.parse('', fake());
    assert.deepEqual(problems, []);
    assert.deepEqual(config, { events: ['a', 'b'], options: { region: 'us' }, layout: 'vertical', bg: 'transparent', bgcolor: '0b0d12', opacity: 60, font: 20, color: 'ffffff', accent: 'd6a64f',
      gap: 8, pad: 8, labels: true, details: true, icons: true, heading: false, fx: 'shadow', rows: 3, brand: true });
  });

  test('the address of the brief is read as written', () => {
    const src = fake(); src.groups[0].items.push({ id: 'helltide', name: 'Helltide' }, { id: 'world-boss', name: 'World Boss' });
    const { config, problems } = S.parse('?v=1&events=helltide,world-boss&layout=vertical&bg=transparent&font=18&brand=1', src);
    assert.deepEqual(problems, []);
    assert.deepEqual([config.events, config.layout, config.bg, config.font, config.brand], [['helltide', 'world-boss'], 'vertical', 'transparent', 18, true]);
  });

  test('every setting survives a round trip, and equal settings give one address', () => {
    const src = fake();
    const config = { events: ['list', 'a'], options: { region: 'eu' }, layout: 'horizontal', bg: 'semi', bgcolor: '102030', opacity: 35, font: 31, color: 'ffeedd', accent: '00ff88',
      gap: 3, pad: 0, labels: false, details: false, icons: false, heading: true, fx: 'outline', rows: 5, brand: false };
    const q = S.serialize(config, src), back = S.parse(`?${q}`, src);
    assert.deepEqual(back, { config, problems: [] });
    assert.equal(S.serialize(back.config, src), q);
  });

  test('a short address leaves out what has its default, and always says version, timers, layout, background, size and branding', () => {
    const src = fake();
    assert.equal(S.serialize(S.defaults(src), src), 'v=1&events=a,b&region=us&layout=vertical&bg=transparent&font=20&brand=1');
  });

  test('every allowed value of every setting survives a round trip', () => {
    const src = fake();
    for (const p of S.PARAMS) {
      const values = p.type === 'choice' ? p.values : p.type === 'bool' ? [true, false] : p.type === 'color' ? ['000000', 'ffffff', '12ab9f'] : [p.min, p.min + 1, p.max];
      for (const v of values) {
        const c = S.defaults(src); c[p.key] = v;
        assert.deepEqual(S.parse(S.serialize(c, src), src), { config: c, problems: [] }, `${p.key}=${v}`);
      }
    }
  });

  test('bad values fall back to the default, numbers to the nearest allowed, and each one is reported', () => {
    const r = S.parse('?layout=diagonal&bg=%3Cscript%3E&font=9999&opacity=-5&gap=ten&color=red&accent=%23abc&brand=maybe&region=asia', fake());
    assert.deepEqual([r.config.layout, r.config.bg, r.config.font, r.config.opacity, r.config.gap, r.config.color, r.config.accent, r.config.brand, r.config.options.region],
      ['vertical', 'transparent', 72, 0, 8, 'ffffff', 'aabbcc', true, 'us']);
    assert.deepEqual(r.problems.map((p) => p.param).sort(), ['bg', 'brand', 'color', 'font', 'gap', 'layout', 'opacity', 'region']);
  });

  test('unknown timers are left out, doubles count once, and an address with none left has none', () => {
    const src = fake();
    assert.deepEqual(S.parse('?events=b,nope,a,b,,A', src).config.events, ['b', 'a']);
    assert.deepEqual(S.parse('?events=b,nope,a', src).problems, [{ param: 'events', value: 'nope', reason: 'is not a timer of this tracker' }]);
    assert.deepEqual(S.parse('?events=nope', src).config.events, []);
    assert.deepEqual(S.parse('?events=', src).config.events, []);
  });

  test('unknown settings and a newer version do not break an address', () => {
    const r = S.parse('?v=2&events=a&sparkles=9&utm_source=x', fake());
    assert.deepEqual(r.config.events, ['a']);
    assert.deepEqual(r.problems.map((p) => p.param), ['v']);
  });

  test('hostile addresses never throw and never pass their text on', () => {
    const src = fake(), known = new Set(['a', 'b', 'list']);
    for (const q of ['?__proto__=1&constructor=2', '?events=__proto__,constructor,toString', '?events=%E0%A4%A', `?events=${'x,'.repeat(5000)}`, '?color=%00%00%00', '?font=1e9', '?font=NaN', '?font=Infinity', '?=&&&==', '?region=__proto__', null, undefined, 42]) {
      const { config } = S.parse(q, src);
      assert.ok(config.events.every((id) => known.has(id)), String(q).slice(0, 40));
      for (const p of S.PARAMS) {
        if (p.type === 'int') assert.ok(Number.isInteger(config[p.key]) && config[p.key] >= p.min && config[p.key] <= p.max, `${p.key} for ${String(q).slice(0, 40)}`);
        if (p.type === 'color') assert.match(config[p.key], /^[0-9a-f]{6}$/);
        if (p.type === 'choice') assert.ok(p.values.includes(config[p.key]));
      }
      assert.ok(['us', 'eu'].includes(config.options.region));
    }
  });

  test('an overlay holds at most MAX_EVENTS timers', () => {
    const src = fake(); src.groups[0].items = Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, name: `E${i}` }));
    assert.equal(S.parse(`?events=${src.groups[0].items.map((i) => i.id).join(',')}`, src).config.events.length, S.MAX_EVENTS);
  });

  test('countdown text rounds seconds up and changes form at an hour and a day', () => {
    assert.deepEqual([0, 1, 1000, 59001, 3599000, 3600000, 86399000, 86400000, 2 * 86400000 + 4 * 3600000 + 5].map(S.countdown), ['0:00', '0:01', '0:01', '1:00', '59:59', '1:00:00', '23:59:59', '1d 00h', '2d 04h']);
    assert.equal(S.countdown(-5000), '0:00');
  });

  test('rows are asked for again when one changes, not every second', () => {
    let asked = 0;
    const at = S.model(fake((id, now) => { asked++; return [now < T0 + 10 * MIN ? { state: 'next', until: T0 + 10 * MIN } : { state: 'on', until: T0 + 25 * MIN }]; }), { ...S.defaults(fake()), events: ['a'] });
    for (let t = T0 + 9 * MIN + 30000; t < T0 + 10 * MIN; t += 1000) assert.equal(at(t)[0].state, 'next');
    assert.equal(asked, 1);
    const [now] = at(T0 + 10 * MIN);
    assert.deepEqual([now.state, now.word, now.count, asked], ['on', 'ends in', '15:00', 2]);
  });

  test('a clock that jumps back gets fresh rows', () => {
    const at = S.model(fake((id, now) => [{ state: 'info', text: String(now) }]), { ...S.defaults(fake()), events: ['a'] });
    at(T0 + 1000);
    assert.equal(at(T0 - 500000)[0].count, String(T0 - 500000));
  });

  test('a timer that throws says so and leaves the others alone', () => {
    const warn = console.warn; console.warn = () => {};
    try {
      const at = S.model(fake((id) => { if (id === 'a') throw new Error('broken'); return [{ state: 'next', until: T0 + MIN }]; }), S.defaults(fake()));
      assert.deepEqual(at(T0).map((r) => [r.id, r.count]), [['a', 'Unavailable'], ['b', '1:00']]);
    } finally { console.warn = warn; }
  });

  test('a list timer gives as many rows as the address asks for, others one', () => {
    const counts = {};
    const src = fake((id, now, { count }) => { counts[id] = count; return [{ state: 'info', text: 'x' }]; });
    S.model(src, { ...S.defaults(src), events: ['a', 'list'], rows: 4 })(T0);
    assert.deepEqual(counts, { a: 1, list: 4 });
  });

  test('a tag such as Predicted reaches the row in every layout', () => {
    const src = fake(() => [{ state: 'next', until: T0 + MIN, tag: 'Predicted' }]);
    for (const layout of S.LAYOUTS) assert.equal(S.model(src, { ...S.defaults(src), layout })(T0)[0].tag, 'Predicted');
  });
}

/** The README against the code. `readme`: its text. */
export function readmeTests(run, S, Source, readme) {
  run('Streamer Mode: every overlay address in the README is a good one, and its table has every setting with its default', () => {
    const part = /^## Streamer Mode\r?\n([\s\S]*?)^## /m.exec(readme)[1], addresses = [...part.matchAll(/overlay\.html(\?[^\s>)`]+)/g)].map((m) => m[1]);
    assert.ok(addresses.length >= 3);
    for (const a of addresses) assert.deepEqual(S.parse(a, Source).problems, [], a);
    const rows = new Map([...part.matchAll(/^\| `(\w+)` \| (.+?) \| (.+?) \| .+ \|\r?$/gm)].map((m) => [m[1], m.slice(2)])), d = S.defaults(Source), known = new Set(S.itemsOf(Source).map((i) => i.id));
    assert.deepEqual([...rows.keys()].sort(), ['v', 'events', ...(Source.options || []).map((o) => o.id), ...S.PARAMS.map((p) => p.key)].sort());
    for (const p of S.PARAMS) if (p.key !== 'accent') assert.equal(rows.get(p.key)[1], `\`${typeof p.def === 'boolean' ? Number(p.def) : p.def}\``, p.key); else assert.equal(d.accent, Source.accent);
    for (const p of S.PARAMS) assert.equal(rows.get(p.key)[0], p.type === 'choice' ? p.values.map((v) => `\`${v}\``).join(', ') : p.type === 'bool' ? '`1`, `0`' : p.type === 'int' ? `${p.min} to ${p.max}` : rows.get('color')[0], p.key);
    for (const o of Source.options || []) assert.deepEqual(rows.get(o.id), [o.values.map((v) => `\`${v.id}\``).join(', '), `\`${o.def}\``], o.id);
    for (const [, list] of part.slice(part.indexOf('The timers, by id:')).split('### ')[0].matchAll(/^- \*\*[^*]+\*\*((?:.|\r?\n {2})*)/gm)) for (const [, id] of list.matchAll(/`([a-z0-9-]+)`/g)) assert.ok(known.has(id) || (id.endsWith('-') && [...known].some((k) => k.startsWith(id))), id);
  });
}

const COMBINATIONS = (options = []) => options.reduce((all, o) => all.flatMap((c) => o.values.map((v) => ({ ...c, [o.id]: v.id }))), [{}]);
const shown = (rows) => JSON.stringify(rows.map((r) => [r.name, r.detail, r.tag, r.icon, r.state, r.word, r.until]));

/**
 * What holds for any tracker's source. `ids`: the timer ids as released. `from`: where the walk through time
 * starts, `days` how long it is and `step` how far apart its looks are.
 */
export function sourceTests(run, S, Source, { ids, from, days = 2, step = 11 * MIN + 7000, sample = () => true }) {
  const test = (name, fn) => run(`Streamer Mode: ${name}`, fn);
  const items = S.itemsOf(Source), combos = COMBINATIONS(Source.options), fits = (id, options) => !Source.available || Source.available(id, options);

  test('timer ids are permanent, because they stand in addresses people have saved: add new ones, never rename or remove', () => {
    assert.deepEqual(items.map((i) => i.id).sort(), [...ids].sort());
    assert.equal(new Set(items.map((i) => i.id)).size, items.length, 'unique');
    for (const { id, name, icon } of items) { assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/); assert.ok(name && name.trim() === name, id); assert.ok(!icon || S.ICONS[icon], `${id}: icon ${icon}`); }
  });

  test('the first overlay a visitor sees has timers this tracker has, and its address says them', () => {
    const c = S.defaults(Source); assert.ok(c.events.length); assert.deepEqual(c.events, Source.defaults);
    assert.deepEqual(S.parse(S.serialize(c, Source), Source), { config: c, problems: [] });
    for (const o of Source.options || []) assert.ok(o.values.some((v) => v.id === o.def), o.id);
  });

  test('every timer says something sensible at any time, for every option', () => {
    for (const options of combos) for (const { id, list } of items) {
      if (!fits(id, options)) continue;
      for (let k = 0; k < 6; k++) {
        const now = from + Math.round(k * days * 86400000 / 6.1) + k * 1234, rows = Source.rows(id, now, { options, count: 4 }), at = `${id} ${JSON.stringify(options)} ${new Date(now).toISOString()}`;
        assert.ok(rows.length >= 1 && rows.length <= (list ? 4 : 1), `${at}: ${rows.length} rows`);
        for (const r of rows) {
          assert.ok(['on', 'next', 'info', 'none'].includes(r.state), `${at}: ${r.state}`);
          // Without a known end it says so in words, and when it has to be asked again.
          if (r.state === 'on' || r.state === 'next') assert.ok(r.until > now || (r.until === undefined && r.text && r.change > now), `${at}: until ${r.until}`);
          if (r.change !== undefined) assert.ok(r.change > now, `${at}: change ${r.change}`);
          for (const t of [r.name, r.detail, r.tag, r.word, r.text]) assert.ok(t === undefined || t === null || (typeof t === 'string' && !/undefined|null|NaN|\[object/.test(t)), `${at}: ${t}`);
        }
      }
    }
  });

  test('an overlay left running says the same as one just opened, at every step of the way', () => {
    const options = S.defaults(Source).options;
    for (const { id } of items.filter((i) => fits(i.id, options)).filter(sample)) {
      const config = { ...S.defaults(Source), events: [id], rows: 3 }, running = S.model(Source, config);
      for (let t = from; t < from + days * 86400000; t += step) {
        const a = shown(running(t)), b = shown(S.model(Source, config)(t));
        if (a !== b) assert.fail(`${id} at ${new Date(t).toISOString()}: running ${a}, just opened ${b}`);
      }
    }
  });
}
