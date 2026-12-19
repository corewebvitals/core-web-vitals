# Changes

Every round is a git tag. Each entry says what changed in the skills and why.

## round-5 (v3.7.0)

- **The tap at a fixed time.** `measure-inp.mjs --click early@1500` taps at 1500 ms after the navigation starts, not at the load event. Every early tap records the load event (`loadEvent`).
- **A later load event is no fix.** When all fixes together move the load event by more than 20% (and 150 ms), the check no longer compares the tap at load and asks for taps at a fixed time, before and with the fixes. On HEMA a fix that loads the cookie tool in the head moved the load event from 600 to 1400 ms: the tap at load went from 540 to 24 ms, because it then fell after React's 400 ms start-up task. At twelve fixed moments between 0.8 and 2.45 s it was no faster than the page without fixes (median 136 vs 72 ms; the slow tap at 0.8 s in both).

## round-4 (v3.6.0)

- **All fixes together, judged on every metric.** `after/all/` is now compared with the measurements before, per page type and device: the LCP of every view, every click (the tap at load and the accept click included) and the CLS of every phase and visit. Round 3 only looked at the LCP.
- **Worse or not, on the spread.** Worse means the median is more than 20% and 20 ms higher (CLS: 0.01) and the runs do not overlap, or there are six runs on each side. When the median is worse but the runs overlap, the check asks for six runs on each side instead of a verdict. On Coolblue the tap at load runs from 240 to 870 ms on the same page: three runs cannot tell a fix from luck.

## round-3 (v3.5.0)

- **Prove a fix before it is handed over.** The three measuring scripts take `--override <changes.json> [--ids F1]` (`overrides.mjs`): the change is made in the browser on the live page (replace a text in the HTML or a file, inject into the head or body, block a file), so a fix can be measured without access to the code. `check-run.mjs` asks for that measurement in `after/<id>/` for every front-end fix; a fix only the server can make says `"where": "server"`.
- **All fixes together.** With two or more front-end fixes, `after/all/` holds all of them together, every metric on phone and desktop. The check fails when together they make any view's LCP worse than before: the fixes act on each other, as one chain.

## round-2 (v3.4.0)

- **INP: the moment right after loading.** `fix-inp` now always measures a tap the moment the page fires its load event (`measure-inp.mjs --click early`), as a visitor who said yes to the cookie banner. That is when the tags that wait for the load event or for consent start, often all at once. Clicks before the load event stay a question for real-user data.
- **INP: the accept click.** The accept button of the cookie banner is measured as a new visitor (`--new-visitor` clears cookies, storage and cache before every load), with a tap half a second later (`--tap-after 500`).
- **The next page is part of the chain.** `check-run.mjs` asks for a finding when there are no speculation rules, when the page does not come back from the back/forward cache, or when the HTML is sent with `no-store`, `no-cache`, `private` or `max-age=0`. Its table shows the whole LCP chain per view (TTFB, load delay, load time, render delay) and the next-page links.

## round-1 (v3.3.0)

- **Done is when the check says so.** `check-run.mjs` reads every measurement in `cwv-run/` and lists what is open: page type x device x visit x phase with fewer than three runs, shifts, slow LCP parts and slow clicks without a finding, and findings that explain a problem away (CrUX, the lab, one run of three, noise).
- **The new visitor without consent** is measured on its own, next to the visitor who accepted.
- **Stop hook (Claude Code):** an agent with an open run is held until the check passes, at most five rounds.
- `measure.mjs` records which elements shift.

## snapshot-2026-12-19 (v3.2.1)

The state before the check.
