/**
 * Paperkiln - Writing tools that need the main process:
 * jumping between source and PDF, file history, spelling and reference lookup.
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');

const sha = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
const sameCase = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

// ---------------------------------------------------------------------------
// File history: the text a file had before it was overwritten, kept in the app's own folder.
// ---------------------------------------------------------------------------
const TEXT = /\.(tex|bib|sty|cls|bst|txt|md|csv|json|def|cfg|tikz|dtx|ins|ltx)$/i;
const GAP = 5 * 60 * 1000; // typing makes at most one version every five minutes
const KEEP = 80;

function createHistory(baseDir) {
  const folder = (filePath) => path.join(baseDir, sha(sameCase(filePath)));

  function list(filePath) {
    let names;
    try { names = fs.readdirSync(folder(filePath)); } catch (_) { return []; }
    return names.map((name) => {
      const m = name.match(/^(\d+)-(.*)\.txt$/);
      if (!m) return null;
      let label = '';
      try { label = decodeURIComponent(m[2]); } catch (_) { label = m[2]; }
      return { id: name, time: Number(m[1]), label };
    }).filter(Boolean).sort((a, b) => b.time - a.time);
  }

  function read(filePath, id) {
    if (!/^\d+-[^\\/]*\.txt$/.test(id)) throw new Error('Unknown version.');
    return fs.readFileSync(path.join(folder(filePath), id), 'utf8');
  }

  // Saves `content` as a version. Without a label it is an automatic one and obeys the time gap.
  function add(filePath, content, label = '') {
    if (!TEXT.test(filePath) || content.length > 2e6) return false;
    const versions = list(filePath);
    const last = versions[0];
    if (last && !label && Date.now() - last.time < GAP) return false;
    if (last && read(filePath, last.id) === content) return false;
    const dir = folder(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const time = Math.max(Date.now(), last ? last.time + 1 : 0);
    fs.writeFileSync(path.join(dir, time + '-' + encodeURIComponent(label.slice(0, 60)) + '.txt'), content, 'utf8');
    for (const old of versions.slice(KEEP - 1)) fs.rmSync(path.join(dir, old.id), { force: true });
    return true;
  }

  // Called just before a file is overwritten. History must never get in the way of saving.
  function beforeWrite(filePath, next, label) {
    try {
      if (!TEXT.test(filePath) || !fs.existsSync(filePath)) return;
      const current = fs.readFileSync(filePath, 'utf8');
      if (current !== next && current.trim()) add(filePath, current, label);
    } catch (error) { console.warn('File history:', error.message); }
  }

  return { list, read, add, beforeWrite };
}

// ---------------------------------------------------------------------------
// SyncTeX
// ---------------------------------------------------------------------------
const run = (bin, args, cwd) => new Promise((resolve, reject) => {
  execFile(bin, args, { cwd, windowsHide: true, timeout: 15000, maxBuffer: 8e6 }, (error, stdout) => (error && !stdout ? reject(error) : resolve(String(stdout))));
});
const field = (text, name) => { const m = text.match(new RegExp('^' + name + ':(.*)$', 'm')); return m ? m[1].trim() : null; };

async function sourceToPdf(bin, { root, file, line, column, pdf }) {
  const rel = path.relative(root, file).replace(/\\/g, '/');
  // The name must match the one TeX recorded, which depends on how the file was included.
  for (const name of [file, file.replace(/\\/g, '/'), './' + rel, rel, root.replace(/\\/g, '/') + '/./' + rel]) {
    const out = await run(bin, ['view', '-i', line + ':' + Math.max(1, column || 1) + ':' + name, '-o', pdf], root).catch(() => '');
    const page = Number(field(out, 'Page'));
    if (!page) continue;
    const number = (key) => Number(field(out, key)) || 0;
    return { page, x: number('h'), bottom: number('v'), width: number('W'), height: number('H') };
  }
  return null;
}

async function pdfToSource(bin, { root, pdf, page, x, y }) {
  const out = await run(bin, ['edit', '-o', page + ':' + x.toFixed(2) + ':' + y.toFixed(2) + ':' + pdf], root).catch(() => '');
  const input = field(out, 'Input');
  const line = Number(field(out, 'Line'));
  if (!input || !line) return null;
  const file = path.resolve(root, input);
  return fs.existsSync(file) ? { file, line } : null;
}

// ---------------------------------------------------------------------------
// Spelling
// ---------------------------------------------------------------------------
function createSpeller(wordsFile) {
  const loaded = {};
  let mine = null;
  const ownWords = () => {
    if (!mine) { try { mine = new Set(fs.readFileSync(wordsFile, 'utf8').split(/\r?\n/).filter(Boolean)); } catch (_) { mine = new Set(); } }
    return mine;
  };
  const speller = (lang) => {
    const name = lang === 'en-GB' ? 'dictionary-en-gb' : 'dictionary-en';
    if (!loaded[name]) {
      const dir = path.join(__dirname, 'node_modules', name);
      loaded[name] = require('nspell')(fs.readFileSync(path.join(dir, 'index.aff')), fs.readFileSync(path.join(dir, 'index.dic')));
    }
    return loaded[name];
  };
  const plain = (word) => word.replace(/\u2019/g, "'");
  return {
    unknown: (words, lang) => words.slice(0, 20000).filter((w) => !ownWords().has(w.toLowerCase()) && !speller(lang).correct(plain(w)) && !speller(lang).correct(plain(w).toLowerCase())),
    suggest: (word, lang) => speller(lang).suggest(plain(word)).slice(0, 6),
    learn: (word) => {
      ownWords().add(word.toLowerCase());
      fs.writeFileSync(wordsFile, [...mine].sort().join('\n') + '\n', 'utf8');
    },
  };
}

// ---------------------------------------------------------------------------
// References: doi.org for DOIs, arXiv for arXiv IDs, Crossref for titles.
// ---------------------------------------------------------------------------
const DOI = /\b10\.\d{4,9}\/[^\s"<>{}]+/i;
const ARXIV = /(?:arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*|^\s*)((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)(?:\.pdf)?\s*$/i;

async function get(url, accept) {
  const response = await fetch(url, { headers: { Accept: accept, 'User-Agent': 'Paperkiln (LaTeX editor)' }, signal: AbortSignal.timeout(20000) })
    .catch((error) => { throw new Error(error.name === 'TimeoutError' ? 'The reference service took too long to answer. Try again.' : 'Could not reach the reference service. Check your connection.'); });
  if (response.status === 404) throw new Error('No publication was found for that.');
  if (response.status === 429) throw new Error('The reference service is busy. Wait a moment and try again.');
  if (!response.ok) throw new Error('The reference service answered with an error (' + response.status + ').');
  return response.text();
}

const unescapeXml = (s) => s.replace(/&(lt|gt|quot|apos|amp|#\d+);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e] || String.fromCodePoint(Number(e.slice(1))))).replace(/\s+/g, ' ').trim();
const texSafe = (s) => s.replace(/([&%#_])/g, '\\$1');

const SMALL = new Set(['a', 'an', 'the', 'on', 'of', 'in', 'for', 'and', 'to', 'is', 'are', 'with', 'from', 'by', 'at', 'towards', 'toward']);
function makeKey(surname, year, title) {
  const ascii = (s) => String(s || '').normalize('NFD').replace(/[^A-Za-z0-9\s-]/g, '');
  const word = ascii(title).toLowerCase().split(/[\s-]+/).find((w) => w.length > 1 && !SMALL.has(w)) || '';
  return (ascii(surname).replace(/[\s-]/g, '').toLowerCase() + (year || '') + word) || 'reference';
}

async function arxivEntry(id) {
  const xml = await get('https://export.arxiv.org/api/query?id_list=' + encodeURIComponent(id), 'application/atom+xml');
  const entry = (xml.match(/<entry>([\s\S]*?)<\/entry>/) || [])[1];
  const pick = (tag) => unescapeXml(((entry || '').match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>')) || [])[1] || '');
  const authors = [...(entry || '').matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => unescapeXml(m[1]));
  if (!entry || !authors.length) throw new Error('arXiv has no paper with that ID.');
  const title = pick('title');
  const year = pick('published').slice(0, 4);
  const primary = (entry.match(/primary_category[^>]*term="([^"]+)"/) || [])[1] || '';
  const bare = id.replace(/v\d+$/, '');
  const key = makeKey(authors[0].split(' ').pop(), year, title);
  const bibtex = '@misc{' + key + ',\n  title = {' + texSafe(title) + '},\n  author = {' + authors.join(' and ') + '},\n  year = {' + year + '},\n  eprint = {' + bare + '},\n  archivePrefix = {arXiv}' + (primary ? ',\n  primaryClass = {' + primary + '}' : '') + ',\n  url = {https://arxiv.org/abs/' + bare + '}\n}';
  return { key, title, authors: authors.slice(0, 4).join(', ') + (authors.length > 4 ? ' et al.' : ''), year, venue: 'arXiv:' + bare, id: bare, bibtex };
}

// Publishers send HTML entities and raw symbols that LaTeX would stop on.
function clean(name, value) {
  if (/^(url|doi|eprint)$/i.test(name)) return value;
  return value.replace(/&amp;/g, '&').replace(/<\/?[a-z]+>/gi, '').replace(/(?<!\\)([&%#])/g, '\\$1').replace(/\u2013/g, '--');
}

// doi.org answers on one line; lay the fields out and give the entry a readable key.
function tidyBibtex(raw) {
  const m = raw.trim().match(/^@(\w+)\s*\{\s*([^,]*),([\s\S]*)\}\s*$/);
  if (!m) throw new Error('The publisher did not return a usable BibTeX entry.');
  const fields = [];
  let depth = 0;
  let start = 0;
  const body = m[3];
  for (let i = 0; i <= body.length; i++) {
    const c = body[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (i === body.length || (c === ',' && depth === 0)) {
      const f = body.slice(start, i).match(/^\s*([\w-]+)\s*=\s*([\s\S]*?)\s*$/);
      if (f) fields.push([f[1].toLowerCase(), clean(f[1], /^[{"]/.test(f[2]) ? f[2] : '{' + f[2] + '}')]);
      start = i + 1;
    }
  }
  const value = (name) => { const f = fields.find(([n]) => n === name); return f ? f[1].replace(/^[{"]|[}"]$/g, '') : ''; };
  const authors = value('author').split(/\s+and\s+/).filter(Boolean);
  const first = authors[0] || value('editor').split(/\s+and\s+/)[0] || '';
  const surname = first.includes(',') ? first.split(',')[0] : first.split(' ').pop();
  const key = makeKey(surname, value('year'), value('title'));
  const names = authors.map((a) => (a.includes(',') ? a.split(',').reverse().join(' ').trim() : a));
  return {
    key, title: value('title'), year: value('year'), venue: value('journal') || value('booktitle') || value('publisher'), id: value('doi'),
    authors: names.slice(0, 4).join(', ') + (names.length > 4 ? ' et al.' : ''),
    bibtex: '@' + m[1].toLowerCase() + '{' + key + ',\n' + fields.map(([n, v]) => '  ' + n + ' = ' + v).join(',\n') + '\n}',
  };
}

const doiEntry = async (doi) => tidyBibtex(await get('https://doi.org/' + encodeURI(doi).replace(/[?#]/g, encodeURIComponent), 'application/x-bibtex'));

async function lookupReference(query) {
  const text = String(query || '').trim();
  if (!text) throw new Error('Enter a DOI, an arXiv ID or a title.');
  const arxivDoi = text.match(/10\.48550\/arxiv\.(.+)$/i);
  const arxiv = arxivDoi || text.match(ARXIV);
  if (arxiv) return [await arxivEntry(arxiv[1].trim())];
  const doi = text.match(DOI);
  if (doi) return [await doiEntry(doi[0].replace(/[.,;)]+$/, ''))];
  const url = 'https://api.crossref.org/works?rows=8&select=DOI,title,author,issued,container-title&query.bibliographic=' + encodeURIComponent(text.slice(0, 300));
  const items = JSON.parse(await get(url, 'application/json')).message.items;
  const found = items.filter((i) => i.title && i.title[0]).map((i) => {
    const names = (i.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name).filter(Boolean);
    const year = i.issued && i.issued['date-parts'] && i.issued['date-parts'][0][0];
    return { doi: i.DOI, id: i.DOI, title: unescapeXml(i.title[0].replace(/<[^>]+>/g, '')), authors: names.slice(0, 4).join(', ') + (names.length > 4 ? ' et al.' : ''), year: year ? String(year) : '', venue: unescapeXml((i['container-title'] || [])[0] || '') };
  });
  if (!found.length) throw new Error('No publication was found for that.');
  return found;
}

function setupWorkbench({ app, ipcMain, findLatexBinary }) {
  const history = createHistory(path.join(app.getPath('userData'), 'history'));
  const speller = createSpeller(path.join(app.getPath('userData'), 'my-words.txt'));
  const synctex = () => {
    const bin = findLatexBinary('synctex' + (process.platform === 'win32' ? '.exe' : ''));
    if (!bin) throw new Error('SyncTeX is missing from this LaTeX installation.');
    return bin;
  };

  ipcMain.handle('sync:to-pdf', (_, options) => sourceToPdf(synctex(), options));
  ipcMain.handle('sync:to-source', (_, options) => pdfToSource(synctex(), options));
  ipcMain.handle('history:list', (_, filePath) => history.list(filePath));
  ipcMain.handle('history:read', (_, { filePath, id }) => history.read(filePath, id));
  ipcMain.handle('history:add', (_, { filePath, content, label }) => history.add(filePath, content, label));
  ipcMain.handle('spell:check', (_, { words, lang }) => speller.unknown(words, lang));
  ipcMain.handle('spell:suggest', (_, { word, lang }) => speller.suggest(word, lang));
  ipcMain.handle('spell:learn', (_, word) => speller.learn(word));
  ipcMain.handle('refs:lookup', (_, query) => lookupReference(query));
  return { history };
}

module.exports = { setupWorkbench, createHistory, createSpeller, lookupReference, tidyBibtex, sourceToPdf, pdfToSource };
