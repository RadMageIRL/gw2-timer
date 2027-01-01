// The timers Streamer Mode offers in GW2 Timer, and what each one says at a moment. Every time comes from
// js/schedule.js and the generated dataset, as on the page; nothing is worked out a second time here.
//
// The ids are part of overlay addresses people keep in OBS: add to them, never rename one.
(function (root) {
  'use strict';

  const node = typeof module === 'object' && module.exports;
  const S = node ? require('./schedule.js') : root.GW2Schedule;
  const Clock = node ? require('./clock.js') : root.GW2Clock;
  const DATA = node ? require('../events-data.js') : root.GW2_DATA;

  const MIN = 60000, AHEAD = 6 * 60 * MIN; // far enough for the longest list
  const KINDS = [['world-boss', 'World bosses', 'boss'], ['meta', 'Meta events', 'star']];
  const ICON = Object.fromEntries(KINDS.map(([kind, , icon]) => [kind, icon]));
  const PHASE = { Dawn: 'sun', Day: 'sun', Dusk: 'moon', Night: 'moon' };

  // ---- The timers ----

  const EVENTS = new Map(DATA.events.map((e) => [e.id, e]));
  const CYCLES = new Map(DATA.cycles.map((c) => [`${c.id}-time`, c]));
  const RESETS = new Map(DATA.resets.map((r) => [`${r.id}-reset`, r]));
  const LISTS = new Map([['all-events', null], ['next-events', null], ...KINDS.flatMap(([kind]) => [[`all-${kind}`, kind], [`next-${kind}`, kind]])]);
  const list = (id, name, icon) => ({ id, name, icon, list: true });

  const groups = [
    { id: 'lists', name: 'On now and next', items: [
      ...KINDS.flatMap(([kind, name, icon]) => [list(`all-${kind}`, `${name}: now, then next`, icon), list(`next-${kind}`, `${name}: next only`, icon)]),
      list('all-events', 'Everything: now, then next', 'star'), list('next-events', 'Everything: next only', 'star') ] },
    { id: 'resets', name: 'Resets and day or night', items: [
      ...[...RESETS].map(([id, r]) => ({ id, name: r.name, icon: 'reset' })), ...[...CYCLES].map(([id, c]) => ({ id, name: `${c.name}: day or night`, icon: 'sun' })) ] },
    ...KINDS.map(([kind, name, icon]) => ({ id: kind, name, items: DATA.events.filter((e) => e.kind === kind).map((e) => ({ id: e.id, name: e.name, note: e.map, icon })) })),
  ];

  // ---- What they say ----

  /** What the page says of a time that is not sure: an uncertain schedule is never shown as a certain one. */
  const sure = (e) => (e.status === 'unverified' || e.status === 'disputed' ? 'Unverified' : e.status === 'recheck' ? 'May have changed' : '');
  const row = (w, now) => ({ name: w.event.name, detail: w.event.map, tag: sure(w.event), icon: ICON[w.event.kind], state: w.start <= now ? 'on' : 'next', until: w.start <= now ? w.end : w.start });

  function rows(id, now, { count }) {
    if (RESETS.has(id)) return [{ state: 'next', until: S.nextReset(RESETS.get(id).rule, now) }];
    if (CYCLES.has(id)) { const c = CYCLES.get(id), p = S.cyclePhase(c, now); return [{ name: `${c.name}: ${p.phase}`, detail: `Then ${p.next}`, icon: PHASE[p.phase], state: 'info', word: 'ends in', until: p.end }]; }
    if (EVENTS.has(id)) {
      const e = EVENTS.get(id), on = S.happening([e], now)[0];
      if (on) return [row(on, now)];
      const start = S.nextStart(e.schedule, now);
      return [row({ event: e, start, end: start + e.schedule.windowMin * MIN }, now)];
    }
    const kind = LISTS.get(id), events = DATA.events.filter((e) => kind === null || e.kind === kind);
    return [...(id.startsWith('all-') ? S.happening(events, now) : []), ...S.upcoming(events, now, AHEAD)].slice(0, count).map((w) => row(w, now));
  }

  const Source = {
    id: 'gw2', name: 'GW2 Timer', accent: 'd9a441', clock: Clock,
    defaults: ['all-world-boss', 'next-meta'],
    groups, rows,
    theme: { surface: 'var(--surface)', raised: 'var(--surface-2)', line: 'var(--line-strong)', text: 'var(--text)', dim: 'var(--text-dim)', accent: 'var(--boss)', ink: 'var(--surface)', focus: 'var(--focus)' },
  };
  if (node) module.exports = Source;
  else root.StreamerSource = Source;
})(typeof globalThis !== 'undefined' ? globalThis : this);
