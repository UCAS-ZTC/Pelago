// Cmd/Ctrl+Enter step advance / launch keyboard shortcut for PelagoWelcomeDialog.
import { useEffect } from 'react'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { useLatestHandler } from '@/lib/use-latest-handler'

export function usePelagoWelcomeSubmitShortcut({
  enabled,
  onSubmit
}: {
  enabled: boolean
  onSubmit: () => void
}): void {
  const handleSubmit = useLatestHandler(onSubmit)

  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isEditableTarget(event.target)) {
        return
      }
      if (!isScreenSubmitShortcut(event)) {
        return
      }
      if (hasVisibleOverlay({ ignoreMatches: '[data-pelago-welcome-wizard]' })) {
        return
      }
      event.preventDefault()
      handleSubmit()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [enabled, handleSubmit])
}
