import { useEffect, useRef } from 'react'

export interface UseGameSpacebarOptions {
  /** Optional alternate callback invoked when Shift+Space is pressed. */
  onShiftTrigger?: () => void
  /** Allow key-repeat events while Spacebar is held down (defaults to false). */
  allowRepeat?: boolean
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (typeof HTMLElement !== 'undefined' && el instanceof HTMLElement && el.isContentEditable) {
    return true
  }
  return false
}

function hasOpenModalDialog(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))
}

/**
 * Universal capture-phase Spacebar play hook for GamPo games.
 *
 * - Ignores Space when typing in INPUT / TEXTAREA / SELECT / contentEditable
 *   or when a modal dialog (`[role="dialog"][aria-modal="true"]`) is open.
 * - Otherwise ALWAYS calls `preventDefault()` and `stopPropagation()` so
 *   Spacebar never scrolls the page and never double-fires a focused button.
 * - Invokes `onTrigger` (or `options.onShiftTrigger` when Shift is held)
 *   whenever `enabled` is true.
 */
export function useGameSpacebar(
  onTrigger: () => void,
  enabled: boolean = true,
  options?: UseGameSpacebarOptions,
): void {
  const onTriggerRef = useRef(onTrigger)
  const onShiftTriggerRef = useRef(options?.onShiftTrigger)
  const enabledRef = useRef(enabled)
  const allowRepeatRef = useRef(Boolean(options?.allowRepeat))

  onTriggerRef.current = onTrigger
  onShiftTriggerRef.current = options?.onShiftTrigger
  enabledRef.current = enabled
  allowRepeatRef.current = Boolean(options?.allowRepeat)

  useEffect(() => {
    if (typeof window === 'undefined') return

    const handleKeyDown = (e: KeyboardEvent) => {
      const isSpace = e.code === 'Space' || e.key === ' '
      if (!isSpace) return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const targetEl = e.target instanceof Element ? e.target : null
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null
      if (isEditableElement(activeEl) || isEditableElement(targetEl)) return
      if (hasOpenModalDialog()) return

      // Always suppress default page scroll and focused-button click synthesis
      e.preventDefault()
      e.stopPropagation()

      if (e.repeat && !allowRepeatRef.current) return
      if (!enabledRef.current) return

      if (e.shiftKey && onShiftTriggerRef.current) {
        onShiftTriggerRef.current()
      } else {
        onTriggerRef.current()
      }
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true })
    }
  }, [])
}

export default useGameSpacebar
