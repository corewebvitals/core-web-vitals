# Core Web Vitals by CoreDash

Make a site faster the way a performance consultant does: measure what visitors get, find the cause on the site itself in a real Chrome, put the whole page in order, fix it, and prove each fix.

## Install

**Claude Code**

```
/plugin marketplace add corewebvitals/core-web-vitals
/plugin install core-web-vitals@coredash
```

**Codex**

```
codex plugin marketplace add corewebvitals/core-web-vitals
```

**Gemini CLI**

```
gemini extensions install https://github.com/corewebvitals/core-web-vitals
```

**Any agent that reads skills** (Cursor, opencode, Copilot and others)

```
npx skills add https://github.com/corewebvitals/core-web-vitals
```

One `skills/` folder serves them all: `codex/skills` and `.gemini/skills` are links to it. On Windows without symlinks, replace a link with a copy of `skills/` on your own machine.

Then say "my site is slow", "fix my LCP" or "did my fix work?". In Claude Code you can also start with `/core-web-vitals:pagespeed`.

## Skills

| Skill | Use it for |
|---|---|
| `pagespeed` | The whole job: measure, find the cause, put the page in order, fix, prove, and round again |
| `measure-core-web-vitals` | Which metric fails, on which pages, for whom |
| `fix-lcp` | The main content shows late: the order of the page, first view, next page, repeat view |
| `fix-inp` | Clicks respond late: a performance trace per click, third parties first, then your own handlers |
| `fix-cls` | The page jumps: load, scroll, click and back/forward, the cause of every shift |
| `verify-fix` | Did it work: the same measurement before and after, live, and in the field data |
| `set-up-coredash` | Connect CoreDash to measure real visitors, when you ask for it |

## What it needs

- **Field data:** CrUX works for any public site. Set a free CrUX API key in `CRUX_API_KEY` to make it reliable.
- **A browser for the lab part, any of these:**
  1. Node.js 18+ and Puppeteer (`npm install -g puppeteer`) with Chrome, Chromium, Edge or Brave. The browser opens visibly so you can watch; `CWV_HEADLESS=1` runs it without a window, `CHROME_PATH` picks another one. The fullest: a slow line, a slow CPU and a trace per click.
  2. [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp): the same traces through its tools, and Node alone reads them.
  3. Any browser tool that can open a page and run JavaScript in it (Playwright MCP, Claude in Chrome, a built-in browser): small in-page scripts measure LCP, CLS and each click. Thinner, and the skills say so.
- **Real-user data (optional):** with CoreDash connected you also see the element, the script and the page. The plugin does not add it; `set-up-coredash` does, when you ask.

No Lighthouse score is used as a goal. Field data sets the order of work, and the proof comes from the site itself.

## Done means the check says so

Every run keeps its measurements in a `cwv-run/` folder. `skills/pagespeed/scripts/check-run.mjs` reads them and lists what is still open: a page type, device, visit or phase with fewer than three runs; a layout shift, a slow part of the LCP or a slow click without a finding; a finding that explains a problem away instead of fixing it. It needs only Node, so it works the same with every browser path. In Claude Code the plugin's stop hook holds the agent until the check says COMPLETE (at most five rounds). In other tools the skills tell the agent to run the check before it reports.

## Tests

`evals/` holds trigger tests: each skill must start on its own kind of question, and none may start on questions that are not about page speed. Run them with `claude plugin eval .`. `node --test tests/*.test.mjs` tests the check and the stop hook.

## License

MIT
