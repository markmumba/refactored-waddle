// build.js — fetches Contentful at deploy time, writes static HTML
// Env vars: CONTENTFUL_SPACE_ID, CONTENTFUL_ACCESS_TOKEN

const https = require('https');
const fs = require('fs');
const path = require('path');

const SPACE_ID = process.env.CONTENTFUL_SPACE_ID;
const ACCESS_TOKEN = process.env.CONTENTFUL_ACCESS_TOKEN;
const CONTENT_TYPE = 'articles';

if (!SPACE_ID || !ACCESS_TOKEN) {
  console.error('Missing CONTENTFUL_SPACE_ID or CONTENTFUL_ACCESS_TOKEN');
  process.exit(1);
}

function get(p) {
  return new Promise((resolve, reject) => {
    https.get(
      { hostname: 'cdn.contentful.com', path: p, headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve(JSON.parse(data)));
      }
    ).on('error', reject);
  });
}

function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── ASCII box around code blocks ──────────────────────────────────────────────
function asciiBox(text) {
  // tabs → 4 spaces so padding lines up; trim blank lines at the edges
  const lines = text.replace(/\t/g, '    ').replace(/^\s*\n|\n\s*$/g, '').split('\n');
  const width = Math.max(...lines.map((l) => l.length), 2);
  const top = '┌' + '─'.repeat(width + 2) + '┐';
  const bot = '└' + '─'.repeat(width + 2) + '┘';
  const mid = lines.map((l) => '│ ' + esc(l.padEnd(width)) + ' │').join('\n');
  return `${top}\n${mid}\n${bot}`;
}

const isCode = (n) => n.nodeType === 'text' && (n.marks || []).some((m) => m.type === 'code');
// A code-marked run that spans lines is a code block, even when Contentful
// put it in the same paragraph as prose.
const isBlockCode = (n) => isCode(n) && n.value.trim().includes('\n');

// ── Rich text → HTML renderer ─────────────────────────────────────────────────
function renderRichText(node) {
  if (!node) return '';

  if (node.nodeType === 'text') {
    let text = esc(node.value);
    if (!text) return '';
    const marks = node.marks || [];
    const isCode = marks.some((m) => m.type === 'code');
    if (isCode) return `<code>${text}</code>`;
    for (const mark of marks) {
      if (mark.type === 'bold') text = `<b>${text}</b>`;
      else if (mark.type === 'italic') text = `<i>${text}</i>`;
      else if (mark.type === 'underline') text = `<u>${text}</u>`;
    }
    return text;
  }

  // skip embedded assets entirely
  if (node.nodeType === 'embedded-asset-block') return '';

  const children = (node.content || []).map(renderRichText).join('');

  switch (node.nodeType) {
    case 'document': return children;
    case 'paragraph': {
      const nodes = node.content || [];
      const textNodes = nodes.filter((n) => n.nodeType === 'text' && n.value.trim());
      if (textNodes.length && textNodes.every(isCode)) {
        return `<pre>${asciiBox(textNodes.map((n) => n.value).join(''))}</pre>\n`;
      }
      // split into prose runs and code blocks
      let out = '';
      let run = [];
      const flush = () => {
        const html = run.map(renderRichText).join('').trim().replace(/\n+/g, '<br>');
        if (html.replace(/<br>/g, '').trim()) out += `<p>${html}</p>\n`;
        run = [];
      };
      for (const n of nodes) {
        if (isBlockCode(n)) { flush(); out += `<pre>${asciiBox(n.value)}</pre>\n`; }
        else run.push(n);
      }
      flush();
      return out;
    }
    case 'heading-1': return `<h1>${children}</h1>\n`;
    case 'heading-2': return `<h2>${children}</h2>\n`;
    case 'heading-3': return `<h3>${children}</h3>\n`;
    case 'heading-4': return `<h4>${children}</h4>\n`;
    case 'heading-5': return `<h5>${children}</h5>\n`;
    case 'heading-6': return `<h6>${children}</h6>\n`;
    case 'unordered-list': return `<ul>\n${children}</ul>\n`;
    case 'ordered-list': return `<ol>\n${children}</ol>\n`;
    case 'list-item': return `<li>${children}</li>\n`;
    case 'blockquote': return `<blockquote>${children}</blockquote>\n`;
    case 'hr': return `<hr>\n`;
    case 'hyperlink': return `<a href="${esc(node.data.uri)}">${children}</a>`;
    default: return children;
  }
}

