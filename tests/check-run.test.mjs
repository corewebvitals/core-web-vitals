// node --test tests/*.test.mjs   Tests for skills/pagespeed/scripts/check-run.mjs on runs built here, in the formats the measuring scripts write.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const CHECK = new URL('../skills/pagespeed/scripts/check-run.mjs', import.meta.url).pathname;
const SITE = 'https://www.example.com';
const PAGES = [{ type: 'home', url: `${SITE}/` }, { type: 'product', url: `${SITE}/p/1` }];
const SIZE = { phone: '412x823', desktop: '1440x900' };

const shift = (v, el) => ({ at: 900, value: v, scrollY: 0, sources: [{ el, from: '0,0 10x10', to: '0,40 10x10' }], cause: [] });
// measure-cls.mjs output; shifts: { phase: [[value, selector]] } on every run, or a function (run) => that
const clsFile = (url, device, accepted, shifts = {}, runs = 3) => ({ url, size: SIZE[device], clicks: ['nav'], ...(accepted === undefined ? {} : { accepted }),
  runs: Array.from({ length: runs }, (_, i) => { const s = typeof shifts === 'function' ? shifts(i + 1) : shifts;
    const ph = (p) => { const l = (s[p] || []).map(([v, el]) => shift(v, el)); return { cls: l.reduce((a, x) => a + x.value, 0), shifts: l.length, afterInput: 0, largest: l }; };
    return { run: i + 1, phases: { load: ph('load'), scroll: ph('scroll'), 'click nav': ph('click'), 'back (page loaded again)': ph('back') } }; }) });
const lcpFile = (url, device, parts = { ttfb: 150, loadDelay: 50, loadTime: 120, renderDelay: 40 }) => { const t = Object.values(parts).reduce((a, b) => a + b, 0);
  return { url, line: { screen: SIZE[device] }, views: Object.fromEntries(['first', 'internal', 'repeat'].map((v) => [v, { lcp: { t, parts, el: 'img.hero' } }])) }; };
const inpFile = (url, device, ms = { early: 70, body: 30, nav: 60, filter: 80 }, runs = 3, tap) => ({ url, size: SIZE[device], clicks: Object.keys(ms),
  runs: Array.from({ length: runs }, (_, i) => ({ run: i + 1, clicks: Object.entries(ms).map(([click, inp]) => ({ click, inp, parts: {}, ...(tap != null && click !== 'body' ? { tapAfter: { ms: 500, inp: tap } } : {}) })) })) });

// A complete run: two page types, phone and desktop, both visits, three runs each, nothing slow, nothing shifting.
function build(edit = (r) => r) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'check-run-'));
  const r = { run: { site: SITE, consentBanner: true, acceptButton: '#accept', pages: PAGES, findings: [] }, files: {} };
  for (const p of PAGES) for (const dev of ['phone', 'desktop']) {
    r.files[`cls-${p.type}-${dev}-new.json`] = clsFile(p.url, dev);
    r.files[`cls-${p.type}-${dev}-consented.json`] = clsFile(p.url, dev, true);
    for (const n of [1, 2, 3]) r.files[`lcp-${p.type}-${dev}-${n}.json`] = lcpFile(p.url, dev);
    r.files[`inp-${p.type}-${dev}.json`] = inpFile(p.url, dev);
  }
  for (const dev of ['phone', 'desktop']) r.files[`inp-accept-${dev}.json`] = inpFile(PAGES[0].url, dev, { '#accept': 90 }, 3, 60);
  edit(r);
  fs.writeFileSync(path.join(d, 'run.json'), JSON.stringify(r.run));
  for (const [f, j] of Object.entries(r.files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), JSON.stringify(j)); }
  return d;
}
const check = (d) => { const p = spawnSync('node', [CHECK, d, '--json'], { encoding: 'utf8' }); let out; try { out = JSON.parse(p.stdout); } catch { out = { raw: p.stdout + p.stderr }; } return { code: p.status, ...out }; };
const has = (res, re) => res.open.some((m) => re.test(m));

test('a complete run passes', () => { const r = check(build()); assert.deepEqual(r.open, []); assert.equal(r.code, 0); });

test('no run.json is exit 2', () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'check-run-')); assert.equal(check(d).code, 2); });

