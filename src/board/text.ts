/**
 * Typed text on the board: labels and functions.
 *
 * A label is plain words, stored as runs of text that each carry their own
 * bold, italic, underline and strikethrough, so one word in a sentence can be
 * bold. A function is math typed with MathLive and stored as LaTeX (see
 * math.ts). Both have a font size, which the corner handle and the size box
 * change.
 *
 * Shape props are written by anyone in the room, so everything read back from
 * them is checked here first.
 */

export type TextStyle = 'b' | 'i' | 'u' | 's'
export const TEXT_STYLES: readonly TextStyle[] = ['b', 'i', 'u', 's']

export type StyleFlags = Partial<Record<TextStyle, boolean>>

/** A stretch of a label in one style. Only the styles that are on are stored. */
export interface TextRun extends StyleFlags {
  t: string
}

/** Font sizes in board units: they zoom with the board, like ink. */
export const FONT_SIZE = { min: 8, max: 160, label: 20, math: 24 } as const

/** The sizes the − and + buttons step through. Anything in between is fine too. */
const SIZE_STEPS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 112, 128, 144, 160]

export const MAX_LABEL_CHARS = 2000
const MAX_RUNS = 400

/** A size someone typed or dragged to, kept inside the limits; `fallback` if it is not a number. */
export function readFontSize(value: unknown, fallback: number): number {
  const size = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof size !== 'number' || !Number.isFinite(size)) return fallback
  return Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(size)))
}

/** The next size up (or down) from `size` for the − and + buttons. */
export function stepFontSize(size: number, direction: 1 | -1): number {
  const next =
    direction > 0
      ? SIZE_STEPS.find((step) => step > size)
      : [...SIZE_STEPS].reverse().find((step) => step < size)
  return next ?? (direction > 0 ? FONT_SIZE.max : FONT_SIZE.min)
}

/**
 * The font size while a corner is dragged. The box began at `origin` (top
 * left) to `corner` (bottom right), at `size`; the size grows with how far
 * along that diagonal the pointer is now, so a drag right, down, or both works.
 */
export function draggedFontSize(
  drag: { origin: { x: number; y: number }; corner: { x: number; y: number }; size: number },
  at: { x: number; y: number },
): number {
  const dx = drag.corner.x - drag.origin.x
  const dy = drag.corner.y - drag.origin.y
  const along = (at.x - drag.origin.x) * dx + (at.y - drag.origin.y) * dy
  return readFontSize((drag.size * along) / Math.max(1, dx * dx + dy * dy), drag.size)
}

/** The sizes new labels and functions start at, remembered on this device. */
export interface TextSizes {
  label: number
  math: number
}

export function readTextSizes(saved: unknown): TextSizes {
  const from = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {}
  return {
    label: readFontSize(from.label, FONT_SIZE.label),
    math: readFontSize(from.math, FONT_SIZE.math),
  }
}

/** A run with only the styles that are on. */
function styled(t: string, flags: StyleFlags): TextRun {
  const run: TextRun = { t }
  for (const style of TEXT_STYLES) if (flags[style]) run[style] = true
  return run
}

const sameStyle = (a: StyleFlags, b: StyleFlags): boolean =>
  TEXT_STYLES.every((style) => !!a[style] === !!b[style])

/** Join neighbouring runs in the same style and drop empty ones. */
export function mergeRuns(runs: TextRun[]): TextRun[] {
  const merged: TextRun[] = []
  for (const run of runs) {
    if (!run.t) continue
    const last = merged[merged.length - 1]
    if (last && sameStyle(last, run)) last.t += run.t
    else merged.push(styled(run.t, run))
  }
  return merged
}

/** Remove blank space and empty lines from the start and end of a label. */
export function trimRuns(runs: TextRun[]): TextRun[] {
  const trimmed = mergeRuns(runs)
  while (trimmed.length && !trimmed[0].t.trimStart()) trimmed.shift()
  while (trimmed.length && !trimmed[trimmed.length - 1].t.trimEnd()) trimmed.pop()
  if (!trimmed.length) return []
  trimmed[0] = { ...trimmed[0], t: trimmed[0].t.trimStart() }
  const last = trimmed.length - 1
  trimmed[last] = { ...trimmed[last], t: trimmed[last].t.trimEnd() }
  return trimmed
}

