// Turns docs/extensions/README.md into the guide on the project page (docs/extensions/index.html).
// `npm run guide -- --wiki <folder>` also writes it as GitHub wiki pages, so all three always say the same.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const site = 'https://ijasah.github.io/Paperkiln/';
const repo = 'https://github.com/ijasah/Paperkiln';
const source = fs.readFileSync(path.join(root, 'docs', 'extensions', 'README.md'), 'utf8').replace(/\r\n/g, '\n');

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
      const end = lines.indexOf('```', i + 1);
      const code = lines.slice(i + 1, end).join('\n');
      const language = line.slice(3);
      const name = code.startsWith('[') ? 'community.json' : NAMES[language];
      out.push(`<figure class="code"><figcaption>${name}</figcaption><pre tabindex="0"><code>${highlight(code, language)}</code></pre></figure>`);
      i = end + 1;
    } else if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++]));
      const [head, , ...body] = rows;
      out.push(`<div class="table" tabindex="0"><table><thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (/^(-|\d+\.) /.test(line)) {
      const ordered = /^\d/.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\d+\. / : /^- /).test(lines[i])) items.push(lines[i++].replace(/^(-|\d+\.) /, ''));
      const start = ordered ? parseInt(line, 10) : 1;
      out.push(`<${ordered ? 'ol' : 'ul'}${start > 1 ? ` start="${start}"` : ''}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
    } else if (line.startsWith('![')) {
      const [, alt, src] = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      const file = fs.readFileSync(path.join(root, 'docs', 'extensions', src));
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
const { html, headings } = render(rest);
const ids = new Set(headings.map((h) => h.id));
if (ids.size !== headings.length) throw new Error('Two headings have the same name.');
for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) if (!ids.has(id)) throw new Error('Nothing is called #' + id);

const contents = headings.filter((h) => h.level === 2).map((h) => {
  const at = headings.indexOf(h);
  const next = headings.findIndex((x, i) => i > at && x.level === 2);
  const inner = headings.slice(at + 1, next < 0 ? undefined : next);
  return `<li><a href="#${h.id}">${inline(h.text)}</a>${inner.length ? `<ul>${inner.map((x) => `<li><a href="#${x.id}">${inline(x.text.replace(/^\d+\. /, ''))}</a></li>`).join('')}</ul>` : ''}</li>`;
}).join('\n');
const home = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
const mark = home.match(/<a class="brand"[^>]*>(<svg[^]*?<\/svg>)/)[1];

fs.writeFileSync(path.join(root, 'docs', 'extensions', 'index.html'), `<!DOCTYPE html>
<!-- Made from README.md by scripts/build-guide.js. Change that file, then run "npm run guide". -->
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="How to make, test and publish an extension for Paperkiln, with working examples and the full API reference.">
<meta name="theme-color" content="#f3f5f9">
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
<body class="guide">
<a class="skip" href="#guide">Skip to the guide</a>
<nav class="nav bar" aria-label="Main">
  <a class="brand" href="../">${mark}Paperkiln</a>
  <a class="link" href="../">Home</a>
  <a class="link" href="${repo}/tree/main/extensions">Examples</a>
  <a class="link" href="${repo}">GitHub</a>
  <a class="get" href="${repo}/releases/latest">Download</a>
</nav>
<div class="page">
  <details class="contents-menu" open>
    <summary>Contents</summary>
    <nav aria-label="Contents"><ul>
${contents}
    </ul></nav>
  </details>
  <main id="guide">
<h1>${inline(title)}</h1>
${html}
<footer><a href="${repo}/edit/main/docs/extensions/README.md">Suggest a change to this page</a></footer>
  </main>
</div>
<script src="../assets/guide.js"></script>
</body>
</html>
`);
require('../docs/stamp.js');
console.log('docs/extensions/index.html', headings.length + ' headings');

// ---------------------------------------------------------------------------
// The wiki: one page for each part, with links between them
// ---------------------------------------------------------------------------
const wiki = process.argv.indexOf('--wiki');
if (wiki > 0) {
  const folder = path.resolve(process.argv[wiki + 1]);
  const [intro, ...parts] = rest.split(/\n(?=## )/);
  const pages = parts.map((part) => {
    const name = part.match(/^## (.+)/)[1];
    return { name, file: name.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-'), body: part.replace(/^## .+\n+/, '').replace(/^### /gm, '## ') };
  });
  // Where each heading ended up, so links inside the guide still work.
  const where = new Map(pages.flatMap((p) => [[slug(p.name), p.file], ...[...p.body.matchAll(/^## (.+)$/gm)].map((m) => [slug(m[1]), p.file + '#' + slug(m[1])])]));
  const links = (text) => text.replace(/\]\(#([^)]+)\)/g, (_, id) => `](${where.get(id)})`).replace(/\]\(\.\.\/assets\//g, `](${site}assets/`);
  const write = (name, text) => fs.writeFileSync(path.join(folder, name + '.md'), text.trim() + '\n');
  const list = pages.map((p) => `- [${p.name}](${p.file})`).join('\n');
  write('Home', `# ${title}\n${links(intro)}\n\n## Contents\n\n${list}\n\nThe same guide is on [Paperkiln's website](${site}extensions/), on one page.`);
  for (const [i, p] of pages.entries()) {
    const near = [pages[i - 1] && `Previous: [${pages[i - 1].name}](${pages[i - 1].file})`, pages[i + 1] && `Next: [${pages[i + 1].name}](${pages[i + 1].file})`].filter(Boolean).join(' | ');
    write(p.file, links(p.body) + '\n\n---\n\n' + near);
  }
  write('_Sidebar', `**[Extension guide](Home)**\n\n${list}\n\n[Website](${site})`);
  write('_Footer', `These pages are made from [docs/extensions/README.md](${repo}/blob/main/docs/extensions/README.md). Suggest changes there, because edits made here are replaced.`);
  console.log(pages.length + 3, 'wiki pages in', folder);
}
