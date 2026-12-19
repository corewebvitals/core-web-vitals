---
name: fix-lcp
description: Use when a page shows its main content late, LCP (Largest Contentful Paint) is slow or failing, a hero image or heading appears late, Search Console or PageSpeed reports an LCP issue, or someone asks to fix LCP or make a page load faster.
---

# Fix LCP

A slow LCP is a chain, not one cause. Assume everything on the page is needed. The browser can only do one thing at a time, so the work is putting the whole page in order, from most to least important: first on the network, then on the main thread. Do this for the first view, the next page and the repeat view.

## The order

| | What | How |
|---|---|---|
| 1 | HTML | Fast first byte, from cache, small |
| 2 | First screen | In the head, in this order: preload of the 1 or 2 web fonts, the CSS, preload of the LCP image with high `fetchpriority` |
| 3 | JavaScript the visitor needs first | Menu, cart, calls to action. `defer`, small |
| 4 | Everything else | After the load event, in `requestIdleCallback`: analytics, tag managers, chat, ads, widgets |
| 5 | The next page | Speculation rules, back/forward cache |

You have two moves: raise what matters (preload, `fetchpriority="high"`, a CSS background turned into an `<img>`), or lower what doesn't (`loading="lazy"`, `fetchpriority="low"`, footer, after load).

When the critical path is right, the load event comes earlier, and so does everything scheduled after it. That is the answer to "after load is too late": it is late now because the order is wrong.

## First: which pages

A site is slow per page type, so never judge it by the home page.

1. Real-user data per page type, if there is any: rank by page views and LCP.
2. Without it, take one or two pages of every template you find in the navigation and the sitemap. For each, time the first byte twice and look in the HTML at the main image: lazy, no priority, a CSS background?
3. Measure every page type that matters, on the phone (`node scripts/measure.mjs <url> cwv-run/<name>.json slow`) and on desktop (`... fast 1440x900`). It opens a real Chrome and records the first view, a click to a next page, the back button and the repeat view.
4. Three runs per page and device, each in its own file in `cwv-run/`. Use the middle one and give the range; a single run can be twice as fast or slow as the next.

Each part of the LCP (TTFB, load delay, load time, render delay) that takes 300 ms or more and at least 15% of the LCP, in any view, gets a finding in `cwv-run/run.json` with `part`: what holds it and the fix, or why it stays. The next page is part of the same chain: no speculation rules, a page that does not come back from the back/forward cache, or HTML that no cache may keep, each gets a finding too (`part`: `speculation`, `bfcache`, `htmlCache`). A fix is judged in that chain: a preload does little while render-blocking JavaScript stands before the image, the first byte is slow or the next page starts from nothing. A layout shift the measurement sees goes to `fix-cls`. `node scripts/check-run.mjs cwv-run` lists what is still open.

## Find the LCP elements

A page has more than one LCP element: it changes with the screen size, the speed of the line and the visit. One measurement shows one of them.

1. Real-user data, if there is any: which elements are the LCP, how often, and how slow each one is.
2. Measure the same page on at least four sizes: `360x640`, `412x823`, `768x1024` and `1440x900`, the last argument of the script. Do it on the slow and the fast line.
3. List every element that was the LCP, with the sizes and times. Base the order on that list, not on your own guess and not on one run.

The scripts are in the `scripts/` folder next to this SKILL.md.

**No Puppeteer, but Chrome DevTools MCP?** Per size and line: `emulate` with the size as `viewport` (add `,mobile,touch` for phones), `networkConditions: "Slow 4G"` for the slow line or none for the fast one, and `cpuThrottlingRate: 4` on phones; `navigate_page` to the page, then `performance_start_trace` with `reload: true`, `autoStop: true` and `ignoreCache: true` for a first view (without `ignoreCache` for the repeat view). The trace names the LCP element; `performance_analyze_insight` with `LCPBreakdown`, `LCPDiscovery`, `RenderBlocking` and `DocumentLatency` gives the links of the chain. The emulated line is rougher than the script's: compare these runs with each other, not with the script's.

**Another browser tool** (Playwright MCP, Claude in Chrome, a built-in browser, any tool that can open a page and run JavaScript in it)? Set the window to the size, load the page, let it load fully and run `scripts/lcp-in-page.js` in the page: the LCP element, every candidate, the time and its four parts. There is no slow line or slow CPU here: compare runs with each other and say that the lab part is thinner. A Chromium browser (Chrome, Edge, Brave) gives the most.

Every element on the list has to be early, phones first:

- **Image:** in the HTML, visible in the first render without waiting for a script, not lazy, the right size and format. The large one gets the preload with high `fetchpriority`. A different image per size: one preload each, with `media`.
- **Text:** held by the CSS, the fonts and blocking scripts.
- **Slider:** if a slide is on the list, the first slide is plain HTML. The other slides and the slider script come after the load event.

