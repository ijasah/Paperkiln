/**
 * Paperkiln - Extension manifests: what an extension adds and what it may do.
 */

const fs = require('fs');
const path = require('path');

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const MENUS = ['editor/context', 'file/context', 'project', 'view/title'];
const ICONS = ['agent', 'search', 'play', 'file', 'folder', 'refresh', 'download', 'plus', 'check', 'settings', 'ul', 'ol', 'image', 'table', 'quote', 'layout', 'find', 'sync', 'present', 'link', 'extensions'];

const PERMISSIONS = {
  'project.read': 'Read the files in the project you have open',
  'project.write': 'Change files in the project you have open',
  compile: 'Build your project',
  agent: 'Give the agent new tools',
};

function describePermission(permission) {
  if (permission.startsWith('network:')) return 'Send and receive data from ' + permission.slice(8).replace(/^\*\./, 'any site under ');
  return PERMISSIONS[permission];
}

const fail = (message) => { throw new Error(message); };
const text = (value, field, max, required) => {
  if (value === undefined || value === null || value === '') return required ? fail(`"${field}" is missing from package.json.`) : '';
  if (typeof value !== 'string') fail(`"${field}" must be text.`);
  return value.slice(0, max);
};
const list = (value, field, max = 100) => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`"${field}" must be a list.`);
  return value.slice(0, max);
};
// Keeps every path an extension names inside its own folder.
function inside(root, relative) {
  const base = path.resolve(root);
  const target = path.resolve(base, String(relative));
  if (target !== base && !target.startsWith(base + path.sep)) fail('"' + relative + '" is outside the extension folder.');
  return target;
}

