import fastifyPostgres from '@fastify/postgres';
import fp from 'fastify-plugin';
import { env } from '../config/env.js';
import { SCHEMA_SQL } from '../db/schema.js';

/**
 * Registers a pooled Postgres connection, available as `fastify.pg`, and
 * applies the schema idempotently on boot.
 * @see https://github.com/fastify/fastify-postgres
 */
export default fp(
  async (fastify) => {
    await fastify.register(fastifyPostgres, {
      connectionString: env.DATABASE_URL,
    });

    await fastify.pg.query(SCHEMA_SQL);
    fastify.log.info('database schema ready');
  },
  { name: 'db' },
);
