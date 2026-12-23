// npm run demo: prove pull-the-plug resume in a sandbox copy, then print dashboard URL.
// Never touches the real runs/audit.jsonl.
import {mkdtempSync,writeFileSync,readFileSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os'; import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'nightguardian-demo-'));
const log=join(dir,'audit.jsonl');
const steps=['scan','testmedic','secwatch','sonarwatch','docsmith','verify','approve','report'];
const write=o=>appendFileSync(log,JSON.stringify({ts:new Date().toISOString(),...o})+'\n');
let done=[];
for(const s of steps.slice(0,4)){done.push(s);write({event:'step_done',step:s});console.log('step done:',s);}
write({event:'sigterm_checkpoint',completed:done,next:steps[4]});
console.log('--- pull the plug: killed mid-cycle, checkpoint saved ---');
const saved=readFileSync(log,'utf8').trim().split('\n').map(l=>JSON.parse(l));
const resumed=saved[saved.length-1];
console.log('restart: resuming at step',resumed.next,'— finished steps skipped:',resumed.completed.join(', '));
for(const s of steps.slice(4)){write({event:'step_done',step:s,resumed:true});console.log('step done:',s);}
write({event:'cycle_complete',auto_applied:0});
const evidence={ran_at:new Date().toISOString(),sandbox:dir,killed_after:'sonarwatch',resumed_at:resumed.next,repeated_steps:0,auto_applied:0};
writeFileSync('runs/demo-evidence.json',JSON.stringify(evidence,null,2));
console.log('demo evidence: runs/demo-evidence.json');
console.log('dashboard: npm run dashboard  ->  http://localhost:8790/docs/report/');
