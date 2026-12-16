// For any browser tool that runs JavaScript in the page (Chrome DevTools MCP evaluate_script, Playwright MCP browser_evaluate,
// Claude in Chrome, a built-in browser). Pass this function as is; a tool that runs plain code needs it as (<this file>)().
// Run it after the page has fully loaded. Returns the LCP element(s), the LCP time and its parts. Works in Chromium browsers;
// Firefox has no LCP element details for cross-origin images without Timing-Allow-Origin.
async () => {
  const sel = (el) => { if (!el || el.nodeType !== 1) return null; const p = []; for (let e = el; e && e.nodeType === 1 && p.length < 5; e = e.parentElement) { let s = e.localName; if (e.id) { p.unshift(s + "#" + e.id); break; } const c = [...e.classList].slice(0, 2).join("."); if (c) s += "." + c; p.unshift(s); } return p.join(" > "); };
  const lcps = await new Promise((res) => { const all = []; new PerformanceObserver((l) => all.push(...l.getEntries())).observe({ type: 'largest-contentful-paint', buffered: true }); setTimeout(() => res(all), 300); });
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const ttfb = nav.responseStart || 0;
  const last = lcps[lcps.length - 1];
  let parts = null;
  if (last) {
    const res = last.url ? performance.getEntriesByType('resource').find((r) => r.name === last.url) : null;
    const loadStart = res ? (res.requestStart || res.startTime) : ttfb;
    const loadEnd = res ? res.responseEnd : ttfb;
    parts = { ttfb: Math.round(ttfb), loadDelay: Math.round(Math.max(0, loadStart - ttfb)), loadDuration: Math.round(Math.max(0, loadEnd - loadStart)), renderDelay: Math.round(Math.max(0, last.startTime - Math.max(loadEnd, ttfb))) };
  }
  const img = last && last.element && last.element.localName === 'img' ? last.element : null;
  return {
    viewport: innerWidth + 'x' + innerHeight, navigationType: nav.type, lcp: last ? Math.round(last.startTime) : null, parts,
    element: last ? { selector: sel(last.element), url: last.url || null, size: last.size, lazy: img ? img.loading === 'lazy' : null, fetchpriority: img ? img.getAttribute('fetchpriority') : null } : null,
    candidates: lcps.map((e) => ({ at: Math.round(e.startTime), selector: sel(e.element), url: e.url || null, size: e.size })),
  };
}
