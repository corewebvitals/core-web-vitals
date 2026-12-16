// node scripts/field-data.mjs <url> [--history] [--out file.json]
//
// Google's CrUX field data (real Chrome users, 28 days) for the page and for the whole site, phone and desktop:
// the p75 and the good / needs improvement / poor shares of LCP, INP, CLS, FCP and TTFB, the LCP sub-parts, whether the
// LCP is an image or text, and the navigation types (how many views come from the back/forward cache, prerender,
// reloads). --history adds the p75 of LCP, INP and CLS for the last 25 weekly periods.
//
// Needs a CrUX API key in CRUX_API_KEY (free: Google Cloud console, enable the Chrome UX Report API, create a key).
// Without a key it tries the PageSpeed Insights API, which shares one small daily quota for everyone and often refuses.
const argv = process.argv.slice(2); const url = argv.find((a) => !a.startsWith('--')); const history = argv.includes('--history');
const outI = argv.indexOf('--out'); const out = outI > -1 ? argv[outI + 1] : null;
if (!url) { console.log('usage: node field-data.mjs <url> [--history] [--out file.json]'); process.exit(1); }
const KEY = process.env.CRUX_API_KEY; const origin = new URL(url).origin;
const METRICS = ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift', 'first_contentful_paint', 'experimental_time_to_first_byte',
  'largest_contentful_paint_image_time_to_first_byte', 'largest_contentful_paint_image_resource_load_delay', 'largest_contentful_paint_image_resource_load_duration', 'largest_contentful_paint_image_element_render_delay',
  'largest_contentful_paint_resource_type', 'navigation_types', 'round_trip_time'];
const SHORT = { largest_contentful_paint: 'LCP', interaction_to_next_paint: 'INP', cumulative_layout_shift: 'CLS', first_contentful_paint: 'FCP', experimental_time_to_first_byte: 'TTFB',
  largest_contentful_paint_image_time_to_first_byte: 'LCP image: TTFB', largest_contentful_paint_image_resource_load_delay: 'LCP image: load delay',
  largest_contentful_paint_image_resource_load_duration: 'LCP image: load duration', largest_contentful_paint_image_element_render_delay: 'LCP image: render delay', round_trip_time: 'round trip time' };
const GOOD = { LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], FCP: [1800, 3000], TTFB: [800, 1800] };
const rate = (m, v) => (GOOD[m] ? (v <= GOOD[m][0] ? 'good' : v <= GOOD[m][1] ? 'needs improvement' : 'poor') : undefined);
const pct = (x) => Math.round(x * 1000) / 10;

async function crux(target, formFactor) {
  const r = await fetch(`https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${KEY}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...target, formFactor, metrics: METRICS }) });
  if (r.status === 404) return { noData: true };
  const j = await r.json(); if (j.error) return { error: j.error.message };
  const o = { period: `${Object.values(j.record.collectionPeriod.firstDate).join('-')} to ${Object.values(j.record.collectionPeriod.lastDate).join('-')}` };
  for (const [k, v] of Object.entries(j.record.metrics)) {
    if (v.fractions) { o[k === 'navigation_types' ? 'navigation types' : 'LCP element'] = Object.fromEntries(Object.entries(v.fractions).map(([a, b]) => [a, pct(b)])); continue; }
    const name = SHORT[k] || k; const p75 = Number(v.percentiles?.p75);
    o[name] = { p75, rating: rate(name, p75), ...(v.histogram?.length === 3 ? { good: pct(v.histogram[0].density || 0), ni: pct(v.histogram[1].density || 0), poor: pct(v.histogram[2].density || 0) } : {}) };
  }
  return o;
}
async function cruxHistory(target, formFactor) {
  const r = await fetch(`https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord?key=${KEY}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...target, formFactor, metrics: METRICS.slice(0, 3) }) });
  if (r.status === 404) return { noData: true };
  const j = await r.json(); if (j.error) return { error: j.error.message };
  const ends = j.record.collectionPeriods.map((p) => Object.values(p.lastDate).join('-'));
  return Object.fromEntries(Object.entries(j.record.metrics).map(([k, v]) => [SHORT[k], ends.map((e, i) => [e, v.percentilesTimeseries.p75s[i]]).slice(-25)]));
}
async function psi(target, strategy) {
  const r = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(target)}&strategy=${strategy}&category=performance`);
  const j = await r.json(); if (j.error) return { error: j.error.message };
  const conv = (le) => { if (!le?.metrics) return { noData: true }; const o = {}; const map = { LARGEST_CONTENTFUL_PAINT_MS: 'LCP', INTERACTION_TO_NEXT_PAINT: 'INP', CUMULATIVE_LAYOUT_SHIFT_SCORE: 'CLS', FIRST_CONTENTFUL_PAINT_MS: 'FCP', EXPERIMENTAL_TIME_TO_FIRST_BYTE: 'TTFB' };
    for (const [k, v] of Object.entries(le.metrics)) { const n = map[k]; if (!n) continue; const p75 = n === 'CLS' ? v.percentile / 100 : v.percentile; o[n] = { p75, rating: rate(n, p75), good: pct(v.distributions[0].proportion), ni: pct(v.distributions[1].proportion), poor: pct(v.distributions[2].proportion) }; } return o; };
  return { page: le2(j.loadingExperience, conv), site: conv(j.originLoadingExperience) };
}
const le2 = (le, conv) => (le && le.id && le.origin_fallback !== true ? conv(le) : { noData: true });

const result = { url, source: KEY ? 'CrUX API' : 'PageSpeed Insights API (CrUX part, no key)', page: {}, site: {} };
for (const [ff, strat] of [['PHONE', 'mobile'], ['DESKTOP', 'desktop']]) {
  if (KEY) {
    result.page[ff] = await crux({ url }, ff); result.site[ff] = await crux({ origin }, ff);
    if (history) { result.history ??= {}; result.history[ff] = { page: await cruxHistory({ url }, ff), site: await cruxHistory({ origin }, ff) }; }
  } else {
    const p = await psi(url, strat); if (p.error) { result.error = `${p.error} Set CRUX_API_KEY (free) for reliable field data.`; break; }
    result.page[ff] = p.page; result.site[ff] = p.site;
  }
}
const text = JSON.stringify(result, null, 1); if (out) (await import('node:fs')).writeFileSync(out, text); console.log(text);
