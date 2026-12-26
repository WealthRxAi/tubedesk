# Upload scheduler

**Desk:** Publishing — Uploads, schedules and replies.
**Runs:** on request
**Tool:** `best_publish_time`

## What it does

Learns each channel's best publish hours from its own history.

## Output

next best slots

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- nothing beyond a TubeDesk install

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `best_publish_time`. `agent_map` lists every agent and whether it is ready.
