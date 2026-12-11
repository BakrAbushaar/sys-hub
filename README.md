# Dashboard

**Your machine, explained.** A one-stop hub for everything about your PC — live hardware stats, beautiful visualizations, plain-language explanations of every component, and a built-in AI assistant that can help you change settings.

Think Speccy, Ninite and an overclocking guide in one minimal app (light and dark, follows your system): live component cards with usage bars and health labels, one-click app installs, a fresh-setup wizard, a portable personal setup, disk setup, and an AI assistant that runs locally or on a free cloud model.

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

Everything is colour-coded the same way: **green** = healthy, **yellow** = getting high, **red** = full or critical (you set both levels in Settings). Each part of the PC also has its own colour (CPU blue, storage orange, network aqua, memory violet, graphics magenta) in a colour-blind-safe order, so you can tell things apart at a glance. The look borrows warm neutrals and serif headings from Anthropic, pill shapes from OpenAI, and colour and soft glow from Gemini; light and dark follow your system or Settings.

| Group | Page | What it does |
|---|---|---|
| **Your PC** | **Overview** | Select a component card for live readings or expand an inventory row for details. Advanced Overview brings together health checks, network inspection, processes, and hardware inventory. |
| | **Machines** | Your other PCs, servers and VMs as health cards (CPU, memory, fullest disk, temperature, uptime), checked every 10 s while open; select one for its component readings. Connect over **SSH with nothing installed** (uses your `~/.ssh/config` hosts and keys; Linux, macOS, Windows with OpenSSH) or pair with **`syshub --agent`** running on the other machine. |
| | **Fresh Setup** | Pick **Gaming** or **Work**: installs the recommended apps and applies a matching power profile. Every changed power setting is saved first, so **Revert** restores your exact originals. |
| | **Personal Setup** | Tag the apps you always want, plus a power profile and your look. Save it to a file or copy a one-line `SYSHUB1:` code; on a fresh PC load it and press **Run my setup**: it installs and configures everything. |
| **Tools** | **Apps** | Ninite-style: tick apps from 42 curated picks and install them silently via `winget`. **★ Add to my setup** saves them to Personal Setup. |
| | **Disk setup** | Each disk drawn to scale with its partitions and how full they are. Rename drives, change drive letters, bring offline disks online, and set up a **new empty disk** (one partition, NTFS, a letter). Only truly empty, non-USB, non-system disks can be set up, and you type `ERASE` to confirm. |
| | **Overclocking** | Can your CPU, board, RAM and GPU overclock; live temps vs safe limits; a step-by-step guide; toolkit install; *Restart into BIOS*. |
| **Live monitor** | **Storage** | **What's using space**: scan a drive or folder and click through a treemap of what takes the room (sizes as actually used on disk, so cloud-only OneDrive files and sparse virtual disks don't inflate it; ~30 s for 3.7 million files). Plus a space map of all drives coloured by fullness. |
| **Live monitor** | CPU · Memory · Storage · Network · Graphics · System | Live charts and per-core heatmaps in health colours, with an **ⓘ** explanation on every card. |
| | **Settings** | Theme (match Windows / light / dark), accent colour, density, your yellow/red levels per metric, update rate, °C/°F. |

App installs, power profiles, disk setup and *Restart into BIOS* are Windows-only; elsewhere SysHub shows download links and guidance.

## AI Assistant

Press **AI assistant** to chat about *your* machine using live stats, get plain-language explanations, and let it **propose settings changes or app installs**. Nothing happens until you click.

Connect it in one of three ways (⚙ in the panel):

- **On this PC (private, offline):** SysHub recommends a small model sized to your RAM/GPU (Qwen3 0.6B–8B), installs [Ollama](https://ollama.com), downloads the model with a progress bar and connects to it.
- **Free cloud:** OpenRouter (free `:free` models), Groq or Google Gemini with a free API key. The key is encrypted with your OS keychain and only ever sent to the site it was made for.
- **Custom:** any OpenAI-compatible server (LM Studio, llama.cpp, a machine on your network).

## Monitor other machines

- **SSH (nothing to install):** Machines → Add machine → pick a host from your SSH config (or type `user@host`). SysHub runs one small read-only script per check using your own SSH keys; it never asks for passwords.
- **SysHub agent:** install SysHub on the other machine and run `syshub --agent` (default port 47800, `--port N` to change). It prints a pairing code; enter the machine's address and that code in Machines → Add machine. The agent serves read-only stats over plain HTTP on your local network, so use it on networks you trust.

## Development and production

`develop` holds the next Dashboard version. `main` tracks production. The download links above use the latest published release.

1. Branch from an up-to-date `develop` for each feature or fix. Group related changes in a commit, such as `fix(machines): distinguish missing CPU readings from idle`.
2. Open a pull request into `develop`. Include the user-visible change and how you tested it. GitHub runs the frontend build, JavaScript tests and Rust tests on Windows and Linux. After merge, the **Test** workflow attaches a browser preview of that revision. Serve the extracted files over localhost to try it with demo data.
3. Promote a tested revision through a pull request from `develop` to `main`. Use a merge commit for this long-lived branch pair to preserve their shared history.
4. To publish Dashboard, align the npm, Tauri and Cargo versions and lockfiles, then tag the production commit `vX.Y.Z`. The Dashboard release workflow validates the tag, builds all installers, and publishes them together with SHA-256 checksums.

## Run from source

Needs Node 22+ and Rust (the version is pinned in `src-tauri/rust-toolchain.toml`). On Windows also the Visual Studio C++ Build Tools; on Linux `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libdbus-1-dev`.

```sh
git clone --branch develop https://github.com/BakrAbushaar/sys-hub.git
cd sys-hub
npm ci
npm run dev        # Tauri window with hot reload
npm test           # UI logic tests + Rust backend tests
npm run dist       # installers in src-tauri/target/release/bundle
```

`npx vite` alone opens a browser preview with demo data.

## Tech

[Tauri 2](https://tauri.app) (Rust backend, the system web view for the UI) · React 18 · Vite · the [`sysinfo`](https://crates.io/crates/sysinfo) crate plus native per-OS details (CIM on Windows, `system_profiler` on macOS, `/sys` on Linux) · hand-rolled SVG charts. The UI talks to Rust through a narrow command bridge (`src/bridge.js`).

Measured on a Ryzen 7 5800X (idle on the Overview): **~126 MB RAM and ~0.4% CPU, 2.3 MB Windows installer**, versus ~206 MB, ~0.7% and 78 MB for the earlier Electron build. On Windows, WebView2 runs without a GPU process (`additionalBrowserArgs`) because that measured ~70 MB lighter and halved idle CPU for this simple 2D UI.

## License

[MIT](LICENSE) © Bakr Abushaar
