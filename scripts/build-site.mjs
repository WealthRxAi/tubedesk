// Builds the public site in docs/ from the page descriptions below. Run: node scripts/build-site.mjs
// The legal pages and the help page are written by hand; this only replaces their header and footer.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const DOCS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const APP = 'https://app.gettubedesk.com';

const NAV = [['features.html', 'Features'], ['analytics.html', 'Analytics'], ['pricing.html', 'Pricing'], ['compare.html', 'Compare'], ['tools.html', 'Free tools'], ['help.html', 'Help']];
const header = here => `  <header class="site">
    <a class="brand" href="./">TubeDesk</a>
    <nav aria-label="Site">
      <button class="navbtn" type="button" aria-expanded="false" aria-controls="sitelinks">Menu</button>
      <div class="links" id="sitelinks">
${NAV.map(([href, label]) => `        <a href="${href}"${href === here ? ' aria-current="page"' : ''}>${label}</a>`).join('\n')}
        <a href="${APP}">Sign in</a>
      </div>
      <a class="button" href="${APP}">Start free with Google</a>
    </nav>
  </header>`;
const footer = `  <footer class="site">
    <div class="foot-cols">
      <div><b>Product</b><a href="features.html">All features</a><a href="analytics.html">Analytics dashboard</a><a href="research.html">Research</a><a href="optimize.html">Fixes and tests</a><a href="create.html">Shorts and thumbnails</a><a href="ai.html">ChatGPT and Claude</a></div>
      <div><b>Plans</b><a href="pricing.html">Pricing</a><a href="compare.html">Compare with vidIQ and TubeBuddy</a><a href="tools.html">Free tools</a></div>
      <div><b>Company</b><a href="help.html">Help</a><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms of Service</a><a href="mailto:support@gettubedesk.com">Contact</a><a href="https://github.com/WealthRxAi/tubedesk">GitHub</a></div>
    </div>
    <p>&copy; 2026 LLCreativity LLC. TubeDesk uses YouTube API Services. TubeDesk is not affiliated with or endorsed by YouTube, Google, OpenAI or Anthropic. YouTube is a trademark of Google LLC.</p>
  </footer>
  <script>(function(){var b=document.querySelector('.navbtn');if(!b)return;b.addEventListener('click',function(){var o=b.getAttribute('aria-expanded')==='true';b.setAttribute('aria-expanded',String(!o));document.getElementById('sitelinks').classList.toggle('open',!o);});})();</script>`;
const cta = (h2 = 'See your own numbers in two minutes.') => `  <div class="closing">
    <h2>${h2}</h2>
    <div class="actions hero">
      <a class="button" href="${APP}">Start free with Google</a>
      <a class="button quiet" href="${APP}/check">Check any channel free</a>
    </div>
  </div>`;
