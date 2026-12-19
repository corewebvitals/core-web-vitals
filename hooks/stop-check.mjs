// Stop hook (Claude Code). When the folder the agent works in has an open Core Web Vitals run (cwv-run/run.json), the
// agent may only stop once skills/pagespeed/scripts/check-run.mjs says the run is complete. Otherwise it gets the list of
// what is still open and goes on. It lets go when the run waits for an answer from the owner ("waitingForOwner" in
// run.json), and after 5 rounds per session, so it never loops forever. No run folder: does nothing.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';

const MAX_ROUNDS = 5;
let input = {}; try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch {}
const cwd = input.cwd || process.cwd(); const dir = path.join(cwd, 'cwv-run');
if (!fs.existsSync(path.join(dir, 'run.json'))) process.exit(0);
let run = {}; try { run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8')); } catch {}
if (run.waitingForOwner) process.exit(0);

const check = new URL('../skills/pagespeed/scripts/check-run.mjs', import.meta.url).pathname;
const res = spawnSync(process.execPath, [check, dir], { encoding: 'utf8' });
if (res.status === 0) process.exit(0);

const counter = path.join(os.tmpdir(), `cwv-stop-${String(input.session_id || 'x').replace(/[^\w-]/g, '')}-${String(input.agent_id || 'main').replace(/[^\w-]/g, '')}.json`);
let rounds = 0; try { rounds = JSON.parse(fs.readFileSync(counter, 'utf8')).rounds || 0; } catch {}
if (rounds >= MAX_ROUNDS) { console.log(JSON.stringify({ systemMessage: `Core Web Vitals run still has open items after ${MAX_ROUNDS} rounds; stopping anyway. Run check-run.mjs on cwv-run to see them.` })); process.exit(0); }
fs.writeFileSync(counter, JSON.stringify({ rounds: rounds + 1 }));

const out = (res.stdout || res.stderr || '').trim();
console.log(JSON.stringify({ decision: 'block', reason: `The Core Web Vitals run in ${dir} is not complete (round ${rounds + 1} of ${MAX_ROUNDS}). ${res.status === 2 ? out : `check-run.mjs says:\n${out.slice(0, 6000)}`}\n\nDo these items, update cwv-run/run.json, and run node "${check}" cwv-run again. If you need an answer from the owner first, put the question in "waitingForOwner" in run.json.` }));
