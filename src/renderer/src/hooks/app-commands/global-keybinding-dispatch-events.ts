// Window keyboard & double-tap listener binding for useGlobalKeybindings.
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import type { ShortcutDispatchInput } from '@/lib/app-commands/app-command-handlers'
import {
  ModifierDoubleTapDetector,
  toModifierDoubleTapEvent
} from '../../../../shared/keybindings/modifier-double-tap-detector'
import type { PhysicalModifierToken } from '../../../../shared/keybindings/types'
import { textInputOwnsComposition } from '../../../../shared/keybindings/text-input-shortcut-policy'

export function bindGlobalKeybindingListeners(
  dispatchShortcutInput: (input: ShortcutDispatchInput) => void
): () => void {
  const doubleTapDetector = new ModifierDoubleTapDetector()

  const detectDoubleTap = (e: KeyboardEvent, type: 'keyDown' | 'keyUp') => {
    if (textInputOwnsComposition(e)) {
      doubleTapDetector.reset()
      return null
    }
    return doubleTapDetector.process(
      toModifierDoubleTapEvent({
        type,
        code: e.code,
        key: e.key,
        shift: e.shiftKey,
        control: e.ctrlKey,
        alt: e.altKey,
        meta: e.metaKey,
        isAutoRepeat: e.repeat
      }),
      Date.now()
    )
  }

  const onKeyDown = (e: KeyboardEvent & { doubleTapModifier?: PhysicalModifierToken }): void => {
    const detected = detectDoubleTap(e, 'keyDown')
    if (e.repeat) {
      return
    }
    if (detected || e.doubleTapModifier) {
      // No key/modifier flags: synthetic input matches only DoubleTap bindings.
      dispatchShortcutInput({
        isComposing: e.isComposing,
        altGraph: e.getModifierState('AltGraph'),
        doubleTapModifier: detected?.modifier ?? e.doubleTapModifier,
        target: e.target,
        defaultPrevented: e.defaultPrevented,
        preventDefault: () => e.preventDefault()
      })
      return
    }
    dispatchShortcutInput({
      isComposing: e.isComposing,
      altGraph: e.getModifierState('AltGraph'),
      key: e.key,
      code: e.code,
      altKey: e.altKey,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      target: e.target,
      defaultPrevented: e.defaultPrevented,
      preventDefault: () => e.preventDefault()
    })
  }

  const onKeyUp = (e: KeyboardEvent): void => {
    detectDoubleTap(e, 'keyUp')
  }

  // Blur must disarm an unfinished gesture.
  const onBlur = (): void => doubleTapDetector.reset()

  addAppKeyListener('keydown', onKeyDown)
  addAppKeyListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  return () => {
    removeAppKeyListener('keydown', onKeyDown)
    removeAppKeyListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
}
