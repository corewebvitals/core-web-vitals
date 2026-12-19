// node scripts/measure-inp.mjs <url> <out.json> [--line slow|fast|none] [--size WxH] [--runs 3] [--accept <css>] [--click <css>]... [--click body] [--override <changes.json> [--ids F1,F2]]
//
// Opens a visible Chrome (phone by default: 412x823, touch, CPU 4x slower), loads the page, waits until it has fully
// loaded (load event, then 2 s without network requests, at most 30 s), then performs each --click in the order given,
// as a real tap. "body" taps an empty spot that has no link, button or form field under it: whatever runs there runs on
// every click. The page is loaded fresh for every run, so each run starts in the same state.
//
// Per click it records a Chrome performance trace (2 s before the click, the click, 1.5 s after) and saves it next to
// <out.json> as <out>-traces/run<N>-<i>.json.gz: open it in Chrome DevTools > Performance. From the trace it summarises
// what happened in the click (scripts/trace-summary.mjs): per script the time, what started it and the forced style and
// layout; style, layout and paint; and before the click the timers that keep firing and the work on hover. On desktop
// the mouse rests on the target for 0.5 s before the click, as a visitor's would. The total and the three parts of the
// chain come from Event Timing in the page. A click that navigates away is recorded as such.
// --accept <css>: the accept button of the cookie banner. It is clicked once before the runs, so every run measures the
// page as a visitor who said yes (tags loaded). "body" skips fixed and sticky layers (banners, bars).
// The page is loaded again before every click, so an open menu or panel never covers the next target.
// --new-visitor: cookies, storage and cache are cleared before every load, so the cookie banner is there every time:
// measure its accept button with --click "<accept button>" (without --accept).
// --click early: tap the page the moment it fires its load event (a layer the script puts there, no link under it):
// with --accept, the visitor who said yes and goes on at once, while the tags that waited for consent start.
// --click early@2000: the same tap at a fixed time after the navigation starts. Compare fixes with this when they move
// the load event: a later load event moves the tap at load past the work, without less work.
// --tap-after <ms>: after each click (not body), tap an empty spot <ms> later, as a visitor who taps on right away;
// recorded as tapAfter. After the accept click this shows the tags that all start on consent.
import { createRequire } from 'node:module'; import zlib from 'node:zlib'; import { summarise } from './trace-summary.mjs'; import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadPuppeteer, launch, freePort } from './browser.mjs'; import { applyOverrides } from './overrides.mjs';
const puppeteer = loadPuppeteer();

const argv = process.argv.slice(2); const [url, out] = argv; const clicks = []; const opt = { line: 'slow', size: '412x823', runs: 3 };
for (let i = 2; i < argv.length; i++) { const k = argv[i].replace(/^--/, ''); if (k === 'click') clicks.push(argv[++i]); else if (k === 'new-visitor') opt.newVisitor = true; else opt[k] = argv[++i]; }
const tapAfter = opt['tap-after'] ? Number(opt['tap-after']) : 0;
if (!url || !out || !clicks.length) { console.log('usage: node measure-inp.mjs <url> <out.json> [--line slow|fast|none] [--size WxH] [--runs 3] [--accept <css>] --click body --click "<css>" ...'); process.exit(1); }
const [W, H] = opt.size.split('x').map(Number); const phone = W < 1000; const runs = Number(opt.runs);
const L = { slow: ['1.6', '0.75', '150'], fast: ['9', '3', '60'] }[opt.line]; const PORT = await freePort();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proxy = L && spawn('node', [new URL('./throttle-proxy.mjs', import.meta.url).pathname, String(PORT), ...L], { stdio: 'ignore' }); if (proxy) await sleep(600);
const tdir = out.replace(/\.json$/, '') + '-traces'; fs.mkdirSync(tdir, { recursive: true });
const CATS = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'disabled-by-default-devtools.timeline.stack', 'devtools.timeline.async', 'v8.execute', 'blink.user_timing', 'latencyInfo', 'disabled-by-default-v8.cpu_profiler'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inp-'));
const browser = await launch(puppeteer, { userDataDir: dir, defaultViewport: null,
  args: [...(L ? [`--proxy-server=127.0.0.1:${PORT}`] : []), '--no-first-run', '--no-default-browser-check', `--window-size=${Math.max(W + 48, 500)},${H + 137}`] });
