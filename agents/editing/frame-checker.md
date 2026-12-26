# Frame checker

**Desk:** Editing — Voice, cuts, captions, renders.
**Runs:** every rendered reel
**Tool:** `instagram_agent`

## What it does

Looks at one frame per scene and flags broken visuals before anything posts.

## Output

pass/fail per scene

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- the AI provider (Claude Code CLI or an Anthropic key)

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `instagram_agent`. `agent_map` lists every agent and whether it is ready.
