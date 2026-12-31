import { getOctokit, context } from '@actions/github';

export interface ChangedFile {
  filename: string;
  previousFilename: string | null;
  status: 'added' | 'removed' | 'modified' | 'renamed';
  additions: number;
  deletions: number;
  changes: number;
  patch: string | null;
}

export interface PullRequest {
  number: number;
  title: string;
  body: string | null;
  draft: boolean;
  htmlUrl: string;
  author: string;
}

export interface CommentRef {
  id: number;
  body: string;
}

export interface GitHubClient {
  getPullRequest(): Promise<PullRequest>;
  listChangedFiles(): Promise<ChangedFile[]>;
  getDiff(): Promise<string>;
  listComments(): Promise<CommentRef[]>;
  createComment(body: string): Promise<number>;
  updateComment(id: number, body: string): Promise<void>;
}

export function createGitHubClient(token: string): GitHubClient {
  const octokit = getOctokit(token);
  const { owner, repo } = context.repo;
  const pullRequest = context.payload.pull_request;
  const issue = context.payload.issue;
  const prNumber = pullRequest?.number ?? issue?.number;
  if (!prNumber) {
    throw new Error('Could not determine pull request number from event context');
  }
  return new OctokitClient(octokit, owner, repo, prNumber);
}

class OctokitClient implements GitHubClient {
  private readonly octokit: ReturnType<typeof getOctokit>;
  private readonly owner: string;
  private readonly repo: string;
  private readonly prNumber: number;

  constructor(octokit: ReturnType<typeof getOctokit>, owner: string, repo: string, prNumber: number) {
    this.octokit = octokit;
    this.owner = owner;
    this.repo = repo;
    this.prNumber = prNumber;
  }

  async getPullRequest(): Promise<PullRequest> {
    const { data } = await this.octokit.rest.pulls.get({
      owner: this.owner,
      repo: this.repo,
      pull_number: this.prNumber,
    });
    return {
      number: data.number,
      title: data.title,
      body: data.body ?? null,
      draft: Boolean(data.draft),
      htmlUrl: data.html_url,
      author: data.user?.login ?? 'unknown',
    };
  }

  async listChangedFiles(): Promise<ChangedFile[]> {
    const files: ChangedFile[] = [];
    for await (const response of this.octokit.paginate.iterator(this.octokit.rest.pulls.listFiles, {
      owner: this.owner,
      repo: this.repo,
      pull_number: this.prNumber,
      per_page: 100,
    })) {
      for (const file of response.data) {
        files.push({
          filename: file.filename,
          previousFilename: file.previous_filename ?? null,
          status: file.status as ChangedFile['status'],
          additions: file.additions,
          deletions: file.deletions,
          changes: file.changes,
          patch: file.patch ?? null,
        });
      }
    }
    return files;
  }

  async getDiff(): Promise<string> {
    const files = await this.listChangedFiles();
    const parts: string[] = [];
    for (const file of files) {
      if (file.patch) {
        parts.push(`diff --git a/${file.filename} b/${file.filename}`);
        parts.push(file.patch);
      }
    }
    return parts.join('\n');
  }

  async listComments(): Promise<CommentRef[]> {
    const { data } = await this.octokit.rest.issues.listComments({
      owner: this.owner,
      repo: this.repo,
      issue_number: this.prNumber,
      per_page: 100,
    });
    return data.map((comment) => ({ id: comment.id, body: comment.body ?? '' }));
  }

  async createComment(body: string): Promise<number> {
    const { data } = await this.octokit.rest.issues.createComment({
      owner: this.owner,
      repo: this.repo,
      issue_number: this.prNumber,
      body,
    });
    return data.id;
  }

  async updateComment(id: number, body: string): Promise<void> {
    await this.octokit.rest.issues.updateComment({
      owner: this.owner,
      repo: this.repo,
      comment_id: id,
      body,
    });
  }
}
