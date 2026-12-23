// Pull the plug: write runs/STOP with a timestamp. The shift checkpoints to
// runs/audit.jsonl and exits; delete runs/STOP and restart to resume cycle
// numbering from the checkpoint instead of restarting from zero.
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('runs', { recursive: true });
writeFileSync('runs/STOP', `stop requested ${new Date().toISOString()}\n`);
console.log('STOP written - shift checkpoints and exits; delete runs/STOP to resume');
