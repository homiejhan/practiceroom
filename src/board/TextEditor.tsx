/**
 * The inline editor the label tool opens on the board.
 *
 * It is an editable element, so selecting a word and pressing ⌘B (or the B
 * button) makes just that word bold, the way a word processor does. The
 * browser's own formatting commands do the editing; what they produce is read
 * back into plain runs (text plus the four styles) and only those are stored
 * and shared. Nothing from the editor's markup reaches another person's board.
 *
 * Enter places the label and Shift+Enter starts a new line.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import {
  TEXT_STYLES,
  mergeRuns,
  rangeHasStyle,
  styleRange,
  trimRuns,
  type StyleFlags,
  type TextRun,
  type TextStyle,
} from './text'

export interface TextCommit {
  runs: TextRun[]
  /** Rendered size in screen pixels; the board converts it to world units. */
  width: number
  height: number
}

/** What the board can ask of an open editor, either kind. */
export interface EditorHandle {
  /** Place what has been typed, as if Enter had been pressed. */
  commit: () => void
  /** Put the caret back in the editor after a control outside it took focus. */
  focus: () => void
}

export interface TextEditorHandle extends EditorHandle {
  /** Toggle a style on the selected words, or on the whole label when nothing is selected. */
  format: (style: TextStyle) => void
}

const COMMANDS: Record<TextStyle, string> = { b: 'bold', i: 'italic', u: 'underline', s: 'strikeThrough' }
const TAGS: Record<TextStyle, string> = { b: 'b', i: 'i', u: 'u', s: 's' }
const BLOCKS = new Set(['DIV', 'P', 'LI'])

/**
 * Controls the editor stays open for when they take focus: the size box, the
 * style buttons and the guide. Anything else that takes focus places the text.
 */
export const keepsEditorOpen = (target: EventTarget | null): boolean =>
  target instanceof Element && !!target.closest('[data-editor-keep]')

/** Fill the editor with runs, using the plain tags the browser's commands understand. */
function fill(root: HTMLElement, runs: TextRun[]): void {
  root.replaceChildren()
  for (const run of runs) {
    let outer: HTMLElement | null = null
    let inner: HTMLElement | null = null
    for (const style of TEXT_STYLES) {
      if (!run[style]) continue
      const element = document.createElement(TAGS[style])
      if (inner) inner.appendChild(element)
      else outer = element
      inner = element
    }
    const target: Node = inner ?? root
    run.t.split('\n').forEach((line, index) => {
      if (index) target.appendChild(document.createElement('br'))
      if (line) target.appendChild(document.createTextNode(line))
    })
    if (outer) root.appendChild(outer)
  }
}

/** The styles an element adds to (or takes off) what it contains. */
function styleOf(element: HTMLElement, inherited: StyleFlags): StyleFlags {
  const next = { ...inherited }
  const tag = element.tagName
  if (tag === 'B' || tag === 'STRONG') next.b = true
  if (tag === 'I' || tag === 'EM') next.i = true
  if (tag === 'U' || tag === 'INS') next.u = true
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') next.s = true
  // Some browsers style with CSS instead of tags.
  const { fontWeight, fontStyle } = element.style
  if (fontWeight) next.b = fontWeight === 'bold' || fontWeight === 'bolder' || Number(fontWeight) >= 600
  if (fontStyle) next.i = fontStyle === 'italic' || fontStyle === 'oblique'
  const decoration = element.style.textDecorationLine || element.style.textDecoration
  if (decoration) {
    next.u = decoration.includes('underline')
    next.s = decoration.includes('line-through')
  }
  return next
}

/** A position in the editor's DOM, as a selection gives it. */
interface DomPoint {
  node: Node
  offset: number
}

/**
 * What the editor holds, as runs exactly as typed (not trimmed), and the
 * character index of each of `points` in that text.
 */
function readRaw(root: HTMLElement, points: DomPoint[] = []): { runs: TextRun[]; at: number[] } {
  const runs: TextRun[] = []
  const at = points.map(() => 0)
  let length = 0
  let last = ''
  const add = (t: string, style: StyleFlags) => {
    if (!t) return
    runs.push({ t, ...style })
    length += t.length
    last = t[t.length - 1]
  }
  const endLine = (style: StyleFlags) => {
    if (last && last !== '\n') add('\n', style)
  }
  /** Note any point that sits between the children of `node`, before child `index`. */
  const mark = (node: Node, index: number) => {
    points.forEach((point, i) => {
      if (point.node === node && point.offset === index) at[i] = length
    })
  }
  const walk = (node: Node, style: StyleFlags) => {
    const children = Array.from(node.childNodes)
    children.forEach((child, index) => {
      mark(node, index)
      if (child.nodeType === Node.TEXT_NODE) {
        points.forEach((point, i) => {
          if (point.node === child) at[i] = length + point.offset
        })
        add((child.textContent ?? '').replace(/ /g, ' '), style)
      } else if (child instanceof HTMLElement) {
        if (child.tagName === 'BR') {
          add('\n', style)
          return
        }
        // A block (a pasted paragraph, say) is a line of its own.
        const block = BLOCKS.has(child.tagName)
        if (block) endLine(style)
        walk(child, styleOf(child, style))
        if (block) endLine(style)
      }
    })
    mark(node, children.length)
  }
  walk(root, {})
  return { runs: mergeRuns(runs), at }
}

