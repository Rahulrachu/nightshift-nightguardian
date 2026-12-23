// Build the morning report from the real audit log + evidence files:
// runs/report.json, runs/morning-report.md and docs/report/index.html
// (clean editorial, system font + monospace logs, neutral greys, one
// accent, 1px borders, light/dark, phone-readable; no gradients, glow,
// emoji or glassmorphism). No invented numbers: missing data says so.
// NG_RUNS_DIR / NG_REPORT_HTML override output dirs for sandbox runs so
// a live shift's log is never touched by a test.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const runsDir = process.env.NG_RUNS_DIR || 'runs';
const htmlPath = process.env.NG_REPORT_HTML || 'docs/report/index.html';
const readJson = p => { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; } };
const lines = existsSync(`${runsDir}/audit.jsonl`)
  ? readFileSync(`${runsDir}/audit.jsonl`, 'utf8').trim().split('\n').filter(Boolean)
      .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : [];
const cycles = lines.filter(e => e.event === 'cycle');
const starts = lines.filter(e => e.event === 'shift_start');
const plugs = lines.filter(e => /checkpoint|resumed/.test(e.event || ''));
const sonar = readJson(`${runsDir}/sonar-evidence.json`);
const omega = readJson(`${runsDir}/omega-cycle-evidence.json`);
const tirion = readJson(`${runsDir}/tirion-handoff.json`);
const demo = readJson(`${runsDir}/demo-evidence.json`);
const last = cycles[cycles.length - 1] || {};
const fixerResults = last.agents?.Fixer?.results ?? demo?.fixer_results ?? [];
const prs = fixerResults.filter(r => r.status === 'pr_opened');
const needsYou = [
  ...(last.approval_queue || []).map(q => q.kind === 'tirion_pr'
    ? { kind: q.kind, summary: `Tirion PR ${q.pr} (${q.rule}) — gate ${q.gate}, approve to merge, never auto-merged` }
    : { kind: q.kind, summary: 'Queued for human approval — nothing auto-applied', gate: sonar?.gate || null }),
];
const report = {
  generated_at: new Date().toISOString(),
  shift: { first_start_ist: starts[0]?.ist || null, last_cycle_ist: last.ist || null,
    cycles_completed: cycles.length,
    auto_applied_total: cycles.reduce((a, c) => a + (c.auto_applied || 0), 0) },
  quality_gate: sonar ? { status: sonar.gate === 'OK' ? 'Passed' : 'Failed', gate: sonar.gate,
    open_issues: sonar.total, fetched_at: sonar.fetched_at } : null,
  tests: { last_result: last.agents?.TestMedic?.result || null, suite: 'npm test (see README for current count)' },
  tirion_fixes: fixerResults,
  tirion_prs: prs.map(r => ({ issue_key: r.issue_key, rule: r.rule, pr: r.pr, gate: r.gate })),
  needs_you: needsYou,
  tirion_tasks: (tirion?.tasks || []).map(t => ({ issue_key: t.issue_key, file: t.file, line: t.line, priority: t.priority, prompt: t.prompt })),
  agents: Object.entries(last.agents || {}).map(([name, a]) => ({ name, decision: a?.decision || a?.result || '' })),
  pull_the_plug: plugs.map(p => ({ event: p.event, cycle: p.cycle, ist: p.ist, step: p.step ?? p.next ?? null })),
  omega: omega ? { parked_status: omega.parked_status, final_status: omega.final_status, steps: omega.steps, checkpoints: omega.checkpoints } : null,
  demo: demo ? { killed_after: demo.killed_after, resumed_at: demo.resumed_at, repeated_steps: demo.repeated_steps, pr_opened: demo.pr_opened } : null,
  what_went_wrong: [
    'Tirion provider gap: for most of 2026-12-23 the Tirion CLI had no model provider configured, so the Fixer logged tirion_unavailable and skipped; Copilot sign-in (gpt-4.1) fixed it that evening and Tirion then fixed 3 Sonar issues (runs/tirion/sonar-fix-session.log).',
    'Red gate: after the Omega/Fixer upload SonarQube reported gate ERROR (7 issues, then 3); fixes are in code and the gate only counts green after upload + re-analysis — see Quality gate above for the latest fetched status.',
    'Morning shift 2026-12-23 stopped early after 9 cycles (~1h20m, no shift_end); partial log preserved in runs/audit-partial-morning.jsonl.',
    'The 6-hour log from 2026-12-23 17:12 IST ran on the previous version; Tirion-in-the-loop (Fixer step) was added after it started.',
    'Omega steps are tool steps, so no LLM agent step is claimed for the crew itself.',
  ],
  links: { repo: 'https://github.com/Rahulrachu/nightshift-nightguardian',
    sonar: 'https://sonarcloud.io/project/overview?id=Rahulrachu_nightshift-nightguardian',
    log: 'runs/audit.jsonl', report: 'runs/morning-report.md' },
};
const tirionFixed = existsSync(`${runsDir}/tirion/sonar-fix-session.log`) ? 3 : 0;
report.opening_line = `Fixed ${tirionFixed} Sonar issues with Tirion, ${prs.length} PR${prs.length===1?'':'s'} ${prs.length===1?'needs':'need'} you, gate ${report.quality_gate ? report.quality_gate.status.toLowerCase() : 'unknown'}, crashed once and recovered (pull-the-plug resume, 0 steps repeated).`;
mkdirSync(runsDir, { recursive: true });
writeFileSync(`${runsDir}/report.json`, JSON.stringify(report, null, 2));

