# Tirion / Omega feedback (submission-ready, honest)

## Tirion + SonarQube
Liked: SonarQube Cloud Automatic Analysis gave a real quality gate on main
with zero setup friction; the public API let our SonarWatch agent read gate
status and open issues every cycle and triage them by severity/type/effort.
The 4 real issues it found (missing lock file, regex backtracking,
Number.parseFloat/parseInt) were exactly the kind of chores a night crew
should queue. We built a Tirion handoff packet (runs/tirion-handoff.json)
with one precise fix task per issue and a merge rule: nothing merges until
the gate passes again.
Would improve: we could not capture a verified Tirion coding-agent session
in the hackathon window, so we do not claim one. A documented headless/API
way to hand a packet to Tirion and receive a diff would make the
agent-to-Tirion loop fully automatable overnight.

## Omega (Future AGI)
Liked: defineWorkflow + tool steps let each crew agent execute as a real
workflow step with no model key; approvalStep parking the run for a human
decision matched our zero-auto-apply safety model exactly; checkpoints
after every superstep (cookbook 39) gave crash-safe resume, and rejection
correctly blocks the run. Verified: parked waiting -> resumed succeeded,
evidence in runs/omega-cycle-evidence.json.
Would improve: the tool-journal warning on resume is easy to miss; a
default durable journal for tool steps would make crash-safety the default
rather than an opt-in. Clearer docs on approval decision input format
(boolean vs object) would save trial and error.
