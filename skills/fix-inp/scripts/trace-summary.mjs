// node scripts/trace-summary.mjs <trace.json or trace.json.gz>
//
// Reads a Chrome performance trace with one click in it and says what happened in that click, from the trace itself:
// the interaction (from the EventTiming events), every task on the page's main thread during it, and per script the
// time it took, what started it (click, pointerdown, a timer, an animation frame, a microtask) and the forced style and
// layout it caused. Also what ran in the seconds before the click: timers that fire again and again, and work on hover.
// The trace itself stays the source: open it in Chrome DevTools > Performance to see every call.
import fs from 'node:fs'; import zlib from 'node:zlib';

export function summarise(trace) {
  const all = Array.isArray(trace) ? trace : trace.traceEvents;
  // The page's main thread: the renderer of the main frame.
  const start = all.find((e) => e.name === 'TracingStartedInBrowser');
  const frames = start?.args?.data?.frames || [];
  const main = frames.find((f) => !f.parent) || frames[0];
  const threads = all.filter((e) => e.ph === 'M' && e.name === 'thread_name' && e.args.name === 'CrRendererMain');
  const mt = threads.find((t) => t.pid === main?.processId) || threads[0];
  if (!mt) return { error: 'no renderer main thread in the trace' };
  const pid = mt.pid, tid = mt.tid;

  // Complete events on that thread (B/E pairs turned into one event with a duration).
  const evs = []; const open = [];
  for (const e of all.filter((e) => e.pid === pid && e.tid === tid).sort((a, b) => a.ts - b.ts)) {
    if (e.ph === 'X') evs.push({ name: e.name, ts: e.ts, dur: e.dur || 0, args: e.args || {} });
    else if (e.ph === 'B') open.push(e);
    else if (e.ph === 'E') { const b = open.pop(); if (b) evs.push({ name: b.name, ts: b.ts, dur: e.ts - b.ts, args: { ...b.args, ...e.args } }); }
  }
  evs.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  // Nesting: each event gets its parent.
  const stack = [];
  for (const e of evs) { while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop(); e.parent = stack.at(-1) || null; e.kids = 0; if (e.parent) e.parent.kids += e.dur; stack.push(e); }

  // The interaction: the longest EventTiming with an interactionId.
  const et = []; const etOpen = new Map();
  for (const e of all.filter((e) => e.name === 'EventTiming')) {
    if (e.ph === 'b') etOpen.set(e.id2?.local || e.id, e);
    else if (e.ph === 'e') { const b = etOpen.get(e.id2?.local || e.id); const d = b?.args?.data; if (d?.interactionId) et.push({ type: d.type, ts: b.ts, end: e.ts }); }
  }
  let win;
  if (et.length) { const top = et.reduce((a, b) => (b.end - b.ts > a.end - a.ts ? b : a)); win = { from: Math.min(...et.map((x) => x.ts)), to: Math.max(...et.map((x) => x.end)), types: [...new Set(et.map((x) => x.type))], inp: Math.round((top.end - top.ts) / 1000) }; }
  else { const first = evs.find((e) => e.name === 'EventDispatch' && /^(pointerdown|touchstart|mousedown|keydown|click)$/.test(e.args.data?.type)); if (!first) return { error: 'no interaction in the trace' }; win = { from: first.ts, to: first.ts + 300000, types: [], inp: null, note: 'no EventTiming in the trace: window is 300 ms from the first input event' }; }

  const ctx = (e) => { for (let p = e; p; p = p.parent) { if (p.name === 'EventDispatch') return p.args.data?.type; if (p.name === 'TimerFire') return 'timer'; if (p.name === 'FireAnimationFrame') return 'animation frame'; if (p.name === 'FireIdleCallback') return 'idle callback'; if (p.name === 'RunMicrotasks') return 'microtask'; if (p.name === 'EvaluateScript' || p.name === 'v8.compile') return 'script load'; if (p.name === 'ParseHTML') return 'html parse'; } return 'other'; };
  const src = (e) => { for (let p = e; p; p = p.parent) { const d = p.args.data || {}; if ((p.name === 'FunctionCall' || p.name === 'EvaluateScript' || p.name === 'v8.compile') && d.url) return d.url; if (p.name === 'FunctionCall' || p.name === 'EvaluateScript') return '(inline or no url)'; } return null; };
  const inJs = (e) => { for (let p = e.parent; p; p = p.parent) if (p.name === 'FunctionCall' || p.name === 'EvaluateScript' || p.name === 'RunMicrotasks') return true; return false; };
  const ms = (us) => Math.round(us / 100) / 10;

  const tally = (from, to) => {
    const scripts = new Map(); let layout = 0, style = 0, paint = 0, forced = 0, forcedN = 0, layoutN = 0, styleEls = 0; const tasks = [];
    for (const e of evs) {
      if (e.ts + e.dur <= from || e.ts >= to) continue;
      if (!e.parent && (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask')) tasks.push({ at: ms(e.ts - from), ms: ms(e.dur) });
      const self = Math.max(0, e.dur - e.kids);
      if (e.name === 'Layout') { layout += self; layoutN++; if (inJs(e)) { forced += e.dur; forcedN++; } continue; }
      if (e.name === 'UpdateLayoutTree' || e.name === 'RecalculateStyles') { style += self; styleEls += e.args.elementCount || e.args.beginData?.elementCount || 0; if (inJs(e)) { forced += e.dur; forcedN++; } continue; }
      if (/^(Paint|PrePaint|Layerize|Commit|UpdateLayer|CompositeLayers|PaintImage|RasterTask)$/.test(e.name)) { paint += self; continue; }
      const u = src(e); if (!u) continue;
      const s = scripts.get(u) || { url: u, ms: 0, via: new Set(), forcedLayout: 0, fns: new Map() }; s.ms += self; s.via.add(ctx(e));
      if (e.name === 'FunctionCall' && e.args.data?.functionName) s.fns.set(e.args.data.functionName, (s.fns.get(e.args.data.functionName) || 0) + e.dur);
      scripts.set(u, s);
    }
    for (const e of evs) if ((e.name === 'Layout' || e.name === 'UpdateLayoutTree') && e.ts < to && e.ts + e.dur > from && inJs(e)) { const u = src(e); if (u && scripts.has(u)) scripts.get(u).forcedLayout += e.dur; }
    const list = [...scripts.values()].filter((s) => s.ms >= 500).sort((a, b) => b.ms - a.ms).map((s) => ({ url: s.url.slice(0, 160), ms: ms(s.ms), via: [...s.via], forcedLayoutMs: ms(s.forcedLayout), functions: [...s.fns].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, d]) => `${n} ${ms(d)}`) }));
    return { tasks: tasks.filter((t) => t.ms >= 1), scripts: list, styleMs: ms(style), styleElements: styleEls, layoutMs: ms(layout), layouts: layoutN, forcedStyleAndLayout: { count: forcedN, ms: ms(forced) }, paintMs: ms(paint) };
  };

  const out = { inp: win.inp, events: win.types, windowMs: ms(win.to - win.from), click: tally(win.from, win.to) };
  if (win.note) out.note = win.note;
  // Before the click: timers that fire more than once, and hover and move handlers.
  const t0 = evs[0]?.ts ?? win.from; const timers = new Map();
  for (const e of evs) if (e.name === 'TimerFire' && e.ts < win.from) { const id = e.args.data?.timerId; const t = timers.get(id) || { n: 0, ts: [], ms: 0, url: null }; t.n++; t.ts.push(e.ts); t.ms += e.dur; const k = evs.find((x) => x.parent === e && x.name === 'FunctionCall'); if (k?.args.data?.url) t.url = k.args.data.url; timers.set(id, t); }
  out.before = {
    seconds: ms(win.from - t0) / 1000,
    repeatingTimers: [...timers.values()].filter((t) => t.n >= 3).map((t) => ({ url: (t.url || '(unknown)').slice(0, 160), fired: t.n, everyMs: Math.round((t.ts.at(-1) - t.ts[0]) / (t.n - 1) / 1000), totalMs: ms(t.ms) })).sort((a, b) => b.totalMs - a.totalMs),
    hover: (() => { const h = new Map(); for (const e of evs) if (e.name === 'EventDispatch' && e.ts < win.from && /^(pointerover|pointerenter|mouseover|mouseenter|pointermove|mousemove)$/.test(e.args.data?.type) && e.dur >= 500) { const k = e.args.data.type; const x = h.get(k) || { type: k, n: 0, ms: 0, scripts: new Set() }; x.n++; x.ms += e.dur; for (const f of evs) if (f.parent === e && f.args.data?.url) x.scripts.add(f.args.data.url.slice(0, 160)); h.set(k, x); } return [...h.values()].map((x) => ({ ...x, ms: ms(x.ms), scripts: [...x.scripts] })); })(),
    busy: tally(t0, win.from).scripts.slice(0, 6),
  };
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const f = process.argv[2]; if (!f) { console.log('usage: node trace-summary.mjs <trace.json[.gz]>'); process.exit(1); }
  let buf = fs.readFileSync(f); if (f.endsWith('.gz')) buf = zlib.gunzipSync(buf);
  console.log(JSON.stringify(summarise(JSON.parse(buf)), null, 1));
}
