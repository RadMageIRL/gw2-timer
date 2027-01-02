// Unit tests, data rules and house checks. Run with `node tests/run.mjs`; no dependencies.
// Reference values come from sources independent of js/schedule.js: start times decoded by separate
// Python code from the wiki's event timer data, the wiki's World boss grid, and the official API.
// The time-zone tests in tests/tz.mjs run at the end, once per zone, as child processes.
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync, mkdtempSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const S = require('../js/schedule.js');
const Store = require('../js/store.js');
const News = require('../js/news.js');
const Clock = require('../js/clock.js');
const DATA = require('../events-data.js');
const D = await import('../tools/lib/dataset.mjs');
const { buildEvents } = await import('../tools/build-events.mjs');
const { recordReview, scanText, terms, patchId, feedItems, wikiIds, fetchVerdict, verdictText } = await import('../tools/patch-review.mjs');
const { recordEvidence, deltaMinutes } = await import('../tools/verify.mjs');
const { report } = await import('../tools/verification-report.mjs');
const { checkWaypoints } = await import('../tools/check-waypoints.mjs');
const { SITE_FILES } = await import('../tools/build.mjs');
const { tooSlow, median } = await import('./lib/speed.mjs');
const Reminders = createRequire(import.meta.url)('../js/reminders.js');
const { renderEventIndex, applyEventIndex, currentEventIndex, cadence, START: EVENT_INDEX_START } = await import('../tools/lib/event-index.mjs');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n  ${String(e.message).split('\n').join('\n  ')}`); }
}
const file = (p) => readFileSync(join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(file(p));
const copy = (v) => JSON.parse(JSON.stringify(v));
const utc = (iso) => Date.parse(iso);
const MIN = 60000, DAY = 86400000;
const EV = new Map(DATA.events.map((e) => [e.id, e]));
const dayStart = utc('2026-10-25T00:00:00Z');
const minutesOfDay = (ms) => Math.round((ms - Math.floor(ms / DAY) * DAY) / MIN);

const SOURCE = json('data/schedule.source.json');
const PATCHES = json('data/patches.json');
const LOCK = json('data/schedule.lock.json');

// ---- Engine against the golden vectors ----

const GOLDEN = json('tests/fixtures/wiki-v5.4-day.json').events;
for (const date of ['2026-10-20', '2026-10-25', '2026-11-01']) {
  test(`every event starts on ${date} at the times decoded from the wiki data (35 events)`, () => {
    const d0 = utc(`${date}T00:00:00Z`);
    let checked = 0;
    for (const e of DATA.events) {
      const starts = S.occurrences(e.schedule, d0, d0 + DAY).filter((s) => s >= d0).map((s) => minutesOfDay(s));
      assert.deepEqual(starts, GOLDEN[e.id].starts, e.id);
      assert.equal(e.schedule.windowMin, GOLDEN[e.id].windowMin, `${e.id} window`);
      checked++;
    }
    assert.equal(checked, 35);
  });
}

test('the 13 core world bosses match the World boss page grid, start for start', () => {
  const grid = json('tests/fixtures/wiki-world-boss-grid.json').bosses;
  const name = { 'inquest-golem-mark-ii': 'Golem Mark II', 'triple-trouble': 'Evolved Jungle Wurm' };
  const core = DATA.events.filter((e) => e.kind === 'world-boss' && e.region === 'core');
  assert.equal(core.length, 13);
  for (const e of core) {
    const hm = S.occurrences(e.schedule, dayStart, dayStart + DAY).filter((s) => s >= dayStart).map((s) => new Date(s).toISOString().slice(11, 16));
    assert.deepEqual(hm, grid[name[e.id] || e.name].slice().sort(), e.id);
  }
});

test('day and night phases start where the wiki data puts them, for all three cycles', () => {
  for (const c of DATA.cycles) {
    for (const p of c.phases) {
      const want = GOLDEN[`cycle:${c.id}`][p.name].map((m) => m % 120);
      assert.ok(want.includes(p.startMin), `${c.id} ${p.name}`);
      assert.equal(S.cyclePhase(c, dayStart + p.startMin * MIN).phase, p.name, `${c.id} ${p.name} at its start`);
    }
  }
});

// ---- Engine behavior ----

test('a window is open from its start up to, not including, its end', () => {
  const teq = EV.get('tequatl-the-sunless').schedule;
  assert.deepEqual(S.currentWindow(teq, utc('2026-10-25T00:00:00Z')), { start: utc('2026-10-25T00:00:00Z'), end: utc('2026-10-25T00:30:00Z') });
  assert.notEqual(S.currentWindow(teq, utc('2026-10-25T00:29:59Z')), null);
  assert.equal(S.currentWindow(teq, utc('2026-10-25T00:30:00Z')), null);
  assert.equal(S.currentWindow(teq, utc('2026-10-24T23:59:59Z')), null);
});

test("a window that crosses midnight UTC is still open after midnight (Dragon's Stand 23:30 to 01:30)", () => {
  const ds = EV.get('dragons-stand').schedule;
  const w = S.currentWindow(ds, utc('2026-10-26T00:05:00Z'));
  assert.deepEqual(w, { start: utc('2026-10-25T23:30:00Z'), end: utc('2026-10-26T01:30:00Z') });
  const before = S.happening([EV.get('dragons-stand')], utc('2026-10-26T01:29:59Z'));
  assert.deepEqual(before.map((i) => i.start), [utc('2026-10-25T23:30:00Z')]);
  // Its window is as long as its period, so at 01:30 the old window has closed and the next one opens.
  const at = S.happening([EV.get('dragons-stand')], utc('2026-10-26T01:30:00Z'));
  assert.deepEqual(at.map((i) => i.start), [utc('2026-10-26T01:30:00Z')]);
});

test('a daily list wraps to the next UTC day after its last start (Karka Queen 23:00, then 02:00)', () => {
  const kq = EV.get('karka-queen').schedule;
  assert.equal(S.nextStart(kq, utc('2026-10-25T23:00:00Z')), utc('2026-10-26T02:00:00Z'));
  assert.equal(S.nextStart(kq, utc('2026-10-25T22:59:59Z')), utc('2026-10-25T23:00:00Z'));
});

test('the next start is strictly after now, even at the exact start instant', () => {
  const sv = EV.get('svanir-shaman-chief').schedule;
  assert.equal(S.nextStart(sv, utc('2026-10-25T00:15:00Z')), utc('2026-10-25T02:15:00Z'));
  assert.equal(S.nextStart(sv, utc('2026-10-25T00:14:59.999Z')), utc('2026-10-25T00:15:00Z'));
});

test('Coming up holds starts after now up to and including the end of the span', () => {
  const now = utc('2026-10-25T00:15:00Z');
  const list = S.upcoming([EV.get('svanir-shaman-chief')], now, 2 * 60 * MIN);
  assert.deepEqual(list.map((i) => i.start), [utc('2026-10-25T02:15:00Z')]);
  assert.equal(S.upcoming([EV.get('svanir-shaman-chief')], now, 2 * 60 * MIN - 1).length, 0);
});

test('Coming up is in time order, ties by name', () => {
  const list = S.upcoming(DATA.events, utc('2026-10-25T23:50:00Z'), 30 * MIN);
  for (let i = 1; i < list.length; i++) {
    assert.ok(list[i - 1].start < list[i].start || (list[i - 1].start === list[i].start && list[i - 1].event.name.localeCompare(list[i].event.name) <= 0));
  }
  assert.deepEqual(list.filter((i) => i.start === utc('2026-10-26T00:00:00Z')).map((i) => i.event.id).sort(),
    ['admiral-taidha-covington', 'defense-of-amnytas', 'kaineng-blackout', 'tequatl-the-sunless']);
});

test('for every event over a week, next start is after now and the open window contains now', () => {
  let t = utc('2026-10-25T00:00:00Z') + 7;
  for (let i = 0; i < 2000; i++, t += 5 * 60000 + 13007) {
    for (const e of DATA.events) {
      const n = S.nextStart(e.schedule, t);
      assert.ok(n > t && n - t <= DAY, `${e.id} next`);
      const w = S.currentWindow(e.schedule, t);
      if (w) assert.ok(w.start <= t && t < w.end, `${e.id} window`);
    }
  }
});

test('Tyria is night at 19:47 UTC and dawn comes at 20:25; Cantha is day at 00:40', () => {
  const tyria = DATA.cycles.find((c) => c.id === 'tyria'), cantha = DATA.cycles.find((c) => c.id === 'cantha');
  const p = S.cyclePhase(tyria, utc('2026-10-25T19:47:00Z'));
  assert.deepEqual([p.phase, p.end, p.next], ['Night', utc('2026-10-25T20:25:00Z'), 'Dawn']);
  assert.equal(S.cyclePhase(tyria, utc('2026-10-25T00:27:00Z')).phase, 'Dawn');
  assert.equal(S.cyclePhase(tyria, utc('2026-10-25T01:40:00Z')).phase, 'Dusk');
  assert.equal(S.cyclePhase(cantha, utc('2026-10-25T00:40:00Z')).phase, 'Day');
  assert.equal(S.cyclePhase(cantha, utc('2026-10-25T00:39:59Z')).phase, 'Dawn');
});

test('the daily reset is the next 00:00 UTC, the day after when it is exactly midnight', () => {
  const daily = DATA.resets.find((r) => r.id === 'daily').rule;
  assert.equal(S.nextReset(daily, utc('2026-10-25T23:59:59Z')), utc('2026-10-26T00:00:00Z'));
  assert.equal(S.nextReset(daily, utc('2026-10-26T00:00:00Z')), utc('2026-10-27T00:00:00Z'));
});

test('the weekly reset is Monday 07:30 UTC', () => {
  const weekly = DATA.resets.find((r) => r.id === 'weekly').rule;
  assert.equal(S.nextReset(weekly, utc('2026-10-25T18:00:00Z')), utc('2026-10-26T07:30:00Z')); // Sunday
  assert.equal(S.nextReset(weekly, utc('2026-10-26T07:29:59Z')), utc('2026-10-26T07:30:00Z'));
  assert.equal(S.nextReset(weekly, utc('2026-10-26T07:30:00Z')), utc('2026-11-02T07:30:00Z'));
  assert.equal(new Date(S.nextReset(weekly, utc('2026-12-31T12:00:00Z'))).getUTCDay(), 1);
});

test('an override replaces only the offset of an adjustable event', () => {
  const sh = EV.get('shackles-of-the-ancients');
  const o = S.applyOverride(sh, 70);
  assert.deepEqual([o.schedule.offsetMin, o.schedule.periodMin, o.schedule.windowMin, o.adjusted], [70, 120, 25, true]);
  assert.equal(sh.schedule.offsetMin, 75);
  const teq = EV.get('tequatl-the-sunless');
  assert.equal(S.applyOverride(teq, 5), teq);
});

test('nudging wraps around the period in both directions', () => {
  assert.equal(S.nudge(0, -5, 120), 115);
  assert.equal(S.nudge(117, 5, 120), 2);
  assert.equal(S.nudge(75, -5, 120), 70);
});

test('rule text names the period, the first start and UTC', () => {
  assert.equal(S.ruleText(EV.get('shackles-of-the-ancients').schedule), 'every 2 h from 01:15 UTC');
  assert.equal(S.ruleText(EV.get('depths-of-cruelty').schedule), 'every 3 h from 02:00 UTC');
  assert.equal(S.ruleText(EV.get('tequatl-the-sunless').schedule), 'daily at 00:00, 03:00, 07:00, 11:30, 16:00, 19:00 UTC');
});

test('with overlapping windows (a schedule the build refuses), the open window is the most recent one', () => {
  // Pins the engine's contract for the one case the data rules keep out, so it cannot drift unseen.
  const daily = { type: 'daily', startsUtc: [0, 10], windowMin: 30 };
  assert.deepEqual(S.currentWindow(daily, utc('2026-10-25T00:15:00Z')), { start: utc('2026-10-25T00:10:00Z'), end: utc('2026-10-25T00:40:00Z') });
  const every = { type: 'every', periodMin: 60, offsetMin: 0, windowMin: 90 };
  assert.equal(S.currentWindow(every, utc('2026-10-25T01:20:00Z')).start, utc('2026-10-25T01:00:00Z'));
});

test('the status summary counts every status and lists the uncertain events, disputed first', () => {
  const sum = S.statusSummary(DATA.events);
  assert.deepEqual(sum.counts, { documented: 31, confirmed: 0, disputed: 2, unverified: 2, recheck: 0 });
  assert.equal(sum.total, 35);
  // By status, then by name: "Convergence: Nexus of Eternity" sorts before "Depths of Cruelty".
  assert.deepEqual(sum.uncertain.map((e) => e.id), ['secrets-of-the-weald', 'shackles-of-the-ancients', 'nexus-of-eternity', 'depths-of-cruelty']);
  const flagged = DATA.events.map((e) => (e.id === 'octovine' ? { ...e, status: 'recheck' } : e.id === 'tequatl-the-sunless' ? { ...e, status: 'confirmed' } : e));
  const f = S.statusSummary(flagged);
  assert.deepEqual([f.counts.documented, f.counts.confirmed, f.counts.recheck], [29, 1, 1]);
  assert.equal(f.uncertain[f.uncertain.length - 1].id, 'octovine');
  // A status the page does not know is uncertain, never quietly documented.
  const odd = S.statusSummary([{ ...DATA.events[0], status: 'mystery' }]);
  assert.deepEqual([odd.counts.mystery, odd.counts.documented, odd.uncertain.length], [1, 0, 1]);
});

test('durations read as seconds, minutes, hours or days and never go negative', () => {
  assert.deepEqual([0, 59999, 61000, 3600000, 3661000, 2 * DAY + 3 * 3600000, -5000].map(S.duration),
    ['0s', '59s', '1m 01s', '1h 00m', '1h 01m', '2d 3h', '0s']);
});

// ---- The dataset ----

test('the dataset passes every build rule and the generated files are current', () => {
  assert.deepEqual(D.validate(SOURCE, PATCHES, LOCK), []);
  const r = buildEvents({ check: true, log: () => {} });
  assert.ok(r.ok, (r.errors || []).join('\n'));
});

test('the dataset holds 35 events: 15 world bosses and 20 meta-events', () => {
  assert.equal(DATA.events.length, 35);
  assert.equal(DATA.events.filter((e) => e.kind === 'world-boss').length, 15);
  assert.equal(DATA.events.filter((e) => e.kind === 'meta').length, 20);
});

test("the world bosses are exactly the API's daily world boss list", () => {
  const api = json('tests/fixtures/api-worldbosses.json').ids;
  assert.deepEqual(SOURCE.events.filter((e) => e.kind === 'world-boss').map((e) => e.apiId).sort(), api.slice().sort());
});

test('statuses start as 31 documented, 2 disputed, 2 unverified and the four adjustable events are those four', () => {
  const count = (s) => SOURCE.events.filter((e) => e.verification.status === s).length;
  assert.deepEqual([count('documented'), count('disputed'), count('unverified'), count('confirmed'), count('recheck')], [31, 2, 2, 0, 0]);
  assert.deepEqual(DATA.events.filter((e) => e.adjustable).map((e) => e.id).sort(),
    ['depths-of-cruelty', 'nexus-of-eternity', 'secrets-of-the-weald', 'shackles-of-the-ancients']);
  assert.deepEqual(SOURCE.events.filter((e) => e.verification.status === 'disputed').map((e) => e.id).sort(), ['secrets-of-the-weald', 'shackles-of-the-ancients']);
});

test('every waypoint matches the official API: id, name, map and the chat link itself', () => {
  const pois = json('tests/fixtures/api-waypoints.json').pois;
  const idx = new Map(Object.entries(pois).map(([k, v]) => [Number(k), { name: v.name, type: v.type, chat: v.chat_link, map: v.map }]));
  const bad = checkWaypoints(SOURCE, idx).filter((r) => r.problems.length);
  assert.deepEqual(bad, []);
});

test('chat links decode to their waypoint ids and malformed ones are refused', () => {
  assert.equal(D.decodeChat('[&BNABAAA=]'), 464);
  assert.equal(D.decodeChat('[&BKgBAAA=]'), 424);
  for (const bad of ['', 'BNABAAA=', '[&AdsBAAA=]', '[&BNABAAAA]', null]) assert.equal(D.decodeChat(bad), null, String(bad));
});

test('the page data carries no evidence or maintenance internals', () => {
  const text = file('events-data.js');
  for (const word of ['evidence', 'lastReviewedPatch', 'sighting', 'needsInGameCheck', 'qjv']) assert.ok(!text.includes(word), word);
});

// ---- The build rules, each shown failing on a broken copy ----

// Dates for evidence and reviews added in these tests: always after everything the data holds, so a
// data update (a later review, a later source check) never breaks them.
const dayAfter = (d, n = 1) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const NEWEST = [SOURCE.meta.verifiedOn, SOURCE.meta.reviewedOn, SOURCE.meta.reviewedThroughPatch].sort().pop();
const NEXT_PATCH = dayAfter(NEWEST, 1), NEXT_DAY = dayAfter(NEWEST, 2), DAY_AFTER = dayAfter(NEWEST, 3);

const errorsAfter = (mutate) => { const s = copy(SOURCE); mutate(s); return D.validate(s, PATCHES, LOCK).join('\n'); };
const ev = (s, id) => s.events.find((e) => e.id === id);

test('documented with only one agreeing source is refused', () => {
  // Secrets of the Weald has one agreeing source (the wiki) and one disagreeing (qjv).
  const out = errorsAfter((s) => { const e = ev(s, 'secrets-of-the-weald'); e.verification.status = 'documented'; e.verification.needsInGameCheck = false; e.adjustable = false; });
  assert.match(out, /event secrets-of-the-weald: documented needs two agreeing sources, has 1/);
});
test('confirmed without an in-game check is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').verification.status = 'confirmed'; }), /confirmed needs an agreeing in-game check/);
});
test('an unverified event that does not need an in-game check is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'depths-of-cruelty').verification.needsInGameCheck = false; }), /needsInGameCheck must be true for unverified/);
});
test('adjustable on a documented event is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').adjustable = true; }), /adjustable only on an every schedule/);
});
test('a chat link for another waypoint is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').waypoint.chat = '[&BNABAAA=]'; }), /chat link is waypoint 464/);
});
test('an unsorted daily list is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'karka-queen').schedule.startsUtc = [360, 120, 630, 900, 1080, 1380]; }), /sorted/);
});
test('a daily list whose windows overlap is refused, across midnight too', () => {
  assert.match(errorsAfter((s) => { ev(s, 'karka-queen').schedule.windowMin = 200; }), /karka-queen.*windows overlap/);
  // Starts 23:50 and 00:10 the next day are 20 minutes apart: a 30-minute window overlaps.
  assert.match(errorsAfter((s) => { const k = ev(s, 'karka-queen').schedule; k.startsUtc = [10, 1430]; k.windowMin = 30; }), /windows overlap/);
  assert.doesNotMatch(errorsAfter((s) => { const k = ev(s, 'karka-queen').schedule; k.startsUtc = [10, 1420]; k.windowMin = 30; }), /windows overlap/);
});
test('a period that does not divide the day is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').schedule.periodMin = 100; }), /periodMin must divide a day/);
});
test('lastVerifiedOn that is not the newest evidence date is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').verification.lastVerifiedOn = '2026-10-30'; }), /lastVerifiedOn must be the newest evidence date/);
});
test('editing or removing earlier evidence is refused (evidence is append-only)', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').verification.evidence[0].agrees = false; }), /append-only/);
  assert.match(errorsAfter((s) => { ev(s, 'night-and-the-enemy').verification.evidence.shift(); }), /append-only/);
});
test('a schedule edit without new evidence is refused', () => {
  assert.match(errorsAfter((s) => { ev(s, 'octovine').schedule.offsetMin = 65; }), /schedule changed without new supporting evidence/);
});
test('a schedule edit with a new agreeing in-game check is accepted', () => {
  const out = errorsAfter((s) => {
    const e = ev(s, 'octovine');
    e.schedule.offsetMin = 65;
    e.verification.evidence.push({ kind: 'in-game', ref: 'sighting:2026-10-26-octovine-0105', on: NEXT_DAY, checked: NEXT_DAY, agrees: true });
    e.verification.lastVerifiedOn = NEXT_DAY;
    s.meta.verifiedOn = NEXT_DAY;
  });
  assert.equal(out, '');
});
test('a schedule edit backed by only one new source is refused, by two is accepted', () => {
  const add = (s, refs) => {
    const e = ev(s, 'octovine');
    e.schedule.offsetMin = 65;
    for (const r of refs) e.verification.evidence.push({ kind: 'source', ref: r, on: NEXT_DAY, checked: NEXT_DAY, agrees: true });
    e.verification.lastVerifiedOn = NEXT_DAY;
    s.meta.verifiedOn = NEXT_DAY;
  };
  assert.match(errorsAfter((s) => add(s, ['qjv-8e09f2b6'])), /without new supporting evidence/);
  assert.equal(errorsAfter((s) => add(s, ['qjv-8e09f2b6', 'wiki-widget-v5.4'])), '');
});
test('an event that disappears instead of being retired is refused', () => {
  assert.match(errorsAfter((s) => { s.events = s.events.filter((e) => e.id !== 'octovine'); }), /octovine disappeared/);
});
test('meta.verifiedOn must be the newest evidence date anywhere', () => {
  assert.match(errorsAfter((s) => { s.meta.verifiedOn = '2026-10-24'; }), /meta.verifiedOn must be the newest evidence date/);
});

// ---- Dataset revisions ----

test('the lock is at r1 and matches the data, and nothing needs a revision bump', () => {
  const st = D.revisionState(SOURCE, LOCK);
  assert.deepEqual([LOCK.datasetRevision, st.changed, st.problem], [1, false, null]);
});
test('a schedule edit is a "schedule" revision and needs the bump to r2', () => {
  const s = copy(SOURCE); ev(s, 'octovine').schedule.offsetMin = 65;
  const st = D.revisionState(s, LOCK);
  assert.deepEqual([st.changed, st.kind, st.scheduleChanged], [true, 'schedule', ['event:octovine']]);
  assert.match(st.problem, /bump meta.datasetRevision to 2/);
  s.meta.datasetRevision = 2;
  assert.equal(D.revisionState(s, LOCK).problem, null);
});
test('a status or note change is a "metadata" revision', () => {
  const s = copy(SOURCE); ev(s, 'octovine').note = 'Changed note.';
  const st = D.revisionState(s, LOCK);
  assert.deepEqual([st.changed, st.kind], [true, 'metadata']);
});
test('bookkeeping (review dates, evidence, lastReviewedPatch) does not need a revision', () => {
  const s = copy(SOURCE);
  s.meta.reviewedOn = '2026-11-04';
  ev(s, 'octovine').verification.lastReviewedPatch = '2026-11-03';
  ev(s, 'octovine').verification.evidence.push({ kind: 'source', ref: 'qjv-8e09f2b6', on: '2026-11-01', checked: '2026-11-04', agrees: true });
  assert.equal(D.revisionState(s, LOCK).changed, false);
});
test('raising the revision when nothing players see changed is refused', () => {
  const s = copy(SOURCE); s.meta.datasetRevision = 2;
  assert.match(D.revisionState(s, LOCK).problem, /must stay 1/);
});

// ---- Maintenance tools on copies ----

const scheduleSnapshot = (s) => JSON.stringify(s.events.map((e) => [e.id, e.schedule, e.verification.evidence, e.verification.lastVerifiedOn, e.verification.status]));

test('a patch review with no flags changes no schedule, evidence, verification date or status', () => {
  const s = copy(SOURCE), p = copy(PATCHES);
  const before = scheduleSnapshot(s);
  const r = recordReview(s, p, { id: NEXT_PATCH, title: 'Game Update Notes: a later update', url: 'https://en-forum.guildwars2.com/topic/1-test/', date: NEXT_DAY });
  assert.equal(r.result, 'no schedule changes found');
  assert.equal(scheduleSnapshot(s), before);
  assert.ok(s.events.every((e) => e.verification.lastReviewedPatch === NEXT_PATCH));
  assert.deepEqual([s.meta.reviewedOn, s.meta.reviewedThroughPatch, s.meta.verifiedOn], [NEXT_DAY, NEXT_PATCH, SOURCE.meta.verifiedOn]);
  assert.deepEqual(D.validate(s, p, LOCK), []);
  assert.equal(D.revisionState(s, LOCK).changed, false);
});

test('a patch review that flags an event sets recheck and keeps its schedule', () => {
  const s = copy(SOURCE), p = copy(PATCHES);
  recordReview(s, p, { id: NEXT_PATCH, title: 'Game Update Notes: a later update', url: 'https://en-forum.guildwars2.com/topic/1-test/', flag: ['octovine'], reason: 'Auric Basin meta rework', date: NEXT_DAY });
  const o = ev(s, 'octovine');
  assert.deepEqual([o.verification.status, o.verification.needsInGameCheck, o.verification.flag.previousStatus], ['recheck', true, 'documented']);
  assert.deepEqual(o.schedule, ev(SOURCE, 'octovine').schedule);
  assert.equal(o.verification.lastVerifiedOn, ev(SOURCE, 'octovine').verification.lastVerifiedOn);
  assert.deepEqual(D.validate(s, p, LOCK), []);
  assert.equal(D.revisionState(s, LOCK).kind, 'metadata');
});

test('a review cannot be recorded twice or flag an unknown event', () => {
  assert.throws(() => recordReview(copy(SOURCE), copy(PATCHES), { id: '2026-10-13', title: 'x', url: 'https://x/' }), /already recorded/);
  assert.throws(() => recordReview(copy(SOURCE), copy(PATCHES), { id: NEXT_PATCH, title: 'x', url: 'https://x/', flag: ['nope'], reason: 'r' }), /unknown event/);
});

test('an agreeing in-game sighting confirms an event and removes its override', () => {
  const s = copy(SOURCE);
  const r = recordEvidence(s, { id: 'shackles-of-the-ancients', method: 'in-game', seen: '2026-10-26T21:16:00Z', date: NEXT_DAY, sightingsDir: null });
  const e = ev(s, 'shackles-of-the-ancients');
  assert.deepEqual([r.agrees, e.verification.status, e.verification.needsInGameCheck, e.adjustable], [true, 'confirmed', false, false]);
  assert.deepEqual(e.schedule, ev(SOURCE, 'shackles-of-the-ancients').schedule);
  assert.deepEqual([e.verification.lastVerifiedOn, s.meta.verifiedOn], [NEXT_DAY, NEXT_DAY]);
  assert.deepEqual(D.validate(s, PATCHES, LOCK), []);
});

test('a disagreeing sighting marks the event disputed, implies a schedule, and does not change it', () => {
  const s = copy(SOURCE);
  const r = recordEvidence(s, { id: 'depths-of-cruelty', method: 'in-game', seen: '2026-10-26T20:10:00Z', date: NEXT_DAY, sightingsDir: null });
  const e = ev(s, 'depths-of-cruelty');
  // Seen 10 minutes after the 20:00 start: 20:10 is 130 minutes into the 18:00 three-hour cycle.
  assert.deepEqual([r.agrees, e.verification.status, r.implied.offsetMin], [false, 'disputed', 130]);
  assert.deepEqual(e.schedule, ev(SOURCE, 'depths-of-cruelty').schedule);
  assert.deepEqual(D.validate(s, PATCHES, LOCK), []);
});

test('a sighting within two minutes agrees; three minutes off disagrees', () => {
  const sch = EV.get('octovine').schedule; // every 2 h from 01:00
  assert.deepEqual(['2026-10-26T01:02:00Z', '2026-10-26T00:58:00Z', '2026-10-26T01:03:00Z', '2026-10-26T00:57:00Z', '2026-10-26T01:40:00Z'].map((t) => deltaMinutes(sch, utc(t))),
    [2, -2, 3, -3, 40]);
});

test('a sighting 2 minutes off is recorded as agreeing, 3 minutes off as disagreeing', () => {
  const two = copy(SOURCE), three = copy(SOURCE);
  assert.equal(recordEvidence(two, { id: 'octovine', method: 'in-game', seen: '2026-10-26T01:02:00Z', date: '2026-10-26', sightingsDir: null }).agrees, true);
  assert.equal(recordEvidence(three, { id: 'octovine', method: 'in-game', seen: '2026-10-26T01:03:00Z', date: '2026-10-26', sightingsDir: null }).agrees, false);
  assert.deepEqual([ev(two, 'octovine').verification.status, ev(three, 'octovine').verification.status], ['confirmed', 'disputed']);
});

test('a recheck clears to documented only after two agreeing sources dated after the flag', () => {
  const s = copy(SOURCE), p = copy(PATCHES);
  recordReview(s, p, { id: NEXT_PATCH, title: 'Game Update Notes: a later update', url: 'https://en-forum.guildwars2.com/topic/1-test/', flag: ['octovine'], reason: 'r', date: NEXT_DAY });
  recordEvidence(s, { id: 'octovine', method: 'sources', ref: 'qjv-8e09f2b6', on: DAY_AFTER, agrees: 'yes', date: DAY_AFTER });
  assert.equal(ev(s, 'octovine').verification.status, 'recheck');
  recordEvidence(s, { id: 'octovine', method: 'sources', ref: 'wiki-widget-v5.4', on: DAY_AFTER, agrees: 'yes', date: DAY_AFTER });
  assert.equal(ev(s, 'octovine').verification.status, 'documented');
  assert.deepEqual(D.validate(s, p, LOCK), []);
});

// ---- Reading one source again is not a second source ----

const withReading = (s, id, of) => { s.sources[id] = { title: 'a later reading', url: 'https://example.org/', retrieved: DAY_AFTER, license: 'x', sameAs: of }; };

test('two readings of the same source count as one: documented, a schedule edit and a recheck all still need a second source', () => {
  // Documented: Secrets of the Weald agrees with the wiki only, however many wiki revisions were read.
  const weald = ev(SOURCE, 'secrets-of-the-weald').verification.evidence.filter((x) => x.agrees);
  assert.ok(weald.length > 1 && new Set(weald.map((x) => D.sourceRoot(SOURCE.sources, x.ref))).size === 1, 'the data holds several agreeing readings of one source');
  // A schedule edit backed by two readings of the wiki is refused; a reading of each source is accepted.
  const edit = (s, refs) => {
    withReading(s, 'wiki-again', 'wiki-widget-v5.4'); withReading(s, 'qjv-again', 'qjv-8e09f2b6');
    const e = ev(s, 'octovine');
    e.schedule.offsetMin = 65;
    for (const r of refs) e.verification.evidence.push({ kind: 'source', ref: r, on: NEXT_DAY, checked: NEXT_DAY, agrees: true });
    e.verification.lastVerifiedOn = NEXT_DAY;
    s.meta.verifiedOn = NEXT_DAY;
  };
  assert.match(errorsAfter((s) => edit(s, ['wiki-widget-v5.4', 'wiki-again'])), /without new supporting evidence/);
  assert.equal(errorsAfter((s) => edit(s, ['wiki-again', 'qjv-again'])), '');
  // A recheck does not clear on two readings of the wiki.
  const s = copy(SOURCE), p = copy(PATCHES);
  withReading(s, 'wiki-again', 'wiki-widget-v5.4');
  recordReview(s, p, { id: NEXT_PATCH, title: 'Game Update Notes: a later update', url: 'https://en-forum.guildwars2.com/topic/1-test/', flag: ['octovine'], reason: 'r', date: NEXT_DAY });
  recordEvidence(s, { id: 'octovine', method: 'sources', ref: 'wiki-widget-v5.4', on: DAY_AFTER, agrees: 'yes', date: DAY_AFTER });
  recordEvidence(s, { id: 'octovine', method: 'sources', ref: 'wiki-again', on: DAY_AFTER, agrees: 'yes', date: DAY_AFTER });
  assert.equal(ev(s, 'octovine').verification.status, 'recheck');
  recordEvidence(s, { id: 'octovine', method: 'sources', ref: 'qjv-8e09f2b6', on: DAY_AFTER, agrees: 'yes', date: DAY_AFTER });
  assert.equal(ev(s, 'octovine').verification.status, 'documented');
});

test('sameAs must name the first listing of another source', () => {
  assert.match(errorsAfter((s) => withReading(s, 'x', 'nope')), /source x: sameAs must name another listed source/);
  assert.match(errorsAfter((s) => withReading(s, 'x', 'x')), /source x: sameAs must name another listed source/);
  assert.match(errorsAfter((s) => { withReading(s, 'x', 'wiki-widget-v5.4'); withReading(s, 'y', 'x'); }), /source y: sameAs must name the first listing/);
  assert.equal(errorsAfter((s) => withReading(s, 'x', 'wiki-widget-v5.4')), '');
});

test('sourceRoot is safe on chained, circular and unknown sameAs, and never counts a source twice', () => {
  const src = {
    a: {}, b: { sameAs: 'a' }, c: { sameAs: 'b' },            // a chain: c -> b -> a
    p: { sameAs: 'q' }, q: { sameAs: 'r' }, r: { sameAs: 'p' }, // a loop
    self: { sameAs: 'self' },
    lost1: { sameAs: 'gone' }, lost2: { sameAs: 'gone' },      // sameAs names nothing listed
    odd: { sameAs: 42 }, proto: { sameAs: 'constructor' },
  };
  const root = (r) => D.sourceRoot(src, r);
  assert.deepEqual(['a', 'b', 'c'].map(root), ['a', 'a', 'a']);
  assert.deepEqual(['p', 'q', 'r'].map(root), ['p', 'p', 'p']);
  assert.equal(root('self'), 'self');
  assert.deepEqual(['lost1', 'lost2'].map(root), ['gone', 'gone']);
  assert.deepEqual([root('odd'), root('proto'), root('never-listed'), root('constructor'), root('__proto__')], ['odd', 'constructor', 'never-listed', 'constructor', '__proto__']);
  assert.equal(D.sourceRoot(undefined, 'x'), 'x');
  // However the refs are arranged, the number of sources counted is never more than the number of separate lineages.
  assert.equal(new Set(['a', 'b', 'c', 'a', 'c'].map(root)).size, 1);
  assert.equal(new Set(['p', 'q', 'r', 'self'].map(root)).size, 2);
});

test('the same ref given twice, or with its later readings, is one source for documented and for a schedule edit', () => {
  // Documented on the wiki alone, listed three times over, is refused.
  const out = errorsAfter((s) => {
    const e = ev(s, 'secrets-of-the-weald');
    for (const r of ['wiki-widget-v5.4', 'wiki-widget-v5.4', 'wiki-widget-rev3217039']) e.verification.evidence.push({ kind: 'source', ref: r, on: NEXT_DAY, checked: NEXT_DAY, agrees: true });
    e.verification.lastVerifiedOn = NEXT_DAY; s.meta.verifiedOn = NEXT_DAY;
    e.verification.status = 'documented'; e.verification.needsInGameCheck = false; e.adjustable = false;
  });
  assert.match(out, /event secrets-of-the-weald: documented needs two agreeing sources, has 1/);
  // A schedule edit backed by the same ref twice and a later reading of it is refused.
  const twice = errorsAfter((s) => {
    const e = ev(s, 'octovine');
    e.schedule.offsetMin = 65;
    for (const r of ['qjv-8e09f2b6', 'qjv-8e09f2b6', 'qjv-24c30643']) e.verification.evidence.push({ kind: 'source', ref: r, on: NEXT_DAY, checked: NEXT_DAY, agrees: true });
    e.verification.lastVerifiedOn = NEXT_DAY; s.meta.verifiedOn = NEXT_DAY;
  });
  assert.match(twice, /without new supporting evidence/);
});

test('a circular or non-text sameAs is refused by the build', () => {
  const loop = errorsAfter((s) => { withReading(s, 'x', 'y'); withReading(s, 'y', 'x'); });
  assert.match(loop, /source x: sameAs must name the first listing/);
  assert.match(loop, /source y: sameAs must name the first listing/);
  assert.match(errorsAfter((s) => { withReading(s, 'x', 42); }), /source x: sameAs must name another listed source/);
  assert.match(errorsAfter((s) => { withReading(s, 'x', 'constructor'); }), /source x: sameAs must name another listed source/);
});

test('the November 2026 source checks are on record as readings, each on its own date, and moved nothing', () => {
  const dates = (id) => ev(SOURCE, id).verification.evidence.map((x) => `${x.ref}@${x.checked}`);
  for (const e of SOURCE.events) {
    for (const want of ['wiki-widget-rev3198874@2026-11-08', 'qjv-a5aacf5b@2026-11-08', 'wiki-widget-rev3217039@2026-11-14', 'qjv-24c30643@2026-11-14']) assert.ok(dates(e.id).includes(want), `${e.id} ${want}`);
  }
  for (const [id, of] of [['wiki-widget-rev3198874', 'wiki-widget-v5.4'], ['wiki-widget-rev3217039', 'wiki-widget-v5.4'], ['qjv-a5aacf5b', 'qjv-8e09f2b6'], ['qjv-24c30643', 'qjv-8e09f2b6']]) assert.equal(SOURCE.sources[id].sameAs, of);
  const status = (id) => ev(SOURCE, id).verification.status;
  assert.deepEqual(['secrets-of-the-weald', 'shackles-of-the-ancients', 'depths-of-cruelty', 'nexus-of-eternity'].map(status), ['disputed', 'disputed', 'unverified', 'unverified']);
  // An ArenaNet statement on record is not hidden behind a later reading of other sources.
  assert.deepEqual(['shackles-of-the-ancients', 'depths-of-cruelty'].map((id) => ev(SOURCE, id).verification.method), ['official', 'official']);
  assert.equal(ev(SOURCE, 'nexus-of-eternity').waypoint.name, 'Hall of Assemblage Waypoint');
  // The build seen on 2026-11-14 is recorded as seen then, with the release build stated as not observed.
  const nov = PATCHES.reviews.find((p) => p.id === '2026-11-10');
  assert.deepEqual([nov.buildObserved.id, nov.buildObserved.observedOn], [210361, '2026-11-14']);
  assert.ok(nov.findings.some((f) => /build of the 2026-11-10 release itself was not observed/.test(f)));
});

test('no documented status rests on readings of a single source, and the four uncertain events keep Adjust', () => {
  for (const e of SOURCE.events) {
    const roots = new Set(e.verification.evidence.filter((x) => x.agrees && x.kind !== 'in-game').map((x) => D.sourceRoot(SOURCE.sources, x.ref)));
    if (e.verification.status === 'documented') assert.ok(roots.size >= 2, e.id);
  }
  assert.deepEqual(SOURCE.events.filter((e) => e.adjustable).map((e) => e.id).sort(), ['depths-of-cruelty', 'nexus-of-eternity', 'secrets-of-the-weald', 'shackles-of-the-ancients']);
});

test('the scan finds event names, map names and schedule words, and lists unknown new metas', () => {
  const t = terms(SOURCE);
  const known = SOURCE.events.flatMap((e) => [e.name.toLowerCase(), e.map.toLowerCase()]);
  const text = 'Fixed a bug in the Depths of Cruelty meta-event.\nThe Octovine now starts five minutes earlier.\nA new map, Glimmering Reach, brings the Starfall meta-event.\nReduced the cooldown of a sword skill.';
  const { hits, newContent } = scanText(text, t, known);
  assert.deepEqual(hits.map((h) => h.n), [1, 2, 3]);
  assert.ok(hits[0].ids.includes('depths-of-cruelty'));
  assert.ok(hits[1].ids.includes('octovine') && hits[1].terms.includes('minutes earlier'));
  assert.deepEqual(newContent.map((c) => c.n), [3]);
});

test('patch ids come from the date in the notes title', () => {
  assert.equal(patchId('Game Update Notes: October 13, 2026'), '2026-10-13');
  assert.equal(patchId('Game Update Notes: September 9, 2025'), '2025-09-09');
  assert.equal(patchId('Wikis are down for maintenance'), null);
});

test('feed items are read from RSS with their text and dates', () => {
  const items = feedItems(file('tests/fixtures/news-feed.xml'));
  assert.equal(items.length, 9);
  assert.equal(items[0].pubMs, utc('2026-10-13T16:06:21Z'));
});

// ---- A source that was not read is never a clean result (v0.5.1) ----

const FEED_ITEM = (title) => `<item><title>${title}</title><link>https://en-forum.guildwars2.com/topic/1-x/</link><description>Text</description><pubDate>Tue, 10 Nov 2026 17:00:00 +0000</pubDate></item>`;
const GOT = { notes: FEED_ITEM('Game Update Notes: November 10, 2026'), news: FEED_ITEM('News'), devTracker: FEED_ITEM('Dev'), build: '{"id":1}', wiki: ['2026-11-10'] };
const LAST = '2026-11-10';

