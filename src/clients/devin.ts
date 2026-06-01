import { env } from '../config/env.js';

/**
 * Thin wrapper over the Devin v3 org-scoped API.
 * The provided `cog_` token is a v3 service-user key, so all calls are scoped
 * to `/v3/organizations/{org_id}`.
 * @see https://docs.devin.ai/api-reference/v3/sessions
 */
const BASE = `${env.DEVIN_API_BASE}/v3/organizations/${env.DEVIN_ORG_ID}`;

const HEADERS = {
  Authorization: `Bearer ${env.DEVIN_TOKEN}`,
  'Content-Type': 'application/json',
};

export interface CreateSessionInput {
  prompt: string;
  repos?: string[];
  tags?: string[];
  title?: string;
}

export interface CreateSessionResult {
  sessionId: string;
  url: string;
}

export async function createSession(
  input: CreateSessionInput,
): Promise<CreateSessionResult> {
  const body: Record<string, unknown> = { prompt: input.prompt };
  if (input.repos) body.repos = input.repos;
  if (input.tags) body.tags = input.tags;
  if (input.title) body.title = input.title;

  const res = await fetch(`${BASE}/sessions`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Devin createSession failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { session_id: string; url: string };
  return { sessionId: data.session_id, url: data.url };
}

export interface DevinSession {
  /** Raw Devin status: new | claimed | running | exit | error | suspended | resuming */
  status: string;
  statusDetail: string | null;
  /** URL of the first PR Devin opened, if any (the response has no PR number). */
  prUrl: string | null;
  acusConsumed: number | null;
}

export async function getSession(devinId: string): Promise<DevinSession> {
  const res = await fetch(`${BASE}/sessions/${devinId}`, { headers: HEADERS });
  if (!res.ok) {
    throw new Error(`Devin getSession ${devinId} failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as {
    status: string;
    status_detail?: string | null;
    pull_requests?: Array<{ pr_url: string; pr_state: string | null }>;
    acus_consumed?: number | null;
  };
  return {
    status: data.status,
    statusDetail: data.status_detail ?? null,
    prUrl: data.pull_requests?.[0]?.pr_url ?? null,
    acusConsumed: data.acus_consumed ?? null,
  };
}

/** Archive a session. Devin stops auto-responding to PR comments once archived. */
export async function archiveSession(devinId: string): Promise<void> {
  const res = await fetch(`${BASE}/sessions/${devinId}/archive`, {
    method: 'POST',
    headers: HEADERS,
  });
  if (!res.ok) {
    throw new Error(`Devin archiveSession ${devinId} failed: ${res.status} ${await res.text()}`);
  }
}

export interface LatestMessage {
  message: string;
  source: string; // 'devin' | 'user'
  createdAt: number; // unix seconds
  cursor: string | null; // resume point for the next fetch
}

/**
 * Fetch the most recent message. Messages are oldest-first and forward-only, so
 * we page from `afterCursor` (the last cursor we saw) to read only new messages.
 * Returns null when there is nothing new. Page count is bounded as a backstop.
 */
export async function getLatestMessage(
  devinId: string,
  afterCursor: string | null,
): Promise<LatestMessage | null> {
  let cursor = afterCursor;
  let latest: { message: string; source: string; created_at: number } | null = null;

  for (let page = 0; page < 25; page++) {
    const qs = new URLSearchParams({ first: '200' });
    if (cursor) qs.set('after', cursor);
    const res = await fetch(`${BASE}/sessions/${devinId}/messages?${qs.toString()}`, {
      headers: HEADERS,
    });
    if (!res.ok) {
      throw new Error(`Devin listMessages ${devinId} failed: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as {
      items: Array<{ message: string; source: string; created_at: number }>;
      end_cursor: string | null;
      has_next_page: boolean;
    };
    if (data.items.length > 0) {
      latest = data.items[data.items.length - 1]!;
      cursor = data.end_cursor;
    }
    if (!data.has_next_page || data.items.length === 0) break;
  }

  if (!latest) return null;
  return {
    message: latest.message,
    source: latest.source,
    createdAt: latest.created_at,
    cursor,
  };
}

/** Our normalized session lifecycle, persisted in the `sessions.status` column. */
export type SessionStatus =
  | 'running'
  | 'awaiting_review'
  | 'completed'
  | 'failed'
  | 'blocked';

// status_detail values that mean the session is idle, waiting on a human.
const WAITING_DETAILS = new Set([
  'waiting_for_user',
  'waiting_for_approval',
  'inactivity',
]);

// status_detail values that mean the session failed / hit a hard limit.
const FAILURE_DETAILS = new Set([
  'usage_limit_exceeded',
  'out_of_credits',
  'out_of_quota',
  'no_quota_allocation',
  'payment_declined',
  'org_usage_limit_exceeded',
  'total_session_limit_exceeded',
  'error',
]);

/**
 * Map raw Devin status + status_detail -> our lifecycle. `completed` is never
 * returned here; it is set by the reconcile step once the PR actually merges.
 *
 * Note: Devin keeps `status: running` while a finished session sits waiting for
 * a human (`status_detail: waiting_for_user`). We must consult `status_detail`,
 * or such a session would count as actively-running forever and block the cap.
 */
export function normalizeStatus(
  raw: string,
  detail: string | null,
  hasPr: boolean,
): SessionStatus {
  if (raw === 'error') return 'failed';
  if (detail && FAILURE_DETAILS.has(detail)) return 'failed';

  // Idle, waiting on a human → not actively working (frees a concurrency slot).
  if (detail && WAITING_DETAILS.has(detail)) {
    return hasPr ? 'awaiting_review' : 'blocked';
  }

  // Devin finished its turn.
  if (raw === 'exit' || detail === 'finished') {
    return hasPr ? 'awaiting_review' : 'failed';
  }

  if (raw === 'suspended') {
    return hasPr ? 'awaiting_review' : 'blocked';
  }

  // new / claimed / running / resuming, actively working.
  return 'running';
}
