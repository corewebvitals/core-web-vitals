// node scripts/check-run.mjs <run folder> [--table] [--json]
//
// Says whether a Core Web Vitals run is complete: every page type measured on phone and desktop, in every phase and
// visit, three runs each, and every shift, slow part of the LCP and slow click found there answered by a finding.
// It reads the measurement files themselves, so nothing is typed over. Exit 0: complete. Exit 1: the list of what is
// still open; do that and run this again. Exit 2: the run folder or run.json cannot be read.
//
// The run folder holds:
//   run.json      what you write: the site, its page types, the findings (see below)
//   *.json        every measurement, as the scripts wrote it (measure-cls.mjs, measure.mjs, measure-inp.mjs), or the
//                 output of an in-page script wrapped as {"metric","url","phase"/"view","visit","run","clicked","result"}
//   after/<id>/   the measurements after finding <id> was applied (same scripts, same pages and devices)
//
// run.json:
// {
//   "site": "https://www.example.com",
//   "consentBanner": true,                       // false when the site shows none: then only the new-visitor visit
//   "acceptButton": "#onetrust-accept-btn-handler", // the accept button of the banner: its click is measured as INP too
//   "pages": [{ "type": "home", "url": "https://www.example.com/" }, { "type": "product", "url": "..." }],
//   "onePageType": "why the site has only one",  // only when it really has one
//   "ruledOut": [{ "metric": "INP", "pages": ["home"], "source": "coredash", "basis": "what the real-user data shows" }],
//   "findings": [{ "id": "F1", "metric": "CLS", "pages": ["home"], "devices": ["phone"], "match": "h1.hero",
//                  "cause": "...", "status": "fixed|proposed|owner|accepted", "where": "front-end|server", "fix": "...", "question": "...?", "reason": "..." }],
//   "waitingForOwner": "the question you asked, while you wait for the answer"
// }
// match: part of the selector of what moved (CLS) or of what was clicked (INP); for LCP give "part" instead
// (ttfb, loadDelay, loadTime, renderDelay; for the next page speculation, bfcache, htmlCache). status: fixed = changed and
// measured again (after/<id>/); proposed = the exact change, not live yet, measured with it applied in the browser
// (--override, into after/<id>/) unless "where" is "server"; owner = a choice for the owner, with the question;
// accepted = not worth a change, with the reason (LCP and INP only: every layout shift gets a fix). Two or more front-end
// fixes: also all together in after/all/, every metric on phone and desktop.
import fs from 'node:fs'; import path from 'node:path';

const DEVICES = ['phone', 'desktop'];
const CLS_PHASES = ['load', 'scroll', 'click', 'back'];
const LCP_VIEWS = ['first', 'repeat', 'internal'];
const LCP_PARTS = ['ttfb', 'loadDelay', 'loadTime', 'renderDelay'];
const RUNS = 3, MIN_SHIFT = 0.001, SLOW_PART_MS = 300, SLOW_PART_SHARE = 0.15, SLOW_CLICK_MS = 200;
// Reasons that are never a reason to leave a measured problem: they explain it away instead of fixing it.
const NOT_A_REASON = [/\bcrux\b/i, /field data|veld ?data|p75|28 (days|dagen)/i, /lighthouse|pagespeed insights/i, /\b(in|only in) (a|the|het) lab\b|alleen in (het )?lab|lab[- ]only/i,
  /not reproduc|niet reproduc|could not reproduce|kon .* niet/i, /\bnoise\b|\bruis\b|flaky|toeval|by chance|random/i, /\b(1|one|een|één) (of|van|out of) (the )?(2|3|two|three|twee|drie)\b|only once|just once|eenmalig|once in/i,
  /search console|core web vitals report|passes? (anyway|already)|haalt (het|de) (al|toch)/i];