// ── Rewrite old markian.fit/essays/N URLs to local paths ─────────────────────
// Old dynamic site used numeric IDs (essays/8, essays/9, …).
// urlMap: { numericId: entryId }
function rewriteLinks(html, urlMap) {
  return html.replace(
    /href="https?:\/\/markian\.fit\/essays\/(\d+)\/?"/g,
    (match, n) => {
      const entryId = urlMap[parseInt(n, 10)];
      return entryId ? `href="/essays/${entryId}.html"` : match;
    }
  );
}

// ── Article page template ─────────────────────────────────────────────────────
function articlePage(a) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="../style.css">
  <title>${esc(a.title)} — Markian Mumba</title>
  <meta name="description" content="${esc(a.nugget)}">
</head>
<body>

<p><a href="../essays.html">← Writing</a> · <a href="../index.html">Home</a></p>

<h1>${esc(a.title)}</h1>
<p>
  ${esc(a.date)}${a.author ? ' · ' + esc(a.author) : ''}${a.category ? ' · ' + esc(a.category) : ''}<br>
  ${a.tags ? '<small>' + esc(a.tags) + '</small>' : ''}
</p>

<hr>

${a.body}

<hr>

<p><small><a href="../essays.html">← Writing</a></small></p>

</body>
</html>`;
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function build() {
  console.log('Fetching articles from Contentful...');
  const data = await get(
    `/spaces/${SPACE_ID}/entries?content_type=${CONTENT_TYPE}&order=-fields.publishDate&limit=200&include=1`
  );

  const dir = path.join(__dirname, 'essays');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);

  const summaries = [];

  // Pass 1 — collect articles + build urlMap from part numbers in titles.
  // Old site used numeric IDs; pattern from data: oldId = partNum + 7.
  const rawItems = data.items || [];
  const urlMap = {};
  for (const item of rawItems) {
    const title = item.fields.title || '';
    const m = title.match(/Part\s+(\d+)/i);
    if (m) {
      const partNum = parseInt(m[1], 10);
      const oldNumericId = partNum + 7;
      urlMap[oldNumericId] = item.sys.id;
    }
  }
  if (Object.keys(urlMap).length) {
    console.log('URL map built:', JSON.stringify(urlMap));
  }

  // Pass 2 — render and write each article.
  for (const item of rawItems) {
    const f = item.fields;
    const id = item.sys.id;
    const title = f.title || 'Untitled';
    console.log(`Processing: ${title}`);

    const rawBody = f.article ? renderRichText(f.article) : '';
    const article = {
      id,
      title,
      author: f.author || '',
      category: f.category || '',
      tags: Array.isArray(f.tags) ? f.tags.join(', ') : (f.tags || ''),
      date: f.publishDate ? String(f.publishDate).split('T')[0] : item.sys.createdAt.split('T')[0],
      nugget: f.nugget || '',
      body: rewriteLinks(rawBody, urlMap),
    };

    fs.writeFileSync(path.join(dir, `${id}.html`), articlePage(article));
    summaries.push(article);
  }

  // write essays.html index
  const rows = summaries.map((a) => `
<dt><a href="essays/${a.id}.html">${esc(a.title)}</a></dt>
<dd>
  ${esc(a.date)}${a.author ? ' · ' + esc(a.author) : ''}${a.category ? ' · ' + esc(a.category) : ''}<br>
  ${a.nugget ? esc(a.nugget) : ''}
  ${a.tags ? '<br><small>' + esc(a.tags) + '</small>' : ''}
</dd>`).join('\n');

  const index = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="style.css">
  <title>Writing — Markian Mumba</title>
  <meta name="description" content="Thoughts on engineering, distributed systems, and the craft of software.">
</head>
<body>

<pre class="side-art" aria-hidden="true">
┌─────────────────────────┐
│ ● ● ●   draft.md        │
├─────────────────────────┤
│ # what broke today      │
│                         │
│ tried the obvious fix.  │
│ it moved the problem.   │
│                         │
│ if (it.works()) {       │
│   writeItDown();        │
│ }                       │
│                         │
│ > every fix is a trade  │
│ _                       │
└─────────────────────────┘

   ~ notes from the bench ~
</pre>

<p><a href="index.html">← Back</a></p>

<h1>Writing</h1>
<p>Thoughts on engineering, distributed systems, and the craft of software.</p>
<p>${summaries.length} article${summaries.length !== 1 ? 's' : ''}.</p>

<hr>

<dl>
${rows || '<dt>No articles yet.</dt>'}
</dl>

<hr>

<p><small><a href="index.html">← Markian Mumba</a></small></p>

</body>
</html>`;

  fs.writeFileSync('essays.html', index);
  console.log(`Done. Built essays.html + ${summaries.length} article pages in essays/`);
}

build().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
