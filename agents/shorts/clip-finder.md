# Clip finder

**Desk:** Shorts — Cuts Shorts and Reels and cross-posts them.
**Runs:** on every breakout
**Tool:** `make_shorts`

## What it does

When an upload breaks out, finds its best 15–58 second moments.

## Output

ranked clip moments

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- the AI provider (Claude Code CLI or an Anthropic key)

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `make_shorts`. `agent_map` lists every agent and whether it is ready.
