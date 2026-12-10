// build.js — fetches Contentful at deploy time, writes static HTML
// Env vars: CONTENTFUL_SPACE_ID, CONTENTFUL_ACCESS_TOKEN

const https = require('https');
const fs = require('fs');
const path = require('path');
const { sidebar, topnav } = require('./layout');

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

// 2026-07-07 → 07 Jul 2026
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function prettyDate(iso) {
  const [y, m, d] = String(iso).split('-');
  return m ? `${d} ${MONTHS[parseInt(m, 10) - 1]} ${y}` : iso;
}

// "a,b , c" → "a · b · c"
function prettyTags(tags) {
  return tags.split(',').map((t) => t.trim()).filter(Boolean).join(' · ');
}

function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Code blocks: grey box + light syntax highlighting ─────────────────────────
// Language-agnostic: comments, strings, annotations, keywords, Types, calls().
const KEYWORDS = new Set((
  // Java / Kotlin / C-family
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends ' +
  'final finally float for if implements import instanceof int interface long native new package private protected ' +
  'public return short static super switch synchronized this throw throws transient try var void volatile while ' +
  'record sealed permits yield true false null ' +
  // JS / TS / Go / Python / Rust
  'async await export from function let of typeof type in as yield undefined func go defer chan map struct range ' +
  'def lambda pass None True False elif with not and or is fn impl mut pub use mod self match loop'
).split(' '));
const SQL = new Set((
  'SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX ALTER DROP PRIMARY KEY FOREIGN ' +
  'REFERENCES JOIN LEFT RIGHT INNER OUTER ON AND OR NOT NULL AS ORDER BY GROUP HAVING LIMIT OFFSET BEGIN COMMIT ' +
  'ROLLBACK RETURNING DISTINCT UNIQUE DEFAULT IF EXISTS CASCADE SERIAL BIGSERIAL BIGINT INT TEXT VARCHAR ' +
  'BOOLEAN TIMESTAMP UUID IN IS LIKE COUNT CASE WHEN THEN ELSE END'
).split(' '));

const TOKEN = new RegExp([
  /(\/\/.*|\/\*[\s\S]*?\*\/|(?:^|(?<=\s))#\s.*|(?:^|(?<=\s))--\s.*)/,        // 1 comment
  /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)/,        // 2 string
  /(@[A-Za-z_]\w*)/,                                                         // 3 annotation
  /([A-Za-z_$][\w$]*)/,                                                      // 4 word
].map((r) => r.source).join('|'), 'gm');

function highlight(code) {
  let out = '';
  let last = 0;
  for (const m of code.matchAll(TOKEN)) {
    out += esc(code.slice(last, m.index));
    last = m.index + m[0].length;
    const [tok, comment, str, ann, word] = m;
    let cls = '';
    if (comment) cls = 'c';
    else if (str) cls = 's';
    else if (ann) cls = 'a';
    else if (word) {
      if (KEYWORDS.has(word) || SQL.has(word)) cls = 'k';
      else if (/^\s*\(/.test(code.slice(last))) cls = 'f';
      else if (/^[A-Z][a-z0-9]\w*$/.test(word)) cls = 't';
    }
    out += cls ? `<span class="${cls}">${esc(tok)}</span>` : esc(tok);
  }
  return out + esc(code.slice(last));
}

function codeBlock(text) {
  // tabs → 4 spaces; trim blank lines at the edges
  const body = text.replace(/\t/g, '    ').replace(/^\s*\n|\n\s*$/g, '');
  return `<pre class="code"><code>${highlight(body)}</code></pre>\n`;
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
        return codeBlock(textNodes.map((n) => n.value).join(''));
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
        if (isBlockCode(n)) { flush(); out += codeBlock(n.value); }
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
    case 'table': {
      // header rows (all header cells) go in <thead>, the rest in <tbody>
      const rows = node.content || [];
      const isHead = (r) => (r.content || []).every((c) => c.nodeType === 'table-header-cell');
      const head = rows.filter(isHead).map(renderRichText).join('');
      const body = rows.filter((r) => !isHead(r)).map(renderRichText).join('');
      return `<div class="table-wrap"><table>\n${head ? `<thead>\n${head}</thead>\n` : ''}<tbody>\n${body}</tbody>\n</table></div>\n`;
    }
    case 'table-row': return `<tr>${children}</tr>\n`;
    case 'table-header-cell': return `<th>${children}</th>`;
    case 'table-cell': return `<td>${children}</td>`;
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
<div class="wrapper">

${sidebar('../')}

<main class="article">
${topnav('writing', '../')}

<p class="back"><a href="../essays.html">← Writing</a></p>

<h1>${esc(a.title)}</h1>
<p class="article-meta">
  ${prettyDate(a.date)}${a.author ? ' - ' + esc(a.author) : ''}
  ${a.tags ? '<br><small>' + esc(prettyTags(a.tags)) + '</small>' : ''}
</p>

${a.body}

<hr>

<p class="back"><a href="../essays.html">← Writing</a></p>

</main>
</div>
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

  // write essays.html index, grouped by category in order of first appearance
  const entry = (a) => `
  <li>
    <a class="title" href="essays/${a.id}.html">${esc(a.title)}</a>
    <span class="meta">${prettyDate(a.date)}${a.author ? ' - ' + esc(a.author) : ''}</span>
    ${a.nugget ? '<span class="summary">' + esc(a.nugget) + '</span>' : ''}
    ${a.tags ? '<span class="tags">' + esc(prettyTags(a.tags)) + '</span>' : ''}
  </li>`;

  const groups = new Map();
  for (const a of summaries) {
    const key = (a.category || 'Other').trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  const sections = [...groups].map(([cat, items]) =>
    `<h2>${esc(cat)}</h2>\n\n<ul class="entries">${items.map(entry).join('\n')}\n</ul>`
  ).join('\n\n');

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
<div class="wrapper">

${sidebar()}

<main>
${topnav('writing')}

<h1>Writing</h1>

<p class="intro">Occasionally, I write down what I built, what broke, what surprised me, and what I wanted to remember. Mostly engineering, distributed systems, and the craft of software. ${summaries.length} article${summaries.length !== 1 ? 's' : ''} so far.</p>

${sections || '<p>No articles yet.</p>'}

<div class="ascii-center">
<pre class="ascii" aria-hidden="true">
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
</div>

</main>
</div>
</body>
</html>`;

  fs.writeFileSync('essays.html', index);
  console.log(`Done. Built essays.html + ${summaries.length} article pages in essays/`);
}

build().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
