# Demo video voiceover (site home page, `docs/media/tubedesk-demo.mp4`, 60 seconds)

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
| A week later, a verdict. | A week later, it tells you whether the fix worked. |

## Status (2026-12-22)

Done. The film on the site (71 seconds) has the "A week later" scene and Salman's voice, one line under each caption.
It starts muted; "Play with sound" under it restarts it with the voice on. The recording has two closing lines beyond
the table: "Connect it once. Then just ask, in your own words." and "It's free until January twelfth."

To rebuild after re-filming: `node ops/launch/video/render/film-demo.mjs`, copy its marks.json to
`ops/launch/video/demo-marks.json`, then `node ops/launch/video/render/add-voice.mjs <vo-7203f51fa3b0.mp3> <film>`
and copy the result over `docs/media/tubedesk-demo.mp4`. The recording is in `data/voiceovers/` on the Mac Mini.

## Re-cut (2026-12-26)

The film is now 60 seconds. The two scenes that showed TubeDesk inside ChatGPT and Claude (0:56 to 1:05, captions
"It works inside ChatGPT and Claude." and "Connect it once. Then just ask, in your own words.") are cut, because the
hosted connector no longer passes YouTube data to AI apps (YouTube API policy III.I.14/15). The end card now reads
"Free until January 2" and "Then Creator is $9 a month, or $6 if you join before January 12." It is silent: the old
closing line said "January twelfth". Cut from the previous file with ffmpeg (0 to 55.5 s, a 0.4 s fade into the new card).
