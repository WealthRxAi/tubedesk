// Builds the public site in docs/ from the page descriptions below. Run: node scripts/build-site.mjs
// The legal pages and the help page are written by hand; this only replaces their header and footer.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { execFileSync } from 'node:child_process';
import { resultsSection, quotesSection, heroResult, sampleSection } from './site-proof.mjs';
import { SITE, url, headTags, jsonLd, ROBOTS, llmsTxt, pageText, notFound, INDEXNOW_KEY } from './site-seo.mjs';
const DOCS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const APP = 'https://app.gettubedesk.com';
const PROOF = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'site-proof.json'), 'utf8'));
// The founding price ends when paid plans open. docs/founding.js turns "Ends January 12." into a live countdown and
// removes everything marked data-founding once the day has come.
const fbar = `  <p class="fbar" data-founding><a href="pricing.html"><b>Founding price: $6 a month, not $9.</b> <span data-left>Ends January 12.</span></a></p>`;
const fclock = say => `<div class="fclock" data-founding>
      <p class="fc-say">${say}</p>
      <div class="fc-digits" data-clock role="img" hidden><span><b data-u="d">0</b>days</span><span><b data-u="h">00</b>hours</span><span><b data-u="m">00</b>min</span><span><b data-u="s">00</b>sec</span></div>
    </div>`;

const NAV = [['features.html', 'Features'], ['pricing.html', 'Pricing'], ['compare.html', 'Compare'], ['help.html', 'Help']];
const header = here => `${fbar}
  <header class="site">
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
      <div><b>Product</b><a href="features.html">All features</a><a href="analytics.html">Analytics dashboard</a><a href="research.html">Research</a><a href="optimize.html">Fixes and tests</a><a href="create.html">Shorts and thumbnails</a><a href="ai.html">Approve every change</a></div>
      <div><b>Plans</b><a href="pricing.html">Pricing</a><a href="compare.html">Compare with vidIQ and TubeBuddy</a><a href="vidiq-alternative.html">vidIQ alternative</a><a href="tubebuddy-alternative.html">TubeBuddy alternative</a></div>
      <div><b>Free</b><a href="tools.html">Free tools</a><a href="youtube-channel-audit.html">YouTube channel audit</a><a href="youtube-title-checker.html">YouTube title checker</a><a href="youtube-title-optimizer.html">YouTube title optimizer</a><a href="youtube-analytics-plain-english.html">Analytics in plain English</a><a href="youtube-analytics-chatgpt-claude.html">YouTube analytics and AI apps</a><a href="guides/find-outlier-videos.html">Find outlier videos</a></div>
      <div><b>Company</b><a href="help.html">Help</a><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms of Service</a><a href="mailto:support@gettubedesk.com">Contact</a><a href="https://github.com/WealthRxAi/tubedesk">GitHub</a></div>
    </div>
    <p>&copy; 2026 LLCreativity LLC. TubeDesk uses YouTube API Services. TubeDesk is not affiliated with or endorsed by YouTube, Google, OpenAI or Anthropic. YouTube is a trademark of Google LLC.</p>
  </footer>
  <script src="founding.js" defer></script>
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
const page = ({ file, title, desc, body, og = 'shots/app-home.jpg', ogAlt, crumb }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${file.includes('/') ? '<base href="/">\n' : ''}<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
${headTags({ file, title, desc, og, ogAlt })}
${jsonLd({ file, title, desc, body, crumb, docs: DOCS })}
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

const card = (lead, rest, visual) => `<article class="hl"><p>${lead} <span>${rest}</span></p><div class="hl-v" aria-hidden="true">${visual}</div></article>`;
// The #google-data section is for Google OAuth verification: how TubeDesk uses Google data, shown before sign-in.
pages.push({ file: 'index.html', og: 'shots/app-home.jpg', title: 'TubeDesk: YouTube analytics that tell you what to fix', crumb: 'Home', desc: 'TubeDesk reads your YouTube channel in plain sentences, names the one thing to fix first and applies it with undo. Free to start, $9 a month later.', body: `
  <section class="ap-hero">
    <h1>Your channel,<br>read for you.</h1>
    <p class="ap-sub">Sign in with Google. See what is happening, and the one thing to fix first.</p>
    <p class="ap-promise"><span>Plain English, no charts to decode</span><span>Nothing changes until you approve it</span><span>One click to undo</span></p>
    <div class="ap-ctas"><a class="pill big" href="${APP}">Start free with Google</a></div>
    <p class="ap-alt">No card. Or try it without signing in: <a href="${APP}/check">check any channel</a> &middot; <a href="${APP}/title-checker">check a title</a></p>
    ${heroResult(PROOF) || ''}
    ${fclock('<b>Founding price: $6 a month, not $9.</b> Join before January 12 and keep it for as long as you stay.')}
    <div class="how60" id="how">
      <h2>How it works, in 60 seconds.</h2>
      <ol class="steps3">
        <li><b>Sign in with Google</b><span>Pick your channel. No extension to install, no card.</span></li>
        <li><b>Read the one thing to fix</b><span>Your channel in plain sentences, biggest problem first.</span></li>
        <li><b>Say yes, then see if it worked</b><span>The fix goes to YouTube when you approve it. A week later you get the before and after, and one click undoes it.</span></li>
      </ol>
      <a class="more" href="#demo">Watch it happen in a minute</a>
    </div>
    <div class="ap-stage">
      <figure class="ap-desk"><div class="bar"><i></i><i></i><i></i></div><img src="shots/app-home.jpg" width="2880" height="1800" alt="TubeDesk after sign-in: the channel read in plain sentences, the one thing to do first, and the numbers underneath."></figure>
      <figure class="ap-phone"><img src="shots/app-phone.jpg" width="1290" height="2796" alt="The same channel read on a phone."></figure>
    </div>
    <p class="ap-note">Sample channel.</p>
  </section>

  <section class="ap-sec" id="demo">
    <div class="ap-head"><h2>See it work in a minute.</h2></div>
    <figure class="demo-v"><video src="media/tubedesk-demo.mp4" poster="media/tubedesk-demo.jpg" width="1920" height="1080" controls muted playsinline preload="none" aria-describedby="demo-say"></video></figure>
    <p class="snd-row"><button type="button" class="snd">Play with sound</button></p>
    <ol class="chap" aria-label="What the film shows">
      <li><button type="button" data-t="3"><b>0:03</b> It reads your channel</button></li>
      <li><button type="button" data-t="12"><b>0:12</b> The one thing to fix</button></li>
      <li><button type="button" data-t="23"><b>0:23</b> The fix, before and after</button></li>
      <li><button type="button" data-t="34"><b>0:34</b> You press the button. Undo</button></li>
      <li><button type="button" data-t="41"><b>0:41</b> A week later: did it work?</button></li>
      <li><button type="button" data-t="48"><b>0:48</b> What to make next</button></li>
    </ol>
    <p class="ap-note left" id="demo-say">The real app, filmed with a sample channel: it reads the channel, picks the one thing to fix first, shows the before and after, changes YouTube only when you press the button, and a week later says whether it worked. Sound on for the walkthrough, or read the captions. Pick a step to jump to it.</p>
  </section>