/** A label's runs as stored in a shape, checked: text only, a known style, and not too long. */
export function readRuns(raw: unknown): TextRun[] {
  if (!Array.isArray(raw)) return []
  const runs: TextRun[] = []
  let total = 0
  for (const item of raw.slice(0, MAX_RUNS)) {
    if (!item || typeof item !== 'object') continue
    const run = item as Record<string, unknown>
    if (typeof run.t !== 'string') continue
    const t = run.t.slice(0, MAX_LABEL_CHARS - total)
    if (!t) continue
    total += t.length
    runs.push(styled(t, { b: run.b === true, i: run.i === true, u: run.u === true, s: run.s === true }))
  }
  return mergeRuns(runs)
}

export const runsText = (runs: TextRun[]): string => runs.map((run) => run.t).join('')

/** Whether every visible character of the label has this style. */
export function hasStyle(runs: TextRun[], style: TextStyle): boolean {
  const visible = runs.filter((run) => run.t.trim())
  return visible.length > 0 && visible.every((run) => run[style])
}

/** The label with a style turned on or off throughout. */
export function setStyle(runs: TextRun[], style: TextStyle, on: boolean): TextRun[] {
  return mergeRuns(runs.map((run) => styled(run.t, { ...run, [style]: on })))
}

/** The runs split so that `at` (a character index) falls between two runs. */
function splitAt(runs: TextRun[], at: number): TextRun[] {
  const split: TextRun[] = []
  let start = 0
  for (const run of runs) {
    const end = start + run.t.length
    if (at > start && at < end) {
      split.push(styled(run.t.slice(0, at - start), run), styled(run.t.slice(at - start), run))
    } else {
      split.push(run)
    }
    start = end
  }
  return split
}

/** The runs covering characters `start` to `end`, each with where it begins. */
function runsWithin(runs: TextRun[], start: number, end: number): Array<{ run: TextRun; from: number }> {
  const found: Array<{ run: TextRun; from: number }> = []
  let from = 0
  for (const run of runs) {
    if (from < end && from + run.t.length > start) found.push({ run, from })
    from += run.t.length
  }
  return found
}

/** Whether every character from `start` to `end`, other than line breaks, has the style. */
export function rangeHasStyle(runs: TextRun[], start: number, end: number, style: TextStyle): boolean {
  const inside = runsWithin(splitAt(splitAt(runs, start), end), start, end).filter(({ run }) => run.t.replace(/\n/g, ''))
  return inside.length > 0 && inside.every(({ run }) => run[style])
}

/**
 * Turn a style on or off for characters `start` to `end` and leave the rest
 * as they are. Every other style the characters have is kept, which the
 * browser's own commands do not always do (Chrome's underline drops a
 * strikethrough, for one).
 */
export function styleRange(runs: TextRun[], start: number, end: number, style: TextStyle, on: boolean): TextRun[] {
  const pieces = splitAt(splitAt(runs, start), end)
  let from = 0
  const styledPieces = pieces.map((run) => {
    const inside = from >= start && from + run.t.length <= end
    from += run.t.length
    return inside ? styled(run.t, { ...run, [style]: on }) : run
  })
  return mergeRuns(styledPieces)
}

export const sameRuns = (a: TextRun[], b: TextRun[]): boolean =>
  a.length === b.length && a.every((run, i) => run.t === b[i].t && sameStyle(run, b[i]))

/** The lines of a label, each a list of runs, for drawing it outside the page. */
export function runLines(runs: TextRun[]): TextRun[][] {
  const lines: TextRun[][] = [[]]
  for (const run of runs) {
    run.t.split('\n').forEach((part, index) => {
      if (index) lines.push([])
      if (part) lines[lines.length - 1].push(styled(part, run))
    })
  }
  return lines
}
