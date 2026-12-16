// For any browser tool that runs JavaScript in the page (Chrome DevTools MCP evaluate_script, Playwright MCP browser_evaluate,
// Claude in Chrome, a built-in browser). Pass this function as is; a tool that runs plain code needs it as (<this file>)().
// Run it after each phase (load, scroll, click, back): it returns every layout shift since the page was shown, with what moved.
// Shifts within 0.5 s of a click or key press do not count. Chromium browsers only (Firefox and Safari have no layout-shift API).
async (since = 0) => {
  const sel = (el) => { if (!el || el.nodeType !== 1) return null; const p = []; for (let e = el; e && e.nodeType === 1 && p.length < 5; e = e.parentElement) { let s = e.localName; if (e.id) { p.unshift(s + "#" + e.id); break; } const c = [...e.classList].slice(0, 2).join("."); if (c) s += "." + c; p.unshift(s); } return p.join(" > "); };
  const shifts = await new Promise((res) => { const all = []; new PerformanceObserver((l) => all.push(...l.getEntries())).observe({ type: 'layout-shift', buffered: true }); setTimeout(() => res(all), 300); });
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const list = shifts.filter((s) => s.startTime >= since).map((s) => ({
    at: Math.round(s.startTime), value: +s.value.toFixed(4), afterInput: s.hadRecentInput, scrollY: Math.round(scrollY),
    moved: (s.sources || []).map((x) => ({ selector: sel(x.node), from: [x.previousRect.x, x.previousRect.y, x.previousRect.width, x.previousRect.height].map(Math.round), to: [x.currentRect.x, x.currentRect.y, x.currentRect.width, x.currentRect.height].map(Math.round) })),
  }));
  let cls = 0, win = 0, first = 0, prev = 0;
  for (const s of list.filter((s) => !s.afterInput)) { if (s.at - prev > 1000 || s.at - first > 5000) { win = 0; first = s.at; } win += s.value; prev = s.at; cls = Math.max(cls, win); }
  return { now: Math.round(performance.now()), viewport: innerWidth + 'x' + innerHeight, navigationType: nav.type, notRestoredReasons: nav.notRestoredReasons || null, cls: +cls.toFixed(4), shifts: list };
}
