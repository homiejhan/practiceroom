/**
 * Controls for typed text: the size box and style buttons beside the toolbar,
 * and the guide to the function tool's keyword shortcuts.
 *
 * Both carry `data-editor-keep`, so an open editor stays open while they are
 * used. The buttons also refuse focus on press, which keeps the caret and the
 * selected words in the label where they were.
 */

import { useEffect, useState } from 'react'
import { Bold, Italic, Minus, Plus, Strikethrough, Underline, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { renderLatex } from './math'
import { MATH_GUIDE, MATH_KEYS } from './mathGuide'
import { FONT_SIZE, readFontSize, stepFontSize, type StyleFlags, type TextStyle } from './text'

const STYLE_BUTTONS: Array<{ style: TextStyle; label: string; keys: string; Icon: typeof Bold }> = [
  { style: 'b', label: 'Bold', keys: '⌘/Ctrl B', Icon: Bold },
  { style: 'i', label: 'Italic', keys: '⌘/Ctrl I', Icon: Italic },
  { style: 'u', label: 'Underline', keys: '⌘/Ctrl U', Icon: Underline },
  { style: 's', label: 'Strikethrough', keys: '⌘/Ctrl Shift X', Icon: Strikethrough },
]

/** Keep focus (and the label's selection) where it is when a button is pressed. */
const keepFocus = (event: React.PointerEvent | React.MouseEvent) => event.preventDefault()

export function TextFormatBar({
  size,
  onSize,
  onSizeDone,
  styles,
  onStyle,
}: {
  /** The size shown, or null when the selected items differ. */
  size: number | null
  onSize: (size: number) => void
  /** The size box has been left with Enter: give the caret back to the editor. */
  onSizeDone?: () => void
  /** Pressed state of each style, or undefined for a function (which has no styles). */
  styles?: StyleFlags
  onStyle?: (style: TextStyle) => void
}) {
  const [draft, setDraft] = useState(size === null ? '' : String(size))
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!editing) setDraft(size === null ? '' : String(size))
  }, [size, editing])

  const apply = () => {
    const next = readFontSize(draft, Number.NaN)
    if (Number.isNaN(next)) setDraft(size === null ? '' : String(size))
    else if (next !== size) onSize(next)
    else setDraft(String(next))
  }
  const step = (direction: 1 | -1) => onSize(stepFontSize(size ?? FONT_SIZE.label, direction))

  return (
    <div
      className="board-palette board-format"
      data-board-ui
      data-editor-keep
      // Only the size box takes focus: pressing anywhere else on the bar leaves
      // the caret, and the words selected in a label, where they were.
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
    >
      <label className="board-format-size">
        <span>Size</span>
        <input
          type="text"
          inputMode="numeric"
          value={draft}
          placeholder="–"
          aria-label="Font size"
          data-testid="font-size"
          onFocus={(event) => {
            setEditing(true)
            event.target.select()
          }}
          onChange={(event) => setDraft(event.target.value.replace(/[^\d.]/g, '').slice(0, 5))}
          onBlur={() => {
            setEditing(false)
            apply()
          }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') {
              event.preventDefault()
              apply()
              setEditing(false)
              onSizeDone?.()
            } else if (event.key === 'Escape') {
              setDraft(size === null ? '' : String(size))
              setEditing(false)
              onSizeDone?.()
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              const next = readFontSize((size ?? FONT_SIZE.label) + (event.key === 'ArrowUp' ? 1 : -1), FONT_SIZE.label)
              setDraft(String(next))
              onSize(next)
            }
          }}
        />
      </label>
      <div className="board-format-steps">
        <button type="button" aria-label="Smaller" title="Smaller" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => step(-1)}>
          <Minus className="size-3.5" aria-hidden="true" />
        </button>
        <button type="button" aria-label="Larger" title="Larger" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => step(1)}>
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {styles && onStyle && (
        <>
          <div className="board-palette-rule" />
          {STYLE_BUTTONS.map(({ style, label, keys, Icon }) => (
            <button
              key={style}
              type="button"
              className={cn('board-format-style', styles[style] && 'is-active')}
              aria-label={label}
              aria-pressed={!!styles[style]}
              title={`${label} (${keys})`}
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => onStyle(style)}
            >
              <Icon className="size-4" aria-hidden="true" />
            </button>
          ))}
        </>
      )}
    </div>
  )
}

/** The function tool's keyword shortcuts, opened from the "?" at the top right. */
export function MathGuide({ onClose }: { onClose: () => void }) {
  return (
    // Focusable, so reading or scrolling it keeps an open function editor open.
    <div className="board-guide" data-board-ui data-editor-keep role="dialog" aria-label="Function shortcuts" tabIndex={-1}>
      <div className="board-guide-head">
        <div>
          <div className="board-guide-title">Function shortcuts</div>
          <div className="board-guide-sub">Type these with the f(x) tool and they turn into the symbol.</div>
        </div>
        <button type="button" className="board-guide-close" aria-label="Close the guide" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="board-guide-body">
        {MATH_GUIDE.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            <dl>
              {section.entries.map((entry) => (
                <div key={entry.keys} className="board-guide-row" data-keys={entry.keys}>
                  <dt>
                    {entry.before && <span className="board-guide-before">{entry.before}</span>}
                    <kbd>{entry.keys}</kbd>
                  </dt>
                  <dd>
                    <span className="board-guide-shows" dangerouslySetInnerHTML={{ __html: renderLatex(entry.shows) }} />
                    <span className="board-guide-name">{entry.name}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <section>
          <h3>Moving around</h3>
          <dl>
            {MATH_KEYS.map((entry) => (
              <div key={entry.keys} className="board-guide-row">
                <dt>
                  <kbd>{entry.keys}</kbd>
                </dt>
                <dd>
                  <span className="board-guide-name">{entry.does}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  )
}
