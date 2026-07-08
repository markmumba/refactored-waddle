// build.js — fetches Contentful at deploy time, writes static essays.html
// Env vars: CONTENTFUL_SPACE_ID, CONTENTFUL_ACCESS_TOKEN

const https = require('https');
const fs = require('fs');

const SPACE_ID = process.env.CONTENTFUL_SPACE_ID;
const ACCESS_TOKEN = process.env.CONTENTFUL_ACCESS_TOKEN;
const CONTENT_TYPE = 'articles'; // Contentful content type API ID

if (!SPACE_ID || !ACCESS_TOKEN) {
  console.error('Missing CONTENTFUL_SPACE_ID or CONTENTFUL_ACCESS_TOKEN');
  process.exit(1);
}

function get(path) {
  return new Promise((resolve, reject) => {
    https.get(
      { hostname: 'cdn.contentful.com', path, headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } },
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

async function build() {
  const data = await get(
    `/spaces/${SPACE_ID}/entries?content_type=${CONTENT_TYPE}&order=-fields.publishDate&limit=200`
  );

  const articles = (data.items || []).map((item) => {
    const f = item.fields;
    return {
      title: f.title || 'Untitled',
      slug: f.slug || item.sys.id,
      author: f.author || '',
      category: f.category || '',
      tags: Array.isArray(f.tags) ? f.tags.join(', ') : (f.tags || ''),
      date: f.publishDate ? String(f.publishDate).split('T')[0] : item.sys.createdAt.split('T')[0],
      nugget: f.nugget || '',  // excerpt/summary field
    };
  });

  const rows = articles.map((a) => `
<dt><a href="https://markian.fit/essays/${esc(a.slug)}">${esc(a.title)}</a></dt>
<dd>
  ${esc(a.date)}${a.author ? ' · ' + esc(a.author) : ''}${a.category ? ' · ' + esc(a.category) : ''}<br>
  ${a.nugget ? esc(a.nugget) : ''}
  ${a.tags ? '<br><small>' + esc(a.tags) + '</small>' : ''}
</dd>`).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Writing — Markian Mumba</title>
  <meta name="description" content="Thoughts on engineering, distributed systems, and the craft of software.">
</head>
<body>

<p><a href="index.html">← Back</a></p>

<h1>Writing</h1>
<p>Thoughts on engineering, distributed systems, and the craft of software.</p>
<p>${articles.length} article${articles.length !== 1 ? 's' : ''}.</p>

<hr>

<dl>
${rows || '<dt>No articles yet.</dt>'}
</dl>

<hr>

<p><small><a href="index.html">← Markian Mumba</a></small></p>

</body>
</html>`;

  fs.writeFileSync('essays.html', html);
  console.log(`Built essays.html — ${articles.length} articles`);
}

build().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
