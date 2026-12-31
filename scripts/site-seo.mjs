// Search and answer-engine metadata for the public site (gettubedesk.com), used by build-site.mjs.
// Everything here restates facts already on the pages: no ratings, reviews or numbers that the site does not show.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const SITE = 'https://gettubedesk.com/';
export const APP = 'https://app.gettubedesk.com';
export const url = file => SITE + (file === 'index.html' ? '' : file);
// IndexNow lets Bing, Yandex and others learn about changed pages at once. The key is public by design.
export const INDEXNOW_KEY = '7c1f4e9a2b8d4c3fa6e05d19b2c4a7e8';

// Pixel sizes of the share images, so link previews do not have to fetch the picture to lay it out.
const SIZES = { 'shots/app-home.jpg': [2880, 1800], 'media/tubedesk-demo.jpg': [1280, 720] };
const size = og => SIZES[og] || (og.startsWith('shots/s-') ? [2160, 1350] : null);

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Text inside JSON-LD: tags removed, entities decoded, and "</" broken so it cannot end the script element.
const NAMED = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', mdash: '\u2014', ndash: '\u2013', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', times: '\u00d7', rsaquo: '', lsaquo: '', middot: '\u00b7', hellip: '\u2026', copy: '\u00a9' };
const decode = s => s.replace(/&#(\d+);/g, (m, n) => (n === '8249' || n === '8250' || n === '10003') ? (n === '10003' ? 'yes' : '') : String.fromCodePoint(Number(n)))
  .replace(/&([a-z]+);/g, (m, n) => n in NAMED ? NAMED[n] : m);
const plain = html => decode(String(html).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const json = o => JSON.stringify(o).replace(/<\//g, '<\\/');

const ORG = {
  '@type': 'Organization', '@id': SITE + '#org', name: 'LLCreativity LLC', url: SITE,
  brand: { '@type': 'Brand', name: 'TubeDesk' },
  logo: { '@type': 'ImageObject', url: SITE + 'tubedesk-icon.png', width: 1024, height: 1024 },
  sameAs: ['https://github.com/WealthRxAi/tubedesk'],
};
const WEBSITE = { '@type': 'WebSite', '@id': SITE + '#website', name: 'TubeDesk', url: SITE, inLanguage: 'en', publisher: { '@id': SITE + '#org' } };
// The three plans on pricing.html. Paid plans start January 2, 2027 for accounts made from December 27, 2026 (January 12 for earlier accounts); Agency and Managed are sold now.
export const APPLICATION = {
  '@type': 'SoftwareApplication', '@id': SITE + '#app', name: 'TubeDesk', url: SITE,
  applicationCategory: 'BusinessApplication', applicationSubCategory: 'YouTube analytics', operatingSystem: 'Web, macOS',
  description: 'TubeDesk reads a YouTube channel in plain sentences, names the one thing to fix first and applies title, tag and description fixes on YouTube with one-click undo.',
  image: SITE + 'shots/app-home.jpg', screenshot: SITE + 'shots/app-home.jpg',
  publisher: { '@id': SITE + '#org' }, isAccessibleForFree: true,
  offers: [
    { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'USD', url: SITE + 'pricing.html' },
    // Google's app results read price and priceCurrency only; the billing period goes in the description.
    { '@type': 'Offer', name: 'Creator', price: '9', priceCurrency: 'USD', url: SITE + 'pricing.html', validFrom: '2027-01-02', description: '$9 a month or $79 a year, after the free launch. 5 channels.' },
    { '@type': 'Offer', name: 'Agency', price: '49', priceCurrency: 'USD', url: SITE + 'pricing.html', description: '$49 a month, available now. 25 channels, 10 team seats.' },
  ],
};
// Pages about the product itself carry the full SoftwareApplication; the rest point to it.
const APP_PAGES = new Set(['index.html', 'features.html', 'pricing.html', 'compare.html', 'vidiq-alternative.html', 'tubebuddy-alternative.html', 'youtube-analytics-chatgpt-claude.html', 'ai.html']);

// Every question a page answers in a <details><summary> block, so answer engines can quote the page's own words.
export const faqsIn = html => [...String(html).matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*([\s\S]*?)<\/details>/g)]
  .map(m => [plain(m[1]), plain(m[2])]).filter(([q, a]) => q && a);

let demoDate;
const videoDate = root => {
  if (demoDate !== undefined) return demoDate;
  try { demoDate = execFileSync('git', ['log', '-1', '--format=%cI', '--', 'docs/media/tubedesk-demo.mp4'], { cwd: path.join(root, '..'), encoding: 'utf8' }).trim() || null; }
  catch { demoDate = null; }
  return demoDate;
};

export function jsonLd({ file, title, desc, body, crumb, docs }) {
  const pageUrl = url(file);
  const graph = [ORG, WEBSITE];
  graph.push({ '@type': 'WebPage', '@id': pageUrl + '#page', url: pageUrl, name: plain(title), description: plain(desc), inLanguage: 'en',
    isPartOf: { '@id': SITE + '#website' }, about: { '@id': SITE + '#app' }, ...(file === 'index.html' ? {} : { breadcrumb: { '@id': pageUrl + '#crumbs' } }) });
  graph.push(APP_PAGES.has(file) ? APPLICATION : { '@type': 'SoftwareApplication', '@id': SITE + '#app', name: 'TubeDesk', url: SITE });
  if (file !== 'index.html') graph.push({ '@type': 'BreadcrumbList', '@id': pageUrl + '#crumbs', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'TubeDesk', item: SITE },
    { '@type': 'ListItem', position: 2, name: crumb || plain(title).replace(/\s*\|\s*TubeDesk$/, ''), item: pageUrl },
  ] });
  const qs = faqsIn(body);
  if (qs.length) graph.push({ '@type': 'FAQPage', '@id': pageUrl + '#faq', url: pageUrl, mainEntity: qs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
  if (/media\/tubedesk-demo\.mp4/.test(body)) {
    const up = videoDate(docs);
    if (up) graph.push({ '@type': 'VideoObject', '@id': SITE + '#demo', name: 'TubeDesk demo: read a channel, fix one thing, undo it',
      description: 'The real app, filmed with a sample channel: it reads the channel, picks the one thing to fix first, shows the before and after, and changes YouTube only when you press the button.',
      thumbnailUrl: SITE + 'media/tubedesk-demo.jpg', contentUrl: SITE + 'media/tubedesk-demo.mp4', uploadDate: up, duration: 'PT1M0S', publisher: { '@id': SITE + '#org' } });
  }
  return `<script type="application/ld+json">${json({ '@context': 'https://schema.org', '@graph': graph })}</script>`;
}

// Share, crawler and icon tags for one page. og is a path under the site.
export function headTags({ file, title, desc, og = 'shots/app-home.jpg', ogAlt, noindex = false }) {
  const s = size(og);
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<meta name="robots" content="${noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'}">`,
    `<link rel="canonical" href="${url(file)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="TubeDesk">`,
    `<meta property="og:locale" content="en_US">`,
    `<meta property="og:url" content="${url(file)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:image" content="${SITE}${og}">`,
    ...(s ? [`<meta property="og:image:width" content="${s[0]}">`, `<meta property="og:image:height" content="${s[1]}">`] : []),
    `<meta property="og:image:alt" content="${esc(ogAlt || 'TubeDesk reading a sample YouTube channel in plain sentences.')}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${SITE}${og}">`,
    `<meta name="theme-color" content="#ffffff">`,
    `<link rel="icon" href="tubedesk-icon.png" type="image/png">`,
    `<link rel="apple-touch-icon" href="tubedesk-icon.png">`,
    `<link rel="alternate" type="text/plain" title="TubeDesk for AI assistants" href="${SITE}llms.txt">`,
  ].join('\n');
}

// robots.txt: every crawler may read the site, and the answer-engine crawlers are named so no one has to guess.
export const ROBOTS = `# gettubedesk.com: the whole site may be crawled, by search engines and by AI assistants.
User-agent: *
Allow: /

# Answer engines and AI search, named on purpose: TubeDesk wants to be found and quoted.
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: Bingbot
User-agent: DuckAssistBot
User-agent: Amazonbot
User-agent: CCBot
Allow: /

Sitemap: ${SITE}sitemap.xml
`;

// The text an AI assistant reads first: what TubeDesk is, what it costs, and where each answer lives (llmstxt.org).
export function llmsTxt(pages) {
  const line = p => `- [${plain(p.title).replace(/\s*\|\s*TubeDesk$/, '')}](${url(p.file)}): ${plain(p.desc)}`;
  const group = (h, files) => `## ${h}\n\n${files.map(f => pages.find(p => p.file === f)).filter(Boolean).map(line).join('\n')}`;
  return `# TubeDesk

> TubeDesk is a YouTube analytics and channel-fixing app from LLCreativity LLC. You sign in with Google, and it reads your channel in plain sentences, names the one thing to fix first, and applies title, tag and description fixes on YouTube only after you approve them, with one-click undo.

Key facts:

- Website: https://gettubedesk.com. The app: https://app.gettubedesk.com (sign in with Google).
- Price: new accounts get everything free until January 2, 2027 (accounts made before December 27, 2026: until January 12, 2027). Agency ($49 a month) and Managed ($199 a month per channel) can be bought now. After that, Free stays $0 (1 channel), Creator is $9 a month or $79 a year (5 channels, fixes with undo, A/B title tests, Shorts), and Agency is $49 a month (25 channels, 10 seats). People who join before January 12, 2027 keep Creator at $6 a month.
- No change reaches YouTube without the user's approval, and one click undoes it. TubeDesk does not pass YouTube data to AI apps such as ChatGPT or Claude. To chat about a channel, Ask TubeDesk inside the app answers from the channel's own numbers.
- Changes to a channel happen only after the user approves them, and titles, tags and descriptions can be undone in one click.
- Free tools with no sign-up: a channel check (${APP}/check) and a title checker (${APP}/title-checker).
- A free, open-source Mac version exists at https://github.com/WealthRxAi/tubedesk.
- TubeDesk uses YouTube API Services and is not affiliated with or endorsed by YouTube, Google, OpenAI or Anthropic.
- Data: TubeDesk does not sell data, show ads, or use YouTube data to train AI models (see the privacy policy).

${group('Product', ['index.html', 'features.html', 'analytics.html', 'research.html', 'optimize.html', 'create.html', 'ai.html'])}

${group('Pricing and comparisons', ['pricing.html', 'compare.html', 'vidiq-alternative.html', 'tubebuddy-alternative.html'])}

${group('Free tools and guides', ['tools.html', 'youtube-channel-audit.html', 'youtube-title-checker.html', 'youtube-title-optimizer.html', 'youtube-analytics-plain-english.html', 'youtube-analytics-chatgpt-claude.html', 'guides/find-outlier-videos.html', 'guides/did-my-title-change-work.html', 'guides/why-did-my-youtube-views-drop.html'])}

## Optional

- [Help](${SITE}help.html): How approvals and undo work, and how to disconnect and delete.
- [Privacy Policy](${SITE}privacy.html)
- [Terms of Service](${SITE}terms.html)
- [Every page as plain text](${SITE}llms-full.txt)
`;
}

// Page HTML to readable plain text for llms-full.txt: headings kept as markdown, scripts, menus and footers dropped.
export function pageText(html) {
  let t = String(html);
  t = t.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<head>[\s\S]*?<\/head>/, '')
    .replace(/<header class="site">[\s\S]*?<\/header>/, '').replace(/<footer class="site">[\s\S]*?<\/footer>/, '')
    .replace(/<div class="hl-v" aria-hidden="true">[\s\S]*?<\/article>/g, '</article>').replace(/<div class="paddles">[\s\S]*?<\/div>/g, '')
    .replace(/<div class="(vids|chatstage|m-chat pad)[^"]*" aria-hidden="true">[\s\S]*?<\/div><\/(a|section)>/g, '</$2>');
  t = t.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/g, '\n\n# $1\n\n').replace(/<h2[^>]*>([\s\S]*?)<\/h2>/g, '\n\n## $1\n\n').replace(/<h3[^>]*>([\s\S]*?)<\/h3>/g, '\n\n### $1\n\n')
    .replace(/<summary>([\s\S]*?)<\/summary>/g, '\n\nQ: $1\n').replace(/<br\s*\/?>/g, ' ')
    .replace(/<\/(p|li|tr|div|section|figcaption|details|caption)>/g, '\n').replace(/<(td|th)[^>]*>/g, ' | ');
  t = t.replace(/<[^>]+>/g, ' ');
  return t.split('\n').map(l => plain(l).replace(/ ([.,;:!?)])/g, '$1').replace(/\( /g, '(')).filter(Boolean).join('\n').replace(/\n(#+ )/g, '\n\n$1').replace(/(#+ [^\n]+)\n/g, '$1\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const notFound = head => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page not found | TubeDesk</title>
<meta name="robots" content="noindex">
${head}
</head>
<body>
<div class="wrap narrow legal">
  <main>
    <h1>That page isn't here.</h1>
    <p>It may have moved. These are the pages most people want:</p>
    <ul>
      <li><a href="/">TubeDesk home</a></li>
      <li><a href="/features.html">Features</a></li>
      <li><a href="/pricing.html">Pricing</a></li>
      <li><a href="/tools.html">Free YouTube tools</a></li>
      <li><a href="/help.html">Help</a></li>
      <li><a href="${APP}">Sign in to the app</a></li>
    </ul>
  </main>
</div>
</body>
</html>
`;
