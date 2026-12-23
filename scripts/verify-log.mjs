// Audit-log integrity verifier: monotonic timestamps, sequential cycles,
// auto_applied always 0, no secret-shaped strings. Exit 1 on any violation.
// The log path is validated to stay inside runs/ (no path traversal).
import { readFileSync } from 'node:fs';
import { resolve, relative, sep, basename } from 'node:path';
import { scanText } from '../src/agents.mjs';
const runsDir = resolve('runs');
const requested = process.argv[2] ?? 'runs/audit.jsonl';
const file = resolve(requested);
const rel = relative(runsDir, file);
// Only allow .jsonl files directly inside or under runs/, block traversal
if (
  !rel ||
  rel.startsWith('..' + sep) || rel === '..' || // prevents escaping runs/
  rel.startsWith(sep) || // no absolute paths
  /[\\/]{2,}/.test(rel) || // no double slash or backslash
  rel.includes('..') || // no explicit traversal inside path
  !basename(file).endsWith('.jsonl')
) {
  console.error('refusing log path outside runs/ or not a .jsonl file');
  process.exit(1);
}
const lines = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
const events = lines.map((l, i) => { try { return JSON.parse(l); } catch { console.error(`line ${i + 1}: invalid JSON`); process.exit(1); } });
let lastTs = 0, lastCycle = 0, cycles = 0, errors = 0;
for (const e of events) {
  const ts = Date.parse(e.ts);
  if (!(ts >= lastTs)) { console.error('non-monotonic timestamp in log'); errors++; }
  lastTs = ts;
  if (e.event === 'cycle') {
    cycles++;
    if (e.cycle !== lastCycle + 1 && lastCycle !== 0) { console.error(`cycle gap: ${Number(lastCycle)} -> ${Number(e.cycle)}`); errors++; }
    lastCycle = e.cycle;
    if (e.auto_applied !== 0) { console.error(`cycle ${Number(e.cycle)}: auto_applied is not 0`); errors++; }
  }
}
const leaks = scanText(lines.join('\n')).filter(f => ['aws-key','github-token','private-key','stripe-live-key'].includes(f.kind));
if (leaks.length) { console.error(`secret-shaped strings in log: ${leaks.length} finding(s), values redacted`); errors++; }
const isoOrNull = v => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const first = isoOrNull(events[0]?.ts), last = isoOrNull(events.at(-1)?.ts);
const hours = first && last ? ((Date.parse(last) - Date.parse(first)) / 3600e3).toFixed(2) : '0';
console.log(JSON.stringify({ file: 'runs/' + [...basename(file)].filter(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-'.includes(c)).join(''), events: events.length, cycles, first, last, span_hours: Number(hours), auto_applied_always_zero: !errors, errors }, null, 2));
process.exit(errors ? 1 : 0);
