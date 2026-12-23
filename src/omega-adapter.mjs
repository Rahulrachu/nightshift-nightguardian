// Omega integration (Future AGI): the crew cycle runs as a real Omega
// workflow. Each agent is an Omega tool step executing the actual agent
// code; the Fixer step hands eligible Sonar issues to Tirion (and logs
// tirion_unavailable, never faking a session, when Tirion has no model
// provider); an approvalStep parks the run for a human decision (nothing
// auto-applies, nothing auto-merges); checkpoints are written to disk
// after every superstep (cookbook 39 pattern), so a killed process
// resumes at the saved step instead of repeating finished work.
// Honest scope: tool steps need no model key. We do not claim an LLM
// agent step ran without a provider key.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { scanDir } from './agents.mjs';
import { correlate, docCoverage, classifyTestOutput } from './reasoning.mjs';
import { fetchSonar, triageSonarIssues, tirionHandoff, gateVerdict } from './sonar.mjs';
import { runFixerCycle } from './fixer.mjs';

// Omega packages declared for this entry.
export const OMEGA_PACKAGES = ['@future-agi/omega-core', '@future-agi/omega-sdk', '@future-agi/omega-memory'];
// Crew workflow node order executed by the Omega runner.
export const WORKFLOW = ['scan', 'secwatch', 'sonarwatch', 'fixer', 'verify', 'approve', 'report'];

// Steps still to run given the completed ones — the pull-the-plug
// contract: finished steps are never re-run after a restart.
export function remainingSteps(completed = []) {
  const done = new Set(completed);
  return WORKFLOW.filter(s => !done.has(s));
}

// DocSmith coverage over the crew's own source files.
function docCheck(root) {
  const files = ['src/agents.mjs', 'src/omega-adapter.mjs', 'src/reasoning.mjs', 'src/sonar.mjs', 'src/fixer.mjs'];
  const per = files.map(f => ({ file: f, ...docCoverage(readFileSync(`${root}/${f}`, 'utf8')) }));
  const total = per.reduce((a, p) => a + p.exports, 0);
  const documented = per.reduce((a, p) => a + p.documented, 0);
  return { exports: total, documented, coverage_pct: total ? Math.round(1000 * documented / total) / 10 : 100, per_file: per,
    undocumented: per.flatMap(p => p.undocumented.map(u => ({ kind: 'undocumented-export', file: p.file, line: u.line, name: u.name, redacted: true }))) };
}

// TestMedic: run the suite, rerun once on failure to classify flaky vs
// real. Skipped only when deps.skipTests (tests/demo avoid recursion).
function testCheck(root, deps) {
  if (deps.skipTests) return { result: 'skipped', decision: 'test run skipped by caller (test harness)' };
  const run = () => {
    try { return execFileSync(process.execPath, ['--test', 'tests/agents.test.mjs'], { cwd: root, encoding: 'utf8', timeout: 120000 }); }
    catch (e) { return `${e?.stdout ?? ''}${e?.stderr ?? ''}`; }
  };
  const first = run();
  const c1 = classifyTestOutput(first);
  return c1.result === 'pass' ? c1 : classifyTestOutput(first, run());
}

// Build the crew workflow with real tool steps. deps lets tests inject a
// fake Sonar fetch / fixer; defaults run the real agents on this repo.
export async function buildOmegaWorkflow(deps = {}) {
  const { defineWorkflow, inputStep, toolStep, approvalStep, outputStep, tool } =
    await import('@future-agi/omega-core');
  const root = deps.root ?? '.';
  const tools = {
    secwatch_scan: tool({
      name: 'secwatch_scan', description: 'SecWatch: scan repo for secrets/unsafe patterns, redacted.',
      inputSchema: { root: 'string' },
      execute: ({ root: r }) => { const s = scanDir(r ?? root); return { files: s.files, findings: s.findings }; },
    }),
    sonarwatch_triage: tool({
      name: 'sonarwatch_triage', description: 'SonarWatch: read SonarQube Cloud issues, triage, build Tirion handoff.',
      inputSchema: {},
      execute: async () => {
        const sonar = await fetchSonar({ fetchImpl: deps.fetchImpl });
        const triaged = sonar.ok ? triageSonarIssues(sonar.issues) : [];
        return { sonar_ok: sonar.ok, gate: sonar.gate ?? 'UNKNOWN', total: sonar.total ?? 0,
          verdict: gateVerdict(sonar), triaged, tirion_handoff: tirionHandoff(triaged, { gate: sonar.gate }) };
      },
    }),
    fixer_tirion: tool({
      name: 'fixer_tirion',
      description: 'Fixer: hand eligible MINOR/INFO CODE_SMELL issues to Tirion (max 2), PR only if Sonar gate OK, never merge. Logs tirion_unavailable when Tirion has no provider.',
      inputSchema: { triaged: 'array' },
      execute: async ({ triaged }) => {
        const out = await runFixerCycle(triaged ?? [], {
          cwd: root, runsDir: deps.runsDir ?? 'runs', log: deps.log,
          ...(deps.fixerDeps ?? {}),
        });
        return { attempted: out.attempted, results: out.results, skipped: out.skipped,
          approval_queue: out.approval_queue, auto_applied: 0,
          decision: out.results.some(r => r.status === 'pr_opened')
            ? 'Tirion PR opened, waiting for human approval'
            : 'no Tirion PR this cycle (see results/skipped reasons)' };
      },
    }),
    verify_queue: tool({
      name: 'verify_queue', description: 'Verify: TestMedic + DocSmith + correlate findings into a scored approval queue.',
      inputSchema: { findings: 'array', sonarFiles: 'array' },
      execute: ({ findings, sonarFiles }) => {
        const tests = testCheck(root, deps);
        const docs = docCheck(root);
        const raw = [...(findings ?? []), ...docs.undocumented];
        if (tests.result === 'real_failure') raw.push({ kind: 'test_real_failure', redacted: true });
        if (tests.result === 'flaky') raw.push({ kind: 'test_flaky', redacted: true });
        const queue = correlate(raw, {
          sonarFiles: (sonarFiles ?? []).map(x => typeof x === 'string' ? x : x.file),
          testsFailing: tests.result === 'real_failure',
        });
        return { queue, tests, docs: { exports: docs.exports, documented: docs.documented, coverage_pct: docs.coverage_pct },
          auto_applied: 0, decision: queue.length ? 'queued for human approval' : 'clean - nothing to approve' };
      },
    }),
  };
  const workflow = defineWorkflow({
    id: 'nightguardian-cycle', name: 'NightGuardian Cycle',
    description: 'One unattended crew cycle: scan, Sonar triage, Tirion fixer, verify, human approval, report.',
    steps: [
      inputStep('scan'),
      toolStep('secwatch', tools.secwatch_scan, { arguments: { root: '{{input.root}}' } }),
      toolStep('sonarwatch', tools.sonarwatch_triage, { arguments: {}, retry: { maxAttempts: 3, backoffMs: 50 } }),
      toolStep('fixer', tools.fixer_tirion, { arguments: { triaged: '{{nodes.sonarwatch.content.triaged}}' } }),
      toolStep('verify', tools.verify_queue, { arguments: {
        findings: '{{nodes.secwatch.content.findings}}',
        sonarFiles: '{{nodes.sonarwatch.content.triaged}}',
      } }),
      approvalStep('approve', { reason: 'A human approves every queued fix and Tirion PR. Nothing auto-applies or auto-merges, ever.' }),
      outputStep('report', { inputFrom: 'nodes.verify.content' }),
    ],
  });
  return { workflow, tools };
}