test('patch review: only when every source was read, back to the last review, is "nothing newer" a clean result', () => {
  const v = fetchVerdict(GOT, {}, LAST);
  assert.deepEqual([v.complete, v.updates, v.problems, v.build], [true, [], [], 1]);
  assert.equal(verdictText(v, LAST), 'COMPLETE: every source was read. No game update is newer than 2026-11-10.');
  // Each source in turn: not read (with its reason), empty, or something that is not the source (a block page).
  const page = '<html><title>Just a moment...</title></html>';
  const broken = { notes: [undefined, '', page], news: [undefined, '', page], devTracker: [undefined, '', page], build: [undefined, '', page, '{}'], wiki: [undefined, null] };
  for (const [k, values] of Object.entries(broken)) for (const x of values) {
    const b = fetchVerdict({ ...GOT, [k]: x }, x ? {} : { [k]: 'HTTP 403' }, LAST), said = verdictText(b, LAST);
    assert.deepEqual([b.complete, b.problems.length], [false, 1], `${k}: ${x}`);
    assert.match(said, /^INCOMPLETE: this is not a clean result\. No update newer than 2026-11-10 was found in what could be read, which does not mean there is none\./, k);
    if (!x) assert.ok(said.includes('(HTTP 403)'), `${k}: the reason`);
  }
  assert.equal(fetchVerdict({ ...GOT, notes: page }, {}, LAST).problems[0], "ArenaNet's update notes feed held no update notes this tool can recognize", 'a block page is named for what it is');
  // A feed that starts after the last review may have dropped updates in between.
  const short = fetchVerdict({ ...GOT, notes: FEED_ITEM('Game Update Notes: December 17, 2026') }, {}, LAST);
  assert.deepEqual([short.complete, short.updates.map((u) => u.id)], [false, ['2026-12-17']]);
  assert.match(short.problems[0], /starts at 2026-12-17, after the last review \(2026-11-10\)/);
});

