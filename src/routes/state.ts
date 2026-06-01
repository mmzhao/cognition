import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  addRepo,
  deleteRepo,
  getDashboardState,
  getSessionById,
  liveDevinSessionsForRepo,
  reopenIssueForRetry,
  updateRepo,
  updateSession,
} from '../db/queries.js';
import * as devin from '../clients/devin.js';
import * as github from '../clients/github.js';
import { DASHBOARD_HTML } from '../ui/dashboard.js';

const AddRepoBody = z.object({
  owner: z.string().min(1),
  name: z.string().min(1),
  max_concurrent_sessions: z.coerce.number().int().positive(),
});

const state: FastifyPluginAsync = async (fastify) => {
  // Dashboard (single static page).
  fastify.get('/', async (_request, reply) => {
    reply.type('text/html');
    return DASHBOARD_HTML;
  });

  // Everything the dashboard needs in one payload (+ worker status).
  fastify.get('/api/state', async () => {
    const state = await getDashboardState(fastify.pg);
    return { ...state, polling: fastify.worker.status() };
  });

  // Trigger a cycle now (fire-and-forget; the dashboard reflects progress).
  fastify.post('/api/poll', async () => {
    void fastify.worker.pollNow();
    return { ok: true, ...fastify.worker.status() };
  });

  // Enable/disable automatic (scheduled) polling.
  fastify.post('/api/polling', async (request, reply) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(request.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'invalid body', details: parsed.error.flatten() };
    }
    fastify.worker.setAutoPoll(parsed.data.enabled);
    return fastify.worker.status();
  });

  // Register a repo to manage.
  fastify.post('/api/repos', async (request, reply) => {
    const parsed = AddRepoBody.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'invalid body', details: parsed.error.flatten() };
    }
    const { owner, name, max_concurrent_sessions } = parsed.data;
    const repo = await addRepo(fastify.pg, owner, name, max_concurrent_sessions);
    reply.code(201);
    return repo;
  });

  // Update a repo (enable/disable, change concurrency).
  const PatchRepoBody = z
    .object({
      enabled: z.boolean().optional(),
      max_concurrent_sessions: z.coerce.number().int().positive().optional(),
    })
    .refine((b) => b.enabled !== undefined || b.max_concurrent_sessions !== undefined, {
      message: 'nothing to update',
    });
  fastify.patch<{ Params: { id: string } }>('/api/repos/:id', async (request, reply) => {
    const parsed = PatchRepoBody.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'invalid body', details: parsed.error.flatten() };
    }
    const repo = await updateRepo(fastify.pg, request.params.id, {
      enabled: parsed.data.enabled,
      maxConcurrentSessions: parsed.data.max_concurrent_sessions,
    });
    if (!repo) {
      reply.code(404);
      return { error: 'repo not found' };
    }
    return repo;
  });

  // Remove a repo (issues + sessions cascade). Archives any live Devin sessions first.
  fastify.delete<{ Params: { id: string } }>('/api/repos/:id', async (request, reply) => {
    const live = await liveDevinSessionsForRepo(fastify.pg, request.params.id);
    for (const devinId of live) {
      try {
        await devin.archiveSession(devinId);
      } catch (err) {
        request.log.error(err, `archive ${devinId} on repo delete failed`);
      }
    }
    const deleted = await deleteRepo(fastify.pg, request.params.id);
    if (!deleted) {
      reply.code(404);
      return { error: 'repo not found' };
    }
    return { ok: true, archived: live.length };
  });

  // Manually archive a session (stops Devin watching the PR; frees a slot if it was running).
  fastify.post<{ Params: { id: string } }>('/api/sessions/:id/archive', async (request, reply) => {
    const session = await getSessionById(fastify.pg, request.params.id);
    if (!session) {
      reply.code(404);
      return { error: 'session not found' };
    }
    try {
      await devin.archiveSession(session.devin_session_id);
    } catch (err) {
      request.log.error(err, `archive ${session.devin_session_id} failed`);
    }
    // Close the PR too, if it's still open.
    let prClosed = false;
    if (session.pr_number && session.pr_state === 'open') {
      try {
        await github.closePullRequest(session.owner, session.name, session.pr_number);
        prClosed = true;
      } catch (err) {
        request.log.error(err, `close PR #${session.pr_number} on archive failed`);
      }
    }
    await updateSession(fastify.pg, session.id, {
      archived: true,
      ...(prClosed ? { prState: 'closed' } : {}),
    });
    return { ok: true };
  });

  // Re-run an issue: reopen it so the worker starts a fresh session next cycle.
  // Only allowed when the issue has no live session (its latest session is archived)
  // and it isn't completed.
  fastify.post<{ Params: { id: string } }>('/api/issues/:id/rerun', async (_request, reply) => {
    const reopened = await reopenIssueForRetry(fastify.pg, _request.params.id);
    if (!reopened) {
      reply.code(409);
      return { error: 'issue is not retryable (still has a live session, or is completed)' };
    }
    return { ok: true };
  });
};

export default state;