test('only the phone measured: every desktop cell is open', () => {
  const r = check(build((x) => { for (const f of Object.keys(x.files)) if (f.includes('desktop')) delete x.files[f]; }));
  assert.equal(r.code, 1); assert.ok(has(r, /CLS home desktop new visitor .* load: 0 of 3/)); assert.ok(has(r, /LCP product desktop repeat view: 0 of 3/)); assert.ok(has(r, /INP home desktop: 0 of 3/));
});

test('two runs instead of three is open', () => {
  const r = check(build((x) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, {}, 2); }));
  assert.ok(has(r, /CLS home phone new visitor .* scroll: 2 of 3 runs/));
});

test('only consented visits: the new visitor without consent is open', () => {
  const r = check(build((x) => { for (const f of Object.keys(x.files)) if (f.endsWith('-new.json')) delete x.files[f]; }));
  assert.ok(has(r, /new visitor \(no consent\) load: 0 of 3/));
});

test('no consent banner: one visit is enough', () => {
  const r = check(build((x) => { x.run.consentBanner = false; for (const f of Object.keys(x.files)) if (f.endsWith('-consented.json')) delete x.files[f]; }));
  assert.deepEqual(r.open, []);
});

test('one page type without a reason is open; with a reason it is not', () => {
  const one = (reason) => build((x) => { x.run.pages = [PAGES[0]]; if (reason) x.run.onePageType = reason; for (const f of Object.keys(x.files)) if (f.includes('product')) delete x.files[f]; });
  assert.ok(has(check(one()), /only one page type/)); assert.deepEqual(check(one('a one-page site')).open, []);
});

test('a shift in one run of three without a finding is open', () => {
  const r = check(build((x) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, (n) => (n === 2 ? { load: [[0.22, 'main > h1.hero']] } : {})); }));
  assert.ok(has(r, /CLS home phone: shift up to 0.22 .*"main > h1.hero" has no finding/));
});

test('a finding with a CSS rule closes the shift', () => {
  const r = check(build((x) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, { load: [[0.22, 'main > h1.hero']] });
    x.run.findings.push({ id: 'F1', metric: 'CLS', pages: ['home'], match: 'h1.hero', cause: 'Inter loads late from the banner', status: 'proposed', fix: '@font-face { font-family: Inter-fb; size-adjust: 107%; }' });
    x.files['after/F1/cls.json'] = clsFile(PAGES[0].url, 'phone'); }));
  assert.deepEqual(r.open, []);
});

test('a finding for another device does not close the shift', () => {
  const r = check(build((x) => { x.files['cls-home-desktop-new.json'] = clsFile(PAGES[0].url, 'desktop', undefined, { scroll: [[0.09, 'div.banner']] });
    x.run.findings.push({ id: 'F1', metric: 'CLS', pages: ['home'], devices: ['phone'], match: 'div.banner', cause: 'x', status: 'proposed', fix: '.banner{min-height:80px}' }); }));
  assert.ok(has(r, /CLS home desktop: shift up to 0.09/));
});

test('explaining a shift away with CrUX, the lab or one run is open', () => {
  for (const reason of ['CrUX CLS is 0.02, so visitors do not see it', 'Only in the lab, the banner is not accepted', 'Seen in 1 of 3 runs, likely noise']) {
    const r = check(build((x) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, { load: [[0.2, 'h1.hero']] });
      x.run.findings.push({ id: 'F1', metric: 'CLS', pages: ['home'], match: 'h1.hero', cause: 'font', status: 'accepted', reason }); }));
    assert.ok(has(r, /explains the problem away/), reason); assert.ok(has(r, /never accepted/), reason);
  }
});

test('a vague CLS fix is open', () => {
  const r = check(build((x) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, { load: [[0.2, 'h1.hero']] });
    x.run.findings.push({ id: 'F1', metric: 'CLS', pages: ['home'], match: 'h1.hero', cause: 'font', status: 'proposed', fix: 'Reserve space for the hero' }); }));
  assert.ok(has(r, /is a CSS rule or a width and height/));
});

