/**
 * Database schema, applied idempotently on boot (see plugins/db.ts).
 *
 * All primary keys are UUIDv7 generated in the app layer and passed on insert
 * (`uuid` package). Postgres 17 has no native `uuidv7()` — that arrives in
 * PG18 — so the columns carry no DB default.
 */
export const SCHEMA_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS repos (
  id                      uuid PRIMARY KEY,
  owner                   text NOT NULL,
  name                    text NOT NULL,
  max_concurrent_sessions int  NOT NULL CHECK (max_concurrent_sessions > 0),
  enabled                 boolean NOT NULL DEFAULT true,
  last_polled_at          timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS issues (
  id          uuid PRIMARY KEY,
  repo_id     uuid NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  title       text NOT NULL,
  status      text NOT NULL DEFAULT 'open'
              CHECK (status IN ('open', 'in_progress', 'completed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (repo_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_issues_repo_status ON issues (repo_id, status);

CREATE TABLE IF NOT EXISTS sessions (
  id               uuid PRIMARY KEY,
  issue_id         uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  devin_session_id text NOT NULL UNIQUE,
  devin_url        text NOT NULL,
  status           text NOT NULL
                   CHECK (status IN ('running', 'awaiting_review', 'completed', 'failed', 'blocked')),
  pr_number        int,
  pr_state         text,
  acus_consumed    numeric,
  archived         boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Richer per-session detail surfaced in the dashboard (added incrementally).
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS status_detail       text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_message        text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_message_at     timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_message_cursor text;

-- The verifier/reviewer feature was removed: drop any review rows and the columns
-- it added, restoring the "one live session per issue" guard.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'sessions' AND column_name = 'kind') THEN
    DELETE FROM sessions WHERE kind = 'verifier';
  END IF;
END $$;
DROP INDEX IF EXISTS uq_sessions_issue_kind_live;
ALTER TABLE sessions DROP COLUMN IF EXISTS confidence;
ALTER TABLE sessions DROP COLUMN IF EXISTS verdict;
ALTER TABLE sessions DROP COLUMN IF EXISTS parent_session_id;
ALTER TABLE sessions DROP COLUMN IF EXISTS kind;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sessions_issue_live
  ON sessions (issue_id) WHERE archived = false;
`;
