# cognition-backend

Automatically tracks and addresses GitHub issues with [Devin](https://devin.ai).
A background worker polls each repo you manage, opens a Devin session per open
issue (up to a per-repo limit), and tracks it until a human merges the PR. No
webhooks — it polls. A simple web dashboard shows and controls everything.

## Run it

```bash
pnpm install
cp .env.example .env      # fill in DEVIN_TOKEN, DEVIN_ORG_ID, GITHUB_TOKEN

pnpm up                   # Postgres + app in Docker → http://localhost:3000
```

Dev mode (hot reload) instead of `pnpm up`:

```bash
pnpm db                   # Postgres only (Docker)
pnpm dev                  # app with hot reload (separate terminal)
```

Then open **http://localhost:3000**.

> **Prerequisite:** connect the GitHub integration in your Devin org, and use a
> `GITHUB_TOKEN` with repo read + PR write, so Devin can open PRs and we can
> manage them.

## Using the dashboard

The page auto-refreshes every few seconds. Top to bottom:

- **Poll now** — run one cycle immediately (poll GitHub, update sessions, start new ones).
- **Auto-poll: ON/OFF** — toggle the automatic 60s polling. *Poll now still works when OFF.*
- **Add repo** (form) — `owner`, `repo`, and max concurrent sessions → starts managing that repo.
- **Sessions** — one row per Devin session:
  - **Status** — `Working` → `Awaiting review` (PR opened) → `Merged` / `Closed`; also `Needs input` / `Failed`. Hover for Devin's raw status.
  - **PR** — link to the pull request Devin opened.
  - **open** — opens the session in Devin · **Archive** — stops it (and closes its PR if still open).
- **Repos** — **Enable/Disable** pauses a repo, edit **max** + **Save** changes its concurrency, **Remove** deletes it (and archives its live sessions).
- **Issues** — every tracked issue and its status. **Retry** appears once an issue's last session is archived; it starts a fresh session.

## The loop

Each cycle: **poll** GitHub issues → **reconcile** sessions (detect merges/closes) →
**start** new sessions for open issues, capped per repo. A human reviews and merges
each PR; on merge the session is archived and the issue marked complete.

State lives in three Postgres tables: `repos`, `issues`, `sessions`.
