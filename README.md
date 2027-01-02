<img src="assets/icon.svg" width="88" alt="">

# Paperkiln

**The LaTeX editor with an agent that fixes broken builds.** The agent reads the error, edits the file, and compiles again to check. Paperkiln is free and open source, and builds your PDF with MiKTeX or TeX Live on your own computer.

[Download for Windows](https://github.com/ijasah/Paperkiln/releases/latest) · [Website](https://ijasah.github.io/Paperkiln/)

> Paperkiln was called LeafCraft before version 1.3. Installed copies upgrade in place and keep their settings.

## Features

**The agent**

- Edits files, compiles, reads the LaTeX errors and fixes them until the build passes. Every change comes with a diff and a **Revert** button.
- Works on a selection: improve the writing, correct the grammar, make it shorter, or ask anything (`Ctrl+K`).
- Uses the provider and model you choose, including local ones.

**Writing**

- Monaco editor (the VS Code engine) with highlighting, folding, multi-cursor and completion for commands, labels, citations and files
- Math preview above the formula you are typing, including your own macros
- Spell check in American or British English that skips commands and math. Right-click a word for corrections.
- Add a reference from a DOI, an arXiv link or a title. The entry goes into your `.bib` file and `\cite` into your text.
- Hover a `\cite` or `\ref` to see what it points to, and `Ctrl`+click to go there
- Search and replace across the project, with regular expressions
- File history on your own disk, with compare and restore
- Word count, outline, command palette, autosave, dark and light themes

**Extensions**

- Add commands, side panels, templates, snippets and agent tools from the marketplace (`Ctrl+Shift+X`), or [make your own](https://ijasah.github.io/Paperkiln/extensions/)
- Each extension runs apart from the editor, and can only do what you approve when you install it

**Building and the PDF**

- pdfLaTeX, XeLaTeX and LuaLaTeX with your own TeX installation, and optional building as you type
- Jump from the source to the PDF and back (SyncTeX)
- Errors link to their line. Common ones, such as a missing package or a mistyped command, have a one-click fix.
- Find in the PDF, zoom, and present slides full screen
- 18 templates: papers for IEEE, ACM, Elsevier, Springer and APS, theses, reports, books, homework, exams, slides, posters, letters and CVs
- Import and export projects as ZIP
- One-click updates on Windows

## Getting Started

### 1. Prerequisites

- **Node.js** (v22.12 or newer) — [nodejs.org](https://nodejs.org)
- **A LaTeX distribution** — install one of these (required to compile `.tex` → `.pdf`):
  - **Windows:** MiKTeX or TeX Live
  - **macOS:** MacTeX
  - **Linux:** TeX Live (`texlive-full`)

Make sure `pdflatex` (or `xelatex`/`lualatex`) is available in your system `PATH`.

The Windows installer has a **You need these** step. If MiKTeX (or TeX Live) or gnuplot is missing, it offers to download and install it with WinGet; untick anything you don't want. In-app upgrades never install anything else.

On first launch, Paperkiln checks for LaTeX and gnuplot. If either is missing, a setup assistant opens with the correct installation option for your platform. On Windows, **Install with WinGet** uses the verified official package IDs `MiKTeX.MiKTeX` and `gnuplot.gnuplot`; macOS and Linux open the official download pages. Return to Paperkiln and click **Check again** after installation. Paperkiln never runs a third-party installer silently or modifies the system without the user's approval.

**Optional but recommended — gnuplot:** documents that use pgfplots' `\addplot gnuplot {...}` need the [gnuplot](https://gnuplot.info) program (free & open source). On your own computer, install it once:

- **Windows:** [gp604-win64-clang.exe](https://sourceforge.net/projects/gnuplot/files/gnuplot/6.0.4/gp604-win64-clang.exe/download) (default install path is fine)
- **macOS:** `brew install gnuplot`
- **Linux:** `sudo apt install gnuplot` (or your distro's package manager)

The app detects gnuplot automatically (including non-PATH installs under `Program Files`) and passes its directory to the compiler, so no restart is needed after installing. If a document uses `\addplot gnuplot` and gnuplot is missing, the app fails fast with a clear message instead of a cryptic pgfplots error.

### 2. Install & Run

```bash
# Clone or copy this folder, then:
cd Paperkiln
npm install
npm start
```

Or run directly:
```bash
npx electron .
```

### 3. First Use

1. Click **Open folder** and select/create a project folder.
2. A `main.tex` will be auto-detected, or create one with **New File**.
3. Edit LaTeX in the editor on the left.
4. Click **Recompile** (or `Ctrl+Enter`) to build the PDF.
5. The preview appears on the right; use **Download PDF** to save it.

### 4. Configure the Agent

Open a project folder first, then open the agent with `Ctrl+Shift+A` or the chat button in the top bar. If no project is open, the agent panel provides an **Open project** button. Click the gear in the agent header to configure the provider directly inside Paperkiln:

- **Provider**: pick a preset (OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Ollama, LM Studio) or **Other**.
- **API key**: stored separately for each provider. Local providers need none.
- **Base URL**: `https://api.openai.com/v1`, or the base URL for another OpenAI-compatible service.

Choose the model from the menu under the chat box. The list comes live from your provider.

For OpenRouter, use a base URL such as `https://openrouter.ai/api/v1`, a model available to your account, and an API key with available credits. A successful connection does not guarantee that the selected model request is funded.

The API key is encrypted with Electron's secure storage and is never returned to the renderer. Environment variables remain supported for headless or preconfigured launches:

```powershell
$env:PAPERKILN_AGENT_API_KEY = "your-api-key"
$env:PAPERKILN_AGENT_MODEL = "your-model"
# Optional for compatible providers:
$env:PAPERKILN_AGENT_BASE_URL = "https://api.openai.com/v1"
npm start
```

The agent is restricted to the active project directory. Its tools are `list_files`, `read_file` (with line ranges), `search_files`, `edit_file` (exact, unique replacement), `write_file`, and `compile_project`.

Builds run inside the app and return structured errors to the model, so a failed build is fixed and recompiled automatically (up to 5 builds per request). Any edit that is not followed by a compile is verified with an automatic build. Each reply shows its actions, a line-level diff per file with **Open** and **Revert**, and a **Stop** button cancels a run. **Fix with agent** appears in the build log whenever a compile fails.

Paperkiln currently uses a native OpenAI-compatible tool loop in the Electron main process rather than the Deep Agents SDK. It follows the same core boundaries: explicit workspace tools, project-root path containment, bounded tool turns, and a compile tool that hands control back to the local LaTeX pipeline. This keeps the app local-first and avoids adding a cloud agent runtime dependency.

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Enter` | Recompile |
| `Ctrl+P` | Go to file or command |
| `Ctrl+W` | Close tab |
| `Ctrl+Shift+F` | Search and replace in project |
| `Ctrl+F` | Find in the file, or in the PDF when it has focus |
| `Ctrl+Alt+J` | Show the cursor position in the PDF |
| Double-click the PDF | Go to the source of that spot (`Ctrl`+click in PDF view) |
| `Ctrl+.` | Suggest fixes for a typo or an error |
| `Ctrl+K` | Ask the agent about the selection |
| `F5` | Present full screen |
| `Ctrl+J` | Show or hide build log |
| `Ctrl+Shift+P` | Show or hide PDF |
| `Ctrl+B` / `Ctrl+I` | Bold / italic |
| `Ctrl+S` | Save current file |
| `Ctrl+O` | Open project folder |
| `Ctrl+Shift+A` | Open Paperkiln Agent |
| `Ctrl+Shift+X` | Extensions |
| `Ctrl+scroll` | Zoom the PDF |

## Project Structure

```
paperkiln/
├── electron-main.js      # Main process (IPC, compilation, file system)
├── updater.js            # Checks for and installs new versions
├── migrate.js            # Brings settings over from LeafCraft
├── workbench.js          # PDF sync, file history, spelling, reference lookup
├── extensions.js         # Installs and runs extensions, and checks their permissions
├── extension-manifest.js # Reads an extension's package.json
├── extension-host/       # The isolated page and worker that extensions run in
├── extensions/           # Extensions made here
├── preload.js            # Secure context bridge (contextBridge)
├── package.json          # App manifest & scripts
├── renderer/
│   ├── index.html        # UI layout
│   ├── main.js           # Renderer logic (editor, file tree, compile, preview)
│   ├── tools.js          # Writing tools (find, search, math preview, fixes, presenting)
│   ├── extensions.js     # Side rail, marketplace and everything extensions show
│   ├── templates.js      # Project templates
│   └── styles.css        # Custom styles
├── scripts/              # Icons and the Windows installer
└── docs/                 # Project page
```

## How It Works

- **Main process** (`electron-main.js`) exposes safe APIs via `contextBridge` and `ipcMain`. It handles LaTeX compilation using Node `child_process` to spawn `pdflatex`/`xelatex`/`lualatex` locally.
- **Renderer** (`renderer/main.js`) initializes Monaco Editor, renders the project file tree, manages tabs, talks to PDF.js for preview rendering, and parses compile logs for errors.
- **No Paperkiln server, account or tracking.** Projects stay on your disk. File history is kept in the app's data folder, up to 80 versions per file. The app contacts GitHub to check for updates, your chosen provider when you use the agent, and doi.org, arXiv or Crossref when you look up a reference. It reads the extension list from GitHub when you open Extensions, and at start if you installed any from it. Extensions can contact only the sites you approved.

## Building for Distribution

```bash
npm run icons   # regenerate PNG, ICO, and ICNS application icons
npm run pack   # unpacked build
npm run dist   # current-platform installers (via electron-builder)
npm run dist:win   # Windows NSIS installer + ZIP
npm run dist:mac   # macOS DMG + ZIP
npm run dist:linux # Linux AppImage + DEB
```

Every push to `main` that changes the app runs `.github/workflows/release.yml`, which builds the Windows installer and ZIP and publishes them as a new GitHub Release.

The generated installers are currently unsigned. For production distribution, add an Apple Developer certificate and notarization secrets for macOS, and an Authenticode certificate for Windows. These can be added to the workflow without changing the app code.

## License

[MIT](LICENSE). Bundled software keeps its own licenses, listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

Paperkiln is not affiliated with or endorsed by Overleaf.
