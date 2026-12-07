import { describe, expect, it } from 'vitest'
import { MATH_GUIDE } from './mathGuide'
import {
  FONT_SIZE,
  MAX_LABEL_CHARS,
  draggedFontSize,
  hasStyle,
  mergeRuns,
  rangeHasStyle,
  readFontSize,
  readRuns,
  readTextSizes,
  runLines,
  runsText,
  sameRuns,
  setStyle,
  stepFontSize,
  styleRange,
  trimRuns,
} from './text'

describe('reading a label from a shape', () => {
  it('keeps text and the four styles, and nothing else', () => {
    expect(
      readRuns([
        { t: 'Step 1: ', b: true },
        { t: 'factor', i: true, u: true, color: 'red', onclick: 'alert(1)' },
        { t: ' it', s: true, b: 'yes' },
      ]),
    ).toEqual([{ t: 'Step 1: ', b: true }, { t: 'factor', i: true, u: true }, { t: ' it', s: true }])
  })

  it('drops anything that is not a run, and is empty for anything that is not a list', () => {
    expect(readRuns([null, 4, 'text', { t: 7 }, { b: true }, { t: '' }, { t: 'ok' }])).toEqual([{ t: 'ok' }])
    expect(readRuns('<b>hi</b>')).toEqual([])
    expect(readRuns(undefined)).toEqual([])
  })

  it('caps how long a label can be', () => {
    const runs = readRuns([{ t: 'a'.repeat(MAX_LABEL_CHARS - 5) }, { t: 'bbbbbbbbbb', b: true }])
    expect(runsText(runs)).toHaveLength(MAX_LABEL_CHARS)
    expect(runs[1]).toEqual({ t: 'bbbbb', b: true })
  })
})

describe('runs', () => {
  it('joins neighbours in the same style', () => {
    expect(mergeRuns([{ t: 'a', b: true }, { t: 'b', b: true }, { t: '' }, { t: 'c' }])).toEqual([
      { t: 'ab', b: true },
      { t: 'c' },
    ])
  })

  it('trims blank space and blank lines from the ends only', () => {
    expect(trimRuns([{ t: '\n  ' }, { t: ' x = 2 ', b: true }, { t: '\nthen  ' }, { t: '\n\n' }])).toEqual([
      { t: 'x = 2 ', b: true },
      { t: '\nthen' },
    ])
    expect(trimRuns([{ t: ' \n ' }])).toEqual([])
  })

  it('turns a style on or off across a whole label', () => {
    const runs = [{ t: 'one ', b: true }, { t: 'two' }]
    expect(hasStyle(runs, 'b')).toBe(false)
    const bold = setStyle(runs, 'b', true)
    expect(bold).toEqual([{ t: 'one two', b: true }])
    expect(hasStyle(bold, 'b')).toBe(true)
    expect(setStyle(bold, 'b', false)).toEqual([{ t: 'one two' }])
    // Spaces do not count: a label is bold when all its words are.
    expect(hasStyle([{ t: 'word', u: true }, { t: '  ' }], 'u')).toBe(true)
  })

  it('styles part of a label and keeps every other style it has', () => {
    const runs = [{ t: 'Step 1 ' }, { t: 'then', s: true }, { t: ' solve' }]
    // Underlining across a struck word keeps it struck.
    expect(styleRange(runs, 0, 17, 'u', true)).toEqual([
      { t: 'Step 1 ', u: true },
      { t: 'then', s: true, u: true },
      { t: ' solve', u: true },
    ])
    // One word in the middle of a run.
    expect(styleRange([{ t: 'factor it' }], 0, 6, 'b', true)).toEqual([{ t: 'factor', b: true }, { t: ' it' }])
    expect(styleRange([{ t: 'factor it', b: true }], 2, 4, 'b', false)).toEqual([
      { t: 'fa', b: true },
      { t: 'ct' },
      { t: 'or it', b: true },
    ])
  })

  it('knows whether a stretch of a label already has a style, ignoring line breaks', () => {
    const runs = [{ t: 'one', b: true }, { t: '\n' }, { t: 'two', b: true }, { t: ' three' }]
    expect(rangeHasStyle(runs, 0, 7, 'b')).toBe(true)
    expect(rangeHasStyle(runs, 0, 9, 'b')).toBe(false)
    expect(rangeHasStyle(runs, 3, 4, 'b')).toBe(false)
  })

  it('compares labels by text and style', () => {
    expect(sameRuns([{ t: 'a', b: true }], [{ t: 'a', b: true }])).toBe(true)
    expect(sameRuns([{ t: 'a', b: true }], [{ t: 'a' }])).toBe(false)
    expect(sameRuns([{ t: 'a' }], [{ t: 'a' }, { t: 'b' }])).toBe(false)
  })

  it('splits into lines for drawing, keeping each word in its style', () => {
    expect(runLines([{ t: 'Given:\nx ', b: true }, { t: '> 2' }])).toEqual([
      [{ t: 'Given:', b: true }],
      [{ t: 'x ', b: true }, { t: '> 2' }],
    ])
  })
})

describe('font sizes', () => {
  it('reads a typed size, inside the limits', () => {
    expect(readFontSize('36', 20)).toBe(36)
    expect(readFontSize(17.6, 20)).toBe(18)
    expect(readFontSize('3', 20)).toBe(FONT_SIZE.min)
    expect(readFontSize(9000, 20)).toBe(FONT_SIZE.max)
    expect(readFontSize('', 20)).toBe(20)
    expect(readFontSize('big', 20)).toBe(20)
    expect(readFontSize(undefined, 24)).toBe(24)
  })

  it('steps through common sizes, from any size', () => {
    expect(stepFontSize(20, 1)).toBe(24)
    expect(stepFontSize(20, -1)).toBe(18)
    expect(stepFontSize(37, 1)).toBe(40)
    expect(stepFontSize(37, -1)).toBe(36)
    expect(stepFontSize(FONT_SIZE.max, 1)).toBe(FONT_SIZE.max)
    expect(stepFontSize(FONT_SIZE.min, -1)).toBe(FONT_SIZE.min)
  })

  it('scales with a corner drag along the diagonal', () => {
    const drag = { origin: { x: 100, y: 100 }, corner: { x: 300, y: 140 }, size: 20 }
    expect(draggedFontSize(drag, { x: 300, y: 140 })).toBe(20)
    expect(draggedFontSize(drag, { x: 500, y: 180 })).toBe(40)
    expect(draggedFontSize(drag, { x: 200, y: 120 })).toBe(10)
    // Dragging past the top-left corner stops at the smallest size.
    expect(draggedFontSize(drag, { x: 0, y: 0 })).toBe(FONT_SIZE.min)
  })

  it('remembers the starting sizes, or starts from the defaults', () => {
    expect(readTextSizes(null)).toEqual({ label: FONT_SIZE.label, math: FONT_SIZE.math })
    expect(readTextSizes({ label: 32, math: 'x' })).toEqual({ label: 32, math: FONT_SIZE.math })
  })
})

describe('the function shortcut guide', () => {
  it('lists each shortcut once, with what to check it by', () => {
    const keys = MATH_GUIDE.flatMap((section) => section.entries.map((entry) => entry.keys))
    expect(new Set(keys).size).toBe(keys.length)
    for (const entry of MATH_GUIDE.flatMap((section) => section.entries)) {
      expect(entry.expect, entry.keys).toBeTruthy()
      expect(entry.shows, entry.keys).toBeTruthy()
    }
  })
})
