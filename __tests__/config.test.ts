import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadConfig, DEFAULT_CONFIG, type ActionInputs } from '../src/config.js';

const baseInputs: ActionInputs = {
  githubToken: 't',
  llmApiKey: undefined,
  llmBaseUrl: undefined,
  model: undefined,
  configPath: undefined,
};

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'prex-'));
}

function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

describe('loadConfig', () => {
  it('returns defaults when no config file exists', () => {
    const dir = tmpDir();
    try {
      expect(loadConfig(dir, baseInputs)).toEqual(DEFAULT_CONFIG);
    } finally {
      cleanup(dir);
    }
  });

  it('loads values from .prexplainer.yml', () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, '.prexplainer.yml'), 'tone: expert\nlanguage: th\nmax_diff_tokens: 5000\nlearning_notes: false\n');
      const config = loadConfig(dir, baseInputs);
      expect(config.tone).toBe('expert');
      expect(config.language).toBe('th');
      expect(config.maxDiffTokens).toBe(5000);
      expect(config.learningNotes).toBe(false);
    } finally {
      cleanup(dir);
    }
  });

  it('uses config-path when provided', () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, 'custom.yml'), 'learning_notes: false\nskip_drafts: false\n');
      const config = loadConfig(dir, { ...baseInputs, configPath: path.join(dir, 'custom.yml') });
      expect(config.learningNotes).toBe(false);
      expect(config.skipDrafts).toBe(false);
    } finally {
      cleanup(dir);
    }
  });

  it('falls back to defaults on invalid YAML', () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, '.prexplainer.yml'), 'not: [valid: yaml\n');
      const config = loadConfig(dir, baseInputs);
      expect(config.tone).toBe(DEFAULT_CONFIG.tone);
    } finally {
      cleanup(dir);
    }
  });

  it('ignores unknown tone values', () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, '.prexplainer.yml'), 'tone: weird\n');
      const config = loadConfig(dir, baseInputs);
      expect(config.tone).toBe(DEFAULT_CONFIG.tone);
    } finally {
      cleanup(dir);
    }
  });
});
