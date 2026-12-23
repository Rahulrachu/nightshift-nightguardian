// Omega integration (Future AGI): the crew cycle runs as a real Omega
// workflow. Each agent is an Omega tool step executing the actual agent code;
// an approvalStep parks the run for a human decision (nothing auto-applies);
// checkpoints are written to disk after every superstep (cookbook 39 pattern),
// so a killed process resumes instead of restarting. Verified by
// scripts/omega-cycle.mjs, evidence in runs/omega-cycle-evidence.json.
// Honest scope: tool steps need no model key. The long 6h timer loop in
// src/run.mjs schedules cycles; each cycle's work can run through this Omega
// workflow. We do not claim an LLM agent step ran without a provider key.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { scanDir } from './agents.mjs';
import { correlate, docCoverage } from './reasoning.mjs';
import { fetchSonar, triageSonarIssues, tirionHandoff, gateVerdict } from './sonar.mjs';

// Omega packages declared for this entry.
export const OMEGA_PACKAGES = ['@future-agi/omega-core', '@future-agi/omega-sdk', '@future-agi/omega-memory'];
// Crew workflow node order executed by the Omega runner.
export const WORKFLOW = ['scan', 'secwatch', 'sonarwatch', 'docsmith', 'verify', 'approve', 'report'];

// Build the crew workflow with real tool steps. deps lets tests inject a
// fake Sonar fetch / test runner; defaults run the real agents on this repo.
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
    docsmith_coverage: tool({
      name: 'docsmith_coverage', description: 'DocSmith: documented-export coverage by name.',
      inputSchema: {},
      execute: () => {
        const files = ['src/agents.mjs', 'src/omega-adapter.mjs', 'src/reasoning.mjs', 'src/sonar.mjs'];
        const per = files.map(f => ({ file: f, ...docCoverage(readFileSync(`${root}/${f}`, 'utf8')) }));
        const total = per.reduce((a, p) => a + p.exports, 0);
        const documented = per.reduce((a, p) => a + p.documented, 0);
        return { exports: total, documented, coverage_pct: total ? Math.round(1000 * documented / total) / 10 : 100, per_file: per };
      },
    }),
    verify_queue: tool({
      name: 'verify_queue', description: 'Verify: correlate findings across agents into a scored approval queue.',
      inputSchema: { findings: 'array', sonarFiles: 'array' },
      execute: ({ findings, sonarFiles }) => {
        const queue = correlate(findings ?? [], { sonarFiles: (sonarFiles ?? []).map(x => typeof x === 'string' ? x : x.file) });
        return { queue, auto_applied: 0, decision: queue.length ? 'queued for human approval' : 'clean - nothing to approve' };
      },
    }),
  };
  const workflow = defineWorkflow({
    id: 'nightguardian-cycle', name: 'NightGuardian Cycle',
    description: 'One unattended crew cycle: scan, Sonar triage, doc coverage, verify, human approval, report.',
    steps: [
      inputStep('scan'),
      toolStep('secwatch', tools.secwatch_scan, { arguments: { root: '{{input.root}}' } }),
      toolStep('sonarwatch', tools.sonarwatch_triage, { arguments: {}, retry: { maxAttempts: 3, backoffMs: 50 } }),
      toolStep('docsmith', tools.docsmith_coverage, { arguments: {} }),
      toolStep('verify', tools.verify_queue, { arguments: {
        findings: '{{nodes.secwatch.content.findings}}',
        sonarFiles: '{{nodes.sonarwatch.content.triaged}}',
      } }),
      approvalStep('approve', { reason: 'A human approves every queued fix. Nothing auto-applies, ever.' }),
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
    }) + '\n');
  };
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

// True when a saved Omega checkpoint exists on disk (crash-resume evidence).
export function hasSavedCheckpoint(dir = 'runs') {
  return existsSync(`${dir}/omega-checkpoint.json`);
}
