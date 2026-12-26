# Calibrator

**Desk:** Radar — Watches every upload after it goes live.
**Runs:** weekly
**Tool:** `radar_calibrate`

## What it does

Re-fits the radar to each channel's real results every week.

## Output

calibrated model

## Reads

The knowledge base for the channel (voice, audience, brand look, sponsor rules, best titles so far), which TubeDesk adds to every AI prompt it writes for that channel.

## Needs

- nothing beyond a TubeDesk install

## Run it from any AI

Ask Claude, ChatGPT, Gemini or Grok (with TubeDesk connected) to use `radar_calibrate`. `agent_map` lists every agent and whether it is ready.
