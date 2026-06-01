import Fastify, { type FastifyInstance } from 'fastify';
import { env } from './config/env.js';
import dbPlugin from './plugins/db.js';
import health from './routes/health.js';
import state from './routes/state.js';
import { startWorker } from './worker/loop.js';

export function buildApp(): FastifyInstance {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'development'
        ? { transport: { target: 'pino-pretty' } }
        : true,
  });

  // Plugins
  app.register(dbPlugin);

  // Routes
  app.register(health);
  app.register(state);

  // Register the poll/reconcile/dispatch loop (its onReady hook starts it once
  // plugins are loaded, before the server begins listening). Exposed as
  // `app.worker` so routes can trigger/toggle it.
  app.decorate('worker', startWorker(app));

  return app;
}
