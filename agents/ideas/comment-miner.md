# Comment miner

**Desk:** Ideas — Finds what to make next.
**Runs:** with daily ideas
**Tool:** `tubedesk_api POST /api/comments/ai-clusters`

## What it does

Clusters viewer questions from your comments; each cluster becomes an idea signal.

## Output

question clusters

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- the channel connected with Google

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `tubedesk_api` with `POST /api/comments/ai-clusters`. `agent_map` lists every agent and whether it is ready.
