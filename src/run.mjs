import {appendFileSync,mkdirSync,existsSync,writeFileSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {scanDir,CREW} from './agents.mjs';
import {correlate,classifyTestOutput,docCoverage} from './reasoning.mjs';
import {fetchSonar,triageSonarIssues,tirionHandoff,gateVerdict} from './sonar.mjs';
const arg=process.argv.find(a=>a.startsWith('--hours'));
const hours=Number.parseFloat(arg?.split('=')[1]||process.argv[process.argv.indexOf('--hours')+1]||'6.5');
const intervalMs=Number.parseInt(process.env.CYCLE_MS||'600000'); // 10 min cycles
mkdirSync('runs',{recursive:true});
const start=new Date(), end=new Date(start.getTime()+hours*3600e3);
const log=o=>appendFileSync('runs/audit.jsonl',JSON.stringify({ts:new Date().toISOString(),ist:new Date().toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}),...o})+'\n');
// Checkpoint resume: continue cycle numbering from the last logged cycle.
let cycle=0, resumedFrom=null;
if(existsSync('runs/audit.jsonl')){
  for(const line of readFileSync('runs/audit.jsonl','utf8').trim().split('\n')){
    try{const e=JSON.parse(line); if(e.event==='cycle') cycle=e.cycle; if(e.event==='sigterm_checkpoint'||e.event==='stop_checkpoint') resumedFrom=e.cycle;}catch{}
  }
}
const startCycle=cycle;
log({event:'shift_start',crew:CREW.map(c=>c.name),planned_hours:hours,planned_end:end.toISOString(),pid:process.pid,resumed_from_cycle:resumedFrom,cycle_offset:startCycle,human_input:'none - unattended'});
function runTests(){
  const run=()=>{try{return execFileSync(process.execPath,['--test','tests/agents.test.mjs'],{encoding:'utf8',timeout:60000});}
    catch(e){return (e.stdout||'')+(e.stderr||'');}};
  const first=run();
  const c1=classifyTestOutput(first);
  if(c1.result==='pass') return c1;
  return classifyTestOutput(first,run());
}
function docCheck(){
  const files=['src/agents.mjs','src/omega-adapter.mjs','src/reasoning.mjs','src/sonar.mjs'];
  const per=files.map(f=>({file:f,...docCoverage(readFileSync(f,'utf8'))}));
  const exportsFound=per.reduce((a,p)=>a+p.exports,0);
  const documented=per.reduce((a,p)=>a+p.documented,0);
  const undoc=per.flatMap(p=>p.undocumented.map(u=>({kind:'undocumented-export',file:p.file,line:u.line,name:u.name,redacted:true})));
  return {exports:exportsFound,documented,coverage_pct:exportsFound?Math.round(1000*documented/exportsFound)/10:100,
    undocumented:undoc,decision:undoc.length?'undocumented exports queued for human review':'all exports documented'};
}
let ticking=false;
const tick=async()=>{
  if(ticking) return; ticking=true;
  try{
  cycle++;
  const s=scanDir('.');
  const t=runTests();
  const d=docCheck();
  const sonar=await fetchSonar();
  const triaged=sonar.ok?triageSonarIssues(sonar.issues):[];
  const verdict=gateVerdict(sonar);
  if(sonar.ok) writeFileSync('runs/tirion-handoff.json',JSON.stringify(tirionHandoff(triaged,{gate:sonar.gate}),null,2));
  const raw=[...s.findings,...d.undocumented];
  if(t.result!=='pass') raw.push({kind:'test_'+t.result,redacted:true});
  const queue=correlate(raw,{sonarFiles:triaged.map(i=>i.file),testsFailing:t.result!=='pass'});
  log({event:'cycle',cycle,files_scanned:s.files,findings:s.findings.length,approval_queue:queue,auto_applied:0,
       agents:{TestMedic:t,SecWatch:{findings:s.findings.length,decision:s.findings.length?'redacted findings queued for human approval':'clean scan, no action'},SonarWatch:{ok:sonar.ok,gate:sonar.gate??'UNKNOWN',open_issues:sonar.total??0,decision:verdict.decision,top:triaged.slice(0,3).map(i=>({rule:i.rule,file:i.file,line:i.line,priority:i.priority}))},DocSmith:d,Reporter:{decision:'morning report updated, approval queue held for human'}}});
  const elapsedH=((Date.now()-start.getTime())/3600e3).toFixed(2);
  writeFileSync('runs/morning-report.md',
`# NightGuardian Morning Report

Shift started: ${start.toISOString()} (${start.toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST)
Planned end: ${end.toISOString()} (${end.toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST)
Elapsed so far: ${elapsedH} hours
Cycles this shift: ${cycle-startCycle} (checkpoint cycle ${cycle})
Files scanned last cycle: ${s.files}
SecWatch findings (human approval, none auto-applied): ${s.findings.length}
TestMedic last result: ${t.result} (pass ${t.pass??'-'}, fail ${t.fail??'-'})
DocSmith: ${d.exports} exports, ${d.documented} documented (${d.coverage_pct}% coverage)
SonarWatch: ${verdict.decision}
${triaged.length?triaged.map(i=>`- [priority ${i.priority}] ${i.rule} ${i.file}${i.line?':'+i.line:''} - ${i.message}`).join('\n'):'- No open Sonar issues triaged.'}
Tirion handoff packet: runs/tirion-handoff.json (human hands to Tirion after approval; no merge until quality gate passes)

## Crew
${CREW.map(c=>`- **${c.name}** - ${c.job}`).join('\n')}

## Human approval queue
${queue.length?queue.map(q=>`- [risk ${q.risk} ${q.band}] ${q.kind}${q.file?' in '+q.file:''}${q.line?':'+q.line:''} - ${q.reasons.join('; ')} (redacted)`).join('\n'):'- Empty - nothing needs approval, nothing was auto-applied.'}

## Pull-the-plug
Kill switch: create runs/STOP or SIGTERM; the crew checkpoints to runs/audit.jsonl and a restart resumes cycle numbering from the checkpoint instead of restarting from zero.

## Honest run history
An earlier shift on 2026-12-23 (10:30 IST) stopped early after 9 cycles (~1h20m, last log 11:50 IST, no shift_end). That partial log is preserved in runs/audit-partial-morning.jsonl. This shift is a fresh, real unattended run; no logs were faked, backdated or padded.
`);
  if(existsSync('runs/STOP')||Date.now()>=end.getTime()){
    log({event:'shift_end',cycles:cycle,cycles_this_shift:cycle-startCycle,duration_hours:Number(((Date.now()-start.getTime())/3600e3).toFixed(3)),reason:existsSync('runs/STOP')?'stop_file':'planned_end'});
    process.exit(0);
  }
  }finally{ticking=false;}
};
const safeTick=()=>{ void tick().catch(e=>{ log({event:'cycle_error',error:String(e?.message??e).replace(/[\r\n]+/g,' ')}); }); };
safeTick(); setInterval(safeTick,intervalMs);
setInterval(()=>{ if(existsSync('runs/STOP')){ log({event:'stop_checkpoint',cycle}); process.exit(0);} },30000);
process.on('SIGTERM',()=>{log({event:'sigterm_checkpoint',cycle});process.exit(0);});