test('patch review: an update only one source knows is found, and the two lists are joined by date', () => {
  const v = fetchVerdict({ ...GOT, notes: GOT.notes + FEED_ITEM('Game Update Notes: November 17, 2026'), wiki: ['2026-11-09', '2026-11-10', '2026-11-16', '2026-11-17'] }, {}, LAST);
  assert.deepEqual(v.updates.map((u) => [u.id, Boolean(u.item), u.wiki]), [['2026-11-16', false, true], ['2026-11-17', true, true]]);
  assert.equal(verdictText(v, LAST), 'COMPLETE: every source was read. 2 updates are newer than 2026-11-10 and not reviewed: 2026-11-16, 2026-11-17.');
  const blocked = fetchVerdict({ ...GOT, notes: undefined, wiki: ['2026-11-16'] }, {}, LAST);
  assert.match(verdictText(blocked, LAST), /^INCOMPLETE: this is not a clean result\. 1 update is newer than 2026-11-10 and not reviewed: 2026-11-16\./);
});

test('patch review: the wiki\'s list is read only from an answer that is one', () => {
  const list = (titles, more) => JSON.stringify({ query: { allpages: titles.map((title) => ({ title })) }, ...more });
  assert.deepEqual(wikiIds(list(['Game updates/2026-12-08', 'Game updates/2026-11-10', 'Game updates/December 2026'])), ['2026-11-10', '2026-12-08']);
  assert.deepEqual(wikiIds(list([])), [], 'a year with no updates yet is an answer');
  for (const bad of ['', '<html>', '{}', '{"query":{}}', '{"error":{}}', list(['Game updates/2026-12-08'], { continue: { apcontinue: 'x' } })]) assert.equal(wikiIds(bad), null, bad);
});

