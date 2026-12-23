import {appendFileSync,mkdirSync,existsSync,writeFileSync} from 'node:fs';
import {scanDir,CREW} from './agents.mjs';
const hours=parseFloat((process.argv.find(a=>a.startsWith('--hours'))?.split('=')[1])||process.argv[process.argv.indexOf('--hours')+1]||'6.5');
const intervalMs=parseInt(process.env.CYCLE_MS||'600000'); // 10 min cycles
mkdirSync('runs',{recursive:true});
const start=new Date(), end=new Date(start.getTime()+hours*3600e3);
const log=o=>appendFileSync('runs/audit.jsonl',JSON.stringify({ts:new Date().toISOString(),ist:new Date().toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}),...o})+'\n');
log({event:'shift_start',crew:CREW.map(c=>c.name),planned_hours:hours,planned_end:end.toISOString(),pid:process.pid});
let cycle=0;
const tick=()=>{cycle++;const s=scanDir('.');log({event:'cycle',cycle,files_scanned:s.files,findings:s.findings.length,approval_queue:s.findings,auto_applied:0});
 writeFileSync('runs/morning-report.md',`# NightGuardian Morning Report\n\nStarted: ${start.toISOString()} (${start.toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST)\nPlanned end: ${end.toISOString()}\nCycles so far: ${cycle}\nFiles scanned last cycle: ${s.files}\nFindings (human approval, none auto-applied): ${s.findings.length}\n\n## Crew\n${CREW.map(c=>`- **${c.name}** — ${c.job}`).join('\n')}\n\n## Pull-the-plug\nKill switch: create runs/STOP or SIGTERM; checkpoint in runs/audit.jsonl resumes cycle count.\n`);
 if(existsSync('runs/STOP')||Date.now()>=end.getTime()){log({event:'shift_end',cycles:cycle,reason:existsSync('runs/STOP')?'stop_file':'planned_end'});process.exit(0);}};
tick(); setInterval(tick,intervalMs);
process.on('SIGTERM',()=>{log({event:'sigterm_checkpoint',cycle});process.exit(0);});
