// SonarWatch standalone: read SonarQube Cloud, triage, write Tirion packet.
import { writeFileSync } from 'node:fs';
import { fetchSonar, triageSonarIssues, tirionHandoff, gateVerdict } from '../src/sonar.mjs';

const sonar = await fetchSonar();
console.log(gateVerdict(sonar).decision);
if (sonar.ok) {
  const triaged = triageSonarIssues(sonar.issues);
  for (const i of triaged) console.log(`[priority ${i.priority}] ${i.rule} ${i.file}${i.line ? ':' + i.line : ''} - ${i.message}`);
  writeFileSync('runs/tirion-handoff.json', JSON.stringify(tirionHandoff(triaged, { gate: sonar.gate }), null, 2));
  writeFileSync('runs/sonar-evidence.json', JSON.stringify({ fetched_at: sonar.fetched_at, gate: sonar.gate, total: sonar.total, triaged }, null, 2));
  console.log('Wrote runs/tirion-handoff.json + runs/sonar-evidence.json');
}