test('patch review, run as a command: blocked, it exits 3 and never says nothing is newer; with every source read it exits 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gw2-timer-review-'));
  try {
    for (const d of ['tools', 'data', 'js']) cpSync(join(ROOT, d), join(dir, d), { recursive: true });
    const last = SOURCE.meta.reviewedThroughPatch, [y, m, d] = last.split('-').map(Number);
    const title = `Game Update Notes: ${new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d))} ${d}, ${y}`;
    const run = (mode) => {
      writeFileSync(join(dir, 'mock.mjs'), `const mode = ${JSON.stringify(mode)}, item = ${JSON.stringify(FEED_ITEM(title))};
globalThis.fetch = async (u) => { u = String(u); const say = (status, t) => ({ ok: status === 200, status, text: async () => t });
  if (mode === 'down') throw new TypeError('fetch failed');
  if (u.includes('en-forum') && !mode.startsWith('open')) return say(403, 'Just a moment...');
  if (u.includes('/v2/build')) return say(200, '{"id":5}');
  if (u.includes('api.php')) return say(200, JSON.stringify({ query: { allpages: [{ title: 'Game updates/${last}' }].concat(mode.includes('wiki') ? [{ title: 'Game updates/${NEXT_PATCH}' }] : []) } }));
  if (u.includes('action=raw')) return mode.endsWith('page-down') ? say(500, '') : say(200, 'The Octovine now starts five minutes earlier.');
  return say(200, item); };`);
      const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'mock.mjs')).href, join(dir, 'tools', 'patch-review.mjs'), 'fetch'], { cwd: dir, encoding: 'utf8' });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    for (const mode of ['down', 'blocked', 'wiki', 'wiki-page-down', 'open-wiki-page-down']) {
      const r = run(mode);
      assert.equal(r.code, 3, `${mode}: ${r.out}`);
      assert.ok(r.out.includes('INCOMPLETE: this is not a clean result.') && !/COMPLETE: every source|No game update/.test(r.out), `${mode}: ${r.out}`);
      if (mode === 'wiki') {
        assert.ok(r.out.includes(`${NEXT_PATCH}: notes from the wiki's copy`), r.out);
        assert.match(readFileSync(join(dir, 'local', 'patches', NEXT_PATCH, 'notes.txt'), 'utf8'), /the wiki's copy, not ArenaNet's own page[\s\S]*Octovine/);
      }
      if (mode.endsWith('page-down')) assert.ok(r.out.includes(`${NEXT_PATCH}: NOTES NOT READ`) && r.out.includes(`the notes of ${NEXT_PATCH} were not read`), r.out);
    }
    const open = run('open');
    assert.deepEqual([open.code, open.out.includes(`COMPLETE: every source was read. No game update is newer than ${last}.`)], [0, true], open.out);
    // A scan of notes that are not there is an error, not "no hits".
    const scan = (id) => spawnSync(process.execPath, [join(dir, 'tools', 'patch-review.mjs'), 'scan', id], { cwd: dir, encoding: 'utf8' });
    assert.equal(scan('2031-01-01').status, 1, 'never fetched');
    writeFileSync(join(dir, 'local', 'patches', NEXT_PATCH, 'notes.txt'), '\n');
    const empty = scan(NEXT_PATCH);
    assert.ok(empty.status === 1 && /nothing to scan/.test(empty.stderr), empty.stdout + empty.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a review that could not read a source says so in its record and its result', () => {
  const rec = (notRead) => { const s = copy(SOURCE), p = copy(PATCHES); recordReview(s, p, { id: NEXT_PATCH, title: 'x', url: 'https://wiki.guildwars2.com/', notRead, date: NEXT_DAY }); return p.reviews.at(-1); };
  const part = rec(['the forum (HTTP 403)']);
  assert.deepEqual([part.notRead, part.result], [['the forum (HTTP 403)'], 'no schedule changes found in what was read']);
  assert.ok(!('notRead' in rec([])) && rec([]).result === 'no schedule changes found');
  const now = PATCHES.reviews.filter((r) => r.reviewedOn === '2026-12-31');
  assert.equal(now.length, 9);
  for (const r of now) assert.ok(r.notRead.length && /in what was read$/.test(r.result) && r.url.startsWith('https://wiki.guildwars2.com/wiki/Game_updates/'), r.id);
});

test('"upcoming" looks ahead of the last review', () => {
  assert.ok(PATCHES.upcoming.length);
  for (const u of PATCHES.upcoming) assert.ok(/^\d{4}-\d{2}(-\d{2})?$/.test(u.date) && u.date > SOURCE.meta.reviewedOn && /^https:/.test(u.source), u.date);
});

// ---- Sources that share an origin are not called independent (v0.5.1) ----

test('source origins: a source based on another has its origin, pages of one site share it, and another site has its own', () => {
  const o = (ref) => D.sourceOrigin(SOURCE.sources, ref);
  assert.deepEqual(['qjv-8e09f2b6', 'qjv-24c30643', 'wiki-widget-rev3217039', 'wiki-world-boss-2026-10-06', 'anet-news-2026-09-08'].map(o),
    ['wiki.guildwars2.com', 'wiki.guildwars2.com', 'wiki.guildwars2.com', 'wiki.guildwars2.com', 'www.guildwars2.com']);
});
test('derivedFrom must name an original source, sit on a first listing, and say how it is known', () => {
  const set = (id, o) => errorsAfter((s) => { Object.assign(s.sources[id], o); });
  assert.equal(set('qjv-8e09f2b6', {}), '');
  for (const from of ['nowhere', 'qjv-8e09f2b6', 'wiki-widget-rev3217039']) assert.match(set('qjv-8e09f2b6', { derivedFrom: from }), /derivedFrom must name the first listing of an original source/, from);
  assert.match(set('qjv-24c30643', { derivedFrom: 'wiki-widget-v5.4', derivedNote: 'x' }), /belongs on the first listing/);
  assert.match(set('qjv-8e09f2b6', { derivedNote: '' }), /needs a derivedNote/);
});
test('no page, tool output or README line calls the schedule\'s sources independent, and the README\'s counts are the data\'s', () => {
  const documented = SOURCE.events.filter((e) => e.verification.status === 'documented');
  const refs = (e) => e.verification.evidence.filter((x) => x.agrees).map((x) => x.ref);
  const origins = (e) => new Set(refs(e).map((r) => D.sourceOrigin(SOURCE.sources, r)));
  const twoPages = documented.filter((e) => refs(e).includes('wiki-world-boss-2026-10-06')).length;
  // The day an event gains a source of another origin, these words have to change with it.
  assert.ok(documented.every((e) => origins(e).size === 1 && origins(e).has('wiki.guildwars2.com')), 'every documented time rests on the wiki');
  if (!SOURCE.events.some((e) => e.verification.evidence.some((x) => x.kind === 'in-game'))) assert.ok(file('index.html').includes('no time has been checked in game yet'));
  else assert.ok(!file('index.html').includes('no time has been checked in game yet'), 'About must stop saying so');
  const readme = file('README.md');
  assert.ok(readme.includes(`For ${twoPages} events that is another wiki page; for the other ${documented.length - twoPages} it is qjv/event-timers, which is based on the wiki.`));
  const r = report(SOURCE, PATCHES, LOCK, '0.1.0', '2026-10-25');
  assert.ok(r.includes(`independent origins: 0 of ${documented.length}. The rest rest on one: wiki.guildwars2.com.`), r.split('\n').slice(0, 12).join('\n'));
  for (const [name, t] of [['index.html', file('index.html')], ['js/app.js', file('js/app.js')], ['README.md', readme], ['NOTICE', file('NOTICE')]]) assert.ok(!/independent (?:written |community )?(?:sources?|schedule)/i.test(t.replace('It is not an independent source.', '')), name);
});

test('the README gives the item list\'s real count, date and whole-market requests', () => {
  const lock = json('data/tp-items.lock.json'), readme = file('README.md');
  const on = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(lock.asOf));
  assert.ok(readme.includes(`The list holds the ${lock.count.toLocaleString('en-US')} items that had a Trading Post price on ${on} (UTC).`));
  assert.ok(readme.includes(`asks for every price (${Math.ceil(lock.count / 200)} requests,`));
});

