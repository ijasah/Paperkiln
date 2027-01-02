/* Paperkiln - extensions in the editor window: the side rail, marketplace, details, views, and everything
   an extension adds to menus, shortcuts, templates and snippets. extensions.js in the main process runs them. */
window.createExtensions = function createExtensions(ctx) {
  'use strict';

  const { $, state, api, icon, toast, showError, errorText, showMenu, debounce } = ctx;
  const ext = () => api().extensions;
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; if (tag === 'button') n.type = 'button'; return n; };
  const svg = (name) => { const t = document.createElement('template'); t.innerHTML = icon(name); return t.content.firstChild; };
  const iconButton = (name, label, run) => { const b = el('button', 'icon-btn small'); b.title = label; b.setAttribute('aria-label', label); b.appendChild(svg(name)); b.onclick = run; return b; };
  const guard = (fn, title) => (...a) => Promise.resolve().then(() => fn(...a)).catch((error) => showError(title || 'The extension reported a problem', new Error(errorText(error))));

  let installed = [];
  let market = { items: [], error: '', loading: false };
  const busy = new Map(); // id -> what is happening to it
  const views = new Map(); // "id|view" -> { items, at, badge }
  const problems = new Map(); // "id|path" -> diagnostics
  const statuses = new Map();
  let panel = 'files';
  let disposables = [];
  const find = (id) => installed.find((e) => e.id === id);
  const active = () => installed.filter((e) => e.enabled);

  // ---------------------------------------------------------------------------
  // When-clauses: "projectOpen && resourceExt == bib && !editorHasSelection"
  // ---------------------------------------------------------------------------
  const values = (path) => {
    const editor = state.editorType === 'monaco' && state.editor.getModel() ? state.editor : null;
    return { projectOpen: Boolean(state.projectRoot), pdfOpen: Boolean(state.pdfDoc), editorHasSelection: Boolean(editor && !editor.getSelection().isEmpty()), resourceExt: ctx.extOf(path || state.activePath || '') };
  };
  function matches(when, path) {
    if (!when) return true;
    const now = values(path);
    return when.split('&&').every((part) => {
      const m = part.trim().match(/^(!)?\s*(\w+)(?:\s*(==|!=)\s*'?\.?([\w-]+)'?)?$/);
      if (!m) return false;
      const truth = m[3] ? (String(now[m[2]]) === m[4]) === (m[3] === '==') : Boolean(now[m[2]]);
      return m[1] ? !truth : truth;
    });
  }

  const run = (id, command, ...args) => guard(() => ext().command(id, command, args))();
  const titleOf = (e, command) => e.contributes.commands.find((c) => c.id === command).title;
  const inMenu = (where, path) => active().flatMap((e) => (e.contributes.menus[where] || []).filter((m) => matches(m.when, path)).map((m) => ({ e, ...m, label: titleOf(e, m.command) })));

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts. The app's own always win.
  // ---------------------------------------------------------------------------
  const RESERVED = new Set(['s', 'enter', 'o', 'p', 'w', 'q', 'j', 'b', 'i', 'k', 'f', 'h', '.', '/', 'z', 'y', 'x', 'c', 'v', 'a', 'shift+p', 'shift+a', 'shift+e', 'shift+f', 'shift+i', 'alt+j', 'shift+z', 'shift+k'].map((k) => 'ctrl+' + k).concat('f5', 'f11', 'f12', 'alt+f4'));
  const normalKey = (key) => {
    const parts = key.replace(/cmd|cmdorctrl/g, 'ctrl').split('+').map((p) => p.trim());
    const last = parts.pop();
    return ['ctrl', 'alt', 'shift'].filter((m) => parts.includes(m)).concat(last).join('+');
  };
  const usableKey = (key) => (/^(ctrl|alt)\+/.test(key) || /^(shift\+)?f\d+$/.test(key)) && !RESERVED.has(key);
  const pressed = (e) => {
    const key = /^(Key|Digit)/.test(e.code) ? e.code.replace(/^(Key|Digit)/, '').toLowerCase() : e.key.toLowerCase();
    return [(e.ctrlKey || e.metaKey) && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', key].filter(Boolean).join('+');
  };
  const showKey = (key) => key.split('+').map((p) => p[0].toUpperCase() + p.slice(1)).join('+');
  const keyFor = (e, command) => { const k = e.contributes.keybindings.find((b) => b.command === command); return k && usableKey(normalKey(k.key)) ? showKey(normalKey(k.key)) : undefined; };

  // ---------------------------------------------------------------------------
  // Side rail and panels
  // ---------------------------------------------------------------------------
  function drawRail() {
    const rail = $('rail');
    const entry = (id, name, symbol, badge, run) => {
      const b = el('button', 'rail-btn' + (panel === id ? ' on' : ''));
      b.title = name;
      b.setAttribute('aria-label', name);
      b.setAttribute('aria-pressed', String(panel === id && ctx.sidebarVisible()));
      b.dataset.panel = id;
      b.appendChild(svg(symbol));
      if (badge) b.appendChild(el('span', 'rail-badge', badge));
      b.onclick = run || (() => toggle(id));
      return b;
    };
    const updates = installed.filter(updateFor).length;
    rail.replaceChildren(
      ...(state.projectRoot ? [entry('files', 'Files (Ctrl+Shift+E)', 'folder'), entry('search', 'Search in project (Ctrl+Shift+F)', 'search')] : []),
      entry('extensions', 'Extensions (Ctrl+Shift+X)', 'extensions', updates ? String(updates) : ''),
      ...active().flatMap((e) => e.contributes.views.map((v) => entry(e.id + '|' + v.id, v.name, v.icon === 'extensions' ? 'layout' : v.icon, (views.get(e.id + '|' + v.id) || {}).badge))),
    );
  }

  function toggle(id) {
    if (panel === id && ctx.sidebarVisible()) ctx.toggleSidebar();
    else show(id);
  }

  function show(id) {
    if (id === 'search') { ctx.toggleSearch(true); return; }
    if (id === 'files' && state.projectRoot) ctx.toggleSearch(false);
    setPanel(id);
    if (!ctx.sidebarVisible()) ctx.toggleSidebar();
    drawRail();
  }

  // Called by the search panel too, so the rail always shows what is open.
  function setPanel(id) {
    const before = panel;
    panel = id;
    const own = id !== 'files' && id !== 'search';
    document.body.classList.toggle('side-open', own);
    $('sidebar').classList.toggle('extending', own);
    $('ext-panel').classList.toggle('hidden', id !== 'extensions');
    $('ext-view').classList.toggle('hidden', !own || id === 'extensions');
    if (!own) { $('ext-view').replaceChildren(); drawRail(); return; }
    if (id === 'extensions') {
      $('side-title').textContent = 'Extensions';
      $('ext-actions').replaceChildren(iconButton('more', 'More actions', (e) => showMenu(e.currentTarget, [
        { label: 'Install from a file\u2026', action: () => install(() => ext().prepareFile()) },
        { label: 'Load a folder I\u2019m working on\u2026', action: () => install(() => ext().prepareFolder()) },
        '-',
        { label: 'Check for updates', action: async () => { await loadMarket(true); toast(market.error || (installed.some(updateFor) ? 'Updates are available.' : 'Your extensions are up to date.')); } },
        { label: 'How to make an extension', action: () => api().openExternal('https://ijasah.github.io/Paperkiln/extensions/') },
      ], 'right')));
      if (before !== id) { $('ext-query').focus(); loadMarket(false); }
      drawPanel();
    } else drawView(id);
    drawRail();
  }

  // ---------------------------------------------------------------------------
  // Extension views
  // ---------------------------------------------------------------------------
  const theme = () => {
    const style = getComputedStyle(document.body);
    return { pk: 'theme', dark: state.dark, vars: Object.fromEntries(['surface', 'raised', 'chrome', 'hover', 'active', 'border', 'border-strong', 'text', 'soft', 'muted', 'accent', 'accent-soft', 'on-accent', 'ok', 'danger', 'warn'].map((v) => ['--' + v, style.getPropertyValue('--' + v).trim()])) };
  };
  const frame = () => $('ext-view').querySelector('iframe');

  function drawView(key) {
    const [id, viewId] = key.split('|');
    const e = find(id);
    const v = e && e.contributes.views.find((x) => x.id === viewId);
    if (!v) { show('files'); return; }
    $('side-title').textContent = v.name;
    $('ext-actions').replaceChildren(...(e.contributes.menus['view/title'] || []).filter((m) => (!m.view || m.view === viewId) && matches(m.when)).map((m) => iconButton(e.contributes.commands.find((c) => c.id === m.command).icon, titleOf(e, m.command), () => run(id, m.command))));
    const box = $('ext-view');
    box.className = 'ext-view ' + v.type;
    box.replaceChildren(el('div', 'ext-note', 'Loading\u2026'));
    ext().openView(id, viewId).then((content) => {
      views.set(key, { ...views.get(key), ...content });
      if (panel === key) fillView(key, v);
    }, (error) => { if (panel === key) box.replaceChildren(el('div', 'ext-note', errorText(error)), retry(() => drawView(key))); });
  }
  const retry = (run) => { const b = el('button', 'btn-secondary compact ext-retry', 'Try again'); b.onclick = run; return b; };

  function fillView(key, v) {
    const [id, viewId] = key.split('|');
    const content = views.get(key) || {};
    const box = $('ext-view');
    if (v.type === 'html') {
      if (!content.at) { box.replaceChildren(el('div', 'ext-note', v.empty || 'Nothing to show yet.')); return; }
      const page = el('iframe');
      page.title = v.name;
      page.setAttribute('sandbox', 'allow-scripts allow-forms');
      page.src = 'pk-view://' + id + '/view/' + encodeURIComponent(viewId) + '?' + content.at;
      page.onload = () => page.contentWindow && page.contentWindow.postMessage(theme(), '*');
      box.replaceChildren(page);
      return;
    }
    const rows = content.items || [];
    const scroll = box.scrollTop;
    box.replaceChildren(...(rows.length ? rows.map((item) => row(id, item)) : [el('div', 'ext-note', v.empty || 'Nothing to show yet.')]));
    box.scrollTop = scroll;
  }

  function row(id, item) {
    const body = () => {
      const parts = [el('span', 'ext-row-label', item.label)];
      if (item.detail) parts.push(el('span', 'ext-row-detail', item.detail));
      if (item.tone) parts.unshift(el('span', 'log-dot ' + { error: 'error', warning: 'warn', ok: 'ok' }[item.tone]));
      return parts;
    };
    if (item.children) {
      const group = el('details', 'ext-group');
      group.open = item.open;
      const head = el('summary');
      head.append(svg('right'), ...body());
      group.append(head, ...item.children.map((child) => row(id, child)));
      return group;
    }
    const usable = item.command || item.file;
    const line = el(usable ? 'button' : 'div', 'ext-row');
    line.title = [item.label, item.detail].filter(Boolean).join('\n');
    line.append(...body());
    if (item.command) line.onclick = () => run(id, item.command, ...item.args);
    else if (item.file) line.onclick = guard(async () => { if (state.view === 'pdf') ctx.setView('split'); await ctx.openFile(await api().pathJoin(state.projectRoot, item.file), item.line); });
    return line;
  }

  // ---------------------------------------------------------------------------
  // Marketplace and installed list
  // ---------------------------------------------------------------------------
  const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split(/[.-]/).map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  const updateFor = (e) => e.source !== 'folder' && e.version && market.items.find((m) => m.id === e.id && newer(m.version, e.version));

  async function loadMarket(refresh) {
    if (market.loading) return;
    market.loading = true;
    drawPanel();
    try { market = { items: await ext().market(refresh), error: '', loading: false }; } catch (error) {
      market = { items: market.items, error: /fetch failed|timeout|aborted/i.test(errorText(error)) ? 'Could not reach the marketplace. Check your connection.' : errorText(error), loading: false };
    }
    drawPanel();
    drawRail();
  }

  function tile(source, size) {
    const box = el('span', 'ext-tile' + (size ? ' ' + size : ''));
    if (source) { const img = el('img'); img.src = source; img.alt = ''; box.classList.add('image'); box.appendChild(img); } else box.appendChild(svg('extensions'));
    return box;
  }
  function toggleSwitch(e) {
    const b = el('button', 'switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(e.enabled));
    b.setAttribute('aria-label', (e.enabled ? 'Turn off ' : 'Turn on ') + e.name);
    b.title = e.enabled ? 'Turn off' : 'Turn on';
    b.disabled = e.status === 'broken';
    b.onclick = (event) => { event.stopPropagation(); guard(() => ext().enable(e.id, !e.enabled))(); };
    return b;
  }
  function action(id, label, run) {
    const doing = busy.get(id);
    const b = el('button', 'btn-secondary compact', doing || label);
    b.disabled = Boolean(doing);
    b.onclick = (event) => { event.stopPropagation(); run(); };
    return b;
  }

  function drawPanel() {
    if (panel !== 'extensions') return;
    const words = $('ext-query').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (x) => words.every((w) => [x.name, x.description, x.publisher, ...(x.keywords || [])].join(' ').toLowerCase().includes(w));
    const card = (x, control, note, tone) => {
      const box = el('div', 'ext-card');
      const main = el('button', 'ext-card-main');
      const text = el('span', 'ext-card-text');
      text.append(el('strong', '', x.name), el('span', 'ext-card-description', x.description));
      text.append(el('small', tone || '', note));
      main.append(tile(x.icon), text);
      main.onclick = () => openDetail(x.id);
      box.append(main, control);
      return box;
    };
    const mine = installed.filter(hit).map((e) => {
      const update = updateFor(e);
      const note = e.error || (update ? 'To ' + update.version : '') || (e.source === 'folder' ? 'From a folder' : e.publisher) + (e.version ? ' \u00b7 ' + e.version : '');
      const controls = el('span', 'ext-controls');
      if (update) controls.append(action(e.id, 'Update', () => install(() => ext().prepare(e.id), e.id, 'Updating')));
      controls.append(toggleSwitch(e));
      const box = card(e, controls, note, e.error ? 'bad' : '');
      box.classList.toggle('off', !e.enabled);
      return box;
    });
    const rest = market.items.filter((x) => !find(x.id) && hit(x)).map((x) => card(x, action(x.id, 'Install', () => install(() => ext().prepare(x.id), x.id, 'Getting it')), x.publisher + ' \u00b7 ' + x.version));
    const parts = [];
    if (mine.length) parts.push(el('h4', '', 'Installed'), ...mine);
    parts.push(el('h4', '', 'Marketplace'));
    if (rest.length) parts.push(...rest);
    else if (market.loading) parts.push(el('div', 'ext-note', 'Loading\u2026'));
    else if (!market.error) parts.push(el('div', 'ext-note', words.length ? 'Nothing matches.' : market.items.length ? 'You have everything in the marketplace.' : 'The marketplace is empty.'));
    if (market.error) parts.push(el('div', 'ext-note', market.error), retry(() => loadMarket(true)));
    $('ext-list').replaceChildren(...parts);
  }

  // Nothing is installed until the permissions have been shown and accepted.
  async function install(prepare, id, label) {
    if (id) { busy.set(id, label); drawPanel(); }
    try {
      const offer = await prepare();
      if (!offer) return;
      const update = offer.current && offer.source !== 'folder';
      const agreed = (update && !offer.added.length) || await confirmInstall(offer);
      if (!agreed) { await ext().discard(offer.token); return; }
      const e = await ext().confirm(offer.token);
      toast(e.name + (offer.current ? ' is now version ' + e.version + '.' : ' is installed.'));
    } catch (error) { showError('Could not install the extension', new Error(errorText(error))); } finally {
      if (id) busy.delete(id);
      drawPanel();
      if (!$('ext-detail').classList.contains('hidden') && detail.id === id) openDetail(id);
    }
  }

  function permissionList(permissions) {
    const list = el('ul', 'ext-permissions');
    list.append(...permissions.map((p) => { const li = el('li'); li.append(svg({ 'project.read': 'file', 'project.write': 'pencil', compile: 'play', agent: 'agent' }[p.id] || 'globe'), el('span', '', p.text)); return li; }));
    return list;
  }

  function confirmInstall(offer) {
    return new Promise((resolve) => {
      const overlay = $('ext-install');
      const box = overlay.querySelector('.modal');
      const head = el('div', 'ext-head');
      const names = el('div');
      names.append(el('h3', '', (offer.current ? 'Update ' : 'Install ') + offer.name + '?'), el('p', 'modal-help', 'From ' + offer.publisher + ', version ' + offer.version));
      names.firstChild.id = 'ext-install-title';
      head.append(tile(offer.icon), names);
      const shown = offer.current ? offer.added : offer.permissions;
      const body = shown.length ? [el('p', '', offer.current ? 'The new version also asks to:' : 'It will be able to:'), permissionList(shown)] : [el('p', '', 'It asks for no access to your files or the internet.')];
      if (shown.some((p) => p.id.startsWith('network:')) && offer.permissions.some((p) => p.id === 'project.read')) body.push(el('p', 'ext-warning', 'It can read your project and connect to the internet, so it could send your text to the sites above.'));
      const actions = el('div', 'modal-actions');
      const no = el('button', 'btn-secondary', 'Cancel');
      const yes = el('button', 'btn-primary', offer.current ? 'Update' : 'Install');
      actions.append(no, yes);
      box.replaceChildren(head, ...body, actions);
      overlay.classList.remove('hidden');
      no.focus();
      const close = (answer) => { overlay.classList.add('hidden'); window.removeEventListener('keydown', escape, true); resolve(answer); };
      const escape = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } };
      window.addEventListener('keydown', escape, true);
      no.onclick = () => close(false);
      yes.onclick = () => close(true);
    });
  }

  // ---------------------------------------------------------------------------
  // Details: what it is, its settings and its output
  // ---------------------------------------------------------------------------
  const detail = { id: null, tab: 'about', log: [] };

  async function openDetail(id, tab = 'about') {
    const e = find(id);
    const info = e ? await ext().details(id) : { readme: (market.items.find((m) => m.id === id) || {}).readme || '', log: [] };
    Object.assign(detail, { id, tab, ...info });
    drawDetail();
    $('ext-detail').classList.remove('hidden');
    $('ext-detail').querySelector('.ext-close').focus();
  }

  function drawDetail() {
    const e = find(detail.id);
    const x = e || market.items.find((m) => m.id === detail.id);
    if (!x) { $('ext-detail').classList.add('hidden'); return; }
    const head = el('div', 'ext-head');
    const names = el('div');
    names.append(el('h3', '', x.name), el('p', 'modal-help', [x.publisher, x.version, x.license].filter(Boolean).join(' \u00b7 ')));
    names.firstChild.id = 'ext-detail-title';
    const close = iconButton('close', 'Close', () => $('ext-detail').classList.add('hidden'));
    close.classList.add('ext-close');
    head.append(tile(x.icon, 'large'), names, close);

    const tabs = el('div', 'ext-tabs');
    tabs.setAttribute('role', 'tablist');
    const choices = [['about', 'About'], ...(e && e.contributes.settings.length ? [['settings', 'Settings']] : []), ...(e ? [['output', 'Output']] : [])];
    if (!choices.some(([id]) => id === detail.tab)) detail.tab = 'about';
    for (const [id, label] of choices) {
      const b = el('button', 'log-tab' + (detail.tab === id ? ' active' : ''), label);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(detail.tab === id));
      b.onclick = () => { detail.tab = id; drawDetail(); };
      tabs.append(b);
    }
    const body = el('div', 'ext-body');
    body.append(...{ about: () => about(x, e), settings: () => settingRows(e), output: () => [output()] }[detail.tab]());

    const actions = el('div', 'modal-actions');
    if (!e) {
      const doing = busy.get(x.id);
      const b = el('button', 'btn-primary', doing || 'Install');
      b.disabled = Boolean(doing);
      b.onclick = () => { b.disabled = true; b.textContent = 'Getting it'; install(() => ext().prepare(x.id), x.id, 'Getting it'); };
      actions.append(b);
    } else {
      const remove = el('button', 'link-btn danger', e.source === 'folder' ? 'Remove from Paperkiln' : 'Uninstall');
      remove.title = e.source === 'folder' ? 'Your folder stays where it is.' : 'Also removes its settings and saved data.';
      let sure = false;
      remove.onclick = guard(async () => {
        if (!sure) { sure = true; remove.textContent = 'Click again to remove it and its saved data'; setTimeout(() => { sure = false; remove.textContent = e.source === 'folder' ? 'Remove from Paperkiln' : 'Uninstall'; }, 4000); return; }
        await ext().uninstall(e.id);
        $('ext-detail').classList.add('hidden');
        toast(e.name + ' is removed.');
      });
      const spacer = el('span', 'ext-spacer');
      actions.append(remove, spacer);
      if (e.source === 'folder') { const b = el('button', 'btn-secondary', 'Reload'); b.onclick = guard(async () => { const offer = await ext().reload(e.id); if (offer) await install(async () => offer); await openDetail(e.id, detail.tab); toast(e.name + ' is reloaded.'); }, 'Could not reload the extension'); actions.append(b); }
      const power = el('button', 'btn-secondary', e.enabled ? 'Turn off' : 'Turn on');
      power.disabled = e.status === 'broken';
      power.onclick = guard(() => ext().enable(e.id, !e.enabled));
      actions.append(power);
      if (updateFor(e)) { const b = el('button', 'btn-primary', 'Update'); b.onclick = () => { b.disabled = true; install(() => ext().prepare(e.id), e.id, 'Updating'); }; actions.append(b); }
    }
    $('ext-detail').querySelector('.modal').replaceChildren(head, tabs, body, actions);
    if (detail.tab === 'output') body.scrollTop = body.scrollHeight;
  }

  function about(x, e) {
    const parts = [];
    if (e && e.error) parts.push(el('p', 'ext-warning', e.error));
    parts.push(el('p', 'ext-lead', x.description));
    if (detail.readme) {
      const readme = el('div', 'ext-readme markdown');
      readme.innerHTML = ctx.renderMarkdown(detail.readme.replace(/\r/g, '').replace(/^# .*\n+/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
      parts.push(readme);
    }
    if (e) {
      const c = e.contributes;
      const added = c.commands.map((cmd) => [cmd.title, keyFor(e, cmd.id) || 'Command']).concat(c.views.map((v) => [v.name, 'Side panel']), c.agentTools.map((t) => [t.title, 'Agent tool']), c.templates.map((t) => [t.name, 'Template']), c.snippets.length ? [[c.snippets.length + (c.snippets.length === 1 ? ' snippet' : ' snippets'), 'Type ' + c.snippets.slice(0, 3).map((s) => s.label).join(', ')]] : []);
      if (added.length) { const list = el('dl', 'ext-adds'); for (const [name, kind] of added) list.append(el('dt', '', name), el('dd', '', kind)); parts.push(el('h4', '', 'Adds'), list); }
      const clash = c.keybindings.filter((k) => !usableKey(normalKey(k.key)));
      if (clash.length) parts.push(el('p', 'modal-help', 'Not used because Paperkiln has its own: ' + clash.map((k) => showKey(normalKey(k.key))).join(', ')));
    }
    parts.push(el('h4', '', 'Access'), x.permissions.length ? permissionList(x.permissions) : el('p', '', 'None. It cannot see your files or use the internet.'));
    if (e && e.folder) parts.push(el('p', 'modal-help ext-path', e.folder));
    if (x.homepage) { const b = el('button', 'link-btn', 'Website'); b.onclick = () => api().openExternal(x.homepage); parts.push(b); }
    return parts;
  }

  function settingRows(e) {
    return e.contributes.settings.map((s) => {
      const value = e.settings[s.key];
      const box = el('div', 'ext-setting' + (s.type === 'boolean' ? ' inline' : ''));
      const id = 'setting-' + e.id + '-' + s.key;
      const label = el('label', '', s.title);
      label.htmlFor = id;
      let input;
      if (s.options) { input = el('select', 'field'); input.append(...s.options.map((o) => new Option(o, o, false, o === value))); } else { input = el('input', s.type === 'boolean' ? '' : 'field'); input.type = { boolean: 'checkbox', number: 'number', string: 'text' }[s.type]; if (s.type === 'boolean') input.checked = value; else input.value = value; if (s.minimum !== null) input.min = s.minimum; if (s.maximum !== null) input.max = s.maximum; }
      input.id = id;
      input.onchange = guard(async () => {
        const next = s.type === 'boolean' ? input.checked : s.type === 'number' ? Number(input.value) : input.value;
        e.settings = await ext().setSetting(e.id, s.key, next);
        if (s.type !== 'boolean') input.value = e.settings[s.key];
      }, 'Could not change the setting');
      const text = el('div');
      text.append(label);
      if (s.description) text.append(el('small', '', s.description));
      box.append(...(s.type === 'boolean' ? [input, text] : [text, input]));
      return box;
    });
  }

  function output() {
    const box = el('div', 'ext-output');
    if (!detail.log.length) box.append(el('span', 'ext-note', 'No output yet. Anything the extension logs shows up here.'));
    box.append(...detail.log.map(logLine));
    return box;
  }
  const logLine = (line) => el('div', 'log-' + (line.level === 'info' ? 'info' : line.level), new Date(line.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '  ' + line.text);

  // ---------------------------------------------------------------------------
  // Messages and questions from extensions, always marked with who is asking
  // ---------------------------------------------------------------------------
  function notice({ name, message, buttons = [], kind }) {
    return new Promise((resolve) => {
      const card = el('div', 'ext-notice' + (kind === 'error' ? ' error' : ''));
      card.setAttribute('role', kind === 'error' ? 'alert' : 'status');
      const close = (answer) => { clearTimeout(timer); card.remove(); resolve(answer); };
      const head = el('header');
      head.append(el('strong', '', name), iconButton('close', 'Close', () => close(undefined)));
      card.append(head, el('p', '', message));
      if (buttons.length) { const row = el('footer'); row.append(...buttons.map((label, i) => { const b = el('button', (i ? 'btn-secondary' : 'btn-primary') + ' compact', label); b.onclick = () => close(label); return b; })); card.append(row); }
      const timer = buttons.length ? 0 : setTimeout(() => close(undefined), kind === 'error' ? 12000 : 6000);
      $('ext-notices').append(card);
    });
  }

  let question = Promise.resolve(); // one at a time
  function prompt(setup) {
    const next = question.then(() => new Promise((resolve) => {
      const overlay = $('ext-ask');
      const before = document.activeElement;
      const close = (answer) => { overlay.classList.add('hidden'); window.removeEventListener('keydown', escape, true); overlay.onmousedown = null; if (before && before.focus) before.focus(); resolve(answer); };
      overlay.onmousedown = (e) => { if (e.target === overlay) close(null); };
      const escape = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
      window.addEventListener('keydown', escape, true);
      $('ext-ask-list').replaceChildren();
      overlay.classList.remove('hidden');
      setup($('ext-ask-input'), $('ext-ask-list'), close);
      $('ext-ask-input').focus();
    }));
    question = next.catch(() => {});
    return next;
  }
  const askInput = (name, o) => prompt((input, list, close) => {
    $('ext-ask-title').textContent = name + ': ' + o.title;
    input.placeholder = o.placeholder;
    input.value = o.value;
    input.select();
    input.oninput = null;
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); close(input.value); } };
    const actions = el('div', 'ext-ask-actions');
    const ok = el('button', 'btn-primary compact', o.action);
    ok.onclick = () => close(input.value);
    actions.append(ok);
    list.append(actions);
  }).then((v) => (v === null ? undefined : v));
  const askPick = (name, o) => prompt((input, list, close) => {
    $('ext-ask-title').textContent = name;
    input.placeholder = o.placeholder || 'Choose one';
    input.value = '';
    let rows = [];
    let cursor = 0;
    const move = (at) => { if (!rows.length) return; cursor = (at + rows.length) % rows.length; rows.forEach((r, i) => r.classList.toggle('cursor', i === cursor)); rows[cursor].scrollIntoView({ block: 'nearest' }); };
    const draw = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      rows = o.items.map((item, at) => ({ item, at })).filter(({ item }) => words.every((w) => (item.label + ' ' + item.detail).toLowerCase().includes(w))).slice(0, 200).map(({ item, at }) => { const b = el('button', 'palette-item'); b.append(el('span', '', item.label)); if (item.detail) b.append(el('kbd', '', item.detail)); b.onclick = () => close(at); return b; });
      list.replaceChildren(...(rows.length ? rows : [el('div', 'picker-note', 'Nothing matches.')]));
      move(0);
    };
    input.oninput = draw;
    input.onkeydown = (e) => { const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (step) { e.preventDefault(); move(cursor + step); } else if (e.key === 'Enter') { e.preventDefault(); if (rows[cursor]) rows[cursor].click(); } };
    draw();
  });

  const editor = () => { if (state.editorType !== 'monaco' || !state.editor.getModel()) throw new Error('No file is open in the editor.'); return state.editor; };
  const writable = () => { const e = editor(); if (e.getOption(window.monaco.editor.EditorOption.readOnly)) throw new Error('This file is read-only.'); return e; };
  const answers = {
    message: (o, name) => notice({ ...o, name }),
    link: (o, name) => notice({ name, message: 'Wants to open ' + o.url, buttons: ['Open', 'Cancel'] }).then((a) => a === 'Open'),
    input: (o, name) => askInput(name, o),
    pick: (o, name) => askPick(name, o),
    getText: () => editor().getValue(),
    getSelection: () => { const e = editor(); const s = e.getSelection(); return { text: e.getModel().getValueInRange(s), startLine: s.startLineNumber, startColumn: s.startColumn, endLine: s.endLineNumber, endColumn: s.endColumn }; },
    replaceSelection: ({ text }) => { const e = writable(); e.pushUndoStop(); e.executeEdits('extension', [{ range: e.getSelection(), text, forceMoveMarkers: true }]); e.pushUndoStop(); },
    insertSnippet: ({ text }) => { const e = writable(); if (state.view === 'pdf') ctx.setView('split'); e.focus(); e.getContribution('snippetController2').insert(text); },
    open: async ({ path, line }) => { if (state.view === 'pdf') ctx.setView('split'); await ctx.openFile(path, line); },
    read: ({ path }) => ctx.readText(path),
    write: async ({ path, text, label }) => { const fresh = !(await api().exists(path)); await ctx.writeText(path, text, label); if (fresh) await ctx.refreshFiles(); },
    compile: async () => {
      if (state.isCompiling) throw new Error('A build is already running.');
      const result = await ctx.compile();
      if (!result) throw new Error('The build did not finish.');
      return { success: result.success, errors: state.lastIssues };
    },
    showView: ({ view }, name, id) => show(id + '|' + view),
  };

  // ---------------------------------------------------------------------------
  // What extensions add to the editor
  // ---------------------------------------------------------------------------
  function applyContributions() {
    disposables.forEach((d) => d.dispose());
    disposables = [];
    if (state.editorType !== 'monaco') return;
    const monaco = window.monaco;
    for (const item of active().flatMap((e) => (e.contributes.menus['editor/context'] || []).map((m, i) => ({ e, i, ...m })))) {
      const when = item.when.split('&&').map((p) => p.trim().replace(/(==|!=)\s*'?\.?([\w-]+)'?/, "$1 '$2'")).filter(Boolean).join(' && ');
      disposables.push(state.editor.addAction({ id: item.command, label: titleOf(item.e, item.command), precondition: when || undefined, contextMenuGroupId: '9_extensions', contextMenuOrder: item.i, run: () => run(item.e.id, item.command) }));
    }
    const snippets = active().flatMap((e) => e.contributes.snippets.map((s) => ({ ...s, from: e.name })));
    if (snippets.length) {
      disposables.push(monaco.languages.registerCompletionItemProvider('latex', {
        provideCompletionItems(model, position) {
          const word = model.getWordUntilPosition(position);
          const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
          if (!word.word || /\\$|\{[^}]*$/.test(before)) return { suggestions: [] };
          const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
          return { suggestions: snippets.map((s) => ({ label: s.label, kind: monaco.languages.CompletionItemKind.Snippet, detail: s.description || s.from, documentation: s.body, insertText: s.body, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range })) };
        },
      }));
    }
  }

  function drawMarkers() {
    if (state.editorType !== 'monaco') return;
    const S = window.monaco.MarkerSeverity;
    for (const [path, file] of state.files) {
      if (!file.model) continue;
      for (const e of installed) {
        const found = (problems.get(e.id + '|' + path.toLowerCase()) || []).filter((d) => d.line <= file.model.getLineCount());
        window.monaco.editor.setModelMarkers(file.model, 'extension:' + e.id, found.map((d) => ({ severity: { error: S.Error, warning: S.Warning, info: S.Info }[d.severity], message: d.message, source: e.name, startLineNumber: d.line, endLineNumber: d.line, startColumn: d.column || file.model.getLineFirstNonWhitespaceColumn(d.line) || 1, endColumn: d.endColumn || file.model.getLineMaxColumn(d.line) })));
      }
    }
  }

  function drawStatus() {
    $('ext-status').replaceChildren(...[...statuses].filter(([id, s]) => s.text && find(id) && find(id).enabled).map(([id, s]) => {
      const b = el(s.command ? 'button' : 'span', s.command ? 'status-btn' : '', s.text);
      b.title = s.tooltip || find(id).name;
      if (s.command) b.onclick = () => run(id, s.command);
      return b;
    }));
  }

  let shape = '';
  function onState(next) {
    installed = next;
    const now = JSON.stringify(installed.map((e) => [e.id, e.version, e.enabled, e.contributes]));
    if (now !== shape) {
      shape = now;
      applyContributions();
      const [id, viewId] = panel.split('|');
      if (viewId && !(find(id) && find(id).enabled)) show(state.projectRoot ? 'files' : 'extensions');
    }
    drawRail();
    drawPanel();
    drawStatus();
    if (!$('ext-detail').classList.contains('hidden')) drawDetail();
  }

  // Clears what a stopped extension left on screen.
  function onClear({ id }) {
    statuses.delete(id);
    for (const key of [...problems.keys()]) if (key.startsWith(id + '|')) problems.delete(key);
    for (const key of [...views.keys()]) if (key.startsWith(id + '|')) views.delete(key);
    drawMarkers();
    drawStatus();
    drawRail();
    if (panel.startsWith(id + '|')) { $('ext-view').replaceChildren(el('div', 'ext-note', 'This extension is not running.'), retry(() => drawView(panel))); }
  }

  let sent = '';
  function context() {
    const now = { root: state.projectRoot, mainFile: state.mainFile, activeFile: state.activePath };
    const key = JSON.stringify(now);
    if (key === sent) return;
    const opened = now.root && !(sent && JSON.parse(sent).root);
    sent = key;
    ext().event('context', now);
    if (opened && panel === 'extensions') show('files');
    drawMarkers();
    drawRail();
    const keys = values();
    for (const name of Object.keys(contextKeys)) if (name !== 'pdfOpen') contextKeys[name].set(keys[name]);
  }
  const contextKeys = {};

  function setup() {
    if (state.editorType === 'monaco') for (const name of ['projectOpen', 'resourceExt']) contextKeys[name] = state.editor.createContextKey(name, '');
    $('ext-query').oninput = debounce(drawPanel, 80);
    $('ext-detail').addEventListener('mousedown', (e) => { if (e.target === $('ext-detail')) $('ext-detail').classList.add('hidden'); });
    $('ext-detail').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); $('ext-detail').classList.add('hidden'); } });
    new MutationObserver(() => { drawRail(); const page = frame(); if (page && page.contentWindow) page.contentWindow.postMessage(theme(), '*'); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(drawRail).observe($('sidebar'), { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('message', (e) => {
      const page = frame();
      if (!page || e.source !== page.contentWindow || !e.data || e.data.pk !== 'message') return;
      const [id, view] = panel.split('|');
      ext().sendView({ id, view, data: e.data.data });
    });
    window.addEventListener('keydown', (e) => {
      if (e.repeat || document.querySelector('.overlay:not(.hidden)')) return;
      const key = pressed(e);
      if (key === 'ctrl+shift+x') { e.preventDefault(); e.stopPropagation(); toggle('extensions'); return; }
      if (!usableKey(key)) return;
      for (const x of active()) {
        const hit = x.contributes.keybindings.find((k) => normalKey(k.key) === key && matches(k.when));
        if (hit) { e.preventDefault(); e.stopPropagation(); run(x.id, hit.command); return; }
      }
    }, true);

    ext().on('ext:state', onState);
    ext().on('ext:clear', onClear);
    ext().on('ext:notice', ({ text }) => toast(text));
    ext().on('ext:log', ({ id, line }) => { if (detail.id === id) { detail.log.push(line); if (!$('ext-detail').classList.contains('hidden') && detail.tab === 'output') drawDetail(); } });
    ext().on('ext:status', ({ id, ...s }) => { statuses.set(id, s); drawStatus(); });
    ext().on('ext:diagnostics', ({ id, path, items }) => {
      if (path) problems.set(id + '|' + path.toLowerCase(), items); else for (const key of [...problems.keys()]) if (key.startsWith(id + '|')) problems.delete(key);
      drawMarkers();
    });
    ext().on('ext:view', ({ id, view, ...content }) => {
      const key = id + '|' + view;
      views.set(key, { ...views.get(key), ...content });
      if (content.badge !== undefined) drawRail();
      else if (panel === key) fillView(key, find(id).contributes.views.find((v) => v.id === view));
    });
    ext().on('ext:view-message', ({ id, view, data }) => { const page = frame(); if (page && panel === id + '|' + view) page.contentWindow.postMessage({ pk: 'message', data }, '*'); });
    ext().on('ext:ask', async ({ n, id, name, method, args }) => {
      try { ext().answer({ n, ok: true, value: await answers[method](args, name, id) }); } catch (error) { ext().answer({ n, ok: false, error: errorText(error) }); }
    });
    ext().list().then((list) => { onState(list); context(); if (list.some((e) => e.source === 'market')) loadMarket(false); }).catch((error) => console.warn('Extensions:', error));
  }

  const changedText = debounce((path) => ext().event('text', { path }), 500);
  return {
    setup, context, show, setPanel,
    saved: (path) => ext().event('save', { path }),
    typed: changedText,
    compiled: (result) => ext().event('compile', result),
    overlays: ['ext-detail'],
    commands: () => [{ label: 'Extensions', kbd: 'Ctrl+Shift+X', action: () => show('extensions') }].concat(active().flatMap((e) => [
      ...e.contributes.commands.filter((c) => matches(c.when)).map((c) => ({ label: e.name + ': ' + c.title, kbd: keyFor(e, c.id), action: () => run(e.id, c.id) })),
      ...e.contributes.views.map((v) => ({ label: 'Show ' + v.name, action: () => show(e.id + '|' + v.id) })),
      ...(e.contributes.settings.length ? [{ label: e.name + ': Settings', action: () => openDetail(e.id, 'settings') }] : []),
    ])),
    projectMenu: () => { const items = inMenu('project').map((m) => ({ label: m.label, kbd: keyFor(m.e, m.command), action: () => run(m.e.id, m.command) })); return items.length ? ['-', ...items] : []; },
    fileMenu: (path) => inMenu('file/context', path).map((m) => ({ label: m.label, action: () => run(m.e.id, m.command, ctx.relPath(path)) })),
    templates: () => active().flatMap((e) => e.contributes.templates.map((t, index) => ({ id: e.id + ':' + index, name: t.name, description: t.description || 'From ' + e.name, group: t.group || 'From extensions', folder: t.folder, create: (destination) => ext().template(e.id, index, destination) }))),
  };
};
