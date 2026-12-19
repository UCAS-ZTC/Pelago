// Shared unsaved-edit confirmation hook (uses app ConfirmationDialog with window.confirm fallback) & debounce hook.
import { useCallback, useContext, useEffect, useState } from 'react'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'

export type UnsavedConfirmOverrides = {
  title?: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
}

export function usePelagoUnsavedConfirm(): (
  overrides?: UnsavedConfirmOverrides
) => Promise<boolean> {
  const t = useTranslate()
  const dialogConfirm = useContext(ConfirmationDialogContext)

  return useCallback(
    async (overrides?: UnsavedConfirmOverrides): Promise<boolean> => {
      const title =
        overrides?.title ?? t('pelago.common.unsavedChangesTitle', 'Discard unsaved changes?')
      const description =
        overrides?.description ??
        t(
          'pelago.common.unsavedChangesDesc',
          'You have unsaved edits that will be lost if you continue.'
        )
      const confirmLabel =
        overrides?.confirmLabel ?? t('pelago.common.discardChanges', 'Discard changes')
      const cancelLabel = overrides?.cancelLabel ?? t('pelago.common.keepEditing', 'Keep editing')

      if (dialogConfirm) {
        return dialogConfirm({
          title,
          description,
          confirmLabel,
          cancelLabel,
          confirmVariant: 'destructive'
        })
      }
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        return window.confirm(`${title}\n\n${description}`)
      }
      return true
    },
    [dialogConfirm, t]
  )
}

export function useDebouncedValue<T>(value: T, delayMs = 150): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const delay = value === '' ? 0 : delayMs
    const timer = window.setTimeout(() => {
      setDebounced(value)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])

  return debounced
}