test('ruling out a metric with CrUX is open; with CoreDash it is not', () => {
  const drop = (x) => { for (const f of Object.keys(x.files)) if (f.startsWith('inp-')) delete x.files[f]; };
  const crux = check(build((x) => { drop(x); x.run.ruledOut = [{ metric: 'INP', pages: ['all'], source: 'crux', basis: 'CrUX INP 120 ms' }]; }));
  assert.ok(has(crux, /only real-user data with attribution/));
  const rum = check(build((x) => { drop(x); x.run.ruledOut = [{ metric: 'INP', pages: ['all'], source: 'coredash', basis: 'INP per element over 40k visits per page type, all under 120 ms' }]; }));
  assert.deepEqual(rum.open, []);
});

test('a slow LCP part without a finding is open, with one it is not', () => {
  const slow = { ttfb: 150, loadDelay: 900, loadTime: 300, renderDelay: 50 };
  const r = check(build((x) => { for (const n of [1, 2, 3]) x.files[`lcp-home-phone-${n}.json`] = lcpFile(PAGES[0].url, 'phone', slow); }));
  assert.ok(has(r, /LCP home phone first view: loadDelay is 900 ms of 1400 ms/)); assert.ok(has(r, /loadTime is 300 ms/));
  const ok = check(build((x) => { for (const n of [1, 2, 3]) x.files[`lcp-home-phone-${n}.json`] = lcpFile(PAGES[0].url, 'phone', slow);
    x.run.findings.push({ id: 'L1', metric: 'LCP', pages: ['home'], devices: ['phone'], part: ['loadDelay', 'loadTime'], cause: 'hero image found late, 280 kB', status: 'proposed', fix: 'preload + AVIF' });
    for (const n of [1, 2, 3]) x.files[`after/L1/lcp-${n}.json`] = lcpFile(PAGES[0].url, 'phone'); }));
  assert.deepEqual(ok.open, []);
});

test('a click that never happened and too few clicks are open', () => {
  const r = check(build((x) => { x.files['inp-home-phone.json'] = inpFile(PAGES[0].url, 'phone', { early: 70, body: 30, nav: 60, cta: null }); }));
  assert.ok(has(r, /the click on "cta" never happened/)); assert.ok(has(r, /INP home phone: 1 click that really happened/));
});

test('a slow click needs a finding', () => {
  const r = check(build((x) => { x.files['inp-home-phone.json'] = inpFile(PAGES[0].url, 'phone', { early: 70, body: 30, nav: 350, filter: 80 }); }));
  assert.ok(has(r, /click on "nav" takes 350 ms and has no finding/));
});

test('fixed without an after-measurement is open; an after-measurement that still shifts is open; a clean one passes', () => {
  const base = (x) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, { load: [[0.2, 'h1.hero']] });
    x.run.findings.push({ id: 'F1', metric: 'CLS', pages: ['home'], devices: ['phone'], match: 'h1.hero', cause: 'font', status: 'fixed', fix: 'h1{min-height:96px}' }); };
  assert.ok(has(check(build(base)), /nothing measured in after\/F1/));
  assert.ok(has(check(build((x) => { base(x); x.files['after/F1/cls.json'] = clsFile(PAGES[0].url, 'phone', undefined, { load: [[0.05, 'h1.hero']] }); })), /still shifts \(up to 0.05\)/));
  assert.deepEqual(check(build((x) => { base(x); x.files['after/F1/cls.json'] = clsFile(PAGES[0].url, 'phone'); })).open, []);
});

test('the in-page script output, wrapped, counts like the scripts', () => {
  const r = check(build((x) => { delete x.files['cls-home-phone-new.json'];
    for (const run of [1, 2, 3]) for (const phase of ['load', 'scroll', 'click', 'back'])
      x.files[`inpage/cls-home-phone-new-${phase}-${run}.json`] = { metric: 'CLS', url: PAGES[0].url, phase, visit: 'new', run, ...(phase === 'click' ? { clicked: ['nav'] } : {}),
        result: { viewport: '412x823', cls: phase === 'scroll' && run === 3 ? 0.12 : 0, shifts: phase === 'scroll' && run === 3 ? [{ at: 5000, value: 0.12, afterInput: false, moved: [{ selector: 'div.reviews' }] }] : [] } }; }));
  assert.equal(r.open.length, 1); assert.ok(has(r, /CLS home phone: shift up to 0.12 .*div.reviews/));
});

test('a page the run does not list is not counted, and the agent is told', () => {
  const r = check(build((x) => { x.files['extra.json'] = clsFile(`${SITE}/other`, 'phone'); }));
  assert.deepEqual(r.open, []); assert.ok(r.notes.some((n) => /not one of the pages/.test(n)));
});

