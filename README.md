# SysHub ✦

**Your machine, explained.** A one-stop hub for everything about your PC — live hardware stats, beautiful visualizations, plain-language explanations of every component, and a built-in AI assistant that can help you change settings.

Think Speccy, Ninite and an overclocking guide in one minimal app (light and dark, follows your system): a live diagram of your PC in green/yellow/red, one-click app installs, a fresh-setup wizard, a portable personal setup, disk setup, and an AI assistant that runs locally or on a free cloud model.

## Install (one line)

**macOS & Linux**
```sh
curl -fsSL https://raw.githubusercontent.com/BakrAbushaar/sys-hub/main/install.sh | sh
```

**Windows** (PowerShell)
```powershell
irm https://raw.githubusercontent.com/BakrAbushaar/sys-hub/main/install.ps1 | iex
```

> The installer downloads the latest release build. Unsigned builds: macOS may ask you to right-click → Open the first time; Windows SmartScreen shows "More info → Run anyway".

## What's inside

Everything is colour-coded the same way: **green** = healthy, **yellow** = getting high, **red** = full or critical (you set both levels in Settings).

| Group | Page | What it does |
|---|---|---|
| **Your PC** | **Overview** | A live **system map**: every part wired to the motherboard and coloured by health; click a part to open it. Below it, each part has a **›** row: hover for a hint, click for the details. *Advanced* shows the full spec sheet. |
| | **Fresh Setup** | Pick **Gaming** or **Work**: installs the recommended apps and applies a matching power profile. Every changed power setting is saved first, so **Revert** restores your exact originals. |
| | **Personal Setup** | Tag the apps you always want, plus a power profile and your look. Save it to a file or copy a one-line `SYSHUB1:` code; on a fresh PC load it and press **Run my setup**: it installs and configures everything. |
| **Tools** | **Apps** | Ninite-style: tick apps from 42 curated picks and install them silently via `winget`. **★ Add to my setup** saves them to Personal Setup. |
| | **Disk setup** | Each disk drawn to scale with its partitions and how full they are. Rename drives, change drive letters, bring offline disks online, and set up a **new empty disk** (one partition, NTFS, a letter). Only truly empty, non-USB, non-system disks can be set up, and you type `ERASE` to confirm. |
| | **Overclocking** | Can your CPU, board, RAM and GPU overclock; live temps vs safe limits; a step-by-step guide; toolkit install; *Restart into BIOS*. |
| **Live monitor** | CPU · Memory · Storage · Network · Graphics · System | Live charts and per-core heatmaps in health colours, with an **ⓘ** explanation on every card. |
| | **Settings** | Theme (match Windows / light / dark), accent colour, density, your yellow/red levels per metric, update rate, °C/°F. |

App installs, power profiles, disk setup and *Restart into BIOS* are Windows-only; elsewhere SysHub shows download links and guidance.

## AI Assistant

Press **AI assistant** to chat about *your* machine using live stats, get plain-language explanations, and let it **propose settings changes or app installs**. Nothing happens until you click.

Connect it in one of three ways (⚙ in the panel):

- **On this PC (private, offline):** SysHub recommends a small model sized to your RAM/GPU (Qwen3 0.6B–8B), installs [Ollama](https://ollama.com), downloads the model with a progress bar and connects to it.
- **Free cloud:** OpenRouter (free `:free` models), Groq or Google Gemini with a free API key. The key is encrypted with your OS keychain and only ever sent to the site it was made for.
- **Custom:** any OpenAI-compatible server (LM Studio, llama.cpp, a machine on your network).

## Run from source

```sh
git clone https://github.com/BakrAbushaar/sys-hub.git
cd sys-hub
npm install
npm run dev        # Vite + Electron with hot reload
# or: npm start    # build renderer, then launch the app
```

Tests (config validation, SSE parser, install guard, power apply/revert, disk-action guards, setup codes, model recommendation, overclocking readiness, live system probes): `npm run test:logic`

## Tech

Electron · React 18 · Vite · [systeminformation](https://github.com/sebhildebrandt/systeminformation) · hand-rolled SVG charts (zero chart libraries). Renderer runs with `contextIsolation` on and `nodeIntegration` off; all system access goes through a narrow IPC bridge.

## License

[MIT](LICENSE) © Bakr Abushaar