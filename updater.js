/**
 * LeafCraft - Updates
 * Looks for a newer GitHub release, downloads it when asked, and installs it.
 * The renderer draws whatever state this module sends over "update:state".
 */

const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { autoUpdater, CancellationToken } = require('electron-updater');

const RELEASES = 'https://github.com/ijasah/LeafCraft/releases/latest';
const CHECK_EVERY = 4 * 60 * 60 * 1000;
const RETRY_AFTER = 5 * 60 * 1000;

function explain(error) {
  const message = String((error && error.message) || error).split('\n')[0];
  if (/net::|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN/i.test(message)) return 'The connection dropped.';
  if (/sha512|checksum/i.test(message)) return 'The download arrived damaged, so it was not installed.';
  if (/ENOSPC/i.test(message)) return 'There is not enough free disk space.';
  return message.slice(0, 160);
}

function setupUpdater({ getWindow, beforeInstall }) {
  let state = { status: 'idle', current: app.getVersion(), releases: RELEASES };
  let checking = null;
  let download = null;
  let lastCheck = 0;

  // The ZIP build has nothing to upgrade in place, so it is sent to the download page.
  const installed = app.isPackaged && (process.platform !== 'win32'
    || fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall ' + app.getName() + '.exe')));

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true; // covers "Later" after the download has finished
  autoUpdater.logger = null;

  const set = (patch) => {
    state = { ...state, ...patch };
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('update:state', state);
    return state;
  };

  async function check() {
    if (!app.isPackaged) return { ...state, status: 'unsupported' };
    if (download || state.status === 'ready' || state.status === 'installing') return state;
    checking = checking || (async () => {
      try {
        const result = await autoUpdater.checkForUpdates();
        lastCheck = Date.now();
        const info = result && result.updateInfo;
        if (!info || !result.isUpdateAvailable) return set({ status: 'current' });
        const file = (info.files || []).find((f) => /\.exe$/i.test(f.url)) || (info.files || [])[0];
        return set({ status: 'available', version: info.version, size: file && file.size, notes: typeof info.releaseNotes === 'string' ? info.releaseNotes : '', installable: installed, error: null });
      } finally { checking = null; }
    })();
    return checking;
  }

  autoUpdater.on('error', () => {}); // every call below reports its own failure
  autoUpdater.on('download-progress', (p) => {
    if (download) set({ status: 'downloading', percent: p.percent, transferred: p.transferred, total: p.total });
  });

  ipcMain.handle('update:get', () => state);
  ipcMain.handle('update:check', check);
  ipcMain.handle('update:download', async () => {
    if (!installed || download || !['available', 'error'].includes(state.status)) return state;
    download = new CancellationToken();
    set({ status: 'downloading', percent: 0, transferred: 0, total: state.size, error: null });
    const token = download;
    try {
      await autoUpdater.downloadUpdate(token);
      download = null;
      return set({ status: 'ready' });
    } catch (error) {
      download = null;
      if (token.cancelled) return set({ status: 'available' });
      return set({ status: 'error', error: explain(error) });
    }
  });
  ipcMain.handle('update:cancel', () => { if (download) download.cancel(); });
  // The renderer saves every open file before it calls this.
  ipcMain.handle('update:install', () => {
    if (state.status !== 'ready') return state;
    set({ status: 'installing' });
    setTimeout(() => { beforeInstall(); autoUpdater.quitAndInstall(true, true); }, 400);
    return state;
  });

  if (!app.isPackaged) return;
  // Being offline is not worth interrupting anyone for, so a failed check just tries again soon.
  let timer = null;
  const quietly = async () => {
    clearTimeout(timer);
    let wait = CHECK_EVERY;
    try { await check(); } catch { wait = RETRY_AFTER; }
    clearTimeout(timer);
    timer = setTimeout(quietly, wait);
  };
  timer = setTimeout(quietly, 4000);
  // Timers stop while the computer sleeps, so look again when the window comes back.
  app.on('browser-window-focus', () => { if (lastCheck && Date.now() - lastCheck > CHECK_EVERY) quietly(); });
}

module.exports = { setupUpdater };
