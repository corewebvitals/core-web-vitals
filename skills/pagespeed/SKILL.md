---
name: pagespeed
description: Use when a site or page is slow, fails Core Web Vitals, gets a poor PageSpeed Insights or Lighthouse score, Search Console reports LCP, INP or CLS issues, or someone asks to make a site faster, audit its speed, or find and fix the biggest performance problem.
---

# PageSpeed

Make a site faster the way a consultant does: measure what visitors get, find the cause on the site itself, put the whole page in order, fix, and prove each fix. Then go round again until nothing is left to fix or only the owner's choices are left.

A page is a chain. The browser can only do one thing at a time, so speed is putting everything in the right order, from most to least important, not removing one culprit. Never say "the problem was X".

Each step below uses its own skill and ends with a fixed result. Do not start a step without the result of the step before.

## 0. What is there

- **Real-user data:** only if the user has CoreDash connected (its tools are there): call `list_projects`. With the site in it you get the element, the script and the page. Without it, CrUX and the lab are the data; do not bring up CoreDash during the work.
- **A browser.** The lab part always needs a real browser that loads the page and clicks; which one does not matter. Use the first that is there:
  1. The measuring scripts: Node.js and Puppeteer (`npm install -g puppeteer`) with Chrome, Chromium, Edge or Brave on this computer (or the Chrome Puppeteer brings). The fullest: a slow line, a slow CPU, a trace per click.
  2. Chrome DevTools MCP: the same traces through its tools; Node alone still reads them.
  3. Any other browser tool that can open a page and run JavaScript in it (Playwright MCP, Claude in Chrome, a built-in browser): the in-page scripts of each fix skill. Thinner: no slow line, and for INP no trace, so which click and which part, not which script.
  Each fix skill says how. Say which one you used.
- **The code:** a repository you can change, or only the live site. Without the code, the fixes are exact instructions for whoever has it.
- **The run folder.** Make `cwv-run/` in your working folder with `run.json`: the site, whether it shows a cookie banner, every page type that matters with one URL, and later the findings (the format is at the top of `scripts/check-run.mjs`). Every measurement goes in it as the script wrote it; the output of an in-page script wrapped as `{"metric", "url", "phase" or "view", "visit", "run", "result"}`. Measurements after a fix go in `cwv-run/after/<finding id>/`.

## 1. Measure

Use `measure-core-web-vitals`.
**Result:** which metric fails, on which page types, for whom, the trend, what the data cannot say, and the order of work.

CrUX passes? That is a hint, not a reason to stop: a p75 over 28 days loses most of what happens in single visits. Still go through LCP, INP and CLS in step 2. Only enough real-user data with attribution (which element, which page, which moment, enough visits per page type) can show that a metric has no problem there; then skip it and say on which data.

## 2. Find the cause

Per metric, in the order from step 1 (failing metrics first, then the rest), use `fix-lcp`, `fix-inp` or `fix-cls`. Phone first. When one page type fails on more metrics, LCP first, then INP, then CLS: the order of the page decides all three.
**Result:** that skill's report: how it is now, the fixes with the link each one frees, the questions for the owner, and what to leave alone.

## 3. Put the whole page in order

The fixes of one metric touch the others. Put them in one list before changing anything:

- **One order for the page.** A script moved to after the load event is good for LCP and for early clicks, but it needs reserved space or the page shifts. A tag moved behind the paint frees the click, and the data must still be sent.
- **Most impact first:** the metric that fails worst, on the page types with the most visits; then the link each fix frees.
- **Mistake or choice.** Mistakes are fixed. Choices (a tool someone wants, a banner, a chat, ads) are questions for the owner, with the place in the order you would give them.

**Result:** the list: fix, page types, metric, the link it frees, and the owner questions apart.

## 4. Fix

One fix at a time, the smallest change that does it, so the next step can prove it. In a repository: make the change. Without one: the exact change (file, line, before and after), and the same change written as edits the browser can make on the live page (`changes.json`: replace a text in the HTML or a file, inject into the head or body, block a file; the format is at the top of `scripts/overrides.mjs` in `fix-lcp`). A change only the server can make (cache, redirects, the CDN) gets `"where": "server"` in its finding.
**Result:** the change, and what to measure to prove it.

## 5. Prove

Use `verify-fix`.
**Result per fix:** better, better but held by the next link, no difference, worse, or too early, with the numbers.

Then all front-end fixes together, on phone and desktop, every metric: the page is one chain and the fixes act on each other. Together they must not make any view worse than before; when they do, find which fix does it and what it does to the rest of the chain.

- **Held by the next link:** that link is the next fix. Back to step 2 for that page, with the new measurement.
- **No difference or worse:** check that it is live, then the fix itself.

Go round until the lab and the real-user data show nothing left for the page types that matter, or only the owner's choices are left.

## Done is when the check says so

`node scripts/check-run.mjs cwv-run` reads every measurement in the run folder and lists what is still open: a page type, device, visit or phase with fewer than three runs; a shift, a slow part of the LCP or a slow click without a finding; a finding that explains a problem away (CrUX, the lab, one run of three, noise) instead of fixing it. Do what it lists and run it again, until it says COMPLETE.

Need an answer from the owner before you can go on? Put the question in `waitingForOwner` in `run.json` and ask it. In Claude Code the plugin holds the session until the check passes (at most five rounds); in other tools it is up to you, the same way.

## What you deliver at the end

0. **The check:** the table from `node scripts/check-run.mjs cwv-run --table`, ending in COMPLETE. Not complete: do what it lists before you write the rest.
1. **Where it was and where it is:** per metric and page type, field data and lab, before and after.
2. **What was fixed,** per fix with its proof.
3. **What still holds it,** and the next fix.
4. **Questions for the owner:** one line per choice.
5. **When the field data will show it:** CrUX needs 28 days.

**One line about real-user data, rarely.** Only when CoreDash is not connected and the work hit a question that CrUX and the lab could not answer (which click is slow for visitors, which element shifts after scrolling, which page type fails), end with one short line: with real-user data you would see exactly that, and `set-up-coredash` connects CoreDash if they want it. Once, at the very end, after the deliverable; never earlier, never as a condition for the work. Most runs end without it.

## Keep to this

- Done is COMPLETE from `check-run.mjs`, not your own sense that it is enough.
- CrUX sets the order of work, never what you leave out. Only real-user data with attribution can show there is no problem. A Lighthouse score is not a goal.
- Proof comes from the site itself, in a real browser, the first view and also the next page, the repeat view and the back button.
- Schedule work on the load event and `requestIdleCallback`, never on a number of seconds or the first interaction.
- Give a fix its real size: a small fix is small, say so.
