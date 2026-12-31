import { type ChangedFile } from './github.js';

export interface RiskFlag {
  path: string;
  reason: string;
  severity: 'high' | 'medium';
}

export interface TestGap {
  path: string;
  reason: string;
}

export interface SecretLeak {
  path: string;
  line: number;
  type: string;
}

export interface RiskyRule {
  glob: string;
  reason: string;
  severity: 'high' | 'medium';
}

export const DEFAULT_RISKY_RULES: RiskyRule[] = [
  { glob: 'migrations/**', reason: 'Database migration — review schema changes', severity: 'high' },
  { glob: '**/package.json', reason: 'Dependency manifest changed', severity: 'medium' },
  { glob: '**/package-lock.json', reason: 'Lockfile changed — verify dependency versions', severity: 'medium' },
  { glob: '**/yarn.lock', reason: 'Lockfile changed — verify dependency versions', severity: 'medium' },
  { glob: '**/pnpm-lock.yaml', reason: 'Lockfile changed — verify dependency versions', severity: 'medium' },
  { glob: '**/Dockerfile', reason: 'Container definition changed', severity: 'medium' },
  { glob: '**/docker-compose.yml', reason: 'Container orchestration changed', severity: 'medium' },
  { glob: '**/docker-compose.yaml', reason: 'Container orchestration changed', severity: 'medium' },
  { glob: '.github/workflows/**', reason: 'CI/CD workflow changed', severity: 'medium' },
  { glob: '**/.env', reason: 'Environment file touched — check for secrets', severity: 'high' },
  { glob: '**/.env.*', reason: 'Environment file touched — check for secrets', severity: 'high' },
  { glob: '**/auth/**', reason: 'Authentication-related code changed', severity: 'high' },
  { glob: '**/security/**', reason: 'Security-related code changed', severity: 'high' },
];

const TEST_FILE_GLOBS = ['**/*.test.*', '**/*.spec.*', '**/tests/**', '**/__tests__/**'];

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.java', '.rb', '.cs', '.php', '.cpp', '.c', '.h'];

const SECRET_PATTERNS: Array<{ type: string; pattern: RegExp }> = [
  { type: 'AWS access key id', pattern: /(?:^|[^A-Za-z0-9])(AKIA[0-9A-Z]{16})(?:[^A-Za-z0-9]|$)/ },
  { type: 'Private key', pattern: /-----BEGIN\s+(?:RSA\s+)?(?:EC\s+)?(?:DSA\s+)?(?:PGP\s+)?PRIVATE KEY-----/ },
  { type: 'Generic secret assignment', pattern: /(?:api[_-]?key|secret|token|passwd|password)\s*[:=]\s*["']?[A-Za-z0-9_-]{20,}["']?/i },
];

/**
 * Minimal glob matcher supporting `**`, `*`, and `?`. `**` matches any path
 * segment including slashes; `*` matches anything except a slash.
 */
export function matchGlob(filename: string, pattern: string): boolean {
  let regex = '^';
  let i = 0;
  while (i < pattern.length) {
    const char = pattern[i];
    if (char === '*' && pattern[i + 1] === '*') {
      regex += '.*';
      i += 2;
      if (pattern[i] === '/') {
        i++;
      }
    } else if (char === '*') {
      regex += '[^/]*';
      i++;
    } else if (char === '?') {
      regex += '[^/]';
      i++;
    } else if ('.+^${}()|[]\\'.includes(char)) {
      regex += '\\' + char;
      i++;
    } else {
      regex += char;
      i++;
    }
  }
  regex += '$';
  return new RegExp(regex).test(filename);
}

export function findRiskyPaths(files: ChangedFile[], extraRules: RiskyRule[]): RiskFlag[] {
  const rules = [...DEFAULT_RISKY_RULES, ...extraRules];
  const flags: RiskFlag[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    for (const rule of rules) {
      if (matchGlob(file.filename, rule.glob)) {
        const key = `${file.filename}|${rule.reason}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        flags.push({ path: file.filename, reason: rule.reason, severity: rule.severity });
      }
    }
  }
  return flags;
}

function isTestFile(filename: string): boolean {
  return TEST_FILE_GLOBS.some((glob) => matchGlob(filename, glob));
}

function sourceBasename(filename: string): string {
  const base = filename.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot === -1 ? base : base.slice(0, dot);
}

function isSourceFile(filename: string): boolean {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) {
    return false;
  }
  return SOURCE_EXTENSIONS.includes(filename.slice(dot));
}

export function findTestGaps(files: ChangedFile[]): TestGap[] {
  const changed = files.filter((file) => file.status !== 'removed');
  const testFiles = changed.filter((file) => isTestFile(file.filename));
  const gaps: TestGap[] = [];

  for (const file of changed) {
    if (isTestFile(file.filename) || !isSourceFile(file.filename)) {
      continue;
    }
    const base = sourceBasename(file.filename);
    const dirParts = file.filename.split('/');
    dirParts.pop();
    const dir = dirParts.join('/');

    const covered = testFiles.some((testFile) => {
      const testBase = sourceBasename(testFile.filename);
      const testDirParts = testFile.filename.split('/');
      testDirParts.pop();
      const testDir = testDirParts.join('/');
      const nameMatch = testBase === base || testBase.includes(base) || base.includes(testBase);
      const dirMatch = testDir === dir || testDir.startsWith(`${dir}/`) || dir.startsWith(`${testDir}/`);
      return nameMatch && dirMatch;
    });

    if (!covered) {
      gaps.push({ path: file.filename, reason: 'No matching test file changed' });
    }
  }
  return gaps;
}

export function scanSecrets(filename: string, patch: string | null): SecretLeak[] {
  if (!patch) {
    return [];
  }
  const leaks: SecretLeak[] = [];
  let newLineNo = 0;
  const lines = patch.split('\n');

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const match = line.match(/\+(\d+)/);
      if (match) {
        newLineNo = Number(match[1]) - 1;
      }
      continue;
    }
    if (
      line.startsWith('+++') ||
      line.startsWith('---') ||
      line.startsWith('diff ') ||
      line.startsWith('index ') ||
      line.startsWith('old mode') ||
      line.startsWith('new mode')
    ) {
      continue;
    }
    if (line.startsWith('+')) {
      newLineNo++;
      for (const { type, pattern } of SECRET_PATTERNS) {
        if (pattern.test(line)) {
          leaks.push({ path: filename, line: newLineNo, type });
        }
      }
    } else if (!line.startsWith('-')) {
      newLineNo++;
    }
  }
  return leaks;
}
