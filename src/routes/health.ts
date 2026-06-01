import type { FastifyPluginAsync } from 'fastify';

const health: FastifyPluginAsync = async (fastify) => {
  // Liveness: is the process up?
  fastify.get('/health', async () => {
    return { status: 'ok', uptime: process.uptime() };
  });

  // Readiness: can we reach the database?
  fastify.get('/health/db', async (request, reply) => {
    try {
      const result = await fastify.pg.query<{ now: Date }>('SELECT now()');
      return { status: 'ok', time: result.rows[0]?.now };
    } catch (err) {
      request.log.error(err, 'database health check failed');
      reply.code(503);
      return { status: 'error', message: 'database unavailable' };
    }
  });
};

export default health;
