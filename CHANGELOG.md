# Changes

Every round is a git tag. Each entry says what changed in the skills and why.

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
