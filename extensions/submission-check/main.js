const { commands, editor, workspace, diagnostics, views, settings, agent } = require('paperkiln');
const { check } = require('./check');

const view = views.get('submission-check.results');
const ORDER = ['References', 'Figures and tables', 'Blind review', 'Left over', 'Length', 'Writing', 'Never cited'];
const TONE = { error: 'error', warning: 'warning', info: '' };
let marked = new Set();
let running = null;

const readAll = async (names) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, await workspace.read(name)])));

async function find() {
  const files = await workspace.files();
  const [tex, bib] = await Promise.all([readAll(files.filter((f) => /\.tex$/i.test(f)).slice(0, 300)), readAll(files.filter((f) => /\.bib$/i.test(f)).slice(0, 30))]);
  return check({ tex, bib, files, options: { blind: settings.get('blind'), abstractWords: settings.get('abstractWords'), unused: settings.get('unused') } });
}

async function refresh() {
  if (!(await workspace.info())) { await view.setItems([]); await view.setBadge(''); return []; }
  const problems = await find();
  const groups = ORDER.map((name) => [name, problems.filter((p) => p.group === name)]).filter(([, found]) => found.length);
  await view.setItems(groups.length ? groups.map(([name, found]) => ({
    label: name, detail: String(found.length), open: name !== 'Never cited',
    children: found.map((p) => ({ label: p.message, detail: p.file.split('/').pop() + ':' + p.line, tone: TONE[p.severity], file: p.file, line: p.line })),
  })) : [{ label: 'No problems found', tone: 'ok' }]);
  const serious = problems.filter((p) => p.severity !== 'info').length;
  await view.setBadge(serious > 99 ? '99+' : serious ? String(serious) : '');
  const now = new Set(problems.map((p) => p.file));
  await Promise.all([...new Set([...marked, ...now])].map((file) => diagnostics.set(file, problems.filter((p) => p.file === file))));
  marked = now;
  return problems;
}
// Several saves at once need only one more check.
const update = () => (running ??= new Promise((done) => setTimeout(done, 150)).then(() => { running = null; return refresh(); }));

exports.activate = ({ subscriptions }) => {
  subscriptions.push(
    commands.register('submission-check.run', async () => { await view.show(); await refresh(); }),
    workspace.onDidSave(update),
    editor.onDidChangeText(update), // arrives once typing pauses
    workspace.onDidOpen(() => { marked = new Set(); return update(); }),
    settings.onDidChange(update),
    agent.registerTool('check_submission', async () => {
      const problems = await refresh();
      return problems.length ? problems.map((p) => `${p.file}:${p.line} [${p.severity}] ${p.group}: ${p.message}`).join('\n') : 'No problems found.';
    }),
  );
  return refresh();
};
