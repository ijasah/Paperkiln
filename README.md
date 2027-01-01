# LeafCraft

A polished, free, local-first **Electron-based LaTeX editor** that runs entirely on your machine.

## Features

- **Monaco Editor** (VS Code engine) with file tabs, LaTeX syntax highlighting, autocomplete, multi-cursor, and bracket matching
- **Command palette** (`Ctrl+P`) to jump to any file or run any command
- **PDF.js preview** with live compilation, zoom, and side-by-side view
- **Local LaTeX compilation** via pdfLaTeX / XeLaTeX / LuaLaTeX (no server, no internet needed)
- **Error log parsing** — click errors to jump to the source line
- **Project file tree** — create, open, rename, delete files and folders
- **Auto-save** (20s, and when you switch projects or quit) + manual save (`Ctrl+S`)
- **Dark / Light themes**
- **Build log panel** with error counts
- **LeafCraft Agent** — streaming project chat that edits files, compiles, reads LaTeX errors and fixes them until the build passes, with line-level diffs and one-click revert
- **Auto-compile on save** (optional, in the app menu)
- **Download compiled PDF**
- **Model picker in chat** — search every model your provider offers, filter to free ones, and switch at any time
- **Sample LaTeX template** included
- **One-click updates** — the installed Windows app checks GitHub for a newer release, then downloads and installs it when you click **Upgrade** and reopens your project

## Getting Started

### 1. Prerequisites

