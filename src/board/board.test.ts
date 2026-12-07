import { describe, expect, it } from 'vitest'
import { boardFiles, isBoardFile } from './imageUpload'
import { MAX_PDF_PAGES, isPdf, pagesShown } from './pdfPages'
import {
  WIDTHS,
  boardImageSrc,
  fingerMovesBoard,
  mayChange,
  pinchView,
  placePictures,
  readTouchMode,
  readWidths,
  rectContains,
  type Shape,
  type View,
} from './types'

const image = (src: unknown): Shape =>
  ({ id: 'picture', type: 'image', x: 0, y: 0, width: 100, height: 80, props: { src } }) as unknown as Shape

describe('boardImageSrc', () => {
  it("accepts a file stored on this app's own origin", () => {
    const src = '/api/files/apps/app_01ABC/boards/abcdefghjkmn/0b5f7c1e-3f0a-4a7e-9a55-1c2d3e4f5a6b.png?scope=app'
    expect(boardImageSrc(image(src))).toBe(src)
  })

  it('refuses anything that would make a browser fetch from somewhere else', () => {
    // Shape props are written by anyone in the room, so these are all reachable.
    for (const src of [
      'https://tracker.example/pixel.png',
      '//tracker.example/pixel.png',
      '/api/files//tracker.example/pixel.png',
      '/api/files/../../somewhere/else.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '/api/other/thing.png',
      '/api/files/a b.png',
      '',
      42,
      null,
      undefined,
    ]) {
      expect(boardImageSrc(image(src)), String(src)).toBeNull()
    }
    expect(boardImageSrc(image(`/api/files/${'a'.repeat(700)}.png`))).toBeNull()
  })
})

describe('pinchView', () => {
  const start: View = { x: -96, y: -72, zoom: 1 }
  /** The board point under a screen point (relative to the board) in a view. */
  const under = (view: View, point: { x: number; y: number }) => ({
    x: point.x / view.zoom + view.x,
    y: point.y / view.zoom + view.y,
  })

  it('zooms by how far the fingers spread, keeping the point between them still', () => {
    const mid = { x: 400, y: 300 }
    const view = pinchView(start, mid, 100, mid, 200, 0.25, 4)
    expect(view.zoom).toBe(2)
    expect(under(view, mid).x).toBeCloseTo(under(start, mid).x)
    expect(under(view, mid).y).toBeCloseTo(under(start, mid).y)
  })

  it('pans when both fingers slide without spreading', () => {
    const view = pinchView(start, { x: 400, y: 300 }, 100, { x: 460, y: 250 }, 100, 0.25, 4)
    expect(view.zoom).toBe(1)
    // The board moved with the fingers: 60 right, 50 up.
    expect(view.x).toBeCloseTo(start.x - 60)
    expect(view.y).toBeCloseTo(start.y + 50)
  })

  it('does both at once: the starting midpoint ends up under the fingers', () => {
    const startMid = { x: 300, y: 300 }
    const mid = { x: 380, y: 260 }
    const view = pinchView({ x: 10, y: 20, zoom: 1.5 }, startMid, 120, mid, 60, 0.25, 4)
    expect(view.zoom).toBe(0.75)
    const anchor = under({ x: 10, y: 20, zoom: 1.5 }, startMid)
    expect(under(view, mid).x).toBeCloseTo(anchor.x)
    expect(under(view, mid).y).toBeCloseTo(anchor.y)
  })

  it('stops at the zoom limits and survives fingers that start on the same spot', () => {
    const mid = { x: 100, y: 100 }
    expect(pinchView(start, mid, 100, mid, 5000, 0.25, 4).zoom).toBe(4)
    expect(pinchView(start, mid, 100, mid, 1, 0.25, 4).zoom).toBe(0.25)
    expect(Number.isFinite(pinchView(start, mid, 0, mid, 80, 0.25, 4).zoom)).toBe(true)
  })
})

