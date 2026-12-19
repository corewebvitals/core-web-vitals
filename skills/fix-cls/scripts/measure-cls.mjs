// node scripts/measure-cls.mjs <url> <out.json> [--line slow|fast|none] [--size WxH] [--runs 3] [--accept <css>] [--click <css>]... [--override <changes.json> [--ids F1,F2]]
//
// Goes through a page the way a visitor does and records every layout shift, per phase:
//   load      from the start until the page has fully loaded (load event, then 2 s without network, at most 30 s)
//   scroll    scrolling down to the bottom in steps (0.8 screen every 0.5 s), then back to the top
//   click     each --click, one after the other (a shift within 0.5 s of the click does not count for CLS: recorded, marked)
//   back      to the first link on the same site and back with the back button; says whether the page came back from
//             the back/forward cache, and if not, why (where Chrome gives the reasons)
// Per phase: the CLS (largest session window: shifts at most 1 s apart, at most 5 s long) and the shifts with the
// elements that moved, where they were and where they went, and the likely cause: the elements above them that appeared
// or changed height in the same frame (a ResizeObserver on the page from DOMContentLoaded; shifts before that have none). Opens a visible Chrome (phone by default: 412x823, touch,
// CPU 4x slower) on one shared slow line. --accept <css>: the accept button of the cookie banner, clicked once before the
// runs, so every run is a visitor who said yes. The page is loaded fresh for every run.
import { createRequire } from 'node:module'; import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadPuppeteer, launch, freePort } from './browser.mjs'; import { applyOverrides } from './overrides.mjs';
const puppeteer = loadPuppeteer();

const argv = process.argv.slice(2); const [url, out] = argv; const clicks = []; const opt = { line: 'slow', size: '412x823', runs: 3 };
for (let i = 2; i < argv.length; i++) { const k = argv[i].replace(/^--/, ''); if (k === 'click') clicks.push(argv[++i]); else opt[k] = argv[++i]; }
if (!url || !out) { console.log('usage: node measure-cls.mjs <url> <out.json> [--line slow|fast|none] [--size WxH] [--runs 3] [--accept <css>] [--click "<css>"] ...'); process.exit(1); }
const [W, H] = opt.size.split('x').map(Number); const phone = W < 1000; const runs = Number(opt.runs);
const L = { slow: ['1.6', '0.75', '150'], fast: ['9', '3', '60'] }[opt.line]; const PORT = await freePort();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proxy = L && spawn('node', [new URL('./throttle-proxy.mjs', import.meta.url).pathname, String(PORT), ...L], { stdio: 'ignore' }); if (proxy) await sleep(600);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cls-'));
const browser = await launch(puppeteer, { userDataDir: dir, defaultViewport: null,
  args: [...(L ? [`--proxy-server=127.0.0.1:${PORT}`] : []), '--no-first-run', '--no-default-browser-check', `--window-size=${Math.max(W + 48, 500)},${H + 137}`] });
const result = { url, line: opt.line, size: opt.size, cpu: phone ? '4x slower' : 'normal', clicks, runs: [] };
const hardStop = setTimeout(() => { console.log('ERR timeout after 12 minutes'); result.error = 'timeout'; fs.writeFileSync(out, JSON.stringify(result, null, 1)); browser.close().finally(() => { proxy?.kill(); process.exit(2); }); }, 12 * 60 * 1000);

// CLS as Chrome counts it: the largest session window of shifts without recent input.
const cls = (shifts) => { let best = 0, cur = 0, first = -1, last = -1; for (const s of shifts.filter((s) => !s.input).sort((a, b) => a.t - b.t)) { if (first < 0 || s.t - last > 1000 || s.t - first > 5000) { cur = 0; first = s.t; } cur += s.v; last = s.t; best = Math.max(best, cur); } return Math.round(best * 1000) / 1000; };