test('a shift seen in the LCP measurement needs a finding too', () => {
  const withShift = (x, shifts) => { const f = lcpFile(PAGES[0].url, 'phone'); f.views.first.cls = 0.221; if (shifts) f.views.first.shifts = shifts; x.files['lcp-home-phone-1.json'] = f; };
  assert.ok(has(check(build((x) => withShift(x, [{ at: 800, value: 0.221, els: ['main > h1.hero'] }]))), /shift up to 0.221 .*load \(first view, LCP measurement\).*h1.hero/));
  assert.ok(has(check(build((x) => withShift(x))), /element not recorded/));
});

const HOOK = new URL('../hooks/stop-check.mjs', import.meta.url).pathname;
const hook = (cwd, session) => { const p = spawnSync('node', [HOOK], { input: JSON.stringify({ cwd, session_id: session, hook_event_name: 'Stop' }), encoding: 'utf8' }); return { code: p.status, out: p.stdout ? JSON.parse(p.stdout) : null }; };
const inFolder = (d) => { const w = fs.mkdtempSync(path.join(os.tmpdir(), 'cwv-work-')); fs.renameSync(d, path.join(w, 'cwv-run')); return w; };

test('stop hook: no run folder, nothing happens', () => { assert.deepEqual(hook(fs.mkdtempSync(path.join(os.tmpdir(), 'cwv-work-')), 't0'), { code: 0, out: null }); });
test('stop hook: a complete run may stop', () => { assert.deepEqual(hook(inFolder(build()), 't1'), { code: 0, out: null }); });
test('stop hook: an open run is held with the list, five times, then let go', () => {
  const w = inFolder(build((x) => { for (const f of Object.keys(x.files)) if (f.includes('desktop')) delete x.files[f]; })); const s = 't2-' + Date.now();
  for (let i = 1; i <= 5; i++) { const h = hook(w, s); assert.equal(h.out.decision, 'block'); assert.match(h.out.reason, new RegExp(`round ${i} of 5`)); assert.match(h.out.reason, /CLS home desktop/); }
  const last = hook(w, s); assert.equal(last.out.decision, undefined); assert.match(last.out.systemMessage, /stopping anyway/);
});
test('stop hook: waiting for the owner may stop', () => {
  const w = inFolder(build((x) => { x.run.waitingForOwner = 'Which page types matter most?'; delete x.files['inp-home-phone.json']; }));
  assert.deepEqual(hook(w, 't3'), { code: 0, out: null });
});
test('the check script is the same in every skill that ships it', () => {
  const a = fs.readFileSync(CHECK, 'utf8');
  for (const s of ['fix-cls', 'fix-lcp', 'fix-inp']) assert.equal(fs.readFileSync(new URL(`../skills/${s}/scripts/check-run.mjs`, import.meta.url), 'utf8'), a, s);
});

