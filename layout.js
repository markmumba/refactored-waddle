// layout.js — shared sidebar + top nav for generated pages (essays.html, essays/*.html).
// index.html, projects.html and resume.html carry a hand-written copy: keep them in step.

const PAGES = [
  ['about', 'index.html', 'About'],
  ['projects', 'projects.html', 'Projects'],
  ['writing', 'essays.html', 'Writing'],
  ['resume', 'resume.html', 'Resume'],
];

// root: path prefix back to the site root ('' or '../')
function sidebar(root = '') {
  return `<aside class="sidebar">
  <h1><a href="${root}index.html">Markian Mumba</a></h1>
  <img class="avatar" src="${root}images/markian.jpg" alt="Markian Mumba" width="240" height="240">
  <p class="tagline">Thinking in queues and retries &#9881;</p>

  <p class="github">
    <a href="https://github.com/markmumba">Find me on GitHub</a>
    <small>https://github.com/markmumba</small>
  </p>

  <p class="links">
    <a href="${root}resume.html">CV</a><span class="sep">|</span><a href="https://www.linkedin.com/in/markian-mumba-67231517a/">LinkedIn</a><span class="sep">|</span><a href="https://x.com/markmumba">X</a>
  </p>

  <div class="contact">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="m3.5 6 8.5 7 8.5-7"/></svg>
    <div>mumbamarkian (at) gmail.com<br>Nairobi, Kenya</div>
  </div>

  <footer>
    <p>Cheers to every code reviewer &hearts;</p>
    <p>Layout inspired by <a href="https://github.com/josehu07">Guanzhou Hu</a></p>
  </footer>
</aside>`;
}

function topnav(active, root = '') {
  const links = PAGES.map(([key, href, label]) =>
    `<a href="${root}${href}"${key === active ? ' aria-current="page"' : ''}>${label}</a>`
  ).join('<span class="sep">|</span>');
  return `<nav class="topnav">${links}</nav>`;
}

module.exports = { sidebar, topnav };
