---
name: fix-inp
description: Use when clicks, taps or key presses feel slow, INP (Interaction to Next Paint) is slow or failing, Search Console or PageSpeed reports an INP issue, a menu, filter, search box or add-to-cart responds late, or someone asks to make a page more responsive.
---

# Fix INP

A slow interaction is a chain: the click waits for the main thread (input delay), runs every handler attached to it (processing), then the browser draws the result (presentation). The work is getting the result of the click on screen first, and everything else after the paint.

Fix in this order, and never stop at the first step because it found something: the first step clears the way for the next.

## Read every click from a performance trace

You debug a click with a Chrome performance trace: exactly what runs from the moment of the click until the next paint, in which order, and who started it. Not with Long Animation Frames, TBT or a Lighthouse score.

`node scripts/measure-inp.mjs <url> <out.json> --accept "<accept button of the cookie banner>" --click body --click "<css>"` loads the page in a real Chrome on a slow phone, accepts the cookie banner first (so the tags that run for a visitor who says yes are there), loads the page fully before each click and records a trace per click, three runs. Write `<out.json>` into `cwv-run/`, once on the phone and once on desktop. The traces are saved next to `<out.json>` in `<out>-traces/`; the summary per click lists each script with its time, what started it (the click, pointerdown, a timer, a microtask) and the forced style and layout it caused, and what ran in the two seconds before the click. Add `--size 1440x900` for desktop: there the mouse rests on the element before the click, so work on hover shows up too. `node scripts/trace-summary.mjs <trace.json.gz>` summarises a trace again; open the trace in Chrome DevTools > Performance for every call.

The scripts are in the `scripts/` folder next to this SKILL.md.

**No Puppeteer, but Chrome DevTools MCP?** Do the same by hand. `emulate` once with `cpuThrottlingRate: 4`, `networkConditions: "Slow 4G"` and a phone `viewport` (`412x823x2.625,mobile,touch`); `navigate_page` to the page, accept the cookie banner with `click`, and let the page load fully. Then per click: `performance_start_trace` without reload, two seconds of nothing, `click` (the general click on a plain paragraph from `take_snapshot`; on desktop first `hover` the element and wait half a second), 1.5 seconds, `performance_stop_trace` with a `filePath` ending in `.json.gz`. `node scripts/trace-summary.mjs <that file>` gives the same summary per click: Node alone is enough. Reload between runs, three runs.

**Another browser tool** (Playwright MCP, Claude in Chrome, a built-in browser, any tool that can open a page and run JavaScript in it)? Load the page, accept the cookie banner, run `scripts/inp-in-page.js` once (it starts listening), click, and run it again: per click the time and its three parts (waiting, the handlers, the paint). After every new page load, run it once before the clicks again. Save each output in `cwv-run/` as `{"metric": "INP", "url": "<page>", "run": 1, "result": <the output>}`. That shows which click is slow and where in the click the time goes, not which script: say that the cause is still open until the click has a trace, through the script or Chrome DevTools MCP.

## 1. Real-user data

If there is real-user data: which interactions are slow, on which element and page, in which part of the chain, and during or after loading. That decides what you measure.

CrUX only gives the total for the page or the site. Without real-user data you pick the elements yourself in step 3. Say that this is a guess, and that real-user data tells you which click is really slow.

## 2. The general click: on every element

Accept the cookie banner, let the page load completely (the load event, then a moment of idle), then click an empty spot in the body. Three times, on a few page types, not only the home page.

What runs on that click is attached to the body or the document, so it runs on every click on the page. Usually these are third parties: Google Tag Manager click triggers, analytics, session recorders, consent tools. Fix these first. Then go on: the body click is clean before you measure the elements, but a clean body click does not mean the clicks are clean.

## 3. Click by click

Then trace, one by one, what visitors are likely to click: the menu, the search box, a photo or gallery, filters, an accordion, add to cart. Real-user data first: take the elements it names. In each trace, work through these in order.

**Third parties in the click.** A third party in a click usually runs too early. Some listen on the whole document but only act on buttons and links, like Meta Pixel with autoConfig, so the body click misses them and the button click shows them.
- Their work comes after the paint: show the result of the click, then send the data.
- Switch off what nobody uses, such as autoConfig, and send the data yourself after the paint so nothing is lost.
- A tool that measures more than it needs to (a session recorder on every visit): ask what it is for, then sample it or limit it to the pages where it matters.
- A script that registers its listener first, like Meta, runs before your own code. Yielding in your own handlers does not help against it.

