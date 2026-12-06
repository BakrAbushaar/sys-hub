// Plain-language explanations for every metric SysHub shows.
// This is the "What is this?" library behind each card's ⓘ dropdown —
// written to teach, not just label. Keep entries short: 2-3 sentences + bullets.

export const DESCRIPTIONS = {
  cpu_usage: {
    title: 'CPU usage',
    what: 'The share of processor time being spent doing actual work instead of idling. The OS samples it a few times per second; 100% means every logical core is fully busy.',
    details: [
      'Idle desktop: usually 2–10%. Compiles, games and video exports can pin it near 100%.',
      'Sustained load above your threshold (default 85%) usually means fans ramp up and the CPU may throttle to stay cool.',
      'One stuck app can hold a single core at 100% — check the Processes section to see who.'
    ]
  },
  cpu_speed: {
    title: 'Clock speed',
    what: 'How many cycles per second each core runs, in GHz. Higher isn’t automatically better — architecture and core count matter just as much.',
    details: [
      'Modern CPUs boost individual cores well above the base speed when there’s thermal and power headroom.',
      'The value shown is the current average across all cores; it rises under load and drops when idle.'
    ]
  },
  cpu_cores: {
    title: 'Cores & threads',
    what: 'Physical cores are independent processing units inside the CPU. Hyper-Threading (Intel) / SMT (AMD) lets each core run two threads at once, so the OS sees more “logical” cores than physical ones.',
    details: [
      'More cores help parallel work: compiling, virtual machines, streaming while gaming.',
      'The heatmap shows per-core load — one hot cell among cold ones usually means a single-threaded app.'
    ]
  },
  cpu_temp: {
    title: 'CPU temperature',
    what: 'How hot the processor die is running, in °C. Temperature is the main factor in whether the CPU can keep its boost clocks.',
    details: [
      'Idle: ~30–50°C. Under load: 60–85°C is normal for most desktop chips.',
      'Above ~95°C most CPUs throttle (slow down) to protect themselves; sustained highs point at cooling problems.',
      'Not every motherboard exposes sensors — “—” means none are available on this machine.'
    ]
  },
  mem_usage: {
    title: 'Memory (RAM)',
    what: 'RAM is your computer’s short-term workbench. Everything running — apps, browser tabs, the OS itself — lives here. It’s very fast, but emptied when power is cut.',
    details: [
      'Used RAM isn’t wasted RAM: the OS caches files in spare memory so they reopen instantly. “Available” is the number that matters.',
      'Heavy swap usage (see the Swap card) means RAM ran out and the system spilled to disk — a common cause of stutter.'
    ]
  },
  mem_swap: {
    title: 'Swap / pagefile',
    what: 'Disk space used as emergency RAM when physical memory runs out.',
    details: [
      'Disks are far slower than RAM, so leaning on swap makes everything feel sluggish.',
      'A little swap use is normal; gigabytes of it means close apps or add memory.'
    ]
  },
  disk_usage: {
    title: 'Storage & partitions',
    what: 'Storage is where files live permanently — your SSDs/NVMe drives and their partitions (C: on Windows, / on Linux/macOS).',
    details: [
      'NVMe SSDs move several GB/s; SATA SSDs cap near 550 MB/s; spinning hard drives are 10–20× slower than both.',
      'Keep ~10–15% of your system drive free — SSDs slow down as they fill, and the OS needs room for updates and swap.'
    ]
  },
  disk_io: {
    title: 'Disk activity',
    what: 'How much data is being read from and written to your drives right now, in KB/s.',
    details: [
      'Spikes during boot, backups, indexing or game installs are normal.',
      'Constant heavy activity with everything else slow can mean a failing drive or a runaway process.'
    ]
  },
  disk_physical: {
    title: 'Physical disks',
    what: 'The actual hardware installed in the machine — each SSD, NVMe drive or hard disk.',
    details: [
      'The protocol tells you the interface: NVMe (fastest), SATA (mid-range), or older standards.',
      'Partitions and file systems live on these disks — see the volume cards for usage.'
    ]
  },
  net_throughput: {
    title: 'Network throughput',
    what: 'How much data your network interfaces are sending (TX / upload) and receiving (RX / download) per second.',
    details: [
      'Wi-Fi rates fluctuate with signal; Ethernet is steadier. This shows real traffic, not your plan’s maximum.',
      'Background updaters, cloud sync and streaming can keep throughput busy even when you’re “doing nothing”.'
    ]
  },
  net_interfaces: {
    title: 'Network interfaces',
    what: 'The machine’s connections to networks — Wi-Fi, Ethernet, VPN tunnels and virtual adapters.',
    details: [
      'The IP address is this machine’s address on the network; the MAC is the hardware’s permanent identifier.',
      'VPNs and Docker/VM software add extra (virtual) interfaces — that’s normal.'
    ]
  },
  net_gateway: {
    title: 'Default gateway',
    what: 'The router your machine sends traffic to when it talks outside the local network.',
    details: [
      'If the gateway is unreachable, you’re offline even if the local network works.',
      'Its address is usually where your router’s admin page lives (e.g. 192.168.1.1).'
    ]
  },
  gpu: {
    title: 'Graphics processor',
    what: 'The GPU renders everything on screen and accelerates video, games and AI workloads. Integrated GPUs live on the CPU die; discrete GPUs are separate cards with their own memory.',
    details: [
      'VRAM (video memory) holds textures and frame buffers — 8 GB+ matters for high-res gaming or running local AI models.',
      'Driver version matters a lot for stability and performance.'
    ]
  },
  display: {
    title: 'Displays',
    what: 'The monitors connected to this machine, with their resolution, scaling and refresh rate.',
    details: [
      'Refresh rate (Hz) is how many times per second the screen redraws — 120/144+ Hz feels noticeably smoother than 60.',
      'Scaling (e.g. 200%) makes UI elements bigger on high-resolution screens without losing sharpness.'
    ]
  },
  os_info: {
    title: 'Operating system',
    what: 'The software that manages the hardware and runs your apps — Windows, macOS or a Linux distribution.',
    details: [
      'The kernel is the OS core; release/version tells you which updates are installed.',
      'Keeping the OS current matters for security as much as features.'
    ]
  },
  uptime: {
    title: 'Uptime',
    what: 'How long the machine has been running since its last boot.',
    details: [
      'Long uptimes can hide pending updates and slow memory leaks; a weekly reboot clears both.',
      'On servers, uptime is a reliability metric — unexpected reboots show up here.'
    ]
  },
  processes: {
    title: 'Processes',
    what: 'Running programs. Each has a PID (identifier), a CPU usage and a memory footprint.',
    details: [
      'Sorted by CPU right now — the top entry is whatever is working hardest at this instant.',
      'If you can’t explain a process, search the name before ending it.'
    ]
  },
  battery: {
    title: 'Battery',
    what: 'Laptop battery status: charge level, charging state and health where reported.',
    details: ['Desktops have no battery — this card hides itself automatically.']
  }
}

export function getDescription(id) {
  return DESCRIPTIONS[id] || null
}