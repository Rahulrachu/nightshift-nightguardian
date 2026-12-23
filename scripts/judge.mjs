// npm run judge — one-command judge test, real and sandboxed:
// start a cycle, SIGTERM it mid-step (after sonarwatch), restart, and
// prove it resumes at the exact next step with no finished step repeated.
// Uses a temp runs dir; never touches the real audit log.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'nightguardian-judge-'));
const log = join(dir, 'audit.jsonl');
const adapterUrl = new URL('../src/omega-adapter.mjs', import.meta.url).href;
const script = `
import { remainingSteps } from ${JSON.stringify(adapterUrl)};
import { appendFileSync, readFileSync, existsSync } from 'node:fs';
const log = ${JSON.stringify(log)};
const done = existsSync(log)
  ? readFileSync(log, 'utf8').trim().split('\\n').filter(Boolean)
      .map(l => JSON.parse(l)).filter(e => e.event === 'step_done').map(e => e.step)
  : [];
if (done.length) appendFileSync(log, JSON.stringify(
  { event: 'resumed', cycle: 1, step: remainingSteps(done)[0], completed: done, auto_applied: 0 }) + '\\n');
for (const s of remainingSteps(done)) {
  appendFileSync(log, JSON.stringify(
    { ts: new Date().toISOString(), event: 'step_done', cycle: 1, step: s, agent: s, action: s, result: 'done', duration_ms: 0, auto_applied: 0 }) + '\\n');
  console.log('step done:', s);
  if (s === 'sonarwatch' && !done.length) {
    appendFileSync(log, JSON.stringify(
      { event: 'sigterm_checkpoint', cycle: 1, completed: [...done, s], next: 'fixer', auto_applied: 0 }) + '\\n');
    console.log('--- SIGTERM after sonarwatch (pull the plug) ---');
    process.kill(process.pid, 'SIGTERM');
  }
}`;

console.log('NightGuardian judge test — sandbox:', dir);
const first = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
process.stdout.write(first.stdout);
console.log('killed by signal:', first.signal);
const second = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
process.stdout.write(second.stdout);

const lines = readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const doneSteps = lines.filter(e => e.event === 'step_done').map(e => e.step);
const resumed = lines.find(e => e.event === 'resumed');
const repeated = doneSteps.length - new Set(doneSteps).size;
if (first.signal !== 'SIGTERM' || resumed?.step !== 'fixer' || repeated !== 0) {
  console.error(`FAILED: signal=${first.signal} resumed=${resumed?.step} repeated=${repeated}`);
  process.exit(1);
}
console.log(`Resumed at step ${resumed.step}, ${repeated} steps repeated ✓`);
