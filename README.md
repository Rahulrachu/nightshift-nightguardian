# NightGuardian — Omega Night Crew
Built for WeMakeDevs **Night Shift** (Sonar × Future AGI), 17–23 Dec 2026. Solo entry, Rahul S R.
A 4-agent crew that works unattended overnight: **TestMedic** (flaky vs real test failures), **SecWatch** (secret/unsafe-pattern scan, redacted), **DocSmith** (undocumented exports), **Reporter** (morning report + human approval queue — nothing auto-applies). Pull-the-plug kill switch (`runs/STOP` / SIGTERM) with checkpointed `runs/audit.jsonl` (real timestamps, no fake logs).
## Run
Node >=22.18. `npm install` (Omega: `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory` — never `@omega` scope), `npm test`, `npm run shift` (6.5h unattended, 10-min cycles), `npm run pull-the-plug`.
## Tirion / Omega / SonarQube
Built with Tirion (Sonar coding agent); workflow graph scan→testmedic→secwatch→docsmith→verify→report in `src/omega-adapter.mjs`; SonarQube Cloud via `sonar-project.properties` + GitHub Action, quality gate on main unweakened.
## Honest status 2026-12-23
Omega packages installed and verified present (core 1.9.0) but flagged by a local execution-risk check, so this run does not import/execute them; crew logic is framework-free and the adapter is the single wiring point. GitHub repo pending `gh auth login` (not authenticated on this VM).
