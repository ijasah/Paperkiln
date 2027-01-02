(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const TEXT_EXT = new Set(['tex', 'bib', 'sty', 'cls', 'bst', 'txt', 'md', 'csv', 'json', 'def', 'cfg', 'tikz', 'dtx', 'ins', 'ltx', 'latexmkrc']);
  const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'pdf', 'eps', 'svg']);
  const HIDDEN_SUFFIX = ['.aux', '.log', '.out', '.toc', '.fls', '.fdb_latexmk', '.bbl', '.blg', '.lof', '.lot', '.bcf', '.run.xml', '.synctex.gz', '.nav', '.snm', '.vrb', '.idx', '.ind', '.ilg', '.ptc', '.gnuplot', '.xdv'];
  const HEADINGS = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph'];

  const emptyIndex = () => ({ labels: new Set(), cites: new Map(), macros: new Set(), macroDefs: {}, labelAt: new Map(), citeAt: new Map(), texFiles: [], imageFiles: [] });

  const state = {
    projectRoot: null,
    mainFile: null,
    activePath: null,
    files: new Map(), // path -> { content, model, dirty }
    allFiles: [],
    index: emptyIndex(),
    expanded: new Set(),
    editor: null,
    editorType: null,
    compiler: localStorage.getItem('compiler') || 'pdflatex',
    isCompiling: false,
    pdfDoc: null,
    pdfPath: null,
    pdfRenderId: 0,
    pdfMode: 'fit-width',
    pdfScale: 1,
    zoom: 1,
    page: 1,
    pageEls: [],
    observer: null,
    previewOpen: true,
    view: localStorage.getItem('view') || 'pdf',
    sidebarOpen: true,
    agentOpen: false,
    agentBusy: false,
    agentHistory: [],
    agentLiveMessage: null,
    agentRunId: null,
    agentStream: '',
    agentModel: '',
    pdfLoadId: 0,
    treeId: 0,
    autoCompile: localStorage.getItem('autoCompile') === '1',
    autoCompileTimer: null,
    lastIssues: [],
    dark: localStorage.getItem('theme') ? localStorage.getItem('theme') === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches,
    draft: localStorage.getItem('draft') === '1',
    stopOnFirstError: localStorage.getItem('stopOnFirstError') === '1',
    statusTimer: null,
    platform: 'win32',
  };

  document.body.className = (state.dark ? 'theme-dark' : 'theme-light') + ' no-project';

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------
  function api() {
    if (!window.electronAPI) throw new Error('Electron API is unavailable. Restart the app.');
    return window.electronAPI;
  }

  const DEPENDENCY_PAGES = {
    win32: { latex: 'https://miktex.org/download', gnuplot: 'https://gnuplot.info/download.html' },
    darwin: { latex: 'https://www.tug.org/mactex/', gnuplot: 'https://gnuplot.info/download.html' },
    linux: { latex: 'https://www.tug.org/texlive/acquire-netinstall.html', gnuplot: 'https://gnuplot.info/download.html' },
  };

  async function checkDependencies(showSetup = true) {
    const [compilers, gnuplot] = await Promise.all([api().getCompilers(), api().findGnuplot()]);
    const availableCompilers = Object.entries(compilers || {}).filter(([, location]) => location).map(([name]) => name);
    const hasLatex = availableCompilers.length > 0;
    const hasGnuplot = Boolean(gnuplot);
    const latexStatus = $('dependency-latex-status');
    const gnuplotStatus = $('dependency-gnuplot-status');
    latexStatus.textContent = hasLatex ? 'Ready' : 'Missing';
    latexStatus.className = 'dependency-status ' + (hasLatex ? 'ready' : 'missing');
    gnuplotStatus.textContent = hasGnuplot ? 'Ready' : 'Not detected';
    gnuplotStatus.className = 'dependency-status ' + (hasGnuplot ? 'ready' : 'missing');
    $('dependency-latex-detail').textContent = hasLatex ? 'Detected: ' + availableCompilers.join(', ') : 'Install MiKTeX, TeX Live, or MacTeX to compile PDFs.';
    $('dependency-gnuplot-detail').textContent = hasGnuplot ? 'Detected on this system.' : 'Only needed for documents that use gnuplot plots.';
    $('btn-dependency-latex').classList.toggle('hidden', hasLatex);
    $('btn-dependency-gnuplot').classList.toggle('hidden', hasGnuplot);
    $('dependency-status-message').textContent = hasLatex ? (hasGnuplot ? 'Your local toolchain is ready.' : 'LaTeX is ready. You can install gnuplot later if a document requires it.') : 'Install LaTeX before compiling a PDF.';
    const missingRequired = !hasLatex;
    if (showSetup && missingRequired) $('dependency-overlay').classList.remove('hidden');
    return { hasLatex, hasGnuplot };
  }

  function openDependencyPage(kind) {
    const pages = DEPENDENCY_PAGES[state.platform] || DEPENDENCY_PAGES.linux;
    api().openExternal(pages[kind]);
  }

  async function installDependency(kind) {
    const button = $('btn-dependency-' + kind);
    button.disabled = true;
    button.textContent = 'Installing…';
    $('dependency-status-message').textContent = 'WinGet is installing the selected tool. Approve any Windows security prompt.';
    try {
      const result = await api().installDependency(kind);
      if (!result.success) throw new Error('WinGet could not install ' + result.packageId + '.\n' + result.output);
      $('dependency-status-message').textContent = 'Installation finished. Checking the toolchain…';
      await checkDependencies(true);
    } catch (error) {
      $('dependency-status-message').textContent = error.message || String(error);
    } finally {
      button.disabled = false;
      button.textContent = state.platform === 'win32' ? 'Install with WinGet' : 'Download';
    }
  }

  function baseName(p) { return String(p || '').split(/[\\/]/).pop(); }
  function extOf(p) { const n = baseName(p); return n.includes('.') ? n.split('.').pop().toLowerCase() : ''; }
  function norm(p) { return String(p || '').replace(/\\/g, '/'); }
  function relPath(p) { return norm(p).slice(norm(state.projectRoot).length).replace(/^\//, ''); }
  function escapeHtml(v) {
    return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  function icon(name, className) { return '<svg' + (className ? ' class="' + className + '"' : '') + ' aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }

  function errorText(error) {
    return String((error && error.message) || error || 'Unknown error').replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
  }

  // PDF.js rejects outstanding work when a render is superseded or a document is closed. That is expected.
  function isCancellation(error) {
    return !!error && (/^(AbortException|RenderingCancelledException)$/.test(error.name) || /Transport destroyed|Worker was destroyed|worker is being destroyed|^Canceled$/i.test(error.message || ''));
  }

  function showError(title, error) {
    if (isCancellation(error)) return;
    console.error(title + ': ' + errorText(error), error && error.stack);
    $('error-message').textContent = title;
    $('error-detail').textContent = errorText(error);
    $('error-stack').textContent = error ? (error.name || 'Error') + ': ' + errorText(error) + '\n' + (error.stack || '') : '';
    $('error-overlay').classList.remove('hidden');
    $('btn-error-dismiss').focus();
  }

  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function log(message, level = 'info') {
    const target = $('log-content');
    if (!target) return;
    const line = document.createElement('div');
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    line.className = 'log-' + level;
    line.textContent = '[' + time + '] ' + message;
    target.appendChild(line);
    $('log-scroll').scrollTop = $('log-scroll').scrollHeight;
  }

  // Compiler output can run to thousands of lines, so it is added as one node.
  function appendLog(text, level = 'info') {
    if (!text || !text.trim()) return;
    const block = document.createElement('div');
    block.className = 'log-' + level;
    block.textContent = text.trim();
    $('log-content').appendChild(block);
  }

  function setLogOpen(open) { $('log-panel').classList.toggle('open', open); }

  function updateAgentContext() {
    extensions.context();
    $('agent-context').textContent = !state.projectRoot ? 'Open a project to start' : state.activePath ? 'Using ' + relPath(state.activePath) : baseName(state.projectRoot);
  }

  // Escapes first, so only the tags emitted below can reach the DOM.
  function renderMarkdown(source) {
    const blocks = [];
    const text = escapeHtml(source).replace(/```[\w-]*\n?([\s\S]*?)(?:```|$)/g, (_, code) => {
      blocks.push('<pre><code>' + code.replace(/\n$/, '') + '</code></pre>');
      return '@@PF_BLOCK_' + (blocks.length - 1) + '@@';
    });
    const inline = (s) => s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    const out = [];
    let list = null;
    const closeList = () => { if (list) { out.push('</' + list + '>'); list = null; } };
    for (const raw of text.split('\n')) {
      const bullet = raw.match(/^\s*[-*]\s+(.*)/);
      const numbered = raw.match(/^\s*\d+[.)]\s+(.*)/);
      if (bullet || numbered) {
        const tag = bullet ? 'ul' : 'ol';
        if (list !== tag) { closeList(); out.push('<' + tag + '>'); list = tag; }
        out.push('<li>' + inline((bullet || numbered)[1]) + '</li>');
        continue;
      }
      closeList();
      const heading = raw.match(/^#{1,4}\s+(.*)/);
      const quote = raw.match(/^&gt;\s?(.*)/);
      if (/^@@PF_BLOCK_\d+@@$/.test(raw.trim())) out.push(raw.trim());
      else if (heading) out.push('<div class="md-h">' + inline(heading[1]) + '</div>');
      else if (quote) out.push('<div class="md-quote">' + inline(quote[1]) + '</div>');
      else if (raw.trim()) out.push('<p>' + inline(raw) + '</p>');
    }
    closeList();
    return out.join('').replace(/@@PF_BLOCK_(\d+)@@/g, (_, i) => blocks[Number(i)]);
  }

  function setBubble(bubble, text) {
    bubble.dataset.raw = String(text || '');
    if (bubble.classList.contains('md')) bubble.innerHTML = renderMarkdown(bubble.dataset.raw);
    else bubble.textContent = bubble.dataset.raw;
  }

  function scrollAgent(force) {
    const box = $('agent-messages');
    if (force || box.scrollHeight - box.scrollTop - box.clientHeight < 90) box.scrollTop = box.scrollHeight;
  }

  function addAgentMessage(role, content, run) {
    const target = $('agent-messages');
    if (!target) return null;
    const message = document.createElement('div');
    message.className = 'agent-message ' + role;
    const bubble = document.createElement('div');
    bubble.className = 'agent-bubble' + (role === 'assistant' ? ' md' : '');
    setBubble(bubble, content);
    message.append(bubble);
    const runView = run ? buildAgentRun(run, run.status || 'Complete') : null;
    if (runView) message.appendChild(runView);
    if (role === 'assistant') {
      const tools = document.createElement('div');
      tools.className = 'agent-message-tools';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copy';
      copy.onclick = () => navigator.clipboard.writeText(bubble.dataset.raw || '').then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); });
      const model = document.createElement('span');
      model.className = 'agent-message-model';
      tools.append(copy, model);
      message.appendChild(tools);
    }
    target.appendChild(message);
    scrollAgent(true);
    return message;
  }

  function setAgentStatus(text, busy) {
    $('agent-status').textContent = text;
    $('btn-agent-send').classList.toggle('hidden', !!busy);
    $('btn-agent-stop').classList.toggle('hidden', !busy);
    $('btn-agent-new').disabled = !!busy;
  }

  function resetAgentChat() {
    if (state.agentBusy) return;
    state.agentHistory = [];
    $('agent-messages').replaceChildren();
    setAgentStatus('Ready', false);
  }

  const ACTION_ICONS = { write: '~', compile: '\u25B6', tool: '\u203A', 'result-ok': '\u2713', 'result-error': '\u2715' };

  function buildActionRow(item) {
    const row = document.createElement('div');
    row.className = 'agent-action ' + (item.type || 'tool');
    const icon = document.createElement('span');
    icon.className = 'agent-action-icon';
    icon.textContent = ACTION_ICONS[item.type] || ACTION_ICONS.tool;
    const main = document.createElement('span');
    main.className = 'agent-action-main';
    const label = document.createElement('span');
    label.className = 'agent-action-label';
    label.textContent = item.label || 'Agent action';
    const detail = document.createElement('span');
    detail.className = 'agent-action-detail';
    detail.textContent = item.detail || '';
    main.append(label, detail);
    row.append(icon, main);
    return row;
  }

  function startAgentLiveReply() {
    const message = addAgentMessage('assistant', '', { activities: [], changes: [], status: 'Working\u2026' });
    message.classList.add('live');
    if (!message.querySelector('.agent-run')) {
      const reasoning = document.createElement('div');
      reasoning.className = 'agent-reasoning hidden';
      reasoning.innerHTML = '<div class="agent-reasoning-label">Reasoning</div><div class="agent-reasoning-text"></div>';
      const run = document.createElement('div');
      run.className = 'agent-run';
      run.innerHTML = '<div class="agent-run-head"><span>Activity</span><span>Working\u2026</span></div><div class="agent-activity"></div>';
      message.querySelector('.agent-bubble').after(reasoning, run);
    }
    state.agentLiveMessage = message;
    state.agentStream = '';
    state.agentReasoningStream = '';
    return message;
  }

  let streamFrame = 0;
  function scheduleStreamRender() {
    if (streamFrame) return;
    streamFrame = requestAnimationFrame(() => {
      streamFrame = 0;
      const bubble = state.agentLiveMessage?.querySelector('.agent-bubble');
      if (bubble) { setBubble(bubble, state.agentStream); scrollAgent(false); }
      const reasoningText = state.agentLiveMessage?.querySelector('.agent-reasoning-text');
      if (reasoningText) { reasoningText.textContent = state.agentReasoningStream; reasoningText.scrollTop = reasoningText.scrollHeight; }
    });
  }

  function updateAgentLive(event) {
    const message = state.agentLiveMessage;
    const run = message?.querySelector('.agent-run');
    if (!run) return;
    const head = run.querySelector('.agent-run-head span:last-child');
    if (event.type === 'turn') {
      state.agentStream = '';
      state.agentReasoningStream = '';
      setBubble(message.querySelector('.agent-bubble'), '');
      message.querySelector('.agent-reasoning')?.classList.add('hidden');
      return;
    }
    if (event.type === 'status') { head.textContent = (event.label || 'Working') + '\u2026'; return; }
    if (event.type === 'delta') {
      if (event.kind === 'reasoning') {
        state.agentReasoningStream += event.text;
        message.querySelector('.agent-reasoning')?.classList.remove('hidden');
      } else {
        state.agentStream += event.text;
      }
      scheduleStreamRender();
      return;
    }
    run.querySelector('.agent-activity').appendChild(buildActionRow(event));
    head.textContent = event.type === 'compile' ? 'Building\u2026' : 'Working\u2026';
    scrollAgent(false);
  }

  function updateAgentLiveStatus(status) {
    const head = state.agentLiveMessage?.querySelector('.agent-run-head span:last-child');
    if (head) head.textContent = status;
  }

  function finishAgentLive(content, response, status = 'Complete') {
    const message = state.agentLiveMessage;
    if (!message) { addAgentMessage('assistant', content, { ...response, status }); return; }
    cancelAnimationFrame(streamFrame);
    streamFrame = 0;
    setBubble(message.querySelector('.agent-bubble'), content);
    message.querySelector('.agent-reasoning')?.remove(); // replaced below by a collapsed, persisted copy
    const oldRun = message.querySelector('.agent-run');
    const runView = buildAgentRun({ ...response, status }, status);
    if (runView) oldRun.replaceWith(runView); else oldRun.remove();
    message.classList.remove('live');
    if (response.model) message.querySelector('.agent-message-model').textContent = modelLabel(response.model);
    state.agentLiveMessage = null;
    scrollAgent(true);
  }

  async function reloadChangedFiles(relatives) {
    for (const relative of relatives) {
      const filePath = await api().pathJoin(state.projectRoot, relative);
      const file = state.files.get(filePath);
      if (file) { if (file.model) file.model.dispose(); state.files.delete(filePath); }
    }
    await renderTree();
    await buildIndex();
    if (state.activePath && relatives.includes(relPath(state.activePath))) {
      if (await api().exists(state.activePath)) await openFile(state.activePath);
      else forgetPath(state.activePath);
    }
  }

  async function revertAgentChange(change) {
    const target = await api().pathJoin(state.projectRoot, change.path);
    if (change.action === 'created') await api().deletePath(target);
    else await api().writeFile({ filePath: target, content: change.before });
    await reloadChangedFiles([change.path]);
    log('Reverted ' + change.path, 'success');
  }

  function buildChangeCard(change) {
    const details = document.createElement('details');
    details.className = 'agent-change ' + change.action;
    const summary = document.createElement('summary');
    const name = document.createElement('span');
    name.className = 'agent-change-name';
    name.textContent = change.path;
    const stat = document.createElement('span');
    stat.className = 'agent-change-stat';
    stat.innerHTML = '<b class="diff-add">+' + change.added + '</b> <b class="diff-remove">\u2212' + change.removed + '</b>';
    summary.append(name, stat);
    const body = document.createElement('div');
    body.className = 'agent-change-diff';
    (change.lines || []).forEach((entry) => {
      const line = document.createElement('div');
      line.className = 'diff-line ' + (entry.t === '+' ? 'diff-add' : (entry.t === '-' ? 'diff-remove' : 'diff-context'));
      line.textContent = entry.t + ' ' + entry.s;
      body.appendChild(line);
    });
    if (change.truncated) { const more = document.createElement('div'); more.className = 'diff-line diff-context'; more.textContent = '\u2026 diff truncated'; body.appendChild(more); }
    const actions = document.createElement('div');
    actions.className = 'agent-change-actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Open';
    open.onclick = async () => { const p = await api().pathJoin(state.projectRoot, change.path); if (await api().exists(p)) openFile(p, change.startLine); };
    actions.appendChild(open);
    if (change.revertable) {
      const revert = document.createElement('button');
      revert.type = 'button';
      revert.textContent = 'Revert';
      revert.onclick = async () => {
        revert.disabled = true;
        try { await revertAgentChange(change); revert.textContent = 'Reverted'; open.disabled = change.action === 'created'; }
        catch (error) { revert.disabled = false; showError('Revert failed', error); }
      };
      actions.appendChild(revert);
    }
    details.append(summary, body, actions);
    return details;
  }

  function buildAgentRun(response, status = 'Complete') {
    const activities = response.activities || [];
    const changes = response.changes || [];
    if (!activities.length && !changes.length && !response.reasoning) return null;
    const view = document.createDocumentFragment();
    if (response.reasoning) {
      const reasoning = document.createElement('details');
      reasoning.className = 'agent-reasoning-done';
      reasoning.innerHTML = '<summary>Reasoning</summary><div class="agent-reasoning-text"></div>';
      reasoning.querySelector('.agent-reasoning-text').textContent = response.reasoning;
      view.append(reasoning);
    }
    if (activities.length) {
      const run = document.createElement('details');
      run.className = 'agent-run';
      run.innerHTML = '<summary class="agent-run-head"><span>' + activities.length + ' action' + (activities.length === 1 ? '' : 's') + '</span><span>' + escapeHtml(status) + '</span></summary>';
      const activity = document.createElement('div');
      activity.className = 'agent-activity';
      activities.forEach((item) => activity.appendChild(buildActionRow(item)));
      run.append(activity);
      view.append(run);
    }
    if (changes.length) {
      const box = document.createElement('div');
      box.className = 'agent-changes';
      const title = document.createElement('div');
      title.className = 'agent-changes-title';
      title.textContent = changes.length + ' file' + (changes.length === 1 ? '' : 's') + ' changed';
      box.appendChild(title);
      changes.forEach((change) => box.appendChild(buildChangeCard(change)));
      view.append(box);
    }
    return view;
  }

  // ---------------------------------------------------------------------------
  // Agent provider and model picker
  // ---------------------------------------------------------------------------
  const PROVIDERS = [
    ['OpenAI', 'https://api.openai.com/v1'],
    ['Anthropic', 'https://api.anthropic.com/v1'],
    ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['OpenRouter', 'https://openrouter.ai/api/v1'],
    ['Groq', 'https://api.groq.com/openai/v1'],
    ['Ollama (this computer)', 'http://localhost:11434/v1'],
    ['LM Studio (this computer)', 'http://localhost:1234/v1'],
  ];
  const picker = { models: [], error: '', filter: 'all', cursor: 0, rows: [], loading: false, loadId: 0, baseUrl: '' };

  function recentModels() { try { return JSON.parse(localStorage.getItem('recentModels:' + picker.baseUrl)) || []; } catch (_) { return []; } }

  function modelLabel(id) {
    const known = picker.models.find((m) => m.id === id);
    const name = known ? known.name : String(id || '').split('/').pop();
    return name.replace(/^[^:]{2,24}: /, '').replace(/ \(free\)$/i, '');
  }

  function setAgentModel(id) {
    state.agentModel = id;
    $('model-label').textContent = id ? modelLabel(id) : 'Choose model';
    $('btn-model').title = id ? 'Model: ' + id : 'Choose model';
  }

  async function loadModels(refresh) {
    const loadId = ++picker.loadId;
    picker.loading = true;
    renderModels();
    let result;
    try { result = await api().agentListModels({ refresh }); }
    catch (error) { result = { models: [], error: errorText(error) }; }
    if (loadId !== picker.loadId) return;
    picker.loading = false;
    picker.models = result.models;
    picker.error = result.error || '';
    picker.baseUrl = result.baseUrl || picker.baseUrl;
    if (result.current) setAgentModel(result.current);
    renderModels();
  }

  function contextLabel(tokens) {
    if (!tokens) return '';
    return tokens >= 1e6 ? +(tokens / 1e6).toFixed(1) + 'M context' : Math.round(tokens / 1000) + 'K context';
  }

  function renderModels() {
    const list = $('model-list');
    if ($('model-picker').classList.contains('hidden')) return;
    const typed = $('model-search').value.trim();
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    const recent = recentModels();
    let models = picker.models;
    if (picker.filter === 'free') models = models.filter((m) => m.free);
    if (picker.filter === 'recent') models = recent.map((id) => picker.models.find((m) => m.id === id) || { id, name: id, vendor: '' });
    models = models.filter((m) => words.every((w) => (m.id + ' ' + m.name).toLowerCase().includes(w)));
    $('model-filters').querySelector('[data-filter="free"]').classList.toggle('hidden', !picker.models.some((m) => m.free));
    $('model-filters').querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('active', b.dataset.filter === picker.filter));
    $('model-count').textContent = picker.loading ? 'Loading\u2026' : picker.models.length ? models.length + (models.length === 1 ? ' model' : ' models') : '';
    picker.rows = [];
    const fragment = document.createDocumentFragment();
    const note = (text, action, run) => {
      const el = document.createElement('div');
      el.className = 'picker-note';
      el.textContent = text;
      if (action) {
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'btn-secondary compact', textContent: action });
        button.onclick = run;
        el.append(document.createElement('br'), button);
      }
      fragment.appendChild(el);
    };
    const row = (m) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'model-item';
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', String(m.id === state.agentModel));
      el.innerHTML = '<span class="model-item-main"><strong>' + escapeHtml(m.name.replace(/ \(free\)$/i, '').replace(/^[^:]{2,24}: /, '')) + '</strong><small>' +
        escapeHtml([m.id, contextLabel(m.context)].filter(Boolean).join(' \u00b7 ')) + '</small></span>' + (m.free ? '<span class="free">Free</span>' : '') + (m.id === state.agentModel ? icon('check') : '');
      el.title = m.id;
      el.onclick = () => chooseModel(m.id);
      picker.rows.push(el);
      fragment.appendChild(el);
    };
    if (picker.loading && !picker.models.length) note('Loading models from your provider\u2026');
    else if (picker.error) note(picker.error, 'Provider settings', () => { closeModelPicker(); openAgentSettings(); });
    let vendor = null;
    for (const m of models) {
      if (picker.filter !== 'recent' && m.vendor && m.vendor !== vendor) {
        vendor = m.vendor;
        fragment.appendChild(Object.assign(document.createElement('div'), { className: 'model-group', textContent: vendor }));
      }
      row(m);
    }
    if (!models.length && !picker.loading && !picker.error) note(picker.filter === 'recent' && !typed ? 'Models you use will appear here.' : 'No models match.');
    if (typed && !models.length && !picker.loading) note('Use the exact model ID you typed.', 'Use \u201c' + typed + '\u201d', () => chooseModel(typed));
    list.replaceChildren(fragment);
    const selected = picker.rows.findIndex((el) => el.getAttribute('aria-selected') === 'true');
    moveModelCursor(typed || selected < 0 ? 0 : selected, true);
  }

  function moveModelCursor(index, center) {
    if (!picker.rows.length) return;
    picker.cursor = Math.max(0, Math.min(picker.rows.length - 1, index));
    picker.rows.forEach((el, i) => el.classList.toggle('cursor', i === picker.cursor));
    picker.rows[picker.cursor].scrollIntoView({ block: center && picker.cursor > 0 ? 'center' : 'nearest' });
  }

  async function chooseModel(id) {
    closeModelPicker();
    try {
      await api().agentSetModel(id);
      setAgentModel(id);
      localStorage.setItem('recentModels:' + picker.baseUrl, JSON.stringify([id, ...recentModels().filter((m) => m !== id)].slice(0, 8)));
      $('agent-input').focus();
    } catch (error) { showError('Could not change the model', error); }
  }

  function openModelPicker() {
    const box = $('model-picker');
    const anchor = $('btn-model').getBoundingClientRect();
    box.classList.remove('hidden');
    box.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - box.offsetWidth - 12)) + 'px';
    box.style.bottom = window.innerHeight - anchor.top + 6 + 'px';
    $('btn-model').setAttribute('aria-expanded', 'true');
    $('model-search').value = '';
    renderModels();
    $('model-search').focus();
    if (!picker.loading) loadModels(false);
  }

  function closeModelPicker() {
    $('model-picker').classList.add('hidden');
    $('btn-model').setAttribute('aria-expanded', 'false');
  }

  let settingsConfig = null;
  function syncProviderFields() {
    const url = $('agent-base-url').value.trim().replace(/\/+$/, '');
    const match = PROVIDERS.find(([, base]) => base === url);
    $('agent-provider').value = match ? match[1] : 'custom';
    let origin = '';
    let local = false;
    try { const u = new URL(url); origin = u.origin; local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname); } catch (_) { /* still typing */ }
    const stored = settingsConfig.storedOrigins.includes(origin);
    $('agent-api-key').placeholder = stored ? 'Saved. Leave blank to keep it.' : local ? 'Not needed for local models' : 'Paste your key';
    $('agent-key-state').textContent = stored ? 'A key is saved for this provider.' : local ? 'Runs on this computer.' : settingsConfig.source === 'environment' ? 'Using the key from your environment.' : 'No key saved for this provider.';
    $('btn-agent-clear-key').classList.toggle('hidden', !stored);
  }

  async function openAgentSettings() {
    settingsConfig = await api().agentGetConfig();
    if (!$('agent-provider').options.length) {
      for (const [name, url] of [...PROVIDERS, ['Other', 'custom']]) $('agent-provider').add(new Option(name, url));
    }
    $('agent-api-key').value = '';
    $('agent-base-url').value = settingsConfig.baseUrl;
    $('agent-settings-status').textContent = '';
    syncProviderFields();
    $('agent-settings-overlay').classList.remove('hidden');
    $(settingsConfig.configured ? 'agent-provider' : 'agent-api-key').focus();
  }

  async function localAgentPrompt(prompt) {
    const normalized = prompt.trim().toLowerCase();
    if (/^(compile|recompile|build)( the current project| this project| the pdf)?[.!]?$/i.test(prompt.trim())) {
      const result = await compile();
      const success = result && result.success;
      return {
        content: success ? 'I compiled the current project and updated the PDF preview.' : 'The build failed. I displayed the compiler errors in the build log.',
        activities: [{ type: 'compile', label: 'Compile project', detail: 'Local Paperkiln action' }, { type: success ? 'result-ok' : 'result-error', label: success ? 'Build succeeded' : 'Build failed', detail: success ? 'PDF updated' : ((result && result.firstError && result.firstError.message) || 'See the build log for details') }],
        changes: [],
        lastCompile: result,
        build: result ? { success: result.success, cancelled: result.cancelled } : null,
      };
    }
    if (normalized.includes('inspect this project') || normalized.includes('what the main document is')) {
      const files = state.allFiles.slice(0, 20).map((file) => file.rel).join('\n');
      return { content: 'Main document: ' + (state.mainFile || 'not detected') + '\n\nProject files:\n' + (files || 'No indexed files yet.'), activities: [{ type: 'tool', label: 'Inspect project', detail: 'Local Paperkiln action' }], changes: [] };
    }
    return false;
  }

  async function submitAgentPrompt(prompt) {
    const text = String(prompt || '').trim();
    if (!text || state.agentBusy) return;
    addAgentMessage('user', text);
    state.agentHistory.push({ role: 'user', content: text });
    $('agent-input').value = '';
    $('agent-input').style.height = '';
    state.agentBusy = true;
    state.agentRunId = 'agent-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    startAgentLiveReply();
    setAgentStatus(state.projectRoot ? 'Working\u2026' : 'Choose a project\u2026', true);
    try {
      if (!state.projectRoot) {
        await openProject();
        if (!state.projectRoot) {
          state.agentHistory.pop();
          finishAgentLive('Choose a project folder to continue, or close the picker to cancel.', { activities: [], changes: [] }, 'Cancelled');
          setAgentStatus('Ready', false);
          return;
        }
      }
      await saveAll(true);
      const localResponse = await localAgentPrompt(text);
      if (localResponse) {
        finishAgentLive(localResponse.content, localResponse);
        state.agentHistory.push({ role: 'assistant', content: localResponse.content });
        setAgentStatus('Ready', false);
        return;
      }
      const response = await api().agentChat({
        projectRoot: state.projectRoot,
        mainFile: state.mainFile,
        activeFile: state.activePath ? relPath(state.activePath) : null,
        compiler: state.compiler,
        issues: state.lastIssues,
        runId: state.agentRunId,
        model: state.agentModel,
        messages: state.agentHistory,
      });
      if (response.changed && response.changed.length) await reloadChangedFiles(response.changed);
      let status = 'Complete';
      if (response.cancelled) status = 'Stopped';
      else if (response.lastCompile && !response.lastCompile.cancelled) {
        updateAgentLiveStatus('Updating preview\u2026');
        clearLog();
        await presentCompileResult(response.lastCompile);
        status = response.build && response.build.success ? 'Complete \u00b7 PDF updated' : 'Build has errors';
      }
      finishAgentLive(response.content || 'Done.', response, status);
      if (!response.cancelled) state.agentHistory.push({ role: 'assistant', content: response.content || 'Done.' });
      setAgentStatus(response.cancelled ? 'Stopped' : 'Ready', false);
    } catch (error) {
      const message = errorText(error);
      state.agentHistory.pop(); // a failed turn has no reply, so it must not be resent
      const needsConfiguration = /API key|Base URL|Secure storage|unauthorized|No auth credentials/i.test(message);
      const hasNoCredits = /insufficient credits|purchase more|billing|quota/i.test(message);
      let guidance = '';
      if (needsConfiguration) guidance = '\n\nOpen **Provider settings** at the top of this panel to add a key.';
      else if (hasNoCredits) guidance = '\n\nThe provider rejected the request because this account has no usable credits. Add credits, or pick a model marked **Free** in the model menu below.';
      const label = needsConfiguration ? 'Needs configuration' : (hasNoCredits ? 'Provider credits required' : 'Provider error');
      finishAgentLive(message + guidance, { activities: [], changes: [] }, label);
      setAgentStatus(label, false);
    } finally {
      state.agentBusy = false;
      state.agentRunId = null;
      setAgentStatus($('agent-status').textContent, false);
    }
  }

  function showLogTab(tab) {
    const issues = tab === 'issues';
    $('tab-issues').classList.toggle('active', issues);
    $('tab-raw').classList.toggle('active', !issues);
    $('issues-content').classList.toggle('hidden', !issues);
    $('log-content').classList.toggle('hidden', issues);
    setLogOpen(true);
  }

  function setLogSummary(kind, text) {
    $('log-dot').className = 'log-dot ' + kind;
    $('log-summary-text').textContent = text;
  }

  function clearLog() {
    $('log-content').innerHTML = '';
    $('issues-content').innerHTML = '<div class="log-empty">No issues. Recompile to check your document.</div>';
    $('error-badge').classList.add('hidden');
    $('warning-badge').classList.add('hidden');
    $('btn-fix-with-agent').classList.add('hidden');
    setLogSummary('', 'Build log');
  }

  function setSplash(pct, text) {
    $('splash-bar').style.width = pct + '%';
    $('splash-status').textContent = text;
  }

  function finishSplash() {
    setSplash(100, 'Ready');
    const s = $('splash');
    if (!s) return;
    s.classList.add('fade-out');
    setTimeout(() => s.remove(), 220);
  }

  // ---------------------------------------------------------------------------
  // LaTeX language (tokenizer + context-aware completion)
  // ---------------------------------------------------------------------------
  const COMMANDS = [
    ['documentclass', '\\documentclass{$1}'], ['usepackage', '\\usepackage{$1}'], ['begin', '\\begin{$1}\n\t$0\n\\end{$1}'], ['end', '\\end{$1}'],
    ['part', '\\part{$1}'], ['chapter', '\\chapter{$1}'], ['section', '\\section{$1}'], ['subsection', '\\subsection{$1}'], ['subsubsection', '\\subsubsection{$1}'],
    ['paragraph', '\\paragraph{$1}'], ['textbf', '\\textbf{$1}'], ['textit', '\\textit{$1}'], ['texttt', '\\texttt{$1}'], ['textsc', '\\textsc{$1}'], ['underline', '\\underline{$1}'],
    ['emph', '\\emph{$1}'], ['text', '\\text{$1}'], ['label', '\\label{$1}'], ['ref', '\\ref{$1}'], ['eqref', '\\eqref{$1}'], ['autoref', '\\autoref{$1}'], ['pageref', '\\pageref{$1}'],
    ['cite', '\\cite{$1}'], ['citep', '\\citep{$1}'], ['citet', '\\citet{$1}'], ['footnote', '\\footnote{$1}'], ['caption', '\\caption{$1}'], ['centering', '\\centering'],
    ['includegraphics', '\\includegraphics[width=${1:\\linewidth}]{$2}'], ['input', '\\input{$1}'], ['include', '\\include{$1}'], ['url', '\\url{$1}'], ['href', '\\href{$1}{$2}'],
    ['frac', '\\frac{$1}{$2}'], ['sqrt', '\\sqrt{$1}'], ['sum', '\\sum_{$1}^{$2}'], ['int', '\\int_{$1}^{$2}'], ['prod', '\\prod_{$1}^{$2}'], ['lim', '\\lim_{$1 \\to $2}'],
    ['mathbb', '\\mathbb{$1}'], ['mathcal', '\\mathcal{$1}'], ['mathbf', '\\mathbf{$1}'], ['mathrm', '\\mathrm{$1}'], ['left', '\\left$1'], ['right', '\\right$1'],
    ['alpha', '\\alpha'], ['beta', '\\beta'], ['gamma', '\\gamma'], ['delta', '\\delta'], ['epsilon', '\\epsilon'], ['theta', '\\theta'], ['lambda', '\\lambda'], ['mu', '\\mu'],
    ['pi', '\\pi'], ['sigma', '\\sigma'], ['phi', '\\phi'], ['omega', '\\omega'], ['infty', '\\infty'], ['cdot', '\\cdot'], ['times', '\\times'], ['leq', '\\leq'], ['geq', '\\geq'], ['neq', '\\neq'],
    ['item', '\\item $0'], ['hline', '\\hline'], ['newcommand', '\\newcommand{\\$1}[${2:0}]{$3}'], ['newpage', '\\newpage'], ['tableofcontents', '\\tableofcontents'],
    ['bibliography', '\\bibliography{$1}'], ['bibliographystyle', '\\bibliographystyle{$1}'], ['printbibliography', '\\printbibliography'], ['maketitle', '\\maketitle'],
    ['title', '\\title{$1}'], ['author', '\\author{$1}'], ['date', '\\date{$1}'], ['vspace', '\\vspace{$1}'], ['hspace', '\\hspace{$1}'], ['textcolor', '\\textcolor{$1}{$2}'],
  ];
  const ENVIRONMENTS = ['document', 'abstract', 'itemize', 'enumerate', 'description', 'figure', 'figure*', 'table', 'table*', 'tabular', 'equation', 'equation*', 'align', 'align*',
    'gather', 'multline', 'cases', 'matrix', 'pmatrix', 'bmatrix', 'center', 'flushleft', 'flushright', 'verbatim', 'minipage', 'tikzpicture', 'axis', 'theorem', 'lemma', 'proof',
    'definition', 'example', 'remark', 'quote', 'lstlisting', 'thebibliography', 'tcolorbox', 'frame'];
  const PACKAGES = ['amsmath', 'amssymb', 'amsthm', 'graphicx', 'geometry', 'hyperref', 'xcolor', 'booktabs', 'longtable', 'float', 'caption', 'subcaption', 'tikz', 'pgfplots',
    'listings', 'minted', 'biblatex', 'natbib', 'csquotes', 'babel', 'fontenc', 'inputenc', 'microtype', 'enumitem', 'fancyhdr', 'setspace', 'multirow', 'array', 'tcolorbox',
    'algorithm', 'algpseudocode', 'siunitx', 'mathtools', 'cleveref', 'authblk', 'titlesec', 'tocloft', 'lipsum', 'fancyvrb', 'verbatim', 'mathptmx', 'avant', 'tfrupee'];
  const CLASSES = ['article', 'report', 'book', 'beamer', 'memoir', 'letter', 'amsart', 'amsbook', 'scrartcl', 'scrbook', 'IEEEtran', 'revtex4-2', 'standalone'];

  function setupLatexLanguage(monaco) {
    monaco.languages.register({ id: 'latex', extensions: ['.tex', '.cls', '.sty', '.bib', '.bst'] });
    monaco.languages.setLanguageConfiguration('latex', {
      comments: { lineComment: '%' },
      brackets: [['{', '}'], ['[', ']'], ['(', ')']],
      autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$', notIn: ['comment'] }],
      surroundingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$' }],
    });

    monaco.languages.setMonarchTokensProvider('latex', {
      tokenizer: {
        root: [
          [/%.*$/, 'comment'],
          [/(\\(?:begin|end))(\{)([^}]*)(\})/, ['keyword.control', 'delimiter.curly', 'type', 'delimiter.curly']],
          [/\\[\[(]/, { token: 'string.math', next: '@mathBracket' }],
          [/\$\$/, { token: 'string.math', next: '@mathDisplay' }],
          [/\$/, { token: 'string.math', next: '@mathInline' }],
          [/\\[a-zA-Z@]+\*?/, 'keyword'],
          [/\\[^a-zA-Z]/, 'keyword.escape'],
          [/[{}]/, 'delimiter.curly'],
          [/[\[\]]/, 'delimiter.square'],
        ],
        mathInline: [[/\\\$/, 'string.math'], [/%.*$/, 'comment'], [/\$/, { token: 'string.math', next: '@pop' }], [/\\[a-zA-Z@]+/, 'variable.math'], [/./, 'string.math']],
        mathDisplay: [[/\\\$/, 'string.math'], [/%.*$/, 'comment'], [/\$\$/, { token: 'string.math', next: '@pop' }], [/\\[a-zA-Z@]+/, 'variable.math'], [/./, 'string.math']],
        mathBracket: [[/%.*$/, 'comment'], [/\\[\])]/, { token: 'string.math', next: '@pop' }], [/\\[a-zA-Z@]+/, 'variable.math'], [/./, 'string.math']],
      },
    });

    const K = monaco.languages.CompletionItemKind;
    const SNIPPET = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

    monaco.languages.registerCompletionItemProvider('latex', {
      triggerCharacters: ['\\', '{', ',', '/'],
      provideCompletionItems(model, position) {
        const lineNo = position.lineNumber;
        const before = model.getLineContent(lineNo).slice(0, position.column - 1);
        const after = model.getLineContent(lineNo).slice(position.column - 1);
        const mk = (len) => ({ startLineNumber: lineNo, endLineNumber: lineNo, startColumn: position.column - len, endColumn: position.column });
        const plain = (items, kind, detail, len) => ({ suggestions: items.map((label) => ({ label, kind, detail, insertText: label, range: mk(len) })) });
        let m;

        if ((m = before.match(/\\(begin|end)\{([^}]*)$/))) {
          const closed = after.startsWith('}');
          const isBegin = m[1] === 'begin';
          return {
            suggestions: ENVIRONMENTS.map((env) => ({
              label: env, kind: K.Struct, detail: 'Environment',
              insertText: isBegin && !closed ? env + '}\n\t$0\n\\end{' + env + '}' : env,
              insertTextRules: SNIPPET, range: mk(m[2].length),
            })),
          };
        }
        if ((m = before.match(/\\usepackage(?:\[[^\]]*\])?\{(?:[^}]*,)?([^},]*)$/))) return plain(PACKAGES, K.Module, 'Package', m[1].length);
        if ((m = before.match(/\\documentclass(?:\[[^\]]*\])?\{([^}]*)$/))) return plain(CLASSES, K.Module, 'Document class', m[1].length);
        if ((m = before.match(/\\(?:eqref|ref|autoref|cref|Cref|pageref|nameref|vref)\*?\{(?:[^}]*,)?([^},]*)$/))) return plain([...state.index.labels], K.Reference, 'Label', m[1].length);
        if ((m = before.match(/\\(?:cite|citep|citet|parencite|textcite|autocite|footcite|nocite)[a-zA-Z]*\*?(?:\[[^\]]*\]){0,2}\{(?:[^}]*,)?([^},]*)$/))) {
          return { suggestions: [...state.index.cites].map(([key, detail]) => ({ label: key, kind: K.Reference, detail, insertText: key, range: mk(m[1].length) })) };
        }
        if ((m = before.match(/\\(?:input|include)\{([^}]*)$/))) return plain(state.index.texFiles, K.File, 'TeX file', m[1].length);
        if ((m = before.match(/\\includegraphics(?:\[[^\]]*\])?\{([^}]*)$/))) return plain(state.index.imageFiles, K.File, 'Image', m[1].length);

        if ((m = before.match(/\\[a-zA-Z@]*$/))) {
          const range = mk(m[0].length);
          const builtin = COMMANDS.map(([name, snippet]) => ({ label: '\\' + name, kind: K.Function, detail: 'Command', insertText: snippet, insertTextRules: SNIPPET, range }));
          const custom = [...state.index.macros].map((name) => ({ label: '\\' + name, kind: K.Function, detail: 'Project macro', insertText: '\\' + name, range }));
          return { suggestions: builtin.concat(custom) };
        }
        return { suggestions: [] };
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Editor
  // ---------------------------------------------------------------------------
  function fileUrl(relative) {
    return new URL(relative, window.location.href).href;
  }

  function defineThemes(monaco) {
    const rules = (c) => [
      { token: 'comment', foreground: c.comment },
      { token: 'keyword', foreground: c.command }, { token: 'keyword.escape', foreground: c.command },
      { token: 'keyword.control', foreground: c.control }, { token: 'type', foreground: c.env },
      { token: 'string.math', foreground: c.math }, { token: 'variable.math', foreground: c.mathCommand },
      { token: 'delimiter.curly', foreground: c.brace }, { token: 'delimiter.square', foreground: c.brace },
    ];
    const define = (name, base, c) => monaco.editor.defineTheme(name, {
      base, inherit: true, rules: rules(c),
      colors: {
        'editor.background': c.bg, 'editor.foreground': c.fg, 'editorGutter.background': c.bg,
        'editorLineNumber.foreground': c.gutter, 'editorLineNumber.activeForeground': c.fg,
        'editor.lineHighlightBackground': c.line, 'editor.lineHighlightBorder': '#00000000', 'editorCursor.foreground': c.accent,
        'editor.selectionBackground': c.selection, 'editor.inactiveSelectionBackground': c.line,
        'editorWidget.background': c.widget, 'editorWidget.border': c.border, 'editorSuggestWidget.background': c.widget, 'editorSuggestWidget.border': c.border,
        'editorSuggestWidget.selectedBackground': c.selection, 'editorSuggestWidget.selectedForeground': c.fg, 'editorSuggestWidget.highlightForeground': c.accent,
        'editorIndentGuide.background1': c.line, 'editorOverviewRuler.border': '#00000000', 'scrollbar.shadow': '#00000000', 'scrollbarSlider.background': c.gutter + '55', 'scrollbarSlider.hoverBackground': c.gutter + '88', 'scrollbarSlider.activeBackground': c.gutter + 'aa', focusBorder: c.accent,
        ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ['editorBracketHighlight.foreground' + n, '#' + [c.brace, c.command, c.env][n % 3]])),
      },
    });
    define('paperkiln-light', 'vs', {
      bg: '#ffffff', fg: '#1c1d1f', gutter: '#b6b8bd', line: '#f6f6f7', accent: '#2b50c8', selection: '#d3ddfb', widget: '#ffffff', border: '#cfd1d6',
      comment: '6f7c75', command: '1f5fbf', control: '9333a8', env: 'a14a00', math: '0a7a41', mathCommand: '0b6e6e', brace: '6a776f',
    });
    define('paperkiln-dark', 'vs-dark', {
      bg: '#161719', fg: '#e3e4e6', gutter: '#55585e', line: '#1d1e21', accent: '#8ba6ff', selection: '#2d3f78', widget: '#222326', border: '#36383d',
      comment: '83918a', command: '82b1ff', control: 'd6a0ec', env: 'f0b072', math: '6fd89e', mathCommand: '7fd6d0', brace: '9aa8a0',
    });
  }

  function createEditor(monaco) {
    state.editor = monaco.editor.create($('editor-container'), {
      theme: state.dark ? 'paperkiln-dark' : 'paperkiln-light', automaticLayout: true,
      fontFamily: "'Google Sans Code Variable', 'Cascadia Code', Consolas, monospace", fontSize: 13.5, lineHeight: 23, fontLigatures: false, model: null, lineNumbersMinChars: 4, lineDecorationsWidth: 14, overviewRulerLanes: 0, hideCursorInOverviewRuler: true, scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false }, renderLineHighlightOnlyWhenFocus: true, occurrencesHighlight: 'off',
      padding: { top: 14, bottom: 40 }, minimap: { enabled: false }, wordWrap: 'on', scrollBeyondLastLine: false,
      quickSuggestions: { other: true, comments: false, strings: true }, suggestOnTriggerCharacters: true, tabCompletion: 'on',
      snippetSuggestions: 'inline', bracketPairColorization: { enabled: true }, guides: { bracketPairs: false, indentation: false },
      smoothScrolling: true, cursorBlinking: 'smooth', renderWhitespace: 'selection', folding: true, stickyScroll: { enabled: false },
      readOnly: true, lightbulb: { enabled: 'off' },
    });
    state.editorType = 'monaco';

    const mod = monaco.KeyMod.CtrlCmd;
    state.editor.addCommand(mod | monaco.KeyCode.KeyS, () => saveFile(state.activePath).catch((e) => showError('Save failed', e)));
    state.editor.addCommand(mod | monaco.KeyCode.Enter, () => compile());
    state.editor.addCommand(mod | monaco.KeyCode.KeyB, () => toolbarAction('bold'));
    state.editor.addCommand(mod | monaco.KeyCode.KeyI, () => toolbarAction('italic'));

    state.editor.onDidChangeModelContent(onEditorChange);
    const showPosition = () => { const p = state.editor.getModel() && state.editor.getPosition(); $('cursor-pos').textContent = p ? 'Ln ' + p.lineNumber + ', Col ' + p.column : ''; };
    state.editor.onDidChangeCursorPosition(showPosition);
    state.editor.onDidChangeModel(showPosition);
  }

  function activateFallback() {
    if (state.editor) return;
    state.editorType = 'fallback';
    state.editor = $('editor-fallback');
    $('editor-container').classList.add('hidden');
    state.editor.classList.remove('hidden');
    state.editor.readOnly = true;
    state.editor.addEventListener('input', onEditorChange);
    log('Monaco could not load; using the basic editor.', 'warn');
  }

  function initMonaco() {
    return new Promise((resolve) => {
      if (!window.require || !window.require.config) { activateFallback(); resolve(); return; }
      const base = fileUrl('../node_modules/monaco-editor/min/vs');
      window.require.config({ paths: { vs: base } });
      window.MonacoEnvironment = { getWorkerUrl: () => base + '/base/worker/workerMain.js' };
      const timer = setTimeout(() => { activateFallback(); resolve(); }, 15000);
      window.require(['vs/editor/editor.main'], async () => {
        clearTimeout(timer);
        try {
          // Monaco measures glyphs once at creation, so the font must be ready first.
          await Promise.race([document.fonts.load("14px 'Google Sans Code Variable'"), new Promise((r) => setTimeout(r, 2000))]);
          setupLatexLanguage(window.monaco);
          defineThemes(window.monaco);
          createEditor(window.monaco);
        } catch (error) {
          console.error(error);
          state.editor = null;
          activateFallback();
        }
        resolve();
      }, (error) => { clearTimeout(timer); console.error(error); activateFallback(); resolve(); });
    });
  }

  function editorText() {
    return state.editorType === 'monaco' ? state.editor.getValue() : state.editor.value;
  }

  function fileText(filePath) {
    const file = state.files.get(filePath);
    if (!file) return '';
    if (file.model) return file.model.getValue();
    return filePath === state.activePath && state.editorType === 'fallback' ? state.editor.value : file.content;
  }

  const refreshOutline = debounce(() => updateOutline(), 250);

  function onEditorChange() {
    const file = state.files.get(state.activePath);
    if (!file) return;
    if (!file.dirty) { file.dirty = true; renderTabs(); }
    refreshOutline();
    extensions.typed(state.activePath);
    if (state.autoCompile && /\.(tex|bib|sty|cls|tikz)$/i.test(state.activePath)) scheduleAutoCompile();
  }

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------
  function renderTabs() {
    const bar = $('tab-bar');
    const names = [...state.files.keys()].map(baseName);
    bar.replaceChildren(...[...state.files].map(([filePath, file]) => {
      const tab = document.createElement('div');
      const name = baseName(filePath);
      tab.className = 'tab' + (filePath === state.activePath ? ' active' : '') + (file.dirty ? ' dirty' : '');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(filePath === state.activePath));
      tab.tabIndex = 0;
      tab.title = relPath(filePath);
      tab.innerHTML = '<span class="tab-name">' + escapeHtml(names.filter((n) => n === name).length > 1 ? relPath(filePath) : name) + '</span><button type="button" class="tab-close" aria-label="Close ' + escapeHtml(name) + '">' + icon('close') + '</button>';
      tab.onclick = () => openFile(filePath);
      tab.onkeydown = (e) => { if (e.key === 'Enter' && e.target === tab) openFile(filePath); };
      const close = (e) => { e.stopPropagation(); closeTab(filePath).catch((error) => showError('Could not close the file', error)); };
      tab.onauxclick = (e) => { if (e.button === 1) close(e); };
      tab.querySelector('.tab-close').onclick = close;
      return tab;
    }));
    const active = bar.querySelector('.active');
    if (active) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  async function closeTab(filePath) {
    const file = state.files.get(filePath);
    if (!file) return;
    if (file.dirty) await saveFile(filePath, true);
    const order = [...state.files.keys()];
    const at = order.indexOf(filePath);
    const wasActive = filePath === state.activePath;
    forgetPath(filePath);
    const next = order[at + 1] || order[at - 1];
    if (wasActive && next) await openFile(next);
  }

  async function openFile(filePath, line) {
    try {
      if (!TEXT_EXT.has(extOf(filePath))) {
        if (IMAGE_EXT.has(extOf(filePath)) || extOf(filePath) === 'pdf') await api().openItem(filePath);
        else toast(baseName(filePath) + ' is not a text file.');
        return;
      }
      let file = state.files.get(filePath);
      const reloaded = !file;
      if (!file) {
        const { content } = await api().readFile(filePath);
        file = { content, model: null, dirty: false };
        if (state.editorType === 'monaco') file.model = window.monaco.editor.createModel(content, 'latex');
        state.files.set(filePath, file);
      }
      const previous = state.files.get(state.activePath);
      if (previous && previous !== file && state.editorType === 'monaco') previous.viewState = state.editor.saveViewState();
      if (previous && previous !== file && state.editorType === 'fallback') previous.content = state.editor.value;
      const switched = reloaded || previous !== file;
      state.activePath = filePath;
      updateAgentContext();
      if (state.editorType === 'monaco') { if (switched) { state.editor.setModel(file.model); if (file.viewState) state.editor.restoreViewState(file.viewState); } }
      else if (switched) state.editor.value = file.content;
      const editable = extOf(filePath) !== 'log';
      if (state.editorType === 'monaco') state.editor.updateOptions({ readOnly: !editable });
      else state.editor.readOnly = !editable;

      $('editor-empty').classList.add('hidden');
      renderTabs();
      highlightActive();
      updateOutline();
      if (line && state.editorType === 'monaco') {
        state.editor.setPosition({ lineNumber: line, column: 1 });
        state.editor.revealLineInCenter(line);
      }
      if (state.editor) state.editor.focus();
    } catch (error) { showError('Could not open file', error); }
  }

  async function saveFile(filePath, quiet) {
    const file = state.files.get(filePath);
    if (!file) return;
    const content = fileText(filePath);
    await api().writeFile({ filePath, content });
    file.content = content;
    if (fileText(filePath) === content && file.dirty) { file.dirty = false; renderTabs(); } // typing may have continued during the write
    extensions.saved(filePath);
    if (!quiet) log('Saved ' + baseName(filePath), 'success');
    if (/\.(tex|bib)$/i.test(filePath)) scheduleIndex();
    if (state.autoCompile && /\.(tex|bib|sty|cls)$/i.test(filePath)) scheduleAutoCompile();
  }

  function scheduleAutoCompile() {
    clearTimeout(state.autoCompileTimer);
    state.autoCompileTimer = setTimeout(function fire() {
      if (state.isCompiling || state.agentBusy) { state.autoCompileTimer = setTimeout(fire, 2000); return; }
      compile(true).catch((error) => showError('Auto-compile failed', error));
    }, 1500);
  }

  async function saveAll(quiet) {
    for (const [filePath, file] of state.files) if (file.dirty) await saveFile(filePath, quiet);
  }

  function forgetPath(target) {
    const prefix = norm(target);
    for (const [filePath, file] of [...state.files]) {
      const p = norm(filePath);
      if (p === prefix || p.startsWith(prefix + '/')) {
        if (file.model) file.model.dispose();
        state.files.delete(filePath);
        if (filePath === state.activePath) {
          state.activePath = null;
          if (state.editorType === 'monaco') state.editor.setModel(null);
          else state.editor.value = '';
          showEmptyEditor();
          updateAgentContext();
          updateOutline();
        }
      }
    }
    renderTabs();
  }

  // ---------------------------------------------------------------------------
  // Outline
  // ---------------------------------------------------------------------------
  function updateOutline() {
    const outline = $('outline');
    if (!state.activePath || !state.files.has(state.activePath)) { outline.replaceChildren(); $('outline-section').classList.add('hidden'); return; }
    const content = fileText(state.activePath);
    const rows = [];
    content.split('\n').forEach((text, i) => {
      const m = text.match(/^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\{([^}]*)\}/);
      if (m) rows.push({ level: HEADINGS.indexOf(m[1]), title: m[2], line: i + 1 });
    });
    if (!rows.length) { outline.replaceChildren(); $('outline-section').classList.add('hidden'); return; }
    outline.innerHTML = '';
    $('outline-section').classList.remove('hidden');
    const top = Math.min(...rows.map((r) => r.level));
    rows.forEach((r) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'outline-row';
      el.style.paddingLeft = 26 + (r.level - top) * 14 + 'px';
      el.innerHTML = '<span>' + escapeHtml(r.title) + '</span>';
      el.title = 'Line ' + r.line;
      el.onclick = () => {
        if (state.editorType === 'monaco') { state.editor.setPosition({ lineNumber: r.line, column: 1 }); state.editor.revealLineInCenter(r.line); state.editor.focus(); }
      };
      outline.appendChild(el);
    });
  }

  // ---------------------------------------------------------------------------
  // File tree + project index
  // ---------------------------------------------------------------------------
  function isHidden(entry) {
    const name = entry.name;
    if (name.startsWith('.') || name === 'node_modules') return true;
    if (entry.isDirectory) return false;
    const lower = name.toLowerCase();
    if (HIDDEN_SUFFIX.some((s) => lower.endsWith(s))) return true;
    return state.mainFile && lower === state.mainFile.replace(/\.tex$/i, '').toLowerCase() + '.pdf';
  }

  function treeRow(entry, depth, label) {
    const row = document.createElement('button');
    row.type = 'button';
    const isMain = relPath(entry.path) === state.mainFile;
    const open = state.expanded.has(entry.path);
    row.className = 'tree-row' + (entry.path === state.activePath ? ' active' : '');
    row.dataset.path = entry.path;
    row.dataset.directory = entry.isDirectory ? 'true' : 'false';
    if (!entry.isDirectory) row.dataset.ext = extOf(entry.name);
    row.style.paddingLeft = 8 + depth * 14 + 'px';
    const text = label || entry.name;
    const dot = entry.isDirectory ? -1 : text.lastIndexOf('.');
    row.title = relPath(entry.path);
    row.innerHTML = (entry.isDirectory ? icon('right', 'chev' + (open ? ' open' : '')) : '<span class="chev"></span>') +
      '<span class="tree-label">' + (dot > 0 ? escapeHtml(text.slice(0, dot)) + '<span class="tree-ext">' + escapeHtml(text.slice(dot)) + '</span>' : escapeHtml(text)) + '</span>' + (isMain ? '<span class="tree-tag">main</span>' : '');
    row.onclick = async () => {
      if (entry.isDirectory) {
        if (state.expanded.has(entry.path)) state.expanded.delete(entry.path); else state.expanded.add(entry.path);
        await renderTree();
      } else await openFile(entry.path);
    };
    row.oncontextmenu = (event) => showContextMenu(event, entry);
    return row;
  }

  async function appendDir(dir, depth, fragment) {
    const { entries } = await api().readDir(dir);
    for (const entry of entries) {
      if (isHidden(entry)) continue;
      fragment.appendChild(treeRow(entry, depth));
      if (entry.isDirectory && state.expanded.has(entry.path)) await appendDir(entry.path, depth + 1, fragment);
    }
  }

  async function renderTree() {
    if (!state.projectRoot) return;
    const treeId = ++state.treeId;
    try {
      const tree = $('file-tree');
      const query = $('file-search').value.trim().toLowerCase();
      const fragment = document.createDocumentFragment();
      if (query) {
        state.allFiles.filter((f) => f.rel.toLowerCase().includes(query)).slice(0, 200)
          .forEach((f) => fragment.appendChild(treeRow({ path: f.path, name: f.name, isDirectory: false }, 0, f.rel)));
        if (!fragment.childNodes.length) fragment.appendChild(Object.assign(document.createElement('div'), { className: 'tree-empty', textContent: 'No matching files.' }));
      } else {
        await appendDir(state.projectRoot, 0, fragment);
      }
      if (treeId === state.treeId) tree.replaceChildren(fragment);
    } catch (error) { log('File tree error: ' + error.message, 'error'); }
  }

  function highlightActive() {
    document.querySelectorAll('#file-tree .tree-row').forEach((row) => row.classList.toggle('active', row.dataset.path === state.activePath));
  }

  async function walk(dir, depth, out) {
    if (depth > 4 || out.length > 1500) return;
    const { entries } = await api().readDir(dir);
    for (const entry of entries) {
      if (isHidden(entry)) continue;
      if (entry.isDirectory) await walk(entry.path, depth + 1, out);
      else out.push({ path: entry.path, name: entry.name, rel: relPath(entry.path) });
    }
  }

  const lineAt = (text, at) => { let n = 1; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) n++; return n; };

  // The document's own commands, so the math preview can draw them.
  function macroDefinitions(text) {
    const defs = {};
    const group = (at) => { // the {...} that starts at or after `at`
      const start = text.indexOf('{', at);
      if (start < 0 || text.slice(at, start).trim()) return null;
      for (let i = start, depth = 0; i < text.length; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '{') depth++;
        else if (text[i] === '}' && --depth === 0) return text.slice(start + 1, i);
      }
      return null;
    };
    for (const m of text.matchAll(/^[^%\n]*?\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*?)\s*\{?(\\[a-zA-Z]+)\}?\s*(?:\[\d\])?/gm)) {
      const body = group(m.index + m[0].length);
      if (body !== null && body.length < 400) defs[m[3]] = m[1] === 'DeclareMathOperator' ? '\\operatorname' + m[2] + '{' + body + '}' : body;
    }
    return defs;
  }

  async function buildIndex() {
    if (!state.projectRoot) return;
    const files = [];
    await walk(state.projectRoot, 0, files);
    state.allFiles = files;
    const index = emptyIndex();
    const root = state.projectRoot;
    await Promise.all(files.map(async (f) => {
      const ext = extOf(f.name);
      if (IMAGE_EXT.has(ext)) { index.imageFiles.push(f.rel); return; }
      if (ext === 'tex') index.texFiles.push(f.rel.replace(/\.tex$/i, ''));
      if (ext !== 'tex' && ext !== 'bib' && ext !== 'sty') return;
      let text;
      try { text = state.files.has(f.path) ? fileText(f.path) : (await api().readFile(f.path)).content; } catch (_) { return; }
      if (text.length > 3000000) return;
      if (ext === 'bib') {
        for (const m of text.matchAll(/@(\w+)\s*\{\s*([^,\s]+)\s*,/g)) {
          if (m[1].toLowerCase() === 'comment') continue;
          const entry = text.slice(m.index, m.index + 4000).split(/\n\s*@/)[0];
          const field = (name) => ((entry.match(new RegExp('\\b' + name + '\\s*=\\s*(?:\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\w+))', 'i')) || []).slice(1).find(Boolean) || '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
          const title = field('title');
          index.cites.set(m[2], title || m[1] + ' · ' + f.name);
          index.citeAt.set(m[2], { path: f.path, line: lineAt(text, m.index), title, author: field('author').replace(/ and /g, '; '), year: field('year') || field('date').slice(0, 4) });
        }
      } else {
        for (const m of text.matchAll(/\\label\{([^}]+)\}/g)) {
          const line = lineAt(text, m.index);
          index.labels.add(m[1]);
          index.labelAt.set(m[1], { path: f.path, line, text: text.split('\n').slice(Math.max(0, line - 2), line + 3).join('\n') });
        }
        Object.assign(index.macroDefs, macroDefinitions(text));
        for (const m of text.matchAll(/\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator)\*?\s*\{?\\([a-zA-Z]+)/g)) index.macros.add(m[1]);
      }
    }));
    if (root === state.projectRoot) state.index = index;
  }
  const scheduleIndex = debounce(() => buildIndex().catch(() => {}), 800);

  function showContextMenu(event, entry) {
    event.preventDefault();
    const menu = $('context-menu');
    const isTex = !entry.isDirectory && extOf(entry.path) === 'tex';
    menu.innerHTML = (isTex ? '<button data-cmd="main">Set as main document</button>' : '') + '<button data-cmd="rename">Rename</button><button data-cmd="delete" class="danger">Move to trash</button>';
    const added = entry.isDirectory ? [] : extensions.fileMenu(entry.path);
    if (added.length) menu.append(document.createElement('hr'), ...added.map((item) => { const b = document.createElement('button'); b.textContent = item.label; b.onclick = () => { menu.classList.add('hidden'); item.action(); }; return b; }));
    menu.style.left = Math.min(event.clientX, window.innerWidth - 200) + 'px';
    menu.style.top = Math.min(event.clientY, window.innerHeight - 110 - added.length * 32) + 'px';
    menu.classList.remove('hidden');
    const close = () => menu.classList.add('hidden');
    const main = menu.querySelector('[data-cmd="main"]');
    if (main) main.onclick = () => { close(); state.mainFile = relPath(entry.path); localStorage.setItem('main:' + state.projectRoot, state.mainFile); extensions.context(); renderTree(); log('Main document: ' + state.mainFile, 'success'); };
    menu.querySelector('[data-cmd="rename"]').onclick = () => {
      close();
      openPrompt('Rename', 'Rename', entry.name, async (name) => {
        const target = await api().pathJoin(await api().pathDirname(entry.path), name);
        const wasActive = entry.path === state.activePath;
        await saveAll(true);
        await api().renamePath(entry.path, target);
        forgetPath(entry.path);
        if (relPath(entry.path) === state.mainFile) { state.mainFile = relPath(target); localStorage.setItem('main:' + state.projectRoot, state.mainFile); }
        if (wasActive) await openFile(target);
        await renderTree();
        scheduleIndex();
      });
    };
    menu.querySelector('[data-cmd="delete"]').onclick = async () => {
      close();
      try { await api().trashPath(entry.path); forgetPath(entry.path); await renderTree(); scheduleIndex(); toast(entry.name + ' moved to the trash.'); }
      catch (error) { showError('Delete failed', error); }
    };
  }

  // Dropdown: items are { label, kbd, check, danger, action } or '-' for a divider.
  function showMenu(anchor, items, align) {
    const menu = $('context-menu');
    menu.replaceChildren();
    for (const item of items) {
      if (item === '-') { menu.appendChild(document.createElement('hr')); continue; }
      if (typeof item === 'string') { menu.appendChild(Object.assign(document.createElement('div'), { className: 'menu-title', textContent: item })); continue; }
      const button = document.createElement('button');
      if (item.danger) button.className = 'danger';
      const label = document.createElement('span');
      if (item.check !== undefined) {
        const mark = document.createElement('span');
        mark.className = 'check';
        mark.textContent = item.check ? '\u2713' : '';
        label.appendChild(mark);
      }
      label.appendChild(document.createTextNode(item.label));
      button.appendChild(label);
      if (item.kbd) {
        const kbd = document.createElement('span');
        kbd.className = 'kbd';
        kbd.textContent = item.kbd;
        button.appendChild(kbd);
      }
      button.onclick = (e) => {
        e.stopPropagation();
        menu.classList.add('hidden');
        Promise.resolve(item.action()).catch((error) => showError('Action failed', error));
      };
      menu.appendChild(button);
    }
    menu.classList.remove('hidden');
    const rect = anchor.getBoundingClientRect();
    const left = align === 'right' ? rect.right - menu.offsetWidth : rect.left;
    menu.style.left = Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (rect.bottom + 6 + menu.offsetHeight > window.innerHeight ? Math.max(8, rect.top - menu.offsetHeight - 6) : rect.bottom + 6) + 'px';
    const first = menu.querySelector('button');
    if (first && anchor.matches(':focus-visible')) first.focus();
  }

  function appMenuItems() {
    return [
      { label: 'New project from template\u2026', action: openTemplatePicker },
      { label: 'Open folder\u2026', kbd: 'Ctrl+O', action: openProject },
      { label: 'Import project ZIP\u2026', action: importZip },
      ...(state.projectRoot ? [
        { label: 'Export project ZIP\u2026', action: exportZip },
        '-',
        { label: 'Add a reference\u2026', action: tools.openReferences },
        { label: 'File history\u2026', action: tools.openHistory },
        { label: 'Save', kbd: 'Ctrl+S', action: () => saveFile(state.activePath) },
        { label: 'Build as you type', check: state.autoCompile, action: () => { state.autoCompile = !state.autoCompile; localStorage.setItem('autoCompile', state.autoCompile ? '1' : '0'); if (state.autoCompile) scheduleAutoCompile(); else clearTimeout(state.autoCompileTimer); } },
        ...(state.pdfDoc ? [
          { label: 'Save PDF as\u2026', action: () => $('btn-download-pdf').click() },
          { label: 'Open PDF in default viewer', action: () => api().openItem(state.pdfPath) },
        ] : []),
      ] : []),
      ...extensions.projectMenu(),
      '-',
      ...(state.projectRoot ? [{ label: 'Formatting toolbar', check: !document.body.classList.contains('hide-format'), action: () => setFormatBar(document.body.classList.contains('hide-format')) }, ...tools.settings()] : []),
      { label: state.dark ? 'Use light theme' : 'Use dark theme', action: () => { state.dark = !state.dark; applyTheme(); } },
      { label: 'Extensions\u2026', kbd: 'Ctrl+Shift+X', action: () => extensions.show('extensions') },
      { label: 'Agent provider settings', action: openAgentSettings },
      { label: 'Check LaTeX setup', action: async () => { await checkDependencies(false); $('dependency-overlay').classList.remove('hidden'); } },
      { label: 'Check for updates\u2026', action: checkForUpdate },
      '-',
      { label: 'Quit', kbd: 'Ctrl+Q', action: () => api().quit() },
    ];
  }

  const COMPILERS = [['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX']];
  function setCompiler(value) {
    state.compiler = COMPILERS.some(([id]) => id === value) ? value : 'pdflatex';
    localStorage.setItem('compiler', state.compiler);
    $('status-compiler').textContent = COMPILERS.find(([id]) => id === state.compiler)[1];
  }
  function compilerItems() { return COMPILERS.map(([id, label]) => ({ label, check: state.compiler === id, action: () => setCompiler(id) })); }
  function buildMenuItems() {
    return [
      'Compiler', ...compilerItems(), '-',
      { label: 'Draft mode (images as boxes)', check: state.draft, action: () => { state.draft = !state.draft; localStorage.setItem('draft', state.draft ? '1' : '0'); } },
      { label: 'Stop on first error', check: state.stopOnFirstError, action: () => { state.stopOnFirstError = !state.stopOnFirstError; localStorage.setItem('stopOnFirstError', state.stopOnFirstError ? '1' : '0'); } },
      '-',
      { label: 'Clear cached build files', action: clearBuildCache },
    ];
  }

  // ---------------------------------------------------------------------------
  // Command palette
  // ---------------------------------------------------------------------------
  const palette = { rows: [], cursor: 0 };

  function paletteCommands() {
    const commands = appMenuItems().filter((item) => item !== '-');
    if (state.projectRoot) {
      commands.unshift(
        ...tools.commands(),
        { label: 'Recompile', kbd: 'Ctrl+Enter', action: compile },
        { label: 'Refresh files', action: async () => { await renderTree(); await buildIndex(); } },
        { label: 'New file', action: () => createItem('file') },
        { label: 'New folder', action: () => createItem('folder') },
        { label: 'Show or hide PDF', kbd: 'Ctrl+Shift+P', action: togglePreview },
        { label: 'View: Editor only', action: () => setView('editor') },
        { label: 'View: Split', action: () => setView('split') },
        { label: 'View: PDF only', action: () => setView('pdf') },
        { label: 'Show or hide formatting toolbar', action: () => setFormatBar(document.body.classList.contains('hide-format')) },
        { label: 'Show or hide build log', kbd: 'Ctrl+J', action: () => setLogOpen(!$('log-panel').classList.contains('open')) },
        { label: 'Clear cached build files', action: clearBuildCache },
        ...COMPILERS.map(([id, label]) => ({ label: 'Compile with ' + label, action: () => { setCompiler(id); return compile(); } })),
      );
    }
    commands.push(...extensions.commands().slice(1), { label: 'Show or hide agent', kbd: 'Ctrl+Shift+A', action: () => toggleAgent() }, { label: 'Choose agent model', action: () => { toggleAgent(true); openModelPicker(); } });
    return commands;
  }

  function renderPalette() {
    const words = $('palette-input').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (text) => words.every((w) => text.toLowerCase().includes(w));
    const files = state.allFiles.filter((f) => hit(f.rel)).slice(0, words.length ? 40 : 6).map((f) => ({ icon: 'file', label: f.rel, action: () => openFile(f.path) }));
    const commands = paletteCommands().filter((c) => hit(c.label)).map((c) => ({ ...c, icon: 'right' }));
    const rows = [...files, ...commands].map((item) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'palette-item';
      el.setAttribute('role', 'option');
      el.innerHTML = icon(item.icon) + '<span>' + escapeHtml(item.label) + '</span>' + (item.kbd ? '<kbd>' + item.kbd + '</kbd>' : '');
      el.onclick = (e) => { e.stopPropagation(); closePalette(); Promise.resolve().then(item.action).catch((error) => showError('Action failed', error)); };
      return el;
    });
    palette.rows = rows;
    $('palette-list').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('div'), { className: 'picker-note', textContent: 'Nothing matches.' })]));
    movePalette(0);
  }

  function movePalette(index) {
    if (!palette.rows.length) return;
    palette.cursor = (index + palette.rows.length) % palette.rows.length;
    palette.rows.forEach((el, i) => el.classList.toggle('cursor', i === palette.cursor));
    palette.rows[palette.cursor].scrollIntoView({ block: 'nearest' });
  }

  function openPalette() { $('palette-overlay').classList.remove('hidden'); $('palette-input').value = ''; renderPalette(); $('palette-input').focus(); }
  function closePalette() { $('palette-overlay').classList.add('hidden'); }

  // A shipped .bbl may have no .bib behind it, so it is never deleted.
  async function clearBuildCache() {
    if (!state.projectRoot || !state.mainFile) return;
    const base = state.mainFile.replace(/\.tex$/i, '');
    let removed = 0;
    for (const ext of ['.aux', '.toc', '.out', '.blg', '.bcf', '.lof', '.lot', '.fls', '.fdb_latexmk', '.run.xml', '.synctex.gz']) {
      const target = await api().pathJoin(state.projectRoot, base + ext);
      if (await api().exists(target)) { await api().deletePath(target); removed++; }
    }
    toast(removed ? 'Cleared ' + removed + ' cached build files.' : 'There were no cached build files.');
  }

  // ---------------------------------------------------------------------------
  // Projects
  // ---------------------------------------------------------------------------
  async function detectMainFile(root) {
    const { entries } = await api().readDir(root);
    const tex = entries.filter((e) => !e.isDirectory && e.extension.toLowerCase() === '.tex');
    const preferred = tex.find((e) => e.name.toLowerCase() === 'main.tex');
    if (preferred) return preferred.name;
    for (const entry of tex.slice(0, 25)) {
      try { if (/\\documentclass/.test((await api().readFile(entry.path)).content)) return entry.name; } catch (_) { /* skip unreadable */ }
    }
    return tex[0] ? tex[0].name : null;
  }


  // ---------------------------------------------------------------------------
  // Project templates (the New project gallery)
  // ---------------------------------------------------------------------------
  const TEMPLATES = [
    {
      id: 'blank', name: 'Blank document', folder: 'untitled-document',
      description: 'An empty page with the usual packages.',
      files: { 'main.tex': '\\documentclass[11pt]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage[margin=1in]{geometry}\n\n\\title{Untitled document}\n\\author{}\n\\date{\\today}\n\n\\begin{document}\n\n\\maketitle\n\n\\end{document}\n' },
    },
    {
      id: 'article', name: 'Article', folder: 'my-article',
      description: 'A short paper with sections, math and a bibliography.',
      files: {
        'main.tex': '\\documentclass[11pt,a4paper]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{amsmath,amssymb,amsthm}\n\\usepackage{graphicx}\n\\usepackage{hyperref}\n\\usepackage[style=numeric,backend=biber]{biblatex}\n\\addbibresource{references.bib}\n\n\\title{Article Title}\n\\author{Your Name}\n\\date{\\today}\n\n\\begin{document}\n\n\\maketitle\n\n\\begin{abstract}\nWrite a short summary of the article here.\n\\end{abstract}\n\n\\section{Introduction}\nStart writing here. Cite a source like this~\\cite{example2024}.\n\n\\section{Method}\nAn inline equation: $E = mc^2$. A displayed one:\n\\begin{equation}\n  \\int_{a}^{b} f(x)\\,dx = F(b) - F(a)\n\\end{equation}\n\n\\section{Conclusion}\nSummarize your findings.\n\n\\printbibliography\n\n\\end{document}\n',
        'references.bib': '@article{example2024,\n  author  = {Example Author},\n  title   = {An Example Reference},\n  journal = {Journal of Examples},\n  year    = {2024},\n}\n',
      },
    },
    {
      id: 'report', name: 'Report', folder: 'my-report',
      description: 'A longer, chaptered report with a title page and table of contents.',
      files: { 'main.tex': '\\documentclass[11pt,a4paper]{report}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{amsmath,amssymb}\n\\usepackage{graphicx}\n\\usepackage{hyperref}\n\n\\title{Report Title}\n\\author{Your Name}\n\\date{\\today}\n\n\\begin{document}\n\n\\maketitle\n\\tableofcontents\n\n\\chapter{Introduction}\nStart writing here.\n\n\\chapter{Background}\nProvide context for your work.\n\n\\chapter{Conclusion}\nSummarize your findings.\n\n\\end{document}\n' },
    },
    {
      id: 'book', name: 'Book', folder: 'my-book',
      description: 'A multi-chapter book, split into one file per chapter.',
      files: {
        'main.tex': '\\documentclass[11pt]{book}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{amsmath,amssymb}\n\\usepackage{graphicx}\n\\usepackage{hyperref}\n\n\\title{Book Title}\n\\author{Your Name}\n\\date{\\today}\n\n\\begin{document}\n\n\\frontmatter\n\\maketitle\n\\tableofcontents\n\n\\mainmatter\n\\input{chapter1}\n\\input{chapter2}\n\n\\end{document}\n',
        'chapter1.tex': '\\chapter{Getting Started}\nWrite your first chapter here.\n',
        'chapter2.tex': '\\chapter{Going Further}\nWrite your second chapter here.\n',
      },
    },
    {
      id: 'ieee', name: 'IEEE conference paper', folder: 'ieee-paper',
      description: 'The two-column IEEEtran layout used for IEEE conferences.',
      files: { 'main.tex': '\\documentclass[conference]{IEEEtran}\n\\usepackage{amsmath,amssymb}\n\\usepackage{graphicx}\n\\usepackage{cite}\n\n\\title{Paper Title}\n\n\\author{\\IEEEauthorblockN{Author Name}\n\\IEEEauthorblockA{Department\\\\ Institution\\\\ City, Country\\\\ email@example.com}}\n\n\\begin{document}\n\n\\maketitle\n\n\\begin{abstract}\nThis document is an IEEE conference paper template. Replace this with your abstract.\n\\end{abstract}\n\n\\begin{IEEEkeywords}\nkeyword one, keyword two\n\\end{IEEEkeywords}\n\n\\section{Introduction}\nStart writing here.\n\n\\section{Related Work}\nDiscuss prior work and cite it~\\cite{example2024}.\n\n\\section{Method}\nDescribe your approach.\n\n\\section{Results}\nPresent your results.\n\n\\section{Conclusion}\nSummarize your contribution.\n\n\\bibliographystyle{IEEEtran}\n\\bibliography{references}\n\n\\end{document}\n',
        'references.bib': '@article{example2024,\n  author  = {Example Author},\n  title   = {An Example Reference},\n  journal = {Journal of Examples},\n  year    = {2024},\n}\n',
      },
    },
    {
      id: 'beamer', name: 'Presentation (Beamer)', folder: 'my-presentation',
      description: 'A slide deck built with the Beamer class.',
      files: { 'main.tex': '\\documentclass[11pt]{beamer}\n\\usetheme{Madrid}\n\\usepackage[utf8]{inputenc}\n\n\\title{Presentation Title}\n\\author{Your Name}\n\\date{\\today}\n\n\\begin{document}\n\n\\frame{\\titlepage}\n\n\\begin{frame}{Outline}\n  \\tableofcontents\n\\end{frame}\n\n\\section{Introduction}\n\\begin{frame}{Introduction}\n  \\begin{itemize}\n    \\item First point\n    \\item Second point\n  \\end{itemize}\n\\end{frame}\n\n\\section{Conclusion}\n\\begin{frame}{Conclusion}\n  Thank you!\n\\end{frame}\n\n\\end{document}\n' },
    },
    {
      id: 'resume', name: 'Resume / CV', folder: 'my-resume',
      description: 'A clean, single-page resume — no uncommon packages required.',
      files: { 'main.tex': '\\documentclass[11pt]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[margin=0.85in]{geometry}\n\\usepackage{enumitem}\n\\usepackage{titlesec}\n\\usepackage[hidelinks]{hyperref}\n\\pagestyle{empty}\n\\titleformat{\\section}{\\large\\bfseries}{}{0em}{}[\\titlerule]\n\\titlespacing{\\section}{0pt}{12pt}{6pt}\n\n\\begin{document}\n\n\\begin{center}\n  {\\Huge Your Name}\\\\[4pt]\n  City, Country \\;\\textbullet\\; email@example.com \\;\\textbullet\\; (000) 000-0000 \\;\\textbullet\\; \\href{https://example.com}{example.com}\n\\end{center}\n\n\\section{Education}\n\\textbf{University Name} \\hfill City, Country\\\\\nDegree, Field of Study \\hfill Month Year -- Month Year\n\n\\section{Experience}\n\\textbf{Job Title, Company Name} \\hfill Month Year -- Present\n\\begin{itemize}[leftmargin=*,itemsep=2pt,topsep=2pt]\n  \\item Describe an accomplishment, with a measurable result where possible.\n  \\item Add another bullet point.\n\\end{itemize}\n\n\\section{Skills}\nList relevant skills, tools and languages here.\n\n\\section{Projects}\n\\textbf{Project Name} \\hfill Month Year\n\\begin{itemize}[leftmargin=*,itemsep=2pt,topsep=2pt]\n  \\item Describe the project and your role in it.\n\\end{itemize}\n\n\\end{document}\n' },
    },
  ];

  function renderTemplateGrid() {
    const grid = $('template-grid');
    const groups = ['Start', 'Papers', 'Theses, reports and books', 'Teaching', 'Talks and posters', 'Letters and CVs'];
    const order = TEMPLATES.concat(window.EXTRA_TEMPLATES || [], extensions.templates()).map((tpl) => ({ ...tpl, group: tpl.group || { blank: 'Start', article: 'Start', ieee: 'Papers', report: groups[2], book: groups[2], beamer: groups[4], resume: groups[5] }[tpl.id] }));
    groups.push(...new Set(order.map((tpl) => tpl.group).filter((group) => !groups.includes(group))));
    grid.replaceChildren(...groups.flatMap((group) => [Object.assign(document.createElement('h4'), { textContent: group }), ...order.filter((tpl) => tpl.group === group).map((tpl) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'template-card';
      card.innerHTML = '<strong>' + escapeHtml(tpl.name) + '</strong><span>' + escapeHtml(tpl.description) + '</span>';
      card.onclick = () => chooseTemplate(tpl).catch((error) => showError('Could not create the project', error));
      return card;
    })]));
  }

  function openTemplatePicker() {
    renderTemplateGrid();
    $('template-overlay').classList.remove('hidden');
  }

  async function chooseTemplate(tpl) {
    $('template-overlay').classList.add('hidden');
    const parent = await api().openFolder();
    if (!parent) return;
    openPrompt('Name your project', 'Create', tpl.folder, async (name) => {
      let destination = await api().pathJoin(parent, name);
      for (let n = 1; await api().exists(destination); n++) destination = await api().pathJoin(parent, name + ' (' + n + ')');
      await api().mkdir(destination);
      if (tpl.create) await tpl.create(destination);
      for (const [rel, content] of Object.entries(tpl.files || {})) {
        await api().createFile({ filePath: await api().pathJoin(destination, rel), content });
      }
      await loadProject(destination);
    });
  }

  function recentProjects() { try { return JSON.parse(localStorage.getItem('recentProjects')) || []; } catch (_) { return []; } }
  function rememberProject(root, keep = true) {
    localStorage.setItem('recentProjects', JSON.stringify([...(keep ? [root] : []), ...recentProjects().filter((p) => p !== root)].slice(0, 6)));
  }

  async function openRecent(root) {
    if (!(await api().exists(root))) { rememberProject(root, false); showEmptyEditor(); toast('That folder no longer exists.'); return; }
    await loadProject(root);
  }

  function showEmptyEditor() {
    const open = Boolean(state.projectRoot);
    $('welcome-title').textContent = open ? 'No file open' : 'Open a LaTeX project';
    $('welcome-text').textContent = open ? 'Pick a file from the sidebar, or press Ctrl+P to search.' : 'Choose a folder with your .tex files, or import a ZIP exported from Overleaf.';
    document.querySelector('.welcome-actions').classList.toggle('hidden', open);
    $('recent-projects').replaceChildren(...(open || !recentProjects().length ? [] : [
      Object.assign(document.createElement('h2'), { textContent: 'Recent projects' }),
      ...recentProjects().map((root) => {
        const el = Object.assign(document.createElement('button'), { type: 'button', className: 'recent' });
        el.innerHTML = '<strong>' + escapeHtml(baseName(root)) + '</strong><small>' + escapeHtml(root) + '</small>';
        el.onclick = () => openRecent(root).catch((error) => showError('Could not open the project', error));
        return el;
      }),
    ]));
    $('editor-empty').classList.remove('hidden');
    $('cursor-pos').textContent = '';
  }

  async function loadProject(root) {
    if (state.agentBusy && state.projectRoot) { toast('Stop the agent before switching projects.'); return; }
    await saveAll(true); // never drop edits from the project being closed
    if (state.isCompiling) await api().cancelCompile();
    clearTimeout(state.autoCompileTimer);
    if (state.editorType === 'monaco') state.editor.setModel(null);
    for (const file of state.files.values()) if (file.model) file.model.dispose();
    state.files.clear();
    state.projectRoot = root;
    state.activePath = null;
    state.allFiles = [];
    state.lastIssues = [];
    state.expanded.clear();
    tools.closeSearch();
    tools.closeFind();
    closePdf();
    clearLog();
    setCompileStatus('');
    resetAgentChat();
    document.body.classList.remove('no-project');
    fitPanels(); // a project is now open: re-run the view logic, which treats "no project" specially
    $('file-search').value = '';
    $('project-title').textContent = baseName(root);
    document.title = baseName(root) + ' - Paperkiln';
    showEmptyEditor();
    renderTabs();
    rememberProject(root);
    const savedMain = localStorage.getItem('main:' + root);
    const keepMain = savedMain && await api().exists(await api().pathJoin(root, savedMain));
    const mainFile = keepMain ? savedMain : await detectMainFile(root);
    if (state.projectRoot !== root) return;
    state.mainFile = mainFile;
    if (mainFile) await openFile(await api().pathJoin(root, mainFile));
    await renderTree();
    updateAgentContext();
    log('Project opened: ' + root, 'success');
    buildIndex().catch((error) => log('Indexing failed: ' + errorText(error), 'warn'));
    // Show the last build straight away; a damaged leftover is explained in the preview, not a dialog.
    if (mainFile) {
      const lastPdf = await api().pathJoin(root, baseName(mainFile).replace(/\.tex$/i, '') + '.pdf');
      if (state.projectRoot === root && await api().exists(lastPdf)) await loadPdf(lastPdf);
    }
  }

  async function openProject() {
    const folder = await api().openFolder();
    if (folder) await loadProject(folder);
  }

  async function importZip() {
    const zip = await api().selectZip();
    if (!zip) return;
    const parent = await api().pathDirname(zip);
    const name = baseName(zip).replace(/\.zip$/i, '');
    let destination = await api().pathJoin(parent, name);
    for (let n = 1; await api().exists(destination); n++) destination = await api().pathJoin(parent, name + ' (' + n + ')');
    await api().extractZip({ zipPath: zip, destDir: destination });
    await loadProject(destination);
  }

  async function exportZip() {
    await saveAll(true);
    const target = await api().saveFile(await api().pathJoin(await api().getPath('downloads'), baseName(state.projectRoot) + '.zip'));
    if (!target) return;
    await api().zipProject({ projectRoot: state.projectRoot, outputZip: target });
    toast('Project exported.');
  }

  function projectMenuItems() {
    const others = recentProjects().filter((root) => root !== state.projectRoot);
    return [
      ...appMenuItems().slice(0, -2),
      ...(others.length ? ['-', 'Recent projects', ...others.slice(0, 4).map((root) => ({ label: baseName(root), action: () => openRecent(root) }))] : []),
      '-',
      { label: 'Quit', kbd: 'Ctrl+Q', action: () => api().quit() },
    ];
  }

  function openPrompt(title, action, initial, callback) {
    const overlay = $('modal-overlay');
    const input = $('new-item-name');
    $('modal-title').textContent = title;
    $('btn-modal-create').textContent = action;
    input.value = initial;
    $('modal-error').textContent = '';
    overlay.classList.remove('hidden');
    const finish = async () => {
      const name = input.value.trim();
      if (!name || /[\\/:*?"<>|]/.test(name)) { $('modal-error').textContent = name ? 'Names cannot contain \\ / : * ? " < > |' : 'Enter a name.'; input.focus(); return; }
      try { await callback(name); overlay.classList.add('hidden'); } catch (error) { $('modal-error').textContent = errorText(error); }
    };
    $('btn-modal-create').onclick = finish;
    $('btn-modal-cancel').onclick = () => overlay.classList.add('hidden');
    input.onkeydown = (e) => { if (e.key === 'Enter') finish(); if (e.key === 'Escape') overlay.classList.add('hidden'); };
    input.focus();
    const dot = initial.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }

  function createItem(type) {
    if (!state.projectRoot) { toast('Open a project first.'); return; }
    openPrompt(type === 'folder' ? 'New folder' : 'New file', 'Create', '', async (name) => {
      const target = await api().pathJoin(state.projectRoot, name);
      if (type === 'folder') await api().mkdir(target);
      else await api().createFile({ filePath: target, content: name.endsWith('.tex') ? '\\documentclass{article}\n\\begin{document}\n\n\\end{document}\n' : '' });
      await renderTree();
      scheduleIndex();
      if (type !== 'folder') await openFile(target);
    });
  }

  // ---------------------------------------------------------------------------
  // Editor toolbar
  // ---------------------------------------------------------------------------
  const SNIPPETS = {
    bold: '\\textbf{${TM_SELECTED_TEXT:$1}}',
    italic: '\\textit{${TM_SELECTED_TEXT:$1}}',
    math: '\\$${TM_SELECTED_TEXT:$1}\\$',
    displaymath: '\\[\n\t${TM_SELECTED_TEXT:$1}\n\\]',
    itemize: '\\begin{itemize}\n\t\\item $0\n\\end{itemize}',
    enumerate: '\\begin{enumerate}\n\t\\item $0\n\\end{enumerate}',
    figure: '\\begin{figure}[ht]\n\t\\centering\n\t\\includegraphics[width=0.8\\linewidth]{$1}\n\t\\caption{$2}\n\t\\label{fig:$3}\n\\end{figure}',
    table: '\\begin{table}[ht]\n\t\\centering\n\t\\caption{$1}\n\t\\label{tab:$2}\n\t\\begin{tabular}{|c|c|}\n\t\t\\hline\n\t\t$3 & $4 \\\\\\\\\n\t\t\\hline\n\t\\end{tabular}\n\\end{table}',
    cite: '\\cite{$1}',
    ref: '\\ref{$1}',
  };

  function insertSnippet(template) {
    if (!state.activePath) return;
    if (state.editorType === 'monaco') {
      const controller = state.editor.getContribution('snippetController2');
      if (controller) { controller.insert(template); state.editor.focus(); }
      return;
    }
    const area = state.editor;
    const selected = area.value.slice(area.selectionStart, area.selectionEnd);
    const text = template
      .replace(/\$\{TM_SELECTED_TEXT:[^}]*\}/g, selected)
      .replace(/\$\{\d+(?::([^}]*))?\}|\$\d+/g, '$1')
      .replace(/\\\$/g, '$').replace(/\\\\\\\\/g, '\\\\');
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
    area.dispatchEvent(new Event('input'));
    area.focus();
  }

  function toolbarAction(action) {
    if (action === 'comment') {
      if (state.editorType === 'monaco') state.editor.getAction('editor.action.commentLine').run();
      return;
    }
    if (SNIPPETS[action]) insertSnippet(SNIPPETS[action]);
  }

  // ---------------------------------------------------------------------------
  // PDF preview (virtualized; pages render only near the viewport)
  // ---------------------------------------------------------------------------
  function computeScale(base, preview) {
    const width = Math.max(240, preview.clientWidth - 32);
    const height = Math.max(300, preview.clientHeight - 32);
    if (state.pdfMode === 'fit-width') return Math.min(width, 1000) / base.width;
    if (state.pdfMode === 'fit-page') return Math.min(width / base.width, height / base.height);
    return state.zoom;
  }

  function syncZoomSelect() {
    const select = $('zoom-select');
    let custom = select.querySelector('option[value="custom"]');
    if (state.pdfMode === 'custom') {
      const preset = [...select.options].find((o) => o.value !== 'custom' && Math.abs(parseFloat(o.value) - state.zoom) < 0.001);
      if (preset) { select.value = preset.value; if (custom) custom.remove(); return; }
      if (!custom) { custom = document.createElement('option'); custom.value = 'custom'; select.appendChild(custom); }
      custom.textContent = Math.round(state.zoom * 100) + '%';
      select.value = 'custom';
    } else {
      select.value = state.pdfMode;
      if (custom) custom.remove();
    }
  }

  function openExternalLink(url) {
    if (/^(https?:|mailto:)/i.test(url)) api().openExternal(url).catch((error) => showError('Could not open link', error));
  }

  // Scroll to a PDF destination (hyperref anchors, table of contents, citations).
  async function goToDest(dest) {
    const doc = state.pdfDoc;
    if (!doc) return;
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit)) return;
    const ref = explicit[0];
    const index = Number.isInteger(ref) ? ref : await doc.getPageIndex(ref);
    const el = state.pageEls[index];
    if (!el) return;
    let top = el.offsetTop;
    const kind = explicit[1] && explicit[1].name;
    const y = kind === 'XYZ' ? explicit[3] : (kind === 'FitH' || kind === 'FitBH') ? explicit[2] : null;
    if (y != null) {
      const page = await doc.getPage(index + 1);
      top += page.getViewport({ scale: state.pdfScale }).convertToViewportPoint(0, y)[1];
    }
    $('preview-container').scrollTo({ top: Math.max(0, top - 24), behavior: 'smooth' });
  }

  function buildLinkLayer(annotations, viewport) {
    const layer = document.createElement('div');
    layer.className = 'link-layer';
    for (const note of annotations) {
      if (note.subtype !== 'Link' || !note.rect) continue;
      const url = note.url || note.unsafeUrl;
      if (!url && !note.dest) continue;
      const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(note.rect);
      const link = document.createElement('a');
      link.style.left = Math.min(x1, x2) + 'px';
      link.style.top = Math.min(y1, y2) + 'px';
      link.style.width = Math.abs(x2 - x1) + 'px';
      link.style.height = Math.abs(y2 - y1) + 'px';
      if (url) {
        link.title = url;
        link.onclick = (e) => { e.preventDefault(); openExternalLink(url); };
      } else {
        link.onclick = (e) => { e.preventDefault(); goToDest(note.dest).catch((error) => console.error(error)); };
      }
      layer.appendChild(link);
    }
    return layer;
  }

  async function renderPdfPageInto(el, renderId) {
    if (el._rendered || el._rendering) return;
    const doc = state.pdfDoc;
    if (!doc || renderId !== state.pdfRenderId) return;
    el._rendering = true;
    try {
      const page = await doc.getPage(Number(el.dataset.page));
      if (renderId !== state.pdfRenderId || !el._visible) return;
      const dpr = window.devicePixelRatio || 1;
      const cssViewport = page.getViewport({ scale: state.pdfScale });
      // Pages may differ in size (landscape tables, covers).
      if (Math.abs(cssViewport.width - el.offsetWidth) > 2 || Math.abs(cssViewport.height - el.offsetHeight) > 2) { el.style.width = cssViewport.width + 'px'; el.style.height = cssViewport.height + 'px'; }
      const pixelViewport = page.getViewport({ scale: state.pdfScale * dpr });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(pixelViewport.width);
      canvas.height = Math.round(pixelViewport.height);
      el._renderTask = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: pixelViewport });
      await el._renderTask.promise;
      if (renderId !== state.pdfRenderId || !el._visible) return;
      el.querySelectorAll('canvas').forEach((old) => old.remove());
      el.insertBefore(canvas, el.firstChild);
      el._rendered = true;

      try {
        el.style.setProperty('--scale-factor', state.pdfScale);
        const textLayer = document.createElement('div');
        textLayer.className = 'textLayer';
        textLayer.addEventListener('mousedown', () => textLayer.classList.add('selecting'));
        el.appendChild(textLayer);
        const textDivs = [];
        el._textTask = pdfjsLib.renderTextLayer({ textContentSource: await page.getTextContent(), container: textLayer, viewport: cssViewport, textDivs });
        await el._textTask.promise;
        const end = document.createElement('div');
        end.className = 'endOfContent';
        textLayer.appendChild(end);
        if (renderId === state.pdfRenderId && el._visible) tools.pageRendered(el, textDivs);
        const annotations = await page.getAnnotations({ intent: 'display' });
        if (renderId === state.pdfRenderId && el._visible) el.appendChild(buildLinkLayer(annotations, cssViewport));
      } catch (error) {
        if (!isCancellation(error)) console.error(error);
      }
    } catch (error) {
      if (!isCancellation(error)) console.error(error);
    } finally {
      el._rendering = false;
      el._renderTask = null;
      // Scrolled away and back while the cancelled render was unwinding.
      if (!el._rendered && el._visible && el._retry && renderId === state.pdfRenderId) { el._retry = false; renderPdfPageInto(el, renderId); }
    }
  }

  function releasePdfPage(el) {
    if (el._renderTask) { el._retry = true; el._renderTask.cancel(); }
    if (el._textTask) { try { el._textTask.cancel(); } catch (_) { /* already finished */ } el._textTask = null; }
    el._textDivs = null;
    el.querySelectorAll('canvas, .textLayer, .link-layer, .find-layer').forEach((node) => {
      if (node.tagName === 'CANVAS') { node.width = 0; node.height = 0; }
      node.remove();
    });
    el._rendered = false;
  }

  async function renderPdf(keepScroll) {
    const doc = state.pdfDoc;
    if (!doc) return;
    const renderId = ++state.pdfRenderId;
    const preview = $('preview-container');
    const container = $('pdf-pages');
    const ratio = keepScroll && preview.scrollHeight ? preview.scrollTop / preview.scrollHeight : 0;
    if (state.observer) state.observer.disconnect();

    const first = await doc.getPage(1);
    if (renderId !== state.pdfRenderId) return;
    const base = first.getViewport({ scale: 1 });
    // Snap the page box to whole device pixels so the canvas maps 1:1 and stays sharp.
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(base.width * computeScale(base, preview) * dpr) / dpr;
    state.pdfScale = width / base.width;
    const height = Math.round(base.height * state.pdfScale * dpr) / dpr;

    const fragment = document.createDocumentFragment();
    // Old canvases stay up, stretched, until the new render is ready, so recompiling never flashes white.
    const previous = state.pageEls;
    previous.forEach((el) => { el._visible = false; if (el._renderTask) el._renderTask.cancel(); if (el._textTask) { el._textTask.cancel(); el._textTask = null; } });
    state.pageEls = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const el = document.createElement('div');
      el.className = 'pdf-page';
      el.dataset.page = String(n);
      el.style.width = width + 'px';
      el.style.height = height + 'px';
      const stale = previous[n - 1] && previous[n - 1].querySelector('canvas');
      if (stale) el.appendChild(stale);
      fragment.appendChild(el);
      state.pageEls.push(el);
    }
    container.replaceChildren(fragment);
    container.classList.remove('hidden');
    $('preview-placeholder').classList.add('hidden');
    $('page-total').textContent = doc.numPages;

    state.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        entry.target._visible = entry.isIntersecting;
        if (entry.isIntersecting) renderPdfPageInto(entry.target, renderId); else releasePdfPage(entry.target);
      }
    }, { root: preview, rootMargin: '1400px 0px' });
    state.pageEls.forEach((el) => state.observer.observe(el));

    preview.scrollTop = ratio * preview.scrollHeight;
    updatePageIndicator();
    syncZoomSelect();
  }

  function updatePageIndicator() {
    if (!state.pageEls.length) return;
    const preview = $('preview-container');
    const probe = preview.scrollTop + preview.clientHeight / 3;
    let current = 1;
    for (let i = 0; i < state.pageEls.length; i++) {
      if (state.pageEls[i].offsetTop <= probe) current = i + 1; else break;
    }
    state.page = current;
    if (document.activeElement !== $('page-input')) $('page-input').value = current;
  }

  function goToPage(n) {
    if (!state.pageEls.length) return;
    const page = Math.min(state.pageEls.length, Math.max(1, n));
    $('preview-container').scrollTop = state.pageEls[page - 1].offsetTop - 12;
    state.page = page;
    $('page-input').value = page;
  }

  function setZoom(mode, value) {
    state.pdfMode = mode;
    if (mode === 'custom') state.zoom = Math.min(4, Math.max(0.25, value));
    refreshPdf();
  }

  function refreshPdf() {
    return renderPdf(true).catch((error) => { if (!isCancellation(error)) showPdfProblem(error); });
  }

  function showPreviewMessage(title, text) {
    $('preview-title').textContent = title;
    $('preview-text').textContent = text;
    $('preview-placeholder').classList.remove('hidden');
    $('pdf-pages').classList.add('hidden');
  }

  function showPdfProblem(error) {
    const reason = error && error.name === 'InvalidPDFException' ? 'The PDF is damaged or incomplete. Recompile to replace it.'
      : error && error.name === 'PasswordException' ? 'The PDF is password protected.' : errorText(error);
    closePdf();
    showPreviewMessage('The PDF could not be shown', reason);
    log('PDF preview: ' + reason, 'error');
  }

  // Invalidates every load and render in flight before the document goes away.
  function closePdf() {
    state.pdfLoadId++;
    state.pdfRenderId++;
    if (state.observer) { state.observer.disconnect(); state.observer = null; }
    state.pageEls.forEach((el) => { el._visible = false; releasePdfPage(el); });
    state.pageEls = [];
    const doc = state.pdfDoc;
    state.pdfDoc = null;
    state.pdfPath = null;
    if (doc) doc.destroy().catch(() => {});
    $('pdf-pages').replaceChildren();
    $('btn-download-pdf').disabled = true;
    $('page-total').textContent = '0';
    $('page-input').value = '0';
    showPreviewMessage('No PDF yet', 'Recompile to build your document.');
  }

  async function loadPdf(pdfPath) {
    const loadId = ++state.pdfLoadId;
    let doc = null;
    try {
      const [data] = await Promise.all([api().readPdf(pdfPath), initPdfWorker()]);
      if (loadId !== state.pdfLoadId) return;
      doc = await pdfjsLib.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
      if (loadId !== state.pdfLoadId) { doc.destroy().catch(() => {}); return; }
      const old = state.pdfDoc;
      state.pdfDoc = doc;
      state.pdfPath = pdfPath;
      $('btn-download-pdf').disabled = false;
      await renderPdf(true);
      if (old) old.destroy().catch(() => {});
      tools.pdfLoaded();
      if (loadId === state.pdfLoadId) log('PDF ready: ' + doc.numPages + ' page' + (doc.numPages === 1 ? '' : 's'), 'success');
    } catch (error) {
      if (loadId === state.pdfLoadId && !isCancellation(error)) showPdfProblem(error);
    }
  }

  // ---------------------------------------------------------------------------
  // Compile + issues
  // ---------------------------------------------------------------------------
  function parseIssues(output) {
    const text = String(output || '');
    const issues = [];
    // TeX prints "(path" when it opens a file and ")" when it closes it, so a stack tells us where we are.
    const open = [];
    const trackFiles = (line) => {
      for (const m of line.matchAll(/\(((?:[A-Za-z]:)?[^()"<>|*?:]*?\.(?:tex|sty|cls|bib|bbl|aux|toc|out|def|cfg|clo|fd|ltx|ldf|lof|lot|nav|snm|tikz))(?![\w.])|\(|\)/g)) {
        if (m[0] === ')') open.pop(); else open.push(m[1] ? m[1].trim() : null);
      }
    };
    const currentFile = () => { for (let i = open.length - 1; i >= 0; i--) if (open[i] && /\.(tex|bib|sty|cls|tikz)$/i.test(open[i])) return open[i]; return null; };
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!/^(!|l\.\d+|\s)/.test(line) && !/Warning:/.test(line)) trackFiles(line);
      if (line.startsWith('!')) {
        let lineNo = null;
        for (let j = i + 1; j < Math.min(lines.length, i + 12); j++) {
          const m = lines[j].match(/^l\.(\d+)/);
          if (m) { lineNo = Number(m[1]); break; }
        }
        let message = line.replace(/^!\s*/, '');
        // TeX names the culprit only on the source line: it is the last command before the break.
        if (/^Undefined control sequence/.test(message)) {
          const source = lines.slice(i + 1, i + 12).find((l) => /^l\.\d+/.test(l));
          const command = source && source.match(/\\[a-zA-Z@]+(?=[^\\]*$)/);
          if (command) message = 'Undefined command ' + command[0];
        }
        issues.push({ kind: 'error', message, line: lineNo, file: currentFile() });
      } else {
        const w = line.match(/(?:LaTeX|Package \w+|Class \w+) Warning:\s*(.*?)(?: on input line (\d+))?\.?$/);
        // Shell escape is off on purpose unless the document needs it, so that notice is noise.
        if (w && !/Shell escape feature is not enabled/i.test(w[1])) issues.push({ kind: 'warning', message: w[1], line: w[2] ? Number(w[2]) : null, file: currentFile() });
      }
    }
    // Reruns repeat the same message.
    const seen = new Set();
    return issues.filter((i) => { const key = [i.kind, i.message, i.line, i.file].join('|'); return !seen.has(key) && seen.add(key); });
  }

  async function resolveIssuePath(file) {
    if (!file) return state.mainFile ? await api().pathJoin(state.projectRoot, state.mainFile) : null;
    // TeX mixes slashes, so settle on the spelling the open tabs use: two names for one file would mean two copies of it.
    const full = await api().pathResolve(/^([A-Za-z]:)?[\\/]/.test(file) ? file : await api().pathJoin(state.projectRoot, file.replace(/^\.[\\/]/, '')));
    const same = (p) => norm(p).toLowerCase() === norm(full).toLowerCase();
    return [...state.files.keys()].find(same) || (state.allFiles.find((f) => same(f.path)) || {}).path || full;
  }

  async function applyMarkers(issues) {
    if (state.editorType !== 'monaco') return;
    for (const f of state.files.values()) if (f.model) window.monaco.editor.setModelMarkers(f.model, 'latex', []);
    for (const issue of issues) {
      if (!issue.line) continue;
      const path = await resolveIssuePath(issue.file);
      const file = path && state.files.get(path);
      if (!file || !file.model || issue.line > file.model.getLineCount()) continue;
      // Underline just the command when TeX names it, not the whole line.
      const named = (issue.message.match(/^Undefined command (\\[a-zA-Z@]+)/) || [])[1];
      const at = named ? file.model.getLineContent(issue.line).search(new RegExp('\\' + named + '(?![a-zA-Z@])')) : -1;
      const existing = window.monaco.editor.getModelMarkers({ resource: file.model.uri, owner: 'latex' });
      window.monaco.editor.setModelMarkers(file.model, 'latex', existing.concat([{
        severity: issue.kind === 'error' ? window.monaco.MarkerSeverity.Error : window.monaco.MarkerSeverity.Warning,
        message: issue.message, startLineNumber: issue.line, startColumn: at < 0 ? file.model.getLineFirstNonWhitespaceColumn(issue.line) || 1 : at + 1, endLineNumber: issue.line, endColumn: at < 0 ? file.model.getLineMaxColumn(issue.line) : at + 1 + named.length,
      }]));
    }
  }

  function renderIssues(issues) {
    const target = $('issues-content');
    const errors = issues.filter((i) => i.kind === 'error').length;
    const warnings = issues.length - errors;
    $('error-badge').textContent = errors + (errors === 1 ? ' error' : ' errors');
    $('error-badge').classList.toggle('hidden', errors === 0);
    $('warning-badge').textContent = warnings + (warnings === 1 ? ' warning' : ' warnings');
    $('warning-badge').classList.toggle('hidden', warnings === 0);
    setLogSummary(errors ? 'error' : warnings ? 'warn' : 'ok', errors ? 'Build failed' : warnings ? 'Built with warnings' : 'Build succeeded');
    if (!errors && state.logAuto) { state.logAuto = false; setLogOpen(false); }
    if (!issues.length) { target.innerHTML = '<div class="log-empty">No errors or warnings.</div>'; return; }
    if (errors && !state.quietBuild) { if (!$('log-panel').classList.contains('open')) state.logAuto = true; showLogTab('issues'); }
    target.innerHTML = '';
    $('log-scroll').scrollTop = 0;
    [...issues].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'error' ? -1 : 1)).forEach((issue) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'issue';
      el.innerHTML = '<span class="log-dot ' + (issue.kind === 'error' ? 'error' : 'warn') + '" title="' + issue.kind + '"></span><span class="issue-msg">' + escapeHtml(issue.message) + '</span><span class="issue-loc">' +
        escapeHtml([issue.file ? baseName(issue.file) : '', issue.line ? 'line ' + issue.line : ''].filter(Boolean).join(', ')) + '</span>';
      el.onclick = async () => { const p = await resolveIssuePath(issue.file); if (p) openFile(p, issue.line); };
      target.appendChild(tools.decorateIssue(el, issue));
    });
  }

  function setCompileStatus(text, kind) {
    const el = $('compile-status');
    el.textContent = text;
    el.className = 'compile-status' + (kind ? ' ' + kind : '');
  }

  function startStatusTimer() {
    clearInterval(state.statusTimer);
    const began = Date.now();
    state.stage = 'Compiling';
    state.statusTimer = setInterval(() => setCompileStatus(state.stage + ' · ' + Math.floor((Date.now() - began) / 1000) + 's'), 250);
    setCompileStatus(state.stage + ' · 0s');
  }

  function stopStatusTimer() { clearInterval(state.statusTimer); state.statusTimer = null; }

  const STAGES = { start: 'Compiling', latex: 'LaTeX pass', bibtex: 'Running BibTeX', biber: 'Running Biber', repair: 'Repairing MiKTeX' };

  function onCompileProgress({ stage, detail }) {
    state.stage = (STAGES[stage] || 'Compiling') + (stage === 'latex' ? ' ' + detail : '');
  }

  function seconds(ms) { return (ms / 1000).toFixed(1) + 's'; }

  // Shared by manual compiles and agent builds so both update the log, markers and PDF identically.
  async function presentCompileResult(result) {
    appendLog(result.stdout, 'info');
    appendLog(result.stderr, 'error');
    const issues = parseIssues((result.stdout || '') + '\n' + (result.stderr || ''));
    if (result.missingDependency === 'gnuplot') issues.unshift({ kind: 'error', message: 'This document needs gnuplot, which is not installed. Open Menu, then Check LaTeX setup.', line: null, file: null });
    else if (!result.success && !issues.some((i) => i.kind === 'error')) issues.unshift({ kind: 'error', message: result.firstError ? result.firstError.message : 'LaTeX stopped without producing a PDF. See the raw log.', line: result.firstError ? result.firstError.line : null, file: null });
    renderIssues(issues);
    await applyMarkers(issues);
    const errors = issues.filter((i) => i.kind === 'error').length;
    state.lastIssues = issues.filter((i) => i.kind === 'error').slice(0, 12).map((i) => ({ message: i.message, line: i.line || null, file: i.file ? baseName(i.file) : null }));
    $('btn-fix-with-agent').classList.toggle('hidden', !errors);
    extensions.compiled({ success: Boolean(result.success), errors: state.lastIssues });

    if (result.pdfPath && (result.success || result.pdfUpdated)) await loadPdf(result.pdfPath);
    if (result.success) {
      if (result.compilerUsed && result.compilerUsed !== state.compiler && result.compilerUsed === 'xelatex') log('Retried successfully with ' + result.compilerUsed + ' for Unicode support.', 'success');
      log('Compilation successful in ' + seconds(result.durationMs) + ' (' + result.passes + ' pass' + (result.passes === 1 ? '' : 'es') + ')', 'success');
      setCompileStatus('Compiled in ' + seconds(result.durationMs), 'ok');
    } else {
      log('Compilation finished with errors', 'error');
      setCompileStatus((errors || 1) + ' error' + (errors === 1 ? '' : 's') + ' \u00b7 ' + seconds(result.durationMs || 0), 'error');
    }
  }

  // `quiet` builds run while the user is typing, so they never open the log.
  async function compile(quiet) {
    if (state.isCompiling) return;
    state.quietBuild = quiet === true;
    clearTimeout(state.autoCompileTimer);
    if (!state.projectRoot) { toast('Open a project first.'); return; }
    if (!state.mainFile && state.activePath) state.mainFile = relPath(state.activePath);
    if (!state.mainFile) { toast('Open a .tex file first.'); return; }
    const root = state.projectRoot;
    state.isCompiling = true;
    const button = $('btn-compile');
    button.disabled = true;
    button.classList.add('busy');
    $('compile-label').textContent = 'Compiling…';
    $('btn-stop').classList.remove('hidden');
    startStatusTimer();
    try {
      await saveAll(true);
      clearLog();
      setLogSummary('busy', 'Compiling\u2026');
      log('Compiling ' + state.mainFile + ' with ' + state.compiler + (state.draft ? ' (draft)' : ''), 'info');
      const result = await api().compile({
        projectRoot: state.projectRoot, mainFile: state.mainFile, compiler: state.compiler, draft: state.draft, stopOnFirstError: state.stopOnFirstError,
      });
      stopStatusTimer();
      if (root !== state.projectRoot) { setCompileStatus(''); return; } // the project was switched mid-build
      if (result.cancelled) { setCompileStatus('Stopped'); setLogSummary('', 'Stopped'); log('Compilation stopped.', 'warn'); return; }
      await presentCompileResult(result);
      return result;
    } catch (error) {
      stopStatusTimer();
      setCompileStatus('Compile failed', 'error');
      setLogSummary('error', 'Compile failed');
      log(error.message, 'error');
      showError('Compilation failed', error);
    } finally {
      state.isCompiling = false;
      button.disabled = false;
      button.classList.remove('busy');
      $('compile-label').textContent = 'Recompile';
      $('btn-stop').classList.add('hidden');
    }
  }

  function stopCompile() {
    if (!state.isCompiling) return;
    log('Stopping compilation…', 'warn');
    api().cancelCompile().catch((error) => showError('Could not stop compilation', error));
  }

  // ---------------------------------------------------------------------------
  // Layout + events
  // ---------------------------------------------------------------------------
  function applyTheme() {
    document.body.classList.toggle('theme-dark', state.dark);
    document.body.classList.toggle('theme-light', !state.dark);
    localStorage.setItem('theme', state.dark ? 'dark' : 'light');
    api().setWindowTheme(state.dark ? 'dark' : 'light').catch(() => {});
    if (state.editorType === 'monaco') window.monaco.editor.setTheme(state.dark ? 'paperkiln-dark' : 'paperkiln-light');
  }

  // Layout: one pane at a time for focused reading or writing, or both side by side.
  function setView(view) {
    if (!['editor', 'split', 'pdf'].includes(view)) view = 'split';
    state.view = view;
    localStorage.setItem('view', view);
    if (view === 'split' && shownView() !== 'split') toggleAgent(false); // asked for both panes: make room
    fitPanels();
  }
  // Split needs about 680px. Below that, with the agent open, only the editor is shown.
  function shownView() {
    if (state.view !== 'split' || !state.agentOpen) return state.view;
    return window.innerWidth - $('agent-panel').offsetWidth < 680 ? 'editor' : 'split';
  }
  function applyView() {
    const view = shownView();
    // Memoize on the view plus whether a project is open: opening or closing a project can
    // change how "pdf" view should render (the welcome screen only exists in #editor-panel)
    // without the view string itself changing.
    const key = view + ':' + Boolean(state.projectRoot);
    if (key === state.shownViewKey) return;
    state.shownViewKey = key;
    state.shownView = view;
    state.previewOpen = view !== 'editor';
    // With no project open the welcome screen lives inside #editor-panel, which must stay
    // visible even when the remembered view is "pdf" (there is no PDF yet to show instead).
    $('editor-panel').classList.toggle('hidden', view === 'pdf' && Boolean(state.projectRoot));
    $('preview-panel').classList.toggle('hidden', view === 'editor');
    $('split-divider').classList.toggle('hidden', view !== 'split');
    document.querySelectorAll('#view-switch button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    if (state.previewOpen && state.pdfDoc) setTimeout(() => refreshPdf(), 50);
    if (state.editor && view !== 'pdf') setTimeout(() => { try { state.editor.layout(); } catch (_) {} }, 50);
  }
  function togglePreview() { setView(state.shownView === 'editor' ? 'split' : 'editor'); }

  function setFormatBar(show) {
    localStorage.setItem('format', show ? '1' : '0');
    document.body.classList.toggle('hide-format', !show);
    if (state.editor) setTimeout(() => { try { state.editor.layout(); } catch (_) {} }, 30);
  }

  // Drag handles for the side panels; widths are remembered.
  function setupResizer(handle, panel, edge, min, max, key) {
    const saved = parseInt(localStorage.getItem(key), 10);
    if (saved) panel.style.width = Math.max(min, Math.min(max, saved)) + 'px';
    let dragging = false;
    handle.addEventListener('pointerdown', (e) => { dragging = true; handle.setPointerCapture(e.pointerId); document.body.classList.add('resizing-split'); });
    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = panel.getBoundingClientRect();
      const width = edge === 'left' ? e.clientX - rect.left : rect.right - e.clientX;
      panel.style.width = Math.max(min, Math.min(max, width)) + 'px';
    });
    const end = () => {
      if (!dragging) return;
      dragging = false; document.body.classList.remove('resizing-split');
      localStorage.setItem(key, String(parseInt(panel.style.width, 10)));
      fitPanels();
      if (state.pdfDoc) refreshPdf();
      if (state.editor) try { state.editor.layout(); } catch (_) {}
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', () => { panel.style.width = ''; localStorage.removeItem(key); if (state.pdfDoc) refreshPdf(); });
  }

  function setupSplit() {
    const split = $('main-split');
    const divider = $('split-divider');
    let resizing = false;
    divider.addEventListener('pointerdown', (e) => { resizing = true; divider.setPointerCapture(e.pointerId); document.body.classList.add('resizing-split'); });
    divider.addEventListener('pointermove', (e) => {
      if (!resizing) return;
      const rect = split.getBoundingClientRect();
      $('preview-panel').style.flex = '0 0 ' + Math.max(25, Math.min(70, ((rect.right - e.clientX) / rect.width) * 100)) + '%';
    });
    const end = () => { if (resizing) { resizing = false; document.body.classList.remove('resizing-split'); if (state.pdfDoc) refreshPdf(); } };
    divider.addEventListener('pointerup', end);
    divider.addEventListener('pointercancel', end);
    divider.addEventListener('dblclick', () => { $('preview-panel').style.flex = ''; if (state.pdfDoc) refreshPdf(); });
  }

  // Every panel has its own column. When the window cannot hold files, agent and a readable
  // document together, the files step aside while the agent is open and return when it closes.
  const sidebarVisible = () => !$('sidebar').classList.contains('collapsed');
  function fitPanels() {
    const width = (id, fallback) => parseInt($(id).style.width, 10) || fallback;
    const content = state.view === 'split' ? 1120 : 640;
    const tight = window.innerWidth < width('sidebar', 240) + width('agent-panel', 360) + content;
    $('sidebar').classList.toggle('collapsed', !state.sidebarOpen || (state.agentOpen && tight));
    $('btn-collapse-sidebar').classList.toggle('on', sidebarVisible());
    applyView();
  }
  function toggleSidebar() {
    state.sidebarOpen = !sidebarVisible();
    fitPanels();
    if (state.sidebarOpen && !sidebarVisible()) toggleAgent(false);
  }

  function toggleAgent(open = !state.agentOpen) {
    state.agentOpen = open;
    $('agent-panel').classList.toggle('agent-visible', open);
    $('btn-agent-toggle').classList.toggle('on', open);
    fitPanels();
    if (!open) { closeModelPicker(); return; }
    updateAgentContext();
    $('agent-input').focus();
    if (!picker.models.length && !picker.loading) loadModels(false);
  }

  function setupEvents() {
    const guard = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch((e) => showError('Action failed', e));

    $('btn-collapse-sidebar').onclick = toggleSidebar;
    $('btn-open-project').onclick = guard(openProject);
    $('btn-new-template').onclick = openTemplatePicker;
    $('btn-import-zip').onclick = guard(importZip);
    $('btn-template-cancel').onclick = () => $('template-overlay').classList.add('hidden');
    $('template-overlay').addEventListener('click', (e) => { if (e.target.id === 'template-overlay') $('template-overlay').classList.add('hidden'); });
    window.addEventListener('focus', () => { renderTree(); scheduleIndex(); }); // pick up files changed in other programs
    const setFilter = (open) => {
      $('side-search').classList.toggle('hidden', !open);
      $('btn-filter').setAttribute('aria-expanded', String(open));
      if (open) $('file-search').focus(); else if ($('file-search').value) { $('file-search').value = ''; renderTree(); }
    };
    $('btn-filter').onclick = () => setFilter($('side-search').classList.contains('hidden'));
    $('file-search').onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setFilter(false); } };
    const setOutline = (open) => {
      $('outline-section').classList.toggle('closed', !open);
      $('btn-outline').setAttribute('aria-expanded', String(open));
      localStorage.setItem('outline', open ? '1' : '0');
    };
    $('btn-outline').onclick = () => setOutline($('outline-section').classList.contains('closed'));
    setOutline(localStorage.getItem('outline') !== '0');
    window.addEventListener('resize', fitPanels);
    $('btn-new-file').onclick = () => createItem('file');
    $('btn-new-folder').onclick = () => createItem('folder');
    $('file-search').oninput = debounce(() => renderTree(), 120);

    $('btn-compile').onclick = guard(compile);
    const menuButton = (id, items, align) => { $(id).onclick = (e) => { e.stopPropagation(); closeModelPicker(); showMenu($(id), items(), align); }; };
    menuButton('btn-compile-options', buildMenuItems, 'right');
    menuButton('btn-project', projectMenuItems);
    menuButton('status-compiler', compilerItems, 'right');
    $('btn-preview-compile').onclick = guard(compile);
    $('btn-palette').onclick = openPalette;
    $('palette-input').oninput = renderPalette;
    $('palette-overlay').onclick = (e) => { if (e.target === $('palette-overlay')) closePalette(); };
    $('palette-input').onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); movePalette(palette.cursor + (e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Enter' && palette.rows[palette.cursor]) { e.preventDefault(); palette.rows[palette.cursor].click(); }
    };
    $('btn-stop').onclick = stopCompile;
    document.querySelectorAll('#view-switch button').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
    $('btn-agent-toggle').onclick = () => toggleAgent();
    $('btn-agent-settings').onclick = () => openAgentSettings().catch((error) => showError('Agent settings failed', error));
    $('btn-agent-close').onclick = () => toggleAgent(false);
    $('btn-model').onclick = (e) => { e.stopPropagation(); if ($('model-picker').classList.contains('hidden')) openModelPicker(); else closeModelPicker(); };
    $('btn-model-refresh').onclick = () => loadModels(true);
    $('model-search').oninput = renderModels;
    $('model-search').onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveModelCursor(picker.cursor + (e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (picker.rows[picker.cursor]) picker.rows[picker.cursor].click(); }
    };
    $('model-filters').querySelectorAll('[data-filter]').forEach((b) => { b.onclick = () => { picker.filter = b.dataset.filter; renderModels(); $('model-search').focus(); }; });
    document.addEventListener('mousedown', (e) => { if (!$('model-picker').contains(e.target) && !$('btn-model').contains(e.target)) closeModelPicker(); });
    $('agent-provider').onchange = (e) => { $('agent-base-url').value = e.target.value === 'custom' ? '' : e.target.value; syncProviderFields(); (e.target.value === 'custom' ? $('agent-base-url') : $('agent-api-key')).focus(); };
    $('agent-base-url').oninput = syncProviderFields;
    $('btn-agent-stop').onclick = () => { if (state.agentRunId) { setAgentStatus('Stopping\u2026', true); api().agentCancel(state.agentRunId).catch(() => {}); } };
    $('btn-agent-new').onclick = resetAgentChat;
    $('btn-fix-with-agent').onclick = (e) => {
      e.stopPropagation();
      toggleAgent(true);
      submitAgentPrompt('Fix the build errors in this project. Compile, read the errors, fix their causes, and recompile until the build succeeds.');
    };
    $('btn-agent-settings-cancel').onclick = () => $('agent-settings-overlay').classList.add('hidden');
    $('btn-agent-clear-key').onclick = () => {
      api().agentSetConfig({ clearApiKey: true, baseUrl: $('agent-base-url').value.trim(), model: state.agentModel }).then((config) => {
        settingsConfig = config;
        $('agent-api-key').value = '';
        syncProviderFields();
        $('agent-settings-status').textContent = 'Key removed.';
        picker.models = [];
      }).catch((error) => { $('agent-settings-status').textContent = errorText(error); });
    };
    $('btn-dependency-gnuplot').onclick = () => state.platform === 'win32' ? installDependency('gnuplot') : openDependencyPage('gnuplot');
    $('btn-dependency-latex').onclick = () => state.platform === 'win32' ? installDependency('latex') : openDependencyPage('latex');
    $('btn-dependency-continue').onclick = () => $('dependency-overlay').classList.add('hidden');
    $('btn-dependency-recheck').onclick = () => checkDependencies(true).catch((error) => { $('dependency-status-message').textContent = error.message || String(error); });
    $('agent-settings-form').onsubmit = (e) => {
      e.preventDefault();
      const before = settingsConfig.baseUrl;
      const baseUrl = $('agent-base-url').value.trim();
      api().agentSetConfig({ apiKey: $('agent-api-key').value.trim(), baseUrl, model: state.agentModel }).then((config) => {
        $('agent-settings-overlay').classList.add('hidden');
        $('agent-api-key').value = '';
        picker.models = [];
        loadModels(true);
        toggleAgent(true);
        // A model ID from one provider rarely exists on another, so ask for a new choice.
        if (config.baseUrl !== before) openModelPicker();
      }).catch((error) => { $('agent-settings-status').textContent = errorText(error); });
    };
    $('agent-composer').onsubmit = (e) => { e.preventDefault(); submitAgentPrompt($('agent-input').value); };
    $('agent-input').oninput = (e) => { e.target.style.height = 'auto'; e.target.style.height = Math.min(200, e.target.scrollHeight) + 'px'; };
    $('agent-input').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitAgentPrompt($('agent-input').value); }
    };
    document.querySelectorAll('.agent-chip').forEach((chip) => { chip.onclick = () => submitAgentPrompt(chip.dataset.agentPrompt); });
    $('btn-download-pdf').onclick = guard(async () => {
      if (!state.pdfPath) return;
      const target = await api().saveFile(await api().pathJoin(await api().getPath('downloads'), baseName(state.pdfPath)));
      if (target) { await api().copyFile({ src: state.pdfPath, dest: target }); toast('PDF saved.'); }
    });

    $('btn-clear-log').onclick = clearLog;
    $('btn-copy-log').onclick = () => navigator.clipboard.writeText($('log-content').innerText).then(() => toast('Log copied.'));
    const toggleLog = (e) => { e.stopPropagation(); setLogOpen(!$('log-panel').classList.contains('open')); };
    $('log-summary').onclick = toggleLog;
    $('tab-issues').onclick = (e) => { e.stopPropagation(); showLogTab('issues'); };
    $('tab-raw').onclick = (e) => { e.stopPropagation(); showLogTab('raw'); };
    // Escape closes the topmost layer only.
    window.addEventListener('keydown', (e) => {
      const menu = $('context-menu');
      if (!menu.classList.contains('hidden') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const buttons = [...menu.querySelectorAll('button')];
        buttons[(buttons.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
        return;
      }
      if (e.key !== 'Escape') return;
      if (!$('model-picker').classList.contains('hidden')) { closeModelPicker(); $('agent-input').focus(); return; }
      const layer = ['context-menu', 'error-overlay', 'palette-overlay', 'modal-overlay', ...tools.overlays, ...extensions.overlays, 'template-overlay', 'agent-settings-overlay', 'dependency-overlay'].find((id) => !$(id).classList.contains('hidden'));
      if (layer) { $(layer).classList.add('hidden'); return; }
      if (document.activeElement === document.body || $('log-panel').contains(document.activeElement)) setLogOpen(false);
    });

    document.querySelectorAll('.et-btn').forEach((b) => { b.onclick = () => toolbarAction(b.dataset.action); });
    $('et-heading').onchange = (e) => {
      if (e.target.value) insertSnippet('\\' + e.target.value + '{${TM_SELECTED_TEXT:$1}}');
      e.target.value = '';
    };

    $('btn-page-prev').onclick = () => goToPage(state.page - 1);
    $('btn-page-next').onclick = () => goToPage(state.page + 1);
    $('page-input').onkeydown = (e) => { if (e.key === 'Enter') { goToPage(parseInt(e.target.value, 10) || 1); e.target.blur(); } };
    $('zoom-select').onchange = (e) => {
      if (e.target.value === 'fit-width' || e.target.value === 'fit-page') setZoom(e.target.value);
      else if (e.target.value !== 'custom') setZoom('custom', parseFloat(e.target.value));
    };
    $('btn-zoom-in').onclick = () => setZoom('custom', state.pdfScale * 1.2);
    $('btn-zoom-out').onclick = () => setZoom('custom', state.pdfScale / 1.2);

    const preview = $('preview-container');
    let ticking = false;
    preview.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; updatePageIndicator(); }); } });
    preview.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom('custom', state.pdfScale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
    const refit = debounce(() => { if (state.pdfDoc && state.pdfMode !== 'custom') refreshPdf(); }, 200);
    let lastWidth = 0;
    new ResizeObserver(() => { const w = preview.clientWidth; if (Math.abs(w - lastWidth) > 2) { lastWidth = w; refit(); } }).observe(preview);

    // Re-render at the new pixel density when the window moves between displays or the OS scale changes.
    const watchDpr = () => {
      matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)').addEventListener('change', () => { if (state.pdfDoc) refreshPdf(); watchDpr(); }, { once: true });
    };
    watchDpr();
    document.addEventListener('mouseup', () => document.querySelectorAll('.textLayer.selecting').forEach((layer) => layer.classList.remove('selecting')));

    document.addEventListener('click', () => $('context-menu').classList.add('hidden'));
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return; // already handled by the editor
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's') { e.preventDefault(); saveFile(state.activePath).catch((err) => showError('Save failed', err)); }
      else if (key === 'enter') { e.preventDefault(); compile(); }
      else if (key === 'o') { e.preventDefault(); openProject().catch((err) => showError('Open failed', err)); }
      else if (key === 'p' && !e.shiftKey) { e.preventDefault(); openPalette(); }
      else if (key === 'w') { e.preventDefault(); closeTab(state.activePath).catch((err) => showError('Could not close the file', err)); }
      else if (key === 'p' && e.shiftKey) { e.preventDefault(); togglePreview(); }
      else if (key === 'a' && e.shiftKey) { e.preventDefault(); toggleAgent(); }
      else if (key === 'e' && e.shiftKey) { e.preventDefault(); toggleSidebar(); }
      else if (key === 'q') { e.preventDefault(); api().quit(); }
      else if (key === 'j') { e.preventDefault(); setLogOpen(!$('log-panel').classList.contains('open')); }
    });
    $('btn-error-dismiss').onclick = () => $('error-overlay').classList.add('hidden');
    $('btn-error-retry').onclick = () => saveAll(true).catch(() => {}).then(() => location.reload());
    window.addEventListener('error', (e) => { if (!/ResizeObserver loop/.test(e.message)) showError('Something went wrong', e.error || e.message); });
    window.addEventListener('unhandledrejection', (e) => { if (isCancellation(e.reason)) e.preventDefault(); else showError('Something went wrong', e.reason); });

    try { api().on('latex:progress', onCompileProgress); } catch (_) { /* preload bridge unavailable */ }
    try { api().on('agent:progress', (activity) => { if (activity.runId === state.agentRunId) updateAgentLive(activity); }); } catch (_) { /* preload bridge unavailable */ }

    try { api().on('app:flush', () => saveAll(true).then(() => api().flushed(), (error) => api().flushed(errorText(error)))); } catch (_) { /* preload bridge unavailable */ }

    setInterval(() => saveAll(true).catch(() => {}), 20000);
  }

  // Initialize the PDF.js worker from a blob URL so it works reliably both in
  // development (loose files) and when packaged inside an asar archive, where
  // relative file:// worker URLs can fail to load.
  let pdfWorkerReady = null;
  function initPdfWorker() {
    pdfWorkerReady = pdfWorkerReady || fetch(new URL('pdf.worker.min.js', window.location.href).href)
      .then((response) => response.blob())
      .then((blob) => { pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([blob], { type: 'text/javascript' })); })
      .catch((error) => { console.error('PDF worker:', error); pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js'; });
    return pdfWorkerReady;
  }

  // ---------------------------------------------------------------------------
  // Updates
  // ---------------------------------------------------------------------------
  const update = { state: { status: 'idle' }, timer: null, seconds: 0, waiting: false, postponed: false };
  const updateVisible = ['available', 'downloading', 'ready', 'installing', 'error'];
  const megabytes = (bytes) => Math.max(1, Math.round((bytes || 0) / 1e6));

  // Release notes arrive as HTML from GitHub. Only their text is used.
  function updateNotes(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    const items = [...doc.querySelectorAll('li')].map((li) => li.textContent);
    const lines = (items.length ? items : doc.body.textContent.split('\n')).map((line) => line.replace(/\s+/g, ' ').trim());
    return lines.filter((line) => line && !/^full changelog/i.test(line)).slice(0, 6).map((line) => (line.length > 170 ? line.slice(0, 168).trimEnd() + '\u2026' : line));
  }

  function placeUpdateCard() {
    const card = $('update-card');
    const anchor = $('btn-update').getBoundingClientRect();
    card.style.top = anchor.bottom + 8 + 'px';
    card.style.left = Math.max(8, Math.min(anchor.right - card.offsetWidth, window.innerWidth - card.offsetWidth - 8)) + 'px';
  }

  function showUpdateCard(open) {
    $('update-card').classList.toggle('hidden', !open);
    $('btn-update').setAttribute('aria-expanded', String(open));
    if (open) placeUpdateCard();
  }

  function renderUpdate() {
    const s = update.state;
    const visible = updateVisible.includes(s.status);
    $('btn-update').classList.toggle('hidden', !visible);
    if (!visible) { showUpdateCard(false); return; }
    const downloading = s.status === 'downloading';
    const percent = Math.floor(s.percent || 0);
    const text = {
      available: ['Paperkiln ' + s.version + ' is available', 'You have ' + s.current + (s.size ? '. The download is ' + megabytes(s.size) + ' MB.' : '.'), 'Update'],
      downloading: ['Downloading Paperkiln ' + s.version, megabytes(s.transferred) + ' of ' + megabytes(s.total) + ' MB. You can keep working.', percent + '%'],
      ready: ['Paperkiln ' + s.version + ' is ready', update.postponed ? 'It installs when you close Paperkiln, or you can restart now.' : update.waiting ? 'Restarting once the current ' + (state.agentBusy ? 'agent task' : 'build') + ' finishes.' : 'Saving your work and restarting in ' + update.seconds + '\u2026', 'Restart to update'],
      installing: ['Installing Paperkiln ' + s.version, 'Paperkiln closes now and opens again by itself.', 'Installing'],
      error: ['The update didn\u2019t go through', (s.error || 'The download stopped.') + ' You still have ' + s.current + '.', 'Update'],
    }[s.status];
    $('update-title').textContent = text[0];
    if ($('update-detail').textContent !== text[1]) $('update-detail').textContent = text[1];
    $('update-detail').setAttribute('aria-live', downloading ? 'off' : 'polite');
    $('update-label').textContent = text[2];
    $('btn-update').style.setProperty('--done', downloading ? percent : 100);
    $('update-notes').replaceChildren(...(s.status === 'available' ? updateNotes(s.notes) : []).map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    $('update-progress').classList.toggle('hidden', !downloading);
    $('update-progress').setAttribute('aria-valuenow', percent);
    $('update-progress').style.setProperty('--part', (s.percent || 0) / 100);
    const go = { available: s.installable ? 'Upgrade' : 'Get the new version', ready: 'Restart now', error: 'Try again' }[s.status];
    $('btn-update-go').classList.toggle('hidden', !go);
    $('btn-update-go').textContent = go || '';
    const later = { available: 'Later', downloading: 'Cancel', ready: update.postponed ? '' : 'Later', error: 'Later' }[s.status];
    $('btn-update-later').classList.toggle('hidden', !later);
    $('btn-update-later').textContent = later || '';
    $('btn-update-notes').classList.toggle('hidden', s.status === 'installing');
    $('btn-update-notes').textContent = s.status === 'error' ? 'Download it yourself' : 'Release notes';
    $('btn-update-close').classList.toggle('hidden', s.status === 'installing');
    if (!$('update-card').classList.contains('hidden')) placeUpdateCard();
  }

  function onUpdateState(next) {
    const before = update.state;
    update.state = next;
    if (next.status === 'ready' && before.status !== 'ready') { update.postponed = false; startUpdateCountdown(); showUpdateCard(true); }
    renderUpdate();
    // Each new version opens the notice by itself once. After that the button in the top bar is enough.
    if (next.status === 'available' && before.status !== 'available' && before.status !== 'downloading' && localStorage.getItem('updateSeen') !== next.version) {
      localStorage.setItem('updateSeen', next.version);
      showUpdateCard(true);
    }
    if (next.status === 'error') showUpdateCard(true);
  }

  function startUpdateCountdown() {
    clearInterval(update.timer);
    update.seconds = 5;
    const busy = () => state.isCompiling || state.agentBusy;
    update.waiting = busy();
    update.timer = setInterval(() => {
      if (busy()) { update.waiting = true; update.seconds = 5; }
      else if (update.waiting) update.waiting = false;
      else if (--update.seconds <= 0) { installUpdate(); return; }
      renderUpdate();
    }, 1000);
  }

  async function installUpdate() {
    clearInterval(update.timer);
    try {
      await saveAll(true);
      localStorage.setItem('afterUpdate', JSON.stringify({ from: update.state.current, root: state.projectRoot, file: state.activePath }));
      await api().updateInstall();
    } catch (error) {
      update.postponed = true;
      renderUpdate();
      showError('Could not save your work, so the update is on hold', error);
    }
  }

  async function checkForUpdate() {
    toast('Checking for updates\u2026');
    try {
      const result = await api().updateCheck();
      if (updateVisible.includes(result.status)) { onUpdateState(result); showUpdateCard(true); }
      else if (result.status === 'unsupported') toast('Updates only work in the installed app.');
      else toast('You have the latest version, ' + result.current + '.');
    } catch (_) { toast('Could not reach GitHub to check for updates.'); }
  }

  // After an upgrade, put the user back where they were.
  async function resumeAfterUpdate() {
    const saved = localStorage.getItem('afterUpdate');
    if (!saved) return;
    localStorage.removeItem('afterUpdate');
    const { from, root, file } = JSON.parse(saved);
    if (root && await api().exists(root)) {
      await loadProject(root);
      if (file && await api().exists(file)) await openFile(file);
    }
    const { current } = await api().updateState();
    if (current !== from) toast('Paperkiln is now version ' + current + '.');
  }

  function setupUpdates() {
    $('btn-update').onclick = () => showUpdateCard($('update-card').classList.contains('hidden'));
    // Closing the card during the countdown also holds the restart: nothing should close unseen.
    const dismiss = () => {
      if (update.state.status === 'ready') { clearInterval(update.timer); update.postponed = true; renderUpdate(); }
      showUpdateCard(false);
    };
    $('btn-update-close').onclick = dismiss;
    $('update-card').onkeydown = (e) => { if (e.key === 'Escape') { dismiss(); $('btn-update').focus(); } };
    $('btn-update-notes').onclick = () => api().openExternal(update.state.releases);
    $('btn-update-later').onclick = () => {
      if (update.state.status === 'downloading') api().updateCancel();
      else dismiss();
    };
    $('btn-update-go').onclick = () => {
      if (update.state.status === 'ready') installUpdate();
      else if (!update.state.installable) api().openExternal(update.state.releases);
      else api().updateDownload();
    };
    window.addEventListener('resize', () => { if (!$('update-card').classList.contains('hidden')) placeUpdateCard(); });
    try { api().on('update:state', onUpdateState); } catch (_) { /* preload bridge unavailable */ }
    api().updateState().then(onUpdateState).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  const tools = window.createTools({
    $, state, api, escapeHtml, icon, toast, showError, errorText, baseName, extOf, relPath, debounce, TEXT_EXT, fileText, openFile, saveFile, compile, setView, goToPage,
    buildIndex, renderTree, insertSnippet, openPrompt, showMenu, toggleAgent, toggleSidebar, submitAgentPrompt, resolveIssuePath, commandNames: COMMANDS.map(([name]) => name), environmentNames: ENVIRONMENTS, onSidePanel: (panel) => extensions.setPanel(panel),
  });
  const extensions = window.createExtensions({
    $, state, api, icon, toast, showError, errorText, showMenu, debounce, extOf, relPath, openFile, compile, setView, renderMarkdown, toggleSidebar, sidebarVisible,
    readText: tools.readText, writeText: tools.writeText, toggleSearch: tools.toggleSearch, refreshFiles: async () => { await renderTree(); scheduleIndex(); },
  });

  async function init() {
    try {
      initPdfWorker();
      showEmptyEditor();
      fitPanels();
      setSplash(20, 'Connecting…');
      state.platform = await api().platform();
      if (state.platform === 'win32') {
        $('btn-dependency-latex').textContent = 'Install with WinGet';
        $('btn-dependency-gnuplot').textContent = 'Install with WinGet';
      }
      setSplash(45, 'Loading editor…');
      await initMonaco();
      tools.setupEditor();
      $('editor-loading').classList.add('hidden');
      applyTheme();
      setSplash(80, 'Preparing workspace…');
      setupSplit();
      setupEvents();
      tools.setupEvents();
      extensions.setup();
      setCompiler(state.compiler);
      updateAgentContext();
      setView(state.view);
      setFormatBar(localStorage.getItem('format') === '1');
      setupResizer($('sidebar-resizer'), $('sidebar'), 'left', 180, 420, 'w:sidebar');
      setupResizer($('agent-resizer'), $('agent-panel'), 'right', 300, 640, 'w:agent');
      finishSplash();
      setupUpdates();
      resumeAfterUpdate().catch((error) => console.warn('Could not reopen the project:', error));
      api().agentGetConfig().then((config) => { picker.baseUrl = config.baseUrl; if (!state.agentModel) setAgentModel(config.model); }).catch(() => {});
      checkDependencies(true).catch((error) => console.warn('Dependency check failed:', error));
    } catch (error) {
      setSplash(100, 'Something went wrong');
      $('editor-loading').classList.add('hidden');
      setTimeout(finishSplash, 600);
      showError('Startup failed', error);
    }
  }

  init();
})();