**Work that is not the click.** Look at what keeps the main thread busy around the click, so the click has to wait (input delay):
- Repeat calls: a timer that fires every 100 or 500 ms, polling, an observer that reacts to every change.
- Work scheduled before the input: on hover, `pointerover` or `mousemove` (prefetching, menus that build themselves on hover, trackers on movement).

**The event handlers: the real work.** Once the third parties are gone, the work is in your own handlers. Split what the handler does:
1. The first layout update: what the visitor must see now (the menu opens, the button reacts).
2. The second layout update: what can follow a frame later (the rest of the panel, the results).
3. Information that is less important and can go after the click: tracking, saving state, a request that nobody waits for. Run it after the paint with an `awaitPaint` helper:

```js
function awaitPaint(fn) {
  return new Promise((resolve) => {
    setTimeout(resolve, 200); // fallback when no frame comes
    requestAnimationFrame(() => setTimeout(resolve, 0));
  }).then(fn);
}
```

**The layout update itself.** Then what the update costs:
- Forced layout or forced reflow: the code reads a size or position right after changing the page. Read first, then write.
- A complicated DOM update: too many elements changed or restyled at once. Change only what changes; render a long list or a big panel in parts, or only what is in view; use HTML and CSS where they can do it (`<details>`, `popover`).
- Re-rendering that is not needed, especially in React and Next.js: a click that renders the whole page or a large tree again for a small change.

## 4. The tap at load, and clicks during loading

The moment the page has loaded, the visitor goes on: taps, scrolls, opens the menu. That is also the moment the tags start that wait for the load event or for consent. Measure it on every page type, phone and desktop, as a visitor who said yes: `--accept "<accept button>" --click early` taps the page the instant it fires its load event. Slow there and fast at rest means the tags start all at once: give each its own idle moment (one `requestIdleCallback` per tag, not all in one), so a tap gets its turn between them, and load one copy of a library, not one per tag. A fix that makes the load event come later (a script made blocking, a resource added before it) moves this tap past the work without removing any: the tap at load looks faster and a visitor who taps at the same moment waits as long. When fixes move the load event, compare with taps at a fixed time after the start instead, `--click early@1500` and `early@2500`, before and with the fixes.

Clicks before the load event are rare, so measuring them mostly gives a distorted picture: you end up fixing clicks nobody makes. Look at them only when real-user data shows that many slow interactions happen during loading, for example with a load event at 12 seconds or a heavy hydration.

Then it is the order of the page, as with LCP: third parties after the load event, in `requestIdleCallback`. Never on a number of seconds, and never on the first interaction: then that first click does the work of starting them all, and becomes the slowest.

## Mistake or choice

- **Mistake:** the same result for the visitor is possible with less work in the click. Fix it.
- **Choice:** someone wants the tool (a recorder, a chat, a tag). Ask what it is for, and set it up so that it measures that without slowing the click.

## What you deliver

1. **How it is now:** real-user data, or say there is none; the body click; then each element, with the three parts of the chain and what the trace shows.
2. **The general fixes:** what runs on every click and where it should go.
3. **Fixes per element,** most important first: what to change and which part of the chain it frees.
4. **Questions for the owner:** one line per choice.
5. **Leave alone:** what is fine already.
6. **The check:** the table from `node scripts/check-run.mjs cwv-run --table`, ending in COMPLETE. Not complete: do what it lists before you write the rest.

On every page type, phone and desktop: the tap at load (`--click early`), the body click and at least two elements a visitor uses, three runs. Also the accept click of the cookie banner, as a new visitor, on phone and desktop: `node scripts/measure-inp.mjs <url> cwv-run/<name>.json --new-visitor --click "<accept button>" --tap-after 500` (no `--accept`). Every new visitor makes that click, and the tags that waited for consent often all start on it: `--tap-after 500` taps the page half a second later, as a visitor who goes on right away, and shows how long that tap waits. Name the button in `acceptButton` in `run.json`. Without Puppeteer: clear the cookies, load the page, click accept and tap the page at once, with `scripts/inp-in-page.js` before and after. Every click of 200 ms or more gets a finding in `cwv-run/run.json` (`match`: a part of its selector). `node scripts/check-run.mjs cwv-run` lists what is still open.

## Keep to this

- First the body click, then the elements; never stop after the first step.
- Read a click from its performance trace.
- Schedule on the load event and `requestIdleCallback`, never on seconds or the first click.
- Give a fix its real size. Small fixes (`content-visibility`, one fewer listener) are small: say so.
- Judge by real-user data and traced clicks, not by a Lighthouse score, TBT or Long Animation Frames.
