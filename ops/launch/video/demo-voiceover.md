# Demo video voiceover (site home page, `docs/media/tubedesk-demo.mp4`, 65 seconds)

Voice: Salman's HeyGen voice, ID `b70f997099544a83be8d52fae5d375db`. One line per on-screen caption, so the
film in `render/film-demo.mjs` needs no re-timing. Read at an easy pace; each line fits its caption's hold.
The three beats are: the one thing, the fix, the result a week later.

| On-screen caption (already in the film) | Voiceover line |
|---|---|
| Sign in with Google. TubeDesk reads your channel. | You sign in with Google, and TubeDesk reads your channel for you. |
| It tells you what is happening, in plain words. | No charts to decode. It tells you what's happening, in plain words. |
| Then it picks the one thing to fix first. | **Here's the one thing.** Out of everything it found, this is what to fix first. |
| It shows the videos it holds back. | These are the videos that problem is holding back. |
| It suggests the fix from what people search for. | **Here's the fix.** A better version, built from what people actually search for. |
| You see the before and after. | You see the before and the after, side by side. |
| Nothing changes on YouTube until you press the button. | Nothing changes on YouTube until you press the button. |
| Done. You can undo it any time. | Done. And one click puts it back. |
| *(new scene, 6 s: Recent changes, "Did it work?")* A week later, it tells you if it worked. | **Here's the result.** A week later, it compares those videos with the rest of your channel, and tells you straight whether it worked. |
| It shows what to make next, from what already worked for you. | Then it shows what to make next, from what already worked for you. |
| Including the questions your viewers keep asking. | Including the questions your viewers keep asking. |
| It works inside ChatGPT and Claude. | And it works inside ChatGPT and Claude, with no AI credits to buy. |

## Status (2026-12-21)

- The film has the new "A week later, it tells you if it worked." scene, holds every caption for the length of its
  spoken line, and is live on the site (71 seconds, captions only).
- The voiceover is recorded in Salman's voice: `data/voiceovers/vo-7203f51fa3b0.mp3` on the Mac Mini (50 s). It adds
  two closing lines: "Connect it once. Then just ask, in your own words." and "It's free until January twelfth."

## To finish it

1. `node ops/launch/video/render/add-voice.mjs <path to vo-7203f51fa3b0.mp3>` lays each line under its caption and
   writes `/tmp/tubedesk-demo-voiced.mp4`. Copy it over `docs/media/tubedesk-demo.mp4`.
2. In `scripts/build-site.mjs`, change the note under the video from "No sound needed: every step is captioned on
   screen." to "Sound on for the walkthrough; captions if you'd rather read." The video stays muted until the viewer
   turns sound on. Run `node scripts/build-site.mjs`.