const args = process.argv.slice(2); const dir = args.find((a) => !a.startsWith('--')); const wantTable = args.includes('--table'); const wantJson = args.includes('--json');
if (!dir) { console.log('usage: node check-run.mjs <run folder> [--table] [--json]'); process.exit(2); }
const fail = (m) => { console.log('cannot check: ' + m); process.exit(2); };
let run; try { run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8')); } catch (e) { fail(`${path.join(dir, 'run.json')}: ${e.message}`); }

const open = []; const notes = []; const gap = (m) => open.push(m);
const norm = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + (x.pathname.replace(/\/+$/, '') || '/'); } catch { return String(u); } };
const pages = Array.isArray(run.pages) ? run.pages : []; const pageOf = new Map(pages.map((p) => [norm(p.url), p.type]));
const types = [...new Set(pages.map((p) => p.type))];
if (!types.length) gap('run.json: no page types. List every page type that matters (home, category, product or article, search) with one URL each.');
else if (types.length < 2 && !run.onePageType) gap(`run.json: only one page type (${types[0]}). Add the other page types that matter, or say in "onePageType" why the site has only one.`);
const consent = run.consentBanner !== false; const visits = consent ? ['new', 'consented'] : ['new'];
const deviceOf = (size) => { const w = Number(String(size || '').split('x')[0]); return w ? (w < 1000 ? 'phone' : 'desktop') : null; };
const ruled = (metric, type) => (run.ruledOut || []).some((r) => r.metric === metric && (!r.pages || r.pages.includes(type) || r.pages.includes('all')));
for (const r of run.ruledOut || []) {
  if (!/coredash|rum|real.user/i.test(`${r.source}`)) gap(`ruledOut ${r.metric}: only real-user data with attribution can rule a metric out; "${r.source}" is not that. Measure it.`);
  if (NOT_A_REASON.some((x) => x.test(`${r.basis} ${r.source}`))) gap(`ruledOut ${r.metric}: "${r.basis}" leans on CrUX, Lighthouse or the lab. Measure it.`);
}