test('the report keeps the patch review date and the verification date apart and lists each status', () => {
  const r = report(SOURCE, PATCHES, LOCK, '0.1.0', '2026-10-25');
  assert.ok(r.includes(`Latest patch review: ${SOURCE.meta.reviewedThroughPatch} `) && r.includes(`reviewed ${SOURCE.meta.reviewedOn}`));
  assert.ok(r.includes(`Last check against a source or in game: ${SOURCE.meta.verifiedOn}`));
  assert.match(r, /Last in-game verification: none yet/);
  assert.match(r, /## Disputed \(sources disagree\): 2/);
  assert.match(r, /## Unverified: 2/);
  assert.match(r, /## Documented .*: 31/);
  assert.match(r, /r1 \(2026-10-25\): first dataset/);
  assert.match(r, /A patch review that does not mention an event is not a verification of it/);
});

// ---- Saved settings ----

test('saved preferences that are garbage fall back to the defaults', () => {
  const ids = DATA.events.map((e) => e.id), regions = DATA.regions.map((r) => r.id);
  for (const raw of [null, 'x', 42, [], { filter: 'evil', aheadMin: 7, theme: 'neon', regions: 'core' }]) {
    const p = Store.sanitizePrefs(raw, ids, regions);
    assert.deepEqual([p.filter, p.aheadMin, p.theme, p.regions.length, p.starred.length], ['all', 120, 'dark', 8, 0], JSON.stringify(raw));
  }
});
test('saved stars and hidden events keep only ids the dataset knows, once each', () => {
  const p = Store.sanitizePrefs({ starred: ['octovine', 'octovine', 'gone', 5], hidden: ['drakkar', null] }, DATA.events.map((e) => e.id), DATA.regions.map((r) => r.id));
  assert.deepEqual([p.starred, p.hidden], [['octovine'], ['drakkar']]);
});
test('settings saved by v0.1.0 load unchanged, with news collapsed by default', () => {
  const ids = DATA.events.map((e) => e.id), regions = DATA.regions.map((r) => r.id);
  // Exactly the shape v0.1.0 wrote under gw2-timer:v1:prefs.
  const v010 = { filter: 'meta', regions: ['core', 'hot', 'pof', 'ibs', 'eod', 'soto', 'jw'], starred: ['octovine'], hidden: ['tequatl-the-sunless'], aheadMin: 240, compact: true, showUtc: false, theme: 'light', news: true };
  assert.deepEqual(Store.sanitizePrefs(v010, ids, regions), { ...v010, newsExpanded: false });
  assert.equal(Store.sanitizePrefs({ ...v010, newsExpanded: true }, ids, regions).newsExpanded, true);
  for (const bad of ['yes', 1, null, {}]) assert.equal(Store.sanitizePrefs({ ...v010, newsExpanded: bad }, ids, regions).newsExpanded, false, JSON.stringify(bad));
  assert.equal(Store.defaults(regions).newsExpanded, false);
  assert.equal(Store.PREFIX, 'gw2-timer:v1:', 'the storage prefix is unchanged, so saved settings carry over');
});
test('saved overrides are kept only for adjustable events with an offset inside the period', () => {
  const o = Store.sanitizeOverrides({
    'shackles-of-the-ancients': { offsetMin: 70, setAt: 1 }, 'depths-of-cruelty': { offsetMin: 180 },
    'nexus-of-eternity': { offsetMin: 1.5 }, octovine: { offsetMin: 10 }, 'secrets-of-the-weald': { offsetMin: 105 },
  }, DATA.events);
  assert.deepEqual(Object.keys(o).sort(), ['secrets-of-the-weald', 'shackles-of-the-ancients']);
});

// ---- News ----

test('the feed parser keeps five guildwars2.com https links as plain text, without tracking parameters', () => {
  const items = News.parseFeed(file('tests/fixtures/news-feed.xml'));
  assert.deepEqual(items.map((i) => i.title), ['First Test Post - Plain & Simple', 'Second Post with “Quotes”alert(1)', 'No date still shows', 'Fourth Kept Post', 'Fifth Kept Post']);
  assert.deepEqual(items.slice(0, 2).map((i) => i.link), ['https://www.guildwars2.com/en/news/first-test-post/', 'https://www.guildwars2.com/en/news/second-post/?keep=1']);
  assert.equal(items[2].dateMs, null);
  assert.ok(items.every((i) => !/[<>]/.test(i.title)));
});
test('links to other sites, other schemes or plain http are refused', () => {
  for (const l of ['https://example.com/', 'javascript:alert(1)', 'http://www.guildwars2.com/x', 'https://www.guildwars2.com.evil.com/x', 'not a url',
    'https://www.guildwars2.com@evil.example/x', '//www.guildwars2.com/x', 'data:text/html,x', 'java\tscript:alert(1)', 'https://guildwars2.com/x']) assert.equal(News.cleanLink(l), null, l);
});
test('dashes in headlines become hyphens, typed or as entities, fresh or saved by an earlier version', () => {
  const EM = String.fromCharCode(0x2014), EN = String.fromCharCode(0x2013);
  const feed = `<item><title>Announcing Guild Wars Afterlife${EM}Prepurchase Available Now! Nov 3${EN}10 &#8212; a &mdash; b &#x2013; c</title><link>https://www.guildwars2.com/en/news/x/</link></item>`;
  assert.equal(News.parseFeed(feed)[0].title, 'Announcing Guild Wars Afterlife - Prepurchase Available Now! Nov 3-10 - a - b - c');
  const saved = News.sanitizeCache({ fetchedAt: 1, items: [{ title: `Afterlife${EM}Prepurchase\u202e`, link: 'https://www.guildwars2.com/en/news/x/', dateMs: 2 }, { title: '\u0007', link: 'https://www.guildwars2.com/en/news/y/' }] });
  assert.deepEqual(saved.items.map((i) => i.title), ['Afterlife - Prepurchase']);
});
test('three headlines show at first, of at most five kept', () => {
  assert.deepEqual([News.SHOWN, News.MAX_ITEMS], [3, 5]);
});
test('a hostile feed: markup, scripts, direction overrides and control characters come out as plain text, and bad links are dropped', () => {
  const items = News.parseFeed(file('tests/fixtures/news-feed-hostile.xml'), 10);
  assert.deepEqual(items.map((i) => i.title).slice(0, 5), ['Image tag as text', '<script>window.__pwned=2</script> Double encoded', 'gnp.exe Direction override', 'Null and bell characters', 'Uppercase host is kept']);
  assert.deepEqual(items.map((i) => i.link), ['img', 'double', 'rlo', 'controls', 'upper', 'long'].map((p) => `https://www.guildwars2.com/en/news/${p}/`));
  assert.equal(items[5].title.length, 200, 'long titles are cut');
  assert.ok(items.every((i) => !/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(i.title)));
  assert.ok(!items.some((i) => /Commented-out/.test(i.title)), 'an item inside a comment is ignored');
  assert.equal(News.parseFeed(file('tests/fixtures/news-feed-hostile.xml')).length, 5);
  for (const junk of ['', '<html><body>502 Bad Gateway</body></html>', '{"items":[]}', '<item><title>x</title></item>']) assert.deepEqual(News.parseFeed(junk), [], junk);
});
test('a cached copy is fresh for 30 minutes and is re-checked when read back', () => {
  const now = utc('2026-10-25T12:00:00Z');
  assert.equal(News.isFresh({ fetchedAt: now - 29 * MIN, items: [] }, now), true);
  assert.equal(News.isFresh({ fetchedAt: now - 31 * MIN, items: [] }, now), false);
  assert.equal(News.isFresh({ fetchedAt: now + MIN, items: [] }, now), false);
  assert.equal(News.sanitizeCache({ fetchedAt: now, items: [{ title: 'x', link: 'https://example.com/' }] }), null);
  assert.equal(News.sanitizeCache({ fetchedAt: now, items: [{ title: 'x', link: 'https://www.guildwars2.com/en/news/x/' }] }).items.length, 1);
});

// ---- Clock check (D4 Tracker's rules) ----

const sample = (sentMs, date, age = null, rt = 100) => ({ sentMs, receivedMs: sentMs + rt, date: new Date(date).toUTCString(), age });
test('a live Date header that is 90 s ahead corrects the clock by about 90 s', () => {
  const t = utc('2026-10-25T12:00:00.000Z');
  const est = Clock.estimateClock([sample(t, t + 90000), sample(t + 5000, t + 95000)]);
  assert.ok(est.applied && Math.abs(est.offsetMs - 89950) <= 1100, JSON.stringify(est));
});
test('a frozen Date header with no Age is ignored, and an offset under 1.5 s is measured but not applied', () => {
  const t = utc('2026-10-25T12:00:00.000Z');
  assert.equal(Clock.estimateClock([sample(t, t + 90000), sample(t + 5000, t + 90000)]), null);
  const small = Clock.estimateClock([sample(t, t + 1000), sample(t + 5000, t + 6000)]);
  assert.ok(small.measuredMs >= 900 && small.measuredMs <= 1000 && small.applied === false && small.offsetMs === 0, JSON.stringify(small));
});
test('readings too close together or with slow round trips are not trusted', () => {
  const t = utc('2026-10-25T12:00:00.000Z');
  assert.equal(Clock.estimateClock([sample(t, t + 90000), sample(t + 1000, t + 91000)]), null);
  assert.equal(Clock.estimateClock([sample(t, t + 90000, null, 2000), sample(t + 5000, t + 95000, null, 2000)]), null);
});
test('a wall clock that jumps or a long pause asks for a new clock check', () => {
  assert.equal(Clock.detectResume(0, 0, 1000, 1000), null);
  assert.equal(Clock.detectResume(0, 0, 10000, 1000), 'clock-jump');
  assert.equal(Clock.detectResume(0, 0, 6 * 60000, 6 * 60000), 'long-gap');
});

// ---- House checks ----

const html = file('index.html');
const VERSION = /^## v(\d+\.\d+\.\d+) /m.exec(file('CHANGELOG.md'))[1];
const CANONICAL = 'https://radmagelabs.com/gw2-timer/';
const unescapeHtml = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[n]);
/** The content of the one <meta name|property="key">; fails when there is not exactly one. */
function meta(key) {
  const all = [...html.matchAll(new RegExp(`<meta (?:name|property)="${key.replace(/[.:]/g, '\\$&')}" content="([^"]*)">`, 'g'))];
  assert.equal(all.length, 1, `one meta ${key}`);
  return unescapeHtml(all[0][1]);
}
const pageTitle = () => unescapeHtml(/<title>([^<]*)<\/title>/.exec(html)[1]);
test(`the tagline, About, README and every asset say v${VERSION}, the newest version in the changelog`, () => {
  assert.ok(html.includes(`<span class="tag">v${VERSION} · Guild Wars 2 Boss &amp; Meta Timers · `));
  assert.ok(html.includes(`<h2 id="about-title">GW2 Timer v${VERSION}</h2>`));
  assert.match(file('README.md'), new RegExp(`^# GW2 Timer v${VERSION.replace(/\./g, '\\.')}\\n`));
  const assets = [...html.matchAll(/(?:src|href)="((?:js\/[^"]+\.js|style\.css)[^"]*)"/g)].map((m) => m[1]);
  assert.equal(assets.length, 11); // Streamer Mode's files are not among them: they load when it is opened (v0.5.1).
  // the stylesheet and ten scripts (search.js since v0.3.0 Phase C, link.js since Phase D, reminders.js since Phase E, ics.js since v0.4.0 Phase B)
  for (const a of assets) assert.ok(a.endsWith(`?v=${VERSION}`), a);
});
// v0.5.0 release candidate: axe-core (Lighthouse's engine) found "Copy link", "Copy chat code" and the Adjust
// dialog's "-5 min" and "+5 min" named without their own words; speech input users say what they see (WCAG 2.5.3).
test('every control given an aria-label has its visible words in that name (label in name), in the scripts and the page', () => {
  const fold = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const pairs = [];
  for (const f of readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js'))) {
    for (const seg of file(`js/${f}`).split(/\bh\(/).slice(1)) {
      const lab = /'aria-label': (?:`([^`]*)`|'([^']*)')/.exec(seg), txt = /\btext: (?:'([^']*)'|`([^`]*)`)/.exec(seg);
      if (lab && txt) pairs.push([f, lab[1] ?? lab[2], txt[1] ?? txt[2]]);
    }
  }
  for (const m of html.matchAll(/<(button|a|summary)\b[^>]*\baria-label="([^"]*)"[^>]*>([\s\S]*?)<\/\1>/g)) pairs.push(['index.html', unescapeHtml(m[2]), unescapeHtml(m[3].replace(/<[^>]*>/g, ' '))]);
  assert.ok(pairs.length >= 15, String(pairs.length));
  // Words only: a sign or a symbol alone (+, -, the star) is not a word to say.
  const bad = pairs.filter(([, label, shown]) => fold(shown) && !fold(label).includes(fold(shown)));
  assert.deepEqual(bad, []);
});
test('the header, footer and About have Share and a Buy me a coffee link that opens a new tab, as FFXI Timer has', () => {
  const coffee = html.split('<a href="https://buymeacoffee.com/radmageirl" target="_blank" rel="noopener noreferrer">').length - 1;
  const coffeeBtn = html.split('<a class="btn small" href="https://buymeacoffee.com/radmageirl" target="_blank" rel="noopener noreferrer">').length - 1;
  assert.equal(coffee + coffeeBtn, 3, 'header, footer and About');
  assert.equal(html.split('buymeacoffee.com').length - 1, 4, 'the three links and the About text, nothing else');
  assert.equal(html.split(' data-share').length - 1, 3, 'a Share in the header, footer and About');
  assert.match(html, /<nav class="share-links" aria-label="Share and support"><button type="button" class="link-btn" data-share /, 'the header pair is a named nav');
  // Share passes the canonical address (link.js), the one in the canonical tag.
  assert.ok(html.includes(`<link rel="canonical" href="${CANONICAL}">`));
  assert.ok(file('js/link.js').includes(`const CANONICAL = '${CANONICAL}';`));
});
test('the page loads the schedule data with ?r= set to the dataset revision', () => {
  assert.ok(html.includes(`<script defer src="events-data.js?r=${DATA.meta.datasetRevision}"></script>`));
});
test('the changelog lists the current dataset revision with its kind', () => {
  const last = LOCK.history[LOCK.history.length - 1];
  const label = { initial: 'first dataset', schedule: 'schedule change', metadata: 'metadata only' }[last.kind];
  assert.match(file('CHANGELOG.md'), new RegExp(`^- r${last.revision} \\(${last.date}\\), ${label}:`, 'm'));
});
test('the description, footer and About say Unofficial fansite, and the ArenaNet notice appears verbatim in page, About, README and NOTICE', () => {
  const notice = 'Guild Wars Games © ArenaNet LLC. All rights reserved. NCSOFT, ArenaNet, Guild Wars, Guild Wars 2, GW2, Heart of Thorns, Path of Fire, End of Dragons, Secrets of the Obscure, Janthir Wilds, Visions of Eternity, and all associated logos, designs, and composite marks are trademarks or registered trademarks of NCSOFT Corporation. All other trademarks are the property of their respective owners.';
  assert.ok(meta('description').endsWith(' Unofficial fansite.'), 'description');
  assert.ok(html.includes('<p>Unofficial fansite. Free, no ads, no tracking.'), 'footer');
  assert.ok(html.includes('Unofficial fansite, not affiliated with ArenaNet or NCSOFT.'), 'About');
  assert.equal(html.split(notice).length - 1, 2);
  assert.ok(file('README.md').includes(notice));
  assert.ok(file('NOTICE').includes(notice));
});
test('the CSP allows scripts and styles from this site only, connections to this site, guildwars2.com and the API, and images from ArenaNet\'s icon server', () => {
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  // v0.4.0 Phase C added exactly two sources, for the Trading Post only: api.guildwars2.com (prices, item records)
  // and render.guildwars2.com (item icons). The timer itself asks neither (tests/smoke-market.mjs checks it).
  assert.equal(csp, "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://render.guildwars2.com; connect-src 'self' https://www.guildwars2.com https://api.guildwars2.com; base-uri 'none'; form-action 'none'");
  const before = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://www.guildwars2.com; base-uri 'none'; form-action 'none'";
  assert.equal(csp.replace(' https://render.guildwars2.com', '').replace(' https://api.guildwars2.com', ''), before, 'v0.3.0 plus those two, nothing else');
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].map((m) => m[1].trim());
  assert.deepEqual(inline, ['type="application/ld+json"']);
  assert.ok(!/\sstyle="/.test(html) && !/\son[a-z]+="/.test(html), 'no inline style or handler attributes');
});
test('the page is in the v0.2.0 order, with the event index after Schedule notes: clocks and strip, news, filters, Scheduled now, Coming up, Schedule notes, events covered, footer', () => {
  const marks = ['<header class="topbar">', 'class="strip panel"', 'id="news"', 'class="controls panel"', 'id="now-title"', 'id="coming-title"', 'id="schedule-notes"', 'id="event-index"', '<footer'];
  const at = marks.map((m) => html.indexOf(m));
  assert.ok(at.every((i) => i > 0), JSON.stringify(at));
  assert.deepEqual(at.slice().sort((a, b) => a - b), at);
  assert.match(html, /<h2 id="now-title" tabindex="-1">Scheduled now<\/h2>/);
  assert.match(html, /<details class="notes panel" id="schedule-notes">/, 'Schedule notes start closed');
  assert.match(html, /<details class="notes panel index" id="event-index">/, 'the event index starts closed');
});
// ---- Search metadata, structured data, headings, links and loading ----

// ArenaNet's Content Use Policy (last updated 2025-10-28): fan sites must be labeled as such, "including in the browser
// title bar", with a label such as "fansite" (read again 2027-01-01). Approved by Dos 2027-01-01: the title below.
test('the title says GW2 Timer and Guild Wars 2 and labels the site a fansite, as ArenaNet asks of fan sites, with no version, in 60 characters or less', () => {
  const t = pageTitle();
  assert.equal(t, 'GW2 Timer: Guild Wars 2 World Boss & Meta Timers | Fansite');
  for (const w of ['GW2 Timer', 'Guild Wars 2', 'World Boss', 'Meta']) assert.ok(t.includes(w), w);
  assert.ok(t.endsWith(' | Fansite'), 'the fansite label');
  assert.ok(t.length <= 60, `${t.length} characters`);
  assert.ok(!/\bv?\d+\.\d+/.test(t), 'no version number');
  assert.equal(html.split('<title>').length - 1, 1, 'one title');
});
test('one canonical URL, and Open Graph and the JSON-LD point at the same address', () => {
  const links = [...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(links, [CANONICAL]);
  assert.equal(meta('og:url'), CANONICAL);
  assert.equal(JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]).url, CANONICAL);
  assert.ok(!/<meta name="robots"[^>]*noindex/.test(html), 'not noindex');
});
test('the description and the link preview metadata are complete and agree with each other', () => {
  const d = meta('description');
  assert.ok(d.length >= 70 && d.length <= 160, `description is ${d.length} characters`);
  for (const w of ['world boss', 'meta-event', 'local time', 'reminders', 'calendar export', 'Trading Post', 'OBS overlay']) assert.ok(d.startsWith('Guild Wars 2 ') && d.includes(w), `${w}: ${d}`);
  assert.ok(!/\bv?\d+\.\d+/.test(d), 'no version number');
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('og:site_name'), 'RadMage Labs');
  assert.equal(meta('og:title'), pageTitle());
  assert.equal(meta('og:description'), d);
  assert.equal(meta('og:image'), 'https://radmagelabs.com/assets/og/gw2-timer.png');
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.ok(meta('og:image:alt').length > 20, 'og:image:alt');
  assert.equal(meta('twitter:card'), 'summary_large_image');
});
test('the JSON-LD has the same shape as the other RadMage Labs apps, matches the page, and claims no ratings or reviews', () => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1);
  const ld = JSON.parse(blocks[0][1]);
  assert.deepEqual(ld, {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: 'GW2 Timer', url: CANONICAL, description: meta('description'),
    applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any (runs in a web browser)', isAccessibleForFree: true, featureList: ld.featureList,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, screenshot: meta('og:image'),
    about: { '@type': 'VideoGame', name: 'Guild Wars 2' },
    author: { '@type': 'Person', name: 'RadMageIRL', url: 'https://github.com/RadMageIRL' },
    sameAs: 'https://github.com/RadMageIRL/gw2-timer',
  });
  // What the page can do, in short plain phrases: each names something that is in the page.
  assert.ok(ld.featureList.length >= 8 && ld.featureList.every((x) => typeof x === 'string' && x.length > 8 && x.length <= 80 && !/live|guarantee|best |\d+%/i.test(x)), JSON.stringify(ld.featureList));
  for (const [say, has] of [[/schedule/i, 'id="now-title"'], [/resets/i, 'nextReset'], [/Reminders while the page is open/, 'id="reminders-'], [/Calendar export/, '.ics'], [/Trading Post item search/, 'id="tp-find"'], [/calculator/, 'tp-calc'], [/Gem exchange/, 'tp-gem'], [/news/i, 'id="news-note"']]) assert.ok(ld.featureList.some((x) => say.test(x)) && (html + file('js/market.js') + file('js/app.js')).includes(has), `${say} ${has}`);
  const keys = (v) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
  assert.deepEqual(keys(ld).filter((k) => /^(aggregateRating|reviews?|reviewRating|reviewCount|ratingValue|ratingCount|bestRating|worstRating|interactionStatistic|userInteractionCount|awards?)$/.test(k)), [], 'no rating, review, download or award claims');
  assert.ok(!('softwareVersion' in ld), 'no version to drift from the visible one');
});
test('headings: one h1 first, and no level is skipped anywhere in the page', () => {
  const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
  assert.equal(levels[0], 1);
  assert.equal(levels.filter((l) => l === 1).length, 1, 'one h1');
  levels.forEach((l, i) => assert.ok(i === 0 || l <= levels[i - 1] + 1, `h${levels[i - 1]} then h${l} (heading ${i + 1})`));
  assert.ok(html.includes('<summary><h2 id="index-title">Events this timer covers</h2>'));
});
test('links: local files exist, every #fragment has its target, and RadMage Labs links use canonical addresses, not GitHub Pages copies', () => {
  const refs = [...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const r of refs.filter((x) => !/^(?:https?:|data:|#)/.test(x))) assert.ok(existsSync(join(ROOT, r.replace(/[?#].*$/, ''))), r);
  // An in-page anchor has its target; a link to one event (#event/<id>, since v0.3.0) names an id the data has.
  for (const r of refs.filter((x) => x.startsWith('#') && !x.startsWith('#event/'))) assert.ok(html.includes(`id="${r.slice(1)}"`), r);
  for (const r of refs.filter((x) => x.startsWith('#event/'))) assert.ok(EV.has(r.slice('#event/'.length)), r);
  const labs = refs.filter((x) => x.startsWith('https://radmagelabs.com/') && !x.startsWith('https://radmagelabs.com/assets/'));
  assert.ok(labs.length >= 4, labs.join(' '));
  for (const r of labs) assert.ok([CANONICAL, 'https://radmagelabs.com/', 'https://radmagelabs.com/ffxi/', 'https://radmagelabs.com/ffxiv/', 'https://radmagelabs.com/d4/', 'https://radmagelabs.com/streamer-tools/'].includes(r), r);
  assert.ok(!refs.some((x) => /github\.io/.test(x)), 'no links to github.io copies');
  assert.ok(refs.filter((x) => /^https?:/.test(x)).every((x) => x.startsWith('https://')), 'https only');
});
test('the footer has one plain link to Streamer Tools, in the same tab, beside Streamer Mode, and the page has no other', () => {
  const link = '<a href="https://radmagelabs.com/streamer-tools/" title="Overlays of all my trackers for OBS">Streamer Tools</a>';
  const footer = html.slice(html.indexOf('<footer class="site-footer">'), html.indexOf('</footer>'));
  assert.ok(footer.includes(`>Streamer Mode</button> · ${link}</p>`), 'beside Streamer Mode');
  assert.equal(html.split('radmagelabs.com/streamer-tools').length - 1, 1, 'once in the page');
});
test('loading: the stylesheet, then the scripts deferred in the head in order, app.js holding the first paint, then the theme script; none in the body', () => {
  const head = html.slice(0, html.indexOf('</head>')), body = html.slice(html.indexOf('<body'));
  const scripts = [...head.matchAll(/<script ((?:[a-z]+(?:="[^"]*")? )*)src="([^"?]+)[^"]*"><\/script>/g)].map((m) => `${m[1].trim()} ${m[2]}`.trim());
  assert.deepEqual(scripts, ['defer events-data.js', 'defer js/schedule.js', 'defer js/store.js', 'defer js/news.js', 'defer js/clock.js', 'defer js/search.js', 'defer js/link.js', 'defer js/reminders.js', 'defer js/ics.js', 'defer blocking="render" js/app.js', 'js/theme-boot.js']);
  assert.ok(head.indexOf('rel="stylesheet"') < head.indexOf('<script defer'), 'stylesheet first');
  assert.ok(head.indexOf('http-equiv="Content-Security-Policy"') < head.indexOf('rel="stylesheet"'), 'the CSP comes before anything loads');
  assert.ok(!/<script[^>]*\ssrc=/.test(body), 'no script in the body');
  assert.ok(!/data-status=/.test(html), 'app.js sets the news status, so a page without scripts keeps no empty room for headlines');
});

// ---- The event index: generated from the page data ----

test('the page holds exactly the event index made from events-data.js', () => {
  assert.equal(currentEventIndex(html), renderEventIndex(DATA));
  assert.equal(html.split(EVENT_INDEX_START).length - 1, 1);
});
test('the event index names every event once, under its kind and region, with its map and how often it starts', () => {
  const block = currentEventIndex(html);
  const items = [...block.matchAll(/<li><a class="index-name event-link" href="#event\/([a-z0-9-]+)" aria-haspopup="dialog">([^<]*)<\/a> <span class="index-where">([^<]*)<\/span><\/li>/g)]
    .map((m) => { assert.equal(EV.get(m[1]).name, unescapeHtml(m[2]), `${m[1]} links to its own event`); return [unescapeHtml(m[2]), unescapeHtml(m[3])]; });
  assert.equal(items.length, DATA.events.length);
  assert.equal(new Set(items.map((i) => i[0])).size, items.length, 'no name twice');
  const expected = [];
  for (const kind of ['world-boss', 'meta']) for (const r of DATA.regions) for (const e of DATA.events) if (e.kind === kind && e.region === r.id) expected.push([e.name, `${e.map} · ${cadence(e.schedule)}`]);
  assert.deepEqual(items, expected);
  for (const e of DATA.events) assert.equal(block.split(`>${e.name.replace(/&/g, '&amp;')}<`).length - 1, 1, e.name);
  const n = (k) => DATA.events.filter((e) => e.kind === k).length;
  assert.ok(block.includes(`<span class="hint">${n('world-boss')} world bosses and ${n('meta')} meta events</span>`));
  assert.ok(block.includes(`World bosses (${n('world-boss')})</h3>`) && block.includes(`Meta events (${n('meta')})</h3>`));
  // Since v0.3.0 each name links to its own details (#event/<id>), and nothing else in the index is a link.
  assert.equal((block.match(/<a\s/g) || []).length, DATA.events.length);
  assert.ok(!/href="(?!#event\/)/.test(block), 'no link leaves the page');
});
test('how often an event starts reads from its schedule', () => {
  assert.equal(cadence({ type: 'every', periodMin: 120, offsetMin: 5, windowMin: 15 }), 'every 2 hours');
  assert.equal(cadence({ type: 'every', periodMin: 60, offsetMin: 0, windowMin: 15 }), 'every hour');
  assert.equal(cadence({ type: 'every', periodMin: 90, offsetMin: 0, windowMin: 15 }), 'every 90 minutes');
  assert.equal(cadence({ type: 'daily', startsUtc: [0, 180, 420, 690, 960, 1140], windowMin: 30 }), '6 times a day');
  assert.equal(cadence({ type: 'daily', startsUtc: [60], windowMin: 30 }), 'once a day');
  assert.throws(() => cadence({ type: 'weekly' }), /unknown schedule type/);
});
test('the event index follows the data: an event added or removed shows up or drops out, and its text is escaped', () => {
  const d = copy(DATA);
  d.events = d.events.filter((e) => e.id !== 'the-shatterer');
  d.events.push({ ...copy(EV.get('drakkar')), id: 'test-boss', name: 'Test <Boss> & Co', map: 'Test Map', region: 'voe', schedule: { type: 'every', periodMin: 60, offsetMin: 0, windowMin: 10 } });
  const out = renderEventIndex(d);
  assert.ok(!out.includes('The Shatterer'), 'removed');
  assert.ok(out.includes('<h4>Visions of Eternity</h4>\n            <ul>\n              <li><a class="index-name event-link" href="#event/test-boss" aria-haspopup="dialog">Test &lt;Boss&gt; &amp; Co</a> <span class="index-where">Test Map · every hour</span></li>'), 'added under its kind and region');
  // An id that could break out of the link's attribute is refused, never written.
  for (const id of ['x" onclick="y', 'Upper', 'a b', '', '../x', 5]) assert.throws(() => renderEventIndex({ ...d, events: [{ ...d.events[0], id }] }), /not a usable event id/, String(id));
  assert.ok(out.includes('15 world bosses and 20 meta events'));
  assert.throws(() => renderEventIndex({ ...d, events: [{ ...d.events[0], kind: 'raid' }] }), /unknown kind/);
  assert.throws(() => renderEventIndex({ ...d, events: [{ ...d.events[0], region: 'nowhere' }] }), /unknown region/);
  assert.equal(applyEventIndex(applyEventIndex(html, d), DATA), html, 'replacing it twice gets the page back');
  assert.throws(() => applyEventIndex('<main></main>', DATA), /marker pair/);
});
test('build-events --check refuses a page whose event index is stale, and the build rewrites it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gw2-timer-index-'));
  try {
    const paths = { source: join(dir, 's.json'), patches: join(dir, 'p.json'), lock: join(dir, 'l.json'), output: join(dir, 'e.js'), page: join(dir, 'index.html') };
    writeFileSync(paths.source, file('data/schedule.source.json')); writeFileSync(paths.patches, file('data/patches.json'));
    writeFileSync(paths.lock, file('data/schedule.lock.json')); writeFileSync(paths.output, file('events-data.js'));
    writeFileSync(paths.page, html.replace(/\n *<li><a class="index-name[^"]*" href="#event\/the-shatterer"[^\n]*/, ''));
    const r = buildEvents({ check: true, paths, log: () => {} });
    assert.equal(r.ok, false);
    assert.match(r.errors.join('\n'), /event index in index\.html is out of date/);
    assert.equal(buildEvents({ paths, date: LOCK.history[LOCK.history.length - 1].date, log: () => {} }).ok, true);
    assert.equal(readFileSync(paths.page, 'utf8'), html, 'rewritten to match');
    assert.equal(buildEvents({ check: true, paths, log: () => {} }).ok, true);
    writeFileSync(paths.page, html.replace(EVENT_INDEX_START, ''));
    assert.match(buildEvents({ check: true, paths, log: () => {} }).errors.join('\n'), /marker pair/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the only network calls in the code are the news feed, the same-origin clock check, the Trading Post\'s list and API queue, and the overlay asking its own address', () => {
  const calls = [];
  for (const f of readdirSync(join(ROOT, 'js'))) {
    const src = file(`js/${f}`);
    for (const m of src.matchAll(/\bfetch\(([^,)]+)/g)) calls.push(`${f}: ${m[1].trim()}`);
    assert.ok(!/XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\(/.test(src), f);
    const urls = [...src.matchAll(/https?:\/\/[a-z0-9.-]+/gi)].map((m) => m[0]);
    // radmagelabs.com is the page's own canonical address, which js/link.js writes into links to an event; nothing is requested from it.
    // api.guildwars2.com only in js/api.js, and render.guildwars2.com (icons) only in js/market.js, which checks every icon address against it.
    // http://www.w3.org in js/market.js is the SVG namespace name for createElementNS (the home's type drawings), which is never requested; only that exact use.
    const allowed = { 'api.js': ['https://api.guildwars2.com'], 'market.js': ['https://render.guildwars2.com', 'https://wiki.guildwars2.com', 'http://www.w3.org'], 'streamer-core.js': ['http://www.w3.org'] }[f] || [];
    for (const u of urls) assert.ok(['https://www.guildwars2.com', 'https://wiki.guildwars2.com', 'https://radmagelabs.com', ...allowed].includes(u), `${f}: ${u}`);
    if (f === 'market.js' || f === 'streamer-core.js') assert.deepEqual([...src.matchAll(/http:\/\/www\.w3\.org[^'"]*/g)].map((m) => m[0]), ['http://www.w3.org/2000/svg'], `${f}: the w3.org name only as the SVG namespace`);
  }
  assert.ok(file('js/market.js').includes("const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');"), 'used only by createElementNS');
  // app.js: the news feed and the clock check. market.js: the item list (same origin) and the API queue's fetch. api.js: its one fetch.
  assert.deepEqual(calls.sort(), ['api.js: job.url', 'app.js: News.FEED_URL', 'app.js: url', "market.js: LIST_URL + (version || ''", 'market.js: u', 'overlay.js: location.href', 'streamer-core.js: url']);
  // The overlay (v0.5.1) asks only for the headers of its own address: the clock, and whether a newer version is out.
  assert.ok(file('js/streamer-core.js').includes("const url = new URL(win.location.href);") && file('js/streamer-core.js').includes("win.fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit' })"), 'the overlay\'s check: HEAD, its own address, no cookies');
  assert.ok(file('js/overlay.js').includes("fetch(location.href, { method: 'HEAD', cache: 'no-store', credentials: 'omit' })"), 'the overlay\'s retry: the same');
  const api = file('js/api.js');
  assert.ok(api.includes("o.fetch(job.url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })"), 'a plain GET: no cookies, no referrer, no header');
  assert.ok(!/headers\s*:|access_token|Authorization/.test(api), 'no header and no key');
  assert.equal(file('js/market.js').split('Api.createClient(').length - 1, 1, 'one queue for every Trading Post request');
});
test('the timer asks the API for nothing: app.js names no ArenaNet API, and loads the Trading Post code only when it is opened', () => {
  const app = file('js/app.js');
  assert.ok(!/api\.guildwars2|render\.guildwars2|tp-items/.test(app), 'no API, icon or item list address in app.js');
  assert.ok(app.includes("const MARKET_FILES = [['js/money.js', 'GW2Money'], ['js/catalog.js', 'GW2Catalog'], ['js/api.js', 'GW2Api'], ['js/market.js', 'GW2Market']];"));
  assert.equal(app.split('loadMarket()').length - 1, 4, 'the switch, the address and Try again: the only calls');
  for (const f of ['js/money.js', 'js/catalog.js', 'js/api.js', 'js/market.js', 'data/tp-items.json']) {
    assert.ok(!new RegExp(`(src|href)="${f}`).test(html), `index.html does not load ${f}`);
    assert.ok(SITE_FILES.includes(f), `${f} is published`);
  }
});
test('no innerHTML, outerHTML, insertAdjacentHTML, document.write or eval in the page code', () => {
  for (const f of readdirSync(join(ROOT, 'js'))) assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(file(`js/${f}`)), f);
});

// Every project file that is ours (not local research, not build output).
function projectFiles(dir = ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if (['.git', 'local', 'dist', 'node_modules'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) projectFiles(p, out);
    else if (!/\.(png|ico)$/.test(name)) out.push(p);
  }
  return out;
}
test('no em dashes in any project file', () => {
  const EM_DASH = String.fromCharCode(0x2014);
  const bad = projectFiles().filter((p) => readFileSync(p, 'utf8').includes(EM_DASH)).map((p) => relative(ROOT, p));
  assert.deepEqual(bad, []);
});
test('the project has no package.json and no dependencies', () => {
  assert.equal(existsSync(join(ROOT, 'package.json')), false);
  assert.equal(existsSync(join(ROOT, 'node_modules')), false);
});
test('every site file exists and README links point at real files', () => {
  for (const f of SITE_FILES) assert.ok(existsSync(join(ROOT, f)), f);
  for (const m of file('README.md').matchAll(/\]\(((?!https?:)[^)#]+)\)/g)) assert.ok(existsSync(join(ROOT, m[1])), m[1]);
});
test('README counts match the data: 15 world bosses, 20 meta-events, the four adjustable events', () => {
  const readme = file('README.md');
  assert.ok(readme.includes('**15 world bosses**') && readme.includes('**20 meta-events**'));
  for (const e of DATA.events.filter((x) => x.adjustable)) assert.ok(readme.includes(e.name), e.name);
});

// ---- Time zones: tests/tz.mjs once per zone ----

const ZONES = ['America/Chicago', 'Europe/London', 'Asia/Kolkata', 'Australia/Lord_Howe', 'UTC'];
for (const tz of ZONES) {
  test(`time-zone checks pass in ${tz}`, () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'tests', 'tz.mjs')], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
}

// ---- The foundation modules of v0.3.0: each has its own test file, which also runs alone ----
// Reminders run once per zone: every rule there compares UTC instants, so each zone must give the same result.

const moduleCounts = [];
// The calendar module too (v0.4.0 Phase B): its files are written in UTC, so every zone must give the same bytes.
// The Trading Post modules (v0.4.0 Phase C): money, the item list and its search, the API queue, and market.js's pure parts.
for (const [name, zones] of [['search', [null]], ['link', [null]], ['reminders', ZONES], ['ics', ZONES], ['money', [null]], ['catalog', [null]], ['api', [null]], ['market', ZONES], ['streamer', ZONES]]) {
  for (const tz of zones) {
    test(`${name === 'streamer' ? 'js/streamer-core.js and js/streamer-source.js' : `js/${name}.js`}: tests/${name}.mjs passes${tz ? ` in ${tz}` : ''}`, () => {
      const r = spawnSync(process.execPath, [join(ROOT, 'tests', `${name}.mjs`)], { env: tz ? { ...process.env, TZ: tz } : process.env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const m = /(\d+) passed, 0 failed/.exec(r.stdout);
      assert.ok(m && Number(m[1]) > 0, r.stdout);
      moduleCounts.push(`${name}${tz ? ` (${tz})` : ''} ${m[1]}`);
    });
  }
}
test('the Trading Post saves only favorites (item ids under tp-favorites) and never a price; it writes no other storage', () => {
  const mk = file('js/market.js');
  assert.deepEqual([...mk.matchAll(/Store\.write\(storage, ([A-Z_]+)/g)].map((m) => m[1]), ['FAV_KEY']);
  assert.ok(mk.includes("const FAV_KEY = 'tp-favorites';"));
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie|caches\./.test(mk + file('js/api.js') + file('js/catalog.js') + file('js/money.js')), 'no other storage');
  assert.ok(mk.includes('favs = sanitizeFavorites(Store.read(storage, FAV_KEY), cat.byId);'), 'checked on every read');
});
test('the Trading Post says what it cannot know: scope of a sort, estimates after fees, potential not profit, and no price without the API', () => {
  const at = html.indexOf('<section class="view market-view');
  assert.ok(at > 0, 'the Trading Post section');
  // The section holds the home's own sections, so it ends where main does (it is main's last child).
  const sec = html.slice(at, html.indexOf('</main>', at));
  assert.match(sec, /<\/section>\s*$/, 'the Trading Post is the last thing in main');
  for (const said of ['when the API does not answer, no price is shown', 'It is not a profit: an order that is placed has not filled', 'how a fraction of a copper is rounded is not published, so every result after fees is an estimate', 'Prices are never saved']) assert.ok(sec.includes(said), said);
  const mk = file('js/market.js');
  for (const said of ['Not a ranking of the whole market.', 'Not a ranking of every match, or of the whole market.', 'Nothing is estimated in its place.', 'A potential margin, not a profit: neither order has filled, and prices move.', 'only if it sells', 'Phase A measured about 142']) assert.ok(mk.includes(said), said);
  assert.ok(!/\bprofit\b(?!:| for| or|,| \(| unless| when)/i.test(mk.replace(/not a profit/gi, '').replace(/It is not a profit/g, '')), 'profit only ever denied');
  // Market Watch is a hand-picked set: never called popular, top, trending or most traded, with no evidence for it.
  assert.ok(sec.includes('eight familiar items used in crafting, chosen by hand; not a ranking'), 'Market Watch says what it is');
  assert.ok(!/popular|top[- ]traded|most traded|trending|best[- ]sell|hottest/i.test(sec + mk), 'no popularity claimed');
  assert.match(html, /<div class="mode-switch" role="group" aria-label="Mode">\s*<button type="button" class="mode-btn" data-mode="timers" aria-pressed="true" aria-controls="timers-view">Event Timers<\/button>\s*<button type="button" class="mode-btn" data-mode="market" aria-pressed="false" aria-controls="market-view">Trading Post<\/button>/);
  assert.match(html, /<section class="view market-view" id="market-view" aria-labelledby="market-title" hidden>/, 'the Trading Post starts hidden');
});
test('the foundation modules are published with the site and the page loads each: search.js (Phase C), link.js (Phase D), reminders.js (Phase E), and ics.js (v0.4.0 Phase B)', () => {
  const global = (f) => `GW2${f.slice(3, 4).toUpperCase()}${f.slice(4, -3)}`;
  for (const f of ['js/search.js', 'js/link.js', 'js/reminders.js', 'js/ics.js']) {
    assert.ok(SITE_FILES.includes(f), f);
    assert.ok(file('index.html').includes(`<script defer src="${f}?v=`), `index.html loads ${f}`);
    assert.ok(file('js/app.js').includes(`window.${global(f)}`), `app.js uses ${global(f)}`);
  }
});
// ---- v0.3.0 Phase E: reminders on the page ----

// Calendar files came in with v0.4.0 Phase B; the next test keeps them to js/ics.js and a download.
test('reminders stay on the page: no browser notification, permission request, service worker, push or sound anywhere in the site', () => {
  for (const f of readdirSync(join(ROOT, 'js'))) {
    assert.ok(!/\bNotification\b|requestPermission|showNotification|serviceWorker|PushManager|\bAudio\b|AudioContext|\.play\(\)/.test(file(`js/${f}`)), f);
  }
  assert.ok(!/rel="manifest"|serviceWorker|<audio/.test(html), 'no manifest, worker or sound in the page');
  // The dialog says what a reminder is and is not, and promises nothing with the page closed.
  const dlg = html.slice(html.indexOf('<dialog id="reminders-dialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="reminders-dialog"')));
  assert.ok(dlg.includes('They work only while this page is open in a tab. Nothing can remind you when the page or the browser is closed, or while your device sleeps.'));
  assert.ok(dlg.includes('It is not a notification from your browser or your computer.'));
  assert.ok(!/type="checkbox"[^>]*notif|notify/i.test(dlg), 'no notification option before Phase F');
  assert.deepEqual([...dlg.matchAll(/name="reminders-lead" value="(\d+)"/g)].map((m) => Number(m[1])), Reminders.LEADS, 'the leads offered are the module\'s');
});
// ---- v0.4.0 Phase B: Add to calendar ----

test('calendar files come only from js/ics.js and leave the page only as a download: no request, no saved setting, no recurrence rule', () => {
  const where = (re) => readdirSync(join(ROOT, 'js')).filter((f) => re.test(file(`js/${f}`))).sort();
  assert.deepEqual(where(/BEGIN:VCALENDAR|BEGIN:VEVENT/), ['ics.js'], 'only the module writes calendar text');
  assert.deepEqual(where(/text\/calendar/), ['app.js'], 'only the page makes the file');
  const app = file('js/app.js'), ics = file('js/ics.js');
  assert.ok(app.includes("new Blob([r.text], { type: 'text/calendar;charset=utf-8' })") && app.includes('URL.createObjectURL(') && app.includes('URL.revokeObjectURL(url)'), 'a Blob, downloaded, then let go');
  assert.ok(!/fetch\(|navigator\.|\bopen\(/.test(ics), 'the module sends nothing');
  assert.ok(!/RRULE|RDATE|VTIMEZONE|TZID/.test(ics), 'explicit UTC starts only');
  const calCode = app.slice(app.indexOf('// ---- Add to calendar'), app.indexOf('// ---- Controls ----'));
  assert.ok(calCode.length > 1000, 'the calendar section is where this test looks');
  assert.ok(!/Store\.(read|write)|storage|prefs\.[a-zA-Z]+ =|savePrefs|saveOverrides|overrides\[[^\]]+\] =/.test(calCode), 'the calendar choices are not saved, and exporting changes no setting');
  assert.ok(calCode.includes('Ics.build({ events, engine: S, now, span: cal.span, alarmMin: cal.alarm, meta: DATA.meta, link: Link.make })'), 'the same engine, the canonical links');
  assert.ok(calCode.includes('const all = effective();'), "the events with the reader's Adjust times");
});
test("Add to calendar is in every event's details and by the filters, and its dialog says what a calendar file can and cannot do", () => {
  assert.ok(html.includes('<button type="button" class="btn small" id="calendar-btn" aria-haspopup="dialog" title="Scheduled starts as a calendar file">Calendar</button>'));
  assert.ok(file('js/app.js').includes("'data-calendar': e.id, 'data-fkey': 'dlg:calendar', 'aria-haspopup': 'dialog', 'aria-label': `Add to calendar: ${e.name}`, text: 'Add to calendar'"));
  const dlg = html.slice(html.indexOf('<dialog id="calendar-dialog"'), html.indexOf('</dialog>', html.indexOf('<dialog id="calendar-dialog"')));
  assert.ok(dlg.includes('aria-labelledby="calendar-title" aria-describedby="calendar-intro"'));
  for (const said of ['nothing is sent anywhere', "written in UTC, the game's own time", 'Scheduled, not live', 'The file does not update itself when a game schedule changes or when you change Adjust.', 'Importing a file again works differently in each calendar app', "Whether a file's alarm is used depends on your calendar app", 'A file holds at most 500 entries.']) {
    assert.ok(dlg.includes(said), said);
  }
  // No promise the page cannot keep: nothing checked how any one calendar app treats alarms or a second import.
  assert.ok(!/instead of adding a copy|updates an entry|Google[^<]*(ignore|alarm)|ignore[^<]*alarm/i.test(dlg), "no promise about re-imports or one app's alarms");
  assert.deepEqual([...dlg.matchAll(/name="calendar-scope" value="([a-z]+)"/g)].map((m) => m[1]), ['one', 'starred', 'choose']);
});
test('reminder settings and records live under their own two keys, never inside prefs, and are checked on every read', () => {
  const app = file('js/app.js');
  // Settings: read through R.sanitize, written whole. Records: read and written only through the two helpers the claim is given.
  assert.ok(app.includes("let rset = R.sanitize(Store.read(storage, 'reminders'));"));
  assert.deepEqual([...app.matchAll(/Store\.read\(storage, '(remind[a-z]+)'\)/g)].map((m) => m[1]).sort(), ['reminded', 'reminders', 'reminders']);
  assert.deepEqual([...app.matchAll(/Store\.write\(storage, '(remind[a-z]+)'/g)].map((m) => m[1]).sort(), ['reminded', 'reminders']);
  assert.ok(app.includes("const readRecords = () => Store.read(storage, 'reminded');") && app.includes("const writeRecords = (records) => Store.write(storage, 'reminded', records);"));
  assert.ok(app.includes('const saved = R.prune(readRecords(), IDS, now);') && app.includes('R.merge(R.prune(readRecords(), IDS, now), mem)'), 'saved records are pruned wherever they are read');
  assert.ok(!/prefs\.(remind|lead|notify)/.test(app), 'nothing about reminders in prefs');
  // Prefs keep their v0.2.1 shape, so a rollback reads them unchanged and never sees the reminder keys.
  const p = Store.sanitizePrefs({ reminders: { on: true }, reminded: {}, lead: 10, starred: ['tequatl-the-sunless'] }, DATA.events.map((e) => e.id), DATA.regions.map((r) => r.id));
  assert.deepEqual(Object.keys(p).sort(), ['aheadMin', 'compact', 'filter', 'hidden', 'news', 'newsExpanded', 'regions', 'showUtc', 'starred', 'theme']);
  assert.deepEqual(Reminders.sanitize(null), { on: false, lead: 10, notify: false }, 'off, ten minutes, until the reader says otherwise');
});
test('reminders are checked once a tick after the lists are drawn, and delivery waits for the clock: 8 s at most, at load and after a wake or a clock change', () => {
  const app = file('js/app.js');
  assert.ok(app.includes('    render(Boolean(resumed));\n    checkReminders();\n    timer = setTimeout(tick, 1000 - (nowMs() % 1000) + 5);'), 'after render, before the next tick is set');
  assert.ok(app.includes('const CLOCK_HOLD_MS = 8000;'));
  assert.ok(app.includes('let holdUntil = /^https?:$/.test(location.protocol) ? performance.now() + CLOCK_HOLD_MS : 0;'), 'held from load when a clock check will run; never from a file');
  assert.ok(app.includes("if (resumed) checkClock(resumed === 'clock-jump' ? 5000 : 60000, true);"), 'held again while the clock is rechecked after a wake or a clock change');
  assert.ok(app.includes('if (hold) holdUntil = lastCheck + CLOCK_HOLD_MS;') && app.includes('if (holdUntil) { holdUntil = 0; checkReminders(); }'), 'the hold ends with the check');
  assert.ok(app.includes('setInterval(() => checkClock(60000), 6 * 3600000);'), 'the routine recheck holds nothing');
  assert.ok(app.includes('if (!rset.on || holding()) return;'));
  // One claim at a time per event, with this tab's id, its memory, storage, Web Locks and a real wait.
  assert.ok(app.includes('R.claim({ item, now, by: TAB, mem, read: readRecords, write: writeRecords, locks: navigator.locks, wait, eventIds: IDS })'));
  assert.ok(app.includes('R.decide(R.due(ctx).filter((it) => !claiming.has(it.id)), mem);'));
  assert.equal(app.split('say(').length - 1, 2, 'one place announces: say() and its one call, in deliver()');
});
test('the address changes only for a link to one event, a switch of mode, or one item: a pushState each, and back or replaceState only to take a fragment out', () => {
  const app = file('js/app.js'), mk = file('js/market.js');
  assert.deepEqual([...app.matchAll(/history\.pushState\((.*?)\);/g)].map((m) => m[1]), ["{ gw2Event: r.id }, '', Link.fragment(r.id)", "{ gw2Mode: next }, '', next === 'market' ? '#market' : location.pathname + location.search"]);
  assert.deepEqual([...app.matchAll(/history\.replaceState\((.*?)\);/g)].map((m) => m[1]), ["null, '', location.pathname + location.search + (mode === 'market' ? '#market' : '')"]);
  assert.deepEqual([...mk.matchAll(/history\.pushState\((.*?)\);/g)].map((m) => m[1]), ["{ gw2Item: id }, '', `#market/item/${id}`"]);
  assert.deepEqual([...mk.matchAll(/history\.replaceState\((.*?)\);/g)].map((m) => m[1]), ["null, '', location.pathname + location.search + '#market'", "null, '', location.pathname + location.search + '#market'"]);
  assert.equal(mk.split('history.back()').length - 1, 1);
  assert.ok(mk.includes('if (history.state && history.state.gw2Item === id) history.back();'), 'back only to the entry this page added');
  assert.ok(!/location\.(href|hash|search|pathname)\s*=(?!=)|location\.(assign|replace)\(|history\.go\(/.test(mk), 'nothing else moves the address');
  assert.equal(app.split('history.back()').length - 1, 1);
  assert.ok(app.includes('if (history.state && history.state.gw2Event === id) history.back(); else dropFragment();'), 'back only to the entry this page added');
  assert.ok(!/location\.(href|hash|search|pathname)\s*=(?!=)|location\.(assign|replace)\(|history\.go\(/.test(app), 'nothing else moves the address');
  // A link names an event and nothing else: Copy link writes Link.make(id), never the current address.
  assert.ok(app.includes('url = Link.make(e.id)') && !/copyText\(location/.test(app));
  // The link's own text never reaches the page: what is shown comes from the dataset or fixed sentences.
  // Since v0.4.0 two more readers, neither of which writes anything of the address into the page: modeOf() (a
  // fixed pattern, or an element id checked against a strict pattern) and the Trading Post's route().
  const readers = /Link\.parse\(location\.hash, IDS\)|modeOf\(location\.hash\)|\.route\(location\.hash\)/g;
  assert.ok(!/decodeURIComponent|location\.hash\)?\s*[,;)]\s*$|textContent\s*=\s*location/m.test(app.replace(readers, '')), 'location.hash is read only through Link.parse, modeOf and route');
  assert.ok(app.includes("const el = /^[A-Za-z][\\w-]{0,40}$/.test(raw) ? document.getElementById(raw) : null;"), 'modeOf looks up only a plain id');
  // route() takes a number from a strict pattern, and says only fixed sentences or names from the item list.
  assert.ok(mk.includes("const m = /^#market\\/item\\/(\\d{1,9})\\/?$/.exec(hash || '');"));
  const route = mk.slice(mk.indexOf('function route(hash)'), mk.indexOf('function say(text)'));
  assert.ok(!/say\([^)]*hash|textContent\s*=\s*hash|decodeURIComponent/.test(route), 'nothing of the link is written');
});
test('the search query is never saved: app.js keeps it in memory only, out of prefs, storage and the address', () => {
  const app = file('js/app.js');
  // Every write to storage goes through Store.write with one of the known keys, none of them the query.
  assert.deepEqual([...new Set([...app.matchAll(/Store\.write\(storage, '([a-z]+)'/g)].map((m) => m[1]))].sort(), ['news', 'overrides', 'prefs', 'reminded', 'reminders']);
  assert.ok(!/prefs\.(query|search|find)\b/.test(app), 'no query in prefs');
  assert.equal(app.split('localStorage').length - 1, 1, 'localStorage is named once, where the storage handle is taken');
  assert.ok(app.includes('try { return window.localStorage; }'));
  assert.ok(!/sessionStorage|indexedDB|document\.cookie|location\.(hash|search)\s*=/.test(app), 'no other storage');
  assert.ok(!/(push|replace)State\([^)]*query/.test(app), 'the query never goes into the address');
  const p = Store.sanitizePrefs({ query: 'wurm', search: 'wurm', find: 'wurm' }, DATA.events.map((e) => e.id), DATA.regions.map((r) => r.id));
  assert.ok(!('query' in p) && !('search' in p) && !('find' in p), 'a query smuggled into saved prefs is dropped');
});
test('the speed rule forgives one slow moment and nothing else', () => {
  const rule = { limit: 50, mid: 45 };
  assert.equal(median([5, 1, 4, 2, 3]), 3); assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(tooSlow([26, 24, 64, 27, 25], rule), '', 'one sample over the limit, the rest as usual');
  assert.equal(tooSlow([45, 45, 45, 50, 50], rule), '', 'exactly at both limits');
  assert.match(tooSlow([26, 64, 25, 51, 24], rule), /^2 of 5 over 50 ms: 26, 64, 25, 51, 24$/, 'two slow ones are not a moment');
  assert.match(tooSlow([46, 47, 46, 44, 46], rule), /^median 46 ms, over 45/, 'every sample slower, none over the old limit: still caught');
  assert.match(tooSlow([52, 52, 52, 52, 52], rule), /^5 of 5 over/);
  for (const bad of [[], [26], [26, 26, 26, 26], [26, 26, NaN, 26, 26], [26, undefined, 26, 26, 26]]) assert.match(tooSlow(bad, rule), /^needs 5 timings/, JSON.stringify(bad));
});
console.log(`module tests: ${moduleCounts.join(', ')}`);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
