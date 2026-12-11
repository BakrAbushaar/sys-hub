// Squarified treemap layout (Bruls, Huizing & van Wijk): tiles stay close to square, so sizes
// are easy to compare. Pure; shared by the Treemap component and tests/logic.test.js.

function worst(row, side, total) {
  const sum = row.reduce((s, r) => s + r.area, 0)
  const max = Math.max(...row.map((r) => r.area))
  const min = Math.min(...row.map((r) => r.area))
  const s2 = side * side
  return Math.max((s2 * max) / (sum * sum), (sum * sum) / (s2 * min))
}

// items: [{ value, ... }] (any order). Returns the same items with x, y, w, h inside the rect.
export function squarify(items, rect) {
  const total = items.reduce((s, i) => s + Math.max(0, i.value), 0)
  if (!total || rect.w <= 0 || rect.h <= 0) return []
  const scale = (rect.w * rect.h) / total
  const queue = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value).map((i) => ({ item: i, area: i.value * scale }))
  const out = []
  let { x, y, w, h } = rect
  while (queue.length) {
    const side = Math.min(w, h)
    const row = [queue.shift()]
    while (queue.length && worst([...row, queue[0]], side) <= worst(row, side)) row.push(queue.shift())
    const rowArea = row.reduce((s, r) => s + r.area, 0)
    if (w >= h) {
      // lay the row out as a column on the left
      const cw = rowArea / h
      let cy = y
      for (const r of row) {
        const rh = r.area / cw
        out.push({ ...r.item, x, y: cy, w: cw, h: rh })
        cy += rh
      }
      x += cw
      w -= cw
    } else {
      const rh = rowArea / w
      let cx = x
      for (const r of row) {
        const rw = r.area / rh
        out.push({ ...r.item, x: cx, y, w: rw, h: rh })
        cx += rw
      }
      y += rh
      h -= rh
    }
  }
  return out
}

export function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const v = n / 1024 ** i
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`
}
