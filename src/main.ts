import * as core from '@actions/core';
import { createGitHubClient } from './github.js';
import { loadConfig, type ActionInputs, type PrexConfig } from './config.js';
import { findRiskyPaths, findTestGaps, scanSecrets, type RiskFlag, type TestGap } from './staticChecks.js';
import { filterIgnoredFiles, chunkByFile } from './chunker.js';
import { OpenAICompatibleProvider, summarizeChunks, type LlmResult } from './llm.js';
import { buildSystemPrompt } from './prompt.js';
import { renderReport, fromLlmResult, type ReviewResult } from './render.js';

const MARKER = '<!-- pr-explainer -->';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';

async function run(): Promise<void> {
  try {
    const inputs = readInputs();
    if (!inputs.githubToken) {
      throw new Error('Missing required input: github-token');
    }

    const config = loadConfig(process.env.GITHUB_WORKSPACE ?? '.', inputs);
    core.debug(`Config: tone=${config.tone}, language=${config.language}, maxDiffTokens=${config.maxDiffTokens}`);

    const client = createGitHubClient(inputs.githubToken);
    const pr = await client.getPullRequest();
    core.info(`PR #${pr.number} "${pr.title}" draft=${pr.draft}`);

    if (config.skipDrafts && pr.draft) {
      core.info('Draft PR and skip_drafts is true — doing nothing');
      return;
    }

    const files = await client.listChangedFiles();
    const relevant = filterIgnoredFiles(files, config.ignorePaths);
    core.info(`${relevant.length}/${files.length} files after ignore-path filters`);

    const staticRisks = findRiskyPaths(relevant, riskyRules(config.riskyPaths));
    const staticGaps = findTestGaps(relevant);

    const secretLeaks: Array<{ path: string; line: number; type: string }> = [];
    for (const file of relevant) {
      if (file.patch) {
        secretLeaks.push(...scanSecrets(file.filename, file.patch));
      }
    }

    let llm: LlmResult | null = null;
    let staticOnly = false;
    if (inputs.llmApiKey) {
      try {
        const provider = new OpenAICompatibleProvider(
          inputs.llmBaseUrl ?? DEFAULT_BASE_URL,
          inputs.llmApiKey,
          inputs.model ?? DEFAULT_MODEL,
        );
        const chunks = chunkByFile(relevant, config.maxDiffTokens);
        core.debug(`${chunks.length} diff chunk(s) for LLM`);
        llm = await summarizeChunks(provider, buildSystemPrompt(config), chunks, pr);
      } catch (error) {
        core.warning(`LLM step failed, falling back to static checks: ${error instanceof Error ? error.message : String(error)}`);
        staticOnly = true;
      }
    } else {
      staticOnly = true;
      core.info('No llm-api-key provided — static checks only');
    }

    const result = mergeAll(llm, staticRisks, staticGaps, secretLeaks, staticOnly, config);
    const body = renderReport(result, { pr, charLimit: 65000 });

    const comments = await client.listComments();
    const existing = comments.find((comment) => comment.body.includes(MARKER));
    if (existing) {
      await client.updateComment(existing.id, body);
      core.info(`Updated existing comment #${existing.id}`);
    } else {
      await client.createComment(body);
      core.info('Posted new comment');
    }
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error));
  }
}

function readInputs(): ActionInputs {
  return {
    githubToken: core.getInput('github-token'),
    llmApiKey: core.getInput('llm-api-key') || undefined,
    llmBaseUrl: core.getInput('llm-base-url') || undefined,
    model: core.getInput('model') || undefined,
    configPath: core.getInput('config-path') || undefined,
  };
}

function riskyRules(paths: string[]): Array<{ glob: string; reason: string; severity: 'high' | 'medium' }> {
  return paths.map((glob) => ({ glob, reason: `Risky path pattern: ${glob}`, severity: 'medium' }));
}

function mergeAll(
  llm: LlmResult | null,
  staticRisks: RiskFlag[],
  staticGaps: TestGap[],
  secretLeaks: Array<{ path: string; line: number; type: string }>,
  staticOnly: boolean,
  config: PrexConfig,
): ReviewResult {
  const risks: ReviewResult['risks'] = [];
  const seenRiskPaths = new Set<string>();
  const addRisk = (path: string, reason: string, severity?: 'high' | 'medium'): void => {
    if (seenRiskPaths.has(path)) {
      return;
    }
    seenRiskPaths.add(path);
    risks.push({ path, reason, severity });
  };

  for (const risk of staticRisks) {
    addRisk(risk.path, risk.reason, risk.severity);
  }
  for (const risk of llm?.risks ?? []) {
    addRisk(risk.path, risk.reason);
  }
  for (const leak of secretLeaks) {
    addRisk(leak.path, `Possible secret (${leak.type}) reported on line ${leak.line}; value redacted`, 'high');
  }

  const testGaps: ReviewResult['testGaps'] = [];
  const seenGapPaths = new Set<string>();
  for (const gap of staticGaps) {
    seenGapPaths.add(gap.path);
    testGaps.push(gap);
  }
  for (const gap of llm?.testGaps ?? []) {
    if (seenGapPaths.has(gap.path)) {
      continue;
    }
    seenGapPaths.add(gap.path);
    testGaps.push(gap);
  }

  const checklist: string[] = [];
  if (staticRisks.length > 0) {
    checklist.push('Review each flagged risky path before merging');
  }
  if (secretLeaks.length > 0) {
    checklist.push('Ensure no credentials or keys are committed');
  }
  if (staticGaps.length > 0) {
    checklist.push('Add tests for the changed source files');
  }
  checklist.push('Verify CI passes on this branch');
  checklist.push(...(llm?.checklist ?? []));
  const uniqueChecklist = uniq(checklist);

  const base = fromLlmResult(llm, staticOnly);
  return {
    ...base,
    risks,
    testGaps,
    checklist: uniqueChecklist,
    learningNotes: config.learningNotes ? (llm?.learningNotes ?? []) : [],
  };
}

function uniq<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

void run();
