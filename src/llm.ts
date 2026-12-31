import { z } from 'zod';
import { type DiffChunk } from './chunker.js';
import { type PullRequest } from './github.js';
import { buildUserPrompt } from './prompt.js';

export interface LlmResult {
  summary: string;
  risks: Array<{ path: string; reason: string }>;
  testGaps: Array<{ path: string; reason: string }>;
  checklist: Array<string>;
  learningNotes: Array<{ pattern: string; explanation: string }>;
  rubricFeedback?: Array<{ item: string; score: string; justification: string }>;
}

export interface LlmProvider {
  name: string;
  summarize(systemPrompt: string, userPrompt: string): Promise<LlmResult>;
}

const LlmResultSchema = z.object({
  summary: z.string(),
  risks: z.array(z.object({ path: z.string(), reason: z.string() })),
  testGaps: z.array(z.object({ path: z.string(), reason: z.string() })),
  checklist: z.array(z.string()),
  learningNotes: z.array(z.object({ pattern: z.string(), explanation: z.string() })),
  rubricFeedback: z
    .array(z.object({ item: z.string(), score: z.string(), justification: z.string() }))
    .optional(),
});

function extractJson(text: string): string {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('No JSON object found in response');
  }
  return text.slice(start, end + 1);
}

function parseResult(content: string): LlmResult {
  try {
    return LlmResultSchema.parse(JSON.parse(extractJson(content)));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid LLM JSON: ${reason}`, {
      cause: error,
    });
  }
}

/**
 * Calls the provider once, and retries exactly once with a repair prompt if the
 * first reply fails JSON/zod validation.
 */
export async function summarizeWithRetry(
  provider: LlmProvider,
  systemPrompt: string,
  userPrompt: string,
): Promise<LlmResult> {
  try {
    return await provider.summarize(systemPrompt, userPrompt);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.startsWith('Invalid LLM JSON')) {
      throw error;
    }
    const repairUserPrompt = `${userPrompt}

IMPORTANT: Your previous reply was not valid JSON. Return ONLY a single JSON object matching the requested schema, with no markdown fences and no extra text.`;
    return provider.summarize(systemPrompt, repairUserPrompt);
  }
}

export function mergeResults(results: LlmResult[]): LlmResult {
  if (results.length === 0) {
    return { summary: '', risks: [], testGaps: [], checklist: [], learningNotes: [] };
  }

  const summary = truncateWords(results.map((result) => result.summary).join(' '), 150);
  const risks = dedupeByPath(results.flatMap((result) => result.risks));
  const testGaps = dedupeByPath(results.flatMap((result) => result.testGaps));
  const checklist = uniq(results.flatMap((result) => result.checklist));
  const learningNotes = uniqByPattern(results.flatMap((result) => result.learningNotes));
  const rubricFeedback = uniqByItem(results.flatMap((result) => result.rubricFeedback ?? []));

  return { summary, risks, testGaps, checklist, learningNotes, ...(rubricFeedback.length ? { rubricFeedback } : {}) };
}

export class OpenAICompatibleProvider implements LlmProvider {
  readonly name = 'openai-compatible';

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async summarize(systemPrompt: string, userPrompt: string): Promise<LlmResult> {
    const body = JSON.stringify({
      model: this.model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });
    const response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`LLM API returned ${response.status}: ${text.slice(0, 200)}`);
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.length === 0) {
      throw new Error('LLM returned no content');
    }
    return parseResult(content);
  }
}

export async function summarizeChunks(
  provider: LlmProvider,
  systemPrompt: string,
  chunks: DiffChunk[],
  pr: PullRequest,
): Promise<LlmResult> {
  const results: LlmResult[] = [];
  for (const chunk of chunks) {
    const userPrompt = buildUserPrompt(pr, chunk.files, chunk.text);
    results.push(await summarizeWithRetry(provider, systemPrompt, userPrompt));
  }
  return mergeResults(results);
}

function truncateWords(text: string, max: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= max) {
    return words.join(' ');
  }
  return words.slice(0, max).join(' ') + '…';
}

function dedupeByPath<T extends { path: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.path)) {
      continue;
    }
    seen.add(item.path);
    out.push(item);
  }
  return out;
}

function uniq<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

function uniqByPattern<T extends { pattern: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.pattern)) {
      continue;
    }
    seen.add(item.pattern);
    out.push(item);
  }
  return out;
}

function uniqByItem<T extends { item: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.item)) {
      continue;
    }
    seen.add(item.item);
    out.push(item);
  }
  return out;
}
