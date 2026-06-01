import { v7 as uuidv7 } from 'uuid';
import type { QueryResult, QueryResultRow } from 'pg';
import type { SessionStatus } from '../clients/devin.js';

/**
 * Anything with a `query` method: the `fastify.pg` pool namespace or a
 * transaction client from `fastify.pg.transact`.
 */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface Repo {
  id: string;
  owner: string;
  name: string;
  max_concurrent_sessions: number;
  enabled: boolean;
  last_polled_at: Date | null;
  created_at: Date;
}

export interface ClaimedIssue {
  id: string;
  external_id: string;
  title: string;
}

// --- Repos ---

export async function listEnabledRepos(db: Queryable): Promise<Repo[]> {
  const res = await db.query<Repo>(
    'SELECT * FROM repos WHERE enabled = true ORDER BY created_at',
  );
  return res.rows;
}

export async function addRepo(
  db: Queryable,
  owner: string,
  name: string,
  maxConcurrentSessions: number,
): Promise<Repo> {
  const res = await db.query<Repo>(
    `INSERT INTO repos (id, owner, name, max_concurrent_sessions)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [uuidv7(), owner, name, maxConcurrentSessions],
  );
  return res.rows[0]!;
}

export async function setRepoPolledAt(
  db: Queryable,
  repoId: string,
  when: Date,
): Promise<void> {
  await db.query('UPDATE repos SET last_polled_at = $2 WHERE id = $1', [
    repoId,
    when,
  ]);
}

export async function updateRepo(
  db: Queryable,
  id: string,
  patch: { enabled?: boolean; maxConcurrentSessions?: number },
): Promise<Repo | null> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  const add = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.enabled !== undefined) add('enabled', patch.enabled);
  if (patch.maxConcurrentSessions !== undefined)
    add('max_concurrent_sessions', patch.maxConcurrentSessions);
  if (sets.length === 0) return null;
  const res = await db.query<Repo>(
    `UPDATE repos SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    params,
  );
  return res.rows[0] ?? null;
}

/** Devin session ids for a repo's un-archived sessions (archive these before deleting). */
export async function liveDevinSessionsForRepo(
  db: Queryable,
  repoId: string,
): Promise<string[]> {
  const res = await db.query<{ devin_session_id: string }>(
    `SELECT s.devin_session_id
     FROM sessions s
     JOIN issues i ON i.id = s.issue_id
     WHERE i.repo_id = $1 AND s.archived = false`,
    [repoId],
  );
  return res.rows.map((r) => r.devin_session_id);
}

/** Delete a repo; issues + sessions cascade via FK. */
export async function deleteRepo(db: Queryable, id: string): Promise<boolean> {
  const res = await db.query('DELETE FROM repos WHERE id = $1', [id]);
  return (res.rowCount ?? 0) > 0;
}

// --- Issues ---

/** Insert a newly-seen open issue, or refresh the title of one we already track. */
export async function upsertOpenIssue(
  db: Queryable,
  repoId: string,
  externalId: string,
  title: string,
): Promise<void> {
  await db.query(
    `INSERT INTO issues (id, repo_id, external_id, title)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (repo_id, external_id)
     DO UPDATE SET title = EXCLUDED.title, updated_at = now()`,
    [uuidv7(), repoId, externalId, title],
  );
}

export async function getTrackedIssue(
  db: Queryable,
  repoId: string,
  externalId: string,
): Promise<{ id: string; status: string } | null> {
  const res = await db.query<{ id: string; status: string }>(
    'SELECT id, status FROM issues WHERE repo_id = $1 AND external_id = $2',
    [repoId, externalId],
  );
  return res.rows[0] ?? null;
}

export async function markIssueCompleted(
  db: Queryable,
  issueId: string,
): Promise<void> {
  await db.query(
    `UPDATE issues SET status = 'completed', updated_at = now() WHERE id = $1`,
    [issueId],
  );
}

export async function revertIssueToOpen(
  db: Queryable,
  issueId: string,
): Promise<void> {
  await db.query(
    `UPDATE issues SET status = 'open', updated_at = now() WHERE id = $1`,
    [issueId],
  );
}

