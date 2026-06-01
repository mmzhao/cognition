import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://postgres:postgres@localhost:5433/cognition'),

  // --- Devin (v3 org-scoped API) ---
  DEVIN_TOKEN: z.string().min(1),
  DEVIN_ORG_ID: z.string().min(1),
  DEVIN_API_BASE: z.string().min(1).default('https://api.devin.ai'),

  // --- GitHub ---
  GITHUB_TOKEN: z.string().min(1),

  // --- Worker ---
  POLL_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
});

export type Env = z.infer<typeof EnvSchema>;

export const env: Env = EnvSchema.parse(process.env);