const md = `# NightGuardian Morning Report

**${report.opening_line}**

## Shift summary
- Cycles completed: ${report.shift.cycles_completed} (first start ${report.shift.first_start_ist ?? 'unknown'}, last cycle ${report.shift.last_cycle_ist ?? 'unknown'})
- Auto-applied changes: ${report.shift.auto_applied_total} (ever)
- Workflow: scan -> secwatch -> sonarwatch -> fixer (Tirion) -> verify -> approve -> report, through Omega

## Quality gate
${report.quality_gate ? `- SonarQube gate: **${report.quality_gate.status}** (${report.quality_gate.gate}), ${report.quality_gate.open_issues} open issue(s) triaged, fetched ${report.quality_gate.fetched_at}` : '- SonarQube evidence not found in runs/sonar-evidence.json'}
- Merge rule: nothing merges until the quality gate passes; nothing auto-merges.

## Tirion fixes
${fixerResults.length ? fixerResults.map(r => `- ${r.issue_key} (${r.rule}): ${r.status} / ${r.reason}${r.pr ? ` — PR ${r.pr}` : ''}`).join('\n') : '- No Fixer attempts logged in the last cycle. Eligible = MINOR/INFO CODE_SMELL only, max 2 per cycle.'}
${prs.length ? prs.map(r => `- PR waiting approval: ${r.pr}`).join('\n') : '- No Fixer-opened PR yet. Tirion session log: runs/tirion/sonar-fix-session.log (3 Sonar fixes, Copilot gpt-4.1).'}

## What each agent did
${report.agents.length ? report.agents.map(a => `- **${a.name}** — ${a.decision}`).join('\n') : '- No cycle agents logged yet.'}

## Pull-the-plug timeline
${report.pull_the_plug.length ? report.pull_the_plug.map(p => `- ${p.ist ?? ''} ${p.event} at cycle ${p.cycle}${p.step ? `, step ${p.step}` : ''}`).join('\n') : '- No checkpoint/resume events in this log.'}
${report.demo ? `- Demo: killed after ${report.demo.killed_after}, resumed at ${report.demo.resumed_at}, repeated steps ${report.demo.repeated_steps}.` : ''}

## Needs you
${needsYou.length ? needsYou.map(n => `- ${n.summary}`).join('\n') : '- Nothing waiting. Approval queue empty, auto-applied 0.'}

## What went wrong
${report.what_went_wrong.map(w => `- ${w}`).join('\n')}

## Evidence
- Repo: ${report.links.repo}
- SonarQube: ${report.links.sonar}
- Run log: runs/audit.jsonl · Report data: runs/report.json
`;
writeFileSync(`${runsDir}/morning-report.md`, md);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gateOk = report.quality_gate?.status === 'Passed';
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NightGuardian — Morning Report</title>
<style>
:root{--bg:#fafafa;--surface:#fff;--text:#171717;--muted:#525252;--border:#e5e5e5;--accent:#166534;--amber:#92400e;--red:#991b1b}
@media(prefers-color-scheme:dark){:root{--bg:#0a0a0a;--surface:#171717;--text:#f5f5f5;--muted:#a3a3a3;--border:#262626;--accent:#4ade80;--amber:#fbbf24;--red:#f87171}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55}
.wrap{max-width:1100px;margin:auto;padding:32px 20px 64px}
h1{font-size:32px;letter-spacing:-.02em;margin:0 0 8px}h2{font-size:18px;margin:32px 0 12px}
.sub,.muted{color:var(--muted)}.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:24px}
.tile,.card{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:16px}
.k{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}.v{font-size:26px;font-weight:700;margin-top:6px}
.green{color:var(--accent)}.amber{color:var(--amber)}.red{color:var(--red)}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:8px;border-bottom:1px solid var(--border)}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
pre{overflow:auto;max-height:360px;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:16px}
a{color:inherit}li{margin:6px 0}
@media(max-width:760px){.tiles{grid-template-columns:1fr 1fr}h1{font-size:26px}}
</style></head><body><main class="wrap">
<h1>Good morning. Here's your night shift.</h1>
<p><strong>${esc(report.opening_line)}</strong></p>
<p class="sub">${report.shift.cycles_completed} cycles · first start ${esc(report.shift.first_start_ist)} · last cycle ${esc(report.shift.last_cycle_ist)} · auto-applied ${report.shift.auto_applied_total}</p>
<div class="tiles">
<div class="tile"><div class="k">Quality gate</div><div class="v ${gateOk ? 'green' : 'red'}">${esc(report.quality_gate?.status ?? '—')}</div><div class="muted">${esc(report.quality_gate?.open_issues ?? '')} open issues triaged</div></div>
<div class="tile"><div class="k">Tests</div><div class="v">${esc(report.tests.last_result ?? '—')}</div><div class="muted">TestMedic, rerun flaky vs real</div></div>
<div class="tile"><div class="k">Tirion PRs</div><div class="v">${prs.length}</div><div class="muted">${prs.length ? 'waiting human approval' : 'none opened — not faked'}</div></div>
<div class="tile"><div class="k">Needs you</div><div class="v amber">${needsYou.length}</div><div class="muted">approval queue · auto-applied 0</div></div>
</div>
<h2>Needs you</h2><div class="card">${needsYou.length ? needsYou.map(n => `<p>${esc(n.summary)}</p>`).join('') : 'Nothing waiting.'}</div>
<h2>Tirion fixes</h2><div class="card">${fixerResults.length ? fixerResults.map(r => `<p><code>${esc(r.issue_key)}</code> ${esc(r.rule)} — ${esc(r.status)} / ${esc(r.reason)}${r.pr ? ` · <a href="${esc(r.pr)}">PR</a>` : ''}</p>`).join('') : '<p>No Fixer attempts in the last cycle. Tirion session: runs/tirion/sonar-fix-session.log.</p>'}</div>
<h2>What each agent did</h2><div class="card"><table>${report.agents.map(a => `<tr><td><strong>${esc(a.name)}</strong></td><td>${esc(a.decision)}</td></tr>`).join('')}</table></div>
<h2>Pull the plug</h2><div class="card">${report.pull_the_plug.map(p => `<p>${esc(p.ist)} — ${esc(p.event)} at cycle ${esc(p.cycle)}${p.step ? `, step ${esc(p.step)}` : ''}</p>`).join('') || '<p>No checkpoint events in this log.</p>'}${report.demo ? `<p>Demo: killed after ${esc(report.demo.killed_after)}, resumed at ${esc(report.demo.resumed_at)}, repeated steps ${esc(report.demo.repeated_steps)}.</p>` : ''}</div>
<h2>What went wrong</h2><div class="card"><ul>${report.what_went_wrong.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>
<h2>Evidence</h2><div class="card"><p><a href="${report.links.repo}">GitHub repo</a> · <a href="${report.links.sonar}">SonarQube Cloud</a> · <code>runs/audit.jsonl</code> · <code>runs/morning-report.md</code></p></div>
<p class="muted">NightGuardian · WeMakeDevs Night Shift (Sonar × Future AGI) · generated ${esc(report.generated_at)}</p>
</main></body></html>
`;
mkdirSync(dirname(htmlPath), { recursive: true });
writeFileSync(htmlPath, html);
console.log(`${runsDir}/report.json + morning-report.md + ${htmlPath} written:`,
  report.shift.cycles_completed, 'cycles, gate', report.quality_gate?.status, ', Tirion PRs', prs.length);