// --- read every measurement -------------------------------------------------------------------------------------------
const cls = [], lcp = [], inp = []; const nextPage = []; // { type, device, spec, bfcache, reasons, cacheControl }
const read = (file, after) => {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
  const rel = path.relative(dir, file); const type = pageOf.get(norm(j.url));
  const known = j.runs || j.views || j.result;
  if (!known || !j.url) return;
  if (!type) { if (!after) notes.push(`${rel}: ${j.url} is not one of the pages in run.json; not counted.`); return; }
  if (j.error) gap(`${rel}: the measurement stopped with "${j.error}". Measure it again.`);
  // measure-cls.mjs
  if (j.runs && j.runs[0] && 'phases' in j.runs[0]) {
    const device = deviceOf(j.size); const visit = j.accepted === true ? 'consented' : j.accepted === false ? null : 'new';
    if (j.accepted === false) gap(`${rel}: the accept button was not found, so this is not a consented visit. Give the right --accept.`);
    if (!after) j.runs.forEach((r) => { if (r.back && 'fromCache' in r.back) nextPage.push({ rel, type, device, bfcache: !!r.back.fromCache, reasons: (r.back.notRestoredReasons || []).join(',') }); });
    j.runs.forEach((r, i) => { for (const [name, ph] of Object.entries(r.phases || {})) {
      const phase = name.startsWith('click') ? 'click' : name.startsWith('back') ? 'back' : name;
      cls.push({ after, rel, type, device, visit, phase, run: i + 1, value: ph.cls, shifts: (ph.largest || []).map((s) => ({ v: s.value, els: (s.sources || []).map((x) => x.el || '') })) });
    } });
    return;
  }
  // measure.mjs (LCP): one run per file, several views
  if (j.views) {
    const device = deviceOf(j.size || (j.line && j.line.screen)) || deviceOf(guessSize(file));
    for (const [view, v] of Object.entries(j.views)) if (v && v.lcp) lcp.push({ after, rel, type, device, view, lcp: v.lcp.t, parts: v.lcp.parts || {}, el: v.lcp.el });
    const f0 = j.views.first || {}; const doc = (f0.docs || [])[0] || {};
    if (!after) nextPage.push({ rel, type, device, spec: Array.isArray(f0.speculation) ? f0.speculation.length > 0 : null, bfcache: j.back ? !!j.back.fromBfcache : null, reasons: j.back && j.back.reasons, cacheControl: (doc.headers || {})['cache-control'] || '' });
    // A shift seen while measuring the LCP counts too: it is a shift a visitor gets (phase "load" of that view).
    for (const [view, v] of Object.entries(j.views)) if (v && v.cls >= MIN_SHIFT) cls.push({ after, rel, type, device, visit: view === 'first' ? 'new' : view, phase: `load (${view} view, LCP measurement)`, run: 1, value: v.cls,
      shifts: v.shifts ? v.shifts.map((s) => ({ v: s.value, els: s.els || [] })) : [{ v: v.cls, els: [] }] });
    return;
  }
  // measure-inp.mjs
  if (j.runs && j.runs[0] && 'clicks' in j.runs[0]) {
    const device = deviceOf(j.size);
    j.runs.forEach((r, i) => (r.clicks || []).forEach((c) => { inp.push({ after, rel, type, device, run: i + 1, target: c.click, inp: c.inp, parts: c.parts, loadEvent: c.loadEvent });
      if (c.tapAfter) inp.push({ after, rel, type, device, run: i + 1, target: `tap ${c.tapAfter.ms} ms after ${c.click}`, tapAfter: c.click, inp: c.tapAfter.inp, parts: c.tapAfter.parts }); }));
    return;
  }
  // an in-page script, wrapped
  if (j.result && j.metric) {
    const device = deviceOf(j.result.viewport); const runNo = Number(j.run) || 1;
    if (j.metric === 'CLS') {
      if (!CLS_PHASES.includes(j.phase)) { gap(`${rel}: "phase" must be one of ${CLS_PHASES.join(', ')}.`); return; }
      if (j.phase === 'click' && !(j.clicked || []).length) gap(`${rel}: a click phase needs "clicked": the elements you clicked.`);
      cls.push({ after, rel, type, device, visit: j.visit === 'consented' ? 'consented' : 'new', phase: j.phase, run: runNo, value: j.result.cls,
        shifts: (j.result.shifts || []).filter((s) => !s.afterInput).map((s) => ({ v: s.value, els: (s.moved || []).map((m) => m.selector || '') })) });
    } else if (j.metric === 'LCP') {
      const p = j.result.parts || {}; lcp.push({ after, rel, type, device, view: j.view || 'first', lcp: j.result.lcp, el: j.result.element && j.result.element.selector,
        parts: { ttfb: p.ttfb, loadDelay: p.loadDelay, loadTime: p.loadTime ?? p.loadDuration, renderDelay: p.renderDelay } });
    } else if (j.metric === 'INP') {
      (j.result.clicks || []).forEach((c) => inp.push({ after, rel, type, device, run: runNo, target: c.target, inp: c.inp, parts: c }));
    }
  }
};
const guessSize = (f) => (/desktop|-d-|1440|1350/i.test(path.basename(f)) ? '1440x900' : '412x823');
const walk = (d, after) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name);
  if (n.isDirectory()) { if (!after && n.name === 'after') { for (const f of fs.readdirSync(p, { withFileTypes: true })) if (f.isDirectory()) walk(path.join(p, f.name), f.name); } else if (!/traces$/.test(n.name)) walk(p, after); }
  else if (n.name.endsWith('.json') && n.name !== 'run.json') read(p, after); } };
walk(dir, null);

const before = (xs) => xs.filter((x) => !x.after);
const med = (a) => { const b = a.filter((x) => typeof x === 'number').sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : null; };
const findings = Array.isArray(run.findings) ? run.findings : [];
const covers = (f, metric, type, device) => f.metric === metric && (!f.pages || f.pages.includes(type) || f.pages.includes('all')) && (!f.devices || f.devices.includes(device));
const matches = (f, sel) => [].concat(f.match || []).some((m) => m && (sel.includes(m) || m.includes(sel)));

function isAccept(t) { return !!(run.acceptButton && t && !/^tap \d+ ms after /.test(t) && (t === run.acceptButton || t.includes(run.acceptButton) || run.acceptButton.includes(t))); }