const shot = (file, alt, cap, w, h) => `<figure class="shot"><img src="shots/${file}.jpg" alt="${alt}" width="${w}" height="${h}" loading="lazy"><figcaption>${cap} Sample data.</figcaption></figure>`;
const spec = (caption, head, rows) => `<div class="compare-scroll"><table class="spec"><caption>${caption}</caption><thead><tr>${head.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>
${rows.map(r => `<tr><th scope="row">${r[0]}</th>${r.slice(1).map(c => `<td>${c}</td>`).join('')}</tr>`).join('\n')}
</tbody></table></div>`;
const row = (h3, body, fig, flip) => `<div class="feature${flip ? ' flip' : ''}"><div class="say"><h3>${h3}</h3>${body}</div>${fig}</div>`;
const page = ({ file, title, desc, body, og = 'shots/dashboard.jpg' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="https://gettubedesk.com/${og}">
<link rel="canonical" href="https://gettubedesk.com/${file === 'index.html' ? '' : file}">
<link rel="icon" href="tubedesk-icon.png">
<link rel="preload" href="fonts/bricolage.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="styles.css">
</head>
<body>
<div class="wrap">
${header(file)}
  <main>
${body}
  </main>
${footer}
</div>
</body>
</html>
`;
const top = (h1, lead, extra = '') => `  <div class="pagehead">
    <h1>${h1}</h1>
    <p class="lead">${lead}</p>
    ${extra}
  </div>`;
const actions = `<div class="actions"><a class="button" href="${APP}">Start free with Google</a><a class="button quiet" href="${APP}/check">Check any channel free</a></div>`;

const DASH_SPEC = [
  ['Views', 'How many times your videos were watched in the period, with the change on the period before.', 'YouTube Analytics'],
  ['Hours watched', 'Total watch time. YouTube asks for 4,000 public hours in 12 months before a channel can earn from ads.', 'YouTube Analytics'],
  ['Subscribers', 'Gained minus lost in the period, so a spike and a slump both show.', 'YouTube Analytics'],
  ['Average watched', 'The share of a video the typical viewer stays for, and the minutes per view.', 'YouTube Analytics'],
  ['Channel score', 'One number from 0 to 100, built from parts you can open: titles and tags, upload rhythm, how many videos take off, likes and comments, and subscriber growth.', 'TubeDesk, from your last videos'],
  ['Against your usual', 'Each video\'s views divided by the median of your own videos of the same kind. 3× means three times your usual result.', 'TubeDesk, from YouTube\'s public counts'],
  ['Where views come from', 'Search, suggested videos, the home feed, other websites and more, with the searches that found you.', 'YouTube Analytics'],
  ['When uploads do best', 'A week of three-hour blocks showing how your own uploads did by the time you published them.', 'TubeDesk, from your upload history'],
];

const pages = [];

pages.push({ file: 'index.html', title: 'TubeDesk: YouTube analytics that tell you what to fix', desc: 'A YouTube dashboard that shows your views, watch time and every video against your usual result, then fixes what is holding the channel back. Free until January 12, 2027, then $9 a month.', body: `
  <div class="hero">
    <h1>YouTube analytics that tell you what to fix.</h1>
    <p class="lead">TubeDesk reads your channel, shows every video against your own usual result, and lists what is holding you back. Then it makes the fixes, and each one can be undone.</p>
    ${actions}
    <p class="status">Free until January 12. Join now and keep Creator at $6 a month. Works on its own site and inside ChatGPT and Claude.</p>
  </div>
  ${shot('dashboard', 'The TubeDesk dashboard: views, hours watched, subscribers, average watched and channel score for the last 28 days, a daily views chart, and the parts of the channel score.', 'The dashboard you see after signing in.', 2040, 1200)}

  <section class="block" id="numbers">
    <h2>Every number says where it comes from</h2>
    <p class="intro">Most of the dashboard is your own YouTube Analytics, read with your permission. Where TubeDesk works something out itself, the screen says so and shows how.</p>
    ${spec('What is on the dashboard', ['On the dashboard', 'What it tells you', 'Source'], DASH_SPEC)}
    <p class="more"><a href="analytics.html">See the whole analytics dashboard</a></p>
  </section>

  <section class="block" id="tour">
    <h2>From the numbers to the fix</h2>
    <p class="intro">Four screens do most of the work.</p>
    ${row('Every video, ranked against your own usual', '<p>Sort your whole library by views a day, likes per view, or how far each video landed from your median. The videos that took off and the ones that sank are obvious in one pass.</p><p><a href="analytics.html#videos">How the video table works</a></p>', shot('videos', 'A sortable table of videos with views, views a day, a multiple against the channel\'s usual result, likes per view, comments and things to fix.', 'The video table.', 1602, 1355))}
    ${row('Where viewers find you, and when to publish', '<p>See which share of views came from search, suggestions and the home feed, with the searches that found you. Next to it, a week of your own uploads shows which publishing times did best.</p><p><a href="analytics.html#traffic">Traffic and timing</a></p>', shot('traffic', 'A bar chart of traffic sources beside a weekly grid of publishing times shaded by how well uploads did.', 'Traffic sources and publishing times.', 1602, 768), true)}
    ${row('A report with a Fix it button', '<p>The channel report lists what is holding the channel back, biggest problem first: thin descriptions, too few tags, titles that get cut off on phones. You see the change before it reaches YouTube, and you can undo it.</p><p><a href="optimize.html">Fixes, A/B tests and translations</a></p>', shot('report', 'The channel report listing problems across the channel\'s videos, each with a button to fix it.', 'The channel report.', 1686, 1290))}
    ${row('Research before you record', '<p>Type a topic to see what people search for around it, the questions they ask, and how much interest there is. Look up any channel\'s public numbers, and see what your competitors changed on their videos.</p><p><a href="research.html">Research tools</a></p>', shot('research', 'Topic research showing an interest level, related searches and the questions people ask.', 'Topic research.', 1686, 1290), true)}
  </section>

  <section class="block" id="ai">
    <h2>Or ask in ChatGPT or Claude</h2>
    <p class="intro">Add TubeDesk as a connector and ask in your own words: "Why isn't my channel growing?" Your AI reads the same data and proposes the same fixes. Nothing changes until you approve it.</p>
    <p class="more"><a href="ai.html">How the connector works</a></p>
  </section>

  <section class="block" id="compare">
    <h2>What it costs next to vidIQ</h2>
    <p class="intro">TubeDesk is free until January 12, 2027, then $9 a month for Creator ($6 for founding members). Here is the short version; the full table has the dates and sources.</p>
    <div class="compare-scroll"><table class="compare">
      <thead><tr><th></th><th class="us">TubeDesk Creator<small>From 12 Jan 2027</small></th><th>vidIQ Boost<small>22 Nov 2026</small></th><th>vidIQ Max<small>22 Nov 2026</small></th></tr></thead>
      <tbody>
        <tr><th>Paid monthly</th><td class="us">$9 ($6 founding)</td><td>$19</td><td>$49</td></tr>
        <tr><th>Channels in that price</th><td class="us">5</td><td>1</td><td>1</td></tr>
        <tr><th>Monthly AI credit limit</th><td class="us">No credits. You use your own ChatGPT or Claude.</td><td>2,000 credits</td><td>6,000 credits</td></tr>
      </tbody>
    </table></div>
    <p class="more"><a href="compare.html">Full comparison, with TubeBuddy</a> · <a href="pricing.html">What is included</a></p>
  </section>

  <section class="block" id="questions">
    <h2>Questions</h2>
    <details><summary>Where do the numbers come from?</summary><p>From YouTube. When you sign in, Google asks whether TubeDesk may read your channel and its analytics. Scores and comparisons that TubeDesk works out are labelled as TubeDesk's own.</p></details>
    <details><summary>Will it change my channel without asking?</summary><p>No. TubeDesk shows you each change and waits for you to press the button. It does not post videos to YouTube.</p></details>
    <details><summary>Can every change be undone?</summary><p>Edits to titles, descriptions and tags: yes, in one click. Thumbnails: the previous image is kept so you can put it back. A comment reply is public at once and can only be removed on YouTube.</p></details>
    <details><summary>Do I need ChatGPT or Claude?</summary><p>No. The dashboard, report, fixes, Shorts and charts all work on the TubeDesk site. Written video ideas are the one thing that needs your own AI app.</p></details>
    <details><summary>Is TubeDesk made by YouTube?</summary><p>No. TubeDesk is an independent tool from LLCreativity LLC. It is not affiliated with or endorsed by YouTube or Google.</p></details>
    <details><summary>Will it stay free?</summary><p>Every feature is free until January 12, 2027. After that the Free plan stays free (1 channel, the report and research), Creator is $9 a month, and everyone who joined before January 12 keeps Creator at $6 a month.</p></details>
  </section>
${cta()}` });

pages.push({ file: 'analytics.html', title: 'YouTube analytics dashboard | TubeDesk', desc: 'Views, watch time, subscribers, traffic sources, publishing times and every video against your channel\'s usual result, on one dashboard.', body: `
${top('One dashboard for the whole channel.', 'Pick 7, 28 or 90 days. Five numbers come first, each with its change on the period before. Everything below explains them.', actions)}
  ${shot('dashboard', 'The TubeDesk dashboard with five headline numbers, a daily views chart and the channel score breakdown.', 'The dashboard for the last 28 days.', 2040, 1200)}
  <section class="block">
    <h2>What each number means</h2>
    ${spec('What is on the dashboard', ['On the dashboard', 'What it tells you', 'Source'], DASH_SPEC)}
    <p class="fine">YouTube's analytics run about three days behind, and the dashboard names the last day it has. Subscriber counts that YouTube rounds in public are shown as rounded.</p>
  </section>
  <section class="block" id="videos">
    <h2>The video table</h2>
    <p class="intro">Every public video on one screen, with the columns you would otherwise build in a spreadsheet.</p>
    ${shot('videos', 'A table of videos with published date, views, views a day, a multiple against the usual result, likes per view, comments and things to fix.', 'Sort by any column, filter long videos or Shorts, find a video by title.', 1602, 1355)}
    ${spec('Columns in the video table', ['Column', 'How it is worked out'], [
      ['Views a day', 'Total views divided by the days since the video was published.'],
      ['Against your usual', 'The video\'s views divided by the median of your own videos of the same kind. Long videos are compared with long videos, Shorts with Shorts.'],
      ['Likes per view', 'Likes divided by views, as a percentage.'],
      ['To fix', 'How many things the channel report found on that video, such as a thin description or too few tags.'],
    ])}
    <p class="fine">The whole table downloads as a spreadsheet.</p>
  </section>
  <section class="block" id="traffic">
    <h2>Traffic and timing</h2>
    ${shot('traffic', 'Traffic sources as bars with shares, beside a weekly grid of publishing times.', 'Where views came from, and when your own uploads did best.', 1602, 768)}
    <div class="two">
      <div><h3>Where your views came from</h3><p>YouTube search, suggested videos, the home and subscriptions feed, Shorts feed, other websites and direct links, each with its share. Underneath are the searches that brought viewers to you.</p></div>
      <div><h3>When your uploads do best</h3><p>Seven days by eight three-hour blocks, in your own time zone. Each square compares the views a day of the videos you published then with your median. A square built from one upload says so, because one video is a hint and not a rule.</p></div>
    </div>
  </section>
  <section class="block" id="charts">
    <h2>Growth charts</h2>
    <p class="intro">Ninety days of views, watch time and subscribers gained and lost, plus where viewers stop watching your top videos. Each chart has its numbers as a table underneath.</p>
    ${shot('charts', 'Line charts of daily views and hours watched over ninety days.', 'Growth charts.', 1686, 1290)}
  </section>
  <section class="block" id="forecast">
    <h2>How far from earning</h2>
    <p class="intro">The monetization forecast sets your subscribers, watch hours and Shorts views against YouTube's thresholds, and gives a date only when your recent pace supports one.</p>
    ${shot('forecast', 'Progress toward YouTube\'s monetization thresholds for subscribers, watch hours and Shorts views.', 'Monetization forecast.', 1686, 1290)}
  </section>
${cta()}` });

pages.push({ file: 'research.html', title: 'YouTube topic and channel research | TubeDesk', desc: 'See what people search for on a topic, look up any channel\'s public numbers, and track what competitors change on their videos.', body: `
${top('Know what people want before you record.', 'Topic research, channel lookup and competitor tracking, free and unlimited in the hosted app.', actions)}
  ${shot('research', 'Topic research with an interest level, related searches and questions people ask.', 'Researching a topic.', 1686, 1290)}
  <section class="block">
    <h2>What the research tools do</h2>
    ${spec('Research tools', ['Tool', 'What you get', 'Where the data comes from'], [
      ['Topic research', 'What people type into YouTube search around a topic, the questions they ask, and an interest level of high, medium or low.', 'YouTube\'s search suggestions. YouTube does not publish search numbers, so the level is an estimate and is labelled as one.'],
      ['Idea material', 'Your own winners, searches that already bring you viewers, and what viewers ask in comments.', 'Your channel\'s analytics and comments'],
      ['Channel lookup', 'Subscribers, total views, upload rhythm, typical views per video and recent videos for any channel.', 'YouTube\'s public counts'],
      ['Competitor changes', 'Which tracked channels changed a title, description or thumbnail, and when.', 'TubeDesk checks the channels you track'],
      ['Earnings estimates', 'A range for what a channel might earn from ads.', 'A TubeDesk estimate. Not a YouTube figure.'],
      ['Rank tracking', 'Where your videos sit in YouTube search for the keywords you choose.', 'YouTube search results'],
      ['Outliers and niches', 'Videos across YouTube that did far better than their channel usually does.', 'Arrives in the hosted app after YouTube\'s review of TubeDesk'],
    ])}
  </section>
  <section class="block">
    <h2>Finished ideas come from your own AI</h2>
    <p class="intro">TubeDesk gathers the material. If you connect ChatGPT or Claude, your AI turns it into video ideas written for your channel. <a href="ai.html">How the connector works</a>.</p>
  </section>
${cta('Research your next video.')}` });

pages.push({ file: 'optimize.html', title: 'Fix titles, descriptions and tags, with undo | TubeDesk', desc: 'A channel report that lists what is holding you back, previews each fix, applies it to YouTube and can undo it. Plus A/B title tests and translated titles.', body: `
${top('Find the problem, preview the fix, undo it if you change your mind.', 'The channel report grades the channel and lists what to fix, biggest problem first.', actions)}
  ${shot('report', 'The channel report with a score and a list of problems, each with a Fix it button.', 'The channel report.', 1686, 1290)}
  <section class="block">
    <h2>What the report checks</h2>
    ${spec('The parts of the channel score', ['Part', 'What it looks at', 'Weight'], [
      ['Titles, descriptions and tags', 'Titles too long for phones or too short to say anything, descriptions under a short paragraph, fewer than five tags, missing chapters.', '20%'],
      ['How often you upload', 'Uploads a week over the last 90 days.', '20%'],
      ['How many videos take off', 'The share of your long videos that land well above your own median.', '25%'],
      ['Likes and comments', 'Likes and comments per view across recent videos.', '15%'],
      ['Subscriber growth', 'The change in subscribers over the days TubeDesk has tracked the channel.', '20%'],
    ])}
    <p class="fine">Subscriber growth joins the score after a week of history. Until then the other four parts are weighted 25%, 25%, 30% and 20%.</p>
    ${shot('score', 'The daily views chart beside the parts of the channel score, with the weakest part marked.', 'The score, opened up.', 1602, 601)}
  </section>
  <section class="block">
    <h2>What "can be undone" means</h2>
    <ol class="steps plainsteps">
      <li><b>Titles, descriptions and tags</b><span>Undone in one click. TubeDesk puts back the text that was there before.</span></li>
      <li><b>Thumbnails</b><span>TubeDesk keeps the previous image when it changes a thumbnail, so you can put it back.</span></li>
      <li><b>Comment replies</b><span>A reply is public the moment you post it. TubeDesk cannot take it back. To remove a reply, delete it on YouTube.</span></li>
    </ol>
    <p class="fine">Every change TubeDesk makes is kept in a list on the Recent changes screen: what changed, when, and who asked for it.</p>
  </section>
  <section class="block">
    <h2>More ways to improve a video</h2>
    <div class="toolbox">
      <div><h3>A/B title tests</h3><ul><li><span>Two or three titles take turns, one a day. TubeDesk compares the views each one earned and keeps the winner. Stop at any time and the original goes back.</span></li></ul></div>
      <div><h3>Translated titles</h3><ul><li><span>Add titles and descriptions in other languages so viewers abroad see their own. You preview every translation first.</span></li></ul></div>
      <div><h3>Chapters and replies</h3><ul><li><span>Add chapter lines to a description, and answer viewers' comments without leaving TubeDesk.</span></li></ul></div>
    </div>
  </section>
${cta('See what your report says.')}` });

pages.push({ file: 'create.html', title: 'Cut Shorts with captions and make thumbnails | TubeDesk', desc: 'Upload a long video and TubeDesk cuts vertical Shorts with captions. Build thumbnails from frames of your own video.', body: `
${top('Turn one long video into Shorts.', 'Upload the original file. TubeDesk finds the strongest moments and cuts them into upright Shorts with captions for you to download.', actions)}
  <section class="block">
    <h2>How it works</h2>
    <ol class="steps">
      <li><b>Pick a video and upload its file</b><span>TubeDesk works from your original file, so the Shorts are full quality.</span></li>
      <li><b>TubeDesk cuts and captions</b><span>It listens to the speech, picks the moments most likely to stand alone, crops them upright and burns in captions.</span></li>
      <li><b>Download and post</b><span>You download each Short and upload it yourself. The hosted app does not post to YouTube for you.</span></li>
    </ol>
  </section>
  <section class="block">
    <h2>Thumbnails from your own frames</h2>
    <p class="intro">TubeDesk pulls sharp frames from your video and builds thumbnails from them. When it sets a thumbnail on YouTube it keeps the previous one, so you can put it back.</p>
  </section>
  <section class="block">
    <h2>Limits during launch</h2>
    ${spec('Limits', ['What', 'Limit'], [['Videos cut into Shorts', 'Up to 20 a month on an account'], ['Captions', 'English speech'], ['Posting', 'Download only in the hosted app. The free Mac version can post and schedule.']])}
  </section>
${cta('Cut your first Shorts.')}` });

pages.push({ file: 'ai.html', title: 'Use TubeDesk in ChatGPT and Claude | TubeDesk', desc: 'Add TubeDesk as a connector in ChatGPT or Claude and ask about your channel in your own words. Nothing changes until you approve it.', body: `
${top('Ask about your channel in plain words.', 'TubeDesk plugs into ChatGPT and Claude as a connector. Your AI reads the same numbers as the dashboard and can make the same fixes, with your approval.', `<div class="actions"><a class="button" href="${APP}">Start free with Google</a><a class="button quiet" href="help.html#chatgpt">How to connect</a></div>`)}
  ${shot('apps', 'The screen in TubeDesk that shows the connector address and the steps to add it to an AI app.', 'Connecting your AI app.', 1686, 1140)}
  <section class="block">
    <h2>Things to ask</h2>
    <div class="toolbox">
      <div><h3>Understand</h3><ul><li><span>"Why isn't my channel growing?"</span></li><li><span>"Which of my videos did best against my usual, and what do they share?"</span></li><li><span>"Where did my views come from this month?"</span></li></ul></div>
      <div><h3>Plan</h3><ul><li><span>"What should I make next?"</span></li><li><span>"What are people searching for about sourdough?"</span></li><li><span>"What did my competitors change this week?"</span></li></ul></div>
      <div><h3>Do</h3><ul><li><span>"Fix the descriptions on my last ten videos and show me first."</span></li><li><span>"Start a title test on my newest video."</span></li><li><span>"Undo the last change."</span></li></ul></div>
    </div>
  </section>
  <section class="block">
    <h2>Set up by signing in</h2>
    <ol class="steps">
      <li><b>Start free with Google</b><span>Open <a href="${APP}">app.gettubedesk.com</a> and choose your channel.</span></li>
      <li><b>Add the connector</b><span>In ChatGPT or Claude, add a custom connector with the address <code>https://app.gettubedesk.com/mcp</code>.</span></li>
      <li><b>Approve it</b><span>A TubeDesk screen asks you to confirm. Then ask your first question.</span></li>
    </ol>
    <p class="fine">There are no API keys to copy. TubeDesk has no AI of its own in the hosted app, so there are no AI credits to run out of: you use the ChatGPT or Claude plan you already have.</p>
  </section>
${cta('Connect your channel, then your AI.')}` });

pages.push({ file: 'features.html', title: 'All features | TubeDesk', desc: 'Everything in the TubeDesk hosted app: analytics dashboard, research, channel report with fixes, A/B tests, Shorts, thumbnails and the ChatGPT and Claude connector.', body: `
${top('Everything in TubeDesk.', 'Every account gets all of it free until January 12, 2027. After that, Creator is $9 a month and founding members keep $6.', actions)}
  <section class="block">
    <h2>In the hosted app today</h2>
    ${spec('Features in the hosted app', ['Feature', 'What it does', 'More'], [
      ['Dashboard', 'Views, hours watched, subscribers, average watched and channel score for 7, 28 or 90 days.', '<a href="analytics.html">Analytics</a>'],
      ['Video table', 'Every video with views a day and a multiple against your own usual result. Sort, filter, download.', '<a href="analytics.html#videos">Analytics</a>'],
      ['Traffic sources', 'Where views came from and which searches found you.', '<a href="analytics.html#traffic">Analytics</a>'],
      ['Publishing times', 'When your own uploads did best, as a weekly grid.', '<a href="analytics.html#traffic">Analytics</a>'],
      ['Growth charts', 'Ninety days of views, watch time and subscribers, and where viewers stop watching.', '<a href="analytics.html#charts">Analytics</a>'],
      ['Monetization forecast', 'Progress toward YouTube\'s thresholds for earning from ads.', '<a href="analytics.html#forecast">Analytics</a>'],
      ['Weekly summary', 'One email a week on how the channel did. Unsubscribe in one click.', ''],
      ['Topic research', 'What people search for on a topic and the questions they ask.', '<a href="research.html">Research</a>'],
      ['Channel lookup', 'Public numbers and recent videos for any channel.', '<a href="research.html">Research</a>'],
      ['Competitor changes', 'What tracked channels changed on their videos.', '<a href="research.html">Research</a>'],
      ['Rank tracking', 'Where your videos sit in YouTube search for chosen keywords.', '<a href="research.html">Research</a>'],
      ['Channel report', 'What is holding the channel back, biggest problem first.', '<a href="optimize.html">Fixes</a>'],
      ['Preview, apply, undo', 'See the before and after, change it on YouTube, undo it later.', '<a href="optimize.html">Fixes</a>'],
      ['A/B title tests', 'Two or three titles take turns and the winner is kept.', '<a href="optimize.html">Fixes</a>'],
      ['Translated titles and chapters', 'Titles in other languages, and chapter lines.', '<a href="optimize.html">Fixes</a>'],
      ['Reply to comments', 'Answer viewers from TubeDesk.', '<a href="optimize.html">Fixes</a>'],
      ['Shorts cutter', 'Vertical Shorts with captions from a video file you upload.', '<a href="create.html">Create</a>'],
      ['Thumbnail maker', 'Thumbnails from frames of your video.', '<a href="create.html">Create</a>'],
      ['Media kit', 'One page of your real numbers to send to sponsors.', ''],
      ['ChatGPT and Claude connector', 'Ask about your channel and approve fixes from your AI app.', '<a href="ai.html">AI</a>'],
      ['Team', 'Up to 10 people in one account. Arrives with the Agency plan.', '<a href="pricing.html">Pricing</a>'],
    ])}
  </section>
  <section class="block" id="mac">
    <h2>Also in the free Mac version</h2>
    <p class="intro">TubeDesk started as an open-source app you run on your own Mac. Some things live only there for now.</p>
    <ul class="plain cols">
      <li><b>Posting and scheduling</b> to YouTube, Instagram and TikTok.</li>
      <li><b>Voiceover</b> for Shorts and videos.</li>
      <li><b>Autopilot</b>, which tests a new title or thumbnail on a slow video and reverts it if it does worse.</li>
      <li><b>Built-in idea writing</b>, using an AI key you add yourself.</li>
      <li><b>Browser extension</b> that shows stats on youtube.com.</li>
      <li><b>Outlier and niche research</b>, which reaches the hosted app after YouTube's review.</li>
    </ul>
    <p class="fine">There is no TubeDesk mobile app. The Mac version is free and its code is public: <a href="https://github.com/WealthRxAi/tubedesk">github.com/WealthRxAi/tubedesk</a>.</p>
  </section>
${cta()}` });

pages.push({ file: 'pricing.html', title: 'Pricing | TubeDesk', desc: 'TubeDesk is free until January 12, 2027. Then Free stays free, Creator is $9 a month, and founding members keep $6 a month.', body: `
${top('Free now. $9 a month from January 12.', 'Every feature is free while we launch. On January 12, 2027 paid plans open. The channel report, research and the open-source Mac version stay free.')}
  <div class="plans">
    <div class="plan"><h3>Free</h3><div class="price">$0</div><p class="per">forever</p><ul><li>1 YouTube channel</li><li>Analytics dashboard and growth charts</li><li>Channel report: what to fix first</li><li>Topic research and channel lookup</li><li>Track 3 competitors</li><li>The ChatGPT and Claude connector</li></ul><a class="button quiet" href="${APP}">Start free with Google</a></div>
    <div class="plan pick"><h3>Creator</h3><div class="price">$9</div><p class="per">a month, or $79 a year</p><ul><li>Up to 5 channels</li><li>Apply fixes on YouTube, with undo</li><li>Reply to comments and track rankings</li><li>A/B title and thumbnail tests</li><li>Shorts and thumbnails from your own video</li><li>Track 15 competitors</li></ul><a class="button" href="${APP}">Start free with Google</a><p class="per">Join before January 12 and keep Creator at $6 a month ($52.67 a year) for as long as you stay subscribed.</p></div>
    <div class="plan"><h3>Agency</h3><div class="price">$49</div><p class="per">a month</p><ul><li>Up to 25 channels</li><li>10 team seats</li><li>Track 100 competitors</li><li>Everything in Creator</li></ul><a class="button quiet" href="${APP}">Start free with Google</a></div>
  </div>
  <section class="block">
    <h2>Founding members</h2>
    <p class="intro">Everyone who signs up before January 12, 2027 is a founding member. When you choose Creator, the founding price is applied at checkout for you: $6 a month instead of $9, for as long as you stay subscribed. There is no code to remember, and you got an email 30 days before anything changed.</p>
  </section>
  <section class="block">
    <h2>Limits that keep it fair</h2>
    <div class="compare-scroll"><table class="spec"><caption>What each plan includes</caption><thead><tr><th scope="col">What</th><th scope="col">Free</th><th scope="col">Creator</th><th scope="col">Agency</th></tr></thead><tbody>
<tr><th scope="row">YouTube channels</th><td>1</td><td>5</td><td>25</td></tr>
<tr><th scope="row">Team seats</th><td>1</td><td>1</td><td>10</td></tr>
<tr><th scope="row">Competitors you track</th><td>3</td><td>15</td><td>100</td></tr>
<tr><th scope="row">Videos cut into Shorts</th><td>None</td><td>20 a month</td><td>100 a month</td></tr>
<tr><th scope="row">YouTube data</th><td colspan="3">A daily allowance on every plan. If it runs out, TubeDesk shows the last numbers it has and says which day they are from.</td></tr>
</tbody></table></div>
    <p class="intro">Need TubeDesk to run a channel's routine for you, with your approval on what goes out? Managed is $199 a month per channel. <a href="mailto:salman@llcreativityllc.com?subject=TubeDesk%20Managed">Ask about Managed</a>.</p>
  </section>
  <section class="block">
    <h2>Questions</h2>
    <details><summary>What happens to my account on January 12 if I do not pay?</summary><p>It moves to the Free plan. Nothing is deleted: your report, research and history stay, and you can download your data or delete your account from the Account screen at any time.</p></details>
    <details><summary>Can I cancel any time?</summary><p>Yes. Cancel from Plan and billing in the app. Your plan runs to the end of the period you paid for, then returns to Free.</p></details>
    <details><summary>Do I need to pay for AI credits?</summary><p>No. The hosted app has no AI of its own. If you want written ideas, you use the ChatGPT or Claude plan you already have.</p></details>
    <details><summary>Is there a version I can run myself?</summary><p>Yes. The Mac version is open source and free: <a href="https://github.com/WealthRxAi/tubedesk">github.com/WealthRxAi/tubedesk</a>.</p></details>
  </section>
${cta()}` });

pages.push({ file: 'compare.html', title: 'TubeDesk compared with vidIQ and TubeBuddy', desc: 'Prices, channels and AI limits for TubeDesk, vidIQ and TubeBuddy, with the date each price was checked.', body: `
${top('Coming from vidIQ or TubeBuddy?', 'Here is what each one charged for its full set of tools on the date shown, next to TubeDesk Creator from January 12, 2027.')}
  <div class="compare-scroll"><table class="compare">
    <thead><tr><th></th><th class="us">TubeDesk Creator<small>From 12 Jan 2027</small></th><th>vidIQ Boost<small>22 Nov 2026</small></th><th>vidIQ Max<small>22 Nov 2026</small></th><th>TubeBuddy Legend<small>22 Nov 2026</small></th></tr></thead>
    <tbody>
      <tr><th>Paid monthly</th><td class="us">$9 ($6 for founding members)</td><td>$19</td><td>$49</td><td>Not listed</td></tr>
      <tr><th>Paid yearly</th><td class="us">$79 ($52.67 for founding members)</td><td>$199</td><td>$468</td><td>$408, on sale at $204</td></tr>
      <tr><th>Channels in that price</th><td class="us">5</td><td>1</td><td>1</td><td>Not listed</td></tr>
      <tr><th>Monthly AI credit limit</th><td class="us">No credits. You use your own ChatGPT or Claude.</td><td>2,000 credits</td><td>6,000 credits</td><td>Not listed</td></tr>
      <tr><th>Free to run on your own computer</th><td class="us">Yes, open source</td><td>No</td><td>No</td><td>No</td></tr>
    </tbody>
  </table></div>
  <p class="fine">Competitor prices are US list prices taken from vidiq.com and tubebuddy.com on 22 November 2026, and they may have changed since. "Not listed" means the company's pricing page did not state it. TubeDesk will have paid plans later; see <a href="pricing.html">Pricing</a>. vidIQ and TubeBuddy are trademarks of their owners, and TubeDesk is not affiliated with either.</p>
  <section class="block">
    <h2>Where TubeDesk is different</h2>
    <div class="toolbox">
      <div><h3>It makes the fix</h3><ul><li><span>The report does not stop at advice. You preview the change, TubeDesk applies it on YouTube, and you can undo it.</span></li></ul></div>
      <div><h3>Your own AI, no credits</h3><ul><li><span>TubeDesk works inside the ChatGPT or Claude plan you already pay for, so there is no second AI allowance to run out.</span></li></ul></div>
      <div><h3>Numbers with sources</h3><ul><li><span>Each figure says whether it is YouTube's or a TubeDesk estimate, and each chart has its table underneath.</span></li></ul></div>
    </div>
  </section>
  <section class="block">
    <h2>What TubeDesk does not have yet</h2>
    <ul class="plain">
      <li>A mobile app.</li>
      <li>A browser extension for the hosted app. The Mac version has one.</li>
      <li>Outlier and niche research across YouTube in the hosted app. It arrives after YouTube's review of TubeDesk.</li>
      <li>Monthly search volume numbers. YouTube does not publish them, so TubeDesk shows an interest level and says it is an estimate.</li>
    </ul>
  </section>
${cta('Try it next to what you use now.')}` });

pages.push({ file: 'tools.html', title: 'Free YouTube tools, no sign-up | TubeDesk', desc: 'A free channel check and a free title checker. No account needed.', body: `
${top('Free tools, no sign-up.', 'Two quick checks you can run without an account.')}
  <div class="toolcards">
    <a class="toolcard" href="${APP}/check"><h2>Channel check</h2><p>Paste any channel's address or handle. You get its public numbers, how often it uploads, what a typical video gets, and how its recent videos did against that.</p><span class="button">Check a channel</span></a>
    <a class="toolcard" href="${APP}/title-checker"><h2>Title checker</h2><p>Type a title. TubeDesk checks whether phones will cut it off and points out the common problems, with what to try instead.</p><span class="button">Check a title</span></a>
  </div>
  <section class="block">
    <h2>Want this for your whole channel?</h2>
    <p class="intro">Sign in and the dashboard does the same for every video you have, using your own analytics as well as the public counts.</p>
    <p class="more"><a href="analytics.html">See the analytics dashboard</a></p>
  </section>
${cta()}` });

for (const p of pages) fs.writeFileSync(path.join(DOCS, p.file), page(p));
// hand-written pages: swap in the shared header and footer
for (const f of ['help.html', 'privacy.html', 'terms.html']) {
  let t = fs.readFileSync(path.join(DOCS, f), 'utf8');
  t = t.replace(/ {2}<header class="site">[\s\S]*?<\/header>/, header(f));
  t = t.replace(/ {2}<footer class="site">[\s\S]*?<\/footer>(\s*<script>[\s\S]*?<\/script>)?/, footer);
  fs.writeFileSync(path.join(DOCS, f), t);
}
console.log(`built ${pages.length} pages`);