const result = { url, line: opt.line, size: opt.size, cpu: phone ? '4x slower' : 'normal', clicks, runs: [] };
const hardStop = setTimeout(() => { console.log('ERR timeout after 9 minutes'); result.error = 'timeout'; fs.writeFileSync(out, JSON.stringify(result, null, 1)); browser.close().finally(() => { proxy?.kill(); process.exit(2); }); }, 9 * 60 * 1000);

try {
  const page = (await browser.pages())[0]; const ver = (await browser.version()).split('/')[1].split('.')[0];
  if (opt.override) result.override = { file: opt.override, ids: opt.ids || 'all', applied: await applyOverrides(page, opt.override, opt.ids) };
  if (phone) await page.setUserAgent(`Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver}.0.0.0 Mobile Safari/537.36`);
  await page.setViewport({ width: W, height: H, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
  if (phone) await page.emulateCPUThrottling(4);
  await page.evaluateOnNewDocument(() => {
    const m = (window.__inp = { ev: [] });
    const sel = (e) => { const p = []; for (let n = e; n && n.nodeType === 1 && p.length < 4; n = n.parentElement) p.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '')); return p.join(' > '); };
    // for --click early: a plain layer at a known place, there from DOMContentLoaded, so it can be tapped the moment the page loads
    document.addEventListener('DOMContentLoaded', () => { if (!window.__cwvEarly) return; const d = document.createElement('div'); d.id = '__cwv_early'; d.style.cssText = `position:fixed;left:${Math.round(innerWidth / 2) - 20}px;top:${Math.round(innerHeight * 0.28) - 20}px;width:40px;height:40px;z-index:2147483647;background:transparent`; document.body.appendChild(d); });
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.interactionId) m.ev.push({ id: e.interactionId, name: e.name, start: e.startTime, dur: e.duration, ps: e.processingStart, pe: e.processingEnd, target: sel(e.target) }); })).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {}
  });
  let inflight = 0, lastNet = Date.now(); const c = page._client();
  c.on('Network.requestWillBeSent', () => { inflight++; lastNet = Date.now(); }); c.on('Network.loadingFinished', () => { inflight = Math.max(0, inflight - 1); lastNet = Date.now(); }); c.on('Network.loadingFailed', () => { inflight = Math.max(0, inflight - 1); lastNet = Date.now(); });
  const load = async () => {
    if (opt.newVisitor) { await c.send('Network.clearBrowserCookies').catch(() => {}); await c.send('Network.clearBrowserCache').catch(() => {}); await c.send('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' }).catch(() => {}); }
    const t = Date.now(); await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    const loadMs = Date.now() - t; const until = Date.now() + 30000;
    while (Date.now() < until && Date.now() - lastNet < 2000) await sleep(250);
    await page.evaluate(() => new Promise((r) => requestIdleCallback(r, { timeout: 3000 }))); return loadMs;
  };
  // The tap right after a click lands on a small plain layer the script puts on the page, away from the clicked
  // element: no link or button can be under it, and the page's own listeners on the document and body still run.
  const tapSpot = (avoid) => page.evaluate((a) => {
    const d = document.createElement('div'); d.id = '__cwv_tap'; const y = a && a.y + a.height / 2 < innerHeight * 0.5 ? innerHeight * 0.72 : innerHeight * 0.28;
    d.style.cssText = `position:fixed;left:${Math.round(innerWidth / 2) - 20}px;top:${Math.round(y) - 20}px;width:40px;height:40px;z-index:2147483647;background:transparent`;
    document.body.appendChild(d); return { x: Math.round(innerWidth / 2), y: Math.round(y), el: 'div#__cwv_tap' };
  }, avoid);
  const emptySpot = () => page.evaluate(() => {
    const bad = 'a,button,input,select,textarea,label,summary,details,[role=button],[role=link],[role=dialog],[onclick],[tabindex]:not([tabindex="-1"]),iframe,video';
    for (let y = Math.round(innerHeight * 0.3); y < innerHeight - 20; y += 23) for (let x = 14; x < innerWidth - 14; x += 31) {
      const e = document.elementFromPoint(x, y); if (!e || getComputedStyle(e).cursor === 'pointer') continue;
      const hit = e.closest(bad); if (hit) { const r = hit.getBoundingClientRect(); if (r.width * r.height < innerWidth * innerHeight * 0.5) continue; }
      if (e.tagName === 'IMG' || e.tagName === 'svg') continue;
      let fixed = false; for (let n = e; n && n !== document.body; n = n.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(n).position)) { fixed = true; break; } if (fixed) continue; return { x, y, el: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/)[0] : '') };
    }
    return null;
  });
  if (opt.accept) { await load(); const a = await page.$(opt.accept); if (a) { await a.click(); await sleep(2500); result.accepted = true; } else { result.accepted = false; console.log('accept button not found:', opt.accept); } }
  for (let run = 1; run <= runs; run++) {
    const r = { run, clicks: [] }; result.runs.push(r);
    let first = true;
    for (const want of clicks) {
      const em = /^early(?:@(\d+))?$/.exec(want);
      if (em) { // tap the page the moment it has loaded (early), or at a fixed time after the navigation starts (early@2000)
        const at = em[1] ? +em[1] : 0; const rec = { click: want }; r.clicks.push(rec);
        await page.evaluateOnNewDocument(() => { window.__cwvEarly = true; }); await page.goto('about:blank');
        await page.tracing.start({ categories: CATS }); const w = Date.now();
        if (at) { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch((e) => { rec.error = e.message; });
          await page.waitForFunction((ms) => performance.now() >= ms, { polling: 10, timeout: 90000 }, at).catch(() => {}); }
        else await page.goto(url, { waitUntil: 'load', timeout: 90000 }).catch((e) => { rec.error = e.message; });
        const ex = Math.round(W / 2), ey = Math.round(H * 0.28); rec.at = { x: ex, y: ey, ...(at ? { afterStartMs: at } : { afterLoadMs: 0 }) }; rec.loadMs = Date.now() - w;
        if (phone) await page.touchscreen.tap(ex, ey); else await page.mouse.click(ex, ey);
        await sleep(1500);
        const buf = await page.tracing.stop().catch(() => null);
        if (buf) { const f = `${tdir}/run${run}-${r.clicks.length}.json.gz`; fs.writeFileSync(f, zlib.gzipSync(buf)); rec.traceFile = f; try { rec.trace = summarise(JSON.parse(Buffer.from(buf).toString())); } catch (e) { rec.trace = { error: e.message }; } }
        const m = await page.evaluate(() => window.__inp); const top = m.ev.reduce((a, b) => (!a || b.dur > a.dur ? b : a), null);
        rec.inp = top ? Math.round(top.dur) : null; if (top) rec.parts = { inputDelay: Math.round(top.ps - top.start), processing: Math.round(top.pe - top.ps), presentation: Math.round(top.start + top.dur - top.pe) };
        rec.loadEvent = await page.evaluate(() => Math.round(performance.getEntriesByType('navigation')[0]?.loadEventEnd || 0)).catch(() => null);
        await page.evaluateOnNewDocument(() => { window.__cwvEarly = false; }).catch(() => {});
        console.log(run, (at ? `early (tap at ${at} ms)` : 'early (tap at load)').padEnd(28), 'INP', rec.inp, JSON.stringify(rec.parts || {})); continue;
      }
      const ms = await load(); if (first) { r.loadMs = ms; first = false; }
      const rec = { click: want }; r.clicks.push(rec);
      let pt;
      if (want === 'body') pt = await emptySpot();
      else {
        const h = await page.waitForSelector(want, { visible: true, timeout: 8000 }).catch(() => null);
        if (!h) { rec.error = 'selector not found'; console.log(run, want, 'NOT FOUND'); continue; }
        await h.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(800);
        const b = await h.boundingBox(); if (!b || !b.width) { rec.error = 'not visible'; console.log(run, want, 'NOT VISIBLE'); continue; }
        pt = { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
      }
      if (!pt) { rec.error = 'no empty spot'; continue; }
      rec.at = pt; const before = page.url();
      await page.tracing.start({ categories: CATS }); await sleep(2000);
      if (!phone) { await page.mouse.move(pt.x, pt.y, { steps: 5 }); await sleep(500); }
      const spot2 = tapAfter && want !== 'body' ? await tapSpot(pt.box) : null;
      const t0 = await page.evaluate(() => performance.now()); const w0 = Date.now(); let t1 = Infinity;
      if (phone) await page.touchscreen.tap(pt.x, pt.y); else await page.mouse.click(pt.x, pt.y);
      // The page may be busy now: time the second tap by the wall clock, not by asking the page.
      if (spot2) { await sleep(tapAfter); t1 = t0 + (Date.now() - w0); if (phone) await page.touchscreen.tap(spot2.x, spot2.y); else await page.mouse.click(spot2.x, spot2.y); }
      await sleep(1500);
      const buf = await page.tracing.stop().catch(() => null);
      if (buf) { const f = `${tdir}/run${run}-${r.clicks.length}.json.gz`; fs.writeFileSync(f, zlib.gzipSync(buf)); rec.traceFile = f; try { rec.trace = summarise(JSON.parse(Buffer.from(buf).toString())); } catch (e) { rec.trace = { error: e.message }; } }
      if (page.url() !== before) { rec.navigated = page.url(); console.log(run, want.padEnd(28).slice(0, 28), 'navigated to', page.url()); continue; }
      const m = await page.evaluate(() => window.__inp); const ev = m.ev.filter((e) => e.start >= t0 - 5 && e.start < t1 - 5);
      if (spot2) { const ev2 = m.ev.filter((e) => e.start >= t1 - 5); const top2 = ev2.reduce((a, b) => (!a || b.dur > a.dur ? b : a), null);
        rec.tapAfter = { ms: tapAfter, inp: top2 ? Math.round(top2.dur) : null, target: top2?.target, parts: top2 ? { inputDelay: Math.round(top2.ps - top2.start), processing: Math.round(top2.pe - top2.ps), presentation: Math.round(top2.start + top2.dur - top2.pe) } : null };
        console.log(run, ('tap ' + tapAfter + ' ms after').padEnd(28), 'INP', rec.tapAfter.inp, JSON.stringify(rec.tapAfter.parts)); }
      if (!ev.length) { rec.inp = null; rec.note = 'no event of 16 ms or more: fast, or no interaction registered'; console.log(run, want.padEnd(28).slice(0, 28), 'under 16 ms or none'); continue; }
      const top = ev.reduce((a, b) => (b.dur > a.dur ? b : a));
      rec.inp = Math.round(top.dur); rec.target = top.target; rec.events = [...new Set(ev.map((e) => e.name))];
      rec.parts = { inputDelay: Math.round(top.ps - top.start), processing: Math.round(top.pe - top.ps), presentation: Math.round(top.start + top.dur - top.pe) };
      const c2 = rec.trace?.click; const top3 = (c2?.scripts || []).slice(0, 3).map((s) => `${s.ms}ms ${s.url.split('/')[2] || s.url} (${s.via.join(',')})`).join(' | ');
      console.log(run, want.padEnd(28).slice(0, 28), 'INP', rec.inp, JSON.stringify(rec.parts), top3, c2 ? `forced ${c2.forcedStyleAndLayout.ms}ms style ${c2.styleMs} layout ${c2.layoutMs} paint ${c2.paintMs}` : '');
      await sleep(700);
    }
  }
} catch (e) { result.error = e.message; console.log('ERR', e.message); }
finally { clearTimeout(hardStop); await browser.close().catch(() => {}); proxy?.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
result.summary = clicks.map((c, i) => ({ click: c, inp: result.runs.map((r) => r.clicks[i]?.inp ?? null), median: med(result.runs.map((r) => r.clicks[i]?.inp)),
  ...(tapAfter && c !== 'body' ? { tapAfter: result.runs.map((r) => r.clicks[i]?.tapAfter?.inp ?? null), tapAfterMedian: med(result.runs.map((r) => r.clicks[i]?.tapAfter?.inp)) } : {}) }));
result.newVisitor = !!opt.newVisitor;
fs.writeFileSync(out, JSON.stringify(result, null, 1)); console.log('summary', JSON.stringify(result.summary));
