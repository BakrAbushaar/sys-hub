// Overclocking readiness: what this PC can and can't overclock, from detected hardware.
// Pure functions, shared by the Overclocking page and tests/logic.test.js.

const VIRTUAL_GPU = /virtual|parsec|basic display|remote|meta|citrix|vmware|hyper-v/i

// Pick the real graphics card (skip virtual adapters; prefer NVIDIA/AMD over Intel iGPU).
export function mainGpu(gpus = []) {
  const real = gpus.filter((g) => g.model && !VIRTUAL_GPU.test(`${g.model} ${g.vendor}`))
  return real.find((g) => /nvidia|amd|advanced micro|radeon/i.test(`${g.vendor} ${g.model}`)) || real[0] || null
}

// Highest standard (JEDEC) speeds PCs run without XMP/EXPO: DDR4 up to 3200,
// DDR5 up to 6400 (Arrow Lake). At or below this, the profile may be off.
const JEDEC_MAX = { DDR3: 1600, DDR4: 3200, DDR5: 6400 }

export function ocReadiness(info) {
  const brand = info.cpu?.brand || ''
  const isIntel = /intel/i.test(`${info.cpu?.manufacturer} ${brand}`)
  const isAmd = /amd|ryzen/i.test(`${info.cpu?.manufacturer} ${brand}`)
  const laptop = !!info.battery?.hasBattery

  // ---- CPU
  let unlocked = null
  let cpuNote = 'Unknown CPU family: check your model online for “unlocked”.'
  if (isIntel) {
    unlocked = /\d{4,5}(K|KF|KS)\b/i.test(brand) || /Ultra \d+ \d{3}K/i.test(brand)
    cpuNote = unlocked
      ? 'Unlocked “K” chip: the multiplier can be raised.'
      : 'Locked Intel chip (no K): CPU clocks can’t be raised. RAM (XMP) and GPU still can.'
  } else if (isAmd) {
    const x3d = /X3D/i.test(brand)
    const series = Number((/Ryzen\s+\d\s+(\d)\d{3}/i.exec(brand) || [])[1] || 0)
    unlocked = !x3d || series >= 9
    cpuNote = !x3d
      ? 'Ryzen chips are unlocked. Easiest gain: Precision Boost Overdrive (PBO) + Curve Optimizer.'
      : series >= 9
        ? 'Ryzen 9000 X3D: fully unlocked, including PBO and Curve Optimizer.'
        : 'X3D chip: no multiplier overclock. Curve Optimizer undervolting (negative offsets) still helps if your BIOS offers it.'
  }
  if (laptop) cpuNote = 'Laptop: CPU overclocking is almost always locked. Undervolting and GPU tuning are the realistic options.'

  // ---- Motherboard chipset
  const chipset = (/\b([ZBHXAQ]\d{3}[EM]?)\b/i.exec(info.board?.model || '') || [])[1]?.toUpperCase() || null
  let cpuOc = null
  let boardNote = 'Chipset not detected.'
  if (chipset) {
    const letter = chipset[0]
    if (isIntel) {
      cpuOc = letter === 'Z' || letter === 'W'
      boardNote = cpuOc ? `${chipset} supports CPU overclocking.` : `${chipset} can’t overclock Intel CPUs (needs a Z board). RAM XMP works on most B boards.`
    } else if (isAmd) {
      // B840 is the exception among B boards: no CPU overclocking (like A520/A620).
      cpuOc = letter === 'X' || (letter === 'B' && !chipset.startsWith('B840'))
      boardNote = cpuOc ? `${chipset} supports Ryzen overclocking and PBO.` : `${chipset} can’t overclock the CPU, but RAM EXPO/XMP still works.`
    }
  }

  // ---- RAM
  const mod = (info.memModules || [])[0]
  const type = (mod?.type || '').toUpperCase()
  const clockMhz = mod?.clockMhz || 0
  const atDefault = !!(clockMhz && JEDEC_MAX[type] && clockMhz <= JEDEC_MAX[type])
  const ramNote = !clockMhz
    ? 'RAM speed not reported.'
    : atDefault
      ? `${type} at ${clockMhz} MHz is a standard speed, so the ${isAmd ? 'EXPO/DOCP' : 'XMP'} profile may be off. If your kit is rated faster (check the sticker or box), turn it on in the BIOS: free performance.`
      : `${type} at ${clockMhz} MHz: its ${isAmd ? 'EXPO/DOCP' : 'XMP'} profile looks enabled.`

  // ---- GPU
  const gpu = mainGpu(info.gpus)
  const gpuNote = !gpu
    ? 'No dedicated graphics card found.'
    : /intel/i.test(`${gpu.vendor} ${gpu.model}`)
      ? 'Intel graphics: use Intel Graphics Software for performance tuning.'
      : 'Overclock the core and memory clocks with MSI Afterburner (works on any brand).'

  return {
    laptop,
    cpu: { brand, vendor: isIntel ? 'intel' : isAmd ? 'amd' : 'other', unlocked, note: cpuNote },
    board: { model: info.board?.model || '', chipset, cpuOc, note: boardNote },
    ram: { type, clockMhz, atDefault, note: ramNote },
    gpu: { model: gpu?.model || '', note: gpuNote }
  }
}

// Safe-ish maximum temperatures used for the live readouts.
export const TEMP_LIMITS = { cpu: 90, gpu: 83 }
