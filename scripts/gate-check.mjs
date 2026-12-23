// Quality-gate enforcement: exit 1 unless SonarQube gate is OK.
// Used by CI (.github/workflows/sonar.yml) so nothing merges on a red gate.
// Only allowlisted gate values and numeric counts are logged (no log injection
// from API-controlled strings).
import { fetchSonar } from '../src/sonar.mjs';
const sonar = await fetchSonar();
const gate = sonar.gate === 'OK' ? 'OK' : sonar.gate === 'ERROR' ? 'ERROR' : sonar.gate === 'WARN' ? 'WARN' : sonar.gate === 'NONE' ? 'NONE' : 'UNKNOWN';
const total = Number.isFinite(Number(sonar.total)) ? Number(sonar.total) : 0;
console.log(`SonarQube gate: ${gate} - ${total} open issue(s)`);
if (!sonar.ok || gate !== 'OK') { console.error('QUALITY GATE FAILED - merge blocked'); process.exit(1); }
console.log('QUALITY GATE PASSED');
