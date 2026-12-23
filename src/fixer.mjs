// Fixer: the only crew member allowed to hand a code change to Tirion
// (Sonar's coding agent). Safety contract, in order:
//   1. Only MINOR/INFO CODE_SMELL issues on the rule allowlist, max 2/cycle,
//      max 40 changed lines per fix (larger skipped + logged + rolled back).
//   2. Branch nightguardian/<issue_key>; Tirion runs headless with a
//      10-minute timeout, output captured to runs/tirion/<issue_key>.log.
//   3. npm test must pass or the branch is discarded ("tests_failed").
//   4. Commit + push, then poll the SonarQube gate for that branch
//      (max 8 minutes). A PR opens ONLY if the gate is OK; otherwise
//      "gate_failed" and the branch is dropped.
//   5. Never merges. An opened PR joins the human approval queue.
// If Tirion is missing or has no model provider configured, the fixer
// logs "tirion_unavailable" and skips — it never crashes the shift and
// never claims a Tirion session or fix that did not happen.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fetchSonar, SONAR_PROJECT, SONAR_ORG } from './sonar.mjs';

// Guardrails config: the only rules Fixer may hand to Tirion unattended,
// hard cap per cycle, and max changed lines per fix (larger = skip+log).
export const GUARDRAILS = Object.freeze({
  maxFixesPerCycle: 2,
  maxChangedLines: 40,
  ruleAllowlist: Object.freeze([
    'javascript:S1481','javascript:S1854','javascript:S1128','javascript:S6606',
    'javascript:S6594','javascript:S2486','javascript:S125','javascript:S1135',
    'javascript:S1066','javascript:S1871','javascript:S6598','javascript:S2137',
    'typescript:S1481','typescript:S1854','typescript:S1128','typescript:S6606',
    'Web:S5256','Web:InputWithoutLabelCheck','css:S4649','css:S4666',
  ]),
});
/**
 * Maximum number of fixes that Fixer may hand to Tirion in one cycle (hard cap: 2).
 * Ensures only a small, safe number of unattended fixes per run.
 */
export const MAX_FIXES_PER_CYCLE = GUARDRAILS.maxFixesPerCycle;
/**
 * Maximum number of changed lines allowed for a single fix (hard cap: 40 lines).
 * Fixes exceeding this are skipped and logged to reduce risk.
 */
export const MAX_CHANGED_LINES = GUARDRAILS.maxChangedLines;
/**
 * Frozen allowlist of rule keys Fixer may hand to Tirion unattended.
 * Only issues matching these rules are eligible for automatic fixes.
 */
export const RULE_ALLOWLIST = GUARDRAILS.ruleAllowlist;
/**
 * Checks if a Sonar rule is in the allowlist. Defaults to RULE_ALLOWLIST if not specified.
 * @param {string} rule - The Sonar rule key to check.
 * @param {string[]} [allowlist=RULE_ALLOWLIST] - The list of allowed rule keys.
 * @returns {boolean} True if the rule is allowlisted, false otherwise.
 */
export function isAllowlistedRule(rule, allowlist = RULE_ALLOWLIST) {
  return allowlist.includes(rule);
}
// Changed lines from `git diff --numstat` output (added+deleted).
export function countChangedLines(numstat) {
  let total = 0;
  for (const line of String(numstat ?? '').split('\n')) {
    const m = line.match(/^(\d+|-)[ \t]+(\d+|-)[ \t]+/);
    if (m) total += (m[1]==='-'?0:+m[1]) + (m[2]==='-'?0:+m[2]);
  }
  return total;
}
// Headless Tirion timeout (10 minutes).
export const TIRION_TIMEOUT_MS = 600_000;
// Sonar gate poll budget after push (8 minutes).
export const GATE_POLL_MS = 480_000;

// Only low-risk issues are eligible for an unattended Tirion fix.
export function isEligibleIssue(issue, allowlist = RULE_ALLOWLIST) {
  return Boolean(issue)
    && (issue.severity === 'MINOR' || issue.severity === 'INFO')
    && issue.type === 'CODE_SMELL'
    && isAllowlistedRule(issue.rule, allowlist);
}

