# SysHub ✦

**Your machine, explained.** A one-stop hub for everything about your PC — live hardware stats, beautiful visualizations, plain-language explanations of every component, and a built-in AI assistant that can help you change settings.

Think [Speccy](https://www.piriform.com/speccy) or Task Manager, but modern: dark glassy UI, live charts for CPU / RAM / disk / network / GPU, and an **ⓘ button on every card** that explains what the thing actually is — with editable settings right inside the popover.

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

| Section | Shows |
|---|---|
| **Overview** | Machine summary, CPU/RAM gauges with history, storage bars, network throughput |
| **CPU** | Load gauge + sparkline, clock speed, temperature (°C/°F), per-core heatmap |
| **Memory** | Usage gauge, used/cache/free breakdown, swap pressure |
| **Storage** | Physical disks (NVMe/SATA/HDD), per-volume usage bars, live read/write activity |
| **Network** | Download/upload history, interfaces with IP/MAC, default gateway |
| **GPU & Displays** | GPU model/VRAM/driver, monitor resolution & refresh rate |
| **OS & Processes** | OS details, uptime, top processes by CPU with one-click refresh |

Every card has an **ⓘ dropdown**: what the component is, why it matters, and — where relevant — settings you can edit on the spot (alert thresholds, temperature unit, refresh rate). Changes are validated and saved to `config.json`.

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

Tests (config validation, SSE parser, live system probes): `npm run test:logic`

## Tech

Electron · React 18 · Vite · [systeminformation](https://github.com/sebhildebrandt/systeminformation) · hand-rolled SVG charts (zero chart libraries). Renderer runs with `contextIsolation` on and `nodeIntegration` off; all system access goes through a narrow IPC bridge.

## License

[MIT](LICENSE) © Bakr Abushaar