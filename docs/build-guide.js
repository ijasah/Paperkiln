// Run `node docs/build-guide.js` after changing docs/extensions/README.md.
// It turns that file into the guide on the project page (docs/extensions/index.html).
const fs = require('fs');
const path = require('path');

const docs = __dirname;
const site = 'https://ijasah.github.io/Paperkiln/';
const repo = 'https://github.com/ijasah/Paperkiln';
const source = fs.readFileSync(path.join(docs, 'extensions', 'README.md'), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------------------
// Markdown: only what the guide uses
// ---------------------------------------------------------------------------
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => s.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s/g, '-'); // the same ids GitHub gives headings

function inline(text) {
  const code = [];
  return escape(text.replace(/`([^`]+)`/g, (_, c) => '\u0000' + (code.push(c) - 1) + '\u0000'))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => (/^(Ctrl|Tab)\b/.test(code[i]) ? '<kbd>' : '<code>') + escape(code[i]) + (/^(Ctrl|Tab)\b/.test(code[i]) ? '</kbd>' : '</code>'));
}

const TOKENS = {
  js: /(?<c>\/\/[^\n]*)|(?<s>'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[^]|[^`\\])*`)|(?<k>\b(?:const|let|async|await|function|return|if|for|of|exports|require)\b)|(?<n>\b\d+\b)/g,
  json: /(?<p>"(?:\\.|[^"\\])*"(?=\s*:))|(?<s>"(?:\\.|[^"\\])*")|(?<n>\b(?:\d+|true|false)\b)/g,
  powershell: /(?<k>\b[A-Z]\w+-[A-Z]\w+\b)/g,
};
function highlight(code, language) {
  let out = '';
  let at = 0;
  for (const m of TOKENS[language] ? code.matchAll(TOKENS[language]) : []) {
    const kind = Object.keys(m.groups).find((g) => m.groups[g] !== undefined);
    out += escape(code.slice(at, m.index)) + `<span class="t-${kind}">${escape(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + escape(code.slice(at));
}

const NAMES = { json: 'package.json', js: 'main.js', powershell: 'PowerShell' };
const cells = (line) => line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

// Tables of functions read better as a list: what you type, what it needs, then what it does.
function functions(section, rows) {
  const part = { views: 'view.', 'storage and settings': '' }[section.text] ?? section.text + '.';
  return '<dl class="api">' + rows.map(([call, text, needs]) => {
    const calls = [...call.matchAll(/`([^`]+)`/g)].map(([, c]) => {
      const [, name, rest] = (part + c).match(/^([\w.]+)([^]*)$/);
      return `<code><span>${name.replace(/[^.]+$/, '')}</span><b>${name.split('.').pop()}</b><span>${escape(rest)}</span></code>`;
    });
    const id = (part + call.match(/([\w.]+)\(/)[1]).replace(/\./g, '-').toLowerCase();
    return `<div id="${id}"><dt><a href="#${id}">${calls.join(' ')}</a>${needs ? `<span class="requires">needs ${inline(needs)}</span>` : ''}</dt><dd>${inline(text)}</dd></div>`;
  }).join('') + '</dl>';
}

function render(markdown) {
  const lines = markdown.split('\n');
  const headings = [];
  const out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const heading = line.match(/^(#{2,3}) (.+)$/);
    if (!line.trim()) i++;
    else if (heading) {
      const [, marks, text] = heading;
      headings.push({ level: marks.length, text, id: slug(text) });
      out.push(`<h${marks.length} id="${slug(text)}"><a href="#${slug(text)}">${inline(text)}</a></h${marks.length}>`);
      i++;
    } else if (line.startsWith('```')) {
      // A package.json followed directly by its main.js becomes one block with tabs.
      const blocks = [];
      do {
        const end = lines.indexOf('```', i + 1);
        blocks.push({ language: lines[i].slice(3), code: lines.slice(i + 1, end).join('\n') });
        i = end + 1;
      } while (blocks.length === 1 && blocks[0].language === 'json' && lines[i + 1] === '```js' && ++i);
      const figures = blocks.map(({ language, code }) => `<figure class="code"><figcaption>${code.startsWith('[') ? 'community.json' : NAMES[language]}</figcaption><pre tabindex="0"><code>${highlight(code, language)}</code></pre></figure>`);
      out.push(figures.length > 1 ? `<div class="tabs">${figures.join('')}</div>` : figures[0]);
    } else if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++]));
      const [head, , ...body] = rows;
      if (head[0] === 'Function') { out.push(functions(headings[headings.length - 1], body)); continue; }
      out.push(`<div class="table" tabindex="0"><table><thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (/^(-|\d+\.) /.test(line)) {
      const ordered = /^\d/.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\d+\. / : /^- /).test(lines[i])) items.push(lines[i++].replace(/^(-|\d+\.) /, ''));
      const start = ordered ? parseInt(line, 10) : 1;
      out.push(`<${ordered ? 'ol' : 'ul'}${start > 1 ? ` start="${start}"` : ''}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
    } else if (line.startsWith('![')) {
      const [, alt, src] = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      const file = fs.readFileSync(path.join(docs, 'extensions', src));
      const at = file.indexOf('VP8 '); // size of a WebP picture, so the page does not jump while it loads
      const [width, height] = at > 0 ? [file.readUInt16LE(at + 14) & 0x3fff, file.readUInt16LE(at + 16) & 0x3fff] : [];
      out.push(`<img class="shot" src="${src}"${width ? ` width="${width}" height="${height}" style="max-width:min(100%,${Math.round(width / 2)}px)"` : ''} alt="${escape(alt)}">`);
      i++;
    } else {
      const text = [];
      while (i < lines.length && lines[i].trim() && !/^(#|```|\||- |\d+\. |!\[)/.test(lines[i])) text.push(lines[i++]);
      out.push(`<p>${inline(text.join(' '))}</p>`);
    }
  }
  return { html: out.join('\n'), headings };
}

