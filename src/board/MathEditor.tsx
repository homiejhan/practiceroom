/**
 * The inline math editor the function tool opens on the board.
 *
 * The <math-field> element is created imperatively: it is a custom element
 * with its own lifecycle, and React only needs to place it, size it and hear
 * back once (commit or cancel).
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { configureMathLive, MathfieldElement } from './math'
import { keepsEditorOpen, type EditorHandle } from './TextEditor'

export interface MathCommit {
  latex: string
  /** Rendered size in screen pixels; the board converts it to world units. */
  width: number
  height: number
}

export const MathEditor = forwardRef<
  EditorHandle,
  {
    initialLatex: string
    size: number
    onCommit: (result: MathCommit) => void
    onCancel: () => void
  }
>(function MathEditor({ initialLatex, size, onCommit, onCancel }, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<MathfieldElement | null>(null)
  // The latest callbacks, so the element is built once per editing session.
  const handlers = useRef({ onCommit, onCancel })
  handlers.current = { onCommit, onCancel }
  const finishRef = useRef<(commit: boolean) => void>(() => {})

  useImperativeHandle(ref, () => ({
    commit: () => finishRef.current(true),
    focus: () => fieldRef.current?.focus(),
  }))

  useEffect(() => {
    if (fieldRef.current) fieldRef.current.style.fontSize = `${size}px`
  }, [size])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    configureMathLive()

    const field = new MathfieldElement()
    field.value = initialLatex
    field.mathVirtualKeyboardPolicy = 'manual'
    field.smartFence = true
    field.style.fontSize = `${size}px`
    field.setAttribute('aria-label', 'Function entry')
    host.appendChild(field)
    fieldRef.current = field

    let finished = false
    const finish = (commit: boolean) => {
      if (finished) return
      finished = true
      if (!commit) {
        handlers.current.onCancel()
        return
      }
      const box = field.getBoundingClientRect()
      handlers.current.onCommit({
        latex: field.getValue('latex').trim(),
        width: box.width,
        height: box.height,
      })
    }
    finishRef.current = finish

    const onKeyDown = (event: KeyboardEvent) => {
      // Keep board shortcuts (Delete, number keys) from firing while typing.
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        finish(false)
      }
    }
    // MathLive fires `change` on Enter and when focus leaves with new content;
    // `blur` covers leaving without a change. Leaving for the size box or the
    // shortcut guide keeps the editor open: focus has settled by the next task.
    let settleTimer = 0
    const settle = () => {
      window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(() => {
        if (!keepsEditorOpen(document.activeElement)) finish(true)
      })
    }

    field.addEventListener('keydown', onKeyDown)
    field.addEventListener('change', settle)
    field.addEventListener('blur', settle)
    // Focus now so the first keystroke lands in the field, and once more on
    // the next frame in case the browser moved focus while the click settled.
    field.focus()
    const focusFrame = requestAnimationFrame(() => {
      if (!finished && document.activeElement !== field) field.focus()
    })

    return () => {
      finished = true
      cancelAnimationFrame(focusFrame)
      window.clearTimeout(settleTimer)
      field.removeEventListener('keydown', onKeyDown)
      field.removeEventListener('change', settle)
      field.removeEventListener('blur', settle)
      field.remove()
      fieldRef.current = null
    }
    // One editor instance per mount: the parent remounts it with a new key,
    // so `initialLatex` is read once on purpose.
  }, [])

  return (
    <div
      ref={hostRef}
      className="board-math-editor"
      onPointerDown={(event) => event.stopPropagation()}
    />
  )
})
