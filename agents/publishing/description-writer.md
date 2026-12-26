# Description writer

**Desk:** Publishing — Uploads, schedules and replies.
**Runs:** on request
**Tool:** `tubedesk_api POST /api/packaging/description/generate`

## What it does

Writes the description, chapters and tags.

## Output

description

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- the AI provider (Claude Code CLI or an Anthropic key)

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `tubedesk_api` with `POST /api/packaging/description/generate`. `agent_map` lists every agent and whether it is ready.
