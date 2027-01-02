/* Runs inside each extension's worker, before its code. Builds the `paperkiln` API on top of messages to the app,
   which checks every request against the permissions the user approved. */
(() => {
  'use strict';
  const post = self.postMessage.bind(self);
  const pending = new Map();
  const commands = new Map();
  const tools = new Map();
  const views = new Map();
  const listeners = new Map();
  const settings = {};
  let next = 0;

  const call = (method, ...args) => new Promise((resolve, reject) => {
    const n = ++next;
    pending.set(n, { resolve, reject });
    try { post({ t: 'call', n, method, args }); } catch (error) { pending.delete(n); reject(error); }
  });
  const textOf = (value) => {
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value); } catch (_) { return String(value); }
  };
  const write = (level) => (...values) => post({ t: 'log', level, text: values.map(textOf).join(' ').slice(0, 4000) });
  self.console = { log: write('info'), info: write('info'), debug: write('info'), warn: write('warn'), error: write('error') };

  const on = (name) => (fn) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return { dispose: () => listeners.get(name).delete(fn) };
  };
  const emit = (name, data) => {
    for (const fn of listeners.get(name) || []) Promise.resolve().then(() => fn(data)).catch((error) => console.error(error));
  };
  const register = (map, kind) => (id, fn) => {
    if (typeof fn !== 'function') throw new TypeError(kind + ' "' + id + '" needs a function.');
    if (map.has(id)) throw new Error(kind + ' "' + id + '" is already registered.');
    map.set(id, fn);
    return { dispose: () => map.delete(id) };
  };

  const api = {
    commands: {
      register: register(commands, 'The command'),
      execute: async (id, ...args) => {
        if (!commands.has(id)) throw new Error('The command "' + id + '" is not registered.');
        return commands.get(id)(...args);
      },
    },
    window: {
      showMessage: (message, ...buttons) => call('window.showMessage', message, buttons, 'info'),
      showError: (message, ...buttons) => call('window.showMessage', message, buttons, 'error'),
      input: (options) => call('window.input', options || {}),
      pick: (items, options) => call('window.pick', items, options || {}),
      setStatus: (text, options) => call('window.setStatus', text, options || {}),
      openExternal: (url) => call('window.openExternal', url),
    },
    editor: {
      getText: () => call('editor.getText'),
      getSelection: () => call('editor.getSelection'),
      getActiveFile: () => call('editor.getActiveFile'),
      replaceSelection: (text) => call('editor.replaceSelection', text),
      insertSnippet: (snippet) => call('editor.insertSnippet', snippet),
      open: (file, line) => call('editor.open', file, line),
      onDidChangeActive: on('active'),
      onDidChangeText: on('text'),
    },
    workspace: {
      info: () => call('workspace.info'),
      files: (pattern) => call('workspace.files', pattern),
      read: (file) => call('workspace.read', file),
      write: (file, text) => call('workspace.write', file, text),
      exists: (file) => call('workspace.exists', file),
      onDidOpen: on('project'),
      onDidSave: on('save'),
    },
    diagnostics: {
      set: (file, items) => call('diagnostics.set', file, items),
      clear: () => call('diagnostics.clear'),
    },
    build: { compile: () => call('build.compile'), onDidCompile: on('compile') },
    views: {
      get: (id) => {
        if (!views.has(id)) {
          views.set(id, Object.freeze({
            setItems: (items) => call('views.setItems', id, items),
            setHtml: (html) => call('views.setHtml', id, html),
            postMessage: (data) => call('views.postMessage', id, data),
            setBadge: (text) => call('views.setBadge', id, text),
            show: () => call('views.show', id),
            onMessage: on('view:' + id),
            onDidShow: on('show:' + id),
          }));
        }
        return views.get(id);
      },
    },
    agent: { registerTool: register(tools, 'The agent tool') },
    net: {
      fetch: async (url, options) => {
        const r = await call('net.fetch', url, options || {});
        return { ok: r.ok, status: r.status, url: r.url, headers: r.headers, text: async () => r.body, json: async () => JSON.parse(r.body) };
      },
    },
    storage: { get: (key) => call('storage.get', key), set: (key, value) => call('storage.set', key, value) },
    settings: { get: (key) => settings[key], onDidChange: on('settings') },
  };
  for (const part of Object.values(api)) Object.freeze(part);
  Object.freeze(api);

  // A small CommonJS loader over the extension's own files.
  let files = {};
  const loaded = new Map();
  const resolve = (from, request) => {
    if (request === 'paperkiln') return request;
    if (!/^\.{1,2}\//.test(request)) throw new Error('Cannot find "' + request + '". Extensions can only load their own files and "paperkiln".');
    const parts = from.split('/').slice(0, -1);
    for (const part of request.split('/')) { if (part === '..') parts.pop(); else if (part !== '.') parts.push(part); }
    const name = parts.join('/');
    const found = [name, name + '.js', name + '.json', name + '/index.js'].find((f) => Object.hasOwn(files, f));
    if (!found) throw new Error('Cannot find "' + request + '" from ' + from + '.');
    return found;
  };
  const load = (name) => {
    if (name === 'paperkiln') return api;
    if (loaded.has(name)) return loaded.get(name).exports;
    const module = { exports: {} };
    loaded.set(name, module);
    if (name.endsWith('.json')) module.exports = JSON.parse(files[name]);
    else new Function('module', 'exports', 'require', 'paperkiln', files[name] + '\n//# sourceURL=' + name)(module, module.exports, (request) => load(resolve(name, request)), api);
    return module.exports;
  };

  let extension = null;
  const context = { subscriptions: [], extension: null };
  const handlers = {
    activate: async (start) => {
      files = start.files;
      Object.assign(settings, start.settings);
      context.extension = Object.freeze(start.extension);
      extension = load(resolve('package.json', './' + start.main.replace(/^\.\//, '')));
      if (typeof extension.activate === 'function') await extension.activate(context);
    },
    command: async (id, args) => {
      if (!commands.has(id)) throw new Error('The extension did not register the command "' + id + '".');
      await commands.get(id)(...args);
    },
    tool: async (name, args) => {
      if (!tools.has(name)) throw new Error('The extension did not register the agent tool "' + name + '".');
      const result = await tools.get(name)(args);
      return typeof result === 'string' ? result : JSON.stringify(result === undefined ? 'Done.' : result);
    },
    deactivate: async () => {
      if (extension && typeof extension.deactivate === 'function') await extension.deactivate();
      for (const item of context.subscriptions) { try { item.dispose(); } catch (_) { /* already gone */ } }
    },
    ping: async () => true,
  };
  self.onmessage = async ({ data }) => {
    if (data.t === 'return') {
      const waiting = pending.get(data.n);
      pending.delete(data.n);
      if (waiting) data.ok ? waiting.resolve(data.value) : waiting.reject(new Error(data.error));
    } else if (data.t === 'event') {
      if (data.name === 'settings') Object.assign(settings, data.data);
      emit(data.name, data.data);
    } else if (data.t === 'run') {
      try {
        const value = await handlers[data.what](...data.args);
        post({ t: 'done', n: data.n, ok: true, value });
      } catch (error) {
        console.error(error);
        post({ t: 'done', n: data.n, ok: false, error: (error && error.message) || String(error) });
      }
    }
  };
  self.addEventListener('unhandledrejection', (e) => { e.preventDefault(); console.error(e.reason); });
})();
