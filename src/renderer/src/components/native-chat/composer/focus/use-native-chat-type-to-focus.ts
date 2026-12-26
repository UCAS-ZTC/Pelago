// Type-to-Focus: typing printable chars while viewing a conversation focuses the composer and captures the char.
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { NativeChatComposerInput } from '../editor/native-chat-composer-input'

const BLOCKED_FOCUS_SELECTOR =
  'input, textarea, select, button, [role="button"], [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="tree"], [role="treeitem"], [role="grid"], [role="gridcell"], [role="tab"], [role="tablist"], .monaco-list, .xterm, [data-terminal-surface]'

function isElementBlockedForTypeToFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  if (target.isContentEditable) {
    return true
  }
  return Boolean(target.closest(BLOCKED_FOCUS_SELECTOR))
}

function hasOpenModalDialog(): boolean {
  if (typeof document === 'undefined') {
    return false
  }
  return Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
}

function isElementComputedVisible(el: HTMLElement): boolean {
  if (
    el.hasAttribute('hidden') ||
    el.getAttribute('aria-hidden') === 'true' ||
    el.hasAttribute('inert')
  ) {
    return false
  }
  if (typeof window === 'undefined') {
    return true
  }
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
    return false
  }
  const opacity = Number.parseFloat(style.opacity)
  if (Number.isFinite(opacity) && opacity <= 0) {
    return false
  }
  return true
}

function isComposerVisible(root: HTMLElement | null): boolean {
  if (!root || !root.isConnected) {
    return false
  }
  let cursor: HTMLElement | null = root
  while (cursor) {
    if (!isElementComputedVisible(cursor)) {
      return false
    }
    cursor = cursor.parentElement
  }
  return true
}

export function useNativeChatTypeToFocus({
  enabled,
  rootRef,
  textareaRef,
  draft,
  setDraft,
  setCaret
}: {
  enabled: boolean
  rootRef: RefObject<HTMLDivElement | null>
  textareaRef: RefObject<NativeChatComposerInput | null>
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  setCaret: Dispatch<SetStateAction<number>>
}): void {
  const draftRef = useRef(draft)
  draftRef.current = draft

  useEffect(() => {
    if (!enabled) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.key.length !== 1 ||
        event.key === ' '
      ) {
        return
      }
      if (
        isElementBlockedForTypeToFocus(event.target) ||
        isElementBlockedForTypeToFocus(document.activeElement) ||
        hasOpenModalDialog()
      ) {
        return
      }
      const root = rootRef.current
      const input = textareaRef.current
      if (!input || input.disabled || !isComposerVisible(root)) {
        return
      }
      event.preventDefault()
      input.focus()
      if (input.insertText) {
        input.insertText(event.key)
      } else {
        const next = `${draftRef.current}${event.key}`
        input.value = next
        setDraft(next)
        setCaret(next.length)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled, rootRef, setCaret, setDraft, textareaRef])
}