// --- CLS -------------------------------------------------------------------------------------------------------------
const table = [];
for (const type of types) {
  if (ruled('CLS', type)) { table.push([type, 'CLS', 'ruled out', '', '']); continue; }
  for (const device of DEVICES) for (const visit of visits) {
    const row = CLS_PHASES.map((phase) => { const xs = before(cls).filter((x) => x.type === type && x.device === device && x.visit === visit && x.phase === phase);
      const n = new Set(xs.map((x) => x.rel + '#' + x.run)).size;
      if (n < RUNS) gap(`CLS ${type} ${device} ${visit === 'new' ? 'new visitor (no consent)' : 'after consent'} ${phase}: ${n} of ${RUNS} runs${phase === 'click' && !n ? ' (name the menu, accordions, tabs, "load more" with --click)' : ''}.`);
      return n ? `${xs.map((x) => x.value).join('/')}` : '—'; });
    table.push([type, 'CLS', device, visit, row.join(' | ')]);
  }
}
const seen = new Map();
for (const x of before(cls)) for (const s of x.shifts) if (s.v >= MIN_SHIFT) {
  const sel = s.els.find(Boolean) || `(element not recorded, in ${x.rel})`; const key = `${x.type}|${x.device}|${sel}`;
  // A shift whose element was removed before it could be named can only be tied to a finding on the same page and device.
  const named = s.els.filter((e) => e && !/^\(removed/.test(e));
  if (findings.some((f) => covers(f, 'CLS', x.type, x.device) && (named.length ? named.some((e) => matches(f, e)) : true))) continue;
  const k = seen.get(key) || { x, sel, v: 0, n: 0, phases: new Set() }; k.v = Math.max(k.v, s.v); k.n++; k.phases.add(`${x.visit}/${x.phase}`); seen.set(key, k);
}
for (const k of seen.values()) gap(`CLS ${k.x.type} ${k.x.device}: shift up to ${k.v} (${k.n}x, ${[...k.phases].join(', ')}) of "${k.sel}" has no finding. Find what caused it and give the fix with its measured size.`);

// --- LCP -------------------------------------------------------------------------------------------------------------
for (const type of types) {
  if (ruled('LCP', type)) { table.push([type, 'LCP', 'ruled out', '', '']); continue; }
  for (const device of DEVICES) {
    const cells = LCP_VIEWS.map((view) => { const xs = before(lcp).filter((x) => x.type === type && x.device === device && x.view === view);
      if (xs.length < RUNS) gap(`LCP ${type} ${device} ${view} view: ${xs.length} of ${RUNS} runs.`);
      if (!xs.length) return '—';
      const m = med(xs.map((x) => x.lcp));
      for (const part of LCP_PARTS) { const pm = med(xs.map((x) => x.parts[part]));
        if (pm >= SLOW_PART_MS && m && pm / m >= SLOW_PART_SHARE && !findings.some((f) => covers(f, 'LCP', type, device) && [].concat(f.part || []).includes(part)))
          gap(`LCP ${type} ${device} ${view} view: ${part} is ${pm} ms of ${m} ms and has no finding. Say what holds it and the fix, or why it stays.`); }
      const pm = (k) => med(xs.map((x) => x.parts[k])); return `${m} (TTFB ${pm('ttfb')} · delay ${pm('loadDelay')} · load ${pm('loadTime')} · render ${pm('renderDelay')})`; });
    table.push([type, 'LCP', device, 'first | repeat | internal: the whole chain', cells.join(' | ')]);
  }
}

// --- the next page: the chain does not end at the first view ------------------------------------------------------
const hasPart = (type, device, part) => findings.some((f) => covers(f, 'LCP', type, device) && [].concat(f.part || []).includes(part));
for (const type of types) for (const device of DEVICES) {
  const xs = nextPage.filter((x) => x.type === type && x.device === device); if (!xs.length) continue;
  const spec = xs.filter((x) => x.spec !== null && x.spec !== undefined); const bf = xs.filter((x) => x.bfcache !== null && x.bfcache !== undefined);
  if (spec.length && spec.every((x) => !x.spec) && !hasPart(type, device, 'speculation')) gap(`LCP ${type} ${device} next page: no speculation rules, so every next page starts from nothing. Give a finding with part "speculation": the rules to add, or why not.`);
  if (bf.some((x) => !x.bfcache) && !hasPart(type, device, 'bfcache')) gap(`LCP ${type} ${device} back button: the page did not come back from the back/forward cache in ${bf.filter((x) => !x.bfcache).length} of ${bf.length} tries (${[...new Set(bf.filter((x) => !x.bfcache).map((x) => x.reasons).filter(Boolean))].join('; ') || 'no reason given'}). Give a finding with part "bfcache".`);
  if (xs.some((x) => /no-store|no-cache|max-age=0|private/i.test(x.cacheControl || '')) && !hasPart(type, device, 'htmlCache')) gap(`LCP ${type} ${device}: the HTML is sent with "${xs.find((x) => /no-store|no-cache|max-age=0|private/i.test(x.cacheControl || '')).cacheControl}": no CDN or browser cache for the next view, and no-store also blocks the back/forward cache. Give a finding with part "htmlCache".`);
  table.push([type, 'next page', device, 'speculation | back/forward | HTML cache', `${spec.length ? (spec.some((x) => x.spec) ? 'yes' : 'no') : '—'} | ${bf.length ? `${bf.filter((x) => x.bfcache).length}/${bf.length}` : '—'} | ${(xs.find((x) => x.cacheControl) || {}).cacheControl || '—'}`]);
}

// --- INP -------------------------------------------------------------------------------------------------------------
for (const type of types) {
  if (ruled('INP', type)) { table.push([type, 'INP', 'ruled out', '', '']); continue; }
  for (const device of DEVICES) {
    const xs = before(inp).filter((x) => x.type === type && x.device === device);
    const runs = new Set(xs.map((x) => x.rel + '#' + x.run)).size; const fired = [...new Set(xs.filter((x) => typeof x.inp === 'number' && !/^(body|early(@\d+)?)$/.test(x.target) && !isAccept(x.target) && !x.tapAfter).map((x) => x.target))];
    if (runs < RUNS) gap(`INP ${type} ${device}: ${runs} of ${RUNS} runs.`);
    const early = new Set(xs.filter((x) => x.target === 'early').map((x) => x.rel + '#' + x.run)).size;
    if (runs && early < RUNS) gap(`INP ${type} ${device}: ${early} of ${RUNS} runs with a tap the moment the page has loaded (--click early${consent ? ', with --accept' : ''}). A visitor who goes on at once taps while the tags start.`);
    if (runs && fired.length < 2) gap(`INP ${type} ${device}: ${fired.length} click${fired.length === 1 ? '' : 's'} that really happened, besides an empty spot. Click at least two things a visitor uses (menu, filter, add to cart, tabs).`);
    for (const t of new Set(xs.map((x) => x.target))) { const ys = xs.filter((x) => x.target === t); const m = med(ys.map((x) => x.inp));
      if (ys.every((y) => y.inp == null)) gap(`INP ${type} ${device}: the click on "${t}" never happened in ${ys.length} runs. Fix the selector or pick another element.`);
      else if (m >= SLOW_CLICK_MS && !findings.some((f) => covers(f, 'INP', type, device) && matches(f, t))) gap(`INP ${type} ${device}: click on "${t}" takes ${m} ms and has no finding.`); }
    table.push([type, 'INP', device, `${runs} runs`, [...new Set(xs.map((x) => x.target))].map((t) => `${t}: ${med(xs.filter((x) => x.target === t).map((x) => x.inp)) ?? '—'}`).join(', ')]);
  }
}

// --- the accept click: every new visitor makes it, and tags often start all at once on it -------------------------------
if (consent && !types.every((t) => ruled('INP', t))) {
  if (!run.acceptButton) gap('run.json: name the accept button of the cookie banner in "acceptButton" (its CSS selector), and measure that click as a new visitor: measure-inp.mjs with --click "<it>" and without --accept, on phone and desktop.');
  else for (const device of DEVICES) {
    const xs = before(inp).filter((x) => x.device === device && isAccept(x.target));
    const n = new Set(xs.map((x) => x.rel + '#' + x.run)).size; const fired = xs.filter((x) => typeof x.inp === 'number');
    if (n < RUNS) gap(`INP accept click (${run.acceptButton}) ${device}: ${n} of ${RUNS} runs. Measure it as a new visitor: measure-inp.mjs --click "${run.acceptButton}" without --accept.`);
    else if (!fired.length) gap(`INP accept click ${device}: the click on "${run.acceptButton}" never happened. Fix the selector.`);
    const taps = before(inp).filter((x) => x.device === device && x.tapAfter && isAccept(x.tapAfter)); const nt = new Set(taps.map((x) => x.rel + '#' + x.run)).size;
    if (n >= RUNS && nt < RUNS) gap(`INP accept click ${device}: ${nt} of ${RUNS} runs with a tap right after it. Add --tap-after 500: a visitor taps on right away, while the tags that waited for consent start.`);
    table.push(['(all)', 'INP', device, 'accept click | tap 0.5 s after', `${med(xs.map((x) => x.inp)) ?? '—'} | ${med(taps.map((x) => x.inp)) ?? '—'}`]);
  }
}

// --- the findings themselves -----------------------------------------------------------------------------------------
const ids = new Set();
for (const f of findings) {
  const id = f.id || '(no id)'; if (ids.has(id)) gap(`finding ${id}: the id is used twice.`); ids.add(id);
  if (!['CLS', 'LCP', 'INP'].includes(f.metric)) gap(`finding ${id}: metric must be CLS, LCP or INP.`);
  if (!f.cause) gap(`finding ${id}: no cause. Say what causes it, checked on the page.`);
  const words = `${f.reason || ''} ${f.question || ''} ${f.cause || ''}`; const bad = NOT_A_REASON.find((x) => x.test(words));
  if (bad && f.status !== 'fixed' && f.status !== 'proposed') gap(`finding ${id}: "${words.trim().slice(0, 120)}" explains the problem away (${bad.source.split('|')[0]}). A measured problem gets a fix.`);
  if (f.status === 'accepted') { if (f.metric === 'CLS') gap(`finding ${id}: a layout shift is never accepted; give it room.`); else if (!f.reason) gap(`finding ${id}: accepted, but no reason.`); }
  else if (f.status === 'owner') { if (!/\?\s*$/.test(f.question || '')) gap(`finding ${id}: an owner's choice needs the question for the owner, ending in "?".`); if (!f.fix) notes.push(`finding ${id}: no fix given for when the owner says yes.`); }
  else if (f.status === 'proposed' || f.status === 'fixed') {
    if (!f.fix) gap(`finding ${id}: ${f.status}, but the fix is not written down.`);
    else if (f.metric === 'CLS' && !/\{[^}]*:[^}]*\}|width=|height=|aspect-ratio|size-adjust|min-height/i.test(f.fix)) gap(`finding ${id}: a CLS fix is a CSS rule or a width and height with the measured size; "${f.fix.slice(0, 80)}" is not.`);
    // A front-end fix is proven before it is handed over: measured with the change applied in the browser (--override), or
    // after it went live. A server fix that cannot be applied in the browser says so with "where": "server".
    const server = f.where === 'server';
    const aCls = cls.filter((x) => x.after === id), aLcp = lcp.filter((x) => x.after === id), aInp = inp.filter((x) => x.after === id);
    if (!aCls.length && !aLcp.length && !aInp.length) { if (f.status === 'fixed' || !server) gap(`finding ${id}: nothing measured in after/${id}/. Measure it with the change: the same script with --override <changes.json> --ids ${id} (or after it is live), into after/${id}/. A change only the server can make: "where": "server".`); }
    if (f.metric === 'CLS' && aCls.length) { const still = aCls.flatMap((x) => x.shifts).filter((s) => s.v >= MIN_SHIFT && s.els.some((e) => matches(f, e)));
      if (still.length) gap(`finding ${id}: with the fix "${f.match}" still shifts (up to ${Math.max(...still.map((s) => s.v))}).`);
      const n = new Set(aCls.map((x) => x.rel + '#' + x.run)).size; if (n < RUNS) gap(`finding ${id}: ${n} of ${RUNS} runs with the fix.`); }
    if (f.metric === 'LCP' && aLcp.length) { const n = new Set(aLcp.map((x) => x.rel)).size; if (n < RUNS) gap(`finding ${id}: ${n} of ${RUNS} runs with the fix.`);
      for (const view of LCP_VIEWS) { const b = med(before(lcp).filter((x) => covers(f, 'LCP', x.type, x.device) && x.device === aLcp[0].device && x.view === view).map((x) => x.lcp)), a = med(aLcp.filter((x) => x.view === view).map((x) => x.lcp));
        if (b != null && a != null) notes.push(`finding ${id}: LCP ${aLcp[0].device} ${view} view ${b} -> ${a} ms (median)${a > b * 1.05 ? ': WORSE, find what the fix does to the rest of the chain' : ''}.`); } }
    if (f.metric === 'INP' && aInp.length) { const a = med(aInp.filter((x) => matches(f, x.target)).map((x) => x.inp)); if (a >= SLOW_CLICK_MS) gap(`finding ${id}: the click still takes ${a} ms with the fix.`); }
  } else gap(`finding ${id}: status must be fixed, proposed, owner or accepted.`);
}
for (const id of new Set([...cls, ...lcp, ...inp].map((x) => x.after).filter(Boolean))) if (!ids.has(id) && id !== 'all') notes.push(`after/${id}/ is named after no finding, so it proves nothing: name the folder after the finding it measures.`);
// All front-end fixes together: the page is one chain, and fixes act on each other (a preload does little while a blocking
// script stands before the image). Measure them together in after/all/, every metric on phone and desktop.
const front = findings.filter((f) => (f.status === 'proposed' || f.status === 'fixed') && f.where !== 'server');
// Worse or not, judged on the spread: medians apart by more than the margin, and the runs do not overlap (or there are
// six runs on each side). Overlapping runs with a worse median: not known yet, so measure more.
const worse = (b, a, factor, plus) => { b = b.filter((x) => typeof x === 'number'); a = a.filter((x) => typeof x === 'number'); if (!b.length || !a.length) return 'no';
  const mb = med(b), ma = med(a); if (ma <= mb * factor + plus) return 'no'; return Math.min(...a) > Math.max(...b) || (a.length >= 6 && b.length >= 6) ? 'yes' : 'maybe'; };
