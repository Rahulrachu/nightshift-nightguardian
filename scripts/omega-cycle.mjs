// Run one real crew cycle through the Omega workflow and save evidence.
// The run parks at the approval step (waiting). Pass --demo-decision=reject
// to resume with an explicit test-harness rejection proving nothing applies;
// without it the run stays parked for a real human decision.
import { writeFileSync } from 'node:fs';
import { runOmegaCycle, resumeOmegaCycle } from '../src/omega-adapter.mjs';

const demo = process.argv.find(a => a.startsWith('--demo-decision='))?.split('=')[1];
const started = new Date().toISOString();
const ctx = await runOmegaCycle();
const parked = ctx.run;
console.log(`parked: status=${parked.status} steps=${parked.steps.map(s => s.nodeId).join(' -> ')}`);
let final = parked, decision = 'parked for human';
if (demo) {
  final = await resumeOmegaCycle(ctx, demo === 'approve', `demo decision by test harness: ${demo}`);
  decision = `demo-${demo} (test harness, not a human approval)`;
  console.log(`resumed: status=${final.status} steps=${final.steps.map(s => s.nodeId).join(' -> ')}`);
}
const sonarStep = final.steps.find(s => s.nodeId === 'sonarwatch');
const evidence = {
  ran_at: started, decision,
  parked_status: parked.status, final_status: final.status,
  steps: final.steps.map(s => s.nodeId),
  checkpoints: (final.checkpoints ?? []).length,
  sonar: sonarStep?.output?.content ? {
    ok: sonarStep.output.content.sonar_ok, gate: sonarStep.output.content.gate,
    total: sonarStep.output.content.total,
    triaged: sonarStep.output.content.triaged,
    tirion_tasks: sonarStep.output.content.tirion_handoff.tasks.length,
  } : null,
  output: final.output ?? null,
  auto_applied: 0,
};
writeFileSync('runs/omega-cycle-evidence.json', JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
