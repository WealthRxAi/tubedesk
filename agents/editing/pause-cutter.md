# Pause cutter

**Desk:** Editing — Voice, cuts, captions, renders.
**Runs:** on request
**Tool:** `speech_segments`

## What it does

Finds speech and silences so cuts land on sentence boundaries.

## Output

speech segments

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- ffmpeg (installed with TubeDesk)

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `speech_segments`. `agent_map` lists every agent and whether it is ready.
