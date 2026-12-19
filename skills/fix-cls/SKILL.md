---
name: fix-cls
description: Use when the page jumps, content moves while loading or scrolling, CLS (Cumulative Layout Shift) is poor or failing, Search Console or PageSpeed reports a CLS issue, or a banner, ad, widget, image, font or cookie bar pushes the page down.
---

# Fix CLS

Fixing a layout shift is making sure there is room: everything takes its place at once and stays there. That is rarely hard. Finding the shift is the hard part: many shifts only happen after scrolling, after a click, or when the visitor comes back with the back button, and a test that only loads the page misses them. So the finding is done in a fixed way, the same every time: real-user data first; without it, the same path through every page type, on phone and desktop, and you say that it is a guess.

## 1. Real-user data

If there is real-user data: which element shifts, on which pages and devices, and when: during loading, while scrolling, after a click, or after back/forward. That decides what you measure and where.

CrUX only gives the total for the page or the site. A page that is low on a lab load and high in CrUX has its shifts later in the visit: scroll, clicks, back/forward.

## 2. Without real-user data: go through the page as a visitor

`node scripts/measure-cls.mjs <url> cwv-run/<name>.json [--accept "<accept button of the cookie banner>"] --click "<css>"...` does it in a real Chrome on a slow phone, three runs, and gives the CLS per phase. Run it twice per page and device: once without `--accept`, as a new visitor who has not answered the cookie banner (every first visit looks like that; a banner that loads its own font or pushes the page shifts here), and once with it.

- **load:** until the page has fully loaded.
- **scroll:** down to the bottom in steps, then back up. Lazy images, widgets and chats that appear further down shift here.
- **click:** each element you name (menu, accordion, tabs, load more). A shift within 0.5 s of the click does not count; one that comes later does.
- **back:** to a page on the same site and back. It says whether the page came back from the back/forward cache, and if not, why.

The scripts are in the `scripts/` folder next to this SKILL.md.

**No Puppeteer, but Chrome DevTools MCP?** The same four phases by hand, one trace each, after `emulate` with `cpuThrottlingRate: 4`, `networkConditions: "Slow 4G"` and a phone `viewport` (`412x823x2.625,mobile,touch`). Load: `performance_start_trace` with `reload: true`, after accepting the cookie banner once. Scroll, click and back: start the trace without reload, then scroll down in steps of most of a screen every half second with `evaluate_script` (to the bottom and back up), `click` each element, or `navigate_page` to a page on the site and `navigate_page` with `type: "back"`; then `performance_stop_trace`. `performance_analyze_insight` with `CLSCulprits` names what moved and the likely cause. After the back step, `evaluate_script` with `performance.getEntriesByType('navigation')[0].notRestoredReasons` says why the back/forward cache was not used. Run `scripts/cls-in-page.js` after each phase too and save its output as below, so the check can read it.

**Another browser tool** (Playwright MCP, Claude in Chrome, a built-in browser, any tool that can open a page and run JavaScript in it)? The same four phases by hand. After each one run `scripts/cls-in-page.js` in the page, with the `now` of the previous run as its argument so you only get the new shifts: every shift with its time, value and what moved, and after the back step why the back/forward cache was not used. It shows what moved, not the cause above it: find that with step 3. Layout shifts are only measured in Chromium browsers (Chrome, Edge, Brave). Save each output in `cwv-run/` as `{"metric": "CLS", "url": "<page>", "phase": "load|scroll|click|back", "visit": "new|consented", "run": 1, "clicked": ["<css>"], "result": <the output>}`.

Every time the same way, so results can be compared and nothing is skipped:

- Every page type that matters (home, category, product or article, search), not only the home page.
- Phone and desktop (`--size 1440x900`): a shift often happens on one of them only.
- Both visits: a new visitor who has not answered the cookie banner, and one who accepted it.
- All four phases on every page, also when loading already shows a shift.
- Three runs. A shift in one run of three is real too: note how often it happened.

Every shift becomes a finding in `cwv-run/run.json`, also one seen in a single run or while measuring the LCP: `match` (a part of the selector of what moved), the page types and devices, the cause, the fix. `node scripts/check-run.mjs cwv-run` lists every shift that has no finding yet, and every cell of page type, device, visit and phase that has fewer than three runs. The run folder is described in `pagespeed`; the format of `run.json` is at the top of `scripts/check-run.mjs`.

## 3. Find the cause of each shift

The element that moves is rarely the cause. Per shift the measurement gives:

- **What moved:** the element, where it was and where it went, and the scroll position.
- **The likely cause:** the elements above it that appeared or changed height in the same frame. An element that grows or moves by itself (a chat, a fixed bar) has no cause above it: it is the cause.

