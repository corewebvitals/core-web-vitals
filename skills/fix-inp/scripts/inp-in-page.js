// For any browser tool that runs JavaScript in the page (Chrome DevTools MCP evaluate_script, Playwright MCP browser_evaluate,
// Claude in Chrome, a built-in browser). Pass this function as is; a tool that runs plain code needs it as (<this file>)().
// Run it once BEFORE the clicks (it starts listening) and once AFTER: then it returns every interaction with its time and three parts.
// Without the first run it only sees clicks of 104 ms and longer (the browser keeps only those for later).
// It says WHICH click is slow and WHERE in the click the time goes. It does not say which script: that needs a performance trace.
async () => {
  const sel = (el) => { if (!el || el.nodeType !== 1) return null; const p = []; for (let e = el; e && e.nodeType === 1 && p.length < 5; e = e.parentElement) { let s = e.localName; if (e.id) { p.unshift(s + "#" + e.id); break; } const c = [...e.classList].slice(0, 2).join("."); if (c) s += "." + c; p.unshift(s); } return p.join(" > "); };
  if (!window.__cwvInp) {
    window.__cwvInp = [];
    new PerformanceObserver((l) => window.__cwvInp.push(...l.getEntries())).observe({ type: 'event', buffered: true, durationThreshold: 16 });
    await new Promise((r) => setTimeout(r, 300));
    return { listening: true, note: 'Now click, then run this again.' };
  }
  await new Promise((r) => setTimeout(r, 300));
  const events = window.__cwvInp;
  const byId = new Map();
  for (const e of events) { if (!e.interactionId) continue; const cur = byId.get(e.interactionId); if (!cur || e.duration > cur.duration) byId.set(e.interactionId, e); }
  const clicks = [...byId.values()].sort((a, b) => a.startTime - b.startTime).map((e) => ({
    at: Math.round(e.startTime), type: e.name, target: sel(e.target), inp: Math.round(e.duration),
    inputDelay: Math.round(e.processingStart - e.startTime), processing: Math.round(e.processingEnd - e.processingStart), presentation: Math.round(e.startTime + e.duration - e.processingEnd),
  }));
  return { viewport: innerWidth + 'x' + innerHeight, worst: clicks.reduce((m, c) => (c.inp > (m ? m.inp : -1) ? c : m), null), clicks };
}
