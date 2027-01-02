# Make a Paperkiln extension

Add commands, side panels, templates, snippets and agent tools to Paperkiln. This guide takes you from an empty folder to a published extension.

You need a recent version of Paperkiln (1.3.10 or newer) and a little JavaScript. An extension that only adds templates or snippets needs no code at all.

## Your first extension

You'll make **Word Goal**, which shows how close you are to a word count at the bottom of the window.

### 1. Create the folder

Make a folder called `word-goal` and put two files in it.

The first file, `package.json`, says what the extension is called, what it may do and what it adds:

```json
{
  "name": "word-goal",
  "publisher": "your-name",
  "displayName": "Word Goal",
  "version": "1.0.0",
  "description": "Shows how far you are from your word goal.",
  "engines": { "paperkiln": "^1.3.0" },
  "main": "main.js",
  "activationEvents": ["onProject"],
  "permissions": ["project.read"],
  "contributes": {
    "commands": [
      { "command": "word-goal.show", "title": "Show progress", "when": "projectOpen" }
    ],
    "configuration": {
      "properties": {
        "goal": {
          "type": "number",
          "default": 3000,
          "minimum": 1,
          "title": "Words to write"
        }
      }
    }
  }
}
```

The second file, `main.js`, is the code:

```js
const { commands, editor, settings, window } = require('paperkiln');

async function update() {
  if (!(await editor.getActiveFile())) return 0;
  const words = (await editor.getText()).split(/\s+/).filter(Boolean).length;
  const goal = settings.get('goal');
  await window.setStatus(`${words} / ${goal}`, { command: 'word-goal.show' });
  return words;
}

exports.activate = ({ subscriptions }) => {
  subscriptions.push(
    commands.register('word-goal.show', async () => {
      const left = settings.get('goal') - (await update());
      window.showMessage(left > 0 ? `${left} words to go.` : 'You reached your goal.');
    }),
    editor.onDidChangeText(update),
    editor.onDidChangeActive(update),
    settings.onDidChange(update),
  );
  return update();
};
```

Paperkiln calls `activate` when the extension starts. Whatever you put in `subscriptions` is cleaned up when it stops.

### 2. Load it

1. In Paperkiln, press `Ctrl+Shift+X` to open Extensions.
2. Open the **⋯** menu and choose **Load a folder I'm working on**.
3. Pick your `word-goal` folder, check the permissions and press **Install**.

Open a project with a `.tex` file. The count appears at the bottom of the window, and clicking it runs your command.

### 3. Change it

Edit `main.js`, then open the extension in the Extensions panel and press **Reload**. Your folder stays where it is, and Paperkiln reads it again.

Anything you write with `console.log` appears under **Output**, along with any errors.

## Recipes

Each recipe is a complete `main.js`, with the parts of `package.json` it needs. Keep the rest of `package.json` as in the first example. They all assume the extension's `name` is `my-extension`.

### Show a list in the side panel

This lists every `TODO` in the project. Clicking one opens its line.

```json
{
  "activationEvents": ["onProject"],
  "permissions": ["project.read"],
  "contributes": {
    "views": [{
      "id": "my-extension.todos",
      "name": "To do",
      "icon": "check",
      "empty": "Open a project first."
    }]
  }
}
```

```js
const { workspace, views } = require('paperkiln');
const view = views.get('my-extension.todos');

async function refresh() {
  const found = [];
  for (const file of await workspace.files('**/*.tex')) {
    const lines = (await workspace.read(file)).split('\n');
    lines.forEach((text, i) => {
      if (!text.includes('TODO')) return;
      const line = i + 1;
      const detail = `${file}:${line}`;
      found.push({ label: text.trim(), detail, tone: 'warning', file, line });
    });
  }
  const done = [{ label: 'Nothing left to do', tone: 'ok' }];
  await view.setItems(found.length ? found : done);
  await view.setBadge(found.length ? String(found.length) : '');
}

exports.activate = ({ subscriptions }) => {
  subscriptions.push(workspace.onDidOpen(refresh), workspace.onDidSave(refresh));
  return refresh();
};
```

### Design your own panel

When a list isn't enough, give the view the type `html`. Your page and your extension talk through messages.

```json
{
  "permissions": ["project.write"],
  "contributes": {
    "views": [{
      "id": "my-extension.table",
      "name": "Table maker",
      "type": "html",
      "icon": "table"
    }]
  }
}
```

