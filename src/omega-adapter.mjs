// Omega integration point (Future AGI): packages @future-agi/omega-core,
// @future-agi/omega-sdk, @future-agi/omega-memory declared in package.json.
// NOTE 2026-12-23: installed packages were flagged by a local execution-risk
// check, so they are NOT imported/executed in this run. Wire defineWorkflow /
// AgentWorkflowRunner here once cleared; crew logic in agents.mjs is framework-free.
export const OMEGA_PACKAGES=['@future-agi/omega-core','@future-agi/omega-sdk','@future-agi/omega-memory'];
export const WORKFLOW=['scan','testmedic','secwatch','docsmith','verify','report'];
