import { encode } from 'uqr'

/** Light modules around the code. Four is the standard; two is enough for a phone. */
const QUIET = 2
/** Modules from the centre kept clear for the mark. */
const CLEAR = 4

const LIGHT = '#ffffff'
const DARK = '#0c0c0e'
/** The Rawback mark's cyan to green, from its top left to its bottom right. */
const MARK = ['#2DB4E0', '#38BFC4', '#4cc49a', '#8fcb8d', '#d4ce9f'] as const

/** Neighbouring cells drawn alike. */
export interface QrRun {
  text: string
  color: string
  background: string
}

export interface QrCells {
  columns: number
  rows: QrRun[][]
}

/**
 * A code in half blocks: one character is two modules, one above the other,
 * which come out square. The light modules are the ink, so on a dark terminal
 * the code still reads with colours off. Error correction Q pays for the mark
 * that covers the middle.
 */
export function qrCells(value: string): QrCells {
  const { data, size } = encode(value, { ecc: 'Q', border: 0 })
  const middle = (size - 1) / 2

  const module = (x: number, y: number): string => {
    const fromX = x - QUIET - middle
    const fromY = y - QUIET - middle
    if (Math.max(Math.abs(fromX), Math.abs(fromY)) < CLEAR) return markColor(fromX, fromY)
    return data[y - QUIET]?.[x - QUIET] ? DARK : LIGHT
  }

  const side = size + QUIET * 2
  const rows: QrRun[][] = []
  for (let y = 0; y < side; y += 2) {
    const runs: QrRun[] = []
    for (let x = 0; x < side; x += 1) {
      // An odd side leaves half a row, which stays light: more quiet zone.
      const cell = drawCell(module(x, y), y + 1 < side ? module(x, y + 1) : LIGHT)
      const last = runs.at(-1)
      if (last && last.color === cell.color && last.background === cell.background) {
        last.text += cell.text
      } else {
        runs.push(cell)
      }
    }
    rows.push(runs)
  }
  return { columns: side, rows }
}

/** A ring of coloured modules, four corners and the centre left light. */
function markColor(x: number, y: number): string {
  const wide = Math.max(Math.abs(x), Math.abs(y))
  const corner = Math.abs(x) === 2 && Math.abs(y) === 2
  if (wide > 2 || wide === 0 || corner) return LIGHT
  return MARK[Math.floor((x + y + 4) / 2)] ?? LIGHT
}

function drawCell(top: string, bottom: string): QrRun {
  if (top === bottom && top !== LIGHT && top !== DARK) {
    return { text: '█', color: top, background: DARK }
  }
  if (top === DARK) {
    return bottom === DARK
      ? { text: ' ', color: LIGHT, background: DARK }
      : { text: '▄', color: bottom, background: DARK }
  }
  if (top === LIGHT && bottom === LIGHT) return { text: '█', color: LIGHT, background: DARK }
  return { text: '▀', color: top, background: bottom }
}
