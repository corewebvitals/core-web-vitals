// Finds Puppeteer and a Chromium browser on this computer and starts it the same way for every measurement.
// Puppeteer: next to the script, or installed globally (npm install -g puppeteer, or puppeteer-core when a browser is already installed).
// Browser: CHROME_PATH, else Chrome, Chromium, Edge or Brave in the usual places, else the Chrome that comes with Puppeteer.
// Any Chromium browser works: the measurements need its performance trace and the layout-shift and Event Timing APIs.
// The browser is visible by default, so you can watch the page; CWV_HEADLESS=1 (or no screen on Linux) runs it without a window.
import { createRequire } from 'node:module'; import { execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net';

const NO_BROWSER = 'No way to drive a browser from Node here. Install Puppeteer (npm install -g puppeteer, it brings its own Chrome), ' +
  'or use a browser tool instead: Chrome DevTools MCP, Playwright MCP, or any tool that can open a page and run JavaScript in it (the skill says how).';

export function loadPuppeteer() {
  const tries = [import.meta.url];
  try { tries.push(path.join(execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), 'x.js')); } catch {}
  for (const base of tries) for (const name of ['puppeteer', 'puppeteer-core']) { try { return createRequire(base)(name); } catch {} }
  console.error(NO_BROWSER); process.exit(3);
}

export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const pf = process.env.PROGRAMFILES, pf86 = process.env['PROGRAMFILES(X86)'], local = process.env.LOCALAPPDATA;
  const places = {
    darwin: ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser', 'Google Chrome Beta', 'Google Chrome Canary']
      .map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`),
    linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser']
      .flatMap((n) => [`/usr/bin/${n}`, `/snap/bin/${n}`]),
    win32: [pf, pf86, local].filter(Boolean).flatMap((b) => [
      `${b}\\Google\\Chrome\\Application\\chrome.exe`, `${b}\\Microsoft\\Edge\\Application\\msedge.exe`, `${b}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`, `${b}\\Chromium\\Application\\chrome.exe`]),
  }[process.platform] || [];
  return places.find((p) => fs.existsSync(p));
}

export async function launch(puppeteer, opts = {}) {
  const headless = process.env.CWV_HEADLESS === '1' || (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);
  const executablePath = chromePath();
  try {
    return await puppeteer.launch({ ...opts, headless, ...(executablePath ? { executablePath } : {}) });
  } catch (e) {
    console.error(`Could not start a browser${executablePath ? ` (${executablePath})` : ''}: ${e.message.split('\n')[0]}`);
    console.error('Set CHROME_PATH to Chrome, Chromium, Edge or Brave. ' + NO_BROWSER); process.exit(3);
  }
}

// A free port for the throttle proxy, so two measurements at the same time never share or kill each other's line.
export function freePort() {
  return new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
}