```js
const { editor, views } = require('paperkiln');
const view = views.get('my-extension.table');

const page = `
  <p>Columns <input id="columns" type="number" min="1" max="12" value="3"></p>
  <button id="add">Add table</button>
  <script>
    const columns = document.getElementById('columns');
    document.getElementById('add').onclick = () =>
      paperkiln.postMessage({ columns: Number(columns.value) });
  </script>`;

exports.activate = ({ subscriptions }) => {
  subscriptions.push(view.onMessage(({ columns }) => {
    const cells = Array.from({ length: columns }, (_, i) => '${' + (i + 1) + ':cell}');
    return editor.insertSnippet([
      '\\\\begin{tabular}{' + 'l'.repeat(columns) + '}',
      '  ' + cells.join(' & ') + ' \\\\\\\\',
      '\\\\end{tabular}',
      '$0',
    ].join('\n'));
  }));
  return view.setHtml(page);
};
```

Buttons and fields already look like the rest of Paperkiln. See [Web views](#web-views) for the colours you can use.

### Give the agent a tool

The agent decides when to use your tool from its `description`, so say what it does and what it returns.

```json
{
  "permissions": ["project.read", "agent"],
  "contributes": {
    "agentTools": [{
      "name": "count_words",
      "title": "Counting words",
      "description": "Counts the words in one file of the project. Returns the number.",
      "parameters": {
        "type": "object",
        "properties": {
          "file": { "type": "string", "description": "Path such as chapters/intro.tex" }
        },
        "required": ["file"]
      }
    }]
  }
}
```

```js
const { agent, workspace } = require('paperkiln');

exports.activate = ({ subscriptions }) => {
  subscriptions.push(agent.registerTool('count_words', async ({ file }) => {
    const words = (await workspace.read(file)).split(/\s+/).filter(Boolean).length;
    return `${file} has ${words} words.`;
  }));
};
```

### Use a website

List each site in `permissions`. Requests to any other site are refused.

```json
{
  "permissions": ["network:api.crossref.org"],
  "contributes": {
    "commands": [{ "command": "my-extension.find", "title": "Find a paper" }]
  }
}
```

```js
const { commands, net, window } = require('paperkiln');
const API = 'https://api.crossref.org/works?rows=10&query.title=';

exports.activate = ({ subscriptions }) => {
  subscriptions.push(commands.register('my-extension.find', async () => {
    const title = await window.input({ title: 'Find a paper', placeholder: 'Title' });
    if (!title) return;
    const response = await net.fetch(API + encodeURIComponent(title));
    if (!response.ok) {
      window.showError('Crossref did not answer. Try again later.');
      return;
    }
    const papers = (await response.json()).message.items;
    const paper = await window.pick(papers.map((p) => ({
      label: (p.title || ['Untitled'])[0],
      detail: p.DOI,
    })));
    if (paper) await window.openExternal('https://doi.org/' + paper.detail);
  }));
};
```

### Add templates and snippets without code

Leave out `main`, `activationEvents` and `permissions`. Put each template in its own folder inside the extension.

```json
{
  "contributes": {
    "templates": [{
      "name": "Lab report",
      "description": "Title page, method, results and references",
      "group": "My university",
      "path": "templates/lab-report",
      "folder": "lab-report"
    }],
    "snippets": [{
      "label": "units",
      "description": "A number with its unit",
      "body": "\\\\SI{${1:9.81}}{${2:\\\\metre\\\\per\\\\second\\\\squared}}$0"
    }]
  }
}
```

Typing `units` in the editor offers the snippet. Pressing `Tab` moves between the numbered places, and `$0` is where the cursor ends up. To get one LaTeX backslash, write four in JSON, because JSON and the snippet each use one to escape the other.

### More to read

The [three extensions that come from Paperkiln](https://github.com/ijasah/Paperkiln/tree/main/extensions) are complete examples you can copy from. This is Submission Check at work:

![The Submission Check extension listing problems in the side panel, with the same problems underlined in the editor](../assets/ext-panel.webp)

- **Submission Check**: a list view, problems marked in the editor, settings and an agent tool
- **Reference Check**: a web view that looks things up online and edits files
- **Submission Pack**: templates and snippets, with no code

## The package.json file

| Field | What it is |
| --- | --- |
| `name`, `publisher` | Required. Lowercase letters, numbers and hyphens, up to 40 characters. Together they identify the extension, so don't change them later |
| `version` | Required. Such as `1.0.0` |
| `engines.paperkiln` | Required. The oldest version it works with: `^1.3.0` or `>=1.3.0` |
| `displayName`, `description` | What people see in the marketplace |
| `main` | The file to run. Leave it out if there is no code |
| `icon` | A PNG, SVG or WebP in the folder, smaller than 300 KB |
| `license`, `homepage` | Shown on the extension's page. The homepage must start with `https://` |
| `permissions` | What it may do. See [Permissions](#permissions) |
| `activationEvents` | When to start it. See [When it starts](#when-it-starts) |
| `contributes` | What it adds. See [What it can add](#what-it-can-add) |

If the folder has a `README.md`, Paperkiln shows it on the extension's page.

### Permissions

People see these before they install. Ask for as few as you can: an update that asks for more needs their approval again.

![The window that asks before installing, with a list of what the extension will be able to do](../assets/ext-permissions.webp)

| Permission | Allows |
| --- | --- |
| `project.read` | Reading the open project and the editor, and marking problems |
| `project.write` | Changing text files in the project |
| `compile` | Starting a build |
| `agent` | Giving the agent tools |
| `network:api.example.com` | HTTPS requests to that site. `network:*.example.com` covers every site under it, but not `example.com` itself |

Commands, views, messages, settings and storage need no permission. An extension never gets Node.js, files outside the project, hidden files, or the API key for the agent.

### When it starts

An extension starts the first time someone uses one of its commands, views or agent tools. To start earlier, list one of these in `activationEvents`:

- `onProject`: a project is open
- `onFile:*.bib`: a file of that type is open
- `onStartup`: always. Avoid this if you can

### What it can add

| In `contributes` | Fields |
| --- | --- |
| `commands` | `command` (must start with the extension's name and a dot), `title`, `icon`, `when` |
| `menus` | `editor/context`, `file/context`, `project` and `view/title`, each a list of `{ command, when }`. The file menu passes the file's path to the command. In `view/title`, add `view` to pick one view |
| `keybindings` | `command`, `key` such as `ctrl+alt+c`, `when`. Paperkiln's own shortcuts win |
| `views` | `id` (starts like a command), `name`, `icon`, `type` (`list` or `html`), and `empty` for the text to show with no content |
| `configuration.properties` | Settings with `type` (`boolean`, `string`, `number`), `title`, `description`, `default`, `enum`, `minimum`, `maximum` |
| `templates` | `name`, `description`, `group`, `path` (a folder with the project), `folder` (the suggested name) |
| `snippets` | `label`, `description`, `body` with `${1:placeholders}`. The body can be a list of lines |
| `agentTools` | `name`, `title`, `description` and `parameters` as a JSON Schema |

Commands also appear in the command palette, `Ctrl+P`.

**Conditions.** `when` can use `projectOpen`, `pdfOpen`, `editorHasSelection` and `resourceExt`, combined with `&&`, `!`, `==` and `!=`. For example: `projectOpen && resourceExt == bib`.

**Icons.** `agent` `search` `play` `file` `folder` `refresh` `download` `plus` `check` `settings` `ul` `ol` `image` `table` `quote` `layout` `find` `sync` `present` `link` `extensions`

## API reference

`require('paperkiln')` gives you the parts below.

- Everything returns a promise, except `settings.get`, `views.get` and the functions that register something.
- Functions whose names start with `on`, and the two that register something, return an object with `dispose()`. Put it in `subscriptions`.
- File paths are relative to the project, such as `chapters/intro.tex`.
- A call without the permission it needs is refused with an error that names the permission.

### commands

| Function | What it does |
| --- | --- |
| `register(id, fn)` | Runs `fn` when someone uses the command. List it in `package.json` too |
| `execute(id, ...args)` | Runs one of your own commands |

### window

| Function | What it does |
| --- | --- |
| `showMessage(text, ...buttons)` | Shows a message with up to three buttons. Gives the one that was pressed |
| `showError(text, ...buttons)` | The same, for something that went wrong |
| `input({ title, value, placeholder, action })` | Asks for text. Gives `undefined` if cancelled. `action` is the button's label |
| `pick(items, { placeholder })` | Lets someone choose. Items are text or `{ label, detail }`. Gives the item, or `undefined` |
| `setStatus(text, { tooltip, command })` | Shows text at the bottom of the window. Use `''` to remove it |
| `openExternal(url)` | Opens an `https` link in the browser, after asking |

### editor

| Function | What it does | Permission |
| --- | --- | --- |
| `getText()` | The text of the open file | `project.read` |
| `getActiveFile()` | The path of the open file, or `null` | `project.read` |
| `getSelection()` | `{ text, startLine, startColumn, endLine, endColumn }` | `project.read` |
| `open(file, line)` | Opens a file at a line | `project.read` |
| `replaceSelection(text)` | Replaces the selected text, or inserts at the cursor | `project.write` |
| `insertSnippet(snippet)` | Inserts text with `${1:places}` to fill in | `project.write` |
| `onDidChangeActive(fn)` | Another file was opened | `project.read` |
| `onDidChangeText(fn)` | The text changed. Waits until typing pauses | `project.read` |

`getText` and `getSelection` fail when no file is open, so check `getActiveFile` first.

### workspace

| Function | What it does | Permission |
| --- | --- | --- |
| `info()` | `{ name, mainFile, activeFile }`, or `null` with no project | `project.read` |
| `files(pattern)` | The paths that match, such as `**/*.tex`. Without a pattern, all of them | `project.read` |
| `exists(file)` | Whether the file is there | `project.read` |
| `read(file)` | The text, including edits that are not saved yet | `project.read` |
| `write(file, text)` | Changes or creates a text file. The old text goes to File history | `project.write` |
| `onDidOpen(fn)` | A project was opened or closed | `project.read` |
| `onDidSave(fn)` | A file was saved | `project.read` |

### diagnostics

| Function | What it does | Permission |
| --- | --- | --- |
| `set(file, problems)` | Underlines problems in the editor. Replaces the earlier ones for that file | `project.read` |
| `clear()` | Removes all of them | |

A problem is `{ line, column, endColumn, message, severity }`. The severity is `error`, `warning` or `info`. Without columns, the whole line is marked.

### build

| Function | What it does | Permission |
| --- | --- | --- |
| `compile()` | Builds the project. Gives `{ success, errors }`, where an error is `{ message, line, file }` | `compile` |
| `onDidCompile(fn)` | A build finished. Without `project.read`, you only get `success` | |

### views

`views.get(id)` gives you a view that is listed in `package.json`.

| Function | What it does |
| --- | --- |
| `setItems(items)` | Fills a list view |
| `setHtml(html)` | Fills a web view |
| `postMessage(data)` | Sends data to the page in a web view |
| `onMessage(fn)` | Receives data from the page |
| `onDidShow(fn)` | Someone opened the view |
| `setBadge(text)` | Up to four characters on the icon. Use `''` to remove it |
| `show()` | Opens the view |

An item in a list view can have:

| Field | What it is |
| --- | --- |
| `label`, `detail` | The text, and a quieter note after it |
| `tone` | `error`, `warning` or `ok` adds a coloured dot |
| `file`, `line` | Where a click goes |
| `command`, `args` | Runs one of your commands instead |
| `children`, `open` | A group of items, and whether it starts open |

### agent

| Function | What it does | Permission |
| --- | --- | --- |
| `registerTool(name, fn)` | Runs `fn` with the agent's arguments. The agent reads what it returns | `agent` |

### net

| Function | What it does | Permission |
| --- | --- | --- |
| `fetch(url, { method, headers, body })` | Gives `{ ok, status, url, headers, text(), json() }` | `network:` and the site |

### storage and settings

| Function | What it does |
| --- | --- |
| `storage.get(key)`, `storage.set(key, value)` | Keeps data between sessions, up to 2 MB in total. Uninstalling removes it |
| `settings.get(key)` | The value of a setting from `package.json` |
| `settings.onDidChange(fn)` | Someone changed a setting |

Storage is an ordinary file on the computer, so don't keep passwords in it.

### Web views

Inside the page, use `paperkiln.postMessage(data)` and `paperkiln.onMessage(fn)` to talk to your extension.

Use the app's colours so the panel works in dark and light: `var(--text)`, `var(--muted)`, `var(--border)`, `var(--accent)`, `var(--danger)`, `var(--warn)` and `var(--ok)`. Add `class="quiet"` to a button that isn't the main one.

- A page has no internet access. Fetch in your extension and send the result over.
- Files in your folder are available at `/file/`, for example `<img src="/file/logo.png">`.
- Escape any text that comes from a file or a website before you put it in HTML.

### Limits

- `require` loads your own files and `paperkiln`. To use an npm package, bundle it into your `main` file first, for example with esbuild.
- An extension that stops responding for about 15 seconds is closed.
- A request can take 30 seconds, and the response can be up to 10 MB.
- An agent tool has 90 seconds, and the agent reads the first 24,000 characters of its answer.
- A package can be up to 30 MB.

## Publish it

An extension has its own version number and can live in its own repository. Releasing it doesn't depend on a new version of Paperkiln.

### 1. Pack it

Run these in PowerShell, inside the extension's folder:

```powershell
Compress-Archive -Path * -DestinationPath ..\word-goal.zip
```

```powershell
Rename-Item ..\word-goal.zip word-goal.pkext
```

A `.pkext` file is a ZIP file with another name. Paperkiln installs either one.

### 2. Share the file

Send the file to someone, or attach it to a GitHub release. They install it with **Install from a file** in the **⋯** menu of the Extensions panel. You don't need anyone's approval for this, but people have to install each update themselves.

### 3. List it in the marketplace

In the marketplace, people can find your extension by searching, and they get an **Update** button when you release a new version.

1. Attach the `.pkext` file to a release in your GitHub repository.
2. Get its checksum:

```powershell
(Get-FileHash ..\word-goal.pkext).Hash.ToLower()
```

3. Open a pull request to [Paperkiln's repository](https://github.com/ijasah/Paperkiln) that adds your extension to `docs/extensions/community.json`. Create the file if it isn't there yet:

```json
[{
  "id": "your-name.word-goal",
  "name": "Word Goal",
  "publisher": "your-name",
  "version": "1.0.0",
  "description": "Shows how far you are from your word goal.",
  "keywords": ["words", "count", "goal"],
  "permissions": ["project.read"],
  "url": "https://github.com/your-name/word-goal/releases/download/v1.0.0/word-goal.pkext",
  "sha256": "the checksum from step 2",
  "homepage": "https://github.com/your-name/word-goal"
}]
```

The `id` is the publisher, a dot and the name. It must match the package, and so must the version. Paperkiln refuses a download whose checksum is different.

The code is read before an extension is listed. It's easier to accept when it asks for few permissions and isn't minified.

### Release an update

1. Raise `version` in `package.json` and pack it again.
2. Attach the new file to a new release. Don't replace the old one, or its checksum stops matching.
3. Open a pull request that changes `version`, `url` and `sha256`. If the permissions changed, change those too.

### Choose a license

Your extension is yours, and it can have any license. Paperkiln has no payments or license checks, and anyone who has the file can read the code in it.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| "engines.paperkiln" is missing | The folder is not an extension, or `package.json` has no `engines` |
| The command must start with "my-extension." | Begin every command and view `id` with your extension's `name` |
| The extension did not register the command | Call `commands.register` in `activate`, with the same `id` as in `package.json` |
| `workspace.read` needs the "project.read" permission | Add it to `permissions`, then press **Reload** |
| Cannot find a module | `require` can't load npm packages or Node.js modules. Bundle what you need |
| Nothing happens when a project opens | Add `onProject` to `activationEvents` |
| A shortcut does nothing | Paperkiln may use it already. The **About** tab says so |
| It stopped responding | Look for a loop that never ends. Use the extension again to restart it |
| The download does not match its checksum | The file changed after you made the checksum. Make it again |

Still stuck? Look under **Output** first, then [open an issue](https://github.com/ijasah/Paperkiln/issues).

## Maintain the marketplace

This part is for people who look after Paperkiln's repository.

- `npm run extensions` packs everything in `extensions/` and writes the list that Paperkiln reads, including the entries in `community.json`. Push the `docs` folder to put it online. That doesn't release a new version of Paperkiln.
- `node docs/build-guide.js` turns this file into the web page.
- Read an extension's code before you list it. One that can read a project and use the internet could send that text to the sites it asks for.
