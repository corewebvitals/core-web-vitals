---
name: measure-core-web-vitals
description: Use when someone asks how fast a site or page really is, whether it passes Core Web Vitals, what Search Console or CrUX says, which pages or metrics fail, or how a site compares with a competitor; and as the first step before fixing LCP, INP or CLS.
---

# Measure Core Web Vitals

Field data first: what real visitors get sets the order of work. CrUX (a p75 over 28 days) is a hint: passing CrUX never means a metric has no problem. Only real-user data with attribution can show that. A lab run can show why something is slow, but not whether visitors notice it, on which pages, or how often. So this step answers four questions before anyone opens a file: which metric fails, on which pages, for whom, and what the data cannot say.

## Where the data comes from, best first

1. **CoreDash (real-user monitoring), only when the user has it connected and the site is in it.** Call `list_projects`; with more than one site, ask which one and pass its `project_id`. This is the only source that names the element, the script, the page and the moment.
2. **CrUX through CoreDash, when it is connected: `check_site`** for any address, page and site, phone and desktop, with 25 weeks of history.
3. **CrUX with your own key:** `node scripts/field-data.mjs <url> [--history]` with `CRUX_API_KEY` set (free in the Google Cloud console). Without a key it tries the PageSpeed Insights API, which often refuses because its free quota is shared.
4. **Nothing:** a new or small site has no field data. Say so, and that everything after this is the lab: a well-made guess, not what visitors get.

Say where each number comes from: "CoreDash", "CrUX" or "lab". CrUX is Chrome users only, a rolling 28 days, the p75 per page or site; it never names an element or a script.

## What to find out

**1. Does it pass, and which metric fails?** LCP, INP and CLS at the 75th percentile, phone and desktop, with the share of good and poor visits. A p75 that just passes with a large poor share is not fine: say how many visits are poor.

**2. On which pages?** A site is slow per page type, not as a whole.
- With CoreDash: break down by page (`u`) and by section (`ff`), by page views and p75; leave out rows with too few views. `get_fix_first` gives CoreDash's own ranking.
- With CrUX: the page and the site. Check the most important page types (home, category, product or article) one by one; a page without its own data falls back to the site.
- List the page types that fail, with their share of the visits.

**3. For whom?** Phone or desktop, first visit or returning, slow or fast connection, country. With CoreDash these are breakdowns (`d`, `fv`, `nt` for the navigation type, `cc`; `list_dimensions` gives every key). With CrUX: phone and desktop, the round trip time, and the navigation types (how many views come from the back/forward cache or prerender: low shares are a finding for the next page).

**4. What does the metric itself say?**
- **LCP:** the sub-parts (TTFB, load delay, load duration, render delay) and whether the element is an image or text. With CoreDash: the elements themselves (`lcpel`, per page type) and `get_phases`.
- **INP:** which elements, during or after loading, and which part of the chain (input delay, processing, presentation). With CoreDash: `inpel`, the load state and the scripts. CrUX only gives the total.
- **CLS:** which elements and when. With CoreDash: `clsel`. CrUX only gives the total; a page that is fine on a lab load but poor in CrUX shifts later in the visit (scroll, clicks, back/forward).
- **TTFB:** good for some visits and poor for others points at the cache.

**5. Is it getting better or worse?** The trend over the last weeks (CoreDash `get_timeseries`, CrUX history). A sudden change has a date: look for the release on that day (CoreDash `list_changes`).

## What you deliver

A short report, always in this shape, so the next step can rely on it:

1. **Verdict:** passes or fails, per metric, phone and desktop, with the source and the period.
2. **Where:** the page types that fail, with their share of visits and their p75.
3. **Who:** the groups where it is worse (phone, first visit, slow connection, country).
4. **The metric in detail:** for each failing metric what the data says about the cause (sub-parts, elements, during or after loading).
5. **The trend,** and the date of any sudden change.
6. **What the data cannot say,** and what would tell it: CrUX never names the element or the script; without field data everything is a guess. Name the gap, not a product: `pagespeed` decides at the very end whether real-user data is worth one line.

Then the order of work: which metric on which page type first. Poor before needs improvement, phone before desktop, many visits before few.

## Keep to this

- Field data sets the order; only real-user data with attribution can rule a metric out, never CrUX. A Lighthouse score is not field data and is not a goal.
- Never judge a site by its home page alone.
- Give the numbers as measured, with the source, the device and the period.
