/**
 * Turn one rectangle of the whiteboard into what the grader needs: an image
 * of the ink and any pictures, plus the typed entries and question cards
 * inside the rectangle.
 *
 * Ink is drawn for real, because handwriting can only be read from pixels. A
 * picture the tutor placed (a photo of a homework problem, say) is drawn too,
 * under the ink, exactly as it sits on the board.
 * Typed functions and question cards are not rasterized: each becomes a
 * labelled placeholder box in the image and its exact LaTeX/text travels as
 * data, which is more reliable than asking a vision model to re-read rendered
 * math. Text labels are plain words, so they are simply drawn in, in their
 * styles, where they sit.
 */

import { runLines } from './text'
import {
  HIGHLIGHTER_OPACITY,
  boardImageSrc,
  itemFontSize,
  labelRuns,
  mathProps,
  questionProps,
  rectsOverlap,
  shapeRect,
  strokeProps,
  type Rect,
  type Shape,
} from './types'

export interface RegionCapture {
  image: string
  width: number
  height: number
  strokeCount: number
  /** Pictures drawn into the image. */
  imageCount: number
  /** Text labels drawn into the image. */
  labelCount: number
  questions: Array<{ questionId: string; text: string; x: number; y: number }>
  typed: Array<{ latex: string; x: number; y: number }>
}

const MAX_SIDE = 1400
const MAX_SCALE = 2
/** A label's padding and line height, as in .board-text (in board units and ems). */
const LABEL_PAD_X = 8.5
const LABEL_PAD_Y = 4.5
const LABEL_LINE_HEIGHT = 1.25

/** Draw a text label's words, in their styles, with its top-left at `box`. */
function drawLabel(ctx: CanvasRenderingContext2D, shape: Shape, box: Rect, scale: number): void {
  const size = itemFontSize(shape) * scale
  const lineHeight = size * LABEL_LINE_HEIGHT
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif'
  ctx.save()
  ctx.fillStyle = '#16161a'
  ctx.textBaseline = 'alphabetic'
  runLines(labelRuns(shape)).forEach((line, index) => {
    // The baseline sits about where CSS puts it in a line box this tall.
    const baseline = box.y + LABEL_PAD_Y * scale + index * lineHeight + (lineHeight + size * 0.7) / 2
    let x = box.x + LABEL_PAD_X * scale
    for (const run of line) {
      ctx.font = `${run.i ? 'italic ' : ''}${run.b ? 700 : 400} ${size}px ${family}`
      ctx.fillText(run.t, x, baseline)
      const width = ctx.measureText(run.t).width
      const thickness = Math.max(1, size / 16)
      if (run.u) ctx.fillRect(x, baseline + size * 0.12, width, thickness)
      if (run.s) ctx.fillRect(x, baseline - size * 0.3, width, thickness)
      x += width
    }
  })
  ctx.restore()
}

function drawTag(ctx: CanvasRenderingContext2D, label: string, box: Rect, color: string): void {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 4])
  ctx.strokeRect(box.x, box.y, Math.max(box.w, 24), Math.max(box.h, 18))
  ctx.setLineDash([])
  ctx.font = '600 13px ui-sans-serif, system-ui, sans-serif'
  const textWidth = ctx.measureText(label).width
  ctx.fillStyle = color
  ctx.fillRect(box.x, box.y, textWidth + 10, 18)
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, box.x + 5, box.y + 9.5)
  ctx.restore()
}

/**
 * @param region  The selected rectangle, in board (world) coordinates.
 * @param shapes  Every shape on the board, in creation order.
 * @param measure Live on-screen size of an HTML shape, in world units. Cards
 *                grow with their text, so the stored size can lag the real one.
 * @param pictureOf The loaded <img> showing a picture shape, if it is on screen.
 */
export function captureRegion(
  region: Rect,
  shapes: Shape[],
  measure: (shape: Shape) => Rect,
  pictureOf: (shape: Shape) => HTMLImageElement | null = () => null,
): RegionCapture | null {
  const scale = Math.min(MAX_SCALE, MAX_SIDE / Math.max(region.w, region.h))
  const width = Math.max(64, Math.round(region.w * scale))
  const height = Math.max(64, Math.round(region.h * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const toImage = (rect: Rect): Rect => ({
    x: (rect.x - region.x) * scale,
    y: (rect.y - region.y) * scale,
    w: rect.w * scale,
    h: rect.h * scale,
  })

  const capture: RegionCapture = {
    image: '',
    width,
    height,
    strokeCount: 0,
    imageCount: 0,
    labelCount: 0,
    questions: [],
    typed: [],
  }

  // Pictures first: everything else on the board is on top of them.
  for (const shape of shapes) {
    if (shape.type !== 'image' || !boardImageSrc(shape)) continue
    if (!rectsOverlap(shapeRect(shape), region)) continue
    const picture = pictureOf(shape)
    if (!picture || !picture.complete || !picture.naturalWidth) continue
    const box = toImage(shapeRect(shape))
    ctx.drawImage(picture, box.x, box.y, box.w, box.h)
    capture.imageCount += 1
  }

  for (const shape of shapes) {
    if (shape.type === 'stroke') {
      if (!rectsOverlap(shapeRect(shape), region)) continue
      const { pts, color, size, hl } = strokeProps(shape)
      if (!Array.isArray(pts) || pts.length < 2) continue
      capture.strokeCount += 1
      ctx.save()
      ctx.globalAlpha = hl ? HIGHLIGHTER_OPACITY : 1
      ctx.strokeStyle = color
      ctx.lineWidth = Math.max(1, size * scale)
      ctx.beginPath()
      for (let i = 0; i < pts.length; i += 2) {
        const px = (shape.x + pts[i] - region.x) * scale
        const py = (shape.y + pts[i + 1] - region.y) * scale
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      if (pts.length === 2) ctx.lineTo((shape.x + pts[0] - region.x) * scale + 0.1, (shape.y + pts[1] - region.y) * scale)
      ctx.stroke()
      ctx.restore()
      continue
    }

    if (shape.type === 'image') continue
    const rect = measure(shape)
    if (!rectsOverlap(rect, region)) continue
    const box = toImage(rect)

    if (shape.type === 'math') {
      const { latex } = mathProps(shape)
      if (!latex) continue
      capture.typed.push({ latex, x: Math.round(box.x), y: Math.round(box.y) })
      drawTag(ctx, `T${capture.typed.length}`, box, '#2563eb')
    } else if (shape.type === 'text') {
      if (!labelRuns(shape).length) continue
      drawLabel(ctx, shape, box, scale)
      capture.labelCount += 1
    } else if (shape.type === 'question') {
      const { qid, text } = questionProps(shape)
      capture.questions.push({
        questionId: qid,
        text,
        x: Math.round(box.x),
        y: Math.round(box.y),
      })
      drawTag(ctx, `Q${capture.questions.length}`, box, '#0f766e')
    }
  }

  // Line art is smallest and sharpest as PNG. A photograph is several times
  // larger that way, so a capture with a picture in it goes as JPEG.
  capture.image = capture.imageCount
    ? canvas.toDataURL('image/jpeg', 0.9)
    : canvas.toDataURL('image/png')
  return capture
}
