// Pure EMU rectangle math: aspect-preserving fit, overlap checks, and coordinate-compressed largest empty rectangle.

export type EmuRect = { x: number; y: number; cx: number; cy: number }

const OVERLAP_TOLERANCE_EMU = 18_000 // ~0.5 mm edge-touching tolerance

/** Checks if two EMU rectangles overlap beyond a 0.5 mm edge-touching tolerance. */
export function rectsOverlap(a: EmuRect, b: EmuRect, tolerance = OVERLAP_TOLERANCE_EMU): boolean {
  return (
    a.x + tolerance < b.x + b.cx &&
    a.x + a.cx > b.x + tolerance &&
    a.y + tolerance < b.y + b.cy &&
    a.y + a.cy > b.y + tolerance
  )
}

/** Fits an image aspect ratio inside `box` without cropping or distortion. */
export function fitRectInBox(
  box: EmuRect,
  imgRatio: number,
  alignX: 'left' | 'center' | 'right' = 'center',
  alignY: 'top' | 'center' | 'bottom' = 'center'
): EmuRect {
  const safeRatio = Number.isFinite(imgRatio) && imgRatio > 0 ? imgRatio : 1
  const boxRatio = box.cx / Math.max(1, box.cy)
  let cx: number
  let cy: number
  if (safeRatio >= boxRatio) {
    cx = box.cx
    cy = Math.max(1, Math.round(box.cx / safeRatio))
  } else {
    cy = box.cy
    cx = Math.max(1, Math.round(box.cy * safeRatio))
  }
  const x =
    alignX === 'left'
      ? box.x
      : alignX === 'right'
        ? box.x + (box.cx - cx)
        : box.x + Math.round((box.cx - cx) / 2)
  const y =
    alignY === 'top'
      ? box.y
      : alignY === 'bottom'
        ? box.y + (box.cy - cy)
        : box.y + Math.round((box.cy - cy) / 2)
  return { x, y, cx, cy }
}

/** Finds the largest unobstructed axis-aligned rectangle inside `bounds` avoiding padded `obstacles`. */
export function findLargestEmptyRect(
  bounds: EmuRect,
  obstacles: readonly EmuRect[],
  padEmu: number
): EmuRect | null {
  const xMin = bounds.x
  const xMax = bounds.x + bounds.cx
  const yMin = bounds.y
  const yMax = bounds.y + bounds.cy
  if (xMax <= xMin || yMax <= yMin) {
    return null
  }
  const xsSet = new Set<number>([xMin, xMax])
  const ysSet = new Set<number>([yMin, yMax])
  const padded = obstacles
    .map((o) => ({
      x1: Math.max(xMin, o.x - padEmu),
      x2: Math.min(xMax, o.x + o.cx + padEmu),
      y1: Math.max(yMin, o.y - padEmu),
      y2: Math.min(yMax, o.y + o.cy + padEmu)
    }))
    .filter((o) => o.x2 > o.x1 && o.y2 > o.y1)
  for (const o of padded) {
    xsSet.add(o.x1)
    xsSet.add(o.x2)
    ysSet.add(o.y1)
    ysSet.add(o.y2)
  }
  const xs = [...xsSet].sort((a, b) => a - b)
  const ys = [...ysSet].sort((a, b) => a - b)
  const cols = xs.length - 1
  const rows = ys.length - 1
  const blocked: boolean[][] = Array.from({ length: rows }, (_, r) => {
    const cy = (ys[r]! + ys[r + 1]!) / 2
    return Array.from({ length: cols }, (_, c) => {
      const cx = (xs[c]! + xs[c + 1]!) / 2
      return padded.some((o) => cx > o.x1 && cx < o.x2 && cy > o.y1 && cy < o.y2)
    })
  })

  let best: EmuRect | null = null
  let bestArea = 0
  for (let top = 0; top < rows; top += 1) {
    const colBlocked = Array.from({ length: cols }, () => false)
    for (let bot = top; bot < rows; bot += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (blocked[bot]![c]) {
          colBlocked[c] = true
        }
      }
      let runStart = -1
      const h = ys[bot + 1]! - ys[top]!
      for (let c = 0; c <= cols; c += 1) {
        if (c < cols && !colBlocked[c]) {
          if (runStart === -1) {
            runStart = c
          }
        } else if (runStart !== -1) {
          const w = xs[c]! - xs[runStart]!
          const area = w * h
          if (area > bestArea) {
            bestArea = area
            best = { x: xs[runStart]!, y: ys[top]!, cx: w, cy: h }
          }
          runStart = -1
        }
      }
    }
  }
  return best
}