// ---------------------------------------------------------------------------
// The web page
// ---------------------------------------------------------------------------
const [, title, rest] = source.match(/^# (.+)\n([^]*)$/);
const start = rest.indexOf('\n## ');
const [lead, note] = rest.slice(0, start).trim().split('\n\n');
const { html, headings } = render(rest.slice(start));
const ids = new Set(headings.map((h) => h.id).concat([...html.matchAll(/<div id="([^"]+)"/g)].map((m) => m[1])));
if (ids.size !== [...html.matchAll(/ id="/g)].length) throw new Error('Two parts of the guide have the same id.');
for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) if (!ids.has(id)) throw new Error('Nothing is called #' + id);

const contents = headings.filter((h) => h.level === 2).map((h) => {
  const at = headings.indexOf(h);
  const next = headings.findIndex((x, i) => i > at && x.level === 2);
  const inner = headings.slice(at + 1, next < 0 ? undefined : next);
  return `<li><a href="#${h.id}">${inline(h.text)}</a>${inner.length ? `<div><ul>${inner.map((x) => `<li><a href="#${x.id}">${inline(x.text.replace(/^\d+\. /, ''))}</a></li>`).join('')}</ul></div>` : ''}</li>`;
}).join('\n');
const home = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
const mark = home.match(/<a class="brand"[^>]*>(<svg[^]*?<\/svg>)/)[1];

fs.writeFileSync(path.join(docs, 'extensions', 'index.html'), `<!DOCTYPE html>
<!-- Made from README.md. Change that file, then run "node docs/build-guide.js". -->
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="How to make, test and publish an extension for Paperkiln, with working examples and the full API reference.">
<meta name="theme-color" content="#10131c">
<meta property="og:type" content="article">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="Working examples, the full API reference, and how to publish.">
<meta property="og:url" content="${site}extensions/">
<meta property="og:image" content="${site}assets/og.jpg">
<link rel="canonical" href="${site}extensions/">
<link rel="icon" href="../assets/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="../assets/site.css">
<link rel="stylesheet" href="../assets/guide.css">
</head>
<body class="guide at-top">
<a class="skip" href="#guide">Skip to the guide</a>
<nav class="nav" aria-label="Main">
  <a class="brand" href="../">${mark}Paperkiln</a>
  <button class="find" type="button" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><span>Search the guide</span><kbd>Ctrl K</kbd></button>
  <a class="link" href="../">Home</a>
  <a class="link" href="${repo}/tree/main/extensions">Examples</a>
  <a class="link" href="${repo}">GitHub</a>
  <a class="get" href="${repo}/releases/latest">Download</a>
</nav>

<header class="cover">
  <div class="cover-inner">
    <div>
      <h1>${inline(title)}</h1>
      <p>${inline(lead)}</p>
      <div class="actions">
        <a class="button" href="#${headings[0].id}">Make your first one</a>
        <a class="text-link" href="#api-reference">API reference</a>
      </div>
      <p class="note">${inline(note)}</p>
    </div>
    <div class="demo" id="demo" hidden>
      <div class="demo-tab"><span>main.tex</span></div>
      <div class="demo-editor">
        <pre aria-hidden="true"></pre>
        <textarea aria-label="Try Word Goal: type here and the word count changes" spellcheck="false" autocapitalize="off" autocomplete="off">\\section{Introduction}
Most papers start as a few lines
that nobody else will ever read.

Keep typing here. Word Goal is the
first extension in this guide, and
it counts every word you add.
</textarea>
      </div>
      <p class="demo-note" role="status" hidden><strong>Word Goal</strong><span></span></p>
      <div class="demo-status"><span>Type above, then click the count</span><button type="button"></button></div>
    </div>
  </div>
</header>

<div class="page">
  <details class="contents-menu" open>
    <summary><span>Contents</span><span class="here"></span></summary>
    <nav aria-label="Contents"><ul>
${contents}
    </ul></nav>
  </details>
  <main id="guide">
${html}
<footer>
  <a href="${repo}/edit/main/docs/extensions/README.md">Suggest a change to this page</a>
  <a href="${repo}/issues">Report a problem</a>
  <a href="../">About Paperkiln</a>
</footer>
  </main>
</div>

<dialog class="search" aria-label="Search the guide">
  <input type="search" placeholder="Search the guide" aria-label="Search the guide" role="combobox" aria-expanded="true" aria-controls="results" autocomplete="off" spellcheck="false">
  <ul id="results" role="listbox" aria-label="Results"></ul>
  <p hidden></p>
</dialog>
<script src="../assets/guide.js"></script>
</body>
</html>
`);
require('./stamp.js');
console.log('docs/extensions/index.html', headings.length + ' headings');
