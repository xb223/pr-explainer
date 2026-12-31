# pr-explainer

A GitHub Action that automatically posts a plain-language review brief on every pull request — and updates it on every push.

## What it posts

A single comment on each pull request with:

1. **Summary** — what changed and why, in plain English (max 150 words).
2. **Risk flags** — changes touching auth, database migrations, dependencies, CI/config, or secrets.
3. **Test gaps** — changed source files with no matching test changes.
4. **Review checklist** — 3–5 concrete things the reviewer should check.
5. **Learning notes** — short explanations of unfamiliar patterns (students/junior developers; optional).

The comment carries a hidden marker (`<!-- pr-explainer -->`) so subsequent pushes **update** the same comment instead of posting new ones.

## Installation & Setup

Follow these steps to add pr-explainer to your repository.

### Step 1: Add the workflow file

Create `.github/workflows/pr-explainer.yml` in your repository:

```yaml
name: 'pr-explainer'
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write
jobs:
  explain:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          # Optional LLM (OpenAI-compatible):
          llm-api-key: ${{ secrets.LLM_API_KEY }}
          llm-base-url: ${{ secrets.LLM_BASE_URL }}   # defaults to https://api.openai.com/v1
          model: ${{ secrets.LLM_MODEL }}              # defaults to gpt-4o-mini
          config-path: ${{ secrets.PREXPLAINER_CONFIG_PATH }}
```

### Step 2: Add LLM API key (optional)

pr-explainer works without an LLM key — it will post static-check results only. To get AI-powered summaries and learning notes:

1. Get an API key from an OpenAI-compatible provider (OpenAI, OpenRouter, or a self-hosted endpoint).
2. In your GitHub repo, go to **Settings → Secrets and variables → Actions → New repository secret**.
3. Add `LLM_API_KEY` with your API key value.
4. Optionally add `LLM_BASE_URL` (default: `https://api.openai.com/v1`) and `LLM_MODEL` (default: `gpt-4o-mini`).

> **Forks:** GitHub Actions secrets are not available to forked PRs. pr-explainer detects this and falls back to static checks only, noting it in the comment.

### Step 3: Add configuration (optional)

Copy `.prexplainer.yml.example` to `.prexplainer.yml` at your repo root and edit it:

```bash
cp .prexplainer.yml.example .prexplainer.yml
```

Adjust `tone`, `language`, `learning_notes`, `skip_drafts`, `ignore_paths`, `risky_paths`, and `max_diff_tokens` as needed. Action inputs override these values.

### Step 4: Test it

1. Commit and push the workflow file and config.
2. Open a pull request (or push to an existing branch).
3. Within a minute, pr-explainer posts a comment on the PR.
4. Push more commits to the same branch — the comment is **updated** in place, not duplicated.

### Step 5: Verify the output

Check that the comment includes:

- **Summary** — plain-language explanation of what changed
- **Risk flags** — any migrations, dependency, CI, auth, or secret changes
- **Test gaps** — source files changed without matching test updates
- **Review checklist** — concrete items for the reviewer
- **Learning notes** — beginner-friendly explanations (if enabled)


## Inputs