describe('readWidths', () => {
  it('starts from the defaults', () => {
    const defaults = { pen: WIDTHS.pen.initial, highlighter: WIDTHS.highlighter.initial, eraser: WIDTHS.eraser.initial }
    expect(readWidths(null)).toEqual(defaults)
    expect(readWidths('nonsense')).toEqual(defaults)
    expect(readWidths({ pen: 'wide', highlighter: NaN })).toEqual(defaults)
  })

  it('keeps saved widths and pulls out-of-range ones back inside the limits', () => {
    expect(readWidths({ pen: 9.5, highlighter: 30, eraser: 44 })).toEqual({ pen: 9.5, highlighter: 30, eraser: 44 })
    expect(readWidths({ pen: 500, highlighter: -3, eraser: 1e9 })).toEqual({
      pen: WIDTHS.pen.max,
      highlighter: WIDTHS.highlighter.min,
      eraser: WIDTHS.eraser.max,
    })
  })
})

describe('rectContains', () => {
  const outer = { x: 0, y: 0, w: 100, h: 100 }
  it('is true only when the whole inner rectangle is inside', () => {
    expect(rectContains(outer, { x: 10, y: 10, w: 50, h: 50 })).toBe(true)
    expect(rectContains(outer, { x: 0, y: 0, w: 100, h: 100 })).toBe(true)
    expect(rectContains(outer, { x: 60, y: 10, w: 50, h: 50 })).toBe(false)
    expect(rectContains(outer, { x: -1, y: 10, w: 50, h: 50 })).toBe(false)
  })
})

describe('finger and pen on one device', () => {
  it('lets a finger draw until a pen has been used', () => {
    const fresh = readTouchMode(null)
    expect(fresh).toEqual({ penSeen: false, fingerDraws: true })
    for (const tool of ['pen', 'highlighter', 'eraser', 'select', 'text', 'math'] as const) {
      expect(fingerMovesBoard(fresh, tool)).toBe(false)
    }
  })

  it('moves the board with a finger once a pen is in use, but only under the inking tools', () => {
    const withPen = { penSeen: true, fingerDraws: false }
    expect(fingerMovesBoard(withPen, 'pen')).toBe(true)
    expect(fingerMovesBoard(withPen, 'highlighter')).toBe(true)
    expect(fingerMovesBoard(withPen, 'eraser')).toBe(true)
    // A finger can still select, place a label or a function, and box a region.
    expect(fingerMovesBoard(withPen, 'select')).toBe(false)
    expect(fingerMovesBoard(withPen, 'text')).toBe(false)
    expect(fingerMovesBoard(withPen, 'math')).toBe(false)
    expect(fingerMovesBoard(withPen, 'region')).toBe(false)
  })

  it('lets fingers draw again when the person asks for that', () => {
    expect(fingerMovesBoard({ penSeen: true, fingerDraws: true }, 'pen')).toBe(false)
  })

  it('reads back what was saved, and nothing it does not recognise', () => {
    expect(readTouchMode({ penSeen: true, fingerDraws: false })).toEqual({ penSeen: true, fingerDraws: false })
    expect(readTouchMode({ penSeen: true, fingerDraws: true })).toEqual({ penSeen: true, fingerDraws: true })
    // No pen yet means fingers draw, whatever else was stored.
    expect(readTouchMode({ penSeen: false, fingerDraws: false })).toEqual({ penSeen: false, fingerDraws: true })
    expect(readTouchMode({ penSeen: 'yes' })).toEqual({ penSeen: false, fingerDraws: true })
    expect(readTouchMode('nonsense')).toEqual({ penSeen: false, fingerDraws: true })
  })
})

