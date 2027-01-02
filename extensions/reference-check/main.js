const { commands, workspace, editor, views, net, agent } = require('paperkiln');
const { parse, addFields, doiOf } = require('./bib');

const view = views.get('reference-check.results');
const API = 'https://api.crossref.org/works?';
const plain = (s) => String(s || '').replace(/\\[a-zA-Z]+|<[^>]+>|[{}\\$]/g, ' ').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Same paper if most of the shorter title's words are in the other one.
function sameTitle(a, b) {
  const [x, y] = [a, b].map((t) => new Set(plain(t).split(' ').filter((w) => w.length > 2)));
  if (!x.size || !y.size) return true;
  const [small, large] = x.size < y.size ? [x, y] : [y, x];
  return [...small].filter((w) => large.has(w)).length / small.size >= 0.6;
}

async function ask(query) {
  const response = await net.fetch(API + query);
  if (!response.ok) throw new Error(response.status === 429 ? 'Crossref is busy. Try again in a minute.' : 'Crossref answered with an error (' + response.status + ').');
  return (await response.json()).message.items;
}
const filterOf = (name, dois) => 'filter=' + encodeURIComponent(dois.map((d) => name + ':' + d).join(','));

function missing(entry, work) {
  const year = ((work.issued || {})['date-parts'] || [[]])[0][0];
  const all = { year, volume: work.volume, number: work.issue, pages: (work.page || '').replace(/-+/g, '--'), publisher: entry.type === 'article' ? '' : work.publisher, journal: entry.type === 'article' ? (work['container-title'] || [])[0] : '' };
  if (entry.fields.date) delete all.year;
  if (entry.fields.journaltitle) delete all.journal;
  if (entry.fields.issue) delete all.number;
  return Object.fromEntries(Object.entries(all).filter(([name, value]) => value && !entry.fields[name]).map(([name, value]) => [name, String(value).replace(/[{}\\]/g, '').replace(/([&%#_$])/g, '\\$1')]));
}

async function check() {
  const files = await workspace.files('**/*.bib');
  const entries = (await Promise.all(files.map(async (file) => parse(await workspace.read(file)).map((e) => ({ ...e, file, doi: doiOf(e.fields) }))))).flat();
  const dois = [...new Set(entries.map((e) => e.doi).filter((d) => d && !d.includes(',')))];
  const works = new Map();
  const notices = new Map();
  for (let i = 0; i < dois.length; i += 40) {
    const part = dois.slice(i, i + 40);
    const [found, updates] = await Promise.all([
      ask(filterOf('doi', part) + '&rows=40&select=DOI,title,issued,volume,issue,page,publisher,container-title'),
      ask(filterOf('updates', part) + '&rows=200&select=DOI,update-to'),
    ]);
    for (const work of found) works.set(work.DOI.toLowerCase(), work);
    for (const notice of updates) for (const u of notice['update-to'] || []) if (/retraction|withdrawal|removal|concern/.test(u.type)) notices.set(u.DOI.toLowerCase(), { ...u, notice: notice.DOI });
  }
  return entries.map((e) => {
    const place = { key: e.key, file: e.file, line: e.line, title: e.fields.title || '' };
    if (!e.doi) return { ...place, state: 'skipped' };
    // DOIs registered elsewhere (arXiv, datasets) are not on Crossref, so "not found" is only said for its own kind.
    const work = works.get(e.doi);
    if (!work) return { ...place, state: /^10\.(48550|5281|6084|17632)\//.test(e.doi) ? 'skipped' : 'unknown', message: `Crossref does not know ${e.doi}. It may be mistyped or registered elsewhere.` };
    const notice = notices.get(e.doi);
    if (notice) return { ...place, state: /concern/.test(notice.type) ? 'concern' : 'retracted', message: /concern/.test(notice.type) ? 'The journal published an expression of concern.' : 'This paper was retracted.', link: 'https://doi.org/' + notice.notice };
    const title = (work.title || [])[0] || '';
    if (e.fields.title && !sameTitle(e.fields.title, title)) return { ...place, state: 'other', message: 'The DOI belongs to another paper: ' + title };
    const fields = missing(e, work);
    return Object.keys(fields).length ? { ...place, state: 'missing', message: 'Can add ' + Object.keys(fields).join(', '), fields } : { ...place, state: 'fine' };
  });
}

const GROUPS = [['retracted', 'Retracted', 'bad'], ['concern', 'Expression of concern', 'bad'], ['other', 'Wrong DOI', 'bad'], ['unknown', 'DOI not found', 'warn'], ['missing', 'Missing details', '']];
const STYLE = `<style>h4{margin:14px 0 4px;font-size:12px;font-weight:550;color:var(--muted)}h4.bad{color:var(--danger)}h4.warn{color:var(--warn)}
article{padding:8px 0}article+article{border-top:1px solid var(--border)}strong{font-weight:550;cursor:pointer;overflow-wrap:anywhere}strong:hover{color:var(--accent)}p{margin:2px 0 0;color:var(--soft);overflow-wrap:anywhere}
.row{display:flex;gap:8px;margin-top:8px}.sum{color:var(--muted);margin:4px 0}button{height:24px;padding:0 10px}</style>`;
const SCRIPT = `<script>document.addEventListener('click',(e)=>{const el=e.target.closest('[data-do]');if(!el)return;if(el.tagName==='BUTTON'&&el.dataset.do!=='link')el.disabled=true;paperkiln.postMessage({do:el.dataset.do,at:Number(el.dataset.at)})})</script>`;

let results = [];
let running = null;

async function draw(note, error) {
  const shown = GROUPS.map(([state, name, tone]) => [name, tone, results.map((r, at) => ({ ...r, at })).filter((r) => r.state === state)]).filter(([, , found]) => found.length);
  const count = (state) => results.filter((r) => r.state === state).length;
  const body = note ? `<p class="sum">${escape(note)}</p>` + (error ? '<div class="row"><button class="quiet" data-do="run">Try again</button></div>' : '') : !results.length ? '<p class="sum">This project has no bibliography entries.</p>' : `<p class="sum">${count('fine')} of ${results.length} complete` + (count('skipped') ? `, ${count('skipped')} without a Crossref DOI` : '') + '</p>'
    + shown.map(([name, tone, found]) => `<h4 class="${tone}">${name}</h4>` + found.map((r) => `<article><strong tabindex="0" data-do="open" data-at="${r.at}">${escape(r.key)}</strong><p>${escape(r.message)}</p>`
      + (r.fields || r.link ? '<div class="row">' + (r.fields ? `<button class="quiet" data-do="fix" data-at="${r.at}">Add them</button>` : '') + (r.link ? `<button class="quiet" data-do="link" data-at="${r.at}">Read the notice</button>` : '') + '</div>' : '') + '</article>').join('')).join('')
    + (count('missing') > 1 ? '<div class="row"><button data-do="all">Add all missing details</button></div>' : '');
  await view.setHtml(STYLE + body + SCRIPT);
  const bad = ['retracted', 'concern', 'other', 'unknown'].reduce((n, s) => n + count(s), 0);
  await view.setBadge(!note && bad ? String(bad) : '');
}

function run() {
  return running ??= (async () => {
    try {
      if (!(await workspace.info())) { results = []; await draw('Open a project to check its references.'); return results; }
      await draw('Looking up your references\u2026');
      results = await check();
      await draw();
      return results;
    } catch (error) { await draw(error.message, true); throw error; } finally { running = null; }
  })();
}

async function fix(list) {
  for (const file of new Set(list.map((r) => r.file))) {
    let text = await workspace.read(file);
    for (const r of list.filter((x) => x.file === file)) { text = addFields(text, r.key, r.fields); r.state = 'fine'; }
    await workspace.write(file, text);
  }
  await draw();
}

exports.activate = ({ subscriptions }) => {
  let shown = false;
  subscriptions.push(
    commands.register('reference-check.run', async () => { shown = true; await view.show(); await run(); }),
    view.onDidShow(() => { if (!shown) { shown = true; return run(); } }),
    workspace.onDidOpen(() => { results = []; shown = false; return draw('Press the refresh button to check this project.'); }),
    view.onMessage(async (m) => {
      const r = results[m.at];
      if (m.do === 'run') await run();
      else if (m.do === 'all') await fix(results.filter((x) => x.state === 'missing'));
      else if (m.do === 'fix' && r) await fix([r]);
      else if (m.do === 'open' && r) await editor.open(r.file, r.line);
      else if (m.do === 'link' && r) await require('paperkiln').window.openExternal(r.link);
    }),
    agent.registerTool('check_references', async () => {
      const found = (await run()).filter((r) => !['fine', 'skipped'].includes(r.state));
      return found.length ? found.map((r) => `${r.file}:${r.line} ${r.key}: ${r.message}` + (r.fields ? ' ' + JSON.stringify(r.fields) : '')).join('\n') : 'Every reference with a DOI is fine.';
    }),
  );
};
