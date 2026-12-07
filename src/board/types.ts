/**
 * Whiteboard vocabulary: tools, ink colors, and the kinds of shape the board
 * stores in the room's CanvasRoom (ink strokes, text labels, typed functions,
 * question cards and pictures).
 */

import type { CanvasShapeClient } from 'deepspace'
import { FONT_SIZE, readFontSize, readRuns, type TextRun } from './text'

/** `text` types a label in words; `math` types a function, with MathLive. */
export type Tool = 'pan' | 'select' | 'text' | 'math' | 'pen' | 'highlighter' | 'eraser' | 'region'

export interface Swatch {
  name: string
  value: string
}

export const PEN_COLORS: Swatch[] = [
  { name: 'Black', value: '#16161a' },
  { name: 'Grey', value: '#7a7f87' },
  { name: 'Red', value: '#dc2626' },
  { name: 'Orange', value: '#ea580c' },
  { name: 'Yellow', value: '#eab308' },
  { name: 'Green', value: '#16a34a' },
  { name: 'Blue', value: '#2563eb' },
  { name: 'Purple', value: '#7c3aed' },
  { name: 'White', value: '#ffffff' },
]

export const HIGHLIGHTER_COLORS: Swatch[] = [
  { name: 'Neon pink', value: '#ff3ea5' },
  { name: 'Neon orange', value: '#ff7a00' },
  { name: 'Bright yellow', value: '#ffe600' },
  { name: 'Neon green', value: '#39ff14' },
  { name: 'Cyan', value: '#00e5ff' },
  { name: 'Neon purple', value: '#b026ff' },
]

/**
 * How wide each inking tool can be set, and where it starts. Pen and
 * highlighter widths are in board units (they zoom with the ink); the eraser
 * is a diameter in screen pixels, so it feels the same size at any zoom.
 */
export const WIDTHS = {
  pen: { min: 1, max: 16, step: 0.5, initial: 4 },
  highlighter: { min: 8, max: 40, step: 1, initial: 22 },
  eraser: { min: 10, max: 80, step: 2, initial: 20 },
} as const

export type WidthTool = keyof typeof WIDTHS
export type ToolWidths = Record<WidthTool, number>

/** Widths a person chose before, checked against the limits; the defaults otherwise. */
export function readWidths(saved: unknown): ToolWidths {
  const from = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {}
  const pick = (tool: WidthTool): number => {
    const { min, max, initial } = WIDTHS[tool]
    const value = from[tool]
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : initial
  }
  return { pen: pick('pen'), highlighter: pick('highlighter'), eraser: pick('eraser') }
}

/**
 * What a finger does on a device that also has a pen. Until a pen is used,
 * a finger draws like any other pointer. Once one has been (`penSeen`), a
 * finger moves the board under the drawing tools, so a resting hand leaves no
 * marks, unless the person has said they want fingers to draw.
 */
export interface TouchMode {
  penSeen: boolean
  fingerDraws: boolean
}

/** A saved touch mode, if it is a valid one; otherwise the starting mode. */
export function readTouchMode(saved: unknown): TouchMode {
  const from = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {}
  const penSeen = from.penSeen === true
  return { penSeen, fingerDraws: penSeen ? from.fingerDraws === true : true }
}

/** Whether a finger moves the board instead of using this tool. */
export function fingerMovesBoard(mode: TouchMode, tool: Tool): boolean {
  if (!mode.penSeen || mode.fingerDraws) return false
  return tool === 'pen' || tool === 'highlighter' || tool === 'eraser'
}

export const HIGHLIGHTER_OPACITY = 0.38

export const QUESTION_CARD_WIDTH = 380

export type Shape = CanvasShapeClient

export interface StrokeProps {
  /** Flat [x0, y0, x1, y1, ...] relative to the shape's x/y. */
  pts: number[]
  color: string
  size: number
  hl: boolean
}

/**
 * A typed function. `w`/`h` are its size in board units when it was last
 * placed; `size` is its font size, missing on functions typed before sizes
 * existed (they are FONT_SIZE.math).
 */
export interface MathProps {
  latex: string
  size?: number
  w?: number
  h?: number
}

/** A text label: runs of words, each in its own styles (see text.ts). */
export interface LabelProps {
  runs: TextRun[]
  size: number
  w: number
  h: number
}

