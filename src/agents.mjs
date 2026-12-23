import {readdirSync,readFileSync,statSync} from 'node:fs'; import {join} from 'node:path';
export const CREW=[{name:'TestMedic',job:'classify test failures flaky vs real'},{name:'SecWatch',job:'scan secrets and unsafe patterns, redacted'},{name:'DocSmith',job:'find undocumented exports'},{name:'Reporter',job:'morning report, human approval queue'}];
const PATTERNS=[[/AKIA[0-9A-Z]{16}/,'aws-key'],[/ghp_[A-Za-z0-9]{20,}/,'github-token'],[/(api[_-]?key|password|secret)\s*[:=]\s*['"][^'"]{8,}['"]/i,'hardcoded-secret'],[/\beval\s*\(/,'eval'],[/shell\s*:\s*true/,'shell-true']];
export function scanText(text){const f=[];for(const [re,k] of PATTERNS) if(re.test(text)) f.push({kind:k,redacted:true});return f;}
export function scanDir(dir){let files=0,findings=[];const walk=d=>{for(const e of readdirSync(d)){if(e==='node_modules'||e==='runs'||e==='.git'||e==='docs'||e==='tests')continue;const p=join(d,e);if(statSync(p).isDirectory())walk(p);else if(/\.(mjs|js|ts|json|md)$/.test(e)){files++;findings.push(...scanText(readFileSync(p,'utf8')).map(f=>({...f,file:p})));}}};walk(dir);return{files,findings};}
export function undocumented(dir){return scanDir(dir).files;}