| Input | Required | Default | Description |
|---|---|---|---|
| `github-token` | Yes | — | `secrets.GITHUB_TOKEN` |
| `llm-api-key` | No | — | LLM API key. Omit it (forks often can't access secrets) to use static checks only. |
| `llm-base-url` | No | `https://api.openai.com/v1` | OpenAI-compatible `/chat/completions` endpoint. |
| `model` | No | `gpt-4o-mini` | LLM model name. |
| `config-path` | No | `` | Path to `.prexplainer.yml` (defaults to repo root). |

## Configuration (`.prexplainer.yml`)

Optional file at the repo root. Action inputs override these values.

```yaml
tone: beginner            # beginner | expert
language: en              # en | th | any language name
learning_notes: true      # include short explanations for students/juniors
skip_drafts: true         # skip pull requests in draft mode
ignore_paths:             # excluded from LLM analysis and static checks
  - "**/*.lock"
  - "dist/**"
  - "build/**"
  - "*.min.js"
risky_paths:              # additional paths treated as risky
  - "src/payments/**"
max_diff_tokens: 12000    # LLM token budget per diff chunk
rubric: null              # optional path to a grading rubric (student mode)
```

### Student mode (rubric)

If `rubric` points to a rubric file in the repo, the LLM adds a **"Rubric feedback"** section scoring the PR against each rubric item (`pass` / `fail` / `partial`) with a one-line justification.

## How it works

1. **Trigger**: `pull_request` opened / synchronize / reopened / ready_for_review. Drafts are skipped when `skip_drafts: true` (default).
2. **Fetch**: PR description, changed-file list, and patches via the GitHub REST API (no full diff logging).
3. **Static checks** (pure functions, no LLM):
   - Risky paths: `migrations/`, `package.json`/lockfiles, `Dockerfile`, `.github/workflows/`, `.env*`, `auth/**`, `security/**`, plus configured `risky_paths`.
   - Test gaps: changed source files with no changed file matching `*.test.*`, `*.spec.*`, `tests/`, or `__tests__/`.
   - Secret patterns (AWS keys, private-key headers, generic token assignments): only the file and line are reported — **never the secret value**.
4. **LLM step** (when `llm-api-key` is set): ignored files are filtered, the diff is chunked by file within a token budget, each chunk is summarized with a strict-JSON prompt, results are merged and deduplicated, and invalid JSON is retried once. Output is validated with zod.
5. **Merge**: LLM results are merged with static-check results and deduplicated.
6. **Post**: Markdown is rendered, trimmed to stay under GitHub's 65,536-character limit, and posted or updated using the `<!-- pr-explainer -->` marker.

### Forked PRs

Secrets may be unavailable on forks. When `llm-api-key` is missing, the action falls back to static checks only and says so in the comment — it never fails the PR.

### Failure behavior

The action fails softly: if the LLM step fails, a static-checks-only comment is still posted with a notice. Only hard errors (missing token, GitHub API failures) mark the run as failed. Secrets and full diffs are never logged.

## Sample comment output

```markdown
<!-- pr-explainer -->

## 🤖 PR explainer — #42 Fix login flow
Author: dev · [Open PR](https://github.com/octo/repo/pull/42)

### Summary
Fixed the login flow by resetting the session after a failed OAuth callback.
(under 150 words, plain English)

### Risk flags
- 🔴 **src/auth.ts** — Authentication-related code changed
- 🟡 **migrations/012_add_sessions.sql** — Database migration — review schema changes
- 🟡 **package.json** — Dependency manifest changed

### Test gaps
- **src/auth.ts** — No matching test file changed

### Review checklist
- [ ] Review each flagged risky path before merging
- [ ] Add tests for the changed source files
- [ ] Verify CI passes on this branch
- [ ] Confirm the migration is backward compatible

### Learning notes
- **OAuth state parameter:** Prevents CSRF on the authorization endpoint; verify it is validated on callback.

---
Generated by [pr-explainer](https://github.com/marketplace/actions/pr-explainer).
```

## Privacy notes

- Only the diff of changed, non-ignored files is sent to the LLM (bounded by `max_diff_tokens` per chunk).
- Lockfiles, generated files, minified assets, and any `ignore_paths` are stripped before the LLM call.
- Secret **values** are never scanned for content and never transmitted; static secret detection reports file + line only.
- Full diffs and secrets are never written to action logs.
- You control the endpoint via `llm-base-url`, so you can point it at a self-hosted or internal proxy instead of OpenAI.

## Cost tips

- Set `skip_drafts: true` (default) to avoid paying for draft churn.
- Tune `max_diff_tokens` (default 12000) for large diffs; each chunk is one LLM call.
- Use `ignore_paths` to exclude lockfiles, generated code, and minified bundles.
- Use a cheaper model (`gpt-4o-mini` default) via `model` or a self-hosted OpenAI-compatible endpoint via `llm-base-url`.
- Omit `llm-api-key` entirely for static-checks-only reviews (zero LLM cost).

## Development

```bash
npm install        # install dependencies
npm run lint       # eslint
npm test           # vitest
npm run build      # bundle dist/ with ncc (verify before committing)
```

CI lints, tests, builds, and verifies that `dist/` is up to date.

## License

MIT