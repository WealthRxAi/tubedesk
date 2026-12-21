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

## To finish it

1. Generate the lines above in HeyGen with the voice ID, one audio file, about 60 seconds.
2. Add the new "A week later" scene to `render/film-demo.mjs` after "Done. You can undo it any time." The sample
   channel must show a sample verdict, labelled "Sample data" like every other scene.
3. Lay the audio under the film with ffmpeg, keep the captions, and replace `docs/media/tubedesk-demo.mp4`.
4. In `scripts/build-site.mjs`, change the note under the video from "No sound." to "Sound on for the walkthrough;
   captions if you'd rather read." The video stays muted until the viewer turns sound on.
