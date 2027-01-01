// Judges repeated timings. One slow moment of a shared computer is forgiven; a page that became slower is not.
// Each sample comes from a fresh page, so a slow first search stays visible. Over the limit may be one sample of the
// set at most, and the median has a tighter limit of its own, so a slowdown of every sample fails earlier than it did
// when one timing was held against the limit alone.
export const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** What is wrong with the timings (ms) of one thing, or '' when nothing is. Fewer than 5 timings judge nothing. */
export function tooSlow(samples, { limit, mid }) {
  if (samples.length < 5 || samples.some((x) => !Number.isFinite(x))) return `needs 5 timings, got ${JSON.stringify(samples)}`;
  const over = samples.filter((x) => x > limit).length, m = median(samples);
  if (over > 1) return `${over} of ${samples.length} over ${limit} ms: ${samples.join(', ')}`;
  if (m > mid) return `median ${m} ms, over ${mid}: ${samples.join(', ')}`;
  return '';
}
