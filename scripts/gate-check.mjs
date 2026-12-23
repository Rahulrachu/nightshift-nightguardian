// Quality-gate enforcement: exit 1 unless SonarQube gate is OK.
// Used by CI (.github/workflows/sonar.yml) so nothing merges on a red gate.
import { fetchSonar, gateVerdict } from '../src/sonar.mjs';
const sonar = await fetchSonar();
const verdict = gateVerdict(sonar);
console.log(`SonarQube gate: ${sonar.gate ?? 'UNKNOWN'} - ${verdict.decision}`);
if (!sonar.ok || sonar.gate !== 'OK') { console.error('QUALITY GATE FAILED - merge blocked'); process.exit(1); }
console.log('QUALITY GATE PASSED');
