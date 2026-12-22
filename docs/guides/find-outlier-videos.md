---
title: How to Find Outlier Videos in Your YouTube Niche (Free, Self-Hosted)
description: An outlier is a video doing several times its channel's usual views. Here's how to find them in your niche for free with TubeDesk, and what to do next.
---

# How to Find Outlier Videos in Your YouTube Niche (Free, Self-Hosted)

An outlier is a video doing several times its channel's usual views. Here's how to find them in your niche for free with TubeDesk, and what to do next.

## What an outlier is

An outlier is a video that gets far more views than its channel normally does. A channel that usually gets 5,000 views per video and suddenly has one at 60,000 has found a topic or a package the audience wanted. Raw view counts hide this: a 60,000-view video is ordinary on a big channel and a signal on a small one. So the useful measure is views divided by the channel's median.

## Two ways to measure it

1. **Views ÷ channel median (per format).** Compare Shorts with Shorts and long videos with long videos, or Shorts will swamp the median.
2. **Views ÷ subscribers, plus velocity.** For channels you don't track yet, a video with many more views than the channel has subscribers, gaining fast, is a breakout.

## Doing it in TubeDesk

1. **Install.** You need Node 20+ and a Google Cloud project with the YouTube Data API v3 and YouTube Analytics API ([setup steps](https://github.com/WealthRxAi/tubedesk#setup-once-10-minutes)).

   ```bash
   git clone https://github.com/WealthRxAi/tubedesk
   cd tubedesk
   npm install && npm start   # open http://localhost:4949
   ```

2. **Add your channel and competitors.** Under Channels, **Connect with Google** adds the channels you own. Then add 5 to 10 competitors by handle or URL under **Competitors**.
3. **Open Outliers.** TubeDesk lists videos across your channel and the competitors, ranked by views ÷ channel median, per format.
4. **Use the breakout finder.** Search a topic to surface videos with high views ÷ subscribers and fast velocity from channels you don't watch yet.
5. **Let the daily snapshot watch for you.** Competitors get a daily snapshot, so a new 3× breakout on a channel you watch shows up as an alert in the app.

## What to do with an outlier

Don't copy the title. Ask why it won: the topic, the promise in the title, or the thumbnail. TubeDesk's title structure analysis (under **Trending & niches**) shows the pattern without copying wording.

Then write 2 to 8 of your own title and thumbnail options and score them in the **virality radar** before you publish. It predicts views against your usual and shows an 80% range, calibrated on your own channel's history.

![TubeDesk virality radar scoring title and thumbnail variants](../screenshots/radar.jpg)

## Why self-hosted

Your channel data, API keys and competitor lists stay on your machine. It's free and MIT-licensed; the cost is your own YouTube API quota, which TubeDesk tracks with a quota meter and a response cache.

---

Star the repo if it helps, and open an issue with what you'd want next: [github.com/WealthRxAi/tubedesk](https://github.com/WealthRxAi/tubedesk)
