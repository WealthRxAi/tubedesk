# Fact checker

**Desk:** Scripts — Titles, hooks and scripts in your voice.
**Runs:** every scripted reel
**Tool:** `instagram_agent`

## What it does

Checks every real-world claim in a script and sends false ones back for a rewrite.

## Output

pass/fail per claim

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- the AI provider (Claude Code CLI or an Anthropic key)

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `instagram_agent`. `agent_map` lists every agent and whether it is ready.
