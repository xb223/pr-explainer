import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  OpenAICompatibleProvider,
  summarizeWithRetry,
  type LlmProvider,
  type LlmResult,
} from '../src/llm.js';

const validResult: LlmResult = {
  summary: 'Changed src/app.ts to fix the login flow.',
  risks: [{ path: 'src/auth.ts', reason: 'Authentication-related code changed' }],
  testGaps: [{ path: 'src/auth.ts', reason: 'No matching test file changed' }],
  checklist: ['Check the login flow'],
  learningNotes: [],
};

describe('OpenAICompatibleProvider', () => {
  let calls: Array<{ url: string; body: string }>;
  let originalFetch: typeof fetch;

  beforeEach(() => {
    calls = [];
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('posts to the chat/completions endpoint and parses the JSON response', async () => {
    globalThis.fetch = (async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const body = String(init?.body ?? '');
      calls.push({ url, body });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(validResult) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const provider = new OpenAICompatibleProvider('https://example.com/v1', 'sk-test-123', 'gpt-4o-mini');
    const result = await provider.summarize('system prompt', 'user prompt');

    expect(result).toEqual(validResult);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://example.com/v1/chat/completions');
    expect(calls[0].body).toContain('gpt-4o-mini');
    expect(calls[0].body).toContain('json_object');
  });

  it('throws a non-secret error on non-ok responses', async () => {
    globalThis.fetch = (async (): Promise<Response> => new Response('Unauthorized', { status: 401 })) as typeof fetch;
    const provider = new OpenAICompatibleProvider('https://example.com/v1', 'sk-test-123', 'gpt-4o-mini');
    await expect(provider.summarize('s', 'u')).rejects.toThrow('LLM API returned 401');
  });

  it('throws when the response has no content', async () => {
    globalThis.fetch = (async (): Promise<Response> => new Response(JSON.stringify({ choices: [] }), { status: 200 })) as typeof fetch;
    const provider = new OpenAICompatibleProvider('https://example.com/v1', 'sk-test-123', 'gpt-4o-mini');
    await expect(provider.summarize('s', 'u')).rejects.toThrow('LLM returned no content');
  });
});

describe('summarizeWithRetry', () => {
  it('retries exactly once when the first reply is invalid JSON', async () => {
    let calls = 0;
    const provider: LlmProvider = {
      name: 'fake',
      async summarize(): Promise<LlmResult> {
        calls += 1;
        if (calls === 1) {
          throw new Error('Invalid LLM JSON: oops');
        }
        return validResult;
      },
    };
    const result = await summarizeWithRetry(provider, 'sys', 'user');
    expect(result).toEqual(validResult);
    expect(calls).toBe(2);
  });

  it('propagates non-JSON errors without retrying', async () => {
    const provider: LlmProvider = {
      name: 'fake',
      async summarize(): Promise<LlmResult> {
        throw new Error('network down');
      },
    };
    await expect(summarizeWithRetry(provider, 'sys', 'user')).rejects.toThrow('network down');
  });
});
