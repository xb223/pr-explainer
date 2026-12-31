import { type ChangedFile } from './github.js';
import { matchGlob } from './staticChecks.js';

export interface DiffChunk {
  files: ChangedFile[];
  text: string;
  estimatedTokens: number;
  oversized: boolean;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function fileText(file: ChangedFile): string {
  const lines: string[] = [];
  if (file.previousFilename && file.previousFilename !== file.filename) {
    lines.push(`rename from ${file.previousFilename}`);
    lines.push(`rename to ${file.filename}`);
  }
  lines.push(`diff --git a/${file.filename} b/${file.filename}`);
  lines.push(file.patch ?? '');
  return lines.join('\n');
}

/**
 * Exclude files that match the ignore-paths globs (lockfiles, generated,
 * minified, binary assets) before they reach the LLM.
 */
export function filterIgnoredFiles(files: ChangedFile[], ignorePaths: string[]): ChangedFile[] {
  if (ignorePaths.length === 0) {
    return files;
  }
  return files.filter((file) => !ignorePaths.some((glob) => matchGlob(file.filename, glob)));
}

/**
 * Greedily pack changed files into chunks that fit within the token budget.
 * A single file larger than the budget becomes its own oversized chunk.
 */
export function chunkByFile(files: ChangedFile[], maxTokens: number): DiffChunk[] {
  const chunks: DiffChunk[] = [];
  let current: ChangedFile[] = [];
  let currentTokens = 0;

  const flush = (): void => {
    if (current.length === 0) {
      return;
    }
    chunks.push({
      files: [...current],
      text: current.map(fileText).join('\n\n'),
      estimatedTokens: currentTokens,
      oversized: currentTokens > maxTokens,
    });
    current = [];
    currentTokens = 0;
  };

  for (const file of files) {
    const text = fileText(file);
    const tokens = estimateTokens(text);
    if (tokens > maxTokens) {
      flush();
      chunks.push({ files: [file], text, estimatedTokens: tokens, oversized: true });
      continue;
    }
    if (currentTokens + tokens > maxTokens && current.length > 0) {
      flush();
    }
    current.push(file);
    currentTokens += tokens;
  }
  flush();
  return chunks;
}
