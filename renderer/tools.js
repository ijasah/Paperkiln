/* Paperkiln - writing tools: source/PDF sync, find, project search, math preview, spelling,
   references, history, quick fixes and presenting. main.js passes in what they share. */
window.createTools = function createTools(ctx) {
  'use strict';

  const { $, state, api, escapeHtml, icon, toast, showError, baseName, extOf, relPath, debounce } = ctx;
  const monacoReady = () => state.editorType === 'monaco';
  const isTex = (p) => /\.(tex|ltx|tikz)$/i.test(p || '');
  const pref = (key, fallback) => (localStorage.getItem(key) === null ? fallback : localStorage.getItem(key) === '1');
  const setPref = (key, on) => localStorage.setItem(key, on ? '1' : '0');
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; if (tag === 'button') n.type = 'button'; return n; };
  const guard = (fn, title) => (...a) => Promise.resolve().then(() => fn(...a)).catch((error) => showError(title || 'Action failed', error));
  const mainPath = () => api().pathJoin(state.projectRoot, state.mainFile);

  // Reads and writes go through the open tab when there is one, so undo keeps working.
  async function readText(filePath) { return state.files.has(filePath) ? ctx.fileText(filePath) : (await api().readFile(filePath)).content; }
  async function writeText(filePath, text, label) {
    const file = state.files.get(filePath);
    if (file && file.model) {
      if (label) await api().historyAdd(filePath, file.model.getValue(), label);
      file.model.pushEditOperations([], [{ range: file.model.getFullModelRange(), text }], () => null);
      file.dirty = true;
      await ctx.saveFile(filePath, true);
    } else {
      await api().writeFile({ filePath, content: text, label });
      if (file) file.content = text;
    }
  }

  // ---------------------------------------------------------------------------
  // Reading LaTeX: blank out everything that is not prose, keeping every offset in place.
  // ---------------------------------------------------------------------------
  const NOT_PROSE = new Set(['verbatim', 'lstlisting', 'minted', 'tikzpicture', 'axis', 'equation', 'align', 'gather', 'multline', 'eqnarray', 'alignat', 'flalign', 'displaymath', 'math', 'algorithmic', 'tabbing', 'filecontents', 'comment', 'thebibliography']);
  const ARGUMENT_IS_NOT_PROSE = new RegExp('^(?:ref|eqref|autoref|[cC]ref|[cC]refrange|pageref|nameref|vref|label|[a-zA-Z]*cite[a-zA-Z]*|input|include|includeonly|includegraphics|graphicspath|usepackage|RequirePackage|documentclass|bibliography|bibliographystyle|addbibresource|url|path|lstinline|begin|end|color|pagestyle|thispagestyle|pagenumbering|setcounter|addtocounter|vspace|hspace|setlength|addtolength|hypersetup|geometry|definecolor|usetikzlibrary|pgfplotsset|tikzset|lstset|newcommand|renewcommand|providecommand|newenvironment|newtheorem|DeclareMathOperator|SI|si|qty|unit|num|ce|email|institution|orcid|texttt|verb|usetheme|usecolortheme|usefonttheme|fontsize|selectlanguage|href|textcolor|fcolorbox|colorbox)$');
  // One pass, and every look ahead is bounded: this runs while typing, when braces and dollars rarely match.
  function proseOf(text) {
    const size = text.length;
    const parts = [];
    let kept = 0;
    let i = Math.max(0, text.search(/\\begin\{document\}/));
    const blank = (from, to) => { if (to <= from) return; parts.push(text.slice(kept, from), text.slice(from, to).replace(/[^\n]/g, ' ')); kept = to; };
    if (i) blank(0, i);
    const blankLine = /\n[ \t]*\r?\n/g;
    let paragraphEnd = -1;
    const endOfParagraph = () => {
      if (paragraphEnd < i) { blankLine.lastIndex = i; const m = blankLine.exec(text); paragraphEnd = m ? m.index : size; }
      return Math.min(paragraphEnd, i + 8000);
    };
    const lineEnd = (at) => { const n = text.indexOf('\n', at); return n < 0 ? size : n; };
    const close = (mark, from) => { // the next unescaped `mark` in this paragraph
      for (let k = from, end = endOfParagraph(); k < end; k++) {
        if (text.startsWith(mark, k)) return k + mark.length;
        if (text[k] === '\\') k++;
      }
      return -1;
    };
    const group = (at, open, shut, limit) => { // the end of a balanced [..] or {..} that starts at `at`
      if (text[at] !== open) return at;
      for (let k = at, depth = 0, end = Math.min(size, at + limit); k < end; k++) {
        if (text[k] === '\\') k++;
        else if (text[k] === open) depth++;
        else if (text[k] === shut && --depth === 0) return k + 1;
      }
      return at;
    };
    const unclosed = new Set();
    while (i < size) {
      const c = text[i];
      if (c === '%') { const end = lineEnd(i); blank(i, end); i = end; continue; }
      if (c === '$') {
        const mark = text[i + 1] === '$' ? '$$' : '$';
        const end = close(mark, i + mark.length);
        const to = end < 0 ? i + mark.length : end;
        blank(i, to);
        i = to;
        continue;
      }
      if (c !== '\\') { i++; continue; }
      const next = text[i + 1];
      if (next === '[' || next === '(') {
        const end = close(next === '[' ? '\\]' : '\\)', i + 2);
        const to = end < 0 ? i + 2 : end;
        blank(i, to);
        i = to;
        continue;
      }
      if (!/[a-zA-Z@]/.test(next || '')) { blank(i, Math.min(size, i + 2)); i += 2; continue; }
      let at = i + 1;
      while (/[a-zA-Z@]/.test(text[at] || '')) at++;
      const name = text.slice(i + 1, at);
      if (text[at] === '*') at++;
      if (name === 'verb') { const end = text.indexOf(text[at], at + 1); at = end < 0 || end > lineEnd(at) ? at : end + 1; }
      else if (ARGUMENT_IS_NOT_PROSE.test(name)) {
        for (let n = 0; n < 3; n++) at = group(at, '[', ']', 1000);
        const arg = at;
        at = group(at, '{', '}', 4000);
        const env = text.slice(arg + 1, at - 1);
        if (name === 'begin' && NOT_PROSE.has(env.replace('*', '')) && !unclosed.has(env)) {
          const stop = '\\end{' + env + '}';
          const end = text.indexOf(stop, at);
          if (end < 0) unclosed.add(env); else at = end + stop.length;
        }
      } else at = group(at, '[', ']', 300);
      blank(i, at);
      i = at;
    }
    parts.push(text.slice(kept));
    return parts.join('').replace(/https?:\/\/\S+|[\w.+-]{1,64}@[\w-]{1,64}\.\S+/g, (s) => ' '.repeat(s.length));
  }
  const WORD = /[A-Za-z\u00C0-\u024F]+(?:['\u2019][A-Za-z]+)*/g;

  // ---------------------------------------------------------------------------
  // Word count
  // ---------------------------------------------------------------------------
  function updateWordCount() {
    const target = $('word-count');
    if (!state.activePath || !isTex(state.activePath) || !monacoReady() || !state.editor.getModel()) { target.textContent = ''; return; }
    const count = (text) => (proseOf(text).match(WORD) || []).length;
    const selection = state.editor.getSelection();
    const picked = selection && !selection.isEmpty() ? state.editor.getModel().getValueInRange(selection) : '';
    const n = picked ? count(picked) : count(ctx.fileText(state.activePath));
    target.textContent = n.toLocaleString() + (n === 1 ? ' word' : ' words') + (picked ? ' selected' : '');
  }

  // ---------------------------------------------------------------------------
  // Spelling
  // ---------------------------------------------------------------------------
  const spelling = { on: pref('spelling', true), lang: localStorage.getItem('spellingLang') || (/^en-(GB|IN|AU|NZ|IE|ZA)/i.test(navigator.language) ? 'en-GB' : 'en-US'), known: new Map(), run: 0 };
  const clearSpelling = () => { if (monacoReady()) for (const f of state.files.values()) if (f.model) window.monaco.editor.setModelMarkers(f.model, 'spelling', []); };

  async function checkSpelling() {
    if (!monacoReady()) return;
    const model = state.editor.getModel();
    const file = state.files.get(state.activePath);
    if (!model || !file || file.model !== model) return;
    const run = ++spelling.run;
    if (!spelling.on || !/\.(tex|ltx|txt|md)$/i.test(state.activePath)) { window.monaco.editor.setModelMarkers(model, 'spelling', []); return; }
    const text = model.getValue();
    if (text.length > 600000) return;
    const prose = isTex(state.activePath) ? proseOf(text) : text;
    const found = [];
    for (const m of prose.matchAll(WORD)) {
      const word = m[0];
      const before = prose[m.index - 1] || ' ';
      const after = prose[m.index + word.length] || ' ';
      if (word.length < 3 || /[A-Z]/.test(word.slice(1)) || /[\d_@]/.test(before + after)) continue;
      // A capital in the middle of a sentence is almost always a name.
      if (/^[A-Z\u00C0-\u00DE]/.test(word) && /[\w,;:)'\u2019-]\s*$/.test(prose.slice(Math.max(0, m.index - 3), m.index))) continue;
      found.push({ word, at: m.index });
    }
    const ask = [...new Set(found.map((f) => f.word))].filter((w) => !spelling.known.has(w));
    if (ask.length) {
      const bad = new Set(await api().spellCheck(ask, spelling.lang));
      ask.forEach((w) => spelling.known.set(w, !bad.has(w)));
    }
    if (run !== spelling.run || model.isDisposed() || model.getValueLength() !== text.length) return;
    const unique = new Set(found.map((f) => f.word));
    const wrong = [...unique].filter((w) => !spelling.known.get(w));
    // Mostly unknown words means the document is not in English; marking all of it helps nobody.
    const foreign = unique.size > 40 && wrong.length > unique.size * 0.4;
    window.monaco.editor.setModelMarkers(model, 'spelling', foreign ? [] : found.filter((f) => !spelling.known.get(f.word)).slice(0, 800).map((f) => {
      const p = model.getPositionAt(f.at);
      return { severity: window.monaco.MarkerSeverity.Info, code: 'spelling', message: 'Not in the dictionary. Right-click for suggestions.', startLineNumber: p.lineNumber, startColumn: p.column, endLineNumber: p.lineNumber, endColumn: p.column + f.word.length };
    }));
  }
  const scheduleSpelling = debounce(() => checkSpelling().catch((error) => console.warn('Spelling:', error)), 500);
  function setSpelling(on, lang) {
    spelling.on = on;
    setPref('spelling', on);
    if (lang) { spelling.lang = lang; localStorage.setItem('spellingLang', lang); spelling.known.clear(); }
    if (on) scheduleSpelling(); else clearSpelling();
  }

  // ---------------------------------------------------------------------------
  // Quick fixes for build errors
  // ---------------------------------------------------------------------------
  const PACKAGE_COMMANDS = {
    graphicx: 'includegraphics graphicspath resizebox scalebox rotatebox', booktabs: 'toprule midrule bottomrule cmidrule addlinespace', hyperref: 'href url autoref nolinkurl hypersetup texorpdfstring',
    xcolor: 'textcolor color definecolor colorbox fcolorbox pagecolor rowcolors', amsmath: 'text dfrac tfrac eqref binom operatorname DeclareMathOperator boxed intertext numberwithin overset underset xrightarrow iint iiint substack tag',
    amssymb: 'mathbb mathfrak lesssim gtrsim therefore because square blacksquare varnothing leqslant geqslant nmid checkmark', cleveref: 'cref Cref crefrange', multirow: 'multirow', natbib: 'citep citet citeauthor citeyear citealp',
    siunitx: 'SI si qty unit num ang sisetup', listings: 'lstinputlisting lstset lstinline', subcaption: 'subcaptionbox subcaption', placeins: 'FloatBarrier', csquotes: 'enquote', tikz: 'tikz usetikzlibrary', pgfplots: 'pgfplotsset',
    lipsum: 'lipsum', blindtext: 'blindtext Blindtext', mathrsfs: 'mathscr', bm: 'bm', mathtools: 'coloneqq prescript DeclarePairedDelimiter mathclap', gensymb: 'degree celsius', soul: 'hl', ulem: 'sout uline uwave', enumitem: 'setlist', setspace: 'doublespacing onehalfspacing setstretch',
    geometry: 'geometry', fancyhdr: 'fancyhf fancyhead fancyfoot lhead rhead cfoot', multicol: 'columnbreak', amsthm: 'theoremstyle qedhere', physics: 'dv pdv bra ket', textcomp: 'texteuro', eurosym: 'euro', mhchem: 'ce',
  };
  const PACKAGE_ENVIRONMENTS = {
    amsmath: 'align align* gather gather* multline multline* cases matrix pmatrix bmatrix vmatrix split aligned equation* alignat flalign subequations', tikz: 'tikzpicture', pgfplots: 'axis', listings: 'lstlisting', algorithm: 'algorithm', algpseudocode: 'algorithmic', longtable: 'longtable',
    tabularx: 'tabularx', subcaption: 'subfigure subtable', amsthm: 'proof', multicol: 'multicols multicols*', wrapfig: 'wrapfigure wraptable', tcolorbox: 'tcolorbox', pdflscape: 'landscape', float: 'H', verbatim: 'comment', threeparttable: 'threeparttable tablenotes',
  };
  const invert = (table) => new Map(Object.entries(table).flatMap(([pkg, names]) => names.split(' ').map((n) => [n, pkg])));
  const commandPackage = invert(PACKAGE_COMMANDS);
  const environmentPackage = invert(PACKAGE_ENVIRONMENTS);
  const PACKAGE_OPTIONS = { ulem: '[normalem]', mhchem: '[version=4]' };

  function distance(a, b) { // edits between two words; a swapped pair counts as one
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  }
  function closest(name, options) {
    const limit = name.length < 5 ? 1 : 2;
    let best = null;
    for (const option of options) {
      if (Math.abs(option.length - name.length) > limit) continue;
      const score = distance(name, option);
      if (score > 0 && score <= limit && (!best || score < best.score)) best = { option, score };
    }
    return best && best.option;
  }

  async function addPackage(name) {
    const target = await mainPath();
    const text = await readText(target);
    if (new RegExp('\\\\usepackage(?:\\[[^\\]]*\\])?\\{[^}]*\\b' + name + '\\b[^}]*\\}').test(text.replace(/(^|[^\\])%.*$/gm, '$1'))) throw new Error('The ' + name + ' package is already loaded in ' + state.mainFile + '. Try “Fix with agent”.');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const line = '\\usepackage' + (PACKAGE_OPTIONS[name] || '') + '{' + name + '}';
    const head = text.slice(0, Math.max(0, text.search(/\\begin\{document\}/)));
    const used = [...head.matchAll(/^[ \t]*\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\}.*$/gm)];
    // hyperref and cleveref have to stay last.
    const late = used.find((m) => /\{[^}]*\b(hyperref|cleveref)\b/.test(m[0]));
    let at;
    let insert;
    if (late && !(name === 'cleveref' || (name === 'hyperref' && !/cleveref/.test(late[0])))) { at = late.index; insert = line + eol; }
    else if (used.length) { const last = used[used.length - 1]; at = last.index + last[0].replace(/\r$/, '').length; insert = eol + line; }
    else {
      const cls = text.match(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}[^\r\n]*/);
      if (!cls) throw new Error(state.mainFile + ' has no \\documentclass line to add the package after.');
      at = cls.index + cls[0].length;
      insert = eol + line;
    }
    await writeText(target, text.slice(0, at) + insert + text.slice(at));
  }

  async function replaceOnLine(issue, from, to) {
    const target = await ctx.resolveIssuePath(issue.file);
    const text = await readText(target);
    const lines = text.split('\n');
    // TeX can notice a mistake a line or two after it was made.
    for (const n of [issue.line, issue.line - 1, issue.line - 2, issue.line + 1]) {
      if (!lines[n - 1]) continue;
      const next = lines[n - 1].replace(from, () => to);
      if (next !== lines[n - 1]) { lines[n - 1] = next; await writeText(target, lines.join('\n')); return; }
    }
    throw new Error('The text to fix is no longer on line ' + issue.line + '. Recompile and try again.');
  }

  // { title, run } for a build issue that has one clear fix, or null.
  function quickFix(issue) {
    if (!issue || !state.mainFile) return null;
    let m;
    if ((m = issue.message.match(/^Undefined command \\([a-zA-Z@]+)/))) {
      const name = m[1];
      const pkg = commandPackage.get(name);
      if (pkg) return { title: 'Load ' + pkg, run: () => addPackage(pkg) };
      const near = issue.line && closest(name, [...ctx.commandNames, ...state.index.macros, ...commandPackage.keys()]);
      if (near) return { title: 'Change to \\' + near, run: () => replaceOnLine(issue, new RegExp('\\\\' + name + '(?![a-zA-Z@])'), '\\' + near) };
    }
    if ((m = issue.message.match(/Environment (\S+) undefined/))) {
      const name = m[1];
      const pkg = environmentPackage.get(name);
      if (pkg) return { title: 'Load ' + pkg, run: () => addPackage(pkg) };
      const near = issue.line && closest(name, [...ctx.environmentNames, ...environmentPackage.keys()]);
      if (near) return { title: 'Change to ' + near, run: async () => {
        const target = await ctx.resolveIssuePath(issue.file);
        const text = await readText(target);
        const q = name.replace(/[*]/g, '\\*');
        await writeText(target, text.replace(new RegExp('(\\\\(?:begin|end)\\{)' + q + '\\}', 'g'), (_, a) => a + near + '}'));
      } };
    }
    if ((m = issue.message.match(/File [`'"]([^'"]+)['"] not found/)) && issue.line) {
      const wanted = m[1];
      const stem = (p) => baseName(p).replace(/\.\w+$/, '').toLowerCase();
      const pool = /\.(sty|cls|bst)$/i.test(wanted) ? [] : state.index.imageFiles.concat(state.index.texFiles);
      const same = pool.filter((f) => stem(f) === stem(wanted));
      const match = same.length === 1 ? same[0] : same.length ? null : pool.find((f) => stem(f) === closest(stem(wanted), pool.map(stem)));
      if (match) return { title: 'Use ' + match, run: () => replaceOnLine(issue, '{' + wanted + '}', '{' + match + '}') };
    }
    return null;
  }
  async function applyFix(fix) { await fix.run(); await ctx.compile(); }

  function decorateIssue(row, issue) {
    const fix = quickFix(issue);
    if (!fix) return row;
    const wrap = el('div', 'issue-row');
    const button = el('button', 'btn-secondary compact', fix.title);
    button.title = 'Make this change and recompile';
    button.onclick = guard(() => applyFix(fix), 'Could not apply the fix');
    wrap.append(row, button);
    return wrap;
  }

  // ---------------------------------------------------------------------------
  // Source <-> PDF
  // ---------------------------------------------------------------------------
  const clearMarks = () => document.querySelectorAll('.sync-mark').forEach((n) => n.remove());

  async function showInPdf() {
    if (!monacoReady() || !state.activePath) return;
    if (!state.pdfDoc) { toast('Recompile first, then jump to the PDF.'); return; }
    const p = state.editor.getPosition();
    const spot = await api().sourceToPdf({ root: state.projectRoot, file: state.activePath, line: p.lineNumber, column: p.column, pdf: state.pdfPath });
    if (!spot) { toast('This line is not in the PDF. Recompile if you just wrote it.'); return; }
    if (!state.previewOpen) { ctx.setView('split'); await new Promise((r) => setTimeout(r, 250)); }
    const page = state.pageEls[spot.page - 1];
    if (!page) return;
    const scale = state.pdfScale;
    const height = Math.max(10, spot.height) * scale;
    const top = spot.bottom * scale - height;
    clearMarks();
    const mark = el('div', 'sync-mark');
    Object.assign(mark.style, { left: spot.x * scale - 4 + 'px', top: top - 3 + 'px', width: Math.max(24, spot.width * scale) + 8 + 'px', height: height + 6 + 'px' });
    mark.addEventListener('animationend', () => mark.remove());
    page.appendChild(mark);
    const view = $('preview-container');
    view.scrollTo({ top: Math.max(0, page.offsetTop + top - view.clientHeight / 3), behavior: 'smooth' });
  }

  async function showInSource(event) {
    const page = event.target.closest('.pdf-page');
    if (!page || !state.pdfPath) return;
    const rect = page.getBoundingClientRect();
    const word = (String(getSelection()).match(/[\w-]{2,}/) || [])[0];
    const spot = await api().pdfToSource({ root: state.projectRoot, pdf: state.pdfPath, page: Number(page.dataset.page), x: (event.clientX - rect.left) / state.pdfScale, y: (event.clientY - rect.top) / state.pdfScale });
    if (!spot) { toast('No source found for that spot. Recompile to refresh it.'); return; }
    const open = [...state.files.keys()].find((k) => samePath(k, spot.file)) || (state.allFiles.find((f) => samePath(f.path, spot.file)) || {}).path || spot.file;
    if (!TEXT_SOURCE.test(open)) { toast('That part comes from ' + baseName(open) + ', which is generated.'); return; }
    if (state.view === 'pdf') ctx.setView('split');
    await ctx.openFile(open, spot.line);
    if (word && monacoReady()) {
      const model = state.editor.getModel();
      for (const n of [spot.line, spot.line + 1, spot.line - 1, spot.line + 2]) {
        const at = n > 0 && n <= model.getLineCount() ? model.getLineContent(n).indexOf(word) : -1;
        if (at >= 0) { state.editor.setSelection(new window.monaco.Range(n, at + 1, n, at + 1 + word.length)); break; }
      }
    }
    const line = state.editor.getPosition().lineNumber;
    const flash = state.editor.createDecorationsCollection([{ range: new window.monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'sync-line' } }]);
    setTimeout(() => flash.clear(), 1400);
  }
  const TEXT_SOURCE = /\.(tex|ltx|tikz|sty|cls|bib|def)$/i;
  const samePath = (a, b) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

  // ---------------------------------------------------------------------------
  // Find in the PDF
  // ---------------------------------------------------------------------------
  const find = { open: false, query: '', hits: [], at: -1, doc: null, pages: null, run: 0 };
  const fold = (s) => s.toLowerCase().replace(/\ufb01/g, 'fi').replace(/\ufb02/g, 'fl').replace(/\ufb00/g, 'ff').replace(/\ufb03/g, 'ffi').replace(/\ufb04/g, 'ffl').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');

  // Flattens a page to searchable text and remembers which text run every character came from.
  function flatten(items) {
    let text = '';
    const map = [];
    const push = (s, item, offset) => { for (const c of s) { text += c; map.push([item, offset]); } };
    items.forEach((item, i) => {
      [...item.str].forEach((ch, k) => { if (/\s/.test(ch)) { if (!text.endsWith(' ')) push(' ', i, k); } else push(fold(ch), i, k); });
      if (!item.hasEOL || !text) return;
      if (/[a-z]-$/.test(text)) { text = text.slice(0, -1); map.pop(); } // a word broken across lines
      else if (!text.endsWith(' ')) push(' ', i, item.str.length);
    });
    return { text, map };
  }

  async function pdfText() {
    if (find.doc === state.pdfDoc && find.pages) return find.pages;
    const doc = state.pdfDoc;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) pages.push(flatten((await (await doc.getPage(n)).getTextContent()).items.filter((i) => i.str !== undefined)));
    if (doc === state.pdfDoc) { find.doc = doc; find.pages = pages; }
    return pages;
  }

  async function runFind(keepPlace) {
    const run = ++find.run;
    const query = fold($('find-input').value).replace(/\s+/g, ' ');
    find.query = query;
    find.hits = [];
    if (query.trim() && state.pdfDoc) {
      const pages = await pdfText();
      if (run !== find.run) return;
      pages.forEach(({ text }, p) => { for (let i = text.indexOf(query); i >= 0 && find.hits.length < 5000; i = text.indexOf(query, i + query.length)) find.hits.push({ page: p + 1, start: i }); });
    }
    if (keepPlace && find.at >= 0) find.at = Math.min(find.at, find.hits.length - 1);
    else { const from = find.hits.findIndex((h) => h.page >= state.page); find.at = find.hits.length ? Math.max(0, from) : -1; }
    drawFind();
    if (!keepPlace) revealHit();
  }

  function drawFind() {
    document.querySelectorAll('.find-layer').forEach((n) => n.remove());
    $('find-count').textContent = !find.query.trim() ? '' : find.hits.length ? (find.at + 1) + ' of ' + find.hits.length : 'No results';
    if (find.open) state.pageEls.forEach((page) => { if (page._textDivs) drawFindOn(page); });
  }

  function drawFindOn(page) {
    if (!find.open || !find.hits.length || find.doc !== state.pdfDoc || !page._textDivs) return;
    const old = page.querySelector('.find-layer');
    if (old) old.remove();
    const n = Number(page.dataset.page);
    const { map } = find.pages[n - 1];
    const layer = el('div', 'find-layer');
    const origin = page.getBoundingClientRect();
    find.hits.forEach((hit, index) => {
      if (hit.page !== n) return;
      const runs = new Map(); // text run -> [first, last] character
      for (let i = hit.start; i < hit.start + find.query.length && i < map.length; i++) {
        const [item, offset] = map[i];
        const r = runs.get(item);
        if (r) r[1] = offset; else runs.set(item, [offset, offset]);
      }
      for (const [item, [from, to]] of runs) {
        const node = page._textDivs[item] && page._textDivs[item].firstChild;
        if (!node || node.nodeType !== 3 || from >= node.length) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, Math.min(node.length, to + 1));
        const box = range.getBoundingClientRect();
        const mark = el('div', 'find-hit' + (index === find.at ? ' current' : ''));
        Object.assign(mark.style, { left: box.left - origin.left + 'px', top: box.top - origin.top + 'px', width: box.width + 'px', height: box.height + 'px' });
        layer.appendChild(mark);
      }
    });
    page.appendChild(layer);
  }

  function revealHit() {
    const hit = find.hits[find.at];
    if (!hit) return;
    const view = $('preview-container');
    const page = state.pageEls[hit.page - 1];
    const go = () => {
      const mark = page.querySelector('.find-hit.current');
      if (!mark) return false;
      const top = page.offsetTop + mark.offsetTop;
      if (top < view.scrollTop + 60 || top > view.scrollTop + view.clientHeight - 60) view.scrollTop = Math.max(0, top - view.clientHeight / 3);
      return true;
    };
    if (!go()) { find.pending = go; ctx.goToPage(hit.page); } // the page draws its marks once it has rendered
  }
  function stepFind(by) {
    if (!find.hits.length) return;
    find.at = (find.at + by + find.hits.length) % find.hits.length;
    drawFind();
    revealHit();
  }
  function openFind() {
    if (!state.pdfDoc) { toast('There is no PDF to search yet.'); return; }
    if (!state.previewOpen) ctx.setView('split');
    find.open = true;
    $('pdf-find').classList.remove('hidden');
    $('find-input').focus();
    $('find-input').select();
    runFind(false).catch((error) => showError('Search failed', error));
  }
  function closeFind() {
    find.open = false;
    find.run++;
    $('pdf-find').classList.add('hidden');
    document.querySelectorAll('.find-layer').forEach((n) => n.remove());
    $('preview-container').focus();
  }

  function pageRendered(page, textDivs) {
    page._textDivs = textDivs;
    drawFindOn(page);
    if (find.pending && find.pending()) find.pending = null;
  }
  function pdfLoaded() { if (find.open) runFind(true).catch(() => {}); }

  // ---------------------------------------------------------------------------
  // Search and replace across the project
  // ---------------------------------------------------------------------------
  const search = { results: [], run: 0, options: { case: false, word: false, regex: false } };

  function searchPattern() {
    const query = $('ps-query').value;
    if (!query) return null;
    const o = search.options;
    let source = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (o.word) source = '(?<![\\p{L}\\p{N}_])(?:' + source + ')(?![\\p{L}\\p{N}_])';
    return new RegExp(source, 'gmu' + (o.case ? '' : 'i'));
  }

  async function runSearch() {
    const run = ++search.run;
    const status = $('ps-status');
    const list = $('ps-results');
    let pattern;
    try { pattern = searchPattern(); } catch (_) { search.results = []; list.replaceChildren(); status.textContent = 'That is not a valid pattern.'; $('ps-replace-all').disabled = true; return; }
    if (!pattern) { search.results = []; list.replaceChildren(); status.textContent = ''; $('ps-replace-all').disabled = true; return; }
    await ctx.buildIndex();
    const results = [];
    let total = 0;
    const files = state.allFiles.filter((f) => ctx.TEXT_EXT.has(extOf(f.path)));
    const texts = await Promise.all(files.map((f) => readText(f.path).catch(() => '')));
    if (run !== search.run) return;
    files.forEach((f, i) => {
      const text = texts[i];
      if (!text || text.length > 3e6 || total >= 2000) return;
      const hits = [];
      for (const m of text.matchAll(pattern)) {
        if (!m[0]) continue;
        const from = text.lastIndexOf('\n', m.index - 1) + 1;
        const end = text.indexOf('\n', m.index);
        hits.push({ at: m.index, length: m[0].length, from, line: 0, text: text.slice(from, end < 0 ? undefined : end).replace(/\r$/, '') });
        if (++total >= 2000) break;
      }
      let line = 1;
      let pos = 0;
      for (const hit of hits) { for (; pos < hit.from; pos++) if (text.charCodeAt(pos) === 10) line++; hit.line = line; }
      if (hits.length) results.push({ path: f.path, rel: f.rel, hits });
    });
    search.results = results;
    status.textContent = total ? (total >= 2000 ? 'First 2,000 results' : total + (total === 1 ? ' result' : ' results')) + ' in ' + results.length + (results.length === 1 ? ' file' : ' files') : 'No results.';
    $('ps-replace-all').disabled = !total;
    list.replaceChildren(...results.flatMap((r) => [
      Object.assign(el('div', 'ps-file'), { innerHTML: '<span>' + escapeHtml(r.rel) + '</span><small>' + r.hits.length + '</small>' }),
      ...r.hits.slice(0, 100).map((hit) => {
        const row = el('button', 'ps-hit');
        const col = hit.at - hit.from;
        const lead = Math.max(0, col - 18);
        row.innerHTML = (lead ? '…' : '') + escapeHtml(hit.text.slice(lead, col).replace(/^\s+/, '')) + '<mark>' + escapeHtml(hit.text.slice(col, col + hit.length)) + '</mark>' + escapeHtml(hit.text.slice(col + hit.length, col + hit.length + 80));
        row.title = 'Line ' + hit.line;
        row.onclick = guard(async () => {
          if (state.view === 'pdf') ctx.setView('split');
          await ctx.openFile(r.path, hit.line);
          if (monacoReady()) state.editor.setSelection(new window.monaco.Range(hit.line, col + 1, hit.line, col + 1 + hit.length));
        });
        return row;
      }),
    ]));
  }
  const scheduleSearch = debounce(() => runSearch().catch((error) => showError('Search failed', error)), 220);

  async function replaceAll() {
    await runSearch(); // the files may have changed since the list was drawn
    const pattern = searchPattern();
    if (!pattern || !search.results.length) return;
    const raw = $('ps-replace').value;
    const to = search.options.regex ? raw : () => raw;
    let count = 0;
    let files = 0;
    const skipped = [];
    for (const { path: filePath, rel } of search.results) {
      const text = await readText(filePath);
      if (text.includes('\ufffd')) { skipped.push(rel); continue; } // not UTF-8: saving would damage it
      count += [...text.matchAll(pattern)].filter((m) => m[0]).length;
      await writeText(filePath, text.replace(pattern, to), 'Before replacing “' + $('ps-query').value.slice(0, 24) + '”');
      files++;
    }
    await runSearch();
    toast('Replaced ' + count + ' in ' + files + (files === 1 ? ' file' : ' files') + '. File history has the old versions.' + (skipped.length ? ' Skipped ' + skipped.join(', ') + ' (not UTF-8).' : ''));
  }

  function toggleSearch(open = $('search-panel').classList.contains('hidden')) {
    if (!state.projectRoot) { toast('Open a project first.'); return; }
    $('search-panel').classList.toggle('hidden', !open);
    $('sidebar').classList.toggle('searching', open);
    $('side-title').textContent = open ? 'Search' : 'Files';
    ctx.onSidePanel(open ? 'search' : 'files');
    if (!open) return;
    if ($('sidebar').classList.contains('collapsed')) ctx.toggleSidebar();
    const selection = monacoReady() && state.editor.getModel() ? state.editor.getModel().getValueInRange(state.editor.getSelection()) : '';
    if (selection && !selection.includes('\n')) $('ps-query').value = selection;
    $('ps-query').focus();
    $('ps-query').select();
    scheduleSearch();
  }

  // ---------------------------------------------------------------------------
  // Math preview at the caret
  // ---------------------------------------------------------------------------
  const MATH_ENV = 'equation|align|gather|multline|eqnarray|displaymath|math|alignat|flalign';
  const math = { on: pref('mathPreview', true), widget: null, node: null, position: null, shown: false };

  // The formula around an offset. TeX forbids blank lines inside math, so a paragraph is enough to look at.
  function mathAt(text, offset) {
    const before = text.slice(0, offset);
    const start = Math.max(0, ...[...before.matchAll(/\n[ \t]*\r?\n/g)].slice(-1).map((m) => m.index + m[0].length));
    const gap = text.slice(offset).search(/\n[ \t]*\r?\n/);
    const part = text.slice(start, gap < 0 ? undefined : offset + gap);
    const caret = offset - start;
    const token = new RegExp('\\\\\\\\|\\\\[$%]|%[^\\n]*|\\$\\$|\\$|\\\\\\[|\\\\\\(|\\\\begin\\{((?:' + MATH_ENV + ')\\*?)\\}', 'g');
    let m;
    while ((m = token.exec(part)) && m.index < caret) {
      const t = m[0];
      if (t === '\\\\' || t === '\\$' || t === '\\%' || t[0] === '%') continue;
      const close = m[1] ? '\\end{' + m[1] + '}' : { '$': '$', '$$': '$$', '\\[': '\\]', '\\(': '\\)' }[t];
      let end = m.index + t.length;
      for (;;) {
        end = part.indexOf(close, end);
        if (end < 0 || close[0] !== '$' || part[end - 1] !== '\\') break;
        end += 1;
      }
      if (end < 0) return null;
      const stop = end + close.length;
      if (caret < stop) return { start: start + m.index, end: start + stop, body: part.slice(m.index + t.length, end), env: m[1] || null, display: Boolean(m[1]) || t === '$$' || t === '\\[' };
      token.lastIndex = stop;
    }
    return null;
  }

  function mathSource(found) {
    let body = found.body.replace(/(^|[^\\])%[^\n]*/g, '$1').replace(/\\label\s*\{[^}]*\}/g, '').trim();
    const env = found.env && found.env.replace('*', '');
    if (env === 'align' || env === 'alignat' || env === 'flalign' || env === 'eqnarray') {
      if (env === 'alignat') body = body.replace(/^\{\d+\}/, '');
      if (env === 'eqnarray') body = body.replace(/&\s*([^&\\]+?)\s*&/g, '&$1');
      body = '\\begin{aligned}' + body + '\\end{aligned}';
    } else if (env === 'gather' || env === 'multline') body = '\\begin{gathered}' + body + '\\end{gathered}';
    return body;
  }

  function hideMath() {
    if (!math.shown) return;
    math.shown = false;
    state.editor.removeContentWidget(math.widget);
  }

  function updateMath() {
    if (!monacoReady() || !window.katex) return;
    const model = state.editor.getModel();
    if (!math.on || !model || !isTex(state.activePath) || !state.editor.hasTextFocus()) { hideMath(); return; }
    const found = mathAt(model.getValue(), model.getOffsetAt(state.editor.getPosition()));
    const source = found && mathSource(found);
    if (!source) { hideMath(); return; }
    if (!math.node) {
      math.node = el('div', 'math-preview');
      math.widget = {
        getId: () => 'paperkiln.math', getDomNode: () => math.node,
        getPosition: () => ({ position: math.position, preference: [window.monaco.editor.ContentWidgetPositionPreference.ABOVE, window.monaco.editor.ContentWidgetPositionPreference.BELOW] }),
      };
    }
    try {
      window.katex.render(source, math.node, { displayMode: found.display, throwOnError: true, strict: 'ignore', trust: false, maxExpand: 400, macros: { ...state.index.macroDefs } });
      math.node.classList.remove('bad');
    } catch (error) {
      // Half-typed formulas fail all the time: keep the last good picture instead of flashing an error.
      if (math.shown && math.node.childElementCount && !math.node.classList.contains('bad')) return;
      math.node.textContent = 'No preview: ' + String(error.message).replace(/^KaTeX parse error: /, '').slice(0, 120);
      math.node.classList.add('bad');
    }
    math.position = model.getPositionAt(found.start);
    if (math.shown) state.editor.layoutContentWidget(math.widget); else { math.shown = true; state.editor.addContentWidget(math.widget); }
  }
  const scheduleMath = debounce(updateMath, 90);

  // ---------------------------------------------------------------------------
  // References
  // ---------------------------------------------------------------------------
  async function bibFile() {
    const main = await readText(await mainPath());
    const named = (main.replace(/(^|[^\\])%.*$/gm, '$1').match(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^},]+)/) || [])[1];
    const existing = state.allFiles.filter((f) => extOf(f.path) === 'bib');
    if (named) {
      const rel = named.trim().replace(/(\.bib)?$/, '.bib');
      const match = existing.find((f) => f.rel.toLowerCase() === rel.replace(/^\.\//, '').toLowerCase());
      return match ? match.path : api().pathJoin(state.projectRoot, rel);
    }
    return existing.length ? existing[0].path : api().pathJoin(state.projectRoot, 'references.bib');
  }

  // Adds the entry to the project's .bib file and returns its key. An entry that is already there is reused.
  async function addReference(entry) {
    await ctx.buildIndex();
    const target = await bibFile();
    const exists = await api().exists(target);
    const text = exists ? await readText(target) : '';
    const same = entry.id && text.toLowerCase().indexOf(entry.id.toLowerCase());
    if (entry.id && same >= 0) {
      const key = (text.slice(0, same).match(/@\w+\s*\{\s*([^,\s]+)\s*,(?![\s\S]*@\w+\s*\{)/) || [])[1];
      if (key) return { key, added: false, file: target };
    }
    let key = entry.key;
    for (let n = 0; state.index.cites.has(key) || new RegExp('@\\w+\\s*\\{\\s*' + key + '\\s*,').test(text); n++) key = entry.key + String.fromCharCode(98 + n);
    const next = (text.trim() ? text.replace(/\s*$/, '\n\n') : '') + entry.bibtex.replace(entry.key, () => key) + '\n';
    if (exists) await writeText(target, next); else { await api().createFile({ filePath: target, content: next }); await ctx.renderTree(); }
    // A first reference needs somewhere to be printed.
    const main = await mainPath();
    const source = await readText(main);
    let linked = false;
    if (!/\\(bibliography|addbibresource|printbibliography)\b|\\begin\{thebibliography\}/.test(source.replace(/(^|[^\\])%.*$/gm, '$1')) && /\\end\{document\}/.test(source)) {
      await writeText(main, source.replace(/\\end\{document\}/, () => '\\bibliographystyle{plain}\n\\bibliography{' + relPath(target).replace(/\.bib$/i, '') + '}\n\n\\end{document}'));
      linked = true;
    }
    await ctx.buildIndex();
    return { key, added: true, linked, file: target };
  }

  function openReferences() {
    if (!state.projectRoot) { toast('Open a project first.'); return; }
    $('ref-overlay').classList.remove('hidden');
    $('ref-status').textContent = '';
    $('ref-results').replaceChildren();
    $('ref-query').select();
    $('ref-query').focus();
  }
  async function findReferences() {
    const status = $('ref-status');
    const list = $('ref-results');
    const button = $('btn-ref-search');
    status.textContent = 'Searching…';
    list.replaceChildren();
    button.disabled = true;
    try {
      const items = await api().lookupReference($('ref-query').value);
      status.textContent = '';
      list.replaceChildren(...items.map((item) => {
        const row = el('div', 'ref-row');
        row.innerHTML = '<div><strong>' + escapeHtml(item.title) + '</strong><small>' + escapeHtml([item.authors, item.year, item.venue].filter(Boolean).join(' · ')) + '</small></div>';
        const use = async (cite) => {
          row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          try {
            const entry = item.bibtex ? item : (await api().lookupReference(item.doi))[0];
            const saved = await addReference(entry);
            const canCite = cite && monacoReady() && isTex(state.activePath);
            if (canCite) { $('ref-overlay').classList.add('hidden'); if (state.view === 'pdf') ctx.setView('split'); const p = state.editor.getPosition(); const glue = /\S$/.test(state.editor.getModel().getLineContent(p.lineNumber).slice(0, p.column - 1)) ? '~' : ''; ctx.insertSnippet(glue + '\\\\cite{' + saved.key + '}'); }
            toast((saved.added ? 'Added ' : 'Already in your bibliography: ') + saved.key + (saved.added ? ' to ' + baseName(saved.file) : '') + (saved.linked ? ' and added a bibliography to ' + state.mainFile : '') + '.');
          } catch (error) { status.textContent = ctx.errorText(error); } finally { row.querySelectorAll('button').forEach((b) => { b.disabled = false; }); }
        };
        const add = el('button', 'btn-secondary compact', 'Add');
        const cite = el('button', 'btn-primary compact', 'Cite');
        add.title = 'Add to the bibliography';
        cite.title = 'Add to the bibliography and cite it at the cursor';
        add.onclick = () => use(false);
        cite.onclick = () => use(true);
        row.append(add, cite);
        return row;
      }));
    } catch (error) { status.textContent = ctx.errorText(error); } finally { button.disabled = false; }
  }

  // ---------------------------------------------------------------------------
  // File history
  // ---------------------------------------------------------------------------
  const past = { file: null, diff: null, models: [], chosen: null };
  const when = (time) => {
    const d = new Date(time);
    const day = new Date().toDateString() === d.toDateString() ? 'Today' : new Date(Date.now() - 864e5).toDateString() === d.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    return day + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  };

  async function openHistory() {
    if (!monacoReady() || !state.activePath) { toast('Open a file first.'); return; }
    past.file = state.activePath;
    await ctx.saveFile(past.file, true);
    const versions = await api().historyList(past.file);
    if (!versions.length) { toast('No earlier versions of ' + baseName(past.file) + ' yet. They are kept as you edit.'); return; }
    $('history-overlay').classList.remove('hidden');
    $('history-title').textContent = baseName(past.file);
    if (!past.diff) past.diff = window.monaco.editor.createDiffEditor($('history-diff'), { readOnly: true, automaticLayout: true, renderSideBySide: false, minimap: { enabled: false }, lineNumbersMinChars: 3, fontFamily: "'Google Sans Code Variable', Consolas, monospace", fontSize: 12.5, lineHeight: 20, wordWrap: 'on', scrollBeyondLastLine: false, renderOverviewRuler: false, hideUnchangedRegions: { enabled: true } });
    const list = $('history-list');
    list.replaceChildren(...versions.map((v) => {
      const row = el('button', 'history-row');
      row.innerHTML = '<strong>' + escapeHtml(when(v.time)) + '</strong>' + (v.label ? '<small>' + escapeHtml(v.label) + '</small>' : '');
      row.onclick = guard(async () => {
        const text = await api().historyRead(past.file, v.id);
        list.querySelectorAll('.cursor').forEach((n) => n.classList.remove('cursor'));
        row.classList.add('cursor');
        past.chosen = { text, v };
        const old = past.models;
        past.models = [window.monaco.editor.createModel(text, 'latex'), window.monaco.editor.createModel(ctx.fileText(past.file), 'latex')];
        past.diff.setModel({ original: past.models[0], modified: past.models[1] });
        old.forEach((m) => m.dispose());
        $('history-note').textContent = text === ctx.fileText(past.file) ? 'Same as the file now.' : 'Red lines are from this version, green lines were added since.';
        $('btn-history-restore').disabled = text === ctx.fileText(past.file);
      });
      return row;
    }));
    list.firstElementChild.click();
  }
  async function restoreVersion() {
    if (!past.chosen) return;
    await writeText(past.file, past.chosen.text, 'Before restoring ' + when(past.chosen.v.time));
    $('history-overlay').classList.add('hidden');
    toast('Restored ' + baseName(past.file) + ' from ' + when(past.chosen.v.time) + '.');
  }
  function saveVersion() {
    if (!state.activePath) { toast('Open a file first.'); return; }
    const filePath = state.activePath;
    ctx.openPrompt('Save a version of ' + baseName(filePath), 'Save', 'Draft', async (name) => {
      const saved = await api().historyAdd(filePath, ctx.fileText(filePath), name);
      toast(saved ? 'Version saved. Find it in File history.' : 'Nothing has changed since the last version.');
    });
  }

  // ---------------------------------------------------------------------------
  // Presenting
  // ---------------------------------------------------------------------------
  const show = { page: 1, run: 0 };
  async function drawSlide() {
    const run = ++show.run;
    const doc = state.pdfDoc;
    const page = await doc.getPage(show.page);
    const base = page.getViewport({ scale: 1 });
    const dpr = window.devicePixelRatio || 1;
    const stage = $('present');
    const scale = Math.min(stage.clientWidth / base.width, stage.clientHeight / base.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(base.width * scale * dpr);
    canvas.height = Math.round(base.height * scale * dpr);
    canvas.style.width = canvas.width / dpr + 'px';
    await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: page.getViewport({ scale: scale * dpr }) }).promise;
    if (run !== show.run) return;
    stage.replaceChildren(canvas, el('span', 'present-count', show.page + ' / ' + doc.numPages));
  }
  const slide = (n) => { const next = Math.max(1, Math.min(state.pdfDoc.numPages, n)); if (next !== show.page) { show.page = next; drawSlide().catch((error) => showError('Could not show the slide', error)); } };
  async function present() {
    if (!state.pdfDoc) { toast('Recompile first, then present.'); return; }
    show.page = state.page || 1;
    const stage = $('present');
    stage.classList.remove('hidden');
    stage.focus();
    await stage.requestFullscreen().catch(() => {});
    await drawSlide();
  }
  function stopPresenting() {
    if ($('present').classList.contains('hidden')) return;
    show.run++;
    $('present').classList.add('hidden');
    $('present').replaceChildren();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    ctx.goToPage(show.page);
  }

  // ---------------------------------------------------------------------------
  // Agent on the selection
  // ---------------------------------------------------------------------------
  function askAgent(request) {
    const model = state.editor.getModel();
    const s = state.editor.getSelection();
    const where = relPath(state.activePath) + ', lines ' + s.startLineNumber + '–' + s.endLineNumber;
    ctx.toggleAgent(true);
    const quote = s.isEmpty() ? model.getLineContent(s.startLineNumber) : model.getValueInRange(s);
    if (request) ctx.submitAgentPrompt(request + '\n\nOnly change this passage (' + where + '):\n\n```latex\n' + quote + '\n```');
    else { const input = $('agent-input'); input.value = 'About ' + where + ':\n\n```latex\n' + quote + '\n```\n\n'; input.dispatchEvent(new Event('input')); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  // ---------------------------------------------------------------------------
  // Editor wiring
  // ---------------------------------------------------------------------------
  const CITE = /\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}/g;
  const REF = /\\(?:eqref|ref|autoref|cref|Cref|pageref|nameref|vref)\*?\{([^}]*)\}/g;
  const FILE = /\\(?:input|include|includegraphics|bibliography|addbibresource)\*?(?:\[[^\]]*\])?\{([^}]*)\}/g;
  // The key, label or file name under a position.
  function targetAt(model, position) {
    const line = model.getLineContent(position.lineNumber);
    for (const [kind, pattern] of [['cite', CITE], ['ref', REF], ['file', FILE]]) {
      for (const m of line.matchAll(pattern)) {
        let at = m.index + m[0].lastIndexOf('{') + 1;
        for (const raw of m[1].split(',')) {
          if (position.column - 1 >= at && position.column - 1 <= at + raw.length) return { kind, name: raw.trim(), range: new window.monaco.Range(position.lineNumber, at + 1, position.lineNumber, at + 1 + raw.length) };
          at += raw.length + 1;
        }
      }
    }
    return null;
  }
  async function followTarget(target) {
    if (target.kind === 'file') {
      const name = target.name.replace(/^\.\//, '').toLowerCase();
      const match = state.allFiles.find((f) => f.rel.toLowerCase() === name) || state.allFiles.find((f) => f.rel.toLowerCase().replace(/\.\w+$/, '') === name);
      if (match) await ctx.openFile(match.path); else toast(target.name + ' is not in this project.');
      return;
    }
    const spot = (target.kind === 'cite' ? state.index.citeAt : state.index.labelAt).get(target.name);
    if (spot) await ctx.openFile(spot.path, spot.line); else toast((target.kind === 'cite' ? 'No reference' : 'No label') + ' called ' + target.name + '.');
  }

  const markersAt = (p) => ['spelling', 'latex'].flatMap((owner) => window.monaco.editor.getModelMarkers({ owner, resource: state.editor.getModel().uri }))
    .filter((m) => m.startLineNumber === p.lineNumber && (m.code !== 'spelling' || (p.column >= m.startColumn && p.column <= m.endColumn)));

  async function openFixes(markers, x, y) {
    const model = state.editor.getModel();
    const items = [];
    for (const marker of markers) {
      if (items.length) items.push('-');
      if (marker.code === 'spelling') {
        const word = model.getValueInRange(marker);
        const options = await api().spellSuggest(word, spelling.lang);
        const range = new window.monaco.Range(marker.startLineNumber, marker.startColumn, marker.endLineNumber, marker.endColumn);
        if (!options.length) items.push('No suggestions');
        options.forEach((text) => items.push({ label: text, action: () => { state.editor.pushUndoStop(); state.editor.executeEdits('spelling', [{ range, text }]); state.editor.pushUndoStop(); state.editor.focus(); } }));
        items.push('-', { label: 'Add to dictionary', action: async () => { await api().spellLearn(word); spelling.known.clear(); scheduleSpelling(); } });
      } else {
        const issue = { kind: 'error', message: marker.message, line: marker.startLineNumber, file: relPath(state.activePath) };
        const fix = quickFix(issue);
        items.push(marker.message.slice(0, 80));
        if (fix) items.push({ label: fix.title, action: () => applyFix(fix) });
        items.push({ label: 'Fix with agent', action: () => { ctx.toggleAgent(true); return ctx.submitAgentPrompt('Fix this build problem in ' + issue.file + ' at line ' + issue.line + ', then recompile: ' + marker.message); } });
      }
    }
    ctx.showMenu({ getBoundingClientRect: () => ({ left: x, right: x, top: y - 8, bottom: y + 6 }), matches: () => true }, items);
  }
  function suggestFixes() {
    const p = state.editor.getPosition();
    const markers = markersAt(p);
    if (!markers.length) { toast('Nothing to fix here.'); return null; }
    const at = state.editor.getScrolledVisiblePosition(p);
    const box = $('editor-container').getBoundingClientRect();
    return openFixes(markers, box.left + at.left, box.top + at.top + at.height);
  }

  function setupEditor() {
    if (!monacoReady()) return;
    const { monaco } = window;
    const { editor } = state;

    editor.onDidChangeModelContent(() => { scheduleSpelling(); scheduleMath(); scheduleCount(); });
    editor.onDidChangeModel(() => { if (math.shown) hideMath(); scheduleSpelling(); scheduleCount(); });
    editor.onDidChangeCursorPosition(scheduleMath);
    editor.onDidChangeCursorSelection(() => scheduleCount());
    editor.onDidBlurEditorText(() => setTimeout(hideMath, 50));

    monaco.languages.registerHoverProvider('latex', {
      provideHover(model, position) {
        const target = targetAt(model, position);
        if (!target || target.kind === 'file' || !target.name) return null;
        const spot = (target.kind === 'cite' ? state.index.citeAt : state.index.labelAt).get(target.name);
        const text = (value) => ({ value: String(value).replace(/[\\`*_{}[\]<>()#+!|~-]/g, '\\$&') });
        if (!spot) return { range: target.range, contents: [text((target.kind === 'cite' ? 'No reference' : 'No label') + ' called ' + target.name)] };
        const contents = target.kind === 'cite'
          ? [text(spot.title || target.name), text([spot.author, spot.year].filter(Boolean).join(', '))]
          : [{ value: '```latex\n' + spot.text + '\n```' }, text(relPath(spot.path) + ', line ' + spot.line)];
        return { range: target.range, contents: contents.filter((c) => c.value).concat(text('Ctrl+click to open')) };
      },
    });
    editor.onMouseDown((e) => {
      if (!(e.event.ctrlKey || e.event.metaKey) || !e.target.position) return;
      const target = targetAt(editor.getModel(), e.target.position);
      if (target) { e.event.preventDefault(); guard(followTarget)(target); }
    });

    // Right-clicking a misspelled word offers corrections; Ctrl+. does the same for errors too.
    $('editor-container').addEventListener('contextmenu', (e) => {
      const target = editor.getTargetAtClientPoint(e.clientX, e.clientY);
      const marker = target && target.position && markersAt(target.position).find((m) => m.code === 'spelling');
      if (!marker) return;
      e.preventDefault();
      e.stopPropagation();
      guard(openFixes)([marker], e.clientX, e.clientY);
    }, true);

    const K = monaco.KeyMod.CtrlCmd;
    const action = (id, label, run, extra) => editor.addAction({ id: 'paperkiln.' + id, label, run: guard(run), ...extra });
    action('showInPdf', 'Show in PDF', showInPdf, { keybindings: [K | monaco.KeyMod.Alt | monaco.KeyCode.KeyJ], contextMenuGroupId: 'navigation', contextMenuOrder: 0 });
    action('fixes', 'Suggest Fixes…', suggestFixes, { keybindings: [K | monaco.KeyCode.Period], contextMenuGroupId: 'navigation', contextMenuOrder: 1 });
    const selected = { precondition: 'editorHasSelection && !editorReadonly', contextMenuGroupId: '0_agent' };
    action('agentImprove', 'Agent: Improve the writing', () => askAgent('Improve the writing of this passage. Keep its meaning, its LaTeX commands and its citations.'), { ...selected, contextMenuOrder: 1 });
    action('agentGrammar', 'Agent: Correct spelling and grammar', () => askAgent('Correct the spelling and grammar of this passage and change nothing else.'), { ...selected, contextMenuOrder: 2 });
    action('agentShorten', 'Agent: Make it shorter', () => askAgent('Make this passage shorter without losing information.'), { ...selected, contextMenuOrder: 3 });
    action('agentAsk', 'Agent: Ask about this…', () => askAgent(''), { contextMenuGroupId: '0_agent', contextMenuOrder: 4, keybindings: [K | monaco.KeyCode.KeyK] });
  }
  const scheduleCount = debounce(updateWordCount, 200);

  function setupEvents() {
    const preview = $('preview-container');
    preview.addEventListener('dblclick', (e) => { if (state.view !== 'pdf') guard(showInSource)(e); });
    preview.addEventListener('click', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); guard(showInSource)(e); } });
    $('btn-pdf-find').onclick = () => (find.open ? closeFind() : openFind());
    $('find-input').oninput = debounce(() => runFind(false).catch((error) => showError('Search failed', error)), 150);
    $('find-input').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.stopPropagation(); closeFind(); } };
    $('btn-find-prev').onclick = () => stepFind(-1);
    $('btn-find-next').onclick = () => stepFind(1);
    $('btn-find-close').onclick = closeFind;
    $('btn-sync').onclick = guard(showInPdf);
    $('btn-present').onclick = guard(present);

    $('btn-project-search').onclick = () => toggleSearch();
    $('ps-query').oninput = scheduleSearch;
    $('search-panel').onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); toggleSearch(false); } };
    $('ps-query').onkeydown = (e) => { if (e.key === 'Enter') scheduleSearch(); };
    document.querySelectorAll('#search-panel [data-option]').forEach((b) => { b.onclick = () => { const on = !search.options[b.dataset.option]; search.options[b.dataset.option] = on; b.setAttribute('aria-pressed', String(on)); scheduleSearch(); }; });
    $('ps-replace-all').onclick = guard(replaceAll, 'Could not replace everywhere');

    $('ref-form').onsubmit = (e) => { e.preventDefault(); findReferences(); };
    $('btn-ref-close').onclick = () => $('ref-overlay').classList.add('hidden');
    $('btn-history-close').onclick = () => $('history-overlay').classList.add('hidden');
    $('btn-history-restore').onclick = guard(restoreVersion, 'Could not restore the version');

    const stage = $('present');
    stage.onclick = () => slide(show.page + 1);
    stage.oncontextmenu = (e) => { e.preventDefault(); slide(show.page - 1); };
    stage.onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[e.key];
      if (step) { e.preventDefault(); slide(show.page + step); } else if (e.key === 'Home') slide(1); else if (e.key === 'End') slide(Infinity); else if (e.key === 'Escape') { e.stopPropagation(); stopPresenting(); }
    };
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) stopPresenting(); });
    window.addEventListener('resize', debounce(() => { if (!stage.classList.contains('hidden')) drawSlide().catch(() => {}); }, 80));

    window.addEventListener('keydown', (e) => {
      if (e.key === 'F5' && !e.defaultPrevented) { e.preventDefault(); if (stage.classList.contains('hidden')) guard(present)(); return; }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key.toLowerCase() === 'f' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); toggleSearch(true); }
      else if (e.key.toLowerCase() === 'f' && !$('editor-panel').contains(document.activeElement) && state.pdfDoc) { e.preventDefault(); openFind(); }
    }, true);
  }

  const settings = () => [
    { label: 'Spell check', check: spelling.on, action: () => setSpelling(!spelling.on) },
    ...(spelling.on ? [{ label: spelling.lang === 'en-GB' ? 'Use American spelling' : 'Use British spelling', action: () => setSpelling(true, spelling.lang === 'en-GB' ? 'en-US' : 'en-GB') }] : []),
    { label: 'Math preview', check: math.on, action: () => { math.on = !math.on; setPref('mathPreview', math.on); if (math.on) scheduleMath(); else hideMath(); } },
  ];
  const commands = () => (state.projectRoot ? [
    { label: 'Add a reference (DOI, arXiv or title)', action: openReferences },
    { label: 'Search and replace in project', kbd: 'Ctrl+Shift+F', action: () => toggleSearch(true) },
    { label: 'File history', action: openHistory },
    { label: 'Save a version of this file', action: saveVersion },
    ...(state.pdfDoc ? [
      { label: 'Show cursor position in PDF', kbd: 'Ctrl+Alt+J', action: showInPdf },
      { label: 'Find in PDF', action: openFind },
      { label: 'Present full screen', kbd: 'F5', action: present },
    ] : []),
  ] : []);

  return { setupEditor, setupEvents, readText, writeText, toggleSearch, pageRendered, pdfLoaded, decorateIssue, settings, commands, openReferences, openHistory, closeSearch: () => { if (!$('search-panel').classList.contains('hidden')) toggleSearch(false); $('ps-query').value = ''; $('ps-results').replaceChildren(); $('ps-status').textContent = ''; }, closeFind: () => { if (find.open) closeFind(); }, overlays: ['history-overlay', 'ref-overlay'], _test: { proseOf, mathAt, mathSource, closest, quickFix, flatten } };
};
