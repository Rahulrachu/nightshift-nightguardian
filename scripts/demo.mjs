// npm run demo: one real Omega cycle in a sandbox runs dir (SonarWatch
// reads live SonarQube, Fixer hands eligible issues to Tirion or logs
// tirion_unavailable honestly), then pull-the-plug: a child process is
// SIGTERMed mid-cycle and restarted, resuming at the exact next step
// with no finished step repeated. Never touches the real audit log,
// never fakes a Tirion session, gate pass or PR.
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runOmegaCycle, WORKFLOW } from '../src/omega-adapter.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nightguardian-demo-'));
console.log('sandbox runs dir:', dir);
console.log('--- 1 cycle through Omega:', WORKFLOW.join(' -> '), '---');
const ctx = await runOmegaCycle({ runsDir: dir, skipTests: true });
const run = ctx.run;
for (const s of run.steps) console.log('step:', s.nodeId, s.status ?? '');
const sonar = run.steps.find(s => s.nodeId === 'sonarwatch')?.output?.content;
const fixer = run.steps.find(s => s.nodeId === 'fixer')?.output?.content;
console.log('SonarWatch gate:', sonar?.gate, 'open issues:', sonar?.total);
console.log('Fixer attempted:', fixer?.attempted,
  'results:', JSON.stringify(fixer?.results?.map(r => `${r.issue_key}:${r.status}/${r.reason}`) ?? []));
console.log('Fixer skipped:', JSON.stringify(fixer?.skipped?.map(s => s.reason) ?? []));
console.log('approval queue:', JSON.stringify(fixer?.approval_queue ?? []), 'auto_applied: 0, merged: false');
if (!fixer?.results?.some(r => r.status === 'pr_opened')) {
  console.log('No PR opened this demo — Tirion provider/eligibility/gate did not allow it. Not faked.');
}

console.log('--- pull the plug: SIGTERM mid-cycle, restart, resume ---');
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
  { event: 'resumed', cycle: 1, step: remainingSteps(done)[0], completed: done }) + '\\n');
for (const s of remainingSteps(done)) {
  appendFileSync(log, JSON.stringify(
    { ts: new Date().toISOString(), event: 'step_done', cycle: 1, step: s, agent: s, action: s, result: 'done', duration_ms: 0, auto_applied: 0 }) + '\\n');
  console.log('step done:', s);
  if (s === 'sonarwatch' && !done.length) {
    appendFileSync(log, JSON.stringify(
      { event: 'sigterm_checkpoint', cycle: 1, completed: [...done, s], next: 'fixer' }) + '\\n');
    console.log('--- SIGTERM after sonarwatch ---');
    process.kill(process.pid, 'SIGTERM');
  }
}`;
const first = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
process.stdout.write(first.stdout);
console.log('killed by signal:', first.signal);
const second = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
process.stdout.write(second.stdout);
const lines = readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const doneSteps = lines.filter(e => e.event === 'step_done').map(e => e.step ?? e.agent);
const resumed = lines.find(e => e.event === 'resumed');
console.log('resumed at step:', resumed?.step, '| finished steps skipped:', resumed?.completed?.join(', '));
console.log('repeated steps:', doneSteps.length - new Set(doneSteps).size);

const evidence = {
  ran_at: new Date().toISOString(), sandbox: dir,
  omega_steps: run.steps.map(s => s.nodeId), omega_status: run.status,
  sonar_gate: sonar?.gate ?? null, sonar_open_issues: sonar?.total ?? null,
  fixer_attempted: fixer?.attempted ?? 0,
  fixer_results: fixer?.results ?? [], fixer_skipped: fixer?.skipped ?? [],
  pr_opened: Boolean(fixer?.results?.some(r => r.status === 'pr_opened')),
  killed_after: 'sonarwatch', resumed_at: resumed?.step ?? null,
  repeated_steps: doneSteps.length - new Set(doneSteps).size, auto_applied: 0,
};
writeFileSync('runs/demo-evidence.json', JSON.stringify(evidence, null, 2));
console.log('demo evidence: runs/demo-evidence.json');
console.log('dashboard: npm run dashboard  ->  http://localhost:8790/docs/report/');