const loadMoved = (type, device) => { const sel = (x) => x.device === device && x.type === type && x.target === 'early' && typeof x.loadEvent === 'number' && x.loadEvent > 0;
  const lb = med(before(inp).filter(sel).map((x) => x.loadEvent)), la = med(inp.filter((x) => x.after === 'all').filter(sel).map((x) => x.loadEvent));
  return { lb, la, moved: lb != null && la != null && Math.abs(la - lb) > Math.max(150, lb * 0.2) }; };
const verdict = (what, b, a, unit = 'ms') => { const w = worse(b, a, ...(unit === 'ms' ? [1.2, 20] : [1, 0.01])); if (w === 'no') return;
  const show = (xs) => `${med(xs)}${unit === 'ms' ? ' ms' : ''} [${xs.filter((x) => typeof x === 'number').join(', ')}]`;
  gap(w === 'yes' ? `all fixes together make ${what} worse: ${show(b)} -> ${show(a)}. Find which fix does it (each alone, the same measurement) and what it does to the rest of the chain.`
    : `all fixes together may make ${what} worse: ${show(b)} -> ${show(a)}, but the runs overlap. Measure both again until each side has six runs.`); };
if (front.length >= 2) {
  const aL = lcp.filter((x) => x.after === 'all'), aC = cls.filter((x) => x.after === 'all'), aI = inp.filter((x) => x.after === 'all');
  for (const device of DEVICES) {
    if (new Set(aL.filter((x) => x.device === device).map((x) => x.rel)).size < RUNS) gap(`all fixes together, LCP ${device}: ${new Set(aL.filter((x) => x.device === device).map((x) => x.rel)).size} of ${RUNS} runs in after/all/. Measure with --override <all changes>: the fixes act on each other.`);
    if (new Set(aC.filter((x) => x.device === device).map((x) => x.rel + '#' + x.run)).size < RUNS) gap(`all fixes together, CLS ${device}: fewer than ${RUNS} runs in after/all/.`);
    if (findings.some((f) => f.metric === 'INP' && f.where !== 'server') && new Set(aI.filter((x) => x.device === device).map((x) => x.rel + '#' + x.run)).size < RUNS) gap(`all fixes together, INP ${device}: fewer than ${RUNS} runs in after/all/.`);
    for (const type of new Set(aL.map((x) => x.type))) for (const view of LCP_VIEWS) { const sel = (x) => x.device === device && x.type === type && x.view === view;
      const bs = before(lcp).filter(sel).map((x) => x.lcp), as = aL.filter(sel).map((x) => x.lcp);
      if (bs.length && as.length) { notes.push(`all fixes together: LCP ${type} ${device} ${view} view ${med(bs)} -> ${med(as)} ms (median).`); verdict(`the LCP ${type} ${device} ${view} view`, bs, as); } }
    // every click measured before, the tap at load and the accept click included
    for (const k of new Set(aI.filter((x) => x.device === device).map((x) => x.type + '\u0000' + x.target))) { const [type, t] = k.split('\u0000');
      const bs = before(inp).filter((x) => x.device === device && x.type === type && x.target === t).map((x) => x.inp), as = aI.filter((x) => x.device === device && x.type === type && x.target === t).map((x) => x.inp);
      if (bs.length && as.length) { notes.push(`all fixes together: INP ${type} ${device} "${t}" ${med(bs)} -> ${med(as)} ms (median).`); if (!(t === 'early' && loadMoved(type, device).moved)) verdict(`the click "${t}" on ${type}, ${device}`, bs, as); } }
    // A fix that moves the load event moves the tap at load with it: a later load event puts the tap past the work without
    // less work. Then the tap at load says nothing; compare taps at a fixed time instead (--click early@<ms>).
    for (const type of new Set(aI.map((x) => x.type))) { const { lb, la, moved } = loadMoved(type, device);
      if (moved) { const ms = Math.round(Math.max(lb, 1000) / 500) * 500;
        const fixed = (xs) => new Set(xs.filter((x) => x.device === device && x.type === type && /^early@\d+$/.test(x.target)).map((x) => x.target));
        const both = [...fixed(before(inp))].filter((t) => fixed(aI).has(t));
        notes.push(`all fixes together move the load event on ${type}, ${device}: ${lb} -> ${la} ms (median), so the tap at load is not a fair comparison.`);
        if (!both.length) gap(`all fixes together move the load event on ${type}, ${device} (${lb} -> ${la} ms): the tap at load moves with it. Measure --click early@${ms} and early@${ms + 1000} before and with the fixes, ${RUNS} runs each.`); } }
    // CLS per phase and visit
    for (const type of new Set(aC.map((x) => x.type))) for (const ph of CLS_PHASES) for (const visit of visits) { const sel = (x) => x.device === device && x.type === type && x.phase === ph && x.visit === visit;
      const bs = before(cls).filter(sel).map((x) => x.value), as = aC.filter(sel).map((x) => x.value);
      if (bs.length && as.length) verdict(`CLS ${type} ${device} ${visit === 'new' ? 'new visitor' : 'after consent'} ${ph}`, bs, as, 'cls'); }
  }
}
const unproven = findings.filter((f) => f.status === 'proposed' && f.where === 'server').length;
if (unproven) notes.push(`${unproven} server finding(s) not measured with the change: say so in the report.`);

// --- out -------------------------------------------------------------------------------------------------------------
const done = !open.length;
if (wantJson) { console.log(JSON.stringify({ done, open, notes, table }, null, 1)); process.exit(done ? 0 : 1); }
if (wantTable || done) { console.log('| page type | metric | device | visit | per phase / view |\n|---|---|---|---|---|'); for (const r of table) console.log(`| ${r.join(' | ')} |`); console.log(''); }
for (const n of notes) console.log('note: ' + n);
if (done) { console.log(`COMPLETE: ${types.length} page types, ${cls.length + lcp.length + inp.length} measurements, ${findings.length} findings.`); process.exit(0); }
console.log(`NOT DONE: ${open.length} open. Do these, then run this check again:`); open.slice(0, 60).forEach((m, i) => console.log(`${i + 1}. ${m}`));
if (open.length > 60) console.log(`... and ${open.length - 60} more.`);
if (run.waitingForOwner) console.log(`(waiting for the owner: ${run.waitingForOwner})`);
process.exit(1);
