import { describe, it, expect } from 'vitest';
import { type PullRequest } from '../src/github.js';
import { renderReport, MARKER, type ReviewResult } from '../src/render.js';

const pr: PullRequest = {
  number: 42,
  title: 'Fix [bug] in login',
  body: null,
  draft: false,
  htmlUrl: 'https://github.com/octo/repo/pull/42',
  author: 'dev',
};

const baseResult: ReviewResult = {
  summary: 'Fixed the login flow by resetting the session on error.',
  risks: [{ path: 'src/auth.ts', reason: 'Authentication-related code changed', severity: 'high' }],
  testGaps: [{ path: 'src/auth.ts', reason: 'No matching test file changed' }],
  checklist: ['Check session handling', 'Verify CI passes'],
  learningNotes: [{ pattern: 'middleware', explanation: 'Runs on every request before the route handler.' }],
  staticOnly: false,
};

describe('renderReport', () => {
  it('includes the hidden marker', () => {
    const body = renderReport(baseResult, { pr, charLimit: 100000 });
    expect(body).toContain(MARKER);
  });

  it('renders all required sections', () => {
    const body = renderReport(baseResult, { pr, charLimit: 100000 });
    expect(body).toContain('### Summary');
    expect(body).toContain('### Risk flags');
    expect(body).toContain('### Test gaps');
    expect(body).toContain('### Review checklist');
    expect(body).toContain('### Learning notes');
  });

  it('includes PR title, author and link', () => {
    const body = renderReport(baseResult, { pr, charLimit: 100000 });
    expect(body).toContain('#42');
    expect(body).toContain('dev');
    expect(body).toContain(pr.htmlUrl);
  });

  it('escapes user-controlled title characters', () => {
    const body = renderReport({ ...baseResult }, { pr, charLimit: 100000 });
    expect(body).toContain('Fix \\[bug\\] in login');
  });

  it('adds a static-only notice when LLM was unavailable', () => {
    const body = renderReport({ ...baseResult, staticOnly: true }, { pr, charLimit: 100000 });
    expect(body).toContain('static checks only');
  });

  it('handles empty results gracefully', () => {
    const body = renderReport(
      { summary: '', risks: [], testGaps: [], checklist: [], learningNotes: [], staticOnly: false },
      { pr, charLimit: 100000 },
    );
    expect(body).toContain(MARKER);
    expect(body).toContain('_None detected._');
    expect(body).toContain('_No test gaps detected._');
  });

  it('never includes secret values in risk reasons', () => {
    const body = renderReport(
      { ...baseResult, risks: [{ path: 'config.ts', reason: 'Possible secret (AWS access key id) reported on line 2; value redacted', severity: 'high' }] },
      { pr, charLimit: 100000 },
    );
    expect(body).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('truncates to the character limit', () => {
    const long = { ...baseResult, summary: 'a'.repeat(70000) };
    const body = renderReport(long, { pr, charLimit: 200 });
    expect(body.length).toBeLessThanOrEqual(240);
    expect(body).toContain('(comment truncated');
  });
});
