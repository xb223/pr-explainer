import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

export type Tone = 'beginner' | 'expert';

export interface PrexConfig {
  tone: Tone;
  language: string;
  learningNotes: boolean;
  skipDrafts: boolean;
  ignorePaths: string[];
  riskyPaths: string[];
  maxDiffTokens: number;
  rubric: string | null;
}

export const DEFAULT_CONFIG: PrexConfig = {
  tone: 'beginner',
  language: 'en',
  learningNotes: true,
  skipDrafts: true,
  ignorePaths: [
    '**/*.lock',
    '**/package-lock.json',
    '**/yarn.lock',
    '**/pnpm-lock.yaml',
    'dist/**',
    'build/**',
    '*.min.js',
    '*.min.css',
  ],
  riskyPaths: ['migrations/**', 'src/payments/**'],
  maxDiffTokens: 12000,
  rubric: null,
};

export interface ActionInputs {
  githubToken: string;
  llmApiKey: string | undefined;
  llmBaseUrl: string | undefined;
  model: string | undefined;
  configPath: string | undefined;
}

export function loadConfig(repoRoot: string, inputs: ActionInputs): PrexConfig {
  const fileConfig = readFileConfig(inputs.configPath ?? path.join(repoRoot, '.prexplainer.yml'));
  const merged: PrexConfig = {
    ...DEFAULT_CONFIG,
    ...fileConfig,
    ignorePaths: fileConfig.ignorePaths ?? DEFAULT_CONFIG.ignorePaths,
    riskyPaths: fileConfig.riskyPaths ?? DEFAULT_CONFIG.riskyPaths,
  };
  if (merged.tone !== 'beginner' && merged.tone !== 'expert') {
    merged.tone = DEFAULT_CONFIG.tone;
  }
  return merged;
}

function readFileConfig(configPath: string): Partial<PrexConfig> {
  try {
    if (!fs.existsSync(configPath)) {
      return {};
    }
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = yaml.load(raw) ?? {};
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return normalizeKeys(parsed as Record<string, unknown>);
  } catch {
    return {};
  }
}

const KEY_MAP: Record<string, keyof PrexConfig> = {
  tone: 'tone',
  language: 'language',
  learning_notes: 'learningNotes',
  skip_drafts: 'skipDrafts',
  ignore_paths: 'ignorePaths',
  risky_paths: 'riskyPaths',
  max_diff_tokens: 'maxDiffTokens',
  rubric: 'rubric',
};

function normalizeKeys(raw: Record<string, unknown>): Partial<PrexConfig> {
  const result: Partial<PrexConfig> = {};
  for (const [key, value] of Object.entries(raw)) {
    const camel = KEY_MAP[key] ?? key;
    (result as Record<string, unknown>)[camel] = value;
  }
  return result;
}
