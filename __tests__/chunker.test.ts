import { describe, it, expect } from 'vitest';
import { type ChangedFile } from '../src/github.js';
import { estimateTokens, chunkByFile, filterIgnoredFiles } from '../src/chunker.js';

const file = (filename: string, patch: string): ChangedFile => ({
  filename,
  previousFilename: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  changes: 2,
  patch,
});

describe('estimateTokens', () => {
  it('approximates token count as chars divided by four', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('')).toBe(0);
  });
});

describe('chunkByFile', () => {
  it('keeps every chunk within the token budget', () => {
    const chunk = 'x'.repeat(800); // ~200 tokens
    const files = [file('a.ts', chunk), file('b.ts', chunk), file('c.ts', chunk)];
    const chunks = chunkByFile(files, 400);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.estimatedTokens).toBeLessThanOrEqual(400);
    }
  });

  it('merges small files into a single chunk', () => {
    const chunks = chunkByFile([file('a.ts', '+a\n'), file('b.ts', '+b\n')], 10000);
    expect(chunks.length).toBe(1);
    expect(chunks[0].files.map((f) => f.filename)).toEqual(['a.ts', 'b.ts']);
    expect(chunks[0].oversized).toBe(false);
  });

  it('puts a single oversized file in its own chunk and marks it', () => {
    const huge = 'x'.repeat(20000); // ~5000 tokens
    const chunks = chunkByFile([file('big.ts', huge)], 400);
    expect(chunks.length).toBe(1);
    expect(chunks[0].oversized).toBe(true);
    expect(chunks[0].estimatedTokens).toBeGreaterThan(400);
  });

  it('returns an empty array for no files', () => {
    expect(chunkByFile([], 1000)).toEqual([]);
  });
});

describe('filterIgnoredFiles', () => {
  it('filters lockfiles and build output', () => {
    const files = [
      file('package-lock.json', ''),
      file('dist/main.js', ''),
      file('src/app.ts', '+a\n'),
    ];
    const kept = filterIgnoredFiles(files, ['**/package-lock.json', 'dist/**']);
    expect(kept.map((f) => f.filename)).toEqual(['src/app.ts']);
  });

  it('keeps everything when ignore list is empty', () => {
    const files = [file('package-lock.json', ''), file('src/app.ts', '')];
    expect(filterIgnoredFiles(files, [])).toEqual(files);
  });

  it('matches deep paths with double-star', () => {
    const files = [file('packages/web/dist/index.js', ''), file('src/app.ts', '')];
    const kept = filterIgnoredFiles(files, ['**/dist/**']);
    expect(kept.map((f) => f.filename)).toEqual(['src/app.ts']);
  });
});