const versionParts = (version) => String(version).split('-')[0].split('.').map(Number);
function compareVersions(a, b) {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
// Supports "1.3.0", ">=1.3.0" and "^1.3.0".
function supports(range, appVersion) {
  const m = String(range || '').trim().match(/^(\^|>=)?\s*(\d+\.\d+\.\d+)$/);
  if (!m) fail('"engines.paperkiln" must look like "^1.3.0".');
  return compareVersions(appVersion, m[2]) >= 0 && (m[1] === '>=' || versionParts(appVersion)[0] === versionParts(m[2])[0]);
}

function readSettings(configuration) {
  const properties = (configuration && configuration.properties) || {};
  return Object.entries(properties).slice(0, 60).map(([key, p]) => {
    if (!/^[\w.-]{1,60}$/.test(key)) fail(`The setting name "${key}" is not valid.`);
    if (!['boolean', 'string', 'number'].includes(p.type)) fail(`The setting "${key}" needs the type boolean, string or number.`);
    const fallback = { boolean: false, string: '', number: 0 }[p.type];
    return {
      key, type: p.type, title: text(p.title, key + '.title', 80) || key, description: text(p.description, key + '.description', 300),
      options: Array.isArray(p.enum) ? p.enum.slice(0, 40).map(String) : null,
      minimum: typeof p.minimum === 'number' ? p.minimum : null, maximum: typeof p.maximum === 'number' ? p.maximum : null,
      default: typeof p.default === p.type ? p.default : fallback,
    };
  });
}

function checkSetting(setting, value) {
  if (typeof value !== setting.type) fail(`"${setting.title}" has the wrong kind of value.`);
  if (setting.options && !setting.options.includes(value)) fail(`"${setting.title}" must be one of its options.`);
  if (setting.type === 'number') {
    if (!Number.isFinite(value)) fail(`"${setting.title}" must be a number.`);
    if (setting.minimum !== null) value = Math.max(setting.minimum, value);
    if (setting.maximum !== null) value = Math.min(setting.maximum, value);
  }
  return setting.type === 'string' ? value.slice(0, 4000) : value;
}

function readManifest(folder, appVersion) {
  const file = path.join(folder, 'package.json');
  if (!fs.existsSync(file)) fail('This is not a Paperkiln extension: it has no package.json.');
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (error) { fail('package.json could not be read: ' + error.message); }
  if (!NAME.test(raw.name || '')) fail('"name" may only use lowercase letters, numbers and hyphens.');
  if (!NAME.test(raw.publisher || '')) fail('"publisher" may only use lowercase letters, numbers and hyphens.');
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(raw.version || '')) fail('"version" must look like 1.0.0.');
  if (!raw.engines || !raw.engines.paperkiln) fail('This is not a Paperkiln extension: "engines.paperkiln" is missing.');
  if (!supports(raw.engines.paperkiln, appVersion)) fail(`This extension needs Paperkiln ${raw.engines.paperkiln}. You have ${appVersion}.`);

  const main = text(raw.main, 'main', 200);
  if (main && !fs.existsSync(inside(folder, main))) fail(`The main file "${main}" is missing.`);
  const permissions = [...new Set(list(raw.permissions, 'permissions', 30).map(String))];
  for (const p of permissions) {
    if (p.startsWith('network:') ? !HOST.test(p.slice(8)) : !Object.hasOwn(PERMISSIONS, p)) fail(`The permission "${p}" is not known.`);
  }

  const c = raw.contributes || {};
  const owned = (id, kind) => (String(id).startsWith(raw.name + '.') && /^[\w.-]{3,100}$/.test(id) ? String(id) : fail(`The ${kind} "${id}" must start with "${raw.name}.".`));
  const commands = list(c.commands, 'commands').map((x) => ({ id: owned(x.command, 'command'), title: text(x.title, 'command title', 80, true), icon: ICONS.includes(x.icon) ? x.icon : 'extensions', when: text(x.when, 'when', 200) }));
  const known = (id) => (commands.some((x) => x.id === id) ? id : fail(`"${id}" is used but not listed in "commands".`));
  const menus = {};
  for (const [where, items] of Object.entries(c.menus || {})) {
    if (!MENUS.includes(where)) fail(`The menu "${where}" is not known. Use ${MENUS.join(', ')}.`);
    menus[where] = list(items, where, 20).map((x) => ({ command: known(x.command), when: text(x.when, 'when', 200), view: text(x.view, 'view', 100) }));
  }
  const tools = list(c.agentTools, 'agentTools', 20).map((x) => {
    if (!/^[a-z][a-z0-9_]{1,30}$/.test(x.name || '')) fail(`The agent tool name "${x.name}" may only use lowercase letters, numbers and underscores.`);
    const parameters = x.parameters && x.parameters.type === 'object' ? x.parameters : { type: 'object', properties: {} };
    return { name: x.name, title: text(x.title, 'tool title', 80) || x.name, description: text(x.description, 'tool description', 600, true), parameters };
  });
  if (tools.length && !permissions.includes('agent')) fail('Agent tools need the "agent" permission.');
  const contributes = {
    commands, menus,
    keybindings: list(c.keybindings, 'keybindings', 40).map((x) => ({ command: known(x.command), key: text(x.key, 'key', 40, true).toLowerCase(), when: text(x.when, 'when', 200) })),
    views: list(c.views, 'views', 10).map((x) => ({ id: owned(x.id, 'view'), name: text(x.name, 'view name', 40, true), type: x.type === 'html' ? 'html' : 'list', icon: ICONS.includes(x.icon) ? x.icon : 'extensions', empty: text(x.empty, 'empty', 200) })),
    settings: readSettings(c.configuration),
    templates: list(c.templates, 'templates', 60).map((x) => {
      const dir = text(x.path, 'template path', 200, true);
      if (!fs.existsSync(inside(folder, dir)) || !fs.statSync(inside(folder, dir)).isDirectory()) fail(`The template folder "${dir}" is missing.`);
      const name = text(x.name, 'template name', 60, true);
      return { name, description: text(x.description, 'template description', 160), group: text(x.group, 'template group', 40), path: dir, folder: (text(x.folder, 'template folder', 60) || name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).replace(/[\\/:*?"<>|]/g, '-') };
    }),
    snippets: list(c.snippets, 'snippets', 300).map((x) => ({ label: text(x.label, 'snippet label', 60, true), description: text(x.description, 'snippet description', 120), body: text(Array.isArray(x.body) ? x.body.join('\n') : x.body, 'snippet body', 8000, true) })),
    agentTools: tools,
  };
  if (!main && (commands.length || contributes.views.length || tools.length)) fail('Commands, views and agent tools need a "main" file.');
  return {
    id: raw.publisher + '.' + raw.name, name: raw.name, publisher: raw.publisher, version: raw.version,
    displayName: text(raw.displayName, 'displayName', 60) || raw.name, description: text(raw.description, 'description', 240),
    license: text(raw.license, 'license', 60), homepage: /^https:\/\//.test(raw.homepage || '') ? raw.homepage.slice(0, 300) : '',
    icon: text(raw.icon, 'icon', 200), main, permissions, contributes,
    activationEvents: list(raw.activationEvents, 'activationEvents', 30).map(String),
  };
}

module.exports = { readManifest, describePermission, checkSetting, compareVersions, inside };
