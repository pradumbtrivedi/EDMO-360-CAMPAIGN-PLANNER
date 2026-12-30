# EDMO 360 Campaign Planner

## Setup (Node 20+, no dependencies)

    node --test
    node server.js

Open http://localhost:3000. Users: `marketing@example.edu` (full access) and `advisor@example.edu` (blocked). Password: `demo`, or set `DEMO_PASSWORD`.

Optional: set `ANTHROPIC_API_KEY` (and `LLM_MODEL`) to use the LLM provider.

## Architecture

    index.html -> server.js (sessions, JSON API) -> lib.js (roles, gates, checks, audit)
                        |                              |
                    data.json             template or LLM provider

## Data model

- campaign: brief, options[], assets[], planApproved, launched
- option: channel, audience, reason, cpr, budget, selected
- asset: id, type (ad, landing, form), channel, content, version, approved
- audit[]: user, time, action

## Key decisions

- All actions pass through `act()`, which enforces roles and writes the audit log.
- Edit or regenerate revokes approval. Approval is tied to the asset version.
- Launch re-runs every check.
- A JSON file store keeps setup small. It assumes a single server instance.

## Deploy

Use a host with a persistent disk (for example a Render web service with a disk). Start command: `node server.js`. Set `DATA_FILE` to a path on the disk and set `DEMO_PASSWORD`. Vercel's serverless filesystem will not keep the data.

## Limits and next steps

One campaign at a time (the audit log keeps history). Sessions reset on restart. Promise detection is a phrase list and will miss paraphrases. Next: a database, multiple campaigns, real user accounts, the chat panel.

## AI use

Claude generated the first version of the code, tests and README. TODO: describe what you reviewed and changed.
