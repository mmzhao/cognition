import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';
import * as devin from '../clients/devin.js';
import * as github from '../clients/github.js';
import * as q from '../db/queries.js';

export interface Worker {
  /** Run one cycle now. Coalesces with any in-flight cycle (no overlap). */
  pollNow(): Promise<void>;
  /** Turn scheduled (automatic) polling on/off. `pollNow()` still works when off. */
  setAutoPoll(enabled: boolean): void;
  status(): { autoPoll: boolean; polling: boolean };
}

declare module 'fastify' {
  interface FastifyInstance {
    worker: Worker;
  }
}

/**
 * Background poller. One cycle, in order:
 *   1. pollIssues        — record new/closed GitHub issues per repo
 *   2. reconcileSessions — sync Devin status + PR merge state, archive on merge
 *   3. startSessions     — fill free concurrency slots with new Devin sessions
 *
 * Cycles never overlap: a scheduled tick and a manual "poll now" share one
 * in-flight run. Each cycle is wrapped so a transient error can't kill the loop.
 */
export function startWorker(app: FastifyInstance): Worker {
  let autoPoll = true;
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let timer: NodeJS.Timeout;

  const runCycle = async (): Promise<void> => {
    await pollIssues(app);
    await reconcileSessions(app);
    await startSessions(app);
  };

  // Coalesce concurrent triggers into a single run.
  const trigger = (): Promise<void> => {
    if (inFlight) return inFlight;
    inFlight = runCycle()
      .catch((err) => app.log.error(err, 'worker cycle failed'))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  // The timer always ticks; when auto-poll is off, the tick is a no-op, so
  // re-enabling resumes on the next interval without rescheduling logic.
  const scheduleNext = (): void => {
    if (stopped) return;
    timer = setTimeout(async () => {
      if (autoPoll) await trigger();
      scheduleNext();
    }, env.POLL_INTERVAL_MS);
  };

  // Hooks must be registered during setup (before the server starts listening).
  app.addHook('onReady', async () => {
    if (autoPoll) void trigger(); // first cycle right away
    scheduleNext();
    app.log.info(`worker started (poll interval ${env.POLL_INTERVAL_MS}ms)`);
  });

  app.addHook('onClose', async () => {
    stopped = true;
    clearTimeout(timer);
  });

  return {
    pollNow: () => trigger(),
    setAutoPoll: (enabled: boolean) => {
      autoPoll = enabled;
      app.log.info(`auto-poll ${enabled ? 'enabled' : 'disabled'}`);
    },
    status: () => ({ autoPoll, polling: inFlight != null }),
  };
}

async function pollIssues(app: FastifyInstance): Promise<void> {
  const repos = await q.listEnabledRepos(app.pg);
  for (const repo of repos) {
    const since = repo.last_polled_at?.toISOString() ?? null;
    const polledAt = new Date();
    let issues;
    try {
      issues = await github.listIssues(repo.owner, repo.name, since);
    } catch (err) {
      app.log.error(err, `listIssues failed for ${repo.owner}/${repo.name}`);
      continue;
    }

    for (const issue of issues) {
      const externalId = String(issue.number);
      if (issue.state === 'open') {
        await q.upsertOpenIssue(app.pg, repo.id, externalId, issue.title);
        continue;
      }
      // Closed on GitHub (e.g. a merged PR auto-closed it): complete our record
      // and archive any still-live session so Devin stops watching the PR.
      const tracked = await q.getTrackedIssue(app.pg, repo.id, externalId);
      if (!tracked || tracked.status === 'completed') continue;
      const live = await q.liveSessionForIssue(app.pg, tracked.id);
      if (live) {
        await archive(app, live.devin_session_id);
        await q.updateSession(app.pg, live.id, { status: 'completed', archived: true });
      }
      await q.markIssueCompleted(app.pg, tracked.id);
    }

    await q.setRepoPolledAt(app.pg, repo.id, polledAt);
  }
}

async function reconcileSessions(app: FastifyInstance): Promise<void> {
  const sessions = await q.nonArchivedSessions(app.pg);
  for (const s of sessions) await reconcileSession(app, s);
}

/** Pull the latest message for a session (incrementally, from the stored cursor). */
async function latestMessagePatch(
  app: FastifyInstance,
  s: q.ActiveSession,
): Promise<Pick<q.SessionUpdate, 'lastMessage' | 'lastMessageAt' | 'lastMessageCursor'>> {
  try {
    const msg = await devin.getLatestMessage(s.devin_session_id, s.last_message_cursor);
    if (msg) {
      return {
        lastMessage: msg.message,
        lastMessageAt: new Date(msg.createdAt * 1000),
        lastMessageCursor: msg.cursor ?? undefined,
      };
    }
  } catch (err) {
    app.log.error(err, `getLatestMessage ${s.devin_session_id} failed`);
  }
  return {};
}

async function reconcileSession(app: FastifyInstance, s: q.ActiveSession): Promise<void> {
  let session;
  try {
    session = await devin.getSession(s.devin_session_id);
  } catch (err) {
    app.log.error(err, `getSession ${s.devin_session_id} failed`);
    return;
  }

  const prNumber = github.prNumberFromUrl(session.prUrl);
  let status = devin.normalizeStatus(session.status, session.statusDetail, session.prUrl != null);
  let prState: string | null = session.prUrl ? 'open' : null;
  let archived = false;
  let completedIssue = false;

  if (prNumber != null) {
    try {
      const pr = await github.getPullRequest(s.owner, s.name, prNumber);
      if (pr.merged) {
        prState = 'merged';
        status = 'completed';
        archived = true;
        completedIssue = true;
      } else if (pr.state === 'closed') {
        prState = 'closed';
        status = 'failed';
        archived = true;
      } else {
        prState = pr.state;
      }
    } catch (err) {
      app.log.error(err, `getPullRequest ${s.owner}/${s.name}#${prNumber} failed`);
    }
  }

  if (archived) await archive(app, s.devin_session_id);

  await q.updateSession(app.pg, s.id, {
    status,
    statusDetail: session.statusDetail,
    prNumber,
    prState,
    acusConsumed: session.acusConsumed,
    archived,
    ...(await latestMessagePatch(app, s)),
  });
  if (completedIssue) await q.markIssueCompleted(app.pg, s.issue_id);
}

async function startSessions(app: FastifyInstance): Promise<void> {
  const repos = await q.listEnabledRepos(app.pg);
  for (const repo of repos) {
    let claimed: q.ClaimedIssue[];
    try {
      claimed = await app.pg.transact((client) => q.claimOpenIssues(client, repo));
    } catch (err) {
      app.log.error(err, `claiming issues failed for ${repo.owner}/${repo.name}`);
      continue;
    }

    for (const issue of claimed) {
      const slug = `${repo.owner}/${repo.name}`;
      const issueUrl = `https://github.com/${slug}/issues/${issue.external_id}`;
      const prompt =
        `Resolve GitHub issue #${issue.external_id} in ${slug}: ${issue.title} (${issueUrl}). ` +
        `Open a pull request against ${slug} that resolves it and references it with ` +
        `"Closes #${issue.external_id}". Do not merge it — leave it for human review.`;
      try {
        const created = await devin.createSession({
          prompt,
          repos: [slug],
          tags: ['managed', `repo:${slug}`, `issue:#${issue.external_id}`],
          title: `${slug}#${issue.external_id}: ${issue.title}`,
        });
        await q.insertSession(app.pg, issue.id, created.sessionId, created.url);
        app.log.info(`started session ${created.sessionId} for ${slug}#${issue.external_id}`);
      } catch (err) {
        app.log.error(err, `createSession failed for ${slug}#${issue.external_id}`);
        await q.revertIssueToOpen(app.pg, issue.id); // release the claim for a later retry
      }
    }
  }
}

/** Best-effort Devin archive: log but don't throw (DB state is the source of truth). */
async function archive(app: FastifyInstance, devinSessionId: string): Promise<void> {
  try {
    await devin.archiveSession(devinSessionId);
  } catch (err) {
    app.log.error(err, `archiveSession ${devinSessionId} failed`);
  }
}
