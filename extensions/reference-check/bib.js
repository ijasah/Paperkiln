// Just enough BibTeX: entries, their fields and where each one sits, so changes touch nothing else.
exports.parse = function parse(text) {
  const entries = [];
  const start = /@(\w+)\s*\{\s*([^,\s}]+)\s*,/g;
  for (let m; (m = start.exec(text));) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue;
    let depth = 1, i = start.lastIndex;
    const fields = {};
    while (i < text.length && depth > 0) {
      const f = /^[\s,]*([\w-]+)\s*=\s*/.exec(text.slice(i, i + 200));
      if (!f) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; i++; continue; }
      i += f[0].length;
      const from = i;
      if (text[i] === '{' || text[i] === '"') {
        const quote = text[i] === '"';
        let level = 0;
        do { const ch = text[i]; if (ch === '\\') i++; else if (ch === '{') level++; else if (ch === '}') level--; i++; } while (i < text.length && (quote ? level > 0 || text[i] !== '"' : level > 0));
        if (quote) i++;
        fields[f[1].toLowerCase()] = text.slice(from + 1, i - 1).replace(/\s+/g, ' ').trim();
      } else { while (i < text.length && !/[,}\n]/.test(text[i])) i++; fields[f[1].toLowerCase()] = text.slice(from, i).trim(); }
    }
    entries.push({ type: m[1].toLowerCase(), key: m[2], fields, start: m.index, insertAt: start.lastIndex, end: i, line: text.slice(0, m.index).split('\n').length });
    start.lastIndex = i;
  }
  return entries;
};

exports.addFields = function addFields(text, key, fields) {
  const entry = exports.parse(text).find((e) => e.key === key);
  if (!entry) throw new Error('"' + key + '" is no longer in the file.');
  const lines = Object.entries(fields).filter(([name]) => !entry.fields[name]).map(([name, value]) => `\n  ${name} = {${value}},`).join('');
  return text.slice(0, entry.insertAt) + lines + text.slice(entry.insertAt);
};

exports.doiOf = (fields) => {
  const m = decodeURIComponent((fields.doi || (/doi\.org\//i.test(fields.url || '') ? fields.url : '')).replace(/%(?![0-9a-f]{2})/gi, '%25')).replace(/\\([_&%#])/g, '$1').match(/10\.\d{4,9}\/\S+/);
  return m ? m[0].toLowerCase() : '';
};
