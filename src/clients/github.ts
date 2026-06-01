import { env } from '../config/env.js';

/**
 * Thin wrapper over the GitHub REST API using the built-in `fetch`.
 * Authenticated with a PAT (`GITHUB_TOKEN`).
 */
const API = 'https://api.github.com';

const HEADERS = {
  Authorization: `Bearer ${env.GITHUB_TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'cognition-issue-bot',
};

export interface GitHubIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
}

/** Extract the `rel="next"` URL from a GitHub `Link` header, if present. */
function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1]!;
  }
  return null;
}

/**
 * List issues for a repo, following `Link` pagination. Uses `state=all` so we
 * also see issues that were recently closed (so the loop can mark them done),
 * and filters out pull requests (the issues endpoint returns those too).
 */
export async function listIssues(
  owner: string,
  name: string,
  since?: string | null,
): Promise<GitHubIssue[]> {
  const params = new URLSearchParams({
    state: 'all',
    per_page: '100',
    sort: 'updated',
    direction: 'asc',
  });
  if (since) params.set('since', since);

  let url: string | null = `${API}/repos/${owner}/${name}/issues?${params.toString()}`;
  const issues: GitHubIssue[] = [];

  while (url) {
    const res: Response = await fetch(url, { headers: HEADERS });
    if (!res.ok) {
      throw new Error(
        `GitHub listIssues ${owner}/${name} failed: ${res.status} ${await res.text()}`,
      );
    }
    const page = (await res.json()) as Array<Record<string, unknown>>;
    for (const item of page) {
      if ('pull_request' in item) continue; // skip PRs
      issues.push({
        number: item.number as number,
        title: item.title as string,
        state: item.state as 'open' | 'closed',
      });
    }
    url = nextLink(res.headers.get('link'));
  }
  return issues;
}

export interface PullRequestStatus {
  merged: boolean;
  state: 'open' | 'closed';
}

export async function getPullRequest(
  owner: string,
  name: string,
  number: number,
): Promise<PullRequestStatus> {
  const res = await fetch(`${API}/repos/${owner}/${name}/pulls/${number}`, {
    headers: HEADERS,
  });
  if (!res.ok) {
    throw new Error(
      `GitHub getPullRequest ${owner}/${name}#${number} failed: ${res.status} ${await res.text()}`,
    );
  }
  const pr = (await res.json()) as {
    merged?: boolean;
    merged_at?: string | null;
    state: 'open' | 'closed';
  };
  return { merged: pr.merged ?? pr.merged_at != null, state: pr.state };
}

/** Close a pull request (without merging). Requires the PAT to have PR write access. */
export async function closePullRequest(
  owner: string,
  name: string,
  number: number,
): Promise<void> {
  const res = await fetch(`${API}/repos/${owner}/${name}/pulls/${number}`, {
    method: 'PATCH',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: 'closed' }),
  });
  if (!res.ok) {
    throw new Error(
      `GitHub closePullRequest ${owner}/${name}#${number} failed: ${res.status} ${await res.text()}`,
    );
  }
}

/** Parse the PR number out of a GitHub PR URL (Devin gives us the URL, not the number). */
export function prNumberFromUrl(url: string | null): number | null {
  if (!url) return null;
  const match = url.match(/\/pull\/(\d+)/);
  return match ? Number(match[1]) : null;
}
