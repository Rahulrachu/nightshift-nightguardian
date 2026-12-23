// SonarWatch standalone: read SonarQube Cloud, triage, write Tirion packet.
// Console output uses only allowlisted/numeric fields; full issue text goes
// to the evidence JSON files, never raw into logs (no log injection).
import { writeFileSync } from 'node:fs';
import { fetchSonar, triageSonarIssues, tirionHandoff } from '../src/sonar.mjs';

const cleanToken = (value, fallback) => {
  const allowed = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:/-';
  let out = '';
  for (const c of String(value ?? '')) {
    if (!allowed.includes(c)) return fallback;
    out += c;
  }
  return out || fallback;
};
const sonar = await fetchSonar();
const gate = sonar.gate === 'OK' ? 'OK' : sonar.gate === 'ERROR' ? 'ERROR' : sonar.gate === 'WARN' ? 'WARN' : sonar.gate === 'NONE' ? 'NONE' : 'UNKNOWN';
console.log(`SonarQube gate: ${gate} - ${Number(sonar.total) || 0} open issue(s) triaged for human approval`);
if (sonar.ok) {
  const triaged = triageSonarIssues(sonar.issues);
  for (const i of triaged) {
    const line = Number.isFinite(Number(i.line)) && i.line !== null ? `:${Number(i.line)}` : '';
    console.log(`[priority ${Number(i.priority) || 0}] ${cleanToken(i.rule, 'unknown-rule')} ${cleanToken(i.file, 'unknown-file')}${line}`);
  }
  writeFileSync('runs/tirion-handoff.json', JSON.stringify(tirionHandoff(triaged, { gate: sonar.gate }), null, 2));
  writeFileSync('runs/sonar-evidence.json', JSON.stringify({ fetched_at: sonar.fetched_at, gate: sonar.gate, total: sonar.total, triaged }, null, 2));
  console.log('Wrote runs/tirion-handoff.json + runs/sonar-evidence.json');
}
