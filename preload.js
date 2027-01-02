/**
 * Paperkiln - Preload Script
 * Secure context bridge between main process and renderer.
 */

const { contextBridge, ipcRenderer } = require('electron');

// Expose protected APIs to the renderer process
contextBridge.exposeInMainWorld('electronAPI', {
  // --- Dialogs ---
  openFolder: () => ipcRenderer.invoke('dialog:open-folder'),
  selectZip: () => ipcRenderer.invoke('dialog:open-zip'),
  saveFile: (defaultPath) => ipcRenderer.invoke('dialog:save-file', { defaultPath }),

  // --- File System ---
  readDir: (dirPath) => ipcRenderer.invoke('fs:read-dir', dirPath),
  readFile: (filePath) => ipcRenderer.invoke('fs:read-file', filePath),
  readPdf: (filePath) => ipcRenderer.invoke('fs:read-pdf', filePath),
  trashPath: (targetPath) => ipcRenderer.invoke('fs:trash', targetPath),
  writeFile: ({ filePath, content, label }) => ipcRenderer.invoke('fs:write-file', { filePath, content, label }),
  createFile: ({ filePath, content }) => ipcRenderer.invoke('fs:create-file', { filePath, content }),
  deletePath: (targetPath) => ipcRenderer.invoke('fs:delete', { targetPath }),
  renamePath: (oldPath, newPath) => ipcRenderer.invoke('fs:rename', { oldPath, newPath }),
  exists: (filePath) => ipcRenderer.invoke('fs:exists', filePath),
  mkdir: (dirPath) => ipcRenderer.invoke('fs:mkdir', dirPath),
  copyFile: ({ src, dest }) => ipcRenderer.invoke('fs:copy-file', { src, dest }),
  zipProject: (options) => ipcRenderer.invoke('fs:download-zip', options),
  extractZip: ({ zipPath, destDir }) => ipcRenderer.invoke('fs:extract-zip', { zipPath, destDir }),

  // --- LaTeX ---
  getCompilers: () => ipcRenderer.invoke('latex:get-compilers'),
  installDependency: (kind) => ipcRenderer.invoke('dependencies:install', kind),

  findGnuplot: () => ipcRenderer.invoke('latex:find-gnuplot'),
  compile: (options) => ipcRenderer.invoke('latex:compile', options),
  cancelCompile: () => ipcRenderer.invoke('latex:cancel'),
  agentChat: (payload) => ipcRenderer.invoke('agent:chat', payload),
  agentGetConfig: () => ipcRenderer.invoke('agent:get-config'),
  agentSetConfig: (config) => ipcRenderer.invoke('agent:set-config', config),
  agentListModels: (options) => ipcRenderer.invoke('agent:list-models', options),
  agentSetModel: (model) => ipcRenderer.invoke('agent:set-model', model),
  agentCancel: (runId) => ipcRenderer.invoke('agent:cancel', runId),

  // --- Writing tools ---
  sourceToPdf: (options) => ipcRenderer.invoke('sync:to-pdf', options),
  pdfToSource: (options) => ipcRenderer.invoke('sync:to-source', options),
  historyList: (filePath) => ipcRenderer.invoke('history:list', filePath),
  historyRead: (filePath, id) => ipcRenderer.invoke('history:read', { filePath, id }),
  historyAdd: (filePath, content, label) => ipcRenderer.invoke('history:add', { filePath, content, label }),
  spellCheck: (words, lang) => ipcRenderer.invoke('spell:check', { words, lang }),
  spellSuggest: (word, lang) => ipcRenderer.invoke('spell:suggest', { word, lang }),
  spellLearn: (word) => ipcRenderer.invoke('spell:learn', word),
  lookupReference: (query) => ipcRenderer.invoke('refs:lookup', query),

  // --- Extensions ---
  extensions: {
    list: () => ipcRenderer.invoke('ext:list'),
    market: (refresh) => ipcRenderer.invoke('ext:market', refresh),
    prepare: (id) => ipcRenderer.invoke('ext:prepare', id),
    prepareFile: () => ipcRenderer.invoke('ext:prepare-file'),
    prepareFolder: () => ipcRenderer.invoke('ext:prepare-folder'),
    confirm: (token) => ipcRenderer.invoke('ext:confirm', token),
    discard: (token) => ipcRenderer.invoke('ext:discard', token),
    enable: (id, on) => ipcRenderer.invoke('ext:enable', id, on),
    uninstall: (id) => ipcRenderer.invoke('ext:uninstall', id),
    reload: (id) => ipcRenderer.invoke('ext:reload', id),
    details: (id) => ipcRenderer.invoke('ext:details', id),
    setSetting: (id, key, value) => ipcRenderer.invoke('ext:set-setting', id, key, value),
    command: (id, command, args) => ipcRenderer.invoke('ext:command', id, command, args),
    openView: (id, view) => ipcRenderer.invoke('ext:view-open', id, view),
    template: (id, index, destination) => ipcRenderer.invoke('ext:template', id, index, destination),
    sendView: (message) => ipcRenderer.send('ext:view-message', message),
    event: (name, data) => ipcRenderer.send('ext:event', { name, data }),
    answer: (reply) => ipcRenderer.send('ext:answer', reply),
    on: (channel, callback) => { if (/^ext:[a-z-]+$/.test(channel)) ipcRenderer.on(channel, (_, data) => callback(data)); },
  },

  // --- App ---
  quit: () => ipcRenderer.invoke('app:quit'),
  setWindowTheme: (theme) => ipcRenderer.invoke('window:theme', theme),
  flushed: (error) => ipcRenderer.send('app:flushed', error || null),

  // --- Updates ---
  updateState: () => ipcRenderer.invoke('update:get'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateCancel: () => ipcRenderer.invoke('update:cancel'),
  updateInstall: () => ipcRenderer.invoke('update:install'),

  // --- Shell ---
  openItem: (filePath) => ipcRenderer.invoke('shell:open-item', filePath),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  // --- Path helpers (renderer cannot use Node 'path' directly) ---
  pathJoin: (...segments) => {
    if (segments.some(s => s == null || typeof s !== 'string')) throw new Error('pathJoin requires string arguments');
    return ipcRenderer.invoke('path:join', ...segments);
  },
  pathBasename: (p) => {
    if (p == null || typeof p !== 'string') throw new Error('pathBasename requires a string path');
    return ipcRenderer.invoke('path:basename', p);
  },
  pathDirname: (p) => {
    if (p == null || typeof p !== 'string') throw new Error('pathDirname requires a string path');
    return ipcRenderer.invoke('path:dirname', p);
  },
  pathResolve: (p) => {
    if (p == null || typeof p !== 'string') throw new Error('pathResolve requires a string path');
    return ipcRenderer.invoke('path:resolve', p);
  },
  pathExtname: (p) => {
    if (p == null || typeof p !== 'string') throw new Error('pathExtname requires a string path');
    return ipcRenderer.invoke('path:extname', p);
  },

  // --- System ---
  getPath: (name) => ipcRenderer.invoke('app:get-path', name),
  platform: () => ipcRenderer.invoke('platform:get'),

  // --- Events ---
  on: (channel, callback) => {
    const validChannels = ['latex:progress', 'agent:progress', 'app:flush', 'update:state'];
    if (validChannels.includes(channel)) {
      ipcRenderer.on(channel, (_, ...args) => callback(...args));
    }
  },
});
