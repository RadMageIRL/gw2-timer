// Streamer Mode: the dialog's preview in its box, in a real browser. Like the files it tests, this file is the same in
// every tracker that has it. A preview taller than its box scrolls up and down, and never sideways: the scroll bar that
// comes with it takes width, and the scale has to be worked out for what is left.
import assert from 'node:assert/strict';

const READ = `(() => {
  const s = document.querySelector('.sm-stage'), f = s.querySelector('.sm-fit'), o = s.querySelector('.sm-host'), m = new DOMMatrix(getComputedStyle(o).transform);
  s.scrollTop = 1e6; s.scrollLeft = 1e6; const down = s.scrollTop, across = s.scrollLeft, below = s.getBoundingClientRect().bottom - f.getBoundingClientRect().bottom; s.scrollTop = 0; s.scrollLeft = 0;
  return { bar: s.offsetWidth - s.clientWidth - 2 * s.clientLeft, sideBar: s.offsetHeight - s.clientHeight - 2 * s.clientTop, over: s.scrollWidth - s.clientWidth, tall: s.scrollHeight - s.clientHeight, down, across, below,
    sx: m.a, sy: m.d, unused: s.clientWidth - 20 - f.offsetWidth, drawn: o.offsetWidth + ' x ' + o.offsetHeight, said: document.querySelector('.sm-size strong').textContent };
})()`;

/**
 * `page`: a tracker's page, drawn. `many`: timer ids that make a tall overlay, `few`: ones that make a short one.
 * `bars`: whether this page's scroll bars take width (a phone's do not).
 */
export async function previewCheck(page, { many, few, bars }) {
  await page.eval("[...document.querySelectorAll('[data-streamer]')].find((n) => n.checkVisibility()).click()");
  const ready = "document.querySelector('.sm-dialog[open] .sm-size strong') !== null && / x /.test(document.querySelector('.sm-size strong').textContent)";
  await page.waitFor(ready, 15000);
  const show = async (events, font) => {
    // The size follows a moment after the last change: wait until it is the one of this address, and drawn.
    await page.eval(`(() => { const n = document.querySelector('.sm-dialog input[aria-label="Overlay address to change"]'), strong = document.querySelector('.sm-size strong'); strong.textContent = '';
      n.value = document.querySelector('.sm-dialog input[aria-label="Overlay address"]').value.split('?')[0] + '?v=1&events=${events}&layout=vertical&bg=transparent&font=${font}&brand=1'; n.closest('.sm-row').querySelector('button').click(); })()`);
    await page.waitFor(ready, 15000);
    return page.eval(READ);
  };
  const first = await show(few, 20), tall = await show(many, 40), short = await show(few, 20), again = await show(many, 40);
  for (const [name, r] of [['short', first], ['tall', tall], ['short again', short], ['tall again', again]]) {
    const at = `${name}: ${JSON.stringify(r)}`;
    assert.ok(r.over <= 0 && r.sideBar === 0 && r.across === 0, `nothing sideways, ${at}`);
    assert.ok(r.sx === r.sy && r.sx > 0 && r.sx <= 1, `scaled evenly, ${at}`);
    assert.equal(r.drawn, r.said, `drawn at the recommended size, ${at}`);
  }
  for (const r of [tall, again]) {
    assert.ok(r.tall > 0 && Math.abs(r.down - r.tall) <= 1 && r.below >= 8, `taller than its box, and scrolls to its end: ${JSON.stringify(r)}`);
    assert.equal(r.bar > 0, bars, `the scroll bar takes width: ${JSON.stringify(r)}`);
    assert.ok(r.unused >= 0 && r.unused <= 2, `and fills what is left: ${JSON.stringify(r)}`);
  }
  assert.deepEqual([first.tall, short.tall, short.bar], [0, 0, 0], 'a short one has no scroll bar, also after a tall one');
  assert.deepEqual([short.sx, again.sx], [first.sx, tall.sx], 'and each has its scale back');
  // Everything below makes the dialog longer or shorter, and with it the dialog's own scroll bar comes and goes.
  for (const open of [false, true]) {
    await page.eval(`document.querySelectorAll('.sm-dialog details').forEach((d) => { d.dataset.was ??= d.open ? 'open' : ''; d.open = ${open}; })`);
    await new Promise((r) => setTimeout(r, 150));
    const r = await page.eval(READ);
    assert.ok(r.over <= 0 && r.sideBar === 0 && r.across === 0 && r.sx === again.sx, `the same with every section ${open ? 'open' : 'closed'}: ${JSON.stringify(r)}, before ${again.sx}`);
  }
  await page.eval("document.querySelectorAll('.sm-dialog details').forEach((d) => { d.open = d.dataset.was === 'open'; delete d.dataset.was; })");
  await page.eval("document.querySelector('.sm-dialog').close()");
}
