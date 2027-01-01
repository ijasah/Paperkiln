/**
 * Paperkiln - Settings from LeafCraft
 * The app was called LeafCraft before 1.3, and Electron names the settings folder after the app.
 * On the first start, copy what matters from the old folder. The old folder is left alone.
 */

const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// "Local State" holds the key that unlocks the saved API keys, so it has to travel with them.
const KEEP = ['Local State', 'Local Storage', 'Preferences', 'agent-config.json'];

function bringOldSettings() {
  const to = app.getPath('userData');
  const from = path.join(app.getPath('appData'), 'LeafCraft');
  try {
    if (path.basename(to) !== 'Paperkiln' || !fs.existsSync(from)) return;
    if (KEEP.some((name) => fs.existsSync(path.join(to, name)))) return;
    fs.mkdirSync(to, { recursive: true });
    for (const name of KEEP) {
      const source = path.join(from, name);
      if (fs.existsSync(source)) fs.cpSync(source, path.join(to, name), { recursive: true, filter: (file) => path.basename(file) !== 'LOCK' });
    }
  } catch (error) {
    console.error('Could not copy the LeafCraft settings:', error.message);
  }
}

module.exports = { bringOldSettings };