- **Node.js** (v18 or newer) — [nodejs.org](https://nodejs.org)
- **A LaTeX distribution** — install one of these (required to compile `.tex` → `.pdf`):
  - **Windows:** MiKTeX or TeX Live
  - **macOS:** MacTeX
  - **Linux:** TeX Live (`texlive-full`)

Make sure `pdflatex` (or `xelatex`/`lualatex`) is available in your system `PATH`.

The Windows installer has a **You need these** step. If MiKTeX (or TeX Live) or gnuplot is missing, it offers to download and install it with WinGet; untick anything you don't want. In-app upgrades never install anything else.

On first launch, LeafCraft checks for LaTeX and gnuplot. If either is missing, a setup assistant opens with the correct installation option for your platform. On Windows, **Install with WinGet** uses the verified official package IDs `MiKTeX.MiKTeX` and `gnuplot.gnuplot`; macOS and Linux open the official download pages. Return to LeafCraft and click **Check again** after installation. LeafCraft never runs a third-party installer silently or modifies the system without the user's approval.

**Optional but recommended — gnuplot:** documents that use pgfplots' `\addplot gnuplot {...}` need the [gnuplot](https://gnuplot.info) program (free & open source). Overleaf ships gnuplot preinstalled on its compile servers, so documents exported from Overleaf that use it compile there without any setup — locally, install it once:

- **Windows:** [gp604-win64-clang.exe](https://sourceforge.net/projects/gnuplot/files/gnuplot/6.0.4/gp604-win64-clang.exe/download) (default install path is fine)
- **macOS:** `brew install gnuplot`
- **Linux:** `sudo apt install gnuplot` (or your distro's package manager)

The app detects gnuplot automatically (including non-PATH installs under `Program Files`) and passes its directory to the compiler, so no restart is needed after installing. If a document uses `\addplot gnuplot` and gnuplot is missing, the app fails fast with a clear message instead of a cryptic pgfplots error.

### 2. Install & Run

```bash
# Clone or copy this folder, then:
cd leafcraft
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

Open a project folder first, then open the agent with `Ctrl+Shift+A` or the chat button in the top bar. If no project is open, the agent panel provides an **Open project** button. Click the gear in the agent header to configure the provider directly inside LeafCraft:

- **Provider**: pick a preset (OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Ollama, LM Studio) or **Other**.
- **API key**: stored separately for each provider. Local providers need none.
- **Base URL**: `https://api.openai.com/v1`, or the base URL for another OpenAI-compatible service.

Choose the model from the menu under the chat box. The list comes live from your provider.

For OpenRouter, use a base URL such as `https://openrouter.ai/api/v1`, a model available to your account, and an API key with available credits. A successful connection does not guarantee that the selected model request is funded.

The API key is encrypted with Electron's secure storage and is never returned to the renderer. Environment variables remain supported for headless or preconfigured launches:

```powershell
$env:LEAFCRAFT_AGENT_API_KEY = "your-api-key"
$env:LEAFCRAFT_AGENT_MODEL = "your-model"
# Optional for compatible providers:
$env:LEAFCRAFT_AGENT_BASE_URL = "https://api.openai.com/v1"
npm start
```

The agent is restricted to the active project directory. Its tools are `list_files`, `read_file` (with line ranges), `search_files`, `edit_file` (exact, unique replacement), `write_file`, and `compile_project`.

Builds run inside the app and return structured errors to the model, so a failed build is fixed and recompiled automatically (up to 5 builds per request). Any edit that is not followed by a compile is verified with an automatic build. Each reply shows its actions, a line-level diff per file with **Open** and **Revert**, and a **Stop** button cancels a run. **Fix with agent** appears in the build log whenever a compile fails.

LeafCraft currently uses a native OpenAI-compatible tool loop in the Electron main process rather than the Deep Agents SDK. It follows the same core boundaries: explicit workspace tools, project-root path containment, bounded tool turns, and a compile tool that hands control back to the local LaTeX pipeline. This keeps the app local-first and avoids adding a cloud agent runtime dependency.

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Enter` | Recompile |
| `Ctrl+P` | Go to file or command |
| `Ctrl+W` | Close tab |
| `Ctrl+J` | Show or hide build log |
| `Ctrl+Shift+P` | Show or hide PDF |
| `Ctrl+B` / `Ctrl+I` | Bold / italic |
| `Ctrl+S` | Save current file |
| `Ctrl+O` | Open project folder |
| `Ctrl+Shift+A` | Open LeafCraft Agent |
| `Ctrl+scroll` | Zoom the PDF |

## Project Structure

```
overleaf-electron/
├── electron-main.js      # Main process (IPC, compilation, file system)
├── preload.js            # Secure context bridge (contextBridge)
├── package.json          # App manifest & scripts
├── renderer/
│   ├── index.html        # UI layout
│   ├── main.js           # Renderer logic (editor, file tree, compile, preview)
│   └── styles.css        # Custom styles
└── templates/
    └── article.tex       # Sample LaTeX template
```

## How It Works

- **Main process** (`electron-main.js`) exposes safe APIs via `contextBridge` and `ipcMain`. It handles LaTeX compilation using Node `child_process` to spawn `pdflatex`/`xelatex`/`lualatex` locally.
- **Renderer** (`renderer/main.js`) initializes Monaco Editor, renders the project file tree, manages tabs, talks to PDF.js for preview rendering, and parses compile logs for errors.
- **No cloud, no account, no tracking.** Everything is stored locally on your disk.

## Building for Distribution

```bash
npm run icons   # regenerate PNG, ICO, and ICNS application icons
npm run pack   # unpacked build
npm run dist   # current-platform installers (via electron-builder)
npm run dist:win   # Windows NSIS installer + ZIP
npm run dist:mac   # macOS DMG + ZIP
npm run dist:linux # Linux AppImage + DEB
```

The recommended release process is to push a version tag, for example `v1.0.1`. The GitHub Actions workflow in `.github/workflows/release.yml` builds on native Windows, macOS, and Linux runners, uploads the artifacts, and publishes them to a GitHub Release. Native runners are important for reliable installers and future code signing/notarization.

The generated installers are currently unsigned. For production distribution, add an Apple Developer certificate and notarization secrets for macOS, and an Authenticode certificate for Windows. These can be added to the workflow without changing the app code.

## License

MIT

---

*LeafCraft — LaTeX, free forever, on your computer.*