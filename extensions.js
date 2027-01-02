/**
 * Paperkiln - Extensions: installing them, running them in isolation and answering what they ask for.
 * Extension code runs in one worker each inside a hidden, sandboxed window. Everything it wants goes
 * through `methods` below, which checks the permissions the user approved.
 */

const { BrowserWindow, protocol, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { readManifest, describePermission, checkSetting, compareVersions, inside } = require('./extension-manifest');

const { version } = require('./package.json');
const REGISTRY = 'https://ijasah.github.io/Paperkiln/extensions/index.json';
const VIEW_SCHEME = 'pk-view';
const LIMITS = { download: 30e6, unpacked: 80e6, files: 3000, code: 12e6, response: 10e6, storage: 2e6, text: 5e6 };
const TEXT_FILE = /\.(tex|bib|sty|cls|bst|txt|md|csv|json|def|cfg|tikz|dtx|ins|ltx|log|bbl)$/i;
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.css': 'text/css', '.js': 'text/javascript' };
const VIEW_POLICY = `default-src 'none'; script-src 'unsafe-inline' ${VIEW_SCHEME}:; style-src 'unsafe-inline' ${VIEW_SCHEME}:; img-src data: blob: ${VIEW_SCHEME}:; font-src data: ${VIEW_SCHEME}:; form-action 'none'; base-uri 'none'`;

protocol.registerSchemesAsPrivileged([{ scheme: VIEW_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }]);

// Runs before the view's own HTML: theme variables, messaging, and no WebRTC, which the policy above does not cover.
const VIEW_PRELUDE = `<!DOCTYPE html><meta charset="utf-8"><style>
@font-face{font-family:'Paperkiln UI';font-weight:1 1000;src:url(/font) format('woff2')}
html{visibility:hidden}html.ready{visibility:visible}
body{margin:0;padding:8px 14px 14px;background:transparent;color:var(--text);font:400 13px/1.5 'Paperkiln UI','Segoe UI Variable','Segoe UI',system-ui,sans-serif}
button{font:inherit;height:28px;padding:0 12px;border:0;border-radius:6px;background:var(--accent);color:var(--on-accent);cursor:pointer}
button.quiet{background:transparent;color:var(--text);box-shadow:inset 0 0 0 1px var(--border-strong)}button:disabled{opacity:.5;cursor:default}
input,select,textarea{font:inherit;width:100%;box-sizing:border-box;padding:5px 9px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--text)}
a{color:var(--accent)}:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
</style><script>
for (const name of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel']) delete window[name];
(() => { const fns = new Set(); const host = window.parent; const early = [];
window.paperkiln = Object.freeze({ postMessage: (data) => host.postMessage({ pk: 'message', data }, '*'), onMessage: (fn) => { fns.add(fn); early.splice(0).forEach(fn); } });
addEventListener('message', (e) => { if (e.source !== host || !e.data) return;
if (e.data.pk === 'theme') { const root = document.documentElement; for (const [k, v] of Object.entries(e.data.vars)) root.style.setProperty(k, v); root.style.colorScheme = e.data.dark ? 'dark' : 'light'; root.classList.add('ready'); }
else if (e.data.pk === 'message') { if (fns.size) fns.forEach((fn) => fn(e.data.data)); else early.push(e.data.data); } }); })();
</script>`;

const NEEDS = {
  'editor.getText': 'project.read', 'editor.getSelection': 'project.read', 'editor.getActiveFile': 'project.read', 'editor.open': 'project.read',
  'editor.replaceSelection': 'project.write', 'editor.insertSnippet': 'project.write',
  'workspace.info': 'project.read', 'workspace.files': 'project.read', 'workspace.read': 'project.read', 'workspace.exists': 'project.read', 'workspace.write': 'project.write',
  'diagnostics.set': 'project.read', 'build.compile': 'compile',
};

// Not rmSync: on Windows, Node 24's version also empties folders that are only linked from this one.
const removeFolder = (folder) => fs.promises.rm(folder, { recursive: true, force: true });

function setupExtensions({ app, ipcMain, pickPath, getWindow, env }) {
  const home = path.join(app.getPath('userData'), 'extensions');
  const stateFile = path.join(home, 'installed.json');
  const registryUrl = env('EXTENSIONS_URL') || REGISTRY;
  const extensions = new Map(); // id -> { id, folder, manifest, granted, enabled, source, settings, status, error, log, views }
  const staged = new Map();
  let host = null;
  let hostReady = null;
  let counter = 0;
  let project = { root: null, mainFile: null, activeFile: null };
  let registry = { at: 0, items: [] };

  // -------------------------------------------------------------------------
  // Saved state
  // -------------------------------------------------------------------------
  function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(file + '.tmp', file);
  }
  const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } };
  const dataFile = (id) => path.join(home, 'data', id + '.json');
  const save = () => writeJson(stateFile, Object.fromEntries([...extensions.values()].map((e) => [e.id, { folder: e.source === 'folder' ? e.folder : path.basename(e.folder), granted: e.granted, enabled: e.enabled, source: e.source, settings: e.settings }])));

  function add(folder, { granted, enabled = true, source, settings = {} }) {
    const manifest = readManifest(folder, version);
    const entry = { id: manifest.id, folder, manifest, granted: manifest.permissions.filter((p) => granted.includes(p)), enabled, source, settings, status: 'idle', error: '', log: [], views: new Map(), storage: null, run: null };
    extensions.set(entry.id, entry);
    return entry;
  }

  function loadInstalled() {
    for (const [id, saved] of Object.entries(readJson(stateFile, {}))) {
      const folder = saved.source === 'folder' ? saved.folder : path.join(home, saved.folder);
      try { add(folder, saved); } catch (error) {
        const [publisher, name] = id.split('.');
        extensions.set(id, { id, folder, granted: saved.granted || [], enabled: false, source: saved.source, settings: saved.settings || {}, status: 'broken', error: error.message, log: [], views: new Map(), manifest: { id, name, publisher, version: '', displayName: name, description: '', permissions: [], activationEvents: [], contributes: { commands: [], menus: {}, keybindings: [], views: [], settings: [], templates: [], snippets: [], agentTools: [] } } });
      }
    }
    // Leftovers of installs that never finished.
    try { for (const name of fs.readdirSync(home)) if (name.startsWith('.staging-')) removeFolder(path.join(home, name)).catch(() => {}); } catch (_) { /* nothing installed yet */ }
  }

  const settingsOf = (e) => Object.fromEntries(e.manifest.contributes.settings.map((s) => [s.key, e.settings[s.key] ?? s.default]));

  function iconOf(folder, manifest) {
    try {
      if (!manifest.icon) return '';
      const file = inside(folder, manifest.icon);
      const type = TYPES[path.extname(file).toLowerCase()];
      return type && type.startsWith('image/') && fs.statSync(file).size < 300000 ? `data:${type};base64,${fs.readFileSync(file).toString('base64')}` : '';
    } catch (_) { return ''; }
  }
  const publicPermissions = (permissions) => permissions.map((p) => ({ id: p, text: describePermission(p) }));
  const describe = (e) => ({
    id: e.id, name: e.manifest.displayName, publisher: e.manifest.publisher, version: e.manifest.version, description: e.manifest.description, license: e.manifest.license, homepage: e.manifest.homepage,
    icon: (e.icon ??= iconOf(e.folder, e.manifest)), enabled: e.enabled, source: e.source, status: e.status, error: e.error, folder: e.source === 'folder' ? e.folder : '',
    permissions: publicPermissions(e.granted), contributes: e.manifest.contributes, settings: settingsOf(e),
  });
  const toRenderer = (channel, data) => { const win = getWindow(); if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
  const changed = () => toRenderer('ext:state', [...extensions.values()].map(describe));

  // -------------------------------------------------------------------------
  // Asking the editor window to do something
  // -------------------------------------------------------------------------
  const asks = new Map();
  function askEditor(e, method, args) {
    return new Promise((resolve, reject) => {
      const win = getWindow();
      if (!win || win.isDestroyed()) { reject(new Error('The editor is not open.')); return; }
      const n = ++counter;
      asks.set(n, { resolve, reject });
      win.webContents.send('ext:ask', { n, id: e.id, name: e.manifest.displayName, method, args });
    });
  }
  ipcMain.on('ext:answer', (_, { n, ok, value, error }) => {
    const waiting = asks.get(n);
    asks.delete(n);
    if (waiting) ok ? waiting.resolve(value) : waiting.reject(new Error(error));
  });

  // -------------------------------------------------------------------------
  // Host process
  // -------------------------------------------------------------------------
  function log(e, level, text) {
    const line = { at: Date.now(), level: ['info', 'warn', 'error'].includes(level) ? level : 'info', text: String(text).slice(0, 4000) };
    e.log.push(line);
    if (e.log.length > 400) e.log.shift();
    toRenderer('ext:log', { id: e.id, line });
  }

  function startHost() {
    if (hostReady) return hostReady;
    hostReady = new Promise((resolve, reject) => {
      const isolated = session.fromPartition('extension-host'); // in memory only
      isolated.setPermissionRequestHandler((_, __, allow) => allow(false));
      isolated.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|blob|devtools):/.test(details.url) }));
      const win = new BrowserWindow({
        show: false, width: 200, height: 200,
        webPreferences: { preload: path.join(__dirname, 'extension-host', 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, session: isolated, backgroundThrottling: false },
      });
      host = win;
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (event) => event.preventDefault());
      win.webContents.once('render-process-gone', (_, details) => { if (host === win) hostLost(details.reason); });
      const timer = setTimeout(() => reject(new Error('The extension host did not start.')), 15000);
      win.webContents.ipc.once('ext-host:ready', () => { clearTimeout(timer); resolve(win); });
      win.webContents.ipc.on('ext-host:message', (_, { id, message }) => fromExtension(id, message));
      win.loadFile(path.join(__dirname, 'extension-host', 'host.html')).catch(reject);
    });
    hostReady.catch(() => closeHost());
    return hostReady;
  }
  function closeHost() {
    const win = host;
    host = null;
    hostReady = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
  // The host process died, for example because an extension used up its memory. The editor carries on.
  function hostLost(reason) {
    closeHost();
    for (const e of extensions.values()) if (e.run) settle(e, 'The extension host stopped (' + reason + ').');
    changed();
    toRenderer('ext:notice', { text: 'Extensions stopped working. They start again when you next use them.' });
  }
  // Marks an extension as no longer running and fails whatever was waiting for it.
  function settle(e, error = '') {
    const run = e.run;
    e.run = null;
    e.status = error ? 'stopped' : 'idle';
    e.error = error;
    e.views.clear();
    if (run) for (const { reject } of run.waiting.values()) reject(new Error(error || 'The extension was stopped.'));
    toRenderer('ext:clear', { id: e.id });
  }
  const toExtension = (e, message) => { if (host && !host.isDestroyed()) host.webContents.send('ext-host:message', { id: e.id, message }); };
  const emit = (e, name, data) => { if (e.run) toExtension(e, { t: 'event', name, data }); };

  function ask(e, what, args, timeout) {
    return new Promise((resolve, reject) => {
      if (!e.run) { reject(new Error('The extension is not running.')); return; }
      const n = ++counter;
      const waiting = e.run.waiting;
      const timer = timeout && setTimeout(() => { waiting.delete(n); reject(new Error(e.manifest.displayName + ' took too long.')); }, timeout);
      const done = (fn) => (value) => { clearTimeout(timer); waiting.delete(n); fn(value); };
      waiting.set(n, { resolve: done(resolve), reject: done(reject) });
      toExtension(e, { t: 'run', n, what, args });
    });
  }

  function sources(e) {
    const files = {};
    let size = 0;
    const visit = (dir, prefix) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) visit(path.join(dir, entry.name), prefix + entry.name + '/');
        else if (/\.(js|json|html|css|txt)$/.test(entry.name)) {
          const content = fs.readFileSync(path.join(dir, entry.name), 'utf8');
          size += content.length;
          if (size > LIMITS.code) throw new Error('The extension has more than ' + LIMITS.code / 1e6 + ' MB of code.');
          files[prefix + entry.name] = content;
        }
      }
    };
    visit(e.folder, '');
    return files;
  }

  async function activate(e) {
    if (!e.enabled) throw new Error(e.manifest.displayName + ' is turned off.');
    if (!e.manifest.main) return;
    if (e.run) { await e.run.ready; return; }
    const run = { waiting: new Map(), missed: 0, ready: null };
    e.run = run;
    e.status = 'starting';
    e.error = '';
    run.ready = (async () => {
      await startHost();
      if (e.run !== run) throw new Error('The extension was stopped.');
      toExtension(e, { t: 'start', source: fs.readFileSync(path.join(__dirname, 'extension-host', 'worker.js'), 'utf8')  });
      await ask(e, 'activate', [{ files: sources(e), main: e.manifest.main, settings: settingsOf(e), extension: { id: e.id, version: e.manifest.version, displayName: e.manifest.displayName } }], 20000);
      e.status = 'active';
    })();
    try { await run.ready; changed(); } catch (error) {
      if (e.run === run) { toExtension(e, { t: 'stop' }); settle(e, error.message); }
      changed();
      throw error;
    }
  }

  async function stop(e) {
    if (!e.run) return;
    if (e.status === 'active') await ask(e, 'deactivate', [], 2000).catch(() => {});
    toExtension(e, { t: 'stop' });
    settle(e);
    if (![...extensions.values()].some((x) => x.run)) closeHost();
  }

  // A worker stuck in a loop cannot answer, so it is stopped. Three misses in a row, so waking from sleep is harmless.
  setInterval(() => {
    for (const e of extensions.values()) {
      if (e.status !== 'active') continue;
      const run = e.run;
      if (run.missed >= 3) {
        toExtension(e, { t: 'stop' });
        settle(e, 'It stopped responding, so Paperkiln closed it.');
        changed();
        toRenderer('ext:notice', { text: e.manifest.displayName + ' stopped responding and was closed.' });
        continue;
      }
      run.missed++;
      ask(e, 'ping', []).then(() => { run.missed = 0; }, () => {});
    }
  }, 4000).unref();

  async function fromExtension(id, message) {
    const e = extensions.get(id);
    if (!e || !e.run || !message) return;
    if (message.t === 'log') { log(e, message.level, message.text); return; }
    if (message.t === 'done') {
      const waiting = e.run.waiting.get(message.n);
      if (waiting) message.ok ? waiting.resolve(message.value) : waiting.reject(new Error(String(message.error)));
      return;
    }
    if (message.t !== 'call') return;
    const answer = (result) => toExtension(e, { t: 'return', n: message.n, ...result });
    try {
      const method = Object.hasOwn(methods, message.method) ? methods[message.method] : null;
      if (!method) throw new Error('"' + message.method + '" does not exist.');
      const need = NEEDS[message.method];
      if (need && !e.granted.includes(need)) throw new Error(`${message.method} needs the "${need}" permission.`);
      answer({ ok: true, value: await method(e, ...(Array.isArray(message.args) ? message.args : [])) });
    } catch (error) { answer({ ok: false, error: error.message }); }
  }

  // -------------------------------------------------------------------------
  // What extensions can ask for
  // -------------------------------------------------------------------------
  function projectPath(relative) {
    if (!project.root) throw new Error('No project is open.');
    const target = inside(project.root, relative);
    const rel = path.relative(project.root, target);
    if (!rel || rel.split(path.sep).some((part) => part.startsWith('.'))) throw new Error('"' + relative + '" is not a file extensions can use.');
    // A link inside the project must not lead out of it.
    let existing = target;
    while (!fs.existsSync(existing)) existing = path.dirname(existing);
    inside(fs.realpathSync(project.root), fs.realpathSync(existing));
    return target;
  }
  const relative = (file) => (file && project.root ? path.relative(project.root, file).replace(/\\/g, '/') : null);

  function projectFiles(pattern) {
    if (!project.root) return [];
    const test = pattern ? new RegExp('^' + String(pattern).split(/(\*\*\/|\*)/).map((p) => (p === '**/' ? '(?:.*/)?' : p === '*' ? '[^/]*' : p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$', 'i') : null;
    const found = [];
    const visit = (dir, prefix, depth) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink() || entry.name === 'node_modules' || found.length >= 5000) continue;
        const rel = prefix + entry.name;
        if (entry.isDirectory()) { if (depth < 8) visit(path.join(dir, entry.name), rel + '/', depth + 1); } else if (!test || test.test(rel)) found.push(rel);
      }
    };
    visit(project.root, '', 0);
    return found;
  }

  function checkHost(e, address) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.port || url.username) throw new Error('Extensions can only use plain https addresses.');
    const allowed = e.granted.some((p) => p.startsWith('network:') && (p.slice(8).startsWith('*.') ? url.hostname.endsWith(p.slice(9)) : url.hostname === p.slice(8)));
    if (!allowed) throw new Error(`Connecting to ${url.hostname} needs the "network:${url.hostname}" permission.`);
    return url;
  }
  async function readLimited(response, limit) {
    const parts = [];
    let size = 0;
    for await (const part of response.body || []) {
      size += part.length;
      if (size > limit) throw new Error('The download is larger than ' + Math.round(limit / 1e6) + ' MB.');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }

  const view = (e, id) => e.manifest.contributes.views.find((v) => v.id === id) || (() => { throw new Error('The view "' + id + '" is not listed in package.json.'); })();
  const command = (e, id) => (e.manifest.contributes.commands.some((c) => c.id === id) ? id : null);
  const short = (value, max) => String(value ?? '').slice(0, max);
  const items = (e, value, depth = 0) => (Array.isArray(value) ? value : []).slice(0, 2000).map((item) => ({
    label: short(item.label, 400), detail: short(item.detail, 400), tone: ['error', 'warning', 'ok'].includes(item.tone) ? item.tone : '',
    file: item.file ? short(item.file, 400) : null, line: Number(item.line) || null, command: command(e, item.command), args: Array.isArray(item.args) ? item.args : [],
    children: depth < 3 && Array.isArray(item.children) ? items(e, item.children, depth + 1) : null, open: item.open !== false,
  }));

  const methods = {
    'window.showMessage': (e, message, buttons, kind) => askEditor(e, 'message', { message: short(message, 1000), buttons: (Array.isArray(buttons) ? buttons : []).slice(0, 3).map((b) => short(b, 40)), kind: kind === 'error' ? 'error' : 'info' }),
    'window.input': (e, o) => askEditor(e, 'input', { title: short(o.title, 120) || e.manifest.displayName, value: short(o.value, 4000), placeholder: short(o.placeholder, 200), action: short(o.action, 30) || 'OK' }),
    'window.pick': (e, options, o) => askEditor(e, 'pick', { placeholder: short(o && o.placeholder, 200), items: (Array.isArray(options) ? options : []).slice(0, 2000).map((i) => (typeof i === 'string' ? { label: short(i, 300), detail: '' } : { label: short(i.label, 300), detail: short(i.detail, 300) })) }).then((at) => (at === null ? undefined : options[at])),
    'window.setStatus': (e, text, o) => toRenderer('ext:status', { id: e.id, text: short(text, 60), tooltip: short(o && o.tooltip, 200), command: command(e, o && o.command) }),
    'window.openExternal': async (e, address) => {
      if (!/^https:\/\//i.test(String(address))) throw new Error('Only https links can be opened.');
      const url = new URL(address).href;
      if (await askEditor(e, 'link', { url })) await shell.openExternal(url);
    },
    'editor.getText': (e) => askEditor(e, 'getText', {}),
    'editor.getSelection': (e) => askEditor(e, 'getSelection', {}),
    'editor.getActiveFile': () => relative(project.activeFile),
    'editor.replaceSelection': (e, text) => askEditor(e, 'replaceSelection', { text: short(text, LIMITS.text) }),
    'editor.insertSnippet': (e, text) => askEditor(e, 'insertSnippet', { text: short(text, LIMITS.text) }),
    'editor.open': (e, file, line) => askEditor(e, 'open', { path: projectPath(file), line: Number(line) || null }),
    'workspace.info': () => (project.root ? { name: path.basename(project.root), mainFile: project.mainFile, activeFile: relative(project.activeFile) } : null),
    'workspace.files': (e, pattern) => projectFiles(pattern),
    'workspace.exists': (e, file) => fs.existsSync(projectPath(file)),
    'workspace.read': async (e, file) => {
      const target = projectPath(file);
      if (!fs.existsSync(target)) throw new Error(file + ' does not exist.');
      if (fs.statSync(target).size > LIMITS.text) throw new Error(file + ' is too large.');
      return askEditor(e, 'read', { path: target }); // includes edits that are not saved yet
    },
    'workspace.write': async (e, file, text) => {
      const target = projectPath(file);
      if (!TEXT_FILE.test(target)) throw new Error('Extensions can only write text and LaTeX files.');
      if (typeof text !== 'string' || text.length > LIMITS.text) throw new Error('The new content is missing or too large.');
      await askEditor(e, 'write', { path: target, text, label: 'Before ' + e.manifest.displayName });
    },
    'diagnostics.set': (e, file, found) => {
      const target = projectPath(file);
      toRenderer('ext:diagnostics', { id: e.id, path: target, items: (Array.isArray(found) ? found : []).slice(0, 1000).map((d) => ({ line: Math.max(1, Number(d.line) || 1), column: Number(d.column) || null, endColumn: Number(d.endColumn) || null, message: short(d.message, 400), severity: ['error', 'warning', 'info'].includes(d.severity) ? d.severity : 'warning' })) });
    },
    'diagnostics.clear': (e) => toRenderer('ext:diagnostics', { id: e.id, path: null, items: [] }),
    'build.compile': (e) => askEditor(e, 'compile', {}),
    'views.setItems': (e, id, value) => { view(e, id); const content = { items: items(e, value) }; e.views.set(id, { ...e.views.get(id), ...content }); toRenderer('ext:view', { id: e.id, view: id, ...content }); },
    'views.setHtml': (e, id, html) => {
      if (view(e, id).type !== 'html') throw new Error('The view "' + id + '" is a list. Give it "type": "html" in package.json.');
      const at = ++counter;
      e.views.set(id, { ...e.views.get(id), html: short(html, LIMITS.text), at });
      toRenderer('ext:view', { id: e.id, view: id, at });
    },
    'views.postMessage': (e, id, data) => { view(e, id); toRenderer('ext:view-message', { id: e.id, view: id, data }); },
    'views.setBadge': (e, id, text) => { view(e, id); const badge = short(text, 4); e.views.set(id, { ...e.views.get(id), badge }); toRenderer('ext:view', { id: e.id, view: id, badge }); },
    'views.show': (e, id) => { view(e, id); return askEditor(e, 'showView', { view: id }); },
    'net.fetch': async (e, address, options = {}) => {
      let url = checkHost(e, address);
      let method = String(options.method || 'GET').toUpperCase();
      let body = options.body === undefined ? undefined : String(options.body);
      const headers = Object.fromEntries(Object.entries(options.headers || {}).map(([k, v]) => [String(k), String(v)]));
      for (let hop = 0; hop < 6; hop++) {
        const response = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(30000) });
        const next = response.status >= 300 && response.status < 400 && response.headers.get('location');
        if (next) {
          const before = url;
          url = checkHost(e, new URL(next, url).href); // each step must be a site the user approved
          if (url.origin !== before.origin) for (const key of Object.keys(headers)) if (/^(authorization|cookie)$/i.test(key)) delete headers[key];
          if (response.status <= 303 && method !== 'HEAD') { method = 'GET'; body = undefined; }
          continue;
        }
        return { ok: response.ok, status: response.status, url: url.href, headers: Object.fromEntries(response.headers), body: (await readLimited(response, LIMITS.response)).toString('utf8') };
      }
      throw new Error('Too many redirects.');
    },
    'storage.get': (e, key) => { e.storage ??= readJson(dataFile(e.id), {}); return Object.hasOwn(e.storage, key) ? e.storage[key] : undefined; },
    'storage.set': (e, key, value) => {
      e.storage ??= readJson(dataFile(e.id), {});
      const next = { ...e.storage, [short(key, 200)]: value };
      if (JSON.stringify(next).length > LIMITS.storage) throw new Error('The extension can store at most ' + LIMITS.storage / 1e6 + ' MB.');
      e.storage = next;
      writeJson(dataFile(e.id), next);
    },
  };

  // -------------------------------------------------------------------------
  // Installing
  // -------------------------------------------------------------------------
  async function unpack(buffer) {
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries().filter((x) => !x.isDirectory);
    if (!entries.length || entries.length > LIMITS.files) throw new Error('The package is empty or has too many files.');
    if (entries.reduce((n, x) => n + x.header.size, 0) > LIMITS.unpacked) throw new Error('The package is too large.');
    const names = entries.map((x) => x.entryName.replace(/\\/g, '/'));
    const top = names[0].split('/')[0] + '/'; // GitHub's ZIPs put everything in one folder
    const strip = !names.includes('package.json') && names.every((n) => n.startsWith(top)) ? top.length : 0;
    const folder = path.join(home, '.staging-' + crypto.randomBytes(6).toString('hex'));
    fs.mkdirSync(folder, { recursive: true });
    try {
      let size = 0;
      entries.forEach((entry, i) => {
        const target = inside(folder, names[i].slice(strip));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const data = entry.getData();
        size += data.length;
        if (size > LIMITS.unpacked) throw new Error('The package is too large.');
        fs.writeFileSync(target, data);
      });
    } catch (error) { await removeFolder(folder); throw error; }
    return folder;
  }

  // Unpacks and checks, but installs nothing until the user has seen the permissions.
  async function stage(folder, source, temporary, expected) {
    let manifest;
    try {
      manifest = readManifest(folder, version);
      if (expected && (manifest.id !== expected.id || manifest.version !== expected.version)) throw new Error('The package does not match its marketplace entry.');
    } catch (error) { if (temporary) await removeFolder(folder); throw error; }
    const token = crypto.randomUUID();
    staged.set(token, { folder, manifest, source, temporary });
    const current = extensions.get(manifest.id);
    return {
      token, id: manifest.id, name: manifest.displayName, publisher: manifest.publisher, version: manifest.version, description: manifest.description, icon: iconOf(folder, manifest), source,
      permissions: publicPermissions(manifest.permissions), added: publicPermissions(manifest.permissions.filter((p) => !current || !current.granted.includes(p))), current: current ? current.manifest.version : null,
    };
  }

  async function move(from, to) {
    for (let attempt = 0; ; attempt++) { // virus scanners hold new files open for a moment
      try { fs.renameSync(from, to); return; } catch (error) { if (attempt >= 8) throw error; await new Promise((r) => setTimeout(r, 150)); }
    }
  }

  async function confirm(token) {
    const item = staged.get(token);
    if (!item) throw new Error('This install is no longer available. Try again.');
    staged.delete(token);
    const { manifest, source } = item;
    const before = extensions.get(manifest.id);
    if (before) await stop(before);
    let folder = item.folder;
    if (item.temporary) {
      folder = path.join(home, manifest.id + '-' + manifest.version);
      await removeFolder(folder);
      await move(item.folder, folder);
    }
    const e = add(folder, { granted: manifest.permissions, source, settings: before ? before.settings : {} });
    save();
    if (before && before.source !== 'folder' && before.folder !== folder) await removeFolder(before.folder);
    changed();
    wake();
    return describe(e);
  }

  async function market(refresh) {
    if (!refresh && registry.items.length && Date.now() - registry.at < 600000) return registry.items;
    const response = await fetch(registryUrl, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(response.status === 404 ? 'The marketplace is not online yet.' : 'The marketplace answered with an error (' + response.status + ').');
    const data = JSON.parse((await readLimited(response, 5e6)).toString('utf8'));
    registry = {
      at: Date.now(),
      items: (Array.isArray(data.extensions) ? data.extensions : []).filter((x) => x && /^[a-z0-9-]+\.[a-z0-9-]+$/.test(x.id) && /^[0-9a-f]{64}$/.test(x.sha256)).map((x) => ({
        id: x.id, name: short(x.name, 60), publisher: short(x.publisher, 40), version: short(x.version, 30), description: short(x.description, 240), url: String(x.url), sha256: x.sha256,
        icon: /^data:image\/(png|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/.test(x.icon || '') && x.icon.length < 400000 ? x.icon : '', homepage: /^https:\/\//.test(x.homepage || '') ? x.homepage : '',
        readme: short(x.readme, 20000), permissions: publicPermissions((Array.isArray(x.permissions) ? x.permissions : []).filter((p) => describePermission(String(p)))), keywords: (Array.isArray(x.keywords) ? x.keywords : []).slice(0, 12).map(String),
      })),
    };
    return registry.items;
  }

  async function fetchPackage(id) {
    const item = (await market()).find((x) => x.id === id);
    if (!item) throw new Error('The marketplace does not list this extension.');
    const url = new URL(item.url, registryUrl);
    if (url.protocol !== 'https:' && url.origin !== new URL(registryUrl).origin) throw new Error('The download address is not secure.');
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error('The download failed (' + response.status + ').');
    const data = await readLimited(response, LIMITS.download);
    if (crypto.createHash('sha256').update(data).digest('hex') !== item.sha256) throw new Error('The download does not match its checksum, so it was not installed.');
    return stage(await unpack(data), 'market', true, item);
  }

  // -------------------------------------------------------------------------
  // Activation and events
  // -------------------------------------------------------------------------
  const wanted = (e) => e.manifest.activationEvents.some((event) => {
    if (event === 'onStartup') return true;
    if (event === 'onProject') return Boolean(project.root);
    const m = event.match(/^onFile:\*\.(\w+)$/);
    return Boolean(m && project.activeFile && project.activeFile.toLowerCase().endsWith('.' + m[1].toLowerCase()));
  });
  // Starts whatever the current project and file call for. Nothing else runs until it is used.
  function wake() {
    for (const e of extensions.values()) {
      if (!e.enabled || e.run || e.status === 'stopped' || e.status === 'broken' || !e.manifest.main || !wanted(e)) continue;
      activate(e).catch((error) => toRenderer('ext:notice', { text: e.manifest.displayName + ' could not start: ' + error.message }));
    }
  }
  function broadcast(name, data, publicData) {
    for (const e of extensions.values()) {
      if (e.granted.includes('project.read')) emit(e, name, data);
      else if (publicData) emit(e, name, publicData);
    }
  }

  const get = (id) => extensions.get(id) || (() => { throw new Error('That extension is not installed.'); })();
  const handle = (channel, fn) => ipcMain.handle(channel, async (_, ...args) => fn(...args));
  handle('ext:list', () => [...extensions.values()].map(describe));
  handle('ext:market', (refresh) => market(refresh));
  handle('ext:prepare', fetchPackage);
  handle('ext:prepare-file', async () => {
    const file = await pickPath('package', { title: 'Install an extension', properties: ['openFile'], filters: [{ name: 'Paperkiln extensions', extensions: ['pkext', 'zip'] }] });
    if (!file) return null;
    if (fs.statSync(file).size > LIMITS.download) throw new Error('The package is too large.');
    return stage(await unpack(fs.readFileSync(file)), 'file', true);
  });
  handle('ext:prepare-folder', async () => {
    const folder = await pickPath('extension', { title: 'Load an extension you are working on', properties: ['openDirectory'] });
    return folder ? stage(folder, 'folder', false) : null;
  });
  handle('ext:confirm', confirm);
  handle('ext:discard', async (token) => {
    const item = staged.get(token);
    staged.delete(token);
    if (item && item.temporary) await removeFolder(item.folder);
  });
  handle('ext:enable', async (id, on) => {
    const e = get(id);
    if (e.status === 'broken') throw new Error(e.error);
    if (!on) await stop(e);
    e.enabled = Boolean(on);
    e.status = 'idle';
    e.error = '';
    save();
    changed();
    wake();
  });
  handle('ext:uninstall', async (id) => {
    const e = get(id);
    await stop(e);
    extensions.delete(id);
    save();
    if (e.source !== 'folder') await removeFolder(e.folder);
    fs.rmSync(dataFile(id), { force: true });
    changed();
  });
  // Reads the files again, which is how an author tries a change.
  handle('ext:reload', async (id) => {
    const e = get(id);
    await stop(e);
    const fresh = readManifest(e.folder, version);
    if (fresh.permissions.some((p) => !e.granted.includes(p))) return stage(e.folder, e.source, false);
    add(e.folder, e);
    save();
    changed();
    wake();
    return null;
  });
  handle('ext:details', (id) => {
    const e = get(id);
    const readme = ['README.md', 'readme.md'].map((n) => path.join(e.folder, n)).find((f) => fs.existsSync(f));
    return { readme: readme ? fs.readFileSync(readme, 'utf8').slice(0, 40000) : '', log: e.log };
  });
  handle('ext:set-setting', (id, key, value) => {
    const e = get(id);
    const setting = e.manifest.contributes.settings.find((s) => s.key === key);
    if (!setting) throw new Error('Unknown setting.');
    e.settings = { ...e.settings, [key]: checkSetting(setting, value) };
    save();
    emit(e, 'settings', settingsOf(e));
    return settingsOf(e);
  });
  handle('ext:command', async (id, commandId, args) => { const e = get(id); await activate(e); await ask(e, 'command', [commandId, args || []]); });
  handle('ext:view-open', async (id, viewId) => {
    const e = get(id);
    view(e, viewId);
    await activate(e);
    emit(e, 'show:' + viewId);
    const { items: rows, at, badge } = e.views.get(viewId) || {};
    return { items: rows || null, at: at || null, badge: badge || '' };
  });
  ipcMain.on('ext:view-message', (_, { id, view: viewId, data }) => { const e = extensions.get(id); if (e) emit(e, 'view:' + viewId, data); });
  handle('ext:template', (id, index, destination) => {
    const e = get(id);
    fs.cpSync(inside(e.folder, e.manifest.contributes.templates[index].path), destination, { recursive: true });
  });
  ipcMain.on('ext:event', (_, { name, data }) => {
    if (name === 'context') {
      const before = project;
      project = { root: data.root || null, mainFile: data.mainFile || null, activeFile: data.activeFile || null };
      wake();
      if (before.root !== project.root) broadcast('project', project.root ? methods['workspace.info']() : null);
      if (before.activeFile !== project.activeFile) broadcast('active', relative(project.activeFile));
    } else if (name === 'save' || name === 'text') broadcast(name, relative(data.path));
    else if (name === 'compile') broadcast('compile', data, { success: data.success });
  });

  // -------------------------------------------------------------------------
  // Agent tools
  // -------------------------------------------------------------------------
  const agentTools = () => [...extensions.values()].filter((e) => e.enabled && e.granted.includes('agent')).flatMap((e) => e.manifest.contributes.agentTools.map((tool) => ({
    extension: e, tool, name: ('ext_' + e.manifest.name.replace(/-/g, '_') + '_' + tool.name).slice(0, 64),
  })));
  async function runAgentTool(name, args) {
    const found = agentTools().find((t) => t.name === name);
    if (!found) return null;
    await activate(found.extension);
    return String(await ask(found.extension, 'tool', [found.tool.name, args], 90000)).slice(0, 24000);
  }

  loadInstalled();
  app.whenReady().then(() => {
    protocol.handle(VIEW_SCHEME, (request) => {
      const url = new URL(request.url);
      const e = extensions.get(url.hostname);
      const [, kind, ...rest] = decodeURIComponent(url.pathname).split('/');
      const headers = { 'content-security-policy': VIEW_POLICY, 'x-content-type-options': 'nosniff' };
      try {
        if (kind === 'font') return new Response(fs.readFileSync(path.join(__dirname, 'node_modules/@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-wght-normal.woff2')), { headers: { 'content-type': 'font/woff2', 'access-control-allow-origin': '*' } });
        if (kind === 'view' && e.views.get(rest[0]).html !== undefined) return new Response(VIEW_PRELUDE + e.views.get(rest[0]).html, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } });
        const file = inside(e.folder, rest.join('/'));
        const type = TYPES[path.extname(file).toLowerCase()];
        if (kind === 'file' && type) return new Response(fs.readFileSync(file), { headers: { ...headers, 'content-type': type, 'access-control-allow-origin': '*' } });
      } catch (_) { /* answered below */ }
      return new Response('Not found', { status: 404, headers });
    });
  });
  app.on('before-quit', closeHost);

  return {
    closeHost,
    agentTools: () => agentTools().map(({ extension, tool, name }) => ({ name, title: tool.title, definition: { type: 'function', function: { name, description: `${tool.description} (from the ${extension.manifest.displayName} extension)`, parameters: tool.parameters } } })),
    runAgentTool,
  };
}

module.exports = { setupExtensions, compareVersions };