try {
  const page = (await browser.pages())[0]; const ver = (await browser.version()).split('/')[1].split('.')[0];
  if (opt.override) result.override = { file: opt.override, ids: opt.ids || 'all', applied: await applyOverrides(page, opt.override, opt.ids) };
  if (phone) await page.setUserAgent(`Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver}.0.0.0 Mobile Safari/537.36`);
  await page.setViewport({ width: W, height: H, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
  if (phone) await page.emulateCPUThrottling(4);
  await page.evaluateOnNewDocument(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const m = (window.__cls = { phase: nav && nav.type === 'back_forward' ? 'back (page loaded again)' : 'load', shifts: [], restored: false });
    addEventListener('pageshow', (e) => { if (e.persisted) { m.restored = true; m.phase = 'back (from back/forward cache)'; } });
    const sel = (e) => { const p = []; for (let n = e; n && n.nodeType === 1 && p.length < 4; n = n.parentElement) p.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '')); return p.join(' > '); };
    const rect = (r) => `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
    // The cause: elements that appeared or changed height in the same frame, above the element that moved.
    const sizes = new WeakMap(); const fresh = new WeakSet(); const changes = [];
    const ro = new ResizeObserver((es) => { const now = performance.now(); for (const e of es) { const el = e.target; const h = Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height); const prev = sizes.get(el); sizes.set(el, h);
      if (prev === undefined ? fresh.has(el) && h > 0 : prev !== h) { const r = el.getBoundingClientRect(); changes.push({ t: now, el, from: prev ?? 0, to: h, top: r.top + scrollY }); if (changes.length > 3000) changes.splice(0, 1000); } } });
    addEventListener('DOMContentLoaded', () => {
      [...document.querySelectorAll('body *')].slice(0, 8000).forEach((el) => ro.observe(el));
      new MutationObserver((ms) => ms.forEach((mu) => mu.addedNodes.forEach((n) => { if (n.nodeType !== 1) return; for (const el of [n, ...n.querySelectorAll('*')].slice(0, 500)) { fresh.add(el); ro.observe(el); } }))).observe(document.documentElement, { childList: true, subtree: true });
    });
    const causes = (e) => {
      const moved = (e.sources || []).map((s) => s.node).filter(Boolean).map((n) => (n.nodeType === 1 ? n : n.parentElement));
      const topMoved = Math.min(...(e.sources || []).map((s) => s.previousRect.y + scrollY), Infinity);
      const c = changes.filter((x) => x.t >= e.startTime - 120 && x.t <= e.startTime + 30 && x.el.isConnected !== undefined && !moved.some((n) => n === x.el || n.contains(x.el) || x.el.contains(n)) && x.top <= topMoved + 2);
      const leaf = c.filter((x) => !c.some((y) => y !== x && x.el.contains(y.el) && Math.abs(y.to - y.from) >= Math.abs(x.to - x.from) * 0.8));
      return leaf.sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from)).slice(0, 3).map((x) => ({ el: sel(x.el), height: `${x.from} -> ${x.to}`, added: x.from === 0 && fresh.has(x.el) }));
    };
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => m.shifts.push({ phase: m.phase, t: Math.round(e.startTime), v: e.value, input: e.hadRecentInput, scrollY: Math.round(scrollY),
      sources: (e.sources || []).map((s) => ({ el: s.node ? sel(s.node.nodeType === 1 ? s.node : s.node.parentElement) : '(removed from the page)', from: rect(s.previousRect), to: rect(s.currentRect) })), cause: causes(e) }))).observe({ type: 'layout-shift', buffered: true }); } catch {}
  });
  let lastNet = Date.now(); const c = page._client();
  for (const ev of ['Network.requestWillBeSent', 'Network.loadingFinished', 'Network.loadingFailed']) c.on(ev, () => { lastNet = Date.now(); });
  const settle = async () => { const until = Date.now() + 30000; while (Date.now() < until && Date.now() - lastNet < 2000) await sleep(250); await page.evaluate(() => new Promise((r) => requestIdleCallback(r, { timeout: 3000 }))).catch(() => {}); };
  const phase = (p) => page.evaluate((p) => { window.__cls.phase = p; }, p);
  if (opt.accept) { await page.goto(url, { waitUntil: 'load', timeout: 90000 }); await settle(); const a = await page.$(opt.accept); if (a) { await a.click(); await sleep(2500); result.accepted = true; } else { result.accepted = false; console.log('accept button not found:', opt.accept); } }
  for (let run = 1; run <= runs; run++) {
    const r = { run, steps: [] }; result.runs.push(r);
    await page.goto('about:blank'); const t = Date.now(); await page.goto(url, { waitUntil: 'load', timeout: 90000 }); r.loadMs = Date.now() - t; await settle();
    await phase('scroll'); const total = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0, n = 0; y < total && n < 40; y += Math.round(H * 0.8), n++) { await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), y); await sleep(500); }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(1500);
    for (const want of clicks) {
      await phase('click ' + want); const h = await page.$(want);
      if (!h) { r.steps.push({ click: want, error: 'selector not found' }); continue; }
      await h.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(600); const b = await h.boundingBox();
      if (!b || !b.width) { r.steps.push({ click: want, error: 'not visible' }); continue; }
      const before = page.url(); if (phone) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await sleep(2500); if (page.url() !== before) { r.steps.push({ click: want, navigated: page.url() }); await page.goBack().catch(() => {}); await sleep(1500); }
    }
    const shiftsBefore = await page.evaluate(() => window.__cls.shifts);
    // Back/forward: the first visible link on the same site, then the back button.
    const link = await page.evaluate(() => { const here = location.href.split('#')[0]; for (const a of document.querySelectorAll('a[href]')) { const u = new URL(a.href, location.href); const rc = a.getBoundingClientRect(); if (u.origin === location.origin && u.href.split('#')[0] !== here && rc.width && rc.height && !/\.(pdf|zip|jpg|png)$/i.test(u.pathname)) return u.href; } return null; });
    let back = { link };
    if (link) {
      await page.goto(link, { waitUntil: 'load', timeout: 90000 }).catch(() => {}); await sleep(1500);
      await page.goBack({ waitUntil: 'load', timeout: 90000 }).catch(() => {}); await sleep(1000); await settle();
      const s = await page.evaluate(() => { const nav = performance.getEntriesByType('navigation')[0]; const nr = nav && nav.notRestoredReasons; const why = []; const walk = (x) => { if (!x) return; (x.reasons || []).forEach((y) => why.push(y.reason || y)); (x.children || []).forEach(walk); }; walk(nr); return { restored: window.__cls.restored, notRestoredReasons: why, shifts: window.__cls.shifts.filter((x) => x.phase.startsWith('back')) }; });
      back = { link, fromCache: s.restored, notRestoredReasons: s.notRestoredReasons };
      shiftsBefore.push(...s.shifts);
    }
    const phases = [...new Set(shiftsBefore.map((s) => s.phase))];
    r.phases = Object.fromEntries(['load', 'scroll', ...clicks.map((c) => 'click ' + c), ...(link ? [back.fromCache ? 'back (from back/forward cache)' : 'back (page loaded again)'] : []), ...phases].filter((p, i, a) => a.indexOf(p) === i).map((p) => { const s = shiftsBefore.filter((x) => x.phase === p); return [p, { cls: cls(s), shifts: s.length, afterInput: s.filter((x) => x.input).length,
      largest: s.filter((x) => !x.input).sort((a, b) => b.v - a.v).slice(0, 5).map((x) => ({ at: x.t, value: Math.round(x.v * 1000) / 1000, scrollY: x.scrollY, sources: x.sources.slice(0, 3), cause: x.cause })) }]; }));
    r.back = back;
    console.log('run', run, Object.entries(r.phases).map(([p, v]) => `${p}: ${v.cls} (${v.shifts})`).join(' | '), '| back from cache:', back.fromCache, (back.notRestoredReasons || []).join(','));
  }
} catch (e) { result.error = e.message; console.log('ERR', e.message); }
finally { clearTimeout(hardStop); await browser.close().catch(() => {}); proxy?.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const names = [...new Set(result.runs.flatMap((r) => Object.keys(r.phases || {})))];
result.summary = names.map((p) => ({ phase: p, cls: result.runs.map((r) => r.phases?.[p]?.cls ?? null), median: med(result.runs.map((r) => r.phases?.[p]?.cls)) }));
fs.writeFileSync(out, JSON.stringify(result, null, 1)); console.log('summary', JSON.stringify(result.summary));
