import {readdirSync,readFileSync,statSync} from 'node:fs'; import {join} from 'node:path';
import {entropy} from './reasoning.mjs';
// The 4-agent night crew and each agent's single job.
export const CREW=[{name:'TestMedic',job:'classify test failures flaky vs real, with failing names'},{name:'SecWatch',job:'scan secrets and unsafe patterns, redacted, with line numbers'},{name:'DocSmith',job:'measure documented-export coverage by name'},{name:'Reporter',job:'morning report, Sonar triage, human approval queue'}];
// SecWatch pattern set. Findings carry kind + line only; the matched secret
// itself is never stored, logged or reported (redacted by construction).
const PATTERNS=[
  [/AKIA[0-9A-Z]{16}/,'aws-key'],
  [/ghp_[A-Za-z0-9]{20,}/,'github-token'],
  [/github_pat_[A-Za-z0-9_]{20,}/,'github-token'],
  [new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE'+' KEY-----'),'private-key'],
  [/sk_live_[A-Za-z0-9]{16,}/,'stripe-live-key'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/,'slack-token'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,'jwt'],
  [/(api[_-]?key|password|secret|token)\s*[:=]\s*['"][^'"]{8,}['"]/i,'hardcoded-secret'],
  [/\beval\s*\(/,'eval'],
  [/new Function\s*\(/,'eval'],
  [/shell\s*:\s*true/,'shell-true'],
  [/\.innerHTML\s*=/,'innerhtml'],
  [/Math\.random\s*\(\s*\)/,'weak-random'],
];
// Scan text for secrets/unsafe patterns; findings are always redacted and
// carry the 1-based line number so a human can find them without the secret.
export function scanText(text){
  const findings=[];
  text.split('\n').forEach((line,idx)=>{
    for(const [re,kind] of PATTERNS) if(re.test(line)) findings.push({kind,line:idx+1,redacted:true});
    // High-entropy quoted strings: heuristic catch for unnamed secrets.
    if(/integrity|sha512-/.test(line)) return; for(const m of line.matchAll(/['"]([A-Za-z0-9+/=_-]{32,})['"]/g)){
      if(entropy(m[1])>4.5 && !findings.some(f=>f.line===idx+1))
        findings.push({kind:'high-entropy-string',line:idx+1,redacted:true});
    }
  });
  return findings;
}
// Recursively scan a directory, skipping node_modules/runs/.git/docs/tests.
export function scanDir(dir){let files=0,findings=[];const walk=d=>{for(const e of readdirSync(d)){if(e==='node_modules'||e==='runs'||e==='.git'||e==='docs'||e==='tests'||e==='package-lock.json')continue;const p=join(d,e);if(statSync(p).isDirectory())walk(p);else if(/\.(mjs|js|ts|json|md)$/.test(e)){files++;findings.push(...scanText(readFileSync(p,'utf8')).map(f=>({...f,file:p})));}}};walk(dir);return{files,findings};}
// Count scannable source files (DocSmith coverage denominator).
export function undocumented(dir){return scanDir(dir).files;}
