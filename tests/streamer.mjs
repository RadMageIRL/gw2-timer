// Tests for Streamer Mode without a browser: the checks all RadMage Labs trackers share (tests/streamer-shared.mjs:
// the released files, the address format, the README's examples and table, the permanent timer ids), and GW2 Timer's
// source of timers, js/streamer-source.js, against js/schedule.js and the dataset. The dialog and the overlay page are
// checked in tests/smoke-streamer.mjs.
// Run alone with `node tests/streamer.mjs`, or through tests/run.mjs, once per time zone.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { coreTests, fileTests, readmeTests, sourceTests } from './streamer-shared.mjs';

const require = createRequire(import.meta.url);
const S = require('../js/streamer-core.js');
const Source = require('../js/streamer-source.js');
const Schedule = require('../js/schedule.js');
const DATA = require('../events-data.js');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = (p) => readFileSync(join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n  ${String(e.message).split('\n').join('\n  ')}`); }
}

// ---- What every RadMage Labs tracker checks (tests/streamer-shared.mjs, the same file in each) ----

fileTests(test, join(ROOT, 'js'));
coreTests(test, S);
readmeTests(test, S, Source, file('README.md'));
sourceTests(test, S, Source, { ids: JSON.parse(file('tests/fixtures/streamer-ids.json')), from: Date.UTC(2027, 0, 1), days: 8 });

// ---- GW2 Timer's timers ----

const HOUR = 3600000, DAY = 86400000;
const START = Date.UTC(2027, 0, 1, 0, 0, 0);
const rowsAt = (id, now, count = 1) => Source.rows(id, now, { options: {}, count });
const items = S.itemsOf(Source);
const UNSURE = ['secrets-of-the-weald', 'shackles-of-the-ancients', 'depths-of-cruelty', 'nexus-of-eternity'];

test('every event of the dataset is a timer under its own id, name and map, in the group of its kind', () => {
  for (const e of DATA.events) {
    const g = Source.groups.find((x) => x.id === e.kind), i = g && g.items.find((x) => x.id === e.id);
    assert.ok(i, e.id);
    assert.deepEqual([i.name, i.note], [e.name, e.map]);
  }
});
test('the address made by default', () => {
  assert.equal(S.serialize(S.defaults(Source), Source), 'v=1&events=all-world-boss,next-meta&layout=vertical&bg=transparent&font=20&brand=1');
});
test('each event: running inside its window, otherwise its next start, as js/schedule.js has them, every 7 minutes for 8 days and at each start and end', () => {
  for (const e of DATA.events) {
    const w = e.schedule.windowMin * 60000;
    const times = [];
    for (let t = START; t < START + 8 * DAY; t += 7 * 60000 + 13) times.push(t);
    for (let t = START, n = 0; n < 12; n++) { const s = Schedule.nextStart(e.schedule, t); times.push(s - 1, s, s + 1, s + w - 1, s + w, s + w + 1); t = s; }
    for (const t of times) {
      const [r, ...rest] = rowsAt(e.id, t);
      assert.equal(rest.length, 0);
      const on = Schedule.happening([e], t)[0], next = Schedule.nextStart(e.schedule, t);
      assert.deepEqual([r.state, r.until, r.name, r.detail], on ? ['on', on.end, e.name, e.map] : ['next', next, e.name, e.map], `${e.id} at ${new Date(t).toISOString()}`);
      assert.ok(r.until > t, 'never counts to a moment that has passed');
      if (on) assert.ok(on.start <= t && t < on.end);
    }
  }
});
test('the lists: what runs now first, then what starts next, in the order of the page, as many as asked for', () => {
  for (let t = START; t < START + 3 * DAY; t += 41 * 60000 + 7) {
    for (const [suffix, kind] of [['world-boss', 'world-boss'], ['meta', 'meta'], ['events', null]]) {
      const events = DATA.events.filter((e) => !kind || e.kind === kind);
      const now = Schedule.happening(events, t), next = Schedule.upcoming(events, t, 6 * HOUR);
      const want = (ws) => ws.slice(0, 10).map((w) => [w.event.name, w.start <= t ? 'on' : 'next', w.start <= t ? w.end : w.start]);
      const got = (id) => rowsAt(id, t, 10).map((r) => [r.name, r.state, r.until]);
      assert.deepEqual(got(`all-${suffix}`), want([...now, ...next]), `all-${suffix}`);
      assert.deepEqual(got(`next-${suffix}`), want(next), `next-${suffix}`);
      assert.equal(rowsAt(`next-${suffix}`, t, 10).length, 10, 'six hours ahead always hold ten');
      assert.equal(rowsAt(`all-${suffix}`, t, 2).length, 2);
      assert.ok(rowsAt(`next-${suffix}`, t, 10).every((r) => r.state === 'next' && r.until > t));
    }
  }
});
test('a time that is not sure is never shown as sure: Unverified on the four uncertain events, alone and in every list, and on no other', () => {
  assert.deepEqual(DATA.events.filter((e) => e.status === 'unverified' || e.status === 'disputed').map((e) => e.id).sort(), [...UNSURE].sort());
  for (const e of DATA.events) for (const t of [START, START + 5 * HOUR]) assert.equal(rowsAt(e.id, t)[0].tag, UNSURE.includes(e.id) ? 'Unverified' : '', e.id);
  const names = new Set(DATA.events.filter((e) => UNSURE.includes(e.id)).map((e) => e.name)); let seen = 0;
  for (let t = START; t < START + DAY; t += 30 * 60000) for (const id of ['all-events', 'next-events', 'all-meta', 'next-meta']) for (const r of rowsAt(id, t, 10)) { assert.equal(r.tag, names.has(r.name) ? 'Unverified' : '', r.name); if (r.tag) seen++; }
  assert.ok(seen > 50, String(seen));
  // An event that a game update may have moved says so until it is checked.
  const e = DATA.events.find((x) => x.status === 'documented'), was = e.status;
  try { e.status = 'recheck'; assert.equal(rowsAt(e.id, START)[0].tag, 'May have changed'); } finally { e.status = was; }
});
test('the resets and the day and night cycles are the page\'s own', () => {
  for (let t = START; t < START + 8 * DAY; t += 53 * 60000 + 11) {
    const daily = rowsAt('daily-reset', t)[0], weekly = rowsAt('weekly-reset', t)[0];
    assert.equal(daily.until, Math.floor(t / DAY) * DAY + DAY, '00:00 UTC');
    const w = new Date(weekly.until);
    assert.deepEqual([w.getUTCDay(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds()], [1, 7, 30, 0], 'Monday 07:30 UTC');
    assert.ok(weekly.until > t && weekly.until - t <= 7 * DAY);
    for (const c of DATA.cycles) {
      const p = Schedule.cyclePhase(c, t), [r] = rowsAt(`${c.id}-time`, t);
      assert.deepEqual([r.name, r.detail, r.until, r.state, r.word], [`${c.name}: ${p.phase}`, `Then ${p.next}`, p.end, 'info', 'ends in']);
    }
  }
});
test('every icon a timer names is one the overlay can draw, and every color of the dialog is one the page has', () => {
  for (const i of items) assert.ok(S.ICONS[i.icon], `${i.id}: ${i.icon}`);
  for (let t = START; t < START + DAY; t += 10 * 60000) for (const c of DATA.cycles) assert.ok(S.ICONS[rowsAt(`${c.id}-time`, t)[0].icon]);
  const css = file('style.css');
  for (const [k, v] of Object.entries(Source.theme)) assert.ok(css.includes(`${/^var\((--[a-z0-9-]+)\)$/.exec(v)[1]}:`), `${k}: ${v}`);
});
test('the overlay page: kept out of search, nothing but its own files, the version and data revision of the page, a strict policy', () => {
  const page = file('overlay.html'), index = file('index.html');
  assert.ok(page.includes('<meta name="robots" content="noindex">'));
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)[1];
  assert.equal(csp, "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'");
  const ask = (html, f) => new RegExp(`"${f.replace(/[.]/g, '\\.')}(\\?[^"]*)"`).exec(html)?.[1];
  const files = [...page.matchAll(/(?:src|href)="([^"?]+)\?[^"]*"/g)].map((m) => m[1]);
  assert.deepEqual(files, ['overlay.css', 'events-data.js', 'js/schedule.js', 'js/clock.js', 'js/streamer-core.js', 'js/streamer-source.js', 'js/overlay.js']);
  assert.equal(ask(page, 'events-data.js'), ask(index, 'events-data.js'), 'the same data revision as the page');
  for (const f of files.filter((x) => x !== 'events-data.js')) assert.equal(ask(page, f), ask(index, 'js/app.js'), `${f}: the same version as the page`);
  assert.ok(!/https?:\/\//.test(page), 'no address of another site');
  for (const f of ['js/streamer-core.js', 'js/streamer-source.js', 'js/streamer-dialog.js', 'js/overlay.js']) assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(file(f)), `${f} saves nothing`);
});
test('the page loads none of it until Streamer Mode is opened', () => {
  const index = file('index.html');
  assert.ok(!/streamer-(core|source|dialog)\.js|overlay\.(js|css|html)/.test(index));
  assert.equal(index.split('data-streamer aria-haspopup="dialog"').length - 1, 2, 'the header and the footer');
  assert.ok(file('js/app.js').includes("const STREAMER_FILES = ['js/streamer-core.js', 'js/streamer-source.js', 'js/streamer-dialog.js'];"));
});
test('an address that is too long is not read at all, and of a setting given twice the first counts', () => {
  const long = S.parse(`?events=daily-reset&font=30&x=${'y'.repeat(S.MAX_QUERY)}`, Source);
  assert.deepEqual([long.config, long.problems.length], [S.defaults(Source), 1]);
  assert.equal(S.parse(`?events=daily-reset&font=30&x=${'y'.repeat(S.MAX_QUERY - 40)}`, Source).config.font, 30);
  const twice = S.parse('?font=30&font=40&events=daily-reset&events=weekly-reset', Source).config;
  assert.deepEqual([twice.font, twice.events], [30, ['daily-reset']]);
});
test('each script sets one global of its own and needs no page to load', () => {
  for (const [f, name] of [['js/streamer-core.js', 'Streamer'], ['js/streamer-dialog.js', 'StreamerDialog']]) {
    const ctx = {}; vm.runInNewContext(file(f), ctx);
    assert.deepEqual(Object.keys(ctx), [name]);
  }
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