test('the accept click: unnamed, unmeasured or slow is open', () => {
  assert.ok(has(check(build((x) => { delete x.run.acceptButton; })), /name the accept button/));
  assert.ok(has(check(build((x) => { delete x.files['inp-accept-desktop.json']; })), /INP accept click \(#accept\) desktop: 0 of 3/));
  assert.ok(has(check(build((x) => { x.files['inp-accept-phone.json'] = inpFile(PAGES[0].url, 'phone', { '#accept': 420 }); })), /click on "#accept" takes 420 ms and has no finding/));
  assert.deepEqual(check(build((x) => { x.run.consentBanner = false; delete x.run.acceptButton; for (const f of Object.keys(x.files)) if (f.endsWith('-consented.json') || f.startsWith('inp-accept')) delete x.files[f]; })).open, []);
});

test('the tap right after accepting: missing or slow is open', () => {
  assert.ok(has(check(build((x) => { x.files['inp-accept-phone.json'] = inpFile(PAGES[0].url, 'phone', { '#accept': 90 }); })), /0 of 3 runs with a tap right after it/));
  assert.ok(has(check(build((x) => { x.files['inp-accept-phone.json'] = inpFile(PAGES[0].url, 'phone', { '#accept': 90 }, 3, 384); })), /click on "tap 500 ms after #accept" takes 384 ms and has no finding/));
  assert.deepEqual(check(build((x) => { x.files['inp-accept-phone.json'] = inpFile(PAGES[0].url, 'phone', { '#accept': 90 }, 3, 384);
    x.run.findings.push({ id: 'I1', metric: 'INP', devices: ['phone'], match: 'tap 500 ms after', cause: '9 gtag.js copies start on consent', status: 'proposed', where: 'server', fix: 'one Google tag with several destinations' }); })).open, []);
});

test('the tap at load: missing or slow is open', () => {
  assert.ok(has(check(build((x) => { x.files['inp-home-phone.json'] = inpFile(PAGES[0].url, 'phone', { body: 30, nav: 60, filter: 80 }); })), /INP home phone: 0 of 3 runs with a tap the moment the page has loaded/));
  assert.ok(has(check(build((x) => { x.files['inp-home-phone.json'] = inpFile(PAGES[0].url, 'phone', { early: 352, body: 30, nav: 60, filter: 80 }); })), /click on "early" takes 352 ms and has no finding/));
});

test('the next page: no speculation rules, no back/forward cache or an uncacheable HTML is open until there is a finding', () => {
  const next = (x, { spec = [], bf = true, cc = 'max-age=900' } = {}) => { for (const n of [1, 2, 3]) { const f = lcpFile(PAGES[0].url, 'phone'); f.views.first.speculation = spec; f.views.first.docs = [{ headers: { 'cache-control': cc } }]; f.back = { fromBfcache: bf, reasons: bf ? 'null' : '["unload-listener"]' }; x.files[`lcp-home-phone-${n}.json`] = f; } };
  assert.ok(has(check(build((x) => next(x))), /LCP home phone next page: no speculation rules/));
  assert.deepEqual(check(build((x) => next(x, { spec: [{ prerender: [] }] }))).open, []);
  assert.ok(has(check(build((x) => next(x, { spec: [{}], bf: false }))), /did not come back from the back\/forward cache in 3 of 3 tries \(\["unload-listener"\]\)/));
  assert.ok(has(check(build((x) => next(x, { spec: [{}], cc: 'private, no-store' }))), /"private, no-store"/));
  assert.deepEqual(check(build((x) => { next(x, { spec: [], bf: false, cc: 'no-store' }); x.run.findings.push({ id: 'N1', metric: 'LCP', pages: ['home'], part: ['speculation', 'bfcache', 'htmlCache'], cause: 'no-store on the HTML and no rules', status: 'owner', question: 'May the HTML be cached for 5 minutes at the CDN?' }); })).open, []);
});

test('a front-end fix is proven with the change applied; a server fix may stay proposed', () => {
  const f = (x, extra) => { x.files['cls-home-phone-new.json'] = clsFile(PAGES[0].url, 'phone', undefined, { load: [[0.2, 'h1.hero']] });
    x.run.findings.push({ id: 'F1', metric: 'CLS', pages: ['home'], match: 'h1.hero', cause: 'font', status: 'proposed', fix: 'h1{min-height:96px}', ...extra }); };
  assert.ok(has(check(build((x) => f(x))), /nothing measured in after\/F1\/. Measure it with the change: the same script with --override/));
  assert.ok(check(build((x) => f(x, { where: 'server' }))).notes.some((n) => /1 server finding/.test(n)));
});

test('two or more front-end fixes are measured together, and together they may not make the LCP worse', () => {
  const two = (x, allParts) => {
    x.run.findings.push({ id: 'A', metric: 'CLS', pages: ['home'], match: 'x', cause: 'c', status: 'proposed', fix: '.x{min-height:9px}' }, { id: 'B', metric: 'CLS', pages: ['home'], match: 'y', cause: 'c', status: 'proposed', fix: '.y{min-height:9px}' });
    for (const id of ['A', 'B']) x.files[`after/${id}/cls.json`] = clsFile(PAGES[0].url, 'phone');
    if (allParts) for (const dev of ['phone', 'desktop']) { x.files[`after/all/cls-${dev}.json`] = clsFile(PAGES[0].url, dev); for (const n of [1, 2, 3]) x.files[`after/all/lcp-${dev}-${n}.json`] = lcpFile(PAGES[0].url, dev, allParts); } };
  assert.ok(has(check(build((x) => two(x))), /all fixes together, LCP phone: 0 of 3 runs in after\/all\//));
  assert.deepEqual(check(build((x) => two(x, { ttfb: 150, loadDelay: 50, loadTime: 120, renderDelay: 40 }))).open, []);
  assert.ok(has(check(build((x) => two(x, { ttfb: 150, loadDelay: 250, loadTime: 120, renderDelay: 40 }))), /all fixes together make the LCP home phone first view worse: 360 ms \[[\d, ]+\] -> 560 ms/));
});

test('all fixes together may not make a click slower: clear is worse, overlapping asks for more runs', () => {
  const two = (x, early) => {
    x.run.findings.push({ id: 'A', metric: 'CLS', pages: ['home'], match: 'x', cause: 'c', status: 'proposed', fix: '.x{min-height:9px}' }, { id: 'B', metric: 'CLS', pages: ['home'], match: 'y', cause: 'c', status: 'proposed', fix: '.y{min-height:9px}' });
    for (const id of ['A', 'B']) x.files[`after/${id}/cls.json`] = clsFile(PAGES[0].url, 'phone');
    for (const dev of ['phone', 'desktop']) { x.files[`after/all/cls-${dev}.json`] = clsFile(PAGES[0].url, dev); for (const n of [1, 2, 3]) x.files[`after/all/lcp-${dev}-${n}.json`] = lcpFile(PAGES[0].url, dev); }
    x.files['inp-home-phone.json'] = { url: PAGES[0].url, size: '412x823', runs: [136, 128, 150].map((e, i) => ({ run: i + 1, clicks: [{ click: 'early', inp: e }, { click: 'nav', inp: 60 }, { click: 'filter', inp: 80 }] })) };
    x.files['after/all/inp-phone.json'] = { url: PAGES[0].url, size: '412x823', runs: early.map((e, i) => ({ run: i + 1, clicks: [{ click: 'early', inp: e }] })) };
    x.files['after/all/inp-desktop.json'] = inpFile(PAGES[0].url, 'desktop');
  };
  assert.ok(has(check(build((x) => two(x, [712, 704, 140]))), /may make the click "early" on home, phone worse: 136 ms .* -> 704 ms .*six runs/));
  assert.ok(has(check(build((x) => two(x, [712, 704, 690]))), /all fixes together make the click "early" on home, phone worse: 136 ms/));
  assert.deepEqual(check(build((x) => two(x, [140, 120, 150]))).open, []);
});

test('when the fixes move the load event, the tap at load is no comparison: taps at a fixed time are asked for', () => {
  const two = (x, fixedToo) => {
    x.run.findings.push({ id: 'A', metric: 'CLS', pages: ['home'], match: 'x', cause: 'c', status: 'proposed', fix: '.x{min-height:9px}' }, { id: 'B', metric: 'CLS', pages: ['home'], match: 'y', cause: 'c', status: 'proposed', fix: '.y{min-height:9px}' },
      { id: 'I', metric: 'INP', pages: ['home'], devices: ['phone'], match: 'early', cause: 'hydration at load', status: 'owner', question: 'Hydrate in parts?' });
    for (const id of ['A', 'B']) x.files[`after/${id}/cls.json`] = clsFile(PAGES[0].url, 'phone');
    for (const dev of ['phone', 'desktop']) { x.files[`after/all/cls-${dev}.json`] = clsFile(PAGES[0].url, dev); for (const n of [1, 2, 3]) x.files[`after/all/lcp-${dev}-${n}.json`] = lcpFile(PAGES[0].url, dev); }
    const runs = (early, load) => [0, 1, 2].map((i) => ({ run: i + 1, clicks: [{ click: 'early', inp: early, loadEvent: load }, ...(fixedToo ? [{ click: 'early@1500', inp: 300 }] : []), { click: 'nav', inp: 60 }, { click: 'filter', inp: 80 }] }));
    x.files['inp-home-phone.json'] = { url: PAGES[0].url, size: '412x823', runs: runs(540, 600) };
    x.files['after/all/inp-phone.json'] = { url: PAGES[0].url, size: '412x823', runs: runs(30, 1400) };
    x.files['after/all/inp-desktop.json'] = inpFile(PAGES[0].url, 'desktop');
  };
  const r = check(build((x) => two(x)));
  assert.ok(has(r, /move the load event on home, phone \(600 -> 1400 ms\): the tap at load moves with it. Measure --click early@1000/));
  assert.deepEqual(check(build((x) => two(x, true))).open, []);
});