/** What the editor holds, as the runs to store. */
const readEditor = (root: HTMLElement): TextRun[] => trimRuns(readRaw(root).runs)

/** The DOM position of character `index` in an editor that `fill` wrote. */
function pointAt(root: HTMLElement, index: number): DomPoint {
  let seen = 0
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const length = node.textContent?.length ?? 0
      if (index <= seen + length) return { node, offset: index - seen }
      seen += length
    } else if ((node as Element).tagName === 'BR') {
      if (index <= seen) return { node: node.parentNode ?? root, offset: Array.from(node.parentNode?.childNodes ?? []).indexOf(node as ChildNode) }
      seen += 1
    }
  }
  return { node: root, offset: root.childNodes.length }
}

const exec = (command: string): void => {
  // Deprecated, but still the only way to format inside an editable element,
  // and every browser that runs this app supports these commands.
  document.execCommand(command, false)
}

export const TextEditor = forwardRef<
  TextEditorHandle,
  {
    initialRuns: TextRun[]
    /** Styles a new, empty label starts typing in. */
    initialStyles: StyleFlags
    size: number
    onCommit: (result: TextCommit) => void
    onCancel: () => void
    /** The styles at the caret or selection, for the style buttons. */
    onStyles: (styles: StyleFlags) => void
  }
