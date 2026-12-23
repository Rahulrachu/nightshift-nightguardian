// Audit-log integrity verifier: monotonic timestamps, sequential cycles,
// auto_applied always 0, no secret-shaped strings. Exit 1 on any violation.
import { readFileSync } from 'node:fs';
import { scanText } from '../src/agents.mjs';
const file = process.argv[2] ?? 'runs/audit.jsonl';
const lines = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
const events = lines.map((l, i) => { try { return JSON.parse(l); } catch { console.error(`line ${i + 1}: invalid JSON`); process.exit(1); } });
let lastTs = 0, lastCycle = 0, cycles = 0, errors = 0;
for (const e of events) {
  const ts = Date.parse(e.ts);
  if (!(ts >= lastTs)) { console.error(`non-monotonic timestamp at ${e.ts}`); errors++; }
  lastTs = ts;
  if (e.event === 'cycle') {
    cycles++;
    if (e.cycle !== lastCycle + 1 && lastCycle !== 0) { console.error(`cycle gap: ${lastCycle} -> ${e.cycle}`); errors++; }
    lastCycle = e.cycle;
    if (e.auto_applied !== 0) { console.error(`cycle ${e.cycle}: auto_applied=${e.auto_applied}`); errors++; }
  }
}
const leaks = scanText(lines.join('\n')).filter(f => ['aws-key','github-token','private-key','stripe-live-key'].includes(f.kind));
if (leaks.length) { console.error(`secret-shaped strings in log: ${JSON.stringify(leaks)}`); errors++; }
const first = events[0]?.ts, last = events.at(-1)?.ts;
const hours = first && last ? ((Date.parse(last) - Date.parse(first)) / 3600e3).toFixed(2) : '0';
console.log(JSON.stringify({ file, events: events.length, cycles, first, last, span_hours: Number(hours), auto_applied_always_zero: !errors, errors }, null, 2));
process.exit(errors ? 1 : 0);