// --- Sessions ---

export interface ActiveSession {
  id: string;
  devin_session_id: string;
  issue_id: string;
  owner: string;
  name: string;
  last_message_cursor: string | null;
}

/** All un-archived sessions, joined to their repo (for the GitHub PR lookup). */
export async function nonArchivedSessions(
  db: Queryable,
): Promise<ActiveSession[]> {
  const res = await db.query<ActiveSession>(
    `SELECT s.id, s.devin_session_id, s.issue_id, s.last_message_cursor, r.owner, r.name
     FROM sessions s
     JOIN issues i ON i.id = s.issue_id
     JOIN repos  r ON r.id = i.repo_id
     WHERE s.archived = false`,
  );
  return res.rows;
}

export interface SessionLookup {
  id: string;
  devin_session_id: string;
  archived: boolean;
  issue_id: string;
  pr_number: number | null;
  pr_state: string | null;
  owner: string;
  name: string;
}

/** Look up a session by our row id, joined to its repo (for action endpoints). */
export async function getSessionById(
  db: Queryable,
  id: string,
): Promise<SessionLookup | null> {
  const res = await db.query<SessionLookup>(
    `SELECT s.id, s.devin_session_id, s.archived, s.issue_id, s.pr_number, s.pr_state,
            r.owner, r.name
     FROM sessions s
     JOIN issues i ON i.id = s.issue_id
     JOIN repos  r ON r.id = i.repo_id
     WHERE s.id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
}

/**
 * Reopen an issue for a fresh attempt, but only if it has no live (un-archived)
 * session and isn't already completed. Returns true if it was reopened.
 */
export async function reopenIssueForRetry(
  db: Queryable,
  issueId: string,
): Promise<boolean> {
  const res = await db.query(
    `UPDATE issues SET status = 'open', updated_at = now()
     WHERE id = $1
       AND status <> 'completed'
       AND NOT EXISTS (
         SELECT 1 FROM sessions s WHERE s.issue_id = issues.id AND s.archived = false
       )`,
    [issueId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function insertSession(
  db: Queryable,
  issueId: string,
  devinSessionId: string,
  devinUrl: string,
): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, issue_id, devin_session_id, devin_url, status)
     VALUES ($1, $2, $3, $4, 'running')`,
    [uuidv7(), issueId, devinSessionId, devinUrl],
  );
}

export interface SessionUpdate {
  status?: SessionStatus;
  statusDetail?: string | null;
  prNumber?: number | null;
  prState?: string | null;
  acusConsumed?: number | null;
  archived?: boolean;
  lastMessage?: string | null;
  lastMessageAt?: Date | null;
  lastMessageCursor?: string | null;
}

export async function updateSession(
  db: Queryable,
  sessionId: string,
  patch: SessionUpdate,
): Promise<void> {
  const sets: string[] = ['updated_at = now()'];
  const params: unknown[] = [sessionId];
  const add = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.status !== undefined) add('status', patch.status);
  if (patch.statusDetail !== undefined) add('status_detail', patch.statusDetail);
  if (patch.prNumber !== undefined) add('pr_number', patch.prNumber);
  if (patch.prState !== undefined) add('pr_state', patch.prState);
  if (patch.acusConsumed !== undefined) add('acus_consumed', patch.acusConsumed);
  if (patch.archived !== undefined) add('archived', patch.archived);
  if (patch.lastMessage !== undefined) add('last_message', patch.lastMessage);
  if (patch.lastMessageAt !== undefined) add('last_message_at', patch.lastMessageAt);
  if (patch.lastMessageCursor !== undefined) add('last_message_cursor', patch.lastMessageCursor);
  await db.query(
    `UPDATE sessions SET ${sets.join(', ')} WHERE id = $1`,
    params,
  );
}