export interface QuestionProps {
  /** Record id of the private answer key in `question_keys`. */
  qid: string
  title: string
  text: string
  n: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface View {
  x: number
  y: number
  zoom: number
}

export interface ImageProps {
  /** Path of the uploaded file on this app's own origin. */
  src: string
}

/**
 * A picture's address, only if it is one of this app's own stored files.
 *
 * Shape props are written by anyone in the room, so `src` is not trusted: a
 * crafted shape could otherwise make every participant's browser fetch an
 * outside URL. Only a same-origin `/api/files/...` path is ever put in an <img>.
 */
export function boardImageSrc(shape: Shape): string | null {
  const src = (shape.props as { src?: unknown }).src
  if (typeof src !== 'string' || src.length > 600) return null
  if (!/^\/api\/files\/[A-Za-z0-9_\-./%:@]+(\?[A-Za-z0-9_\-=&.%]*)?$/.test(src)) return null
  if (src.includes('//') || src.includes('..')) return null
  return src
}

/**
 * Whether a person may move, resize or remove a shape.
 *
 * Question cards are the tutor's. A picture belongs to whoever added it, and
 * the tutor can tidy away any of them; to everyone else it is background to
 * write on. Ink, labels and functions are shared. CanvasRoom has no per-shape
 * permissions, so this is a rule of the interface only; `createdBy` itself is
 * set by the server from the verified identity, not by the browser.
 */
export function mayChange(shape: Shape, me: { userId: string; isTutor: boolean }): boolean {
  if (me.isTutor) return true
  if (shape.type === 'question') return false
  if (shape.type === 'image') return !!me.userId && shape.createdBy === me.userId
  return true
}

export const strokeProps = (shape: Shape): StrokeProps => shape.props as unknown as StrokeProps
export const mathProps = (shape: Shape): MathProps => shape.props as unknown as MathProps

/** A label or a function: typed, with a font size. */
export const isTyped = (shape: Shape): boolean => shape.type === 'text' || shape.type === 'math'

/** A label's runs, checked (anyone in the room can write a shape's props). */
export const labelRuns = (shape: Shape): TextRun[] => readRuns((shape.props as { runs?: unknown }).runs)

/** The font size of a label or function, in board units. */
export const itemFontSize = (shape: Shape): number =>
  readFontSize(
    (shape.props as { size?: unknown }).size,
    shape.type === 'text' ? FONT_SIZE.label : FONT_SIZE.math,
  )
export const questionProps = (shape: Shape): QuestionProps =>
  shape.props as unknown as QuestionProps

export const shapeRect = (shape: Shape): Rect => ({
  x: shape.x,
  y: shape.y,
  w: shape.width,
  h: shape.height,
})

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

export const rectContains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h

/**
 * The view after a two-finger pinch. The fingers started `startDistance`
 * apart around `startMid` (screen pixels, relative to the board) and are now
 * `distance` apart around `mid`. The board point that was under the first
 * midpoint stays under the fingers, so spreading zooms and sliding pans.
 */
export function pinchView(
  start: View,
  startMid: { x: number; y: number },
  startDistance: number,
  mid: { x: number; y: number },
  distance: number,
  minZoom: number,
  maxZoom: number,
): View {
  const zoom = Math.min(maxZoom, Math.max(minZoom, (start.zoom * distance) / Math.max(1, startDistance)))
  const anchorX = startMid.x / start.zoom + start.x
  const anchorY = startMid.y / start.zoom + start.y
  return { zoom, x: anchorX - mid.x / zoom, y: anchorY - mid.y / zoom }
}

/**
 * Where new pictures go on the board, given their pixel sizes.
 *
 * One picture is centred in what the tutor is looking at (or on the point it
 * was dropped), small enough to see whole. Several, which is a PDF, are
 * stacked top to bottom like its pages, each at a readable width: they are
 * meant to be scrolled, so the height of the view does not limit them.
 */
export function placePictures(
  pictures: Array<{ width: number; height: number }>,
  view: Rect,
  at: { x: number; y: number } | undefined,
  maxWidth: number,
  gap: number,
): Rect[] {
  const single = pictures.length === 1
  const centerX = at?.x ?? view.x + view.w / 2
  const sizes = pictures.map((picture) => {
    const fit = Math.min(
      1,
      maxWidth / picture.width,
      (view.w * 0.7) / picture.width,
      single ? (view.h * 0.7) / picture.height : Infinity,
    )
    return { w: picture.width * fit, h: picture.height * fit }
  })
  if (single) {
    const centerY = at?.y ?? view.y + view.h / 2
    return [{ x: centerX - sizes[0].w / 2, y: centerY - sizes[0].h / 2, ...sizes[0] }]
  }
  let y = at?.y ?? view.y + view.h * 0.08
  return sizes.map((size) => {
    const rect = { x: centerX - size.w / 2, y, ...size }
    y += size.h + gap
    return rect
  })
}

/** Normalize a rectangle dragged in any direction. */
export function rectFromPoints(ax: number, ay: number, bx: number, by: number): Rect {
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) }
}

/** SVG path data for a stroke's points, smoothed through segment midpoints. */
export function strokePath(pts: number[], ox = 0, oy = 0): string {
  const n = pts.length / 2
  if (n === 0) return ''
  const x = (i: number) => pts[i * 2] + ox
  const y = (i: number) => pts[i * 2 + 1] + oy
  if (n === 1) return `M${x(0)},${y(0)} l0.01,0`
  let d = `M${x(0)},${y(0)}`
  for (let i = 1; i < n - 1; i++) {
    const mx = (x(i) + x(i + 1)) / 2
    const my = (y(i) + y(i + 1)) / 2
    d += ` Q${x(i)},${y(i)} ${mx},${my}`
  }
  d += ` L${x(n - 1)},${y(n - 1)}`
  return d
}