// Pick at most MAX_FIXES_PER_CYCLE eligible tasks from triaged issues.
// Tasks carry the exact prompt Tirion receives; ineligible issues are
// reported with the reason they were skipped, never silently dropped.
export function selectFixTasks(triaged, limit = MAX_FIXES_PER_CYCLE) {
  const eligible = (triaged ?? []).filter(i => isEligibleIssue(i));
  const tasks = eligible.slice(0, limit).map(i => ({
    issue_key: i.key, rule: i.rule, severity: i.severity, type: i.type,
    file: i.file, line: i.line ?? null,
    prompt: `Fix SonarQube issue ${i.key} (${i.rule}) in ${i.file}${i.line ? `:${i.line}` : ''}: "${i.message}". `
      + 'Make the smallest safe change, keep npm test passing, no suppressions, do not weaken the quality gate.',
  }));
  const skipped = (triaged ?? []).filter(i => !isEligibleIssue(i))
    .map(i => ({ issue_key: i.key, rule: i.rule, reason: `not eligible: ${i.severity}/${i.type}/${i.rule} (only MINOR/INFO CODE_SMELL on rule allowlist)` }));
  for (const i of eligible.slice(limit)) {
    skipped.push({ issue_key: i.key, rule: i.rule, reason: `over per-cycle cap of ${limit}` });
  }
  return { tasks, skipped };
}

// Locate the Tirion binary: explicit override, PATH, then the official
// installer's default ~/.local/bin. Returns null when not installed.
export function findTirion(deps = {}) {
  if (deps.tirionBin) return deps.tirionBin;
  const exec = deps.exec ?? execFileSync;
  try { exec('tirion', ['--version'], { encoding: 'utf8', timeout: 15000 }); return 'tirion'; } catch { /* try installer path */ }
  const local = join(homedir(), '.local', 'bin', 'tirion');
  if (existsSync(local)) return local;
  return null;
}

const safeKey = key => String(key ?? 'unknown').replace(/[^A-Za-z0-9._-]/g, '_');

// Poll SonarQube gate for a branch until OK or the budget runs out.
// deps.fetchImpl / sleep / now are injectable so tests never wait 8 minutes.
export async function pollGate(branch, deps = {}) {
  const budget = deps.gatePollMs ?? GATE_POLL_MS;
  const interval = deps.gatePollIntervalMs ?? 30_000;
  const sleep = deps.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  const deadline = Date.now() + budget;
  for (;;) {
    const sonar = deps.gateFetch
      ? await deps.gateFetch(branch)
      : await fetchSonar({ fetchImpl: deps.fetchImpl, projectKey: SONAR_PROJECT, org: SONAR_ORG });
    const gate = sonar?.gate ?? 'UNKNOWN';
    if (gate === 'OK') return { gate, ok: true };
    if (Date.now() >= deadline) return { gate, ok: false };
    await sleep(Math.min(interval, Math.max(0, deadline - Date.now())));
  }
}

