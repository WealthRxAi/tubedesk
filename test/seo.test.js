// Search and answer engines: the public site carries structured data, share tags and a guide for AI assistants,
// and the hosted app keeps its own addresses out of search so the site's pages are the ones that rank.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot } from './hosted-harness.mjs';

const DOCS = path.join(import.meta.dirname, '..', 'docs');
const read = f => fs.readFileSync(path.join(DOCS, f), 'utf8');
const graph = html => {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m, 'has JSON-LD');
  return JSON.parse(m[1])['@graph'];
};
const urls = read('sitemap.xml').match(/<loc>[^<]+<\/loc>/g).map(l => l.slice(5, -6));
const fileOf = u => u === 'https://gettubedesk.com/' ? 'index.html' : u.replace('https://gettubedesk.com/', '');

test('every page in the sitemap has a title, a description, a canonical address and share tags', () => {
  assert.ok(urls.length >= 18);
  for (const u of urls) {
    const html = read(fileOf(u));
    const title = html.match(/<title>([^<]+)<\/title>/)[1];
    assert.ok(title.length >= 20 && title.length <= 65, `${u}: title length ${title.length}`);
    const desc = html.match(/<meta name="description" content="([^"]+)">/)[1];
    assert.ok(desc.length >= 70 && desc.length <= 160, `${u}: description length ${desc.length}`);
    assert.ok(html.includes(`<link rel="canonical" href="${u}">`), `${u}: canonical`);
    for (const tag of ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card', 'twitter:title']) assert.ok(html.includes(`"${tag}"`), `${u}: ${tag}`);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${u}: one h1`);
    const types = graph(html).map(n => n['@type']);
    for (const t of ['Organization', 'WebSite', 'WebPage', 'SoftwareApplication']) assert.ok(types.includes(t), `${u}: ${t}`);
  }
});

test('the sitemap gives each page the day it last changed', () => {
  assert.equal((read('sitemap.xml').match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g) || []).length, urls.length);
});

test('questions answered on a page are marked up as an FAQ in the page\'s own words', () => {
  for (const f of ['index.html', 'pricing.html', 'vidiq-alternative.html']) {
    const html = read(f);
    const faq = graph(html).find(n => n['@type'] === 'FAQPage');
    assert.ok(faq, `${f}: FAQPage`);
    assert.equal(faq.mainEntity.length, (html.match(/<details>/g) || []).length, `${f}: one entry per question`);
    for (const q of faq.mainEntity) { assert.ok(q.name.endsWith('?'), q.name); assert.ok(!/[<>]/.test(q.acceptedAnswer.text), q.name); }
  }
});

test('prices in structured data match the pricing page and no rating is claimed', () => {
  const app = graph(read('pricing.html')).find(n => n['@type'] === 'SoftwareApplication');
  assert.deepEqual(app.offers.map(o => [o.name, o.price]), [['Free', '0'], ['Creator', '9'], ['Agency', '49']]);
  for (const f of fs.readdirSync(DOCS).filter(f => f.endsWith('.html'))) assert.ok(!/aggregateRating|"Review"/.test(read(f)), f);
});

test('the home page answers "What is TubeDesk?" and marks up its demo video', () => {
  const html = read('index.html');
  assert.match(html, /<h2>What is TubeDesk\?<\/h2>/);
  const v = graph(html).find(n => n['@type'] === 'VideoObject');
  assert.ok(v && v.uploadDate && v.contentUrl.endsWith('.mp4') && v.thumbnailUrl.endsWith('.jpg'));
});

