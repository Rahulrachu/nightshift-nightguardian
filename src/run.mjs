// NightGuardian shift loop: every tick runs one full crew cycle through
// the Omega workflow (scan -> secwatch -> sonarwatch -> fixer(Tirion) ->
// verify -> approve -> report). The approval step parks each cycle for a
// human; nothing auto-applies and nothing auto-merges.
// Pull-the-plug: runs/STOP or SIGTERM checkpoints and exits; on restart
// the unfinished Omega cycle resumes from its saved checkpoint step and
// finished steps are not re-run. Every step appends one real audit line:
// ts, ist, cycle, agent, action, result, duration_ms, auto_applied: 0.
// No log is ever faked, backdated or padded.
import { appendFileSync, mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { CREW } from './agents.mjs';
import { runOmegaCycle, resumeFromCheckpoint, readCheckpoint, WORKFLOW } from './omega-adapter.mjs';

const arg = process.argv.find(a => a.startsWith('--hours'));
const hours = Number.parseFloat(arg?.split('=')[1] || process.argv[process.argv.indexOf('--hours') + 1] || '6.5');
const intervalMs = Number.parseInt(process.env.CYCLE_MS || '600000'); // 10 min cycles
const runsDir = process.env.NG_RUNS_DIR || 'runs';
mkdirSync(runsDir, { recursive: true });
const start = new Date(), end = new Date(start.getTime() + hours * 3600e3);
const ist = () => new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
const log = o => appendFileSync(`${runsDir}/audit.jsonl`,
  JSON.stringify({ ts: new Date().toISOString(), ist: ist(), auto_applied: 0, ...o }) + '\n');

// Checkpoint resume: continue cycle numbering from the last logged cycle.
let cycle = 0, resumedFrom = null;
if (existsSync(`${runsDir}/audit.jsonl`)) {
  for (const line of readFileSync(`${runsDir}/audit.jsonl`, 'utf8').trim().split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e.event === 'cycle') cycle = e.cycle;
      if (e.event === 'sigterm_checkpoint' || e.event === 'stop_checkpoint') resumedFrom = e.cycle;
    } catch { /* ignore partial last line */ }
  }
}
const startCycle = cycle;
log({ event: 'shift_start', cycle, agent: 'Reporter', action: 'shift_start', result: 'started',
  crew: CREW.map(c => c.name), workflow: WORKFLOW, planned_hours: hours,
  planned_end: end.toISOString(), pid: process.pid, resumed_from_cycle: resumedFrom,
  human_input: 'none - unattended' });

// On restart after a kill, resume the unfinished Omega cycle from its
// saved step before starting fresh ticks. Approval stays rejected-safe:
// resuming never applies or merges anything by itself.
if (resumedFrom !== null && readCheckpoint(runsDir)) {
  const t0 = Date.now();
  try {
    const resumed = await resumeFromCheckpoint({ runsDir }, false);
    if (resumed) {
      log({ event: 'resumed', cycle, agent: 'Omega', action: 'resume_cycle',
        result: resumed.error ? 'resume_failed' : (resumed.run?.status ?? 'resumed'),
        step: resumed.step, completed_steps: resumed.completed,
        remaining_steps: resumed.remaining, error: resumed.error,
        duration_ms: Date.now() - t0 });
    }
  } catch (e) {
    log({ event: 'resumed', cycle, agent: 'Omega', action: 'resume_cycle', result: 'resume_failed',
      step: null, error: String(e?.message ?? e).replace(/[\r\n]+/g, ' '), duration_ms: Date.now() - t0 });
  }
}

const AGENT_BY_STEP = { scan: 'Reporter', secwatch: 'SecWatch', sonarwatch: 'SonarWatch',
  fixer: 'Fixer', verify: 'TestMedic+DocSmith', approve: 'Human', report: 'Reporter' };

let ticking = false;
const tick = async () => {
  if (ticking) return; ticking = true;
  const t0 = Date.now();
  try {
    cycle++;
    const ctx = await runOmegaCycle({ runsDir, log: e => log({ cycle, duration_ms: 0, ...e }) });
    const run = ctx.run;
    const stepContent = id => run.steps.find(s => s.nodeId === id)?.output?.content ?? null;
    for (const s of run.steps) {
      log({ event: 'step', cycle, agent: AGENT_BY_STEP[s.nodeId] ?? s.nodeId,
        action: s.nodeId, result: s.status ?? 'done',
        duration_ms: s.output?.metadata?.durationMs ?? 0 });
    }
    const sonar = stepContent('sonarwatch');
    const fixer = stepContent('fixer');
    const verify = stepContent('verify');
    if (sonar?.tirion_handoff) {
      writeFileSync(`${runsDir}/tirion-handoff.json`, JSON.stringify(sonar.tirion_handoff, null, 2));
    }
    const queue = [...(verify?.queue ?? []), ...(fixer?.approval_queue ?? [])];
    log({ event: 'cycle', cycle, agent: 'Reporter', action: 'cycle_complete',
      result: run.status, duration_ms: Date.now() - t0,
      files_scanned: stepContent('secwatch')?.files ?? null,
      findings: stepContent('secwatch')?.findings?.length ?? 0,
      approval_queue: queue,
      agents: {
        TestMedic: verify?.tests ?? null,
        SecWatch: { findings: stepContent('secwatch')?.findings?.length ?? 0 },
        SonarWatch: sonar ? { ok: sonar.sonar_ok, gate: sonar.gate, open_issues: sonar.total,
          decision: sonar.verdict?.decision,
          top: (sonar.triaged ?? []).slice(0, 3).map(i => ({ rule: i.rule, file: i.file, line: i.line, priority: i.priority })) } : null,
        Fixer: fixer ? { attempted: fixer.attempted, results: fixer.results, decision: fixer.decision } : null,
        DocSmith: verify?.docs ?? null,
        Reporter: { decision: 'morning report updated, approval queue held for human' },
      } });
    if (existsSync(`${runsDir}/STOP`) || Date.now() >= end.getTime()) {
      log({ event: 'shift_end', cycle, agent: 'Reporter', action: 'shift_end', result: 'ended',
        cycles_this_shift: cycle - startCycle,
        duration_hours: Number(((Date.now() - start.getTime()) / 3600e3).toFixed(3)),
        reason: existsSync(`${runsDir}/STOP`) ? 'stop_file' : 'planned_end', duration_ms: Date.now() - t0 });
      process.exit(0);
    }
  } finally { ticking = false; }
};
const safeTick = () => { void tick().catch(e => {
  log({ event: 'cycle_error', cycle, agent: 'Reporter', action: 'cycle', result: 'error',
    error: String(e?.message ?? e).replace(/[\r\n]+/g, ' '), duration_ms: 0 });
}); };
safeTick(); setInterval(safeTick, intervalMs);
setInterval(() => {
  if (existsSync(`${runsDir}/STOP`)) {
    log({ event: 'stop_checkpoint', cycle, agent: 'Reporter', action: 'stop', result: 'checkpointed', duration_ms: 0 });
    process.exit(0);
  }
}, 30000);
process.on('SIGTERM', () => {
  const saved = readCheckpoint(runsDir);
  log({ event: 'sigterm_checkpoint', cycle, agent: 'Reporter', action: 'sigterm', result: 'checkpointed',
    step: saved?.checkpoint?.nextNodeIds?.[0] ?? null,
    completed_steps: saved?.checkpoint?.completedNodeIds ?? [], duration_ms: 0 });
  process.exit(0);
});
