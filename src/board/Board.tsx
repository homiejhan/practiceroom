/**
 * The shared whiteboard.
 *
 * Shapes (ink strokes, text labels, typed functions, question cards,
 * pictures) live in the room's CanvasRoom through `useCanvas`; cursors and the
 * tutor's check box travel through the room's PresenceRoom through
 * `usePresenceRoom`. This component adds the tools on top: pan, select, text,
 * function, pen, highlighter, eraser, pictures, and (tutor only) the region
 * box that Claude grades.
 *
 * A stylus's hardware controls work under any tool (see `penInput.ts`): its
 * eraser end erases ink and its side button selects, each for one gesture.
 * Two fingers always pinch to zoom and slide to pan, whatever tool is
 * selected; a palm that lands while a pen is writing is ignored.
 *
 * Three pieces of local state paper over how CanvasRoom echoes writes:
 * - `pending`: a new shape is drawn immediately and dropped once the server's
 *   copy (same id) arrives, so ink never flickers.
 * - `erased`: ink the eraser touched is hidden immediately and stays hidden
 *   until the server's delete arrives. Like a patch, the hide is tied to the
 *   exact shape object, so an undo that brings the ink back shows it again.
 * - `patches`: the server does not echo a move or a prop update back to its
 *   sender, so the sender keeps its own change on top of the synced shape. A
 *   patch is tied to the exact shape object it was made against; any later
 *   message that replaces that object (someone else's edit, an undo, a full
 *   resync) retires the patch and the server's version wins.
 */

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { getUserColor, useCanvas, usePresenceRoom } from 'deepspace'
import {
  CircleHelp,
  Eraser,
  Hand,
  Highlighter,
  ImagePlus,
  LoaderCircle,
  Minus,
  MousePointer2,
  Pointer,
  Pen,
  Plus,
  Redo2,
  ScanSearch,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import { Markdown } from '@/components/Markdown'
import { cn } from '@/lib/utils'
import {
  contentBounds,
  exportBlob,
  exportFileName,
  renderBoard,
  saveBlob,
  type ExportFormat,
} from './exportBoard'
import { looksStraight, sweepTouchesStroke, type Point } from './hit'
import { boardFiles } from './imageUpload'
import { MathEditor, type MathCommit } from './MathEditor'
import { renderLatex } from './math'
import { penBind } from './penInput'
import { captureRegion, type RegionCapture } from './renderRegion'
import {
  TEXT_STYLES,
  draggedFontSize,
  hasStyle,
  readRuns,
  readTextSizes,
  sameRuns,
  setStyle,
  type StyleFlags,
  type TextRun,
  type TextSizes,
  type TextStyle,
} from './text'
import { MathGuide, TextFormatBar } from './TextControls'
import {
  TextEditor,
  type EditorHandle,
  type TextCommit,
  type TextEditorHandle,
} from './TextEditor'
import {
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_OPACITY,
  PEN_COLORS,
  QUESTION_CARD_WIDTH,
  WIDTHS,
  boardImageSrc,
  fingerMovesBoard,
  isTyped,
  itemFontSize,
  labelRuns,
  mathProps,
  mayChange,
  pinchView,
  placePictures,
  questionProps,
  readTouchMode,
  readWidths,
  rectContains,
  rectFromPoints,
  rectsOverlap,
  shapeRect,
  strokePath,
  strokeProps,
  type Rect,
  type Shape,
  type Tool,
  type ToolWidths,
  type TouchMode,
  type View,
  type WidthTool,
} from './types'

export interface BoardPeer {
  userId: string
  userName: string
}

export interface BoardHandle {
  /** Put a generated question on the board, below the last one. */
  addQuestion: (question: { questionId: string; title: string; text: string }) => void
  /**
   * Save everything on the board as a PNG or a PDF, named after `title`.
   * Resolves false when there is nothing on the board to save.
   */
  exportAs: (format: ExportFormat, title: string) => Promise<boolean>
}

/** A picture after upload: where it is stored and its size in pixels. */
export interface UploadedImage {
  src: string
  width: number
  height: number
}

interface BoardProps {
  roomId: string
  myUserId: string
  ownerId: string
  isTutor: boolean
  /** Grade the captured region. Resolves true when the result was posted. */
  onCheck?: (capture: RegionCapture) => Promise<boolean>
  /**
   * Upload a file for the board and say what was stored: one picture for an
   * image, one per page for a PDF, none if it could not be added. `progress`
   * is called as the pages of a PDF go up.
   */
  onAddPictures?: (
    file: File,
    progress: (done: number, total: number) => void,
  ) => Promise<UploadedImage[]>
  onPeers?: (peers: BoardPeer[]) => void
}

interface Patch {
  base: Shape
  x?: number
  y?: number
  width?: number
  height?: number
  props?: Record<string, unknown>
}

/** An open editor: a label (`text`) or a function (`math`), new or being changed. */
interface EditorState {
  key: number
  kind: 'text' | 'math'
  /** The shape being changed, or null for a new one. */
  id: string | null
  x: number
  y: number
  latex: string
  runs: TextRun[]
  /** Font size while editing; the size box changes it. */
  size: number
}

type Gesture =
  /**
   * Moving the board. `slop` is how far (screen pixels) the pointer must
   * travel before anything moves: set for a finger on a pen device, so a
   * hand resting between strokes does not nudge the board.
   */
  | { kind: 'pan'; startX: number; startY: number; view: View; slop: number }
  /**
   * Pen or highlighter. Holding still at the end of a line, or holding Shift,
   * turns the stroke `straight`: from then on it is a ruled line from where
   * it began to wherever the pointer is.
   */
  | { kind: 'draw'; straight: boolean }
  | { kind: 'move'; startX: number; startY: number; ids: string[]; moved: boolean }
  | { kind: 'marquee'; startX: number; startY: number }
  | { kind: 'region'; startX: number; startY: number }
  | { kind: 'type'; startX: number; startY: number; hitId: string | null }
  /**
   * The eraser tool, or a pen's eraser end. `x`/`y` is the last sample in
   * world space. A finger only starts erasing once it has moved (`armed`), so
   * the first finger of a pinch cannot rub something out.
   */
  | { kind: 'erase'; x: number; y: number; armed: boolean; downX: number; downY: number }
  /** Two fingers: where they started, and the view at that moment. */
  | { kind: 'pinch'; ids: [number, number]; mid: Point; distance: number; view: View }
  /** Dragging a picture's corner. Sizes are the picture's when the drag began. */
  | { kind: 'resize'; id: string; startX: number; startY: number; width: number; height: number }
  /**
   * Dragging the corner of a label or function, which scales its font.
   * `origin` and `corner` are its top-left and bottom-right when the drag began.
   */
  | { kind: 'size'; id: string; origin: Point; corner: Point; size: number }

const MIN_ZOOM = 0.25
const MAX_ZOOM = 4
const DOUBLE_CLICK_MS = 350
const QUESTION_GAP = 280
/** Where each person's chosen tool widths are kept between visits, on their own device. */
const WIDTHS_KEY = 'practiceroom:widths'
/** Whether a pen has been used on this device, and what a finger does if so. */
const TOUCH_KEY = 'practiceroom:touch'
/** The sizes new labels and functions start at, on this device. */
const TEXT_SIZES_KEY = 'practiceroom:text-sizes'
/** How far a finger travels (screen pixels) before it starts moving the board on a pen device. */
const FINGER_PAN_SLOP = 10
/** How long the note about fingers moving the board stays up after a pen is first used. */
const PEN_NOTICE_MS = 7000
/** How close (in screen pixels) a pen-button tap must be to ink to select it. */
const TAP_REACH = 9
/** How far a finger moves (screen pixels) before the eraser starts erasing. */
const TOUCH_ERASE_SLOP = 8
/** A pen that has sent nothing for this long has left the board; stop ignoring fingers. */
const PEN_IDLE_MS = 1500
/** How long the pen must rest at the end of a line before the line is straightened. */
const HOLD_MS = 550
/** How far (screen pixels) a resting pen or mouse may drift and still count as resting; a finger drifts more. */
const HOLD_DRIFT = 5
const HOLD_DRIFT_TOUCH = 9
/** A line shorter than this (screen pixels) is not straightened: it is a dot or a tick. */
const STRAIGHT_MIN_LENGTH = 24
/** The space left between the pages of a PDF, in board units. */
const PAGE_GAP = 24
/** A new picture is shown at most this wide, in board units. */
const IMAGE_START_WIDTH = 520
const IMAGE_MIN_WIDTH = 48

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

/** Every sample the browser folded into one pointermove, so fast strokes keep their shape. */
const samplesOf = (event: React.PointerEvent): PointerEvent[] => {
  const samples = event.nativeEvent.getCoalescedEvents?.() ?? []
  return samples.length ? samples : [event.nativeEvent]
}

const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  !!target.closest('input, textarea, select, [contenteditable="true"], math-field')

/** World-space size of a label or function: measured when it was placed, kept in props. */
function itemRect(shape: Shape): Rect {
  const props = shape.props as { w?: unknown; h?: unknown }
  return {
    x: shape.x,
    y: shape.y,
    w: typeof props.w === 'number' ? props.w : shape.width,
    h: typeof props.h === 'number' ? props.h : shape.height,
  }
}

/** Inline styles for one run of a label. */
function runStyle(run: TextRun): React.CSSProperties | undefined {
  const lines = [run.u && 'underline', run.s && 'line-through'].filter(Boolean).join(' ')
  if (!run.b && !run.i && !lines) return undefined
  return {
    fontWeight: run.b ? 700 : undefined,
    fontStyle: run.i ? 'italic' : undefined,
    textDecorationLine: lines || undefined,
  }
}

/** Keep focus (and an editor's selection) where it is when a board control is pressed. */
const keepFocus = (event: React.PointerEvent | React.MouseEvent) => event.preventDefault()

// ---------------------------------------------------------------------------
// Layers. Memoized so a moving cursor or an in-progress stroke does not
// re-render every shape on the board.
// ---------------------------------------------------------------------------

const StrokeLayer = memo(function StrokeLayer({
  strokes,
  selected,
  hittable,
  highlighter,
}: {
  strokes: Shape[]
  selected: Set<string>
  hittable: boolean
  highlighter: boolean
}) {
  return (
    <svg
      className="board-svg"
      style={highlighter ? { mixBlendMode: 'multiply' } : undefined}
      aria-hidden="true"
    >
      {strokes.map((shape) => {
        const { pts, color, size } = strokeProps(shape)
        if (!Array.isArray(pts)) return null
        const d = strokePath(pts, shape.x, shape.y)
        return (
          <g key={shape.id}>
            {selected.has(shape.id) && (
              <path d={d} className="board-stroke-selected" strokeWidth={size + 8} />
            )}
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={size}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={highlighter ? HIGHLIGHTER_OPACITY : 1}
            />
            {hittable && (
              <path
                d={d}
                data-shape-id={shape.id}
                fill="none"
                stroke="transparent"
                strokeWidth={Math.max(size + 14, 18)}
                strokeLinecap="round"
                style={{ pointerEvents: 'stroke' }}
              />
            )}
          </g>
        )
      })}
    </svg>
  )
})

/**
 * Pictures sit under everything else, so they can be written on. A person can
 * pick up the ones they added, and the tutor any of them; the rest are part
 * of the background.
 */
const ImageLayer = memo(function ImageLayer({
  images,
  selected,
  hittable,
  canPick,
}: {
  images: Shape[]
  selected: Set<string>
  hittable: boolean
  canPick: (shape: Shape) => boolean
}) {
  return (
    <>
      {images.map((shape) => {
        const src = boardImageSrc(shape)
        if (!src) return null
        return (
          <div
            key={shape.id}
            data-shape-id={shape.id}
            className={cn('board-image', selected.has(shape.id) && 'is-selected')}
            style={{
              left: shape.x,
              top: shape.y,
              width: shape.width,
              height: shape.height,
              pointerEvents: hittable && canPick(shape) ? 'auto' : 'none',
            }}
          >
            <img src={src} alt="Picture on the board" draggable={false} decoding="async" />
          </div>
        )
      })}
    </>
  )
})

const ItemLayer = memo(function ItemLayer({
  items,
  selected,
  hittable,
  editingId,
}: {
  items: Shape[]
  selected: Set<string>
  hittable: boolean
  editingId: string | null
}) {
  return (
    <>
      {items.map((shape) => {
        const isSelected = selected.has(shape.id)
        if (shape.type === 'math') {
          if (shape.id === editingId) return null
          return (
            <div
              key={shape.id}
              data-shape-id={shape.id}
              className={cn('board-math', isSelected && 'is-selected')}
              style={{
                left: shape.x,
                top: shape.y,
                fontSize: itemFontSize(shape),
                pointerEvents: hittable ? 'auto' : 'none',
              }}
              dangerouslySetInnerHTML={{ __html: renderLatex(String(mathProps(shape).latex ?? '')) }}
            />
          )
        }
        if (shape.type === 'text') {
          if (shape.id === editingId) return null
          // Drawn from checked runs as React text, never as markup.
          return (
            <div
              key={shape.id}
              data-shape-id={shape.id}
              className={cn('board-text', isSelected && 'is-selected')}
              style={{
                left: shape.x,
                top: shape.y,
                fontSize: itemFontSize(shape),
                pointerEvents: hittable ? 'auto' : 'none',
              }}
            >
              {labelRuns(shape).map((run, index) => (
                <span key={index} style={runStyle(run)}>
                  {run.t}
                </span>
              ))}
            </div>
          )
        }
        if (shape.type === 'question') {
          const { n, title, text } = questionProps(shape)
          return (
            <div
              key={shape.id}
              data-shape-id={shape.id}
              className={cn('board-question', isSelected && 'is-selected')}
              style={{
                left: shape.x,
                top: shape.y,
                width: QUESTION_CARD_WIDTH,
                pointerEvents: hittable ? 'auto' : 'none',
              }}
            >
              <div className="board-question-head">
                <span className="board-question-number">Question {n}</span>
                <span className="board-question-title">{title}</span>
              </div>
              <Markdown className="board-question-body">{text}</Markdown>
            </div>
          )
        }
        return null
      })}
    </>
  )
})

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------

export const Board = forwardRef<BoardHandle, BoardProps>(function Board(
  { roomId, myUserId, ownerId, isTutor, onCheck, onAddPictures, onPeers },
  ref,
) {
  const {
    shapes,
    connected,
    canWrite,
    addShape,
    moveShape,
    resizeShape,
    updateShape,
    deleteShape,
    undo,
    redo,
  } = useCanvas(roomId)
  const { peers, updateState } = usePresenceRoom(roomId)

  const containerRef = useRef<HTMLDivElement>(null)
  const [view, setViewState] = useState<View>({ x: -96, y: -72, zoom: 1 })
  const viewRef = useRef(view)
  const setView = useCallback((next: View) => {
    viewRef.current = next
    setViewState(next)
  }, [])

  const [tool, setTool] = useState<Tool>('pen')
  const [penColor, setPenColor] = useState(PEN_COLORS[0].value)
  // Pen, highlighter and eraser widths. Remembered on this device; a browser
  // that refuses storage simply starts from the defaults each time.
  const [widths, setWidths] = useState<ToolWidths>(() => {
    try {
      return readWidths(JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? 'null'))
    } catch {
      return readWidths(null)
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths))
    } catch {
      // Private windows and blocked storage: the widths last for this visit.
    }
  }, [widths])
  const setWidth = useCallback(
    (which: WidthTool, value: number) => setWidths((prev) => ({ ...prev, [which]: value })),
    [],
  )

  // Pen and finger on the same device (an iPad with a Pencil, a Surface): once
  // a pen has been used here, a finger moves the board under the drawing
  // tools. Remembered on the device, like the widths.
  const [touchMode, setTouchMode] = useState<TouchMode>(() => {
    try {
      return readTouchMode(JSON.parse(localStorage.getItem(TOUCH_KEY) ?? 'null'))
    } catch {
      return readTouchMode(null)
    }
  })
  const [penNotice, setPenNotice] = useState(false)
  useEffect(() => {
    try {
      localStorage.setItem(TOUCH_KEY, JSON.stringify(touchMode))
    } catch {
      // Blocked storage: the mode lasts for this visit.
    }
  }, [touchMode])
  useEffect(() => {
    if (!penNotice) return
    const timer = window.setTimeout(() => setPenNotice(false), PEN_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [penNotice])
  /** A pen has touched or hovered over the board. The first time, fingers stop drawing. */
  const noticePen = (pointerType: string) => {
    if (pointerType !== 'pen' || touchMode.penSeen) return
    setTouchMode({ penSeen: true, fingerDraws: false })
    setPenNotice(true)
  }
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHTER_COLORS[2].value)

  // The sizes new labels and functions start at. Remembered on this device.
  const [textSizes, setTextSizes] = useState<TextSizes>(() => {
    try {
      return readTextSizes(JSON.parse(localStorage.getItem(TEXT_SIZES_KEY) ?? 'null'))
    } catch {
      return readTextSizes(null)
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(TEXT_SIZES_KEY, JSON.stringify(textSizes))
    } catch {
      // Blocked storage: the sizes last for this visit.
    }
  }, [textSizes])
  /** Styles a new label starts in, chosen with the style buttons before clicking the board. */
  const [labelStyles, setLabelStyles] = useState<StyleFlags>({})
  /** Styles at the caret or selection of the open label editor. */
  const [editorStyles, setEditorStyles] = useState<StyleFlags>({})
  const [showGuide, setShowGuide] = useState(false)
  /** A label or function whose corner is being dragged, at the size it would be now. */
  const [sizing, setSizing] = useState<{ id: string; size: number } | null>(null)

  const [pending, setPending] = useState<Shape[]>([])
  const [patches, setPatches] = useState<Map<string, Patch>>(() => new Map())
  const [erased, setErased] = useState<Map<string, Shape>>(() => new Map())
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [drag, setDrag] = useState<{ ids: Set<string>; dx: number; dy: number } | null>(null)
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const [region, setRegion] = useState<Rect | null>(null)
  const [checking, setChecking] = useState(false)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [draftTick, setDraftTick] = useState(0)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [resizing, setResizing] = useState<{ id: string; width: number; height: number } | null>(null)
  const [uploading, setUploading] = useState(0)
  /** Which page of a PDF is going up, for the status line. */
  const [pageProgress, setPageProgress] = useState<{ done: number; total: number } | null>(null)

  const gesture = useRef<Gesture | null>(null)
  // Which pointer owns the gesture, so a second one cannot end or steer it.
  const activePointer = useRef<{ id: number; type: string; at: number } | null>(null)
  /** Fingers currently on the board, by pointer id, in screen pixels. */
  const touches = useRef(new Map<number, Point>())
  const fileInput = useRef<HTMLInputElement>(null)
  /** Wraps the typed math and question cards: the part of an export that is HTML. */
  const itemsLayer = useRef<HTMLDivElement>(null)
  const draft = useRef<number[]>([])
  const draftFrame = useRef(0)
  // Hold-to-straighten: the timer that fires when the pen has rested, where it
  // was resting (screen pixels), and where the pen is now (board units).
  const holdTimer = useRef(0)
  const holdAt = useRef<Point>({ x: 0, y: 0 })
  const drawEnd = useRef<Point>({ x: 0, y: 0 })
  const cursorFrame = useRef(0)
  const cursorPoint = useRef<{ x: number; y: number } | null>(null)
  const lastTap = useRef<{ id: string | null; at: number }>({ id: null, at: 0 })
  const editorKey = useRef(0)
  const textEditor = useRef<TextEditorHandle>(null)
  const mathEditor = useRef<EditorHandle>(null)
  const eraserRing = useRef<HTMLDivElement>(null)
  const lastPointerType = useRef('')
  // Read by pointer handlers that can fire several times before a re-render.
  const erasedRef = useRef(erased)
  erasedRef.current = erased

  // --- Synced shapes + local overlay ---------------------------------------

  const hookById = useMemo(() => new Map(shapes.map((shape) => [shape.id, shape])), [shapes])

  const all = useMemo(() => {
    const merged: Shape[] = []
    for (const shape of shapes) {
      if (erased.get(shape.id) === shape) continue
      const patch = patches.get(shape.id)
      if (!patch || patch.base !== shape) {
        merged.push(shape)
        continue
      }
      merged.push({
        ...shape,
        x: patch.x ?? shape.x,
        y: patch.y ?? shape.y,
        width: patch.width ?? shape.width,
        height: patch.height ?? shape.height,
        props: patch.props ? { ...shape.props, ...patch.props } : shape.props,
      })
    }
    for (const shape of pending) if (!hookById.has(shape.id)) merged.push(shape)
    return merged
  }, [shapes, pending, patches, erased, hookById])

  const allRef = useRef(all)
  allRef.current = all

  // Drop pending copies once the server's version exists, and patches and
  // eraser hides whose base shape has been removed or replaced by a newer message.
  useEffect(() => {
    setPending((prev) => {
      const next = prev.filter((shape) => !hookById.has(shape.id))
      return next.length === prev.length ? prev : next
    })
    setPatches((prev) => {
      let changed = false
      const next = new Map(prev)
      for (const [id, patch] of prev) {
        if (hookById.get(id) !== patch.base) {
          next.delete(id)
          changed = true
        }
      }
      return changed ? next : prev
    })
    setErased((prev) => {
      let changed = false
      const next = new Map(prev)
      for (const [id, base] of prev) {
        if (hookById.get(id) !== base) {
          next.delete(id)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [hookById])

  // What is on screen right now: the synced shapes with any drag or resize in
  // progress applied, before it has been sent.
  const visible = useMemo(() => {
    if (!drag && !resizing && !sizing) return all
    return all.map((shape) => {
      if (drag?.ids.has(shape.id)) return { ...shape, x: shape.x + drag.dx, y: shape.y + drag.dy }
      if (resizing?.id === shape.id) return { ...shape, width: resizing.width, height: resizing.height }
      if (sizing?.id === shape.id) return { ...shape, props: { ...shape.props, size: sizing.size } }
      return shape
    })
  }, [all, drag, resizing, sizing])

  const penStrokes = useMemo(
    () => visible.filter((s) => s.type === 'stroke' && !strokeProps(s).hl),
    [visible],
  )
  const highlightStrokes = useMemo(
    () => visible.filter((s) => s.type === 'stroke' && strokeProps(s).hl),
    [visible],
  )
  const images = useMemo(() => visible.filter((s) => s.type === 'image'), [visible])
  const items = useMemo(
    () => visible.filter((s) => s.type !== 'stroke' && s.type !== 'image'),
    [visible],
  )

  const patchShape = useCallback(
    (id: string, change: Omit<Patch, 'base'>) => {
      const base = hookById.get(id)
      if (!base) return
      setPatches((prev) => {
        const existing = prev.get(id)
        const merged: Patch =
          existing && existing.base === base
            ? { ...existing, ...change, props: { ...existing.props, ...change.props } }
            : { base, ...change }
        return new Map(prev).set(id, merged)
      })
    },
    [hookById],
  )

  const addLocal = useCallback(
    (shape: Pick<Shape, 'id' | 'type' | 'x' | 'y' | 'width' | 'height' | 'props'>) => {
      const now = new Date().toISOString()
      setPending((prev) => [
        ...prev,
        { ...shape, createdBy: myUserId, createdAt: now, updatedAt: now },
      ])
      addShape(shape)
    },
    [addShape, myUserId],
  )

  // --- Coordinates ---------------------------------------------------------

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const box = containerRef.current?.getBoundingClientRect()
    const v = viewRef.current
    return {
      x: (clientX - (box?.left ?? 0)) / v.zoom + v.x,
      y: (clientY - (box?.top ?? 0)) / v.zoom + v.y,
    }
  }, [])

  const zoomAt = useCallback(
    (clientX: number, clientY: number, nextZoom: number) => {
      const box = containerRef.current?.getBoundingClientRect()
      if (!box) return
      const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM)
      const anchor = toWorld(clientX, clientY)
      setView({
        zoom,
        x: anchor.x - (clientX - box.left) / zoom,
        y: anchor.y - (clientY - box.top) / zoom,
      })
    },
    [setView, toWorld],
  )

  const zoomBy = useCallback(
    (factor: number) => {
      const box = containerRef.current?.getBoundingClientRect()
      if (!box) return
      zoomAt(box.left + box.width / 2, box.top + box.height / 2, viewRef.current.zoom * factor)
    },
    [zoomAt],
  )

  /** On-screen size of a shape in world units (cards grow with their text). */
  const measure = useCallback(
    (shape: Shape): Rect => {
      if (shape.type === 'stroke') return shapeRect(shape)
      const element = containerRef.current?.querySelector(
        `[data-shape-id="${CSS.escape(shape.id)}"]`,
      )
      if (element) {
        const box = element.getBoundingClientRect()
        const topLeft = toWorld(box.left, box.top)
        const zoom = viewRef.current.zoom
        return { x: topLeft.x, y: topLeft.y, w: box.width / zoom, h: box.height / zoom }
      }
      return isTyped(shape) ? itemRect(shape) : shapeRect(shape)
    },
    [toWorld],
  )

  /** The <img> on screen for a picture shape: what a capture or an export draws from. */
  const pictureOf = useCallback(
    (shape: Shape) =>
      containerRef.current?.querySelector<HTMLImageElement>(
        `[data-shape-id="${CSS.escape(shape.id)}"] img`,
      ) ?? null,
    [],
  )

  // --- Presence ------------------------------------------------------------

  useEffect(() => {
    onPeers?.(peers.map((peer) => ({ userId: peer.userId, userName: peer.userName })))
  }, [peers, onPeers])

  const publishCursor = useCallback(
    (point: { x: number; y: number } | null) => {
      cursorPoint.current = point
      if (cursorFrame.current) return
      cursorFrame.current = requestAnimationFrame(() => {
        cursorFrame.current = 0
        const latest = cursorPoint.current
        updateState({ cursor: latest ? { x: Math.round(latest.x), y: Math.round(latest.y) } : null })
      })
    },
    [updateState],
  )

  // A reconnect rejoins presence with empty state, so re-send the check box.
  useEffect(() => {
    if (isTutor) updateState({ region: region ?? null, checking })
  }, [isTutor, region, checking, updateState])

  // --- Questions (tutor) ---------------------------------------------------

  useImperativeHandle(
    ref,
    () => ({
      addQuestion({ questionId, title, text }) {
        const box = containerRef.current?.getBoundingClientRect()
        const v = viewRef.current
        const questions = allRef.current.filter((shape) => shape.type === 'question')
        let x = v.x + 72 / v.zoom
        let y = v.y + 96 / v.zoom
        if (questions.length) {
          const last = questions.reduce((a, b) => (measure(a).y > measure(b).y ? a : b))
          const lastRect = measure(last)
          x = lastRect.x
          y = lastRect.y + lastRect.h + QUESTION_GAP
        }
        addLocal({
          id: crypto.randomUUID(),
          type: 'question',
          x,
          y,
          width: QUESTION_CARD_WIDTH,
          height: 140,
          props: { qid: questionId, title, text, n: questions.length + 1 },
        })
        // Bring the new card into the tutor's view if it landed off-screen.
        if (box) {
          const bottom = v.y + box.height / v.zoom
          const right = v.x + box.width / v.zoom
          if (y + 200 > bottom || y < v.y || x < v.x || x + QUESTION_CARD_WIDTH > right) {
            setView({ ...v, x: x - 72 / v.zoom, y: y - 96 / v.zoom })
          }
        }
      },
      async exportAs(format, title) {
        // Selection outlines belong to the screen, not to the board: clear
        // them and let that paint before the cards are copied.
        setSelection(new Set())
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        })
        const shapes = allRef.current
        const bounds = contentBounds(shapes, measure)
        if (!bounds) return false
        const canvas = await renderBoard({ shapes, bounds, items: itemsLayer.current, pictureOf })
        saveBlob(await exportBlob(canvas, bounds, format), exportFileName(title, format))
        return true
      },
    }),
    [addLocal, measure, pictureOf, setView],
  )

  // --- Editing labels and functions -----------------------------------------

  const editorRef = useRef(editor)
  editorRef.current = editor

  const openEditor = useCallback((next: Omit<EditorState, 'key'>) => {
    editorKey.current += 1
    setSelection(new Set())
    setEditorStyles({})
    setEditor({ ...next, key: editorKey.current })
  }, [])

  /** Open the editor for a label or function already on the board. */
  const editShape = useCallback(
    (shape: Shape) => {
      const kind = shape.type === 'text' ? 'text' : 'math'
      openEditor({
        kind,
        id: shape.id,
        x: shape.x,
        y: shape.y,
        latex: kind === 'math' ? String(mathProps(shape).latex ?? '') : '',
        runs: kind === 'text' ? labelRuns(shape) : [],
        size: itemFontSize(shape),
      })
    },
    [openEditor],
  )

  /** The open editor, either kind. */
  const openEditorHandle = (): EditorHandle | null => textEditor.current ?? mathEditor.current

  /** Place whatever is being typed, as if Enter had been pressed. */
  const finishEditing = () => {
    if (!editorRef.current) return
    // A size typed into the size box but not yet entered counts.
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('[data-editor-keep]')) active.blur()
    openEditorHandle()?.commit()
  }

  /** Change the size of what is being typed. A new one also sets the size the next one starts at. */
  const setEditorSize = (size: number) => {
    const current = editorRef.current
    if (!current) return
    const next = { ...current, size }
    // Ahead of the render, so a commit straight after this sees the new size.
    editorRef.current = next
    setEditor(next)
    if (!current.id) setTextSizes((prev) => ({ ...prev, [current.kind === 'text' ? 'label' : 'math']: size }))
  }

  /** Board units from a measured editor, which is drawn at the board's zoom. */
  const worldSize = (width: number, height: number) => {
    const zoom = viewRef.current.zoom
    return { w: Math.max(12, width / zoom), h: Math.max(12, height / zoom) }
  }

  const commitMath = useCallback(
    (result: MathCommit) => {
      const current = editorRef.current
      if (!current) return
      editorRef.current = null
      setEditor(null)
      const { w, h } = worldSize(result.width, result.height)
      const size = current.size
      if (current.id) {
        const shape = allRef.current.find((candidate) => candidate.id === current.id)
        if (!result.latex) {
          deleteShape(current.id)
        } else if (result.latex !== current.latex || !shape || itemFontSize(shape) !== size) {
          // Size rides in props so an edit is one update (and one undo step).
          const props = { latex: result.latex, size, w, h }
          patchShape(current.id, { props })
          updateShape(current.id, props)
        }
      } else if (result.latex) {
        addLocal({
          id: crypto.randomUUID(),
          type: 'math',
          x: current.x,
          y: current.y,
          width: w,
          height: h,
          props: { latex: result.latex, size, w, h },
        })
      }
    },
    [addLocal, deleteShape, patchShape, updateShape],
  )

  const commitText = useCallback(
    (result: TextCommit) => {
      const current = editorRef.current
      if (!current) return
      editorRef.current = null
      setEditor(null)
      const { w, h } = worldSize(result.width, result.height)
      const size = current.size
      // Checked like anyone else's, so what is stored is what others will show.
      const runs = readRuns(result.runs)
      if (current.id) {
        const shape = allRef.current.find((candidate) => candidate.id === current.id)
        if (!runs.length) {
          deleteShape(current.id)
        } else if (!sameRuns(runs, current.runs) || !shape || itemFontSize(shape) !== size) {
          const props = { runs, size, w, h }
          patchShape(current.id, { props })
          updateShape(current.id, props)
        }
      } else if (runs.length) {
        addLocal({
          id: crypto.randomUUID(),
          type: 'text',
          x: current.x,
          y: current.y,
          width: w,
          height: h,
          props: { runs, size, w, h },
        })
      }
    },
    [addLocal, deleteShape, patchShape, updateShape],
  )

  const cancelEditor = useCallback(() => {
    editorRef.current = null
    setEditor(null)
  }, [])

  /** Give a label or function a new font size, scaling its measured box with it. */
  const resizeItem = useCallback(
    (shape: Shape, size: number) => {
      const from = itemFontSize(shape)
      if (size === from) return
      const box = itemRect(shape)
      const props = { size, w: (box.w * size) / from, h: (box.h * size) / from }
      patchShape(shape.id, { props })
      updateShape(shape.id, props)
    },
    [patchShape, updateShape],
  )

  // --- Pointer gestures ----------------------------------------------------

  // Question cards are the tutor's to move or remove, and a picture belongs to
  // whoever added it (see `mayChange`).
  const canMove = useCallback(
    (shape: Shape | undefined): boolean => !!shape && mayChange(shape, { userId: myUserId, isTutor }),
    [isTutor, myUserId],
  )

  const finishStroke = useCallback(
    (highlighter: boolean) => {
      const points = draft.current
      draft.current = []
      setDraftTick((tick) => tick + 1)
      if (points.length < 2) return
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (let i = 0; i < points.length; i += 2) {
        minX = Math.min(minX, points[i])
        maxX = Math.max(maxX, points[i])
        minY = Math.min(minY, points[i + 1])
        maxY = Math.max(maxY, points[i + 1])
      }
      const pts = points.map((value, index) =>
        Math.round((value - (index % 2 === 0 ? minX : minY)) * 10) / 10,
      )
      addLocal({
        id: crypto.randomUUID(),
        type: 'stroke',
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
        props: {
          pts,
          color: highlighter ? highlightColor : penColor,
          size: highlighter ? widths.highlighter : widths.pen,
          hl: highlighter,
        },
      })
    },
    [addLocal, highlightColor, penColor, widths.highlighter, widths.pen],
  )

  const capture = (pointerId: number) => {
    try {
      containerRef.current?.setPointerCapture(pointerId)
    } catch {
      // The pointer was already released; the gesture just ends at the edge.
    }
  }

  /** Show the eraser's outline at a screen position, or hide it with `null`. */
  const moveEraserRing = (at: { clientX: number; clientY: number } | null) => {
    const ring = eraserRing.current
    if (!ring) return
    if (!at) {
      delete ring.dataset.on
      return
    }
    const box = containerRef.current?.getBoundingClientRect()
    ring.style.transform = `translate(${at.clientX - (box?.left ?? 0)}px, ${at.clientY - (box?.top ?? 0)}px)`
    ring.dataset.on = ''
  }

  /** Erase every stroke the eraser passed over between two world points. */
  const eraseAlong = (from: Point, to: Point) => {
    const radius = widths.eraser / 2 / viewRef.current.zoom
    let next: Map<string, Shape> | null = null
    for (const shape of allRef.current) {
      if (shape.type !== 'stroke') continue
      // Only ink the server already has: its delete message is what ends the hide.
      const base = hookById.get(shape.id)
      if (!base || erasedRef.current.get(shape.id) === base) continue
      if (!sweepTouchesStroke(shape, from, to, radius)) continue
      next ??= new Map(erasedRef.current)
      next.set(shape.id, base)
      deleteShape(shape.id)
    }
    if (next) {
      erasedRef.current = next
      setErased(next)
    }
  }

  /**
   * The topmost shape under a world point, found by geometry. The Select
   * tool's clickable layers are only rendered while that tool is active, so a
   * pen-button selection under another tool cannot use them.
   */
  const hitAt = (point: Point): string | null => {
    const shapesHere = allRef.current
    const reach = TAP_REACH / viewRef.current.zoom
    for (let i = shapesHere.length - 1; i >= 0; i--) {
      const shape = shapesHere[i]
      if (shape.type === 'stroke' && sweepTouchesStroke(shape, point, point, reach)) return shape.id
    }
    for (let i = shapesHere.length - 1; i >= 0; i--) {
      const shape = shapesHere[i]
      if (shape.type === 'stroke') continue
      // Someone else's picture is background, not something to pick up.
      if (shape.type === 'image' && !canMove(shape)) continue
      const box = measure(shape)
      if (
        point.x >= box.x &&
        point.x <= box.x + box.w &&
        point.y >= box.y &&
        point.y <= box.y + box.h
      ) {
        return shape.id
      }
    }
    return null
  }

  /** Give up the gesture in progress without committing any of it. */
  const cancelGesture = () => {
    const active = gesture.current
    gesture.current = null
    activePointer.current = null
    if (!active) return
    if (active.kind === 'draw') {
      window.clearTimeout(holdTimer.current)
      draft.current = []
      setDraftTick((tick) => tick + 1)
    } else if (active.kind === 'move') setDrag(null)
    else if (active.kind === 'marquee') setMarquee(null)
    else if (active.kind === 'region') setRegion(null)
    else if (active.kind === 'erase') moveEraserRing(null)
    else if (active.kind === 'resize') setResizing(null)
    else if (active.kind === 'size') setSizing(null)
  }

  /**
   * Start (or restart) the wait for the pen to rest. If it is still resting
   * here when the wait ends, and what has been drawn looks like a line, the
   * stroke becomes a straight line from its start to the pen, as in OneNote.
   */
  const armHold = (clientX: number, clientY: number) => {
    window.clearTimeout(holdTimer.current)
    holdAt.current = { x: clientX, y: clientY }
    const stroke = gesture.current
    holdTimer.current = window.setTimeout(() => {
      // Only if this same stroke is still being drawn freehand.
      if (gesture.current !== stroke || stroke?.kind !== 'draw' || stroke.straight) return
      const end = drawEnd.current
      const drawn = [...draft.current, end.x, end.y]
      if (!looksStraight(drawn, STRAIGHT_MIN_LENGTH / viewRef.current.zoom)) return
      straighten()
    }, HOLD_MS)
  }

  /**
   * Turn the stroke being drawn into a straight line from where it began to
   * where the pointer is now. Holding Shift does this at once, whatever has
   * been drawn so far; resting does it only for a stroke that looks like a line.
   */
  const straighten = () => {
    const stroke = gesture.current
    if (stroke?.kind !== 'draw' || stroke.straight) return
    window.clearTimeout(holdTimer.current)
    stroke.straight = true
    const end = drawEnd.current
    draft.current = [draft.current[0], draft.current[1], end.x, end.y]
    setDraftTick((tick) => tick + 1)
  }

  /** A second finger has landed: whatever the first was doing becomes a pinch. */
  const beginPinch = () => {
    cancelGesture()
    const [[idA, a], [idB, b]] = [...touches.current]
    const box = containerRef.current?.getBoundingClientRect()
    capture(idA)
    capture(idB)
    gesture.current = {
      kind: 'pinch',
      ids: [idA, idB],
      mid: { x: (a.x + b.x) / 2 - (box?.left ?? 0), y: (a.y + b.y) / 2 - (box?.top ?? 0) },
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      view: viewRef.current,
    }
  }

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    lastPointerType.current = event.pointerType
    noticePen(event.pointerType)
    const bind = penBind(event)
    if (event.button === 2 && !bind) return
    if ((event.target as Element).closest('[data-board-ui]')) return
    if (!containerRef.current) return
    // Touching the board places a label or function that is open, even when
    // focus had gone to the size box and the editor never saw it leave.
    finishEditing()

    if (event.pointerType === 'touch') {
      // A palm that lands while the pen is writing is not a second finger.
      const owner = activePointer.current
      if (gesture.current && owner?.type === 'pen' && performance.now() - owner.at < PEN_IDLE_MS) {
        return
      }
      // The first finger of a touch means no others are down, whatever is remembered.
      if (event.isPrimary) touches.current.clear()
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touches.current.size === 2) {
        beginPinch()
        return
      }
      if (touches.current.size > 2) return
    }

    // One pointer at a time: a new one takes over from whatever was in progress.
    cancelGesture()
    beginGesture(event, bind)
    if (gesture.current) {
      activePointer.current = { id: event.pointerId, type: event.pointerType, at: performance.now() }
    }
  }

  /** Start the gesture for a pointer that has just gone down, if it starts one. */
  const beginGesture = (event: React.PointerEvent<HTMLDivElement>, bind: ReturnType<typeof penBind>) => {
    const target = event.target as Element
    const world = toWorld(event.clientX, event.clientY)

    // The corner handle of the selected picture resizes it.
    const resizeId = target.closest('[data-resize]')?.getAttribute('data-resize')
    if (resizeId) {
      const shape = allRef.current.find((candidate) => candidate.id === resizeId)
      if (!shape || !canWrite) return
      capture(event.pointerId)
      gesture.current = {
        kind: 'resize',
        id: resizeId,
        startX: world.x,
        startY: world.y,
        width: shape.width,
        height: shape.height,
      }
      return
    }

    // The corner handle of the selected label or function scales its font.
    const sizeId = target.closest('[data-size-handle]')?.getAttribute('data-size-handle')
    if (sizeId) {
      const shape = allRef.current.find((candidate) => candidate.id === sizeId)
      if (!shape || !canWrite) return
      const box = measure(shape)
      capture(event.pointerId)
      gesture.current = {
        kind: 'size',
        id: sizeId,
        origin: { x: box.x, y: box.y },
        corner: { x: box.x + box.w, y: box.y + box.h },
        size: itemFontSize(shape),
      }
      return
    }

    // On a device where a pen is in use, a finger moves the board instead of drawing.
    const fingerPans = event.pointerType === 'touch' && fingerMovesBoard(touchMode, tool)
    const panning = !bind && (event.button === 1 || tool === 'pan' || spaceHeld || fingerPans)

    // The eraser tool, or a pen's eraser end under any tool.
    if (bind === 'erase' || (tool === 'eraser' && !bind && !panning)) {
      if (!canWrite) return
      capture(event.pointerId)
      const finger = event.pointerType === 'touch'
      gesture.current = {
        kind: 'erase',
        x: world.x,
        y: world.y,
        armed: !finger,
        downX: event.clientX,
        downY: event.clientY,
      }
      if (!finger) {
        moveEraserRing(event)
        eraseAlong(world, world)
      }
      return
    }

    // The pen's side button selects for this one gesture.
    const active: Tool = bind === 'select' ? 'select' : tool
    const hitId =
      bind === 'select'
        ? hitAt(world)
        : (target.closest('[data-shape-id]')?.getAttribute('data-shape-id') ?? null)

    if (panning) {
      capture(event.pointerId)
      gesture.current = {
        kind: 'pan',
        startX: event.clientX,
        startY: event.clientY,
        view: viewRef.current,
        slop: fingerPans ? FINGER_PAN_SLOP : 0,
      }
      return
    }

    if (active === 'region') {
      if (!isTutor || checking) return
      capture(event.pointerId)
      gesture.current = { kind: 'region', startX: world.x, startY: world.y }
      setRegion({ x: world.x, y: world.y, w: 0, h: 0 })
      return
    }

    if (!canWrite) return
    capture(event.pointerId)

    if (active === 'pen' || active === 'highlighter') {
      // A selection made with the pen's side button should not linger under new ink.
      if (selection.size) setSelection(new Set())
      gesture.current = { kind: 'draw', straight: false }
      draft.current = [world.x, world.y]
      drawEnd.current = world
      // Shift held as the stroke begins: a straight line from the first moment.
      if (event.shiftKey) straighten()
      else armHold(event.clientX, event.clientY)
      setDraftTick((tick) => tick + 1)
      return
    }

    if (active === 'text' || active === 'math') {
      gesture.current = { kind: 'type', startX: event.clientX, startY: event.clientY, hitId }
      return
    }

    // Select tool.
    const hit = hitId ? allRef.current.find((shape) => shape.id === hitId) : undefined
    if (hit) {
      const now = Date.now()
      const isDouble = lastTap.current.id === hit.id && now - lastTap.current.at < DOUBLE_CLICK_MS
      lastTap.current = { id: hit.id, at: now }
      if (isDouble && isTyped(hit)) {
        gesture.current = null
        editShape(hit)
        return
      }
      let next = selection
      if (event.shiftKey) {
        next = new Set(selection)
        if (next.has(hit.id)) next.delete(hit.id)
        else next.add(hit.id)
      } else if (!selection.has(hit.id)) {
        next = new Set([hit.id])
      }
      setSelection(next)
      const ids = [...next].filter((id) => canMove(allRef.current.find((s) => s.id === id)))
      gesture.current = { kind: 'move', startX: world.x, startY: world.y, ids, moved: false }
      return
    }
    lastTap.current = { id: null, at: 0 }
    if (!event.shiftKey) setSelection(new Set())
    gesture.current = { kind: 'marquee', startX: world.x, startY: world.y }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (touches.current.has(event.pointerId)) {
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    }
    noticePen(event.pointerType)
    const active = gesture.current

    if (active?.kind === 'pinch') {
      const a = touches.current.get(active.ids[0])
      const b = touches.current.get(active.ids[1])
      const box = containerRef.current?.getBoundingClientRect()
      if (!a || !b || !box) return
      const mid = { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top }
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      setView(pinchView(active.view, active.mid, active.distance, mid, distance, MIN_ZOOM, MAX_ZOOM))
      return
    }

    const world = toWorld(event.clientX, event.clientY)
    publishCursor(world)
    if (!active) {
      // With the eraser selected, its outline follows a mouse or a hovering pen.
      if (tool === 'eraser' && event.pointerType !== 'touch') {
        moveEraserRing((event.target as Element).closest('[data-board-ui]') ? null : event)
      }
      return
    }
    const owner = activePointer.current
    if (owner && owner.id !== event.pointerId) return
    if (owner) owner.at = performance.now()

    switch (active.kind) {
      case 'pan': {
        if (active.slop) {
          const moved = Math.hypot(event.clientX - active.startX, event.clientY - active.startY)
          if (moved < active.slop) break
          // Start moving from here, so the board does not jump by the slop.
          active.slop = 0
          active.startX = event.clientX
          active.startY = event.clientY
          break
        }
        const { view: start } = active
        setView({
          zoom: start.zoom,
          x: start.x - (event.clientX - active.startX) / start.zoom,
          y: start.y - (event.clientY - active.startY) / start.zoom,
        })
        break
      }
      case 'resize': {
        // The corner follows the pointer; the height keeps the picture's shape.
        const width = Math.max(IMAGE_MIN_WIDTH, active.width + (world.x - active.startX))
        setResizing({ id: active.id, width, height: (width * active.height) / active.width })
        break
      }
      case 'size':
        setSizing({ id: active.id, size: draggedFontSize(active, world) })
        break
      case 'erase': {
        if (!active.armed) {
          const moved = Math.hypot(event.clientX - active.downX, event.clientY - active.downY)
          if (moved < TOUCH_ERASE_SLOP) break
          active.armed = true
        }
        let from: Point = { x: active.x, y: active.y }
        for (const sample of samplesOf(event)) {
          const to = toWorld(sample.clientX, sample.clientY)
          eraseAlong(from, to)
          from = to
        }
        active.x = from.x
        active.y = from.y
        moveEraserRing(event)
        break
      }
      case 'draw': {
        drawEnd.current = world
        // Shift pressed partway through: what has been drawn becomes a line.
        if (event.shiftKey) straighten()
        if (active.straight) {
          // Already straightened: the far end follows the pointer.
          draft.current = [draft.current[0], draft.current[1], world.x, world.y]
        } else {
          const minStep = 1.2 / viewRef.current.zoom
          for (const sample of samplesOf(event)) {
            const point = toWorld(sample.clientX, sample.clientY)
            const points = draft.current
            const dx = point.x - points[points.length - 2]
            const dy = point.y - points[points.length - 1]
            if (dx * dx + dy * dy >= minStep * minStep) points.push(point.x, point.y)
          }
          // Moving on restarts the wait; trembling in place does not.
          const drift = event.pointerType === 'touch' ? HOLD_DRIFT_TOUCH : HOLD_DRIFT
          const moved = Math.hypot(event.clientX - holdAt.current.x, event.clientY - holdAt.current.y)
          if (moved > drift) armHold(event.clientX, event.clientY)
        }
        if (!draftFrame.current) {
          draftFrame.current = requestAnimationFrame(() => {
            draftFrame.current = 0
            setDraftTick((tick) => tick + 1)
          })
        }
        break
      }
      case 'move': {
        const dx = world.x - active.startX
        const dy = world.y - active.startY
        if (!active.moved && Math.hypot(dx, dy) * viewRef.current.zoom < 3) break
        active.moved = true
        setDrag({ ids: new Set(active.ids), dx, dy })
        break
      }
      case 'marquee':
        setMarquee(rectFromPoints(active.startX, active.startY, world.x, world.y))
        break
      case 'region':
        setRegion(rectFromPoints(active.startX, active.startY, world.x, world.y))
        break
      case 'type':
        break
    }
  }

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    touches.current.delete(event.pointerId)
    const active = gesture.current
    if (!active) return
    const container = containerRef.current
    const release = (pointerId: number) => {
      if (container?.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId)
    }

    if (active.kind === 'pinch') {
      // Either finger lifting ends the pinch; the one still down does nothing more.
      if (!active.ids.includes(event.pointerId)) return
      gesture.current = null
      active.ids.forEach(release)
      return
    }

    const owner = activePointer.current
    if (owner && owner.id !== event.pointerId) return
    gesture.current = null
    activePointer.current = null
    release(event.pointerId)
    const world = toWorld(event.clientX, event.clientY)

    switch (active.kind) {
      case 'erase':
        // A finger that tapped without moving erases what it tapped.
        if (!active.armed && event.type !== 'pointercancel') eraseAlong(world, world)
        // With the eraser selected, the outline stays under a mouse or pen.
        if (tool !== 'eraser' || event.pointerType === 'touch') moveEraserRing(null)
        break
      case 'resize': {
        setResizing(null)
        const width = Math.max(IMAGE_MIN_WIDTH, active.width + (world.x - active.startX))
        if (Math.abs(width - active.width) < 0.5) break
        const height = (width * active.height) / active.width
        patchShape(active.id, { width, height })
        resizeShape(active.id, width, height)
        break
      }
      case 'size': {
        setSizing(null)
        const shape = allRef.current.find((candidate) => candidate.id === active.id)
        if (shape) resizeItem(shape, draggedFontSize(active, world))
        break
      }
      case 'draw':
        window.clearTimeout(holdTimer.current)
        if (active.straight) draft.current = [draft.current[0], draft.current[1], world.x, world.y]
        if (draft.current.length === 2) draft.current.push(world.x + 0.01, world.y)
        // A Shift click that never moved: nudge the end so it draws as a dot.
        if (active.straight && draft.current[0] === draft.current[2] && draft.current[1] === draft.current[3]) {
          draft.current[2] += 0.01
        }
        finishStroke(tool === 'highlighter')
        break
      case 'move': {
        setDrag(null)
        if (!active.moved) break
        const dx = world.x - active.startX
        const dy = world.y - active.startY
        for (const id of active.ids) {
          const shape = allRef.current.find((s) => s.id === id)
          if (!shape) continue
          patchShape(id, { x: shape.x + dx, y: shape.y + dy })
          moveShape(id, shape.x + dx, shape.y + dy)
        }
        break
      }
      case 'marquee': {
        const box = rectFromPoints(active.startX, active.startY, world.x, world.y)
        setMarquee(null)
        if (box.w < 4 && box.h < 4) break
        const hits = allRef.current.filter((shape) => {
          const rect = measure(shape)
          // A picture is something to write on: the box picks it up only when
          // it holds the whole picture, so selecting ink on top leaves it be.
          if (shape.type === 'image') return canMove(shape) && rectContains(box, rect)
          return rectsOverlap(rect, box)
        })
        setSelection((prev) => {
          const next = event.shiftKey ? new Set(prev) : new Set<string>()
          for (const shape of hits) next.add(shape.id)
          return next
        })
        break
      }
      case 'region': {
        const box = rectFromPoints(active.startX, active.startY, world.x, world.y)
        setRegion(box.w * viewRef.current.zoom < 16 || box.h * viewRef.current.zoom < 16 ? null : box)
        break
      }
      case 'type': {
        if (Math.hypot(event.clientX - active.startX, event.clientY - active.startY) > 6) break
        const hit = active.hitId ? allRef.current.find((s) => s.id === active.hitId) : undefined
        // Clicking a label or function edits it, whichever typing tool is out.
        if (hit && isTyped(hit)) {
          editShape(hit)
        } else {
          const kind = tool === 'text' ? 'text' : 'math'
          const size = kind === 'text' ? textSizes.label : textSizes.math
          openEditor({ kind, id: null, x: world.x, y: world.y - size * 0.8, latex: '', runs: [], size })
        }
        break
      }
      case 'pan':
        break
    }
  }

  // --- Pictures ------------------------------------------------------------

  const addPictures = useCallback(
    async (file: File, at?: Point) => {
      if (!onAddPictures || !canWrite) return
      setUploading((count) => count + 1)
      let uploaded: UploadedImage[] = []
      try {
        uploaded = await onAddPictures(file, (done, total) => setPageProgress({ done, total }))
      } finally {
        setUploading((count) => count - 1)
        setPageProgress(null)
      }
      if (!uploaded.length) return

      // A picture goes in the middle of what the person is looking at (or where
      // it was dropped); the pages of a PDF are stacked below one another.
      const box = containerRef.current?.getBoundingClientRect()
      const v = viewRef.current
      const view = { x: v.x, y: v.y, w: (box?.width ?? 900) / v.zoom, h: (box?.height ?? 600) / v.zoom }
      const places = placePictures(uploaded, view, at, IMAGE_START_WIDTH, PAGE_GAP)
      const ids = uploaded.map((picture, index) => {
        const id = crypto.randomUUID()
        const place = places[index]
        addLocal({
          id,
          type: 'image',
          x: place.x,
          y: place.y,
          width: place.w,
          height: place.h,
          props: { src: picture.src },
        })
        return id
      })
      // Selected, so it can be moved (and one picture resized) straight away.
      setTool('select')
      setSelection(new Set(ids))
    },
    [addLocal, canWrite, onAddPictures],
  )

  // A screenshot on the clipboard goes straight onto the board.
  useEffect(() => {
    if (!onAddPictures) return
    const onPaste = (event: ClipboardEvent) => {
      if (isTypingTarget(event.target)) return
      const files = boardFiles(event.clipboardData)
      if (!files.length) return
      event.preventDefault()
      for (const file of files.slice(0, 4)) void addPictures(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addPictures, onAddPictures])

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!onAddPictures) return
    const files = boardFiles(event.dataTransfer)
    if (!files.length) return
    event.preventDefault()
    const at = toWorld(event.clientX, event.clientY)
    for (const file of files.slice(0, 4)) void addPictures(file, at)
  }

  // --- Wheel + keyboard ----------------------------------------------------

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest('[data-board-ui]')) return
      event.preventDefault()
      const v = viewRef.current
      if (event.ctrlKey || event.metaKey) {
        zoomAt(event.clientX, event.clientY, v.zoom * Math.exp(-event.deltaY * 0.01))
      } else {
        setView({ ...v, x: v.x + event.deltaX / v.zoom, y: v.y + event.deltaY / v.zoom })
      }
    }
    container.addEventListener('wheel', onWheel, { passive: false })
    return () => container.removeEventListener('wheel', onWheel)
  }, [setView, zoomAt])

  const deleteSelection = useCallback(() => {
    for (const id of selection) {
      const shape = allRef.current.find((s) => s.id === id)
      if (canMove(shape)) deleteShape(id)
    }
    setSelection(new Set())
  }, [selection, canMove, deleteShape])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if (mod || event.altKey) return
      if (event.key === 'Shift') {
        // Pressed while the pen is down and resting: straighten without waiting for a move.
        straighten()
        return
      }
      if (event.key === ' ') {
        event.preventDefault()
        setSpaceHeld(true)
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selection.size) {
          event.preventDefault()
          deleteSelection()
        }
        return
      }
      if (event.key === 'Escape') {
        setSelection(new Set())
        setShowGuide(false)
        if (!checking) setRegion(null)
        return
      }
      const shortcuts: Record<string, Tool> = {
        '1': 'pan',
        '2': 'select',
        '3': 'text',
        '4': 'math',
        '5': 'pen',
        '6': 'highlighter',
        '7': 'eraser',
      }
      if (isTutor) shortcuts['8'] = 'region'
      const next = shortcuts[event.key]
      if (next) setTool(next)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') setSpaceHeld(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [checking, deleteSelection, isTutor, redo, selection, undo])

  useEffect(
    () => () => {
      cancelAnimationFrame(draftFrame.current)
      cancelAnimationFrame(cursorFrame.current)
      window.clearTimeout(holdTimer.current)
    },
    [],
  )

  // The eraser's outline belongs to the eraser tool; put it away with the tool.
  useEffect(() => {
    if (tool !== 'eraser' && eraserRing.current) delete eraserRing.current.dataset.on
  }, [tool])

  // Changing tools places whatever was being typed, even if focus had gone
  // to the size box and the editor never saw it leave.
  useEffect(() => {
    finishEditing()
  }, [tool])

  // --- Size and style of labels and functions --------------------------------

  /** The selected labels and functions, which the size box and style buttons change. */
  const selectedTyped = useMemo(
    () => (tool === 'select' ? visible.filter((shape) => selection.has(shape.id) && isTyped(shape)) : []),
    [selection, tool, visible],
  )
  const selectedLabels = selectedTyped.filter((shape) => shape.type === 'text')

  /**
   * What the size box and style buttons act on: the open editor; otherwise the
   * selected labels and functions; otherwise, with a typing tool out, the
   * next label or function.
   */
  const formatTarget: 'editor' | 'selection' | 'next' | null = editor
    ? 'editor'
    : selectedTyped.length
      ? 'selection'
      : tool === 'text' || tool === 'math'
        ? 'next'
        : null
  const formatsLabel =
    formatTarget === 'editor'
      ? editor?.kind === 'text'
      : formatTarget === 'selection'
        ? selectedLabels.length > 0
        : tool === 'text'

  const shownSize = (() => {
    if (formatTarget === 'editor') return editor?.size ?? null
    if (formatTarget === 'selection') {
      const sizes = new Set(selectedTyped.map(itemFontSize))
      return sizes.size === 1 ? [...sizes][0] : null
    }
    return tool === 'text' ? textSizes.label : textSizes.math
  })()

  const shownStyles: StyleFlags = (() => {
    if (formatTarget === 'editor') return editorStyles
    if (formatTarget === 'selection') {
      const runs = selectedLabels.map(labelRuns)
      return Object.fromEntries(TEXT_STYLES.map((style) => [style, runs.every((r) => hasStyle(r, style))]))
    }
    return labelStyles
  })()

  const changeSize = (size: number) => {
    if (formatTarget === 'editor') setEditorSize(size)
    else if (formatTarget === 'selection') for (const shape of selectedTyped) resizeItem(shape, size)
    else if (formatTarget === 'next') {
      setTextSizes((prev) => ({ ...prev, [tool === 'text' ? 'label' : 'math']: size }))
    }
  }

  const toggleStyle = (style: TextStyle) => {
    if (formatTarget === 'editor') {
      textEditor.current?.format(style)
    } else if (formatTarget === 'selection') {
      // Bold for all of them unless all of them are bold already.
      const on = !selectedLabels.every((shape) => hasStyle(labelRuns(shape), style))
      for (const shape of selectedLabels) {
        const props = { runs: setStyle(labelRuns(shape), style, on) }
        patchShape(shape.id, { props })
        updateShape(shape.id, props)
      }
    } else {
      setLabelStyles((prev) => ({ ...prev, [style]: !prev[style] }))
    }
  }

  // The corner handle of the one selected label or function. It is placed
  // from the item as drawn, measured before paint, so it sits on the corner
  // at any font size and follows a corner drag.
  const [onlySelected] = selection.size === 1 ? [...selection] : []
  const sizable =
    tool === 'select' && !spaceHeld && !editor && canWrite
      ? selectedTyped.find((shape) => shape.id === onlySelected)
      : undefined
  const [sizeHandle, setSizeHandle] = useState<Point | null>(null)
  useLayoutEffect(() => {
    const box = sizable ? measure(sizable) : null
    const next = box ? { x: box.x + box.w, y: box.y + box.h } : null
    setSizeHandle((prev) =>
      prev === next || (prev && next && Math.abs(prev.x - next.x) < 0.01 && Math.abs(prev.y - next.y) < 0.01)
        ? prev
        : next,
    )
  })

  // --- Region check (tutor) ------------------------------------------------

  const runCheck = async () => {
    if (!region || !onCheck || checking) return
    const capture = captureRegion(region, allRef.current, measure, pictureOf)
    if (!capture) return
    setChecking(true)
    const posted = await onCheck(capture)
    setChecking(false)
    if (posted) setRegion(null)
  }

  // --- Render --------------------------------------------------------------

  const toScreen = (rect: Rect): React.CSSProperties => ({
    left: (rect.x - view.x) * view.zoom,
    top: (rect.y - view.y) * view.zoom,
    width: rect.w * view.zoom,
    height: rect.h * view.zoom,
  })

  const drawing = tool === 'pen' || tool === 'highlighter'
  const draftPoints = draft.current
  const gridSize = 28 * view.zoom
  const hittable = tool === 'select' || tool === 'text' || tool === 'math'
  const panCursor = tool === 'pan' || spaceHeld
  // The one selected picture gets a corner handle to resize it by.
  const resizable =
    tool === 'select' && !panCursor
      ? images.find((image) => image.id === onlySelected && canMove(image))
      : undefined

  return (
    <div
      ref={containerRef}
      className={cn('board', panCursor ? 'tool-pan' : `tool-${tool}`)}
      style={{
        backgroundSize: `${gridSize}px ${gridSize}px`,
        backgroundPosition: `${-view.x * view.zoom}px ${-view.y * view.zoom}px`,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        publishCursor(null)
        if (gesture.current?.kind !== 'erase') moveEraserRing(null)
      }}
      // Dropping an image file on the board adds it where it was dropped.
      onDragOver={(event) => {
        if (onAddPictures && event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDrop={onDrop}
      // A pen's side button and its press-and-hold both ask for a context
      // menu; on a drawing surface that would cover the ink. A mouse keeps it.
      onContextMenu={(event) => {
        if (lastPointerType.current === 'pen') event.preventDefault()
      }}
      data-testid="board"
    >
      <div
        className="board-world"
        style={{
          transform: `translate(${-view.x * view.zoom}px, ${-view.y * view.zoom}px) scale(${view.zoom})`,
        }}
      >
        <ImageLayer
          images={images}
          selected={selection}
          hittable={tool === 'select' && !panCursor}
          canPick={canMove}
        />
        <div ref={itemsLayer} className="board-items">
          <ItemLayer
            items={items}
            selected={selection}
            hittable={hittable && !panCursor}
            editingId={editor?.id ?? null}
          />
        </div>
        <StrokeLayer
          strokes={penStrokes}
          selected={selection}
          hittable={tool === 'select' && !panCursor}
          highlighter={false}
        />
        <StrokeLayer
          strokes={highlightStrokes}
          selected={selection}
          hittable={tool === 'select' && !panCursor}
          highlighter
        />
        {draftPoints.length >= 2 && (
          <svg
            className="board-svg"
            style={tool === 'highlighter' ? { mixBlendMode: 'multiply' } : undefined}
            aria-hidden="true"
            data-tick={draftTick}
          >
            <path
              d={strokePath(draftPoints)}
              fill="none"
              stroke={tool === 'highlighter' ? highlightColor : penColor}
              strokeWidth={tool === 'highlighter' ? widths.highlighter : widths.pen}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={tool === 'highlighter' ? HIGHLIGHTER_OPACITY : 1}
            />
          </svg>
        )}
      </div>

      {/* Screen-space overlays */}
      <div
        ref={eraserRing}
        className="board-eraser"
        aria-hidden="true"
        style={{ width: widths.eraser, height: widths.eraser, margin: -widths.eraser / 2 }}
      />
      {marquee && <div className="board-marquee" style={toScreen(marquee)} />}
      {resizable && (
        <div
          className="board-resize"
          data-resize={resizable.id}
          title="Drag to resize"
          style={{
            left: (resizable.x + resizable.width - view.x) * view.zoom,
            top: (resizable.y + resizable.height - view.y) * view.zoom,
          }}
        />
      )}
      {sizable && sizeHandle && (
        <div
          className="board-resize"
          data-size-handle={sizable.id}
          title="Drag to change the size"
          style={{
            left: (sizeHandle.x - view.x) * view.zoom,
            top: (sizeHandle.y - view.y) * view.zoom,
          }}
        />
      )}

      {peers.map((peer) => {
        const peerRegion = peer.state.region as Rect | null | undefined
        if (!peerRegion || typeof peerRegion.w !== 'number') return null
        return (
          <div key={`region-${peer.userId}`} className="board-region is-remote" style={toScreen(peerRegion)}>
            <span className="board-region-label">
              {peer.state.checking ? 'Claude is checking this' : `${peer.userName} is selecting`}
            </span>
          </div>
        )
      })}

      {region && (
        <div className={cn('board-region', checking && 'is-busy')} style={toScreen(region)}>
          {gesture.current?.kind !== 'region' && (
            <div className="board-region-actions" data-board-ui>
              {checking ? (
                <span className="board-region-status">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  Claude is checking
                </span>
              ) : (
                <>
                  <button type="button" className="board-region-check" onClick={runCheck}>
                    Check
                  </button>
                  <button
                    type="button"
                    className="board-region-cancel"
                    aria-label="Remove the check box"
                    onClick={() => setRegion(null)}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {editor && (
        <div
          className="board-editor-anchor"
          style={{
            left: (editor.x - view.x) * view.zoom,
            top: (editor.y - view.y) * view.zoom,
            transform: `scale(${view.zoom})`,
          }}
          data-board-ui
        >
          {editor.kind === 'text' ? (
            <TextEditor
              ref={textEditor}
              key={editor.key}
              initialRuns={editor.runs}
              initialStyles={labelStyles}
              size={editor.size}
              onCommit={commitText}
              onCancel={cancelEditor}
              onStyles={setEditorStyles}
            />
          ) : (
            <MathEditor
              ref={mathEditor}
              key={editor.key}
              initialLatex={editor.latex}
              size={editor.size}
              onCommit={commitMath}
              onCancel={cancelEditor}
            />
          )}
        </div>
      )}

      {peers.map((peer) => {
        const cursor = peer.state.cursor as { x: number; y: number } | null | undefined
        if (!cursor || typeof cursor.x !== 'number') return null
        const color = getUserColor(peer.userId)
        return (
          <div
            key={`cursor-${peer.userId}`}
            className="board-cursor"
            style={{
              transform: `translate(${(cursor.x - view.x) * view.zoom}px, ${(cursor.y - view.y) * view.zoom}px)`,
            }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M2 1.5 L15.5 8.5 L9 10 L7 16.5 Z" fill={color} stroke="#ffffff" strokeWidth="1.2" strokeLinejoin="round" />
            </svg>
            <span className="board-cursor-label" style={{ background: color }}>
              {peer.userName}
              {peer.userId === ownerId ? ' (tutor)' : ''}
            </span>
          </div>
        )
      })}

      {/* Toolbar */}
      <div className="board-toolbar" data-board-ui role="toolbar" aria-label="Whiteboard tools">
        <ToolButton tool="pan" label="Move around" hint="1" active={tool} onSelect={setTool}>
          <Hand className="size-[18px]" aria-hidden="true" />
        </ToolButton>
        <ToolButton tool="select" label="Select" hint="2" active={tool} onSelect={setTool}>
          <MousePointer2 className="size-[18px]" aria-hidden="true" />
        </ToolButton>
        <ToolButton tool="text" label="Text" hint="3" active={tool} onSelect={setTool}>
          <Type className="size-[18px]" aria-hidden="true" />
        </ToolButton>
        <ToolButton tool="math" label="Function" hint="4" active={tool} onSelect={setTool}>
          <span className="board-tool-fx" aria-hidden="true">
            f(x)
          </span>
        </ToolButton>
        <ToolButton tool="pen" label="Pen" hint="5" active={tool} onSelect={setTool}>
          <Pen className="size-[18px]" aria-hidden="true" />
        </ToolButton>
        <ToolButton tool="highlighter" label="Highlighter" hint="6" active={tool} onSelect={setTool}>
          <Highlighter className="size-[18px]" aria-hidden="true" />
        </ToolButton>
        <ToolButton tool="eraser" label="Eraser" hint="7" active={tool} onSelect={setTool}>
          <Eraser className="size-[18px]" aria-hidden="true" />
        </ToolButton>
        {isTutor && (
          <>
            <div className="board-toolbar-rule" />
            <ToolButton tool="region" label="Check a region with Claude" hint="8" active={tool} onSelect={setTool}>
              <ScanSearch className="size-[18px]" aria-hidden="true" />
            </ToolButton>
          </>
        )}
        {onAddPictures && (
          <>
            <button
              type="button"
              className="board-tool"
              title="Add a picture or a PDF (or paste a screenshot)"
              aria-label="Add a picture or PDF"
              disabled={!canWrite}
              onClick={() => fileInput.current?.click()}
            >
              <ImagePlus className="size-[18px]" aria-hidden="true" />
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/*,application/pdf"
              multiple
              hidden
              data-testid="image-input"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? [])
                // Cleared so that picking the same file again still fires a change.
                event.target.value = ''
                for (const file of files.slice(0, 4)) void addPictures(file)
              }}
            />
          </>
        )}
        <div className="board-toolbar-rule" />
        <button type="button" className="board-tool" title="Undo (Ctrl/⌘ Z)" aria-label="Undo" onClick={undo} disabled={!canWrite}>
          <Undo2 className="size-[18px]" aria-hidden="true" />
        </button>
        <button type="button" className="board-tool" title="Redo (Ctrl/⌘ Shift Z)" aria-label="Redo" onClick={redo} disabled={!canWrite}>
          <Redo2 className="size-[18px]" aria-hidden="true" />
        </button>
      </div>

      {drawing && (
        <div className="board-palette" data-board-ui>
          {(tool === 'pen' ? PEN_COLORS : HIGHLIGHTER_COLORS).map((swatch) => {
            const current = tool === 'pen' ? penColor : highlightColor
            return (
              <button
                key={swatch.value}
                type="button"
                className={cn('board-swatch', current === swatch.value && 'is-active')}
                style={{ background: swatch.value }}
                title={swatch.name}
                aria-label={swatch.name}
                aria-pressed={current === swatch.value}
                onClick={() =>
                  tool === 'pen' ? setPenColor(swatch.value) : setHighlightColor(swatch.value)
                }
              />
            )
          })}
          <div className="board-palette-rule" />
          <WidthSlider
            tool={tool === 'pen' ? 'pen' : 'highlighter'}
            label={tool === 'pen' ? 'Pen width' : 'Highlighter width'}
            value={tool === 'pen' ? widths.pen : widths.highlighter}
            color={tool === 'pen' ? penColor : highlightColor}
            onChange={setWidth}
          />
        </div>
      )}
      {tool === 'eraser' && (
        <div className="board-palette" data-board-ui>
          <WidthSlider tool="eraser" label="Eraser width" value={widths.eraser} onChange={setWidth} />
        </div>
      )}

      {formatTarget && canWrite && (
        <TextFormatBar
          size={shownSize}
          onSize={changeSize}
          onSizeDone={() => openEditorHandle()?.focus()}
          styles={formatsLabel ? shownStyles : undefined}
          onStyle={formatsLabel ? toggleStyle : undefined}
        />
      )}

      <button
        type="button"
        className={cn('board-help', showGuide && 'is-active')}
        data-board-ui
        data-editor-keep
        aria-label="Function shortcuts"
        aria-expanded={showGuide}
        title="Function shortcuts"
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={() => {
          setShowGuide((open) => !open)
          openEditorHandle()?.focus()
        }}
      >
        <CircleHelp className="size-[18px]" aria-hidden="true" />
      </button>
      {showGuide && (
        <MathGuide
          onClose={() => {
            setShowGuide(false)
            openEditorHandle()?.focus()
          }}
        />
      )}

      {tool === 'text' && !editor && (
        <div className="board-hint" data-board-ui>
          Click the board and type a label. Select words and press <kbd>B</kbd> <kbd>I</kbd> <kbd>U</kbd> <kbd>S</kbd> to style them. Enter to place.
        </div>
      )}
      {tool === 'math' && !editor && (
        <div className="board-hint" data-board-ui>
          Click the board and type. <kbd>/</kbd> fraction, <kbd>^</kbd> exponent, <kbd>sqrt</kbd>, <kbd>pi</kbd>. Every shortcut is under <kbd>?</kbd> at the top right.
        </div>
      )}
      {editor?.kind === 'text' && (
        <div className="board-hint" data-board-ui>
          Enter to place, Shift+Enter for a new line, Esc to cancel.
        </div>
      )}
      {tool === 'region' && !region && (
        <div className="board-hint" data-board-ui>
          Drag a box around the question and the answer, then press Check.
        </div>
      )}
      {tool === 'eraser' && (
        <div className="board-hint" data-board-ui>
          Drag over ink to erase it. Undo brings it back.
        </div>
      )}
      {selection.size > 0 && tool === 'select' && (
        <div className="board-hint" data-board-ui>
          {selection.size} selected. Drag to move, {resizable || sizable ? 'drag the corner to resize, ' : ''}Delete to remove.
        </div>
      )}

      {penNotice && (
        <div className="board-hint" data-board-ui role="status">
          Pen in use: a finger now moves the board. Two fingers zoom. Change this at the bottom left.
        </div>
      )}

      {touchMode.penSeen && (
        <button
          type="button"
          className="board-touch"
          data-board-ui
          aria-pressed={touchMode.fingerDraws}
          title="What a finger does while you use a pen"
          onClick={() => {
            setPenNotice(false)
            setTouchMode((mode) => ({ ...mode, fingerDraws: !mode.fingerDraws }))
          }}
        >
          <Pointer className="size-4" aria-hidden="true" />
          {touchMode.fingerDraws ? 'Finger draws' : 'Finger moves the board'}
        </button>
      )}

      <div className="board-zoom" data-board-ui>
        <button type="button" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}>
          <Minus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" className="board-zoom-value" title="Reset zoom" onClick={() => zoomBy(1 / view.zoom)}>
          {Math.round(view.zoom * 100)}%
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.2)}>
          <Plus className="size-4" aria-hidden="true" />
        </button>
      </div>

      {(!connected || !canWrite) && (
        <div className="board-status" role="status">
          {connected ? 'View only' : 'Connecting to the board'}
        </div>
      )}
      {uploading > 0 && connected && canWrite && (
        <div className="board-status" role="status">
          <LoaderCircle className="mr-1.5 inline size-3.5 animate-spin align-[-2px]" aria-hidden="true" />
          {pageProgress && pageProgress.total > 1
            ? `Adding page ${pageProgress.done + 1} of ${pageProgress.total}`
            : 'Adding the picture'}
        </div>
      )}
    </div>
  )
})

/**
 * How wide a tool draws (or erases): a vertical slider with a dot that shows
 * the size. Built from plain elements so it behaves the same under a mouse, a
 * finger and a pen; a native range input turned on its side does not.
 */
function WidthSlider({
  tool,
  label,
  value,
  color,
  onChange,
}: {
  tool: WidthTool
  label: string
  value: number
  /** The ink colour, for the pen and highlighter. The eraser shows an outline. */
  color?: string
  onChange: (tool: WidthTool, value: number) => void
}) {
  const { min, max, step } = WIDTHS[tool]
  const fraction = (value - min) / (max - min)
  const set = (next: number) => {
    const snapped = Math.round(next / step) * step
    onChange(tool, Math.min(max, Math.max(min, Math.round(snapped * 100) / 100)))
  }
  // The top of the track is the widest.
  const fromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    set(min + (1 - (event.clientY - box.top) / box.height) * (max - min))
  }
  const dot = Math.min(26, Math.max(2, value))

  return (
    <div className="board-width">
      <div className="board-width-preview" aria-hidden="true">
        <span
          className={color ? undefined : 'is-outline'}
          style={{
            width: dot,
            height: dot,
            background: color,
            opacity: tool === 'highlighter' ? HIGHLIGHTER_OPACITY + 0.25 : undefined,
          }}
        />
      </div>
      <div
        className="board-width-track"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        title={`${label}: ${value}`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          fromPointer(event)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event)
        }}
        onKeyDown={(event) => {
          const steps: Record<string, number> = {
            ArrowUp: step,
            ArrowRight: step,
            ArrowDown: -step,
            ArrowLeft: -step,
            PageUp: step * 4,
            PageDown: -step * 4,
          }
          if (event.key === 'Home') set(min)
          else if (event.key === 'End') set(max)
          else if (steps[event.key]) set(value + steps[event.key])
          else return
          event.preventDefault()
        }}
      >
        <div className="board-width-fill" style={{ height: `${fraction * 100}%` }} />
        <div className="board-width-thumb" style={{ bottom: `${fraction * 100}%` }} />
      </div>
      <output className="board-width-value">{value}</output>
    </div>
  )
}

function ToolButton({
  tool,
  label,
  hint,
  active,
  onSelect,
  children,
}: {
  tool: Tool
  label: string
  hint: string
  active: Tool
  onSelect: (tool: Tool) => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      className={cn('board-tool', active === tool && 'is-active')}
      title={`${label} (${hint})`}
      aria-label={label}
      aria-pressed={active === tool}
      data-tool={tool}
      onClick={() => onSelect(tool)}
    >
      {children}
    </button>
  )
}