describe('placePictures', () => {
  // The tutor is looking at a 1000 x 600 patch of board starting at (200, 100).
  const view = { x: 200, y: 100, w: 1000, h: 600 }

  it('centres one picture in the view, no larger than its pixels', () => {
    expect(placePictures([{ width: 300, height: 200 }], view, undefined, 520, 24)).toEqual([
      { x: 700 - 150, y: 400 - 100, w: 300, h: 200 },
    ])
  })

  it('shrinks one picture to fit: by the width limit, or by the height of the view', () => {
    const [wide] = placePictures([{ width: 1800, height: 900 }], view, undefined, 520, 24)
    expect(wide.w).toBe(520)
    expect(wide.h).toBe(260)
    // A tall phone photo is held to 70% of the view's height.
    const [tall] = placePictures([{ width: 1000, height: 1800 }], view, undefined, 520, 24)
    expect(tall.h).toBeCloseTo(420)
    expect(tall.w / tall.h).toBeCloseTo(1000 / 1800)
  })

  it('puts one picture on the point it was dropped at', () => {
    const [dropped] = placePictures([{ width: 200, height: 100 }], view, { x: 50, y: 60 }, 520, 24)
    expect(dropped).toEqual({ x: -50, y: 10, w: 200, h: 100 })
  })

  it('stacks the pages of a PDF top to bottom at a readable width', () => {
    const page = { width: 1391, height: 1800 }
    const places = placePictures([page, page, page], view, undefined, 520, 24)
    expect(places).toHaveLength(3)
    for (const place of places) {
      // Full width even though a page is taller than the view: pages are scrolled.
      expect(place.w).toBe(520)
      expect(place.x).toBe(700 - 260)
    }
    expect(places[0].y).toBeCloseTo(100 + 48)
    expect(places[1].y).toBeCloseTo(places[0].y + places[0].h + 24)
    expect(places[2].y).toBeCloseTo(places[1].y + places[1].h + 24)
  })

  it('starts a dropped PDF at the drop point', () => {
    const places = placePictures([{ width: 400, height: 500 }, { width: 400, height: 500 }], view, { x: 0, y: 0 }, 520, 24)
    expect(places[0]).toEqual({ x: -200, y: 0, w: 400, h: 500 })
    expect(places[1].y).toBe(524)
  })
})

describe('files the board accepts', () => {
  it('takes images and PDFs, and nothing else', () => {
    expect(isBoardFile({ type: 'image/png' })).toBe(true)
    expect(isBoardFile({ type: 'image/heic' })).toBe(true)
    expect(isBoardFile({ type: 'application/pdf' })).toBe(true)
    expect(isBoardFile({ type: 'text/html' })).toBe(false)
    expect(isBoardFile({ type: 'application/zip' })).toBe(false)
    expect(boardFiles(null)).toEqual([])
  })

  it('recognises a PDF by its type, or by its name when the browser gives no type', () => {
    expect(isPdf({ type: 'application/pdf', name: 'homework.pdf' })).toBe(true)
    expect(isPdf({ type: '', name: 'Homework 3.PDF' })).toBe(true)
    expect(isPdf({ type: 'image/png', name: 'not-really.pdf' })).toBe(false)
    expect(isPdf({ type: '', name: 'notes.txt' })).toBe(false)
  })

  it('takes at most the first pages of a long PDF', () => {
    expect(pagesShown(3)).toBe(3)
    expect(pagesShown(MAX_PDF_PAGES)).toBe(MAX_PDF_PAGES)
    expect(pagesShown(240)).toBe(MAX_PDF_PAGES)
  })
})

describe('who may move or remove a shape', () => {
  const shape = (type: string, createdBy: string): Shape =>
    ({ id: type, type, x: 0, y: 0, width: 10, height: 10, props: {}, createdBy }) as unknown as Shape
  const tutor = { userId: 'tutor', isTutor: true }
  const maya = { userId: 'guest-maya', isTutor: false }

  it('lets the tutor change anything', () => {
    for (const type of ['stroke', 'text', 'math', 'question', 'image']) {
      expect(mayChange(shape(type, 'guest-maya'), tutor), type).toBe(true)
      expect(mayChange(shape(type, 'tutor'), tutor), type).toBe(true)
    }
  })

  it('lets a student change a picture they added, and nobody else\'s', () => {
    expect(mayChange(shape('image', 'guest-maya'), maya)).toBe(true)
    expect(mayChange(shape('image', 'tutor'), maya)).toBe(false)
    expect(mayChange(shape('image', 'guest-noor'), maya)).toBe(false)
    // An id that is missing on either side is nobody's.
    expect(mayChange(shape('image', ''), { userId: '', isTutor: false })).toBe(false)
  })

  it('keeps question cards with the tutor and leaves ink, labels and functions shared', () => {
    expect(mayChange(shape('question', 'tutor'), maya)).toBe(false)
    expect(mayChange(shape('stroke', 'tutor'), maya)).toBe(true)
    expect(mayChange(shape('text', 'tutor'), maya)).toBe(true)
    expect(mayChange(shape('math', 'guest-noor'), maya)).toBe(true)
  })
})