/** The un-archived session for an issue, if one exists. */
export async function liveSessionForIssue(
  db: Queryable,
  issueId: string,
): Promise<{ id: string; devin_session_id: string } | null> {
  const res = await db.query<{ id: string; devin_session_id: string }>(
    `SELECT id, devin_session_id FROM sessions
     WHERE issue_id = $1 AND archived = false`,
    [issueId],
  );
  return res.rows[0] ?? null;
}

/**
 * Atomically claim up to `max_concurrent_sessions - running` open issues for a
 * repo: locks the repo row, counts actively-running sessions, and flips the
 * chosen issues to `in_progress`. Returns the claimed issues so the caller can
 * create Devin sessions for them. No network calls happen under the lock.
 * Run inside `fastify.pg.transact`.
 */
export async function claimOpenIssues(
  client: Queryable,
  repo: Repo,
): Promise<ClaimedIssue[]> {
  // Serialize session creation for this repo.
  await client.query('SELECT id FROM repos WHERE id = $1 FOR UPDATE', [repo.id]);

  const countRes = await client.query<{ running: number }>(
    `SELECT count(*)::int AS running
     FROM sessions s
     JOIN issues i ON i.id = s.issue_id
     WHERE i.repo_id = $1 AND s.status = 'running' AND s.archived = false`,
    [repo.id],
  );
  const running = countRes.rows[0]?.running ?? 0;
  const slots = repo.max_concurrent_sessions - running;
  if (slots <= 0) return [];

  const res = await client.query<ClaimedIssue>(
    `UPDATE issues SET status = 'in_progress', updated_at = now()
     WHERE id IN (
       SELECT id FROM issues
       WHERE repo_id = $1 AND status = 'open'
       ORDER BY created_at
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, external_id, title`,
    [repo.id, slots],
  );
  return res.rows;
}

// --- Dashboard ---

export interface DashboardState {
  repos: Array<{
    id: string;
    owner: string;
    name: string;
    max_concurrent_sessions: number;
    enabled: boolean;
    running: number;
    last_polled_at: Date | null;
  }>;
  issues: Array<{
    id: string;
    owner: string;
    name: string;
    external_id: string;
    title: string;
    status: string;
    retryable: boolean;
    updated_at: Date;
  }>;
  sessions: Array<{
    id: string;
    owner: string;
    name: string;
    external_id: string;
    devin_url: string;
    status: string;
    status_detail: string | null;
    pr_number: number | null;
    pr_state: string | null;
    archived: boolean;
    last_message: string | null;
    last_message_at: Date | null;
    updated_at: Date;
  }>;
}

export async function getDashboardState(db: Queryable): Promise<DashboardState> {
  const repos = await db.query<DashboardState['repos'][number]>(
    `SELECT r.id, r.owner, r.name, r.max_concurrent_sessions, r.enabled, r.last_polled_at,
            count(s.id) FILTER (WHERE s.status = 'running' AND s.archived = false)::int AS running
     FROM repos r
     LEFT JOIN issues i   ON i.repo_id = r.id
     LEFT JOIN sessions s ON s.issue_id = i.id
     GROUP BY r.id
     ORDER BY r.owner, r.name`,
  );
  const issues = await db.query<DashboardState['issues'][number]>(
    `SELECT i.id, r.owner, r.name, i.external_id, i.title, i.status, i.updated_at,
            (i.status = 'in_progress'
             AND NOT EXISTS (
               SELECT 1 FROM sessions s WHERE s.issue_id = i.id AND s.archived = false
             )) AS retryable
     FROM issues i JOIN repos r ON r.id = i.repo_id
     ORDER BY i.updated_at DESC`,
  );
  const sessions = await db.query<DashboardState['sessions'][number]>(
    `SELECT s.id, r.owner, r.name, i.external_id, s.devin_url, s.status, s.status_detail,
            s.pr_number, s.pr_state, s.archived, s.last_message, s.last_message_at, s.updated_at
     FROM sessions s
     JOIN issues i ON i.id = s.issue_id
     JOIN repos  r ON r.id = i.repo_id
     ORDER BY s.archived ASC, s.updated_at DESC`,
  );
  return { repos: repos.rows, issues: issues.rows, sessions: sessions.rows };
}