${resultsSection(PROOF) || sampleSection()}${quotesSection(PROOF)}  <section class="ap-sec" id="ai">
    <div class="ap-head"><h2>Nothing changes until you say yes.<br>One click puts it back.</h2></div>
    <div class="ai-row">
      <div class="m-swap" aria-hidden="true"><div><s>Short 31 FINAL</s><b>Nafs Does Not Just Mean Ego</b></div><div><s>Short 32 FINAL</s><b>Qalb Is Not an Energy Center</b></div></div>
      <div class="ai-say">
        <p><b>You see every change first.</b> Titles, descriptions and tags show the before and after. TubeDesk changes YouTube only when you press Apply.</p>
        <p><b>Every change is yours.</b> No change and no reply goes to YouTube on its own. Suggestions wait for your click.</p>
        <p><b>Undo in one click.</b> TubeDesk keeps the old version, so any title, tag or description change can be put back.</p>
        <p><b>A week later, a verdict.</b> The changed videos against the rest of your channel, in a sentence: worked, no clear difference, or got worse and undone.</p>
        <a class="more" href="ai.html">How approvals and undo work</a>
      </div>
    </div>
    <p class="ap-note left">Illustration from a sample channel.</p>
  </section>

  <section class="ap-sec" id="free-tools">
    <div class="ap-head"><h2>Try it before you sign in.</h2></div>
    <div class="duo">
      <a href="${APP}/check"><b>Check any channel, free.</b> Paste a channel link. See how often it uploads, what a typical video gets, and what to fix. No sign-up. <i>&rsaquo;</i></a>
      <a href="${APP}/title-checker"><b>Check a title, free.</b> Type the title you are thinking of. Get a checklist of what works and what to change. <i>&rsaquo;</i></a>
    </div>
  </section>

  <section class="ap-sec">
    <div class="ap-head"><h2>Get the highlights.</h2><div class="paddles"><button type="button" class="pd" data-dir="-1" aria-label="Previous">&#8249;</button><button type="button" class="pd" data-dir="1" aria-label="Next">&#8250;</button></div></div>
    <div class="hl-row" tabindex="0" aria-label="Highlights">
      ${card('Your channel in <b>plain words.</b>', 'No charts to decode. Where viewers find you, whether they stay, what worked.', `<div class="m-read"><b>Views are up 18% this month.</b><span>71% come from YouTube search.</span><span>Viewers watch 44% of a video.</span><span class="g">"Is a Trust Worth It?" did 5&times; your usual.</span></div>`)}
      ${card('<b>One thing</b> to do first.', 'Not a hundred scores. The fix most likely to move your channel.', `<div class="m-one"><small>Do this first</small><b>Give 9 videos real titles</b><em>Fix the titles</em></div>`)}
      ${card('Fixed on YouTube <b>when you say yes.</b>', 'See every change first. Undo any one, any time.', `<div class="m-swap"><div><s>Short 31 FINAL</s><b>Nafs Does Not Just Mean Ego</b></div><div><s>Short 32 FINAL</s><b>Qalb Is Not an Energy Center</b></div><div><s>Short 28 FINAL</s><b>Dantian Are Fields</b></div></div>`)}
      ${card('<b>A verdict</b> a week later.', 'Did the fix work? The changed videos against the rest, in one sentence.', `<div class="m-read"><b>Worked.</b><span>The 9 retitled videos got 31% more views a day than before.</span><span>The rest of the channel was flat.</span></div>`)}
    </div>
    <p class="ap-note left">Cards show a sample channel.</p>
  </section>

  <section class="ap-sec">
    <div class="ap-head"><h2>The numbers that matter.</h2></div>
    <div class="bento">
      <div class="tile wide"><span class="num">$9</span><span class="lab">a month for Creator.</span><span class="foot">vidIQ Boost is $19.* Founding members keep TubeDesk at $6.</span></div>
      <div class="tile"><span class="num">5</span><span class="lab">channels on one plan.</span></div>
      <div class="tile"><span class="num">1 click</span><span class="lab">to undo any title, tag or description change.</span></div>
      <div class="tile wide dark"><span class="num">0</span><span class="lab">changes without your yes.</span><span class="foot">Every change waits for your click.</span></div>
    </div>
    <p class="ap-note left">*vidIQ's list price on 22 November 2026.</p>
  </section>

  <section class="ap-sec" id="compare">
    <div class="ap-head"><h2>Next to vidIQ.</h2></div>
    <div class="cmpwrap"><table class="cmp">
      <thead><tr><th></th><th class="us">TubeDesk Creator</th><th>vidIQ Boost</th></tr></thead>
      <tbody>
        <tr><th>Monthly</th><td class="us">$9<small>$6 for founding members</small></td><td>$19</td></tr>
        <tr><th>Channels</th><td class="us">5</td><td>1</td></tr>
        <tr><th>Applies fixes, with undo</th><td class="us">Yes</td><td>&mdash;</td></tr>
      </tbody>
    </table></div>
    <p class="ap-note left">US list prices from vidiq.com on 22 November 2026; they may have changed. "&mdash;" means we did not find it on their site. vidIQ is a trademark of its owner; TubeDesk is not affiliated with it. <a href="compare.html">Full comparison with vidIQ and TubeBuddy</a></p>
  </section>

  <section class="ap-sec">
    <div class="ap-head"><h2>Everything else, when you want it.</h2></div>
    <div class="trio">
      <a href="research.html"><b>Research.</b> What to make next, from what already worked on your channel. <i>&rsaquo;</i></a>
      <a href="optimize.html"><b>Fixes and tests.</b> Titles, tags and descriptions, plus daily A/B title tests. <i>&rsaquo;</i></a>
      <a href="create.html"><b>Shorts and thumbnails.</b> Cut from your own video, with captions. <i>&rsaquo;</i></a>
    </div>
  </section>

  <section class="ap-sec" id="what-is-tubedesk">
    <div class="ap-head"><h2>What is TubeDesk?</h2></div>
    <p class="what">TubeDesk is a YouTube analytics app that reads your channel in plain sentences, names the one thing to fix first, and makes the fix on YouTube when you say yes, with one-click undo. It works in your browser and on your phone. It is made by LLCreativity LLC.</p>
    <div class="faq">
    <details><summary>Is TubeDesk free?</summary><p>Yes, to start. New accounts get everything free until January 2, 2027 (accounts made before December 27 keep it until January 12). After that the Free plan stays free for one channel, Creator is $9 a month for five channels, and Agency is $49 a month. People who join before January 12, 2027 keep Creator at $6 a month.</p></details>
    <details><summary>Is TubeDesk a vidIQ or TubeBuddy alternative?</summary><p>Yes. TubeDesk covers channel analytics, research, title, tag and description fixes, A/B title tests and Shorts, for $9 a month instead of vidIQ Boost's $19 (list price on 22 November 2026). It needs no browser extension. See the <a href="compare.html">full comparison</a>.</p></details>
    <details><summary>Can TubeDesk change my channel without asking?</summary><p>No. TubeDesk changes a title, tag or description, or replies to a comment, only after you approve it, and you can undo any title, tag or description change in one click.</p></details>
    <details><summary>Does TubeDesk work with ChatGPT and Claude?</summary><p>Only for checking titles and descriptions you paste into the chat. TubeDesk does not pass your YouTube data to AI apps: Google does not allow apps that use its sign-in to do that, so your channel's numbers and changes stay in TubeDesk. To ask questions about your channel in a chat, use Ask TubeDesk inside the app: it answers from your own numbers and changes nothing until you approve it.</p></details>
    <details><summary>What does TubeDesk do with my Google data?</summary><p>It reads your channel and YouTube Analytics to explain your numbers. It does not sell your data, show ads, or use your YouTube data to train AI models, and you can remove its access at any time.</p></details>
    </div>
  </section>

  <section class="ap-sec" id="google-data">
    <div class="ap-head"><h2>What TubeDesk does with your Google account.</h2></div>
    <div class="gdata">
      <p><b>Sign-in.</b> Your name, email address and profile picture, to create your account.</p>
      <p><b>Your YouTube channel.</b> Your channel's details, videos, titles, descriptions, tags and comments, to read your channel for you. TubeDesk changes a title, tag or description, or replies to a comment, only after you say yes, and you can undo any change.</p>
      <p><b>YouTube Analytics.</b> Read-only reports such as views, watch time, retention and traffic sources, for your growth charts and the one thing to fix first.</p>
      <p><b>What we never do.</b> We do not sell your data, show ads, or use your YouTube data to train AI models. Remove TubeDesk's access at any time in your <a href="https://myaccount.google.com/permissions">Google account settings</a>, or delete your TubeDesk account and its data.</p>
    </div>
    <p class="ap-note left">TubeDesk's use of information from Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. Details are in our <a href="privacy.html">Privacy Policy</a>.</p>
  </section>

  <section class="ap-end">
    <h2>See yours.</h2>
    <div class="ap-ctas"><a class="pill big" href="${APP}">Start free with Google</a></div>
    <p class="ap-note">New accounts are free until January 2, then $9 a month. <span data-founding>Join before then and keep Creator at $6. <b data-left>Ends January 12.</b></span></p>
  </section>
  <script>(function(){var v=document.querySelector('.demo-v video');if(!v||!('IntersectionObserver' in window))return;var m=matchMedia('(prefers-reduced-motion: reduce)');var done=false;new IntersectionObserver(function(es){es.forEach(function(e){if(m.matches)return;if(e.isIntersecting&&!done){done=true;v.play().catch(function(){});}else if(!e.isIntersecting&&!v.paused){v.pause();}});},{threshold:0.6}).observe(v);v.addEventListener('ended',function(){done=true;});})();</script>
  <script>(function(){var v=document.querySelector('.demo-v video'),s=document.querySelector('.snd');if(v&&s){s.addEventListener('click',function(){v.muted=false;v.volume=1;v.currentTime=0;v.play().catch(function(){});});v.addEventListener('volumechange',function(){s.parentNode.hidden=!v.muted;});}})();(function(){var v=document.querySelector('.demo-v video');document.querySelectorAll('.chap button').forEach(function(b){b.addEventListener('click',function(){if(!v)return;v.currentTime=Number(b.dataset.t);v.play().catch(function(){});v.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});});});document.querySelectorAll('.copy').forEach(function(b){b.addEventListener('click',function(){var t=b.dataset.copy,done=function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy';},1600);};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(done,function(){});else{var r=document.createRange();r.selectNodeContents(document.getElementById('mcp-url'));var s=getSelection();s.removeAllRanges();s.addRange(r);}});});})();</script>
  <script>(function(){var r=document.querySelector('.hl-row');if(!r)return;document.querySelectorAll('.pd').forEach(function(b){b.addEventListener('click',function(){var c=r.querySelector('.hl');r.scrollBy({left:(c?c.offsetWidth+20:400)*Number(b.dataset.dir),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});});});})();</script>` });

// ---------- shared parts for the inner pages (Apple product-page pattern) ----------
const go = (more = `<a class="more" href="${APP}/check">Check any channel</a>`) => `<div class="ap-ctas"><a class="pill" href="${APP}">Start free</a>${more}</div>`;
const hero = (h1, say, extra = '') => `  <section class="pg-hero">
    <h1>${h1}</h1>
    <p class="ap-sub">${say}</p>
    ${extra}
  </section>`;
const frame = (file, alt, w = 2160, h = 1350) => `<figure class="ap-desk pg-frame"><div class="bar"><i></i><i></i><i></i></div><img src="shots/${file}.jpg" width="${w}" height="${h}" alt="${alt}" loading="lazy"></figure>`;
const pts = items => `<div class="pts${items.length === 3 ? ' three' : ''}">${items.map(([lead, rest]) => `<div class="pt"><p><b>${lead}</b> ${rest}</p></div>`).join('')}</div>`;
const sec = (h2, inner, cls = '') => `  <section class="ap-sec ${cls}">
    <div class="ap-head"><h2>${h2}</h2></div>
    ${inner}
  </section>`;
const specs = (rows, head = null) => `<div class="specs">${head ? `<div class="srow shead">${head.map(c => `<span>${c}</span>`).join('')}</div>` : ''}${rows.map(r => `<div class="srow">${r.map((c, i) => `<span${i ? '' : ' class="sk"'}>${c}</span>`).join('')}</div>`).join('')}</div>`;
const end = (h2 = 'See yours.') => `  <section class="ap-end">
    <h2>${h2}</h2>
    <div class="ap-ctas"><a class="pill" href="${APP}">Start free with Google</a></div>
    <p class="ap-note">New accounts are free until January 2, then $9 a month. <span data-founding>Join before then and keep Creator at $6. <b data-left>Ends January 12.</b></span></p>
  </section>`;
const SAMPLE = '<p class="ap-note">Screens show a sample channel.</p>';

pages.push({ file: 'features.html', title: 'TubeDesk features: YouTube analytics, research and fixes', crumb: 'Features', desc: 'YouTube analytics that explain themselves, video ideas from what already worked, fixes with undo, Shorts from your own video, and a verdict on every fix.', body: `
${hero('Everything TubeDesk does.', 'Five things. One app.', go())}
  <section class="ap-sec first">
    <div class="fx">
      <a class="fx-t big" href="analytics.html"><div class="fx-c"><h2>Analytics</h2><p>Every number, explained in a sentence.</p><span class="more">Learn more</span></div><img src="shots/s-charts.jpg" alt="" loading="lazy"></a>
      <a class="fx-t" href="research.html"><div class="fx-c"><h2>Research</h2><p>What to make next, from what already worked.</p><span class="more">Learn more</span></div><img src="shots/s-next.jpg" alt="" loading="lazy"></a>
      <a class="fx-t" href="optimize.html"><div class="fx-c"><h2>Fixes and tests</h2><p>Preview, apply, undo. A/B titles.</p><span class="more">Learn more</span></div><img src="shots/s-report.jpg" alt="" loading="lazy"></a>
      <a class="fx-t dark" href="create.html"><div class="fx-c"><h2>Shorts</h2><p>Cut from your own video, with captions.</p><span class="more">Learn more</span></div><div class="vids" aria-hidden="true"><div><span>Medicaid checks five years back.</span></div><div><span>Most families miss this form.</span></div><div><span>Here is the one exception.</span></div></div></a>
      <a class="fx-t" href="ai.html"><div class="fx-c"><h2>Approve every change</h2><p>Nothing goes to YouTube without your click. Undo in one.</p><span class="more">Learn more</span></div><div class="m-read pad" aria-hidden="true"><b>Waiting for you</b><span>3 new titles to approve</span><span>Undo is one click</span></div></a>
    </div>
  </section>
${sec('The full list.', specs([
  ['Your channel, read', 'Plain sentences on how people find you, whether they stay and what worked, with one thing to do first.'],
  ['Video table', 'Every video against your own usual result. Sort, filter, download.'],
  ['Traffic and timing', 'Where views come from, the searches that found you, and when your uploads do best.'],
  ['Growth charts', 'Ninety days of views, watch time and subscribers, each chart with its table.'],
  ['Monetization forecast', 'How far you are from YouTube\'s thresholds for earning from ads.'],
  ['Weekly summary', 'One email a week on how the channel did.'],
  ['Topic research', 'What people search for on a topic and the questions they ask.'],
  ['Channel lookup', 'Public numbers and recent videos for any channel.'],
  ['Competitor changes', 'What tracked channels changed on their videos.'],
  ['Channel report', 'What is holding the channel back, biggest problem first.'],
  ['Preview, apply, undo', 'See the before and after, change it on YouTube, undo it later.'],
  ['Did it work?', 'A week after a fix, the changed videos against the rest of your channel.'],
  ['A/B title tests', 'Two or three titles take turns; the winner is kept.'],
  ['Translated titles, chapters, replies', 'Titles in other languages, chapter lines, and answers to comments.'],
  ['Shorts and thumbnails', 'Upright Shorts with captions, and thumbnails from your own frames.'],
  ['Media kit', 'One page of your real numbers for sponsors.'],
  ['Approvals and undo', 'Every change waits for your click and can be put back.'],
]))}
${sec('Also in the free Mac version.', `<ul class="maclist"><li>Posting and scheduling to YouTube, Instagram and TikTok</li><li>Voiceover for Shorts and videos</li><li>Autopilot title and thumbnail tests</li><li>A browser extension for youtube.com</li></ul><p class="ap-note left">The Mac version is free and open source: <a href="https://github.com/WealthRxAi/tubedesk">github.com/WealthRxAi/tubedesk</a>. There is no mobile app.</p>`)}
${end()}` });

pages.push({ file: 'analytics.html', title: 'YouTube analytics that explain themselves | TubeDesk', crumb: 'Analytics', desc: 'Views, watch time, subscribers and traffic sources, each with a sentence that says what it means. Every video against your own usual result.', body: `
${hero('Every number, explained.', 'Your own YouTube numbers, each with a sentence that says what it means.', go())}
  <section class="ap-sec first">${frame('app-home', 'The TubeDesk home screen: the channel read in sentences, the one thing to do first, and the numbers underneath.', 2880, 1800)}${SAMPLE}</section>
${sec('Get the highlights.', pts([
  ['Against your usual.', 'Every video compared with your own median. Shorts with Shorts, long with long.'],
  ['Where viewers find you.', 'Search, suggested, the home feed, and the searches they typed.'],
  ['When to publish.', 'A weekly grid built from your own uploads, in your time zone.'],
  ['Growth, in a sentence.', 'Each chart opens with what it shows: the trend, your best day, your strongest weekday.'],
]))}
  <section class="ap-sec">${frame('s-videos', 'The video table: every video with views, views a day, a multiple against the usual result, likes per view and things to fix.')}${SAMPLE}</section>
${sec('The details.', specs(DASH_SPEC.map(r => [r[0], r[1], r[2]]), ['On screen', 'What it tells you', 'Source']) + `<p class="ap-note left">YouTube's analytics run about three days behind, and every screen names the last day it has.</p>`)}
  <section class="ap-sec">
    <div class="ap-head"><h2>And how far from earning.</h2></div>
    ${frame('s-forecast', 'The monetization forecast: subscribers, watch hours and Shorts views against YouTube\'s thresholds.')}${SAMPLE}
  </section>
${end()}` });

pages.push({ file: 'research.html', title: 'YouTube video ideas from what already worked | TubeDesk', crumb: 'Research', desc: 'Start from the videos that already beat your usual result, then see what people search for, look up any channel and track what competitors change.', body: `
${hero('Know what to make next.', 'Start from what already worked on your channel.', go())}
  <section class="ap-sec first">${frame('s-next', 'What should I make next: the videos that beat the channel\'s usual result, each with a button to research that subject.')}${SAMPLE}</section>
${sec('Get the highlights.', pts([
  ['Your winners first.', 'The videos that beat your usual result, and a button to research each one.'],
  ['What found you.', 'The words people typed before they watched your videos, from YouTube Analytics.'],
  ['Any channel, looked up.', 'Public numbers, upload rhythm and recent videos. Free, unlimited.'],
  ['What competitors changed.', 'Titles and thumbnails they rewrote, and how the video did after.'],
]))}
${sec('The details.', specs([
  ['Your winners', 'Videos that beat the uploads around them.', 'Your own channel'],
  ['Searches that found you', 'The words people typed before watching you.', 'YouTube Analytics'],
  ['Channel lookup', 'Subscribers, views, upload rhythm, typical views.', 'YouTube public counts'],
  ['Competitor changes', 'Title, description and thumbnail changes on tracked channels.', 'TubeDesk checks daily'],
  ['Rank tracking', 'Where your videos sit in search for keywords you choose.', 'YouTube search results'],
], ['Tool', 'What you get', 'Where it comes from']))}
${end('Research your next video.')}` });

pages.push({ file: 'optimize.html', title: 'Fix YouTube titles, tags and descriptions, with undo | TubeDesk', crumb: 'Fixes and tests', desc: 'See what is holding your channel back, preview each fix, apply it on YouTube, undo it in one click, and learn a week later whether it worked.', body: `
${hero('Find it. Fix it. Undo it.', 'The report lists what is holding you back, biggest first.', go())}
  <section class="ap-sec first">${frame('s-report', 'The channel report: a score, three graded parts, and what to fix first with Fix it buttons.')}${SAMPLE}</section>
${sec('Get the highlights.', pts([
  ['See it first.', 'Every change shows its before and after. Nothing reaches YouTube until you say yes.'],
  ['One click to undo.', 'Titles, descriptions and tags go back exactly as they were.'],
  ['Proof a week later.', 'The changed videos against the rest of your channel, in a sentence.'],
  ['Titles that test themselves.', 'Two or three titles take turns, one a day. The winner stays.'],
]))}
${sec('What the score looks at.', specs([
  ['Titles, descriptions and tags', 'Titles too long or too short, thin descriptions, too few tags, file names left as titles, missing chapters.', '20%'],
  ['Upload rhythm', 'Uploads a week over the last 90 days.', '20%'],
  ['Videos that take off', 'The share of videos well above your own median.', '25%'],
  ['Likes and comments', 'Per view, across recent videos.', '15%'],
  ['Subscriber growth', 'The change since TubeDesk started tracking.', '20%'],
], ['Part', 'What it checks', 'Weight']) + `<p class="ap-note left">Subscriber growth joins after a week. Until then the other parts weigh 25%, 25%, 30% and 20%.</p>`)}
${sec('What undo covers.', specs([
  ['Titles, descriptions, tags', 'Undone in one click.'],
  ['Thumbnails', 'The previous image is kept so you can put it back.'],
  ['Comment replies', 'Public the moment they post. Delete them on YouTube.'],
]))}
${end('See what your report says.')}` });

pages.push({ file: 'create.html', title: 'Turn a long video into YouTube Shorts | TubeDesk', crumb: 'Shorts and thumbnails', desc: 'Upload a long video and TubeDesk cuts the strongest moments into upright Shorts with captions. Thumbnails from your own frames.', body: `
${hero('One video. Many Shorts.', 'Upload the original file. TubeDesk cuts the strongest moments, upright, with captions.', go())}
  <section class="ap-sec first"><div class="vids big" aria-hidden="true"><div><span>Medicaid checks five years back.</span></div><div><span>Most families miss this one form.</span></div><div><span>Here is the one exception.</span></div></div><p class="ap-note">Illustration.</p></section>
${sec('Get the highlights.', pts([
  ['From your own file.', 'Full quality, never a re-download of your video.'],
  ['The moments that stand alone.', 'TubeDesk listens to the speech and picks the parts that work on their own.'],
  ['Captions burned in.', 'Upright 1080 by 1920, ready to post.'],
  ['Thumbnails from your frames.', 'Sharp frames from your video. The old thumbnail is kept if you change it.'],
]))}
${sec('The details.', specs([
  ['Shorts a month', '20 videos cut on Creator, 100 on Agency.'],
  ['Captions', 'English speech.'],
  ['Posting', 'Download, then post. The free Mac version can post and schedule.'],
]))}
${end('Cut your first Shorts.')}` });

pages.push({ file: 'ai.html', title: 'TubeDesk approvals: nothing changes on YouTube until you say yes', crumb: 'Approvals and undo', desc: 'TubeDesk shows every change to your YouTube channel before it happens, changes nothing without your click, and undoes any change in one click.', body: `
${hero('Your channel. Your yes.', 'TubeDesk changes nothing on YouTube until you press the button. One click puts it back.', go())}
${sec('How a change happens.', `<ol class="steps3"><li><b>See it</b><span>The before and after for every video, side by side.</span></li><li><b>Approve it</b><span>You press Apply. Until then nothing changes on YouTube.</span></li><li><b>Undo it</b><span>TubeDesk keeps the old version. One click puts it back.</span></li></ol>`)}
${sec('What waits for your click.', specs([
  ['Titles, descriptions and tags', 'Previewed first, applied only when you approve, undone in one click.'],
  ['Title A/B tests', 'You start each test and approve its titles. Stopping it puts the original back.'],
  ['Comment replies', 'Posted only after you approve the exact text.'],
  ['Suggested fixes for new uploads', 'TubeDesk suggests a new title when a video lags. It changes nothing until you approve it.'],
  ['Shorts', 'Cut for you to watch and download first.'],
]))}
${sec('ChatGPT and Claude.', `<p class="what">TubeDesk's connector for ChatGPT and Claude checks titles and descriptions you paste into the chat. It does not read or change anything on YouTube: Google does not allow apps that use its sign-in to pass YouTube data to AI apps, so your channel's numbers, fixes, tests and comments stay in TubeDesk.</p>`)}
${end()}` });

pages.push({ file: 'pricing.html', title: 'TubeDesk pricing: Free, Creator $9 a month, Agency $49', crumb: 'Pricing', desc: 'New TubeDesk accounts are free until January 2, 2027. Then Free stays free, Creator is $9 a month, and founding members keep $6 a month.', body: `
${hero('Simple pricing.', 'Free until January 2 for new accounts. Agency and Managed are open today.')}
  <section class="ap-sec first">
    ${fclock('<b>Founding price: Creator at $6 a month, or $52.66 a year.</b> Join before January 12 and it stays that price for as long as you stay subscribed. No card needed to join.')}
    <div class="plans3">
      <div class="pl"><h2>Free</h2><p class="pr">$0</p><p class="per">forever</p><ul><li>1 channel</li><li>Your channel, read</li><li>Report and research</li><li>Free title checks</li></ul><a class="pill ghost" href="${APP}">Start free</a></div>
      <div class="pl pick"><h2>Creator</h2><p class="pr">$9<small>/mo</small></p><p class="per">or $79 a year</p><ul><li>5 channels</li><li>Fixes with undo</li><li>A/B title tests</li><li>Shorts and thumbnails</li></ul><a class="pill" href="${APP}">Start free</a><p class="found">Join before January 12 and keep it at <b>$6 a month</b>, or <b>$52.66 a year</b> (about $4.39 a month), for as long as you stay.</p></div>
      <div class="pl"><h2>Agency</h2><p class="pr">$49<small>/mo</small></p><p class="per">for teams</p><ul><li>25 channels</li><li>10 team seats</li><li>100 competitors</li><li>Everything in Creator</li></ul><a class="pill ghost" href="${APP}/#/plan">Start Agency today</a><p class="found">On sale now: sign in with Google, then choose Agency under Plan and billing.</p></div>
    </div>
  </section>
${sec('Compare plans.', specs([
  ['YouTube channels', '1', '5', '25'],
  ['Team seats', '1', '1', '10'],
  ['Competitors tracked', '3', '15', '100'],
  ['Fixes on YouTube, with undo', '&mdash;', '&#10003;', '&#10003;'],
  ['A/B title tests', '&mdash;', '&#10003;', '&#10003;'],
  ['Shorts cut a month', '&mdash;', '20', '100'],
  ['Channel read, report, research', '&#10003;', '&#10003;', '&#10003;'],
], ['', 'Free', 'Creator', 'Agency']) + `<p class="ap-note left">Every plan has a daily YouTube data allowance. If it runs out, TubeDesk shows the last numbers it has and says which day they are from. Want us to run a channel for you? Managed is $199 a month per channel. <a href="mailto:salman@llcreativityllc.com?subject=TubeDesk%20Managed">Ask about Managed</a>.</p><p class="ap-note left">Did a title fix work? <a href="guides/did-my-title-change-work.html">How to check a title change in 7 days</a>.</p>`, 'cmp4')}
${sec('Questions.', `<div class="faq">
    <details><summary>What happens when the free launch ends if I don't pay?</summary><p>Your account moves to Free. Nothing is deleted.</p></details>
    <details><summary>Can I cancel any time?</summary><p>Yes, from Plan and billing. Your plan runs to the end of what you paid for.</p></details>
    <details><summary>Do I pay for AI credits?</summary><p>No. There are no credits to buy or run out of.</p></details>
    <details><summary>How does the founding price work?</summary><p>Sign up before January 12, 2027. When you choose Creator, $6 a month is applied at checkout for as long as you stay subscribed. Paying yearly is $52.66, about $4.39 a month. The founding price ends at midnight Eastern time as January 12 begins. You get 30 days' notice by email before paid plans start.</p></details>
    <details><summary>Can I run it myself?</summary><p>Yes. The Mac version is free and open source: <a href="https://github.com/WealthRxAi/tubedesk">github.com/WealthRxAi/tubedesk</a>.</p></details>
  </div>`)}
${end()}` });

pages.push({ file: 'compare.html', title: 'TubeDesk vs vidIQ vs TubeBuddy: prices and features compared', crumb: 'Compare', desc: 'Prices, channels and AI limits for TubeDesk, vidIQ and TubeBuddy, with the date each price was checked.', body: `
${hero('TubeDesk, vidIQ and TubeBuddy.', 'Side by side. Prices checked on 22 November 2026.', go())}
  <section class="ap-sec first">
    <div class="cmpwrap"><table class="cmp">
      <thead><tr><th></th><th class="us">TubeDesk Creator</th><th>vidIQ Boost</th><th>vidIQ Max</th><th>TubeBuddy Legend</th></tr></thead>
      <tbody>
        <tr><th>Monthly</th><td class="us">$9<small>$6 for founding members</small></td><td>$19</td><td>$49</td><td>Not listed</td></tr>
        <tr><th>Yearly</th><td class="us">$79<small>$52.66 for founding members</small></td><td>$199</td><td>$468</td><td>$408<small>on sale at $204</small></td></tr>
        <tr><th>Channels</th><td class="us">5</td><td>1</td><td>1</td><td>Not listed</td></tr>
        <tr><th>Applies fixes, with undo</th><td class="us">Yes</td><td>&mdash;</td><td>&mdash;</td><td>&mdash;</td></tr>
        <tr><th>Run it on your own computer</th><td class="us">Yes, open source</td><td>No</td><td>No</td><td>No</td></tr>
      </tbody>
    </table></div>
    <p class="ap-note left">US list prices from vidiq.com and tubebuddy.com on 22 November 2026; they may have changed. "Not listed" means the pricing page did not say. "&mdash;" means we did not find it on their site. TubeDesk Creator prices apply from 12 January 2027. vidIQ and TubeBuddy are trademarks of their owners; TubeDesk is not affiliated with either.</p>
  </section>
${sec('Where TubeDesk is different.', pts([
  ['It makes the fix.', 'Preview the change, apply it on YouTube, undo it later.'],
  ['Nothing changes without you.', 'Every change waits for your click, and one click puts it back.'],
  ['It says what the numbers mean.', 'Sentences first, charts as proof, sources on every figure.'],
]))}
${sec('Not in TubeDesk yet.', `<ul class="maclist"><li>A mobile app</li><li>A browser extension for the hosted app</li><li>Outlier research across all of YouTube</li><li>Monthly search volumes, which YouTube does not publish</li></ul>`)}
${end('Try it next to what you use now.')}` });

pages.push({ file: 'tools.html', title: 'Free YouTube tools, no sign-up | TubeDesk', crumb: 'Free tools', desc: 'Two free YouTube tools with no account: a channel check with upload rhythm, typical views and what to fix, and a title checker for phones and hooks.', body: `
${hero('Free tools. No sign-up.', 'Two quick checks, no account needed.')}
  <section class="ap-sec first">
    <div class="tools2">
      <a href="${APP}/check"><h2>Channel check</h2><p>Paste any channel. See its numbers, upload rhythm and how its recent videos did.</p><span class="more">Check a channel</span></a>
      <a href="${APP}/title-checker"><h2>Title checker</h2><p>Type a title. See whether phones cut it off, and what to try instead.</p><span class="more">Check a title</span></a>
    </div>
  </section>
  <p class="ap-note">What each tool checks: <a href="youtube-channel-audit.html">channel audit</a> · <a href="youtube-title-checker.html">title checker</a></p>
  <p class="ap-note">Guides: <a href="guides/why-did-my-youtube-views-drop.html">Why did my YouTube views drop?</a> · <a href="guides/did-my-title-change-work.html">Did my title change work?</a> · <a href="guides/find-outlier-videos.html">Find outlier videos</a></p>
${end('Want this for your whole channel?')}` });

// ---------- search pages: one question each, answered with what TubeDesk really does ----------
// Competitor prices are the ones on compare.html, with the date they were checked. Update both together.
const CHECKED = '22 November 2026';
const faq = items => `<div class="faq">${items.map(([q, a]) => `
    <details><summary>${q}</summary><p>${a}</p></details>`).join('')}
  </div>`;
const notYet = `<ul class="maclist"><li>A mobile app</li><li>A browser extension for the hosted app</li><li>Outlier research across all of YouTube</li><li>Monthly search volumes, which YouTube does not publish</li></ul>`;
const switchSteps = `<ol class="steps3"><li><b>Sign in with Google</b><span>Pick the channel. No extension, no card.</span></li><li><b>Read your report</b><span>What is holding the channel back, biggest problem first.</span></li><li><b>Fix one thing</b><span>Preview it, apply it, undo it if you change your mind.</span></li></ol>`;

pages.push({ file: 'vidiq-alternative.html', og: 'shots/s-report.jpg', title: 'A vidIQ alternative that makes the fix | TubeDesk', crumb: 'vidIQ alternative', desc: `TubeDesk names the one thing to fix on your YouTube channel and applies it with undo. $9 a month after the free launch; vidIQ Boost was $19.`, body: `
${hero('Looking for a vidIQ alternative?', 'TubeDesk reads your channel, tells you what to fix first, and makes the fix when you say yes.', go(`<a class="more" href="compare.html">Full comparison</a>`))}
  <section class="ap-sec first">
    <div class="cmpwrap"><table class="cmp">
      <thead><tr><th></th><th class="us">TubeDesk Creator</th><th>vidIQ Boost</th><th>vidIQ Max</th></tr></thead>
      <tbody>
        <tr><th>Monthly</th><td class="us">$9<small>$6 for founding members</small></td><td>$19</td><td>$49</td></tr>
        <tr><th>Yearly</th><td class="us">$79<small>$52.66 for founding members</small></td><td>$199</td><td>$468</td></tr>
        <tr><th>Channels</th><td class="us">5</td><td>1</td><td>1</td></tr>
        <tr><th>Applies fixes, with undo</th><td class="us">Yes</td><td>&mdash;</td><td>&mdash;</td></tr>
      </tbody>
    </table></div>
    <p class="ap-note left">US list prices from vidiq.com on ${CHECKED}; they may have changed. "&mdash;" means we did not find it on their site. New TubeDesk accounts are free until January 2, 2027, and the Free plan stays free after that. vidIQ is a trademark of its owner; TubeDesk is not affiliated with it.</p>
  </section>
${sec('Why creators try TubeDesk.', pts([
  ['It makes the fix.', 'Titles, descriptions and tags: see the before and after, apply it on YouTube, undo it in one click.'],
  ['Nothing changes without you.', 'Every change waits for your click, and one click puts it back.'],
  ['Five channels on one plan.', 'Creator covers up to five channels you manage.'],
  ['Proof a week later.', 'The changed videos against the rest of your channel, in a sentence.'],
]))}
  <section class="ap-sec">${frame('s-report', 'The TubeDesk channel report: a score, three graded parts and what to fix first.')}${SAMPLE}</section>
${sec('What vidIQ has that TubeDesk does not, yet.', notYet + `<p class="ap-note left">If you rely on one of these every day, keep vidIQ and add TubeDesk for the fixes. You can run both while you compare.</p>`)}
${sec('Try it next to vidIQ.', switchSteps)}
${sec('Questions.', faq([
  ['Is TubeDesk free?', 'New accounts get everything free until January 2, 2027. After that the Free plan keeps your channel report, research, the free channel check and the open-source Mac version. Creator is $9 a month or $79 a year.'],
  ['Do I need a browser extension?', 'No. TubeDesk runs at app.gettubedesk.com, and on your phone in the browser.'],
  ['Does it show keyword search volume?', 'No. YouTube does not publish search numbers. TubeDesk shows the searches and questions around a topic with an interest level of high, medium or low, and says it is an estimate.'],
  ['Will it change my videos without asking?', 'No. Every change shows its before and after first, and nothing reaches YouTube until you say yes.'],
]))}
${end('See your channel in TubeDesk.')}` });

pages.push({ file: 'tubebuddy-alternative.html', og: 'shots/s-report.jpg', title: 'A TubeBuddy alternative with no extension | TubeDesk', crumb: 'TubeBuddy alternative', desc: `TubeDesk reads your YouTube channel in plain sentences and applies fixes with undo, with no browser extension. Creator is $9 a month after the free launch.`, body: `
${hero('Looking for a TubeBuddy alternative?', 'No extension to install. Sign in with Google, read your channel, fix what holds it back.', go(`<a class="more" href="compare.html">Full comparison</a>`))}
  <section class="ap-sec first">
    <div class="cmpwrap"><table class="cmp">
      <thead><tr><th></th><th class="us">TubeDesk Creator</th><th>TubeBuddy Legend</th></tr></thead>
      <tbody>
        <tr><th>Monthly</th><td class="us">$9<small>$6 for founding members</small></td><td>Not listed</td></tr>
        <tr><th>Yearly</th><td class="us">$79<small>$52.66 for founding members</small></td><td>$408<small>on sale at $204</small></td></tr>
        <tr><th>Channels</th><td class="us">5</td><td>Not listed</td></tr>
        <tr><th>Run it on your own computer</th><td class="us">Yes, open source</td><td>No</td></tr>
      </tbody>
    </table></div>
    <p class="ap-note left">US list prices from tubebuddy.com on ${CHECKED}; they may have changed. "Not listed" means the pricing page did not say. TubeBuddy is a trademark of its owner; TubeDesk is not affiliated with it.</p>
  </section>
${sec('What you get in TubeDesk.', pts([
  ['Your channel, in sentences.', 'Where viewers find you, whether they stay, and what worked, before any chart.'],
  ['One thing to do first.', 'The report ranks what is holding the channel back, biggest problem first.'],
  ['Fixes with undo.', 'Bulk changes to titles, descriptions and tags, previewed first and undone in one click.'],
  ['A/B title tests.', 'Two or three titles take turns, one a day. The winner stays.'],
]))}
  <section class="ap-sec">${frame('s-videos', 'The TubeDesk video table: every video against the channel\'s usual result, with things to fix.')}${SAMPLE}</section>
${sec('Not in TubeDesk yet.', notYet)}
${sec('Try it in two minutes.', switchSteps)}
${sec('Questions.', faq([
  ['Is there a browser extension?', 'Not for the hosted app. The free, open-source Mac version has one for youtube.com.'],
  ['What does it cost?', 'Free for new accounts until January 2, 2027. Then Creator is $9 a month or $79 a year, and the Free plan keeps the channel report and research. Accounts made before January 12 keep Creator at $6 a month.'],
  ['Can I undo a bulk change?', 'Yes. Titles, descriptions and tags go back exactly as they were, from Recent changes.'],
]))}
${end('See your channel in TubeDesk.')}` });

pages.push({ file: 'youtube-channel-audit.html', og: 'shots/s-check.jpg', title: 'Free YouTube channel audit, no sign-up | TubeDesk', crumb: 'YouTube channel audit', desc: 'Audit any YouTube channel free: upload rhythm, typical views, an earnings estimate and what to fix in titles, descriptions and tags. No sign-up.', body: `
${hero('Free YouTube channel audit.', 'Paste any channel. See how often it uploads, what a typical video gets, and what to fix. No sign-up.', `<div class="ap-ctas"><a class="pill" href="${APP}/check">Audit a channel free</a><a class="more" href="${APP}">Full report for your channel</a></div>`)}
  <section class="ap-sec first">${frame('s-check', 'The free channel check: subscribers, uploads a week, typical views, an earnings estimate and three things noticed about titles, descriptions and tags.')}${SAMPLE}</section>
${sec('What the free audit checks.', specs([
  ['Uploads a week', 'From the dates of the last 15 uploads.', 'TubeDesk calculation'],
  ['Typical views', 'The middle view count of the last 15 uploads, so one hit does not skew it.', 'TubeDesk calculation'],
  ['Titles', 'Titles over 70 characters, which phones cut off, or under 20, which say too little.', 'Public video data'],
  ['Descriptions', 'Descriptions under 100 words, which give YouTube little to go on.', 'Public video data'],
  ['Tags', 'Videos with fewer than five tags.', 'Public video data'],
  ['Earnings estimate', 'A range from public views and typical ad rates. Not a YouTube figure, and not the channel\'s real earnings.', 'TubeDesk estimate'],
], ['Check', 'What it looks at', 'Source']) + `<p class="ap-note left">The free audit reads public YouTube data only and saves nothing. There is a daily limit on free checks for everyone.</p>`)}
${sec('Your own channel: the full report.', pts([
  ['A score from 0 to 100.', 'Built from parts you can open: titles and tags, upload rhythm, videos that take off, likes and comments, subscriber growth.'],
  ['Biggest problem first.', 'Each problem says how many videos it affects, with a Fix it button.'],
  ['Your private numbers.', 'Watch time, where views come from and the searches that found you, from YouTube Analytics.'],
  ['Free after launch too.', 'The channel report stays on the Free plan.'],
]) + frame('s-report', 'The full channel report after Google sign-in: a score, three graded parts and what to fix first.') + SAMPLE)}
${sec('Questions.', faq([
  ['Do I need an account?', 'Not for the free audit. The full report needs Google sign-in so TubeDesk can read your private YouTube Analytics.'],
  ['Can I audit a competitor?', 'Yes. The free audit works on any public channel. Paste its link or @handle.'],
  ['Will TubeDesk change my channel?', 'Not unless you approve a change. Every fix shows its before and after first, and can be undone.'],
]))}
${end('Audit your own channel.')}` });

pages.push({ file: 'youtube-title-checker.html', og: 'shots/s-title.jpg', title: 'Free YouTube title checker | TubeDesk', crumb: 'YouTube title checker', desc: 'Type a YouTube title and get a checklist: length, whether phones cut it off, the hook, numbers, stakes and clutter. Free, no sign-in, nothing saved.', body: `
${hero('Free YouTube title checker.', 'Type the title you are thinking of. Get a checklist of what works and what to change.', `<div class="ap-ctas"><a class="pill" href="${APP}/title-checker">Check a title free</a><a class="more" href="youtube-channel-audit.html">Audit a whole channel</a></div>`)}
  <section class="ap-sec first">${frame('s-title', 'The free title checker: a checklist score out of 100, what to change and what already works.')}${SAMPLE}</section>
${sec('What it checks.', specs([
  ['Length', '30 to 60 characters fits most layouts.'],
  ['Cut off on phones', 'Titles over about 70 characters get cut.'],
  ['The hook', 'The first three words carry the subject.'],
  ['Something specific', 'A number, a time frame or an amount.'],
  ['Stakes or a question', 'A question, a contrast, a "why" or a consequence.'],
  ['Strong words, not too many', 'One or two, not a pile of them.'],
  ['Clutter', 'At most one all-caps word, no "!!!" or "???", no hashtag or emoji pile.'],
  ['Your keyword', 'Optional: is it there, and in the first half?'],
]) + `<p class="ap-note left">The score is a checklist, not a prediction of clicks and not a YouTube number. Your real click-through rate is in YouTube Studio.</p>`)}
${sec('Then test it for real.', pts([
  ['A/B title tests.', 'Two or three titles take turns on your video, one a day. The winner stays.'],
  ['Fixed on YouTube.', 'Change a title from TubeDesk and undo it later if you want.'],
]))}
${end('Test titles on your own channel.')}` });

pages.push({ file: 'youtube-title-optimizer.html', og: 'shots/s-report.jpg', title: 'YouTube title optimizer that applies the fix | TubeDesk', crumb: 'YouTube title optimizer', desc: 'Find the YouTube titles that are not working, see a better title beside each one, apply it on YouTube with undo, and learn a week later if it worked.', body: `
${hero('A YouTube title optimizer that makes the change.', 'TubeDesk finds the titles holding your channel back, shows a better one beside each, and changes it on YouTube when you say yes.', `<div class="ap-ctas"><a class="pill" href="${APP}">Fix my titles free</a><a class="more" href="${APP}/title-checker">Check one title, no sign-in</a></div>`)}
  <section class="ap-sec first">${frame('s-report', 'The channel report: a score, three graded parts, and what to fix first with Fix it buttons.')}${SAMPLE}</section>
${sec('How to fix YouTube titles that are not working.', `<ol class="steps3"><li><b>Find them</b><span>The report lists titles that are too long, too short, or still a file name, and says how many videos each problem affects.</span></li><li><b>See the before and after</b><span>Each video gets a suggested title next to the one it has now. Edit any of them, or skip a video.</span></li><li><b>Apply, then check</b><span>The new titles go to YouTube when you approve them. A week later TubeDesk compares those videos with the rest of your channel.</span></li></ol>`)}
${sec('What makes it different from a title generator.', pts([
  ['It starts from your channel.', 'Not a blank box. It reads the titles you already have and picks the ones worth changing.'],
  ['It makes the change.', 'No copying and pasting into YouTube Studio, video by video.'],
  ['One click to undo.', 'Every title goes back exactly as it was.'],
  ['It tells you if it worked.', 'The changed videos against the rest of your channel, in a sentence. If it did not help, it says so.'],
]))}
${sec('What it looks for in a title.', specs([
  ['File names left as titles', '"Short 31 FINAL" tells viewers and YouTube nothing.'],
  ['Cut off on phones', 'Titles over about 70 characters get cut.'],
  ['Too short to say anything', 'Titles under 20 characters.'],
  ['The hook', 'Whether the first three words carry the subject.'],
  ['Something specific', 'A number, a time frame or an amount.'],
]) + `<p class="ap-note left">These are checks, not a prediction of clicks. For proof, test the title: <a href="optimize.html">A/B title tests</a> let two or three titles take turns, one a day, and keep the winner.</p>`)}
${sec('Questions.', faq([
  ['Is the YouTube title optimizer free?', 'Yes for new accounts until January 2, 2027. After that, changing titles from TubeDesk is part of Creator at $9 a month, or $6 a month for people who joined before that date. The channel report and the one-title checker stay free.'],
  ['Will changing a title hurt my video?', 'It can go either way, which is why TubeDesk shows the result a week later and keeps the old title so you can put it back in one click.'],
  ['Can it change titles without asking me?', 'No. Nothing reaches YouTube until you approve it.'],
  ['Does it work for Shorts?', 'Yes. Shorts are compared with Shorts and long videos with long videos.'],
]))}
${end('See which of your titles to fix.')}` });

pages.push({ file: 'youtube-analytics-plain-english.html', og: 'shots/app-home.jpg', title: 'YouTube analytics in plain English | TubeDesk', crumb: 'YouTube analytics in plain English', desc: 'YouTube analytics explained in plain English: what your views, watch time and traffic sources mean, in sentences, and the one thing to fix first.', body: `
${hero('YouTube analytics, in plain English.', 'No charts to decode. TubeDesk reads your channel and says what is happening, in sentences.', go())}
  <section class="ap-sec first">${frame('app-home', 'The TubeDesk home screen: the channel read in sentences, the one thing to do first, and the numbers underneath.', 2880, 1800)}${SAMPLE}</section>
${sec('What YouTube Studio shows, and what TubeDesk says.', specs([
  ['Views', '"Views are up 18% this month."'],
  ['Traffic sources', '"71% of your views come from YouTube search."'],
  ['Average percentage viewed', '"Viewers watch 44% of a video."'],
  ['A video far above the others', '"This one did 5&times; your usual."'],
  ['Thin titles, tags, descriptions', '"Give 9 videos real titles." With a button that does it.'],
], ['The number', 'The sentence']) + `<p class="ap-note left">Example sentences from a sample channel. Yours are written from your own YouTube Analytics numbers.</p>`)}
${sec('Why sentences.', pts([
  ['Hours back.', 'The question is rarely "what is my watch time". It is "what should I do". TubeDesk answers that one first.'],
  ['One thing, not a hundred scores.', 'The fix most likely to move your channel, at the top.'],
  ['The numbers are still there.', 'Every sentence sits on the chart it came from. Open it when you want the detail.'],
  ['Proof, not guesses.', 'A week after a fix, the changed videos against the rest of your channel.'],
]))}
${sec('Questions.', faq([
  ['Where do the numbers come from?', 'From your own YouTube Analytics, after you sign in with Google. TubeDesk does not estimate your private numbers.'],
  ['How fresh are they?', 'YouTube Analytics runs about three days behind. Every screen names the last day it has.'],
  ['Is it free?', 'Yes. The channel read and report are on the Free plan, and new accounts get everything free until January 2, 2027.'],
  ['Do I need to understand YouTube Studio first?', 'No. If you can read a sentence, you can read your channel.'],
]))}
${end()}` });

pages.push({ file: 'youtube-analytics-chatgpt-claude.html', og: 'shots/s-charts.jpg', title: 'Can ChatGPT or Claude read my YouTube analytics? | TubeDesk', crumb: 'YouTube analytics and AI apps', desc: 'Why TubeDesk does not pass your YouTube Analytics to ChatGPT or Claude, and how it explains your numbers in plain sentences instead.', body: `
${hero('Your YouTube analytics, in plain sentences.', 'TubeDesk explains your numbers itself, so your YouTube data never has to leave it.', go())}
${sec('Why not in ChatGPT or Claude?', `<p class="what">Google does not allow apps that use its sign-in to pass YouTube data to an outside AI app. TubeDesk follows that rule: its ChatGPT and Claude connector only checks titles and descriptions you paste into the chat. Your channel's numbers stay in TubeDesk, which reads them to you in sentences. For a chat about your channel, use Ask TubeDesk inside the app: type a question like "why did my views drop?" and TubeDesk's own AI answers from your numbers. No outside AI app gets your channel's data.</p>`)}
${sec('What TubeDesk tells you.', specs([
  ['Channel analytics', 'Views, watch time, subscribers and average viewing, from YouTube Analytics.'],
  ['Traffic and searches', 'Where views come from, impressions and click-through, the searches that found you.'],
  ['Video by video', 'Each video against your usual result, with a checklist.'],
  ['Channel report', 'What is holding the channel back, biggest problem first.'],
]) + frame('s-report', 'The TubeDesk channel report: a score, three graded parts and what to fix first.') + SAMPLE)}
${sec('Questions.', faq([
  ['Can I paste a title into ChatGPT and have TubeDesk check it?', 'Yes. Add the TubeDesk connector and paste the title or description. It does not see your channel.'],
  ['Can TubeDesk change my channel on its own?', 'No. Every change is previewed and needs your click, and one click undoes it.'],
]))}
${end()}` });

// Guide: Marketing's "find outlier videos" text (was docs/guides/find-outlier-videos.md, rendered by Jekyll without the
// site's header, footer or search tags). Same address as before, so existing links keep working.
pages.push({ file: 'guides/find-outlier-videos.html', og: 'screenshots/radar.jpg', ogAlt: 'TubeDesk virality radar scoring title and thumbnail variants', title: 'How to find outlier videos in your YouTube niche | TubeDesk', crumb: 'Find outlier videos', desc: 'An outlier is a video doing several times its channel\'s usual views. How to find them in your niche for free with TubeDesk, and what to do next.', body: `
  <article class="legal guide">
  <h1>How to find outlier videos in your YouTube niche (free, self-hosted)</h1>
  <p class="lead">An outlier is a video doing several times its channel's usual views. Here's how to find them in your niche for free with TubeDesk, and what to do next.</p>

  <h2>What an outlier is</h2>
  <p>An outlier is a video that gets far more views than its channel normally does. A channel that usually gets 5,000 views per video and suddenly has one at 60,000 has found a topic or a package the audience wanted. Raw view counts hide this: a 60,000-view video is ordinary on a big channel and a signal on a small one. So the useful measure is views divided by the channel's median.</p>

  <h2>Two ways to measure it</h2>
  <ol>
    <li><b>Views &divide; channel median (per format).</b> Compare Shorts with Shorts and long videos with long videos, or Shorts will swamp the median.</li>
    <li><b>Views &divide; subscribers, plus velocity.</b> For channels you don't track yet, a video with many more views than the channel has subscribers, gaining fast, is a breakout.</li>
  </ol>

  <h2>Doing it in TubeDesk</h2>
  <ol>
    <li><b>Install.</b> You need Node 20+ and a Google Cloud project with the YouTube Data API v3 and YouTube Analytics API (<a href="https://github.com/WealthRxAi/tubedesk#setup-once-10-minutes">setup steps</a>).
      <pre><code>git clone https://github.com/WealthRxAi/tubedesk
cd tubedesk
npm install &amp;&amp; npm start   # open http://localhost:4949</code></pre></li>
    <li><b>Add your channel and competitors.</b> Under Channels, <b>Connect with Google</b> adds the channels you own. Then add 5 to 10 competitors by handle or URL under <b>Competitors</b>.</li>
    <li><b>Open Outliers.</b> TubeDesk lists videos across your channel and the competitors, ranked by views &divide; channel median, per format.</li>
    <li><b>Use the breakout finder.</b> Search a topic to surface videos with high views &divide; subscribers and fast velocity from channels you don't watch yet.</li>
    <li><b>Let the daily snapshot watch for you.</b> Competitors get a daily snapshot, so a new 3&times; breakout on a channel you watch shows up as an alert in the app.</li>
  </ol>

  <h2>What to do with an outlier</h2>
  <p>Don't copy the title. Ask why it won: the topic, the promise in the title, or the thumbnail. TubeDesk's title structure analysis (under <b>Trending &amp; niches</b>) shows the pattern without copying wording.</p>
  <p>Then write 2 to 8 of your own title and thumbnail options and score them in the <b>virality radar</b> before you publish. It predicts views against your usual and shows an 80% range, calibrated on your own channel's history.</p>
  <figure class="shot"><img src="screenshots/radar.jpg" alt="TubeDesk virality radar scoring title and thumbnail variants" width="1168" height="1230" loading="lazy"></figure>

  <h2>Why self-hosted</h2>
  <p>Your channel data, API keys and competitor lists stay on your machine. It's free and MIT-licensed; the cost is your own YouTube API quota, which TubeDesk tracks with a quota meter and a response cache.</p>
  <p>Rather not install anything? The hosted app at <a href="${APP}">app.gettubedesk.com</a> reads your channel with a Google sign-in, and <a href="${APP}/check">the free channel check</a> needs no sign-up.</p>
  <p>Star the repo if it helps, and open an issue with what you'd want next: <a href="https://github.com/WealthRxAi/tubedesk">github.com/WealthRxAi/tubedesk</a>.</p>
  </article>` });

// Guide: Marketing's "did my title change work" article (Google Doc 1EsXNOyFJE7wgXhb91eT_SexTs7qQt4j0depwddo7X9M, Dec 24).
// Prices and plan facts match pricing.html; the change log and the week-later comparison are real features (src/services/changelog.js).
pages.push({ file: 'guides/did-my-title-change-work.html', og: 'shots/s-report.jpg', ogAlt: 'The TubeDesk channel report: a score, three graded parts and what to fix first.', title: 'Did My YouTube Title Change Work? How to Check in 7 Days', crumb: 'Did my title change work?', desc: 'You changed a title or thumbnail and views moved. Was it the change, or just a good week? A 5-step way to tell, using numbers YouTube Studio already shows.', body: `
  <article class="legal guide">
  <h1>Did my YouTube title change work? How to check in 7 days</h1>
  <p class="byline"><i>By the TubeDesk team &middot; <time datetime="2026-12-24">December 24, 2026</time></i></p>
  <p class="lead">You rewrote the title on an old video. Two days later views are up. It feels like it worked.</p>
  <p>Maybe it did. Or maybe the whole channel had a good week, a Short took off and pulled people into your back catalog, or the video was already climbing. A title change and a good week look the same on a views chart.</p>
  <p>Here is a simple way to tell them apart, using only numbers YouTube Studio already shows you.</p>

  <h2>1. Write down what you changed, and when</h2>
  <p>Before anything else, note the video, the exact old title (or thumbnail), the new one, and the date and time you changed it. YouTube does not keep a history of your edits for you, so if you change three videos on Monday and one on Wednesday, a week later you won't remember which was which.</p>
  <p>One change per video at a time. If you change the title and the thumbnail together and views go up, you'll never know which one did it.</p>

  <h2>2. Wait a full 7 days</h2>
  <p>Daily views swing by weekday. A video that gets most of its views on weekends will look "better" on Saturday no matter what you did on Thursday. Compare the 7 days after the change with the 7 days before it, so each period has every weekday once.</p>

  <h2>3. Look at impressions click-through rate first, then views</h2>
  <p>In YouTube Studio, open the video, go to Analytics, then Reach. Two numbers matter:</p>
  <ul>
    <li><b>Impressions:</b> how often YouTube showed your thumbnail.</li>
    <li><b>Impressions click-through rate (CTR):</b> how often people who saw it clicked.</li>
  </ul>
  <p>A title or thumbnail change mostly works through CTR. If CTR went up and impressions held steady, the change is doing its job. If CTR is flat but views went up, something else brought the traffic.</p>

  <h2>4. Compare against the rest of your channel</h2>
  <p>This is the step most people skip. Take your channel's total views for the same two weeks, minus the video you changed. If the rest of the channel grew 30% and your changed video grew 30%, the title probably did nothing: the whole channel moved. If the rest of the channel was flat and your video grew 30%, that's a real signal.</p>

  <h2>5. Decide: keep, change back, or try again</h2>
  <ul>
    <li><b>CTR up, video beat the channel:</b> keep it, and use the same idea on similar videos.</li>
    <li><b>No difference after 7 days:</b> it's a coin flip. Keep whichever title is clearer.</li>
    <li><b>CTR down:</b> change it back. Old videos recover; you've lost a week, not the video.</li>
  </ul>
  <p>If your channel has YouTube Studio's built-in Test &amp; Compare, use it for thumbnails (and titles where it's offered): it splits traffic for you, which beats a before-and-after.</p>

  <h2>The short version</h2>
  <p>Log the change. Wait seven days. Check CTR, not just views. Compare with the rest of the channel. Then keep, revert or retry.</p>

  <h2>Doing this for more than a few videos</h2>
  <p>Doing it by hand works for one or two videos. It falls apart when you're changing ten titles a month, or reporting to a client.</p>
  <p>TubeDesk logs every change it makes on YouTube: who made it, what changed and when, with undo. Once YouTube has a full week of numbers, the changed videos are compared with the rest of the channel in one sentence you can paste into a report. It's free to try until January 2, 2027 for new accounts, and the Free plan stays $0 for one channel after that.</p>
  <p>We don't promise more views; nobody honest can. What a log does is stop you guessing.</p>
  <p><a class="pill" href="pricing.html?ref=guide-title-change">See plans &rarr;</a></p>
  </article>` });

// Guide: Marketing's "why did my views drop" article (Google Doc 1AZ1pQL7SxRwT_mhJ8JCYKnMfL_l2zZPR1wGdOGk_4g0, Dec 30).
// Product lines match index.html and pricing.html (free for one channel, approve first, undo titles/tags/descriptions,
// the "what we never do" line). Two FAQ answers keep only what YouTube Studio itself shows (no shadowban or deletion claims).
pages.push({ file: 'guides/why-did-my-youtube-views-drop.html', og: 'shots/s-report.jpg', ogAlt: 'The TubeDesk channel report: a score, three graded parts and what to fix first.', title: 'Why Did My YouTube Views Drop? A 5-Step Check (2027)', crumb: 'Why did my views drop?', desc: 'Views fell and you don\'t know why? Check these five reports in YouTube Studio, in this order, to find the one cause worth fixing before you upload again.', body: `
  <article class="legal guide">
  <h1>Why did my YouTube views drop? Check these 5 things, in this order</h1>
  <p class="byline"><i>By the TubeDesk team &middot; <time datetime="2026-12-30">December 30, 2026</time></i></p>
  <p class="lead">Your views were steady, then they weren't. The natural reaction is to upload more, change your thumbnails, or decide the algorithm hates you. Don't do any of that yet.</p>
  <p>A drop almost always has one main cause, and YouTube Studio already shows you which one. You just have to read the reports in the right order.</p>
  <p>Here is the order we use. Each step rules something out, so stop at the first one that explains the drop.</p>

  <h2>1. Compare the right dates</h2>
  <p>Open YouTube Studio &rarr; Analytics and set the range to the last 28 days, then compare it with the 28 days before. Short ranges swing for no reason: a single video that did well three weeks ago will make this week look like a collapse.</p>
  <p>Also check the calendar. Late December and the weeks after big holidays change how people watch. If your drop lines up with a holiday week, compare with the same weeks last year before you change anything.</p>
  <p><b>What it rules out:</b> a &ldquo;drop&rdquo; that is really one unusual spike ending.</p>

  <h2>2. Find out where the lost views came from</h2>
  <p>Go to Analytics &rarr; Content &rarr; Traffic source. YouTube splits your views by where they started: Browse features (home page), Suggested videos, YouTube search, Shorts feed, external sites and so on.</p>
  <p>Look for the one source that shrank the most. That single line tells you what kind of problem you have:</p>
  <ul>
    <li><b>Browse or Suggested fell:</b> YouTube showed your videos to fewer people, or fewer of them clicked. Go to step 3.</li>
    <li><b>YouTube search fell:</b> people stopped searching for your topic, or another video now ranks above yours. Search your main keyword in a private window and see who is on top.</li>
    <li><b>Shorts feed fell:</b> look at how many viewers kept watching versus swiped away (the &ldquo;viewed vs swiped away&rdquo; figure on each Short).</li>
    <li><b>External fell:</b> a link that used to send traffic (a forum post, a newsletter) stopped sending it.</li>
  </ul>
  <p><b>What it rules out:</b> guessing. You now know which door the viewers stopped coming through.</p>

  <h2>3. Check impressions and click-through rate together</h2>
  <p>For Browse and Suggested, open Analytics &rarr; Reach and look at two numbers side by side: <b>Impressions</b> (how often YouTube showed your thumbnail) and <b>Impressions click-through rate</b> (how often people clicked).</p>
  <ul>
    <li><b>Impressions down, CTR about the same:</b> YouTube is showing you less. This usually follows weaker viewer response on recent uploads. Go to step 4.</li>
    <li><b>Impressions about the same, CTR down:</b> people see your videos but don't click. The packaging (title and thumbnail) is the problem. Fix that first and leave the content alone.</li>
    <li><b>Both down:</b> start with the recent uploads in step 4.</li>
  </ul>

  <h2>4. Look at your last five uploads, not your whole channel</h2>
  <p>Open each of your last five videos and compare them with your channel's typical performance (YouTube shows this as a ranking against your recent videos). If one or two recent uploads did far worse than usual, YouTube is reacting to them. Ask what was different: a new topic, a different length, a title that promised something the video didn't deliver.</p>
  <p>Check <b>average view duration</b> and the audience retention graph for those videos. A steep drop in the first 30 seconds means the opening doesn't match what the title and thumbnail promised.</p>

  <h2>5. Rule out the rare causes last</h2>
  <p>Only after the first four steps, check the things people usually blame first:</p>
  <ul>
    <li><b>A Community Guidelines strike or limited ads:</b> you would see a notice in Studio.</li>
    <li><b>A change in your upload schedule:</b> a gap of several weeks often shows up as a slow, steady slide.</li>
    <li><b>Your audience's interest moving on:</b> if a topic was hot last quarter, the drop may be the topic, not your channel.</li>
  </ul>

  <h2>Fix one thing, then wait</h2>
  <p>Once you know the cause, change one thing: one title, one thumbnail, or the opening of your next video. Then give it about a week before you judge it. If you change three things at once, you will never know which one worked. <a href="guides/did-my-title-change-work.html">How to check a title change in 7 days</a>.</p>

  <h2>Or let TubeDesk do the check</h2>
  <p>TubeDesk reads your YouTube Studio data for you and tells you, in <a href="youtube-analytics-plain-english.html">plain English</a>, what is happening and the one thing to fix first. It needs no browser extension, nothing changes until you approve it, and any title, tag or description change can be undone in one click. It is free for one channel.</p>
  <p><a class="pill" href="${APP}/check?ref=guide-views-drop">Check my channel &rarr;</a></p>
  <p class="ap-note left">We do not sell your data, show ads, or use your YouTube data to train AI models. You can remove TubeDesk's access at any time in your <a href="https://myaccount.google.com/permissions">Google account settings</a>.</p>
  <p>More free checks: the <a href="youtube-channel-audit.html">channel audit</a>, the <a href="youtube-title-checker.html">title checker</a>, and how to <a href="guides/find-outlier-videos.html">find outlier videos</a> in your niche.</p>

  <h2>Questions</h2>
  ${faq([
    ['Is my channel shadowbanned?', 'Run the five checks above before you assume it. A Community Guidelines strike or limited ads shows as a notice in YouTube Studio, and the traffic source report shows which kind of view fell.'],
    ['Should I delete videos that did badly?', 'No. Deleting a video does not fix the cause, and its views are gone for good. Fix the title and thumbnail, or leave it.'],
    ['How long does a drop usually last?', 'It depends on the cause. A packaging fix can show up within a week; a topic that lost interest won\'t come back on its own.'],
  ])}
  </article>` });

for (const p of pages) { fs.mkdirSync(path.dirname(path.join(DOCS, p.file)), { recursive: true }); fs.writeFileSync(path.join(DOCS, p.file), page(p)); }
// hand-written pages: the shared header and footer, and the same search and share tags as the generated pages
const HAND = {
  'help.html': { title: 'TubeDesk help: approvals, undo, disconnect and delete', crumb: 'Help' },
  'privacy.html': { crumb: 'Privacy Policy', desc: 'How TubeDesk, the YouTube analytics app from LLCreativity LLC, collects, uses, keeps and deletes your data, including your Google and YouTube data.' },
  'terms.html': { crumb: 'Terms of Service', desc: 'The terms for using TubeDesk, the YouTube analytics app from LLCreativity LLC: accounts, plans, YouTube data, changes with undo, and your rights.' },
};
const handPages = [];
for (const [f, o] of Object.entries(HAND)) {
  let t = fs.readFileSync(path.join(DOCS, f), 'utf8');
  t = t.replace(/( {2}<p class="fbar"[\s\S]*?<\/p>\n)? {2}<header class="site">[\s\S]*?<\/header>/, header(f));
  t = t.replace(/ {2}<footer class="site">[\s\S]*?<\/footer>(\s*<script[^>]*>[\s\S]*?<\/script>)*/, footer);
  const title = o.title || t.match(/<title>([\s\S]*?)<\/title>/)[1];
  const desc = o.desc || t.match(/<meta name="description" content="([^"]*)">/)[1];
  // everything between <title> and the stylesheet is ours to write
  t = t.replace(/<title>[\s\S]*?<\/title>[\s\S]*?(?=<link rel="stylesheet")/, `<title>${title}</title>\n${headTags({ file: f, title, desc })}\n${jsonLd({ file: f, title, desc, body: t, crumb: o.crumb, docs: DOCS })}\n`);
  fs.writeFileSync(path.join(DOCS, f), t);
  handPages.push({ file: f, title, desc });
}
// the TikTok sign-in return page is for the Mac app, not for search
{
  const f = path.join(DOCS, 'tiktok-callback.html'); let t = fs.readFileSync(f, 'utf8');
  if (!t.includes('name="robots"')) fs.writeFileSync(f, t.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="robots" content="noindex">'));
}
// GitHub Pages serves 404.html for any missing address, so its links and styles are absolute
fs.writeFileSync(path.join(DOCS, '404.html'), notFound('<link rel="icon" href="/tubedesk-icon.png" type="image/png">\n<link rel="stylesheet" href="/styles.css">'));
// IndexNow: the key file proves the site owns the key used to announce changed pages to Bing and others
fs.writeFileSync(path.join(DOCS, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY);
// AI assistants: a short guide to the site, and every page as plain text
const ALLP = [...pages, ...handPages];
fs.writeFileSync(path.join(DOCS, 'llms.txt'), llmsTxt(ALLP));
fs.writeFileSync(path.join(DOCS, 'llms-full.txt'), `# TubeDesk: every page of gettubedesk.com as plain text\n\n` + ALLP.map(p => `----\nURL: ${url(p.file)}\n\n${pageText(fs.readFileSync(path.join(DOCS, p.file), 'utf8'))}`).join('\n\n') + '\n');
// search engines: every page, with the day it last changed (today if this build changed it, else its last commit)
const today = new Date().toISOString().slice(0, 10);
const git = (...a) => execFileSync('git', a, { cwd: path.join(DOCS, '..'), encoding: 'utf8' }).trim();
const lastmod = f => {
  try {
    try { git('diff', '--quiet', 'HEAD', '--', `docs/${f}`); } catch { return today; } // changed and not yet committed
    return git('log', '-1', '--format=%cs', '--', `docs/${f}`) || today;
  } catch { return today; }
};
fs.writeFileSync(path.join(DOCS, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${ALLP.map(p => `  <url><loc>${url(p.file)}</loc><lastmod>${lastmod(p.file)}</lastmod></url>`).join('\n')}
</urlset>
`);
fs.writeFileSync(path.join(DOCS, 'robots.txt'), ROBOTS);
console.log(`built ${pages.length} pages`);
