# SysHub ✦

**Your machine, explained.** A one-stop hub for everything about your PC — live hardware stats, beautiful visualizations, plain-language explanations of every component, and a built-in AI assistant that can help you change settings.

Think Speccy, Ninite and an overclocking guide in one minimal app (light and dark, follows your system): specs in plain words, one-click app installs, a fresh-setup wizard for gaming or work, and an **ⓘ button on every card** that explains what the thing actually is.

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

The sidebar is grouped by what you're trying to do:

| Group | Page | What it does |
|---|---|---|
| **Your PC** | **Overview** | Every spec in one place. *Simple* shows plain words (processor, memory, graphics, storage, board, system) plus live usage; *Advanced* shows the full spec sheet: RAM sticks, BIOS, drives, volumes, displays, adapters. |
| | **Fresh Setup** | A 4-step wizard for a new PC: pick **Gaming** or **Work**, install the recommended apps, apply a matching power profile (Gaming: High performance plan, no sleep on AC; Work: Balanced plan, CPU capped at 80% on battery, Battery saver at 30%, shorter battery timeouts), then a finishing checklist. Your previous power plan is saved and one click reverts it. |
| **Tools** | **Apps** | Ninite-style installer: tick apps from 41 curated picks (browsers, messaging, gaming, media, productivity, developer, utilities, monitoring & tuning) and install them all silently through `winget`. Already-installed apps are detected. |
| | **Overclocking** | Checks if your CPU, motherboard chipset, RAM (XMP/EXPO) and GPU can be overclocked, shows live temps/clocks against safe limits, a vendor-specific step-by-step guide (Intel multiplier or AMD PBO + Curve Optimizer, GPU via Afterburner, stress testing, recovery), one-click toolkit install, and a *Restart into BIOS* button. SysHub never changes BIOS settings itself. |
| **Live monitor** | CPU · Memory · Storage · Network · Graphics · System | Live charts, per-core load, thresholds and an **ⓘ** explanation on every card. |

App installs, power profiles and *Restart into BIOS* are Windows-only; on macOS/Linux the Apps page links to each official download page.

## AI Assistant

Press **✦ Assistant** (or the sidebar button) to open a chat panel that:

- answers questions about *your* machine using live stats ("why is RAM so full?")
- explains any component in plain language
- can **propose settings changes** — they appear as an "Apply" chip and nothing happens until you click it

It talks to **any local, OpenAI-compatible endpoint** — no API keys, no cloud:

| Server | Endpoint to paste |
|---|---|
| [Ollama](https://ollama.com) | `http://127.0.0.1:11434/v1/chat/completions` |
| [LM Studio](https://lmstudio.ai) | `http://127.0.0.1:1234/v1/chat/completions` |

Set it in the assistant's ⚙ settings (Save & test verifies the connection and lists models). Without an endpoint, everything else still works — only the chat is disabled.

## Run from source

```sh
git clone https://github.com/BakrAbushaar/sys-hub.git
cd sys-hub
npm install
npm run dev        # Vite + Electron with hot reload
# or: npm start    # build renderer, then launch the app
```

Tests (config validation, SSE parser, app catalog + install guard, power profiles, overclocking readiness, live system probes): `npm run test:logic`

## Tech

Electron · React 18 · Vite · [systeminformation](https://github.com/sebhildebrandt/systeminformation) · hand-rolled SVG charts (zero chart libraries). Renderer runs with `contextIsolation` on and `nodeIntegration` off; all system access goes through a narrow IPC bridge.

## License

[MIT](LICENSE) © Bakr Abushaar