test('robots.txt lets search and AI crawlers in and names the sitemap; llms.txt and the 404 page exist', () => {
  const r = read('robots.txt');
  for (const bot of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) assert.ok(r.includes(`User-agent: ${bot}`), bot);
  assert.ok(!/Disallow: \/\s*$/m.test(r), 'nothing is blocked');
  assert.match(r, /Sitemap: https:\/\/gettubedesk\.com\/sitemap\.xml/);
  const l = read('llms.txt');
  assert.match(l, /^# TubeDesk\n\n> /);
  for (const u of urls.filter(u => !/privacy|terms|help/.test(u))) assert.ok(l.includes(`(${u})`), `llms.txt links ${u}`);
  assert.ok(read('llms-full.txt').length > 20000);
  assert.match(read('404.html'), /<meta name="robots" content="noindex">/);
  assert.match(read('tiktok-callback.html'), /<meta name="robots" content="noindex">/);
});

test('the "did my title change work" guide is published, listed and linked from pricing', () => {
  const f = 'guides/did-my-title-change-work.html';
  const html = read(f);
  assert.match(html, /<title>Did My YouTube Title Change Work\? How to Check in 7 Days<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/gettubedesk\.com\/guides\/did-my-title-change-work\.html">/);
  assert.match(html, /<base href="\/">/);
  assert.match(html, /We don't promise more views; nobody honest can\./);
  assert.match(html, /href="pricing\.html\?ref=guide-title-change"/);
  assert.ok(urls.includes('https://gettubedesk.com/' + f), 'in sitemap.xml');
  assert.ok(read('llms.txt').includes('https://gettubedesk.com/' + f), 'in llms.txt');
  assert.ok(read('llms-full.txt').includes('URL: https://gettubedesk.com/' + f), 'in llms-full.txt');
  const pricing = read('pricing.html');
  const row = pricing.indexOf('Fixes on YouTube, with undo');
  const link = pricing.indexOf('href="guides/did-my-title-change-work.html"');
  assert.ok(row > 0 && link > row, 'pricing links the guide after the "Fixes on YouTube, with undo" row');
  assert.ok(link - row < 2000, 'the link sits next to the compare table');
});

test('the "why did my views drop" guide is published with FAQPage, listed, and linked from tools', () => {
  const f = 'guides/why-did-my-youtube-views-drop.html';
  const html = read(f);
  assert.match(html, /<title>Why Did My YouTube Views Drop\? A 5-Step Check \(2027\)<\/title>/);
  assert.match(html, /<meta name="description" content="Views fell and you don't know why\? Check these five reports in YouTube Studio, in this order, to find the one cause worth fixing before you upload again\.">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/gettubedesk\.com\/guides\/why-did-my-youtube-views-drop\.html">/);
  assert.match(html, /<h1>Why did my YouTube views drop\? Check these 5 things, in this order<\/h1>/);
  assert.match(html, /<base href="\/">/);
  assert.match(html, /"@type":"FAQPage"/);
  assert.match(html, /"name":"Is my channel shadowbanned\?"/);
  assert.match(html, /href="https:\/\/app\.gettubedesk\.com\/check\?ref=guide-views-drop"/);
  for (const l of ['youtube-channel-audit.html', 'youtube-title-checker.html', 'youtube-analytics-plain-english.html', 'guides/find-outlier-videos.html']) {
    assert.ok(html.includes(`href="${l}"`), 'links ' + l);
  }
  assert.ok(urls.includes('https://gettubedesk.com/' + f), 'in sitemap.xml');
  assert.ok(read('llms.txt').includes('https://gettubedesk.com/' + f), 'in llms.txt');
  assert.ok(read('llms-full.txt').includes('URL: https://gettubedesk.com/' + f), 'in llms-full.txt');
  assert.ok(read('tools.html').includes(`href="${f}"`), 'tools.html links it under Guides');
});

let s;
before(async () => { s = await boot(5300 + Math.floor(Math.random() * 40)); });
after(() => s?.stop());

test('the hosted app keeps itself out of search and points crawlers at the public site', async () => {
  const r = await fetch(s.base + '/robots.txt');
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.match(body, /Disallow: \/api\//);
  assert.match(body, /Sitemap: https:\/\/gettubedesk\.com\/sitemap\.xml/);
  for (const p of ['/', '/check', '/healthz']) assert.equal((await fetch(s.base + p)).headers.get('x-robots-tag'), 'noindex, follow', p);
});
