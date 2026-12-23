# NightGuardian — Omega Night Crew

Built for WeMakeDevs **Night Shift** (Sonar × Future AGI), 17–23 Dec 2026. Solo entry, Rahul S R.

A 4-agent crew that works unattended for 6 hours: **TestMedic** (runs the test suite each cycle, reruns once to classify flaky vs real failures), **SecWatch** (secret/unsafe-pattern scan, findings redacted), **DocSmith** (undocumented-export check), **Reporter** (morning report + human approval queue — nothing ever auto-applies). Pull-the-plug kill switch (`runs/STOP` / SIGTERM) checkpoints to `runs/audit.jsonl`; a restart resumes cycle numbering from the checkpoint instead of restarting from zero. All timestamps are real — no fake, backdated or padded logs.

## Run

Node >= 22.18.

```bash
npm install        # @future-agi/omega-core, omega-sdk, omega-memory
npm test           # 3 tests
npm run shift      # unattended shift, 10-minute cycles (default 6.5h; --hours=6 for 6h)
npm run pull-the-plug
node scripts/omega-check.mjs   # validate workflow graph with the real Omega SDK
```

## Omega (Future AGI) — honest status

`src/omega-adapter.mjs` builds the crew workflow
(scan → testmedic → secwatch → docsmith → verify → report) with the real
`defineWorkflow` from `@future-agi/omega-core` 1.9.0. Verified 2026-12-23:
the package has no install scripts, imports cleanly, and validated the
NightGuardian workflow graph in a no-network sandbox — see
`runs/omega-evidence.json`. The 6-hour unattended crew loop itself is
framework-free Node (`src/run.mjs`); it does not run inside the Omega
runtime, and we do not claim otherwise. An earlier local execution-risk
check had flagged the installed Omega content, which is why the long loop
was kept framework-free and Omega execution was confined to the sandbox
validation above.

## Tirion / SonarQube — honest status

SonarQube Cloud project (organization `rahulrachu`) imports this repo;
`sonar-project.properties` + `.github/workflows/sonar.yml` run the Sonar way
quality gate on `main`, unweakened. We did not capture a verified Tirion
coding-agent session for this entry, so we do not claim one — the SonarQube
quality gate is the verified Sonar evidence.

## Run history — honest status

- 2026-12-23 10:30 IST shift: stopped early after 9 cycles (~1h20m, last
  log 11:50 IST, no `shift_end`). Partial log preserved in
  `runs/audit-partial-morning.jsonl`.
- 2026-12-23 17:12 IST shift: fresh 6-hour unattended run, 10-minute
  cycles, no human input or approvals during the run (`auto_applied: 0`
  in every cycle). Full log in `runs/audit.jsonl`, summary in
  `runs/morning-report.md`.
