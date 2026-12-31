import { describe, it, expect } from 'vitest';
import { type ChangedFile } from '../src/github.js';
import {
  findRiskyPaths,
  findTestGaps,
  scanSecrets,
  type RiskFlag,
  type TestGap,
  type SecretLeak,
} from '../src/staticChecks.js';

const file = (overrides: Partial<ChangedFile>): ChangedFile => ({
  filename: 'src/app.ts',
  previousFilename: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  changes: 2,
  patch: null,
  ...overrides,
});

describe('findRiskyPaths', () => {
  it('flags database migrations as high severity', () => {
    const flags = findRiskyPaths([file({ filename: 'migrations/2024_add_users.sql' })], []);
    expect(flags.some((f: RiskFlag) => f.path === 'migrations/2024_add_users.sql' && f.severity === 'high')).toBe(true);
  });

  it('flags package.json and lockfiles', () => {
    const flags = findRiskyPaths([file({ filename: 'package.json' }), file({ filename: 'yarn.lock' })], []);
    const paths = flags.map((f: RiskFlag) => f.path);
    expect(paths).toContain('package.json');
    expect(paths).toContain('yarn.lock');
  });

  it('flags env files as high severity', () => {
    const flags = findRiskyPaths([file({ filename: '.env.local' })], []);
    expect(flags.some((f: RiskFlag) => f.path === '.env.local' && f.severity === 'high')).toBe(true);
  });

  it('flags CI workflow files', () => {
    const flags = findRiskyPaths([file({ filename: '.github/workflows/ci.yml' })], []);
    expect(flags.some((f: RiskFlag) => f.path === '.github/workflows/ci.yml')).toBe(true);
  });

  it('uses extra risky paths from configuration', () => {
    const extra: Array<{ glob: string; reason: string; severity: 'high' | 'medium' }> = [
      { glob: 'src/payments/**', reason: 'Payments code changed', severity: 'high' },
    ];
    const flags = findRiskyPaths([file({ filename: 'src/payments/stripe.ts' })], extra);
    expect(flags.some((f: RiskFlag) => f.path === 'src/payments/stripe.ts')).toBe(true);
  });

  it('ignores ordinary source files', () => {
    const flags = findRiskyPaths([file({ filename: 'src/utils.ts' })], []);
    expect(flags).toEqual([]);
  });
});

describe('findTestGaps', () => {
  it('flags a source file with no matching test change', () => {
    const gaps = findTestGaps([file({ filename: 'src/user.ts', status: 'modified' })]);
    expect(gaps.some((g: TestGap) => g.path === 'src/user.ts')).toBe(true);
  });

  it('does not flag when the matching test file changed', () => {
    const gaps = findTestGaps([
      file({ filename: 'src/user.ts', status: 'modified' }),
      file({ filename: 'src/user.test.ts', status: 'modified' }),
    ]);
    expect(gaps).toEqual([]);
  });

  it('matches tests under __tests__ directory', () => {
    const gaps = findTestGaps([
      file({ filename: 'src/components/Button.tsx', status: 'modified' }),
      file({ filename: 'src/components/__tests__/Button.test.tsx', status: 'modified' }),
    ]);
    expect(gaps).toEqual([]);
  });

  it('ignores removed files', () => {
    const gaps = findTestGaps([file({ filename: 'src/old.ts', status: 'removed' })]);
    expect(gaps).toEqual([]);
  });

  it('ignores test files themselves', () => {
    const gaps = findTestGaps([file({ filename: 'src/user.test.ts', status: 'modified' })]);
    expect(gaps).toEqual([]);
  });

  it('ignores non-source files', () => {
    const gaps = findTestGaps([file({ filename: 'README.md', status: 'modified' })]);
    expect(gaps).toEqual([]);
  });
});

describe('scanSecrets', () => {
  it('reports an AWS access key with file and line only', () => {
    const patch = `diff --git a/config.ts b/config.ts
@@ -1,3 +1,3 @@
 const x = 1
-const y = 2
+const key = AKIAIOSFODNN7EXAMPLE
`;
    const leaks = scanSecrets('config.ts', patch);
    expect(leaks.length).toBe(1);
    expect(leaks[0].path).toBe('config.ts');
    expect(leaks[0].line).toBe(2);
    expect(leaks[0].type).toBe('AWS access key id');
  });

  it('reports private key headers', () => {
    const patch = `diff --git a/key.pem b/key.pem
@@ -1 +1 @@
+-----BEGIN PRIVATE KEY-----
`;
    const leaks = scanSecrets('key.pem', patch);
    expect(leaks.some((l: SecretLeak) => l.type === 'Private key')).toBe(true);
  });

  it('reports generic secret assignments', () => {
    const patch = `diff --git a/secrets.ts b/secrets.ts
@@ -1 +1 @@
+const token = "sk-ant-abcdefghijklmnopqrstuvwxyz"
`;
    const leaks = scanSecrets('secrets.ts', patch);
    expect(leaks.length).toBeGreaterThan(0);
  });

  it('never includes the secret value', () => {
    const patch = `diff --git a/config.ts b/config.ts
@@ -1 +1 @@
+const key = AKIAIOSFODNN7EXAMPLE
`;
    const leaks = scanSecrets('config.ts', patch);
    expect(JSON.stringify(leaks)).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('returns an empty array for a clean patch', () => {
    const leaks = scanSecrets('a.ts', `diff --git a/a.ts b/a.ts
@@ -1 +1 @@
+const x = 1
`);
    expect(leaks).toEqual([]);
  });

  it('handles a null patch', () => {
    expect(scanSecrets('a.ts', null)).toEqual([]);
  });
});
