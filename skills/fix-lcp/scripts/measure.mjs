// node scripts/measure.mjs <url> <out.json> [slow|fast] [WxH, default 412x823; 1000 wide and up is a desktop] [--block <part of a URL>]...
// Views: first (empty cache), internal (a real click), repeat, back button. One at a time.
// --override <changes.json> [--ids F1,F2]: apply those changes to every page in the browser before measuring (see overrides.mjs).
// --block: every request whose URL contains that text fails, in every view. Measure once with and once without a script
// to see whether the LCP depends on it before you move it to after the load event.
// The JSON holds per view: ttfb, fcp, lcp with sub-parts, requests (start, end, kB, priority, blocking), images, longTasks, docs (headers); plus headOrder and a .png of the first screen.
import { createRequire } from 'node:module'; import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadPuppeteer, launch, freePort } from './browser.mjs';
const puppeteer = loadPuppeteer();
const raw = process.argv.slice(2), pos = [], block = [], ov = {}; for (let i = 0; i < raw.length; i++) raw[i] === '--block' ? block.push(raw[++i]) : raw[i] === '--override' ? (ov.file = raw[++i]) : raw[i] === '--ids' ? (ov.ids = raw[++i]) : pos.push(raw[i]);
import { applyOverrides } from './overrides.mjs';
const [url, out, line = 'slow', size = '412x823'] = pos; const [W, H] = size.split('x').map(Number); const phone = W < 1000;
const L = { slow: ['1.6', '0.75', '150'], fast: ['9', '3', '60'] }[line]; const PORT = await freePort();
const proxy = spawn('node', [new URL('./throttle-proxy.mjs', import.meta.url).pathname, String(PORT), ...L], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); await sleep(600);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcp-'));
const browser = await launch(puppeteer, { userDataDir: dir, args: [`--proxy-server=127.0.0.1:${PORT}`, '--no-first-run', '--no-default-browser-check', `--window-size=${Math.max(W + 48, 500)},${H + 137}`], defaultViewport: null });
const result = { url, blocked: block.length ? block : undefined, line: { down_mbit: L[0], rtt_ms: L[2], screen: size, cpu: phone ? '4x slower' : 'normal', shared_line: true }, views: {} };
try {
  const ver = (await browser.version()).split('/')[1].split('.')[0];
  const page = (await browser.pages())[0]; const c = page._client();
  if (ov.file) { result.override = { file: ov.file, ids: ov.ids || 'all', applied: await applyOverrides(page, ov.file, ov.ids) }; }
  if (phone) await page.setUserAgent(`Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver}.0.0.0 Mobile Safari/537.36`);
  await page.setViewport({ width: W, height: H, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
  if (phone) await page.emulateCPUThrottling(4);
  if (block.length) { await c.send('Network.enable'); await c.send('Network.setBlockedURLs', { urls: block.map((b) => `*${b}*`) }); console.log('blocked:', block.join(', ')); }
  await page.evaluateOnNewDocument(() => {
    const m = (window.__m = { lcp: [], long: [], loaf: [], shifts: 0, shiftList: [], persisted: null });
    const sel = (e) => { if (!e) return null; const p = []; for (let n = e; n && n.nodeType === 1 && p.length < 4; n = n.parentElement) p.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '')); return p.join(' > '); };
    const ob = (type, f) => { try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true }); } catch {} };
    ob('largest-contentful-paint', (e) => m.lcp.push({ t: Math.round(e.startTime), url: e.url || null, size: e.size, el: sel(e.element), html: e.element?.outerHTML.slice(0, 350), text: e.url ? null : e.element?.textContent?.trim().slice(0, 80) }));
    ob('longtask', (e) => m.long.push({ t: Math.round(e.startTime), d: Math.round(e.duration) }));
    ob('long-animation-frame', (e) => m.loaf.push({ t: Math.round(e.startTime), d: Math.round(e.duration), scripts: e.scripts.map((s) => ({ d: Math.round(s.duration), src: s.sourceURL.slice(0, 120), by: s.invoker.slice(0, 80) })) }));
    ob('layout-shift', (e) => { if (!e.hadRecentInput) { m.shifts += e.value; if (m.shiftList.length < 20) m.shiftList.push({ at: Math.round(e.startTime), value: Math.round(e.value * 1000) / 1000, els: (e.sources || []).slice(0, 3).map((x) => sel(x.node && x.node.nodeType === 1 ? x.node : x.node && x.node.parentElement)) }); } });
    addEventListener('pageshow', (e) => { m.persisted = e.persisted; });
  });
  let reqs = new Map(), docs = [];
  c.on('Network.requestWillBeSent', (e) => { if (e.request.url.startsWith('data:')) return; reqs.set(e.requestId, { url: e.request.url, type: e.type, prio: e.request.initialPriority, t: e.timestamp, by: e.initiator.type, block: e.renderBlockingBehavior }); });
  c.on('Network.resourceChangedPriority', (e) => { const r = reqs.get(e.requestId); if (r) r.prioLater = e.newPriority; });
  c.on('Network.responseReceived', (e) => { const r = reqs.get(e.requestId); if (!r) return; r.status = e.response.status; r.proto = e.response.protocol; r.cached = e.response.fromDiskCache || e.response.fromPrefetchCache || false; if (e.type === 'Document') { const h = Object.fromEntries(Object.entries(e.response.headers).map(([k, v]) => [k.toLowerCase(), v])); docs.push({ url: e.response.url, status: e.response.status, headers: Object.fromEntries(['cache-control', 'cf-cache-status', 'age', 'content-encoding', 'server', 'server-timing', 'alt-svc', 'x-cache', 'x-litespeed-cache', 'vary', 'link', 'speculation-rules'].filter((k) => h[k]).map((k) => [k, h[k].slice(0, 250)])) , setsCookie: !!h['set-cookie'] }); } });
  c.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r) { r.end = e.timestamp; r.kb = +(e.encodedDataLength / 1024).toFixed(1); } });
  const collect = async (name, act) => {
    reqs = new Map(); docs = []; await act(); await sleep(6000);
    const d = await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0], m = window.__m, r = performance.getEntriesByType('resource'), l = m.lcp.at(-1);
      const res = l?.url && r.find((x) => x.name === l.url); const ttfb = n.activationStart ? Math.max(0, n.responseStart - n.activationStart) : n.responseStart;
      const vis = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.top < innerHeight && b.bottom > 0 && b.left < innerWidth && b.right > 0; };
      const svg = [...document.querySelectorAll('svg')]; const bytes = (a) => Math.round(a.reduce((s, e) => s + e.outerHTML.length, 0) / 1024);
      return { url: location.href, title: document.title, navType: n.type, proto: n.nextHopProtocol, ttfb: Math.round(ttfb), activationStart: Math.round(n.activationStart || 0), htmlKB: { transfer: +(n.transferSize / 1024).toFixed(1), decoded: +(n.decodedBodySize / 1024).toFixed(1) }, htmlEnd: Math.round(n.responseEnd), fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd),
        lcp: l && { ...l, parts: res ? { ttfb: Math.round(ttfb), loadDelay: Math.round(Math.max(0, (res.requestStart || res.startTime) - ttfb)), loadTime: Math.round(res.responseEnd - Math.max(ttfb, res.requestStart || res.startTime)), renderDelay: Math.round(l.t - res.responseEnd) } : { ttfb: Math.round(ttfb), renderDelay: Math.round(l.t - ttfb) } }, lcpCandidates: m.lcp.map((x) => `${x.t} ${x.el}`), cls: +m.shifts.toFixed(3), shifts: m.shiftList, longTasks: m.long.slice(0, 25), loaf: m.loaf.slice(0, 12), persisted: m.persisted,
        notRestored: n.notRestoredReasons ? JSON.stringify(n.notRestoredReasons).slice(0, 600) : null,
        dom: document.querySelectorAll('*').length, inlineSvg: { n: svg.length, kb: bytes(svg) }, inlineCssKB: bytes([...document.querySelectorAll('style')]), inlineJsKB: bytes([...document.querySelectorAll('script:not([src])')]),
        speculation: [...document.querySelectorAll('script[type=speculationrules]')].map((s) => s.textContent.slice(0, 500)), fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.weight} ${f.style} display:${f.display}`),
        images: [...document.images].slice(0, 40).map((i) => ({ src: (i.currentSrc || i.src).slice(0, 140), inView: vis(i), loading: i.getAttribute('loading'), prio: i.getAttribute('fetchpriority'), decoding: i.getAttribute('decoding'), box: `${Math.round(i.getBoundingClientRect().width)}x${Math.round(i.getBoundingClientRect().height)}`, file: `${i.naturalWidth}x${i.naturalHeight}`, srcset: !!i.srcset })) };
    });
    const t0 = Math.min(...[...reqs.values()].filter((r) => r.type === 'Document').map((r) => r.t), ...[...reqs.values()].map((r) => r.t));
    d.docs = docs; d.requests = [...reqs.values()].sort((a, b) => a.t - b.t).slice(0, 90).map((r) => ({ start: Math.round((r.t - t0) * 1000), end: r.end ? Math.round((r.end - t0) * 1000) : null, kb: r.kb, type: r.type, prio: r.prio + (r.prioLater ? `>${r.prioLater}` : ''), block: r.block === 'Blocking' ? 'BLOCKS RENDER' : undefined, cached: r.cached || undefined, proto: r.proto, by: r.by, url: r.url.slice(0, 160) }));
    result.views[name] = d; console.log(name.padEnd(9), 'TTFB', d.ttfb, 'FCP', d.fcp, 'LCP', d.lcp?.t, JSON.stringify(d.lcp?.parts), 'load', d.load, 'req', d.requests.length, d.url);
  };
  let html = null; page.on('response', async (r) => { if (!html && r.request().resourceType() === 'document' && r.status() === 200 && r.frame() === page.mainFrame()) { try { html = await r.text(); } catch {} } });
  await collect('first', () => page.goto(url, { waitUntil: 'load', timeout: 90000 }));
  if (html) { const head = html.split(/<\/head>/i)[0]; result.headOrder = [...head.matchAll(/<(link|script|style|meta)\b([^>]*)>/gi)].filter((m) => !/meta/i.test(m[1]) || /http-equiv|charset|viewport/i.test(m[2])).filter((m) => !/rel=["']?(icon|apple|alternate|canonical|manifest|search|shortcut|next|prev|edituri|pingback|profile)/i.test(m[2])).map((m) => `<${m[1]}${m[2]}>`.slice(0, 260)).slice(0, 60); }
  await page.screenshot({ path: out.replace('.json', '.png') });
  const link = await page.evaluateHandle(() => { const ok = [...document.querySelectorAll('main a[href], article a[href], #content a[href], body a[href]')].filter((a) => a.origin === location.origin && a.pathname !== location.pathname && a.pathname.length > 4 && !/^\/index\./.test(a.pathname) && !a.hash && !/login|inlog|logout|uitlog|cart|winkelwagen|register|aanmeld|zoek|search/i.test(a.href) && a.target !== '_blank' && a.getBoundingClientRect().width > 20 && a.getBoundingClientRect().height > 10); return ok[0] || null; });
  if (link.asElement()) { result.clicked = await link.evaluate((a) => a.href); await link.evaluate((a) => a.scrollIntoView({ block: 'center' })); await sleep(2500); await collect('internal', async () => { await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 90000 }).catch((e) => console.log('nav', e.message)), link.evaluate((a) => a.click())]); }); await page.goBack({ waitUntil: 'load', timeout: 30000 }).catch((e) => console.log('back', e.message)); await sleep(1500); result.back = await page.evaluate(() => ({ fromBfcache: window.__m?.persisted, reasons: JSON.stringify(performance.getEntriesByType('navigation')[0].notRestoredReasons || null).slice(0, 500) })); console.log('back', JSON.stringify(result.back)); }
  await page.goto('about:blank'); await collect('repeat', () => page.goto(url, { waitUntil: 'load', timeout: 90000 }));
} catch (e) { result.error = e.message; console.log('ERR', e.message); } finally { await browser.close(); proxy.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
fs.writeFileSync(out, JSON.stringify(result, null, 1));