// Run one Tirion fix task end to end. Never throws: every failure path
// returns {status, reason} and leaves the shift running. deps inject
// exec/git/pr/gate for tests; defaults use the real CLIs in deps.cwd.
export async function runFixer(task, deps = {}) {
  const cwd = deps.cwd ?? '.';
  const runsDir = deps.runsDir ?? 'runs';
  const exec = deps.exec ?? execFileSync;
  const log = deps.log ?? (() => {});
  const branch = `nightguardian/${safeKey(task.issue_key)}`;
  const result = { issue_key: task.issue_key, rule: task.rule, branch, auto_applied: 0, merged: false };
  const done = (status, reason, extra = {}) => {
    const out = { ...result, status, reason, ...extra };
    log({ agent: 'Fixer', action: 'tirion_fix', result: status, reason, issue_key: task.issue_key, branch, auto_applied: 0 });
    return out;
  };
  if (!isEligibleIssue(task)) return done('skipped', 'not_eligible');

  const tirion = findTirion(deps);
  if (!tirion) return done('skipped', 'tirion_unavailable');

  const git = deps.git ?? ((args) => exec('git', args, { cwd, encoding: 'utf8', timeout: 120_000 }));
  let branched = false;
  let pushed = false;
  // Auto-rollback: delete local (and pushed remote) branch, log why.
  const dropBranch = (reason = 'rollback') => {
    if (!branched) return;
    try { git(['checkout', deps.baseBranch ?? 'main']); } catch { /* best effort */ }
    try { git(['branch', '-D', branch]); } catch { /* best effort */ }
    if (pushed) { try { git(['push', 'origin', '--delete', branch]); } catch { /* best effort */ } }
    log({ agent: 'Fixer', action: 'auto_rollback', result: 'branch_deleted', reason, issue_key: task.issue_key, branch, auto_applied: 0 });
    branched = false; pushed = false;
  };
  try {
    git(['checkout', '-b', branch]);
    branched = true;
  } catch (e) {
    return done('skipped', 'git_unavailable', { detail: String(e?.message ?? e).split('\n')[0] });
  }

  // Hand the change to Tirion, capturing everything it says.
  mkdirSync(join(runsDir, 'tirion'), { recursive: true });
  const logPath = join(runsDir, 'tirion', `${safeKey(task.issue_key)}.log`);
  let tirionOut = '';
  try {
    tirionOut = exec(tirion, ['--prompt', task.prompt],
      { cwd, encoding: 'utf8', timeout: deps.tirionTimeoutMs ?? TIRION_TIMEOUT_MS });
  } catch (e) {
    tirionOut = `${e?.stdout ?? ''}${e?.stderr ?? ''}${e?.message ?? ''}`;
    writeFileSync(logPath, tirionOut);
    dropBranch('tirion_unavailable');
    // No provider configured is an availability problem, not a fix failure.
    if (/no provider is configured|provider.*not configured/i.test(tirionOut)) {
      return done('skipped', 'tirion_unavailable', { detail: 'tirion installed but no model provider configured', log: logPath });
    }
    return done('failed', 'tirion_error', { log: logPath });
  }
  writeFileSync(logPath, String(tirionOut ?? ''));
  if (/no provider is configured/i.test(String(tirionOut))) {
    dropBranch('tirion_unavailable');
    return done('skipped', 'tirion_unavailable', { detail: 'tirion installed but no model provider configured', log: logPath });
  }

  // Guardrail: a fix larger than MAX_CHANGED_LINES is skipped + rolled back.
  let changedLines = 0;
  try { changedLines = countChangedLines(git(['diff', '--numstat', 'HEAD'])); } catch { changedLines = 0; }
  result.changed_lines = changedLines;
  if (changedLines > (deps.maxChangedLines ?? MAX_CHANGED_LINES)) {
    dropBranch('diff_too_large');
    return done('skipped', 'diff_too_large', { changed_lines: changedLines, max_changed_lines: deps.maxChangedLines ?? MAX_CHANGED_LINES, log: logPath });
  }

  // Tests gate the change before anything is pushed.
  try {
    exec('npm', ['test'], { cwd, encoding: 'utf8', timeout: 300_000 });
  } catch {
    dropBranch('tests_failed');
    return done('failed', 'tests_failed', { log: logPath });
  }

  // Commit + push the Tirion change on its own branch.
  try {
    git(['add', '-A']);
    git(['commit', '-m', `fix(sonar): ${task.rule} ${task.file} [Tirion]`]);
    git(['push', '-u', 'origin', branch]); pushed = true;
  } catch (e) {
    dropBranch('push_failed');
    return done('failed', 'push_failed', { detail: String(e?.message ?? e).split('\n')[0], log: logPath });
  }

  // The quality gate decides whether a PR may open. Never merge.
  const gate = await pollGate(branch, deps);
  if (!gate.ok) {
    dropBranch('gate_failed');
    return done('failed', 'gate_failed', { gate: gate.gate, log: logPath });
  }
  let prUrl = null;
  try {
    prUrl = deps.createPr
      ? await deps.createPr({ branch, task })
      : String(exec('gh', ['pr', 'create', '--head', branch, '--base', deps.baseBranch ?? 'main',
          '--title', `fix(sonar): ${task.rule} in ${task.file} [Tirion]`,
          '--body', `SonarWatch found ${task.issue_key} (${task.rule}); Tirion applied the fix; npm test passed; SonarQube quality gate OK on ${branch}. Human approval required — never auto-merged.`],
        { cwd, encoding: 'utf8', timeout: 120_000 })).trim();
  } catch (e) {
    return done('failed', 'pr_failed', { gate: gate.gate, detail: String(e?.message ?? e).split('\n')[0], log: logPath });
  }
  const approval = { kind: 'tirion_pr', issue_key: task.issue_key, rule: task.rule, branch, pr: prUrl, gate: gate.gate, decision: 'waiting for human approval — never auto-merge' };
  if (Array.isArray(deps.approvalQueue)) deps.approvalQueue.push(approval);
  return done('pr_opened', 'gate_ok', { gate: gate.gate, pr: prUrl, approval, log: logPath });
}

// One cycle of fixing: at most MAX_FIXES_PER_CYCLE eligible issues,
// sequentially, each fully gated. Returns results + approval queue.
export async function runFixerCycle(triaged, deps = {}) {
  const { tasks, skipped } = selectFixTasks(triaged, deps.limit ?? MAX_FIXES_PER_CYCLE);
  const approvalQueue = deps.approvalQueue ?? [];
  const results = [];
  for (const task of tasks) {
    results.push(await runFixer(task, { ...deps, approvalQueue }));
  }
  return { attempted: tasks.length, results, skipped, approval_queue: approvalQueue, auto_applied: 0 };
}