>(function TextEditor({ initialRuns, initialStyles, size, onCommit, onCancel, onStyles }, ref) {
  const rootRef = useRef<HTMLDivElement>(null)
  // The latest callbacks, so the element is set up once per editing session.
  const handlers = useRef({ onCommit, onCancel, onStyles })
  handlers.current = { onCommit, onCancel, onStyles }
  const finished = useRef(false)
  /** The selection inside the editor, kept so focus can come back to it. */
  const saved = useRef<Range | null>(null)

  const report = () => {
    const styles: StyleFlags = {}
    for (const style of TEXT_STYLES) styles[style] = document.queryCommandState(COMMANDS[style])
    handlers.current.onStyles(styles)
  }

  const finish = (commit: boolean) => {
    const root = rootRef.current
    if (finished.current || !root) return
    finished.current = true
    if (!commit) {
      handlers.current.onCancel()
      return
    }
    const box = root.getBoundingClientRect()
    handlers.current.onCommit({ runs: readEditor(root), width: box.width, height: box.height })
  }

  /** Focus the editor with its caret where it was, or at the end. */
  const focusEditor = () => {
    const root = rootRef.current
    if (!root) return
    if (document.activeElement !== root) root.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (!selection) return
    const inside = selection.rangeCount > 0 && root.contains(selection.getRangeAt(0).commonAncestorContainer)
    if (inside) return
    let range = saved.current
    if (!range || !root.contains(range.commonAncestorContainer)) {
      range = document.createRange()
      range.selectNodeContents(root)
      range.collapse(false)
    }
    selection.removeAllRanges()
    selection.addRange(range)
  }

  /** Where the selection starts and ends, as character indexes, with the label's runs. */
  const selectionInText = () => {
    const root = rootRef.current
    const selection = window.getSelection()
    if (!root || !selection?.rangeCount) return null
    const range = selection.getRangeAt(0)
    if (!root.contains(range.commonAncestorContainer)) return null
    const { runs, at } = readRaw(root, [
      { node: range.startContainer, offset: range.startOffset },
      { node: range.endContainer, offset: range.endOffset },
    ])
    return { runs, start: at[0], end: at[1] }
  }

  /** Select characters `start` to `end` of the label. */
  const selectText = (start: number, end: number) => {
    const root = rootRef.current
    const selection = window.getSelection()
    if (!root || !selection) return
    const from = pointAt(root, start)
    const to = pointAt(root, end)
    const range = document.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  /**
   * Toggle a style on characters `start` to `end`, keeping every other style
   * they have, and redraw the label. On if any of them lacks it, else off.
   */
  const restyle = (runs: TextRun[], style: TextStyle, start: number, end: number) => {
    const root = rootRef.current
    if (!root) return
    const on = !rangeHasStyle(runs, start, end, style)
    fill(root, styleRange(runs, start, end, style, on))
  }

  /**
   * A style shortcut or button. With words selected it styles those words.
   * With only a caret, a shortcut sets the style for what is typed next, as in
   * a word processor, while a button styles the whole label (or, in an empty
   * label, what is typed next).
   */
  const applyStyle = (style: TextStyle, wholeIfCaret: boolean) => {
    const found = selectionInText()
    if (!found) return
    const { runs, start, end } = found
    const length = runs.reduce((sum, run) => sum + run.t.length, 0)
    if (start !== end) {
      restyle(runs, style, Math.min(start, end), Math.max(start, end))
      selectText(Math.min(start, end), Math.max(start, end))
    } else if (wholeIfCaret && length) {
      restyle(mergeRuns(runs), style, 0, length)
      selectText(start, start)
    } else {
      exec(COMMANDS[style])
    }
    report()
  }

  useImperativeHandle(ref, () => ({
    commit: () => finish(true),
    focus: focusEditor,
    format(style) {
      if (!rootRef.current || finished.current) return
      focusEditor()
      applyStyle(style, true)
    },
  }))

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    finished.current = false
    fill(root, initialRuns)
    // Tags, not inline CSS, so what the commands produce reads back simply.
    document.execCommand('styleWithCSS', false, 'false')

    const onKeyDown = (event: KeyboardEvent) => {
      // Keep board shortcuts (Delete, number keys) from firing while typing.
      event.stopPropagation()
      const mod = event.metaKey || event.ctrlKey
      if (event.key === 'Escape') {
        event.preventDefault()
        finish(false)
      } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        finish(true)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        exec('insertLineBreak')
      } else if (mod && !event.altKey) {
        const key = event.key.toLowerCase()
        const style: TextStyle | null =
          key === 'b' && !event.shiftKey ? 'b'
          : key === 'i' && !event.shiftKey ? 'i'
          : key === 'u' && !event.shiftKey ? 'u'
          : key === 'x' && event.shiftKey ? 's'
          : null
        if (style) {
          event.preventDefault()
          applyStyle(style, false)
        }
      }
    }
    // Pasted text arrives as plain text: a label has no fonts or colours to keep.
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault()
      const text = event.clipboardData?.getData('text/plain') ?? ''
      text.split(/\r?\n/).forEach((line, index) => {
        if (index) exec('insertLineBreak')
        if (line) document.execCommand('insertText', false, line)
      })
    }
    const onDrop = (event: DragEvent) => event.preventDefault()
    // Leaving for the size box or a style button keeps the editor open;
    // anywhere else places the label. Focus has settled by the next task.
    let blurTimer = 0
    const onBlur = () => {
      window.clearTimeout(blurTimer)
      blurTimer = window.setTimeout(() => {
        if (!keepsEditorOpen(document.activeElement)) finish(true)
      })
    }
    const onSelectionChange = () => {
      const selection = window.getSelection()
      if (!selection?.rangeCount) return
      const range = selection.getRangeAt(0)
      if (!root.contains(range.commonAncestorContainer)) return
      saved.current = range.cloneRange()
      report()
    }

    root.addEventListener('keydown', onKeyDown)
    root.addEventListener('paste', onPaste)
    root.addEventListener('drop', onDrop)
    root.addEventListener('blur', onBlur)
    document.addEventListener('selectionchange', onSelectionChange)

    // Focus now so the first keystroke lands here, and once more on the next
    // frame in case the browser moved focus while the click settled.
    focusEditor()
    // A new label starts in the styles chosen before it was opened.
    if (!initialRuns.length) {
      for (const style of TEXT_STYLES) if (initialStyles[style]) exec(COMMANDS[style])
    }
    report()
    const focusFrame = requestAnimationFrame(() => {
      if (!finished.current && document.activeElement !== root) focusEditor()
    })

    return () => {
      finished.current = true
      cancelAnimationFrame(focusFrame)
      window.clearTimeout(blurTimer)
      root.removeEventListener('keydown', onKeyDown)
      root.removeEventListener('paste', onPaste)
      root.removeEventListener('drop', onDrop)
      root.removeEventListener('blur', onBlur)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
    // One editor per mount: the parent remounts it with a new key, so the
    // initial runs and styles are read once on purpose.
  }, [])

  return (
    <div
      ref={rootRef}
      className="board-text-editor"
      contentEditable
      role="textbox"
      aria-multiline="true"
      aria-label="Label text"
      spellCheck
      style={{ fontSize: size }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  )
})
