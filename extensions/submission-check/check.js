// The checks themselves. They only look at text, so they can run without the editor.

// Blanks out comments but keeps every line and column where it was.
const withoutComments = (text) => text.replace(/(\\[\\%])|%.*/g, (all, escaped) => escaped || ' '.repeat(all.length));
const keys = (text) => text.split(',').map((k) => k.trim()).filter(Boolean);

function lineAt(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (index) => {
    let low = 0, high = starts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= index) low = mid; else high = mid - 1; }
    return { line: low + 1, column: index - starts[low] + 1 };
  };
}

exports.check = function check({ tex, bib, files, options }) {
  const problems = [];
  const labels = new Map();
  const entries = new Map();
  const cited = new Set();
  const refs = [];
  const cites = [];
  const has = new Set(files.map((f) => f.toLowerCase()));
  let ownBibliography = false;

  for (const [file, text] of Object.entries(bib)) {
    const at = lineAt(text);
    for (const m of text.matchAll(/@(\w+)\s*\{\s*([^,\s}]+)\s*,/g)) {
      if (/^(comment|string|preamble)$/i.test(m[1])) continue;
      if (entries.has(m[2])) problems.push({ group: 'References', severity: 'error', file, ...at(m.index), message: `"${m[2]}" is defined twice` });
      else entries.set(m[2], { file, ...at(m.index) });
    }
  }

  for (const [file, raw] of Object.entries(tex)) {
    const at = lineAt(raw);
    const text = withoutComments(raw);
    const add = (group, severity, index, length, message) => { const p = at(index); problems.push({ group, severity, file, ...p, endColumn: p.column + length, message }); };
    for (const m of text.matchAll(/\\label\{([^}]+)\}/g)) {
      if (labels.has(m[1])) add('References', 'error', m.index, m[0].length, `The label "${m[1]}" is used twice`);
      labels.set(m[1], file);
    }
    for (const m of text.matchAll(/\\(?:eq|auto|page|name|[cC])?ref\*?\{([^}#]+)\}/g)) for (const key of keys(m[1])) refs.push({ key, file, ...at(m.index), endColumn: at(m.index).column + m[0].length });
    for (const m of text.matchAll(/\\(?:no)?[cC]ite\w*\*?(?:\[[^\]]*\]){0,2}\{([^}#]+)\}/g)) for (const key of keys(m[1])) cites.push({ key, file, ...at(m.index), endColumn: at(m.index).column + m[0].length });
    for (const m of text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)) { ownBibliography = true; entries.set(m[1], null); }

    for (const m of raw.matchAll(/\b(TODO|FIXME|XXX|TBD)\b|\\todo\b|\?\?\?/g)) add('Left over', 'warning', m.index, m[0].length, `"${m[0]}" is still in the text`);
    for (const m of text.matchAll(/\\(lipsum|blindtext|Blindtext)\b|Lorem ipsum/g)) add('Left over', 'error', m.index, m[0].length, 'Placeholder text');
    for (const m of text.matchAll(/(?<![\\\w])([A-Za-z]{2,})[ \t]*\n?[ \t]+\1(?![\w-])/g)) if (!/^(that|had)$/i.test(m[1])) add('Writing', 'warning', m.index, m[0].split('\n')[0].length, `"${m[1]}" is repeated`);

    for (const m of text.matchAll(/\\begin\{(figure|table)\*?\}([\s\S]*?)\\end\{\1\*?\}/g)) {
      const open = m[0].indexOf('}') + 1;
      if (!/\\caption\b/.test(m[2])) add('Figures and tables', 'warning', m.index, open, `This ${m[1]} has no caption`);
      else if (!/\\label\b/.test(m[2])) add('Figures and tables', 'info', m.index, open, `This ${m[1]} has no label, so the text cannot refer to it`);
    }
    for (const m of text.matchAll(/\\includegraphics\*?(?:\[[^\]]*\])?\{([^}#\\]+)\}/g)) {
      const name = m[1].trim().replace(/^\.\//, '').toLowerCase();
      const found = [...has].some((f) => [name, name + '.pdf', name + '.png', name + '.jpg', name + '.jpeg', name + '.eps'].some((n) => f === n || f.endsWith('/' + n)));
      if (!found && !/^example-image/.test(name)) add('Figures and tables', 'error', m.index, m[0].length, `The image "${m[1].trim()}" is not in the project`);
    }

    const abstract = text.match(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/);
    if (abstract && options.abstractWords > 0) {
      const words = abstract[1].replace(/\\[A-Za-z]+\*?|[{}$~\\]/g, ' ').split(/\s+/).filter((w) => /\w/.test(w)).length;
      if (words > options.abstractWords) add('Length', 'warning', abstract.index, 16, `The abstract has ${words} words. The limit is ${options.abstractWords}`);
    }
    if (options.blind) {
      for (const m of text.matchAll(/\\author\s*(?:\[[^\]]*\])?\s*\{([^}]*)/g)) if (!/anonym|blind|withheld|^\s*$/i.test(m[1])) add('Blind review', 'error', m.index, 7, 'The author names are shown');
      for (const m of text.matchAll(/\\(thanks|orcid|email)\b|\\begin\{acks?\}|\\section\*?\{acknowledg/gi)) add('Blind review', 'warning', m.index, m[0].length, 'This can give the authors away');
      for (const m of text.matchAll(/\b(our|my) (previous|prior|earlier|own) (work|paper|study|results?)\b/gi)) add('Blind review', 'warning', m.index, m[0].length, `"${m[0]}" can give the authors away`);
      for (const m of text.matchAll(/github\.com\/[\w-]+/gi)) add('Blind review', 'warning', m.index, m[0].length, 'This link can give the authors away');
    }
  }

  for (const r of refs) if (!labels.has(r.key)) problems.push({ group: 'References', severity: 'error', ...r, message: `Nothing is labelled "${r.key}"` });
  const knowsEntries = ownBibliography || Object.keys(bib).length > 0;
  for (const c of cites) {
    cited.add(c.key);
    if (c.key !== '*' && knowsEntries && !entries.has(c.key)) problems.push({ group: 'References', severity: 'error', ...c, message: `"${c.key}" is not in the bibliography` });
  }
  if (options.unused && cites.length && !cited.has('*')) for (const [key, place] of entries) if (place && !cited.has(key)) problems.push({ group: 'Never cited', severity: 'info', ...place, message: key });
  return problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
};
