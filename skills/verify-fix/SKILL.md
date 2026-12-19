---
name: verify-fix
description: Use when a Core Web Vitals or page speed fix has been made or deployed and someone asks whether it worked, whether a release made LCP, INP or CLS better or worse, why a fix did not change the score, or when to expect Search Console or CrUX to show it.
---

# Verify a fix

A fix is done when visitors get it, not when the code is merged. Prove it in three places, in this order: the same lab measurement before and after, the live site, and the field data. Each can say "better", "worse", "no difference" or "too early"; say which, with the numbers.

## 1. The same measurement, before and after

Measure the fixed version exactly as the problem was measured: the same script from `fix-lcp`, `fix-inp` or `fix-cls`, the same pages, line, screen sizes, clicks and number of runs (at least three; give the middle one and the range). Anything else is a different test, not a before and after. In a run folder: save the measurements after the fix in `cwv-run/after/<finding id>/` and set the finding to `fixed`; `check-run.mjs` then checks that the shift is gone or the click is under 200 ms.

- **Compare like with like.** The fixed version does the same job for the visitor and the owner: the same content on screen, the same data to analytics. Switching tracking off is not a fix of the tracking: send the same data after the paint, then measure.
- **Check the link you fixed, not only the metric.** A right fix can leave the LCP unchanged because the next link holds it now. After a preload, did the image arrive earlier? After moving a tag behind the paint, is it out of the click? If the link moved, the fix works: keep it, and find what holds the metric now.
- **A difference smaller than the spread between runs is no difference.** Say so, and measure more runs before you conclude anything.
- **Before it goes live,** measure on a staging copy or a local copy of the page with the change. Without one: apply the change in the browser with `--override <changes.json> --ids <finding id>` on the same measuring script, into `cwv-run/after/<finding id>/`; then all front-end fixes together into `cwv-run/after/all/`. Write the change exactly as the owner will make it. With `--override` the back/forward cache is not used, so the back step says nothing then. After it goes live, measure the live page again.

## 2. Is it live?

A merged change is not yet a deployed change, and a deployed change can sit behind a cache. Fetch the live HTML and the changed files and look for the change itself (the preload, the `loading` value, the new script order, the reserved height). Not there: clear the page cache and the CDN for those pages only, then check again. Only measure the live site once the change is there.

## 3. Field data: what visitors get

- **CoreDash, when it is connected:** the first days show it. Compare the same page or page type, the same device, before and after the release date (`get_timeseries`, `get_breakdown` with the dates; `list_changes`, `get_change` and `get_release_check` for a release CoreDash saw). Look at the element or script you fixed too: is it gone from the slow interactions, or no longer the LCP element that is late?
- **CrUX:** a rolling 28 days. The p75 moves a little every day and shows the full effect after four weeks; Search Console follows CrUX and can lag days behind that. A week after the release, CrUX holds one quarter new visits: "too early" is the honest answer then. Use the weekly history (`field-data.mjs --history` or `check_site`) to show the turn.
- **No field data:** the lab is the only proof. Say so.

## The verdict

Per fix, one line: what changed, the link it freed (before and after), the metric in the lab (before and after, middle and range), the live check, and the field data so far, with the verdict:

- **Better:** the link moved and the metric moved with it.
- **Better, held by the next link:** the link moved, the metric did not, because the next link holds it now. Name that link: it is the next fix. Go back to the fix skill for it.
- **No difference:** the link did not move. The fix is not working or not live: check step 2, then the fix itself.
- **Worse:** say what got worse and for whom (another page view, another page type, another metric), and undo or change it.
- **Too early:** what will show it and when.

## Keep to this

- The same measurement before and after, the same job done.
- Prove each link, not only the end result.
- Never say "the problem was X": a page is a chain, and a fix frees one link.
- Field data decides in the end; a Lighthouse score is not proof.
