# NightGuardian — Omega Night Crew

![NightGuardian dashboard](docs/dashboard-preview.png)

[![CI](https://github.com/Rahulrachu/nightshift-nightguardian/actions/workflows/ci.yml/badge.svg)](https://github.com/Rahulrachu/nightshift-nightguardian/actions/workflows/ci.yml)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=Rahulrachu_nightshift-nightguardian&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=Rahulrachu_nightshift-nightguardian)
[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=Rahulrachu_nightshift-nightguardian&metric=bugs)](https://sonarcloud.io/summary/new_code?id=Rahulrachu_nightshift-nightguardian)
[![Vulnerabilities](https://sonarcloud.io/api/project_badges/measure?project=Rahulrachu_nightshift-nightguardian&metric=vulnerabilities)](https://sonarcloud.io/summary/new_code?id=Rahulrachu_nightshift-nightguardian)


**4 Omega agents fix SonarQube issues overnight with Tirion. Nothing merges until the gate passes.**

```mermaid
flowchart LR
  scan --> secwatch --> sonarwatch --> fixer["fixer (Tirion)"] --> verify --> approve --> report
```

| Agent | Job |
|---|---|
| SecWatch | Scan for secrets/unsafe patterns, redacted, with line numbers |
| SonarWatch | Read SonarQube Cloud issues + gate live, triage with explained priority |
| Fixer | Hand MINOR/INFO CODE_SMELL issues to Tirion (max 2/cycle), branch per issue, tests + gate poll, PR only if gate OK, never merge |
| TestMedic | Run tests each cycle, rerun once, classify flaky vs real with failing names |
| DocSmith | Documented-export coverage by name |
| Reporter | Morning report + scored human approval queue, auto-applied 0 |


| Cycles | Auto-applied | Tests | SonarQube gate |
|---|---|---|---|
| 35+ logged, 10-min cycles | **0** in every cycle | **42/42 passing** | See honest status below |

```bash
npm run judge       # judge test: start, kill mid-step, restart -> Resumed at step fixer, 0 steps repeated ✓
npm test            # 42 tests
npm run dashboard   # live dashboard at http://localhost:8790 — reads runs/audit.jsonl
npm run shift       # unattended shift, 10-minute cycles
```

## Evidence

| Evidence | Link |
|---|---|
| SonarQube project + quality gate | https://sonarcloud.io/project/overview?id=Rahulrachu_nightshift-nightguardian |
| Tirion session log (3 Sonar fixes) | `runs/tirion/sonar-fix-session.log` |
| PR opened by the night crew | Not yet — no Fixer-opened PR claimed until one really opens (PR #1 is a Markdown evidence index only) |
| 6h run log | `runs/audit.jsonl` |
| Morning report | `runs/morning-report.md` · dashboard `docs/report/index.html` |
| Demo video | `docs/nightguardian-demo-v2.mp4` (90s) · script `docs/DEMO_V3_SCRIPT.md` |

Guardrails (`src/fixer.mjs`): rule allowlist, max 2 fixes/cycle, max 40
changed lines per fix (larger skipped + logged), auto-rollback deletes the
branch on tests/gate failure, PR only if gate OK, never auto-merge.
Nightly GitHub Action: `.github/workflows/nightly.yml` (00:00 IST + manual).

Dashboard features: live agent cards, replay scrubber over the real audit log, cycle chart, latest-cycle table, and an honest-limits panel. Demo video: `docs/nightguardian-demo-v2.mp4` (90s).


Built for WeMakeDevs **Night Shift** (Sonar × Future AGI), 17–23 Dec 2026. Solo entry, Rahul S R.

A 4-agent crew that works unattended for 6 hours: **TestMedic** (runs the test suite each cycle, reruns once to classify flaky vs real failures *with failing test names*), **SecWatch** (13 secret/unsafe patterns + high-entropy heuristic, findings redacted with line numbers), **SonarWatch** (reads SonarQube Cloud issues live, triages with explained priority scores, builds a Tirion handoff packet), **DocSmith** (documented-export coverage by name), **Reporter** (morning report + scored human approval queue — nothing ever auto-applies). A reasoning layer (`src/reasoning.mjs`) correlates findings across agents: same-file corroboration and Sonar agreement raise risk, test fixtures lower it, and every queued item carries its evidence and reasons. Pull-the-plug kill switch (`runs/STOP` / SIGTERM) checkpoints to `runs/audit.jsonl`; a restart resumes cycle numbering from the checkpoint instead of restarting from zero. All timestamps are real — no fake, backdated or padded logs.

## Run

Node >= 22.18.

```bash
npm install        # @future-agi/omega-core, omega-sdk, omega-memory
npm test           # 42 tests
npm run shift      # unattended shift, 10-minute cycles (default 6.5h; --hours=6 for 6h)
npm run pull-the-plug
npm run omega-cycle            # real Omega workflow cycle, parks at approval
npm run sonar                  # SonarWatch triage + Tirion packet
node scripts/gate-check.mjs    # fail if Sonar quality gate is not OK
node scripts/verify-log.mjs    # audit-log integrity check
```

## Omega (Future AGI) — real workflow execution

The crew cycle runs as a real Omega workflow (`src/omega-adapter.mjs`):
`scan -> secwatch -> sonarwatch -> fixer -> verify -> approve -> report`.
Each agent is an Omega **tool step** executing the actual agent code; an
**approvalStep** parks the run (`status: waiting`) until a human decides;
checkpoints are written to disk after every superstep (cookbook 39 pattern,
`runs/omega-checkpoint.json`), so a killed process resumes instead of
restarting. Verified 2026-12-23 with `@future-agi/omega-core` 1.9.0:
parked at approval, resumed to `succeeded`, rejection blocks the run
(`Approval approve was rejected`) — evidence in
`runs/omega-cycle-evidence.json`. Run it: `npm run omega-cycle`.
Honest scope: tool steps need no model key, so no LLM agent step is claimed.
The 6-hour timer loop (`src/run.mjs`) calls `runOmegaCycle()` every tick,
checkpoints to `runs/audit.jsonl`, and on restart resumes the unfinished
Omega cycle from its saved checkpoint step (`resumeFromCheckpoint`, logged
as `{event:"resumed", cycle, step}`) without repeating finished steps.

## Tirion / SonarQube — agents read Sonar, Tirion packet ready

SonarWatch reads the public SonarQube Cloud API every cycle
(`src/sonar.mjs`): quality-gate status + open issues, triaged with explained
priority scores (severity + type + effort), listed in the morning report.
Honest status 2026-12-23 evening: after the latest upload SonarQube reported
gate **ERROR** with 7 open issues (S9383 promise handling, S8707 path
traversal, 3x S8786 regex backtracking, 2x S5145 log injection). All 7 are
fixed in code (void+catch tick, runs/-only log path validation, linear-scan
parsers replacing the flagged regexes, allowlisted/numeric-only console
output) with regression tests — 42/42 passing locally. The gate only counts
as passed again once this code is uploaded and SonarQube re-analyses main;
until then we do not claim a green gate. Each cycle writes `runs/tirion-handoff.json`: one precise fix
task per issue for **Tirion** (Sonar's coding agent), with the merge rule
*no change merges until the quality gate passes again*. The Fixer (`src/fixer.mjs`) is now inside the Omega loop: branch
`nightguardian/<issue_key>`, `tirion --prompt ...` (10-min timeout, output
to `runs/tirion/<issue_key>.log`), `npm test`, commit/push, Sonar gate poll
(max 8 min), PR only if gate OK, never merge, PR joins the approval queue.
Tirion CLI 0.6.0.998 now runs via GitHub Copilot sign-in (gpt-4.1):
on 2026-12-23 evening Tirion fixed 3 Sonar issues (dashboard label,
report table headers, verify-log path traversal) — session log
`runs/tirion/sonar-fix-session.log`, tests passing after. Earlier that
day no provider was configured and the Fixer honestly logged
`tirion_unavailable`; that gap is in the morning report. No
Fixer-opened PR is claimed until one really opens.
Run it: `npm run sonar`.

## Run history — honest status

- 2026-12-23 10:30 IST shift: stopped early after 9 cycles (~1h20m, last
  log 11:50 IST, no `shift_end`). Partial log preserved in
  `runs/audit-partial-morning.jsonl`.
- 2026-12-23 evening shift ran 5:12 to 11:12 PM IST with deliberate
  pull-the-plug restart tests at 7:46 and 9:52 PM IST (SIGTERM checkpoint,
  then resume from cycle 25 and cycle 38), so it was not 6 untouched hours
  in a row; the longest untouched stretch was about 2.5 hours. Full log in
  `runs/audit.jsonl`, summary in `runs/morning-report.md`. The verifier's
  11.87-hour figure includes the morning run, so it is not one shift.
  **Honest note: this log ran on the previous version; Tirion-in-the-loop
  (the Fixer Omega step) and the Omega-driven loop were added after it
  started.**

## Morning report, demo, PR evidence
- Dashboard (clean editorial, light/dark): `docs/report/index.html` — serve repo root with `npm run dashboard`, open http://localhost:8790/docs/report/
- `npm run report` rebuilds `runs/report.json` from the real audit log + evidence.
- `npm run demo` proves pull-the-plug resume in a sandbox (killed after sonarwatch, resumes at fixer, 0 repeated steps) without touching the real log.
- PR packet: `docs/PR_EVIDENCE.md` + `runs/pr-evidence.json` — prepared, not claimed opened; merge only if Sonar gate passes, human approval, never auto-merge.
- Demo script (3:00): `docs/DEMO_V3_SCRIPT.md`. AI tools used: Tirion by Sonar (main fixer; Copilot gpt-4.1 session log in runs/tirion/), Omega (@future-agi), SonarQube Cloud, Muse (build assistance).
- `.env.example` lists SONAR_TOKEN and optional model keys. No secrets committed.

## Evidence links
- SonarQube project: https://sonarcloud.io/project/overview?id=Rahulrachu_nightshift-nightguardian
- Repo: https://github.com/Rahulrachu/nightshift-nightguardian
- Run log: `runs/audit.jsonl` · Morning report: `runs/morning-report.md` · Dashboard: `docs/report/index.html`
- Omega evidence: `runs/omega-cycle-evidence.json` · Sonar evidence: `runs/sonar-evidence.json` · Tirion handoff: `runs/tirion-handoff.json` · Demo evidence: `runs/demo-evidence.json`
- Tirion session log: `runs/tirion/sonar-fix-session.log`. Fixer-opened PR: none claimed yet. PR #1 is a Markdown evidence index only, not an agent PR.
- Demo video: `docs/nightguardian-demo-v2.mp4` (90s); script `docs/DEMO_V3_SCRIPT.md`
- CI / Sonar workflows: `.github/workflows/ci.yml`, `.github/workflows/sonar.yml`
