// SonarQube Cloud integration: the crew *reads* Sonar results every cycle,
// triages them with explained priority scores, and prepares a Tirion handoff
// packet. Nothing is auto-fixed and nothing merges: a human approves, Tirion
// (Sonar's coding agent) would apply the change, and the quality gate must
// pass again before merge. We do not claim a Tirion session happened; the
// packet is the verified artifact, ready to hand to Tirion.

// Public SonarQube Cloud project for this repo (read API needs no token).
export const SONAR_PROJECT = 'Rahulrachu_nightshift-nightguardian';
// SonarQube Cloud organization that owns the project.
export const SONAR_ORG = 'rahulrachu';
const HOST = 'https://sonarcloud.io';

const SEVERITY_RISK = { BLOCKER: 95, CRITICAL: 85, MAJOR: 60, MINOR: 35, INFO: 15 };
const TYPE_BONUS = { VULNERABILITY: 10, BUG: 8, CODE_SMELL: 0, SECURITY_HOTSPOT: 6 };

// Fetch open issues + quality-gate status from the public SonarQube Cloud API.
// fetchImpl is injectable for tests; failures return {ok:false,error} so a
// network blip never kills the night shift.
export async function fetchSonar({ fetchImpl = fetch, projectKey = SONAR_PROJECT, org = SONAR_ORG } = {}) {
  try {
    const issuesUrl = `${HOST}/api/issues/search?organization=${org}&componentKeys=${projectKey}&statuses=OPEN,CONFIRMED&ps=100`;
    const gateUrl = `${HOST}/api/qualitygates/project_status?projectKey=${projectKey}`;
    const [issuesRes, gateRes] = await Promise.all([fetchImpl(issuesUrl), fetchImpl(gateUrl)]);
    if (!issuesRes.ok) return { ok: false, error: `issues HTTP ${issuesRes.status}` };
    const issuesJson = await issuesRes.json();
    const gateJson = gateRes.ok ? await gateRes.json() : null;
    return {
      ok: true,
      fetched_at: new Date().toISOString(),
      project: projectKey,
      gate: gateJson?.projectStatus?.status ?? 'UNKNOWN',
      total: issuesJson.total ?? (issuesJson.issues ?? []).length,
      issues: (issuesJson.issues ?? []).map(i => ({
        key: i.key, rule: i.rule, severity: i.severity, type: i.type,
        file: (i.component ?? '').replace(`${projectKey}:`, ''),
        line: i.line ?? null, message: i.message, effort: i.effort ?? null,
      })),
    };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

// Triage Sonar issues: explained priority score per issue, highest first.
// Effort discounts priority slightly (quick wins surface, huge refactors wait).
export function triageSonarIssues(issues) {
  return issues.map(i => {
    const reasons = [];
    let score = SEVERITY_RISK[i.severity] ?? 30;
    reasons.push(`severity ${i.severity} base ${score}`);
    const bonus = TYPE_BONUS[i.type] ?? 0;
    if (bonus) { score += bonus; reasons.push(`+${bonus} type ${i.type}`); }
    const effortMin = parseEffort(i.effort);
    if (effortMin !== null && effortMin <= 10) { score += 5; reasons.push('+5 quick fix (<=10min)'); }
    if (effortMin !== null && effortMin >= 120) { score -= 10; reasons.push('-10 large effort (>=2h)'); }
    score = Math.max(0, Math.min(100, score));
    return { ...i, priority: score, reasons, action: 'queue-for-human-approval', auto_applied: false };
  }).sort((a, b) => b.priority - a.priority);
}

// Parse Sonar effort strings like "5min", "1h30min", "2h" into minutes.
export function parseEffort(effort) {
  if (!effort) return null;
  // Linear scan (no regex): read a number, then its unit, left to right.
  const text = String(effort);
  let total = 0, found = false, i = 0;
  while (i < text.length) {
    if (text[i] < '0' || text[i] > '9') { i++; continue; }
    let value = 0;
    while (i < text.length && text[i] >= '0' && text[i] <= '9') { value = value * 10 + (text.charCodeAt(i) - 48); i++; }
    if (text.startsWith('min', i)) { total += value; found = true; i += 3; }
    else if (text[i] === 'h') { total += value * 60; found = true; i++; }
  }
  return found ? total : null;
}

// Build the Tirion handoff packet: one precise fix task per approved issue,
// with the merge rule stated. This is what a human hands to Tirion in the
// morning; the crew itself never edits code.
export function tirionHandoff(triaged, { gate = 'UNKNOWN' } = {}) {
  return {
    generated_at: new Date().toISOString(),
    target: 'Tirion (Sonar coding agent) - human hands this packet over after approval',
    merge_rule: 'No change merges until SonarQube quality gate passes on the new analysis.',
    gate_at_generation: gate,
    tasks: triaged.map(i => ({
      issue_key: i.key, rule: i.rule, file: i.file, line: i.line,
      priority: i.priority,
      prompt: `Fix SonarQube issue ${i.rule} in ${i.file}${i.line ? ` line ${i.line}` : ''}: "${i.message}". Make the smallest safe change, keep tests green, do not weaken the quality gate.`,
      verify: 'Re-run SonarQube analysis; quality gate must pass before merge.',
    })),
  };
}

// Gate verdict the Reporter puts in the morning report.
export function gateVerdict(sonar) {
  if (!sonar?.ok) return { status: 'unreachable', decision: `SonarQube API unreachable (${sonar?.error ?? 'unknown'}) - queued for human check, crew continued` };
  if (sonar.gate === 'OK') return { status: 'passed', decision: `quality gate PASSED, ${sonar.total} open issue(s) triaged for human approval` };
  return { status: 'failed', decision: `quality gate ${sonar.gate}, ${sonar.total} open issue(s) - merge blocked until gate passes` };
}