## Work through the page

1. **Field data first.** CrUX or real-user data: LCP, TTFB and their good/poor shares, the LCP sub-parts, the navigation types. TTFB good for some visits and poor for others points at the cache.
2. **HTML.** Cache headers, CDN status, server time, size. Look for the same inline SVG repeated many times: use one SVG sprite.
3. **Network, top to bottom.** Start with the queue: list everything the browser requests right after the HTML, with its priority. The preload scanner fetches every image and script it finds in the HTML, needed now or not. For each one, ask whether it belongs before the LCP elements on your list. This is usually the main finding, so it comes first in your answer.
   - Images below the first screen without `loading="lazy"` (portfolio, carousel, footer) are in that queue too. A low priority does not keep them off the line.
   - Scripts in the head without `defer` or `async` hold back the first render. Count them.
   - CSS: 1 or 2 files of 10 to 15 kB compressed. Tiny files cost overhead, big files block too long. Page types that share most of their rules: one shared file plus a small one per type, so the next page finds it in cache.
   - Fonts: 2 at most, preloaded before the CSS, self-hosted, subset, preferably variable.
   - Icons: one sprite or one icon font.
   - Images: see below.
4. **Main thread.** The same order. What runs before the LCP is painted and could run after load? Before you `defer` a script that builds the menu or a slider, reserve its space in the CSS, or the page jumps.
5. **Next pages.** Measure the internal view, the repeat view and the back button. Back/forward cache working? Speculation rules present? How eager depends on the cache: HTML from cache with a fast first byte gets `prerender` with `eager`; a slow or uncached first byte means fix that first, or the site floods its own server. Leave out pages that change something, such as logout and add to cart. A prerendered page runs its load event before anyone sees it: check that analytics, ads and counters wait until the visitor opens the page (`prerenderingchange`). HTTP/3 and 0-RTT on.

### Before you move a script later

A script that looks like "everything else" (an SDK, a widget, a personalisation or A/B tool) can be the one that builds the first screen. Moved to after the load event, it takes the LCP with it. So before you `defer` a script or move it after the load event, measure the page once with that script blocked, on every screen size with its own LCP element:

`node scripts/measure.mjs <url> <out.json> slow 412x823 --block "<part of the script's URL>"`

Compare the first view with the normal run:

- **Same LCP element, same time or earlier, the same first screen** (compare the screenshots): the first screen does not wait for it. Move it.
- **Another LCP element, a later LCP, or something missing from the first screen:** the first screen waits for this script. It belongs in row 3 of the order: keep it early and make it smaller or earlier, and say so in the fix.

Without Puppeteer: fetch the HTML and look whether the LCP element and the first screen are in it before any script runs. What is not in the HTML is built by a script: find which one before you move any script.

| Image | `loading` | `fetchpriority` |
|---|---|---|
| Logo | leave out | leave out, unless it is the LCP image |
| LCP image | leave out | `high`, on the preload and on the image, same `srcset` and `sizes` |
| Other images on the first phone screen | leave out | leave out |
| The rest | `lazy` | leave out |

## Mistake or choice

Sort every finding:

- **Mistake:** there is a better way with the same result for the visitor (a lazy LCP image, a huge PNG, no priority). Fix it.
- **Choice:** somebody put it there for a reason (analytics at the top, a consent dialog, a slider, ads). Ask the owner what it is for and whether they know what it competes with. Offer the place in the order you would give it.

**The LCP is a consent dialog or a banner?** Then report two times: when the page's own content was there, and when the dialog came. Moving other scripts does not change that LCP. It is a choice: ask whether the dialog can load on its own instead of behind the ad script, or be small enough on a phone that the content stays the largest element.

## What you deliver

1. **How it is now:** per page type; the LCP elements per screen size; field data, then the three views and the back button, in one short table. Fast already? Say so plainly, list only real mistakes in part 3, marked as small, and put the effort in part 5.
2. **The order now and the order it should be:** what is in the queue too early, and what should be in front.
3. **Fixes,** most important first. For each: what to change, which link in the chain it frees, and what will hold the LCP next. For each script you move later: the LCP with and without it.
4. **Questions for the owner:** one line per choice.
5. **The next pages:** internal, repeat and back.
6. **Leave alone:** what is right already.
7. **The check:** the table from `node scripts/check-run.mjs cwv-run --table`, ending in COMPLETE. Not complete: do what it lists before you write the rest.

## Check each link, not only the LCP

A right fix can leave the LCP unchanged because the next link still holds it. After a preload, check that the image arrives earlier. If it does, the preload works: keep it, and look at what holds the paint now, such as render-blocking JavaScript. Then do that one.

## Keep to this

- Schedule on the load event, never on a number of seconds or the first click.
- Optimise the CSS files. Critical CSS makes the HTML bigger and does nothing for the next page.
- Judge by field data and the measured views, not by a Lighthouse score.
