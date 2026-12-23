// Reasoning layer: turns raw agent findings into scored, explained decisions.
// Every decision carries evidence, a confidence, and the rule that fired, so a
// human reviewer can audit *why* the crew queued something. No model call is
// claimed here: this is deterministic inference over agent evidence, and it is
// labelled as such in the README. An LLM provider can be layered on later via
// Omega agent steps; the queue contract (score + evidence + approval) stays.

// Base risk per finding kind (0-100), before context adjustments.
export const BASE_RISK = {
  'aws-key': 95, 'github-token': 95, 'private-key': 98, 'stripe-live-key': 95,
  'slack-token': 85, 'jwt': 70, 'hardcoded-secret': 80, 'high-entropy-string': 55,
  'eval': 60, 'shell-true': 65, 'innerhtml': 55, 'weak-random': 40,
  'test_real_failure': 75, 'test_flaky': 35, 'undocumented-export': 15,
};

// Score one finding with context: same-file corroboration and test impact
// raise risk; a finding in a test fixture lowers it. Returns an explained score.
export function scoreFinding(finding, context = {}) {
  const reasons = [];
  let score = BASE_RISK[finding.kind] ?? 30;
  reasons.push(`base risk ${score} for ${finding.kind}`);
  const corroborating = (context.sameFileKinds ?? []).filter(k => k !== finding.kind);
  if (corroborating.length) {
    const bump = Math.min(15, corroborating.length * 5);
    score += bump;
    reasons.push(`+${bump} corroborated in same file by ${[...new Set(corroborating)].join(', ')}`);
  }
  if (context.sonarSameFile) { score += 10; reasons.push('+10 SonarQube also flags this file'); }
  if (context.testsFailing && finding.kind !== 'test_real_failure') {
    score += 5; reasons.push('+5 test suite currently failing');
  }
  if (/(^|\/)(tests?|fixtures?|__mocks__)\//.test(finding.file ?? '')) {
    score -= 25; reasons.push('-25 located in test/fixture code');
  }
  score = Math.max(0, Math.min(100, score));
  const band = score >= 80 ? 'critical' : score >= 55 ? 'high' : score >= 30 ? 'medium' : 'low';
  // Confidence: pattern-shape matches are near-certain; entropy is heuristic.
  const confidence = finding.kind === 'high-entropy-string' ? 0.6
    : finding.kind === 'undocumented-export' ? 0.95 : 0.9;
  return { ...finding, risk: score, band, confidence, reasons, action: 'queue-for-human-approval', auto_applied: false };
}

// Correlate findings across agents: group by file, score each with context,
// sort by risk. Cross-agent agreement on one file is the strongest signal.
export function correlate(findings, context = {}) {
  const byFile = new Map();
  for (const f of findings) {
    const key = f.file ?? '(no file)';
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(f.kind);
  }
  const sonarFiles = new Set(context.sonarFiles ?? []);
  return findings
    .map(f => scoreFinding(f, {
      sameFileKinds: byFile.get(f.file ?? '(no file)') ?? [],
      sonarSameFile: sonarFiles.has(f.file),
      testsFailing: context.testsFailing,
    }))
    .sort((a, b) => b.risk - a.risk);
}

// Classify a test run from its output: pass / flaky / real failure, with the
// failing test names extracted so TestMedic reports evidence, not just a label.
export function classifyTestOutput(first, second = null) {
  const parse = out => ({
    pass: Number(/pass (\d+)/.exec(out)?.[1] ?? 0),
    fail: Number(/fail (\d+)/.exec(out)?.[1] ?? 0),
    failing: [...out.matchAll(/✖ (.+?)(?: \(|$)/gm)].map(m => m[1].trim()),
  });
  const a = parse(first);
  if (a.fail === 0) return { result: 'pass', ...a, decision: 'no action needed', confidence: 0.99 };
  if (second !== null) {
    const b = parse(second);
    if (b.fail === 0) return { result: 'flaky', ...a, decision: `failed once (${a.failing.join('; ') || 'unknown'}), passed on rerun - queued for human review, nothing auto-applied`, confidence: 0.85 };
    const persistent = a.failing.filter(t => b.failing.includes(t));
    return { result: 'real_failure', ...a, persistent, decision: `failed twice${persistent.length ? `, persistent: ${persistent.join('; ')}` : ''} - queued for human review, nothing auto-applied`, confidence: persistent.length ? 0.97 : 0.8 };
  }
  return { result: 'real_failure', ...a, decision: 'failed, no rerun available - queued for human review, nothing auto-applied', confidence: 0.7 };
}

// Real DocSmith coverage: every export by name, documented only when a comment
// or JSDoc block immediately precedes it. Returns names, not just counts.
export function docCoverage(text) {
  const lines = text.split('\n');
  const exportsFound = [], undocumented = [];
  const isIdentStart = c => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_' || c === '$';
  const isIdent = c => isIdentStart(c) || (c >= '0' && c <= '9');
  // Linear token scan (no regex): export [async] function|const|let|class NAME
  // or export { a, b as c }.
  const exportNames = line => {
    const t = line.trimStart();
    if (!t.startsWith('export')) return null;
    let rest = t.slice(6);
    if (rest && !' \t{'.includes(rest[0])) return null;
    rest = rest.trimStart();
    if (rest.startsWith('{')) {
      const end = rest.indexOf('}');
      if (end <= 0) return null;
      return rest.slice(1, end).split(',').map(part => {
        const words = part.trim().replaceAll('\t',' ').split(' ').filter(Boolean);
        return words.length ? words[words.length - 1] : '';
      }).filter(Boolean);
    }
    const words = rest.replaceAll('\t',' ').split(' ').filter(Boolean);
    let k = 0;
    if (words[k] === 'async') k++;
    if (!['function', 'const', 'let', 'class'].includes(words[k])) return null;
    const raw = words[k + 1] ?? '';
    let name = '';
    for (const c of raw) { if (isIdent(c)) name += c; else break; }
    return name && isIdentStart(name[0]) ? [name] : null;
  };
  lines.forEach((line, i) => {
    const names = exportNames(line);
    if (!names) return;
    let j = i - 1, documented = false;
    while (j >= 0 && lines[j].trim() === '') j--;
    if (j >= 0) {
      const prev = lines[j].trimStart();
      documented = prev.startsWith('//') || prev.startsWith('*/') || prev.startsWith('*');
    }
    for (const name of names) {
      exportsFound.push(name);
      if (!documented) undocumented.push({ name, line: i + 1 });
    }
  });
  const total = exportsFound.length;
  const documentedCount = total - undocumented.length;
  return {
    exports: total, documented: documentedCount, undocumented,
    coverage_pct: total ? Math.round(1000 * documentedCount / total) / 10 : 100,
  };
}

// Shannon entropy of a string, bits per character (SecWatch heuristic input).
export function entropy(s) {
  if (!s.length) return 0;
  const freq = {};
  for (const c of s) freq[c] = (freq[c] ?? 0) + 1;
  return -Object.values(freq).reduce((acc, n) => { const p = n / s.length; return acc + p * Math.log2(p); }, 0);
}