// Checkpoint saver (cookbook 39): write-through to disk after every
// superstep, atomic via temp file + rename, history appended as JSONL.
export function checkpointSaver(dir = 'runs') {
  mkdirSync(dir, { recursive: true });
  return (event) => {
    if (event.kind !== 'workflow.checkpointed') return;
    const file = `${dir}/omega-checkpoint.json`;
    writeFileSync(`${file}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
    renameSync(`${file}.tmp`, file);
    appendFileSync(`${dir}/omega-checkpoints.jsonl`, JSON.stringify({
      ts: new Date().toISOString(), phase: event.checkpoint.phase,
      superstep: event.checkpoint.superstep, next: event.checkpoint.nextNodeIds,
      completed: event.checkpoint.completedNodeIds,
    }) + '\n');
  };
}

// Read the saved Omega checkpoint (null when none / unreadable).
export function readCheckpoint(dir = 'runs') {
  try { return JSON.parse(readFileSync(`${dir}/omega-checkpoint.json`, 'utf8')); }
  catch { return null; }
}

// Run one crew cycle through Omega. Returns the parked (waiting) run: the
// approval step holds it until a human decides via resumeOmegaCycle().
export async function runOmegaCycle(deps = {}) {
  const { createOmega } = await import('@future-agi/omega-core');
  const { workflow } = await buildOmegaWorkflow(deps);
  const app = createOmega();
  const input = { root: deps.root ?? '.' };
  const run = await app.runWorkflow(workflow, input, { onEvent: checkpointSaver(deps.runsDir ?? 'runs') });
  return { app, workflow, input, run };
}

// Resume a parked cycle with the human decision. approved=false is the safe
// default: queue is reported, nothing is applied either way by the crew.
export async function resumeOmegaCycle({ app, workflow, input, run }, approved, reason = '') {
  const { AgentWorkflowRunner, workflowRunRecord, workflowApprovalQueue } =
    await import('@future-agi/omega-core');
  const record = workflowRunRecord({ workflow: workflow.workflow, input: { input }, run });
  const [request] = workflowApprovalQueue([record]);
  const runner = new AgentWorkflowRunner({ runtime: app.runtime });
  const decision = approved ? true : false; // Omega approval input: boolean decision
  return runner.resume(workflow.workflow,
    { input, metadata: { workflowApprovals: { [request.approvalId]: decision } } },
    { checkpoint: run.checkpoints.at(-1) });
}

// Resume after a process kill: rebuild the workflow and continue from the
// checkpoint saved on disk. Finished steps are not re-run; the caller
// logs {event:'resumed', cycle, step} from the returned next step.
// Approval defaults to rejected (safe) unless a human decision is given.
export async function resumeFromCheckpoint(deps = {}, approved = false) {
  const saved = readCheckpoint(deps.runsDir ?? 'runs');
  if (!saved?.checkpoint) return null;
  const { createOmega, AgentWorkflowRunner } = await import('@future-agi/omega-core');
  const { workflow } = await buildOmegaWorkflow(deps);
  const app = createOmega();
  const input = saved.checkpoint.state?.input ?? { root: deps.root ?? '.' };
  const completed = saved.checkpoint.completedNodeIds ?? [];
  const step = (saved.checkpoint.nextNodeIds ?? remainingSteps(completed))[0] ?? null;
  const runner = new AgentWorkflowRunner({ runtime: app.runtime });
  let run = null, error = null;
  try {
    run = await runner.resume(workflow.workflow,
      { input, metadata: { workflowApprovals: {} } },
      { checkpoint: saved.checkpoint });
  } catch (e) { error = String(e?.message ?? e); }
  return { completed, step, remaining: remainingSteps(completed), run, error, approved };
}

// True when a saved Omega checkpoint exists on disk (crash-resume evidence).
export function hasSavedCheckpoint(dir = 'runs') {
  return existsSync(`${dir}/omega-checkpoint.json`);
}
