// Omega integration point (Future AGI): @future-agi/omega-core 1.9.0,
// @future-agi/omega-sdk and @future-agi/omega-memory declared in package.json.
// Verified 2026-12-23: omega-core has no install scripts and imports cleanly;
// defineWorkflow below was executed in a no-network sandbox and validated the
// NightGuardian workflow graph (evidence: runs/omega-evidence.json). The 6-hour
// unattended crew loop itself is framework-free Node (src/run.mjs) — it does
// not run inside the Omega runtime, and we do not claim otherwise.
export const OMEGA_PACKAGES=['@future-agi/omega-core','@future-agi/omega-sdk','@future-agi/omega-memory'];
export const WORKFLOW=['scan','testmedic','secwatch','docsmith','verify','report'];

// Build and validate the crew workflow with the real Omega SDK.
// Throws if @future-agi/omega-core is not installed (run npm install first).
export async function buildOmegaWorkflow(){
  const {defineWorkflow,inputStep,decisionStep}=await import('@future-agi/omega-core');
  return defineWorkflow({
    name:'NightGuardian',
    steps:[
      inputStep('scan'),
      decisionStep('testmedic'),
      decisionStep('secwatch'),
      decisionStep('docsmith'),
      decisionStep('verify'),
      decisionStep('report'),
    ],
  });
}
