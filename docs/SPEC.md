# NightGuardian — senior spec

## Problem
Repos rot overnight: flaky tests, leaked secrets, Sonar issues, stale docs.
Humans should wake to a triaged, evidence-backed approval queue — never to
auto-applied changes they did not review.

## Architecture
- Timer loop (src/run.mjs): 10-min cycles, checkpoint resume, STOP/SIGTERM.
- Omega workflow (src/omega-adapter.mjs): scan -> secwatch -> sonarwatch ->
  docsmith -> verify -> approve (parks) -> report. Tool steps execute real
  agents; checkpoints write-through to runs/omega-checkpoint.json.
- Agents: TestMedic (flaky vs real, failing names), SecWatch (13 patterns +
  entropy, redacted, line numbers), SonarWatch (live SonarQube Cloud read,
  priority triage, Tirion packet), DocSmith (coverage by name), Reporter.
- Reasoning (src/reasoning.mjs): cross-agent correlation, explained risk
  scores, confidence. Deterministic inference, labelled as such; no LLM
  claim without a provider key.
- Gates: CI tests + log integrity (.github/workflows/ci.yml); Sonar quality
  gate enforced in CI (scripts/gate-check.mjs, sonar.yml). Merge rule:
  nothing merges until the gate passes.
- Dashboard (dashboard/index.html): live agent cards, replay scrubber over
  runs/audit.jsonl, honest-limits panel. npm run dashboard.
- Demo (docs/DEMO_SCRIPT.md): dashboard hero, replay, pull-the-plug,
  Omega approval park, Sonar triage, 34/34 tests, safety close.

## Safety invariants
auto_applied = 0 in every cycle (verified by scripts/verify-log.mjs);
secrets redacted by construction (kind + line only); human approval before
any fix; Tirion packet is a handoff, not an execution claim.

## Honest limits
No verified Tirion session; no LLM agent step (tool steps, no model key);
reasoning is deterministic scoring, not a learned model; Sonar analysis via
Automatic Analysis, gate enforced via public API in CI.
