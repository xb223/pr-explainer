import { type PrexConfig } from './config.js';
import { type PullRequest } from './github.js';
import { type ChangedFile } from './github.js';

export function buildSystemPrompt(config: PrexConfig, rubricText?: string): string {
  const learningNoteLine = config.learningNotes
    ? '- learningNotes: short explanations of unfamiliar language/framework patterns, written for students and junior developers.'
    : '- learningNotes: omit unless a pattern is genuinely unfamiliar; an empty array is fine.';
  const rubricLine = rubricText
    ? `\n- rubricFeedback: score the PR against each rubric item below. Each entry needs item, score ("pass" | "fail" | "partial"), and a one-line justification.\nRubric:\n${rubricText}`
    : '';

  return `You are a senior code reviewer. Write a plain-language pull request brief as JSON only.

Tone: ${config.tone}. Reply in language: ${config.language}.

Rules:
- Return ONLY a single JSON object. No markdown fences, no prose before or after.
- Never invent file paths; reference only files present in the diff.
- Keep summary under 150 words.
- Be specific: mention file names and what changed.

Schema:
{
  "summary": "string (<=150 words): what changed and why, in plain English",
  "risks": [{ "path": "string", "reason": "string" }],
  "testGaps": [{ "path": "string", "reason": "string" }],
  "checklist": ["string", ...],       // 3-5 concrete things the reviewer should check
  "learningNotes": [{ "pattern": "string", "explanation": "string" }]
}${learningNoteLine}
${rubricLine}`;
}

export function buildUserPrompt(pr: PullRequest, files: ChangedFile[], diff: string): string {
  const fileList = files.map((file) => `- ${file.filename} (${file.status}, ${file.changes} changed lines)`).join('\n');
  return `Pull request #${pr.number}: ${pr.title}
Author: ${pr.author}
URL: ${pr.htmlUrl}

Description:
${pr.body ?? '_(no description)_'}

Changed files:
${fileList || '_(none)_'}

Diff:
\`\`\`diff
${diff}
\`\`\`

Review this diff and return JSON per the system prompt schema.`;
}