Check the cause before you write the fix: look at that element on the page at that point in the visit. A shift with no cause listed happened before the page could be watched (very early in loading) or comes from something that changed position without changing size; then look at what changed above it.

## 4. The fix: make room

Each fix comes down to the same thing: the element gets its space at once, and nothing that is already on screen has to move for something that comes later.

Write each fix as a front-end change that can go live as it is: the selector, the CSS rule and the size you measured, per device.

```css
/* Reviews widget: grows from 0 to 412 px on phones and to 286 px on desktop after load */
.reviews-widget { min-height: 412px; }
@media (min-width: 1024px) { .reviews-widget { min-height: 286px; } }
```

- **The size is the final size,** measured, per device: the height the cause ends at after the whole visit (load and scroll), from the measurement or from `getBoundingClientRect().height` on the page at the end of the visit. Not a guess, not the height of the placeholder that is there now.
- **A placeholder with another height than its content is the shift itself:** one that collapses to 0, or one the content grows past. Give it the final height.
- **A height that follows the width** (images, cards, video, embeds): `aspect-ratio` on the box, or `width` and `height` on the image. Every lazy image in a list or feed too.
- **A height that changes per visit** (ads, recommendations, a feed): the height it has most often; for an ad slot, the tallest size the slot serves.
- **Content that is empty for some visitors** (member widgets for a guest, a sale that is not running): decide per element, never per group. Each element that has content for this visitor gets its CSS rule now; only the ones that can end up empty go to the server, which knows whether they will have content. A group of widgets is never moved to the server as a whole because some of them can be empty.
- **Rendering it on the server in its final layout** is a good later step. Give the CSS rule first: it works today, without a rebuild.

The usual cases:

- **Images, video and iframes without size.** Give them `width` and `height` or an `aspect-ratio`, also when they are lazy: those shift during scrolling.
- **Widgets, embeds and ads that appear later** (reviews, chat, maps, social, ads). Reserve their space with the height they will have, without fake content. Load them after the load event in `requestIdleCallback`: the reserved space removes the shift, loading later keeps them out of the way of more important files.
- **Content that is added above what is already there:** a banner, a notice, a cookie bar that pushes the page down. Put it over the page (a fixed layer) or in space that is there from the start.
- **Fonts.** A fallback font of a different size moves the text when the web font arrives. Preload the fonts the first view needs, and give the fallback the same size (`size-adjust` and the other metric overrides).
- **Things that change size on scroll or after a click,** such as a sticky header that shrinks, or an accordion that loads its content later. Animate with `transform`, not with height, top or margin; show the panel at once and fill it.
- **Back/forward.** A page that is not restored from the back/forward cache loads again, and every load shift happens again. The reasons are in the measurement: `Cache-Control: no-store`, `unload` handlers, open connections. Remove them where they are not needed. A page that is restored and then rebuilds itself (a slider that starts again, content that is fetched again) shifts too.

## Never hide a shift

Loading a widget only on the first click or scroll hides the shift from Lighthouse, which never clicks or scrolls. The visitor still gets it, later, and sees a broken page in the meantime. Never do that: reserve the space.

## Mistake or choice

- **Mistake:** missing sizes, no reserved space, a font without a matching fallback, a page that blocks the back/forward cache by accident. Fix it.
- **Choice:** someone wants the banner, the chat or the ad on that spot. Ask what it is for, then give it its space from the start.

## What you deliver

1. **How it is now:** real-user data, or say there is none; per page type, device (phone and desktop, both measured) and phase the CLS and the shifts.
2. **Per shift:** the element that moved, the cause, the phase, how you checked the cause, and the fix: the CSS rule with the measured final size per device.
3. **Back/forward:** restored from the cache or not, and why.
4. **Questions for the owner:** one line per choice.
5. **Leave alone:** what is fine already.
6. **The check:** the table from `node scripts/check-run.mjs cwv-run --table`, ending in COMPLETE. Not complete: do what it lists before you write the rest.

## Keep to this

- Done is COMPLETE from `check-run.mjs`: every page type, phone and desktop, both visits, all four phases, three runs, and a finding with a fix for every shift.
- Real-user data first; without it, load, scroll, click and back/forward, and say it is a guess.
- Finding is the work: the same path every time, every shift in the table, the cause found above the element that moved and checked. The fix is making room: a CSS rule with the measured final size, per device.
- Reserve space and schedule on the load event and `requestIdleCallback`; never on seconds or the first interaction.
- Judge by real-user data and the visitor's path, not by a Lighthouse score: Lighthouse only loads the page.
