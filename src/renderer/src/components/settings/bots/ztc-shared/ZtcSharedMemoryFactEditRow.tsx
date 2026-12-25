// Encrypted inline memory fact editor row with crash restore and missing-original conflict recovery.
import { useMemo, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { PelagoDraftStatusBanner } from '@/components/pelago-drafts/PelagoDraftStatusBanner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { sha256Base64UrlSync } from '@/lib/drafts/encrypted-scoped-drafts'
import { useEncryptedDraft } from '@/lib/drafts/use-encrypted-draft'
import { registerActiveFactEdit, unregisterActiveFactEdit } from './fact-edit-manifest'

export type FactEditOutcome = 'saved' | 'conflict' | 'pending' | 'error' | boolean | void

export function ZtcSharedMemoryFactEditRow({
  originalFactText,
  scopeTargetKey,
  folder,
  disabled,
  missingOnDisk,
  onCommit,
  onSaveAsNew,
  onConflictDetected,
  onClose
}: {
  originalFactText: string
  scopeTargetKey: string
  folder: string
  disabled: boolean
  missingOnDisk: boolean
  onCommit?: (factText: string, nextText: string) => Promise<FactEditOutcome> | FactEditOutcome
  onSaveAsNew?: (nextText: string) => Promise<boolean>
  onConflictDetected?: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const scopeParts = useMemo(
    () => [scopeTargetKey, folder, sha256Base64UrlSync(originalFactText)],
    [folder, originalFactText, scopeTargetKey]
  )

  const draft = useEncryptedDraft({
    kind: 'fact-edit',
    scopeParts,
    diskText: originalFactText,
    loaded: true,
    saving,
    entityLabel: originalFactText.slice(0, 60),
    discardContainerRef: containerRef
  })

  const handleChange = (next: string): void => {
    draft.setText(next)
    if (next === originalFactText && !missingOnDisk) {
      unregisterActiveFactEdit(scopeTargetKey, folder, originalFactText)
    } else {
      registerActiveFactEdit(scopeTargetKey, folder, originalFactText)
    }
  }

  const handleCancel = (): void => {
    draft.discard()
    unregisterActiveFactEdit(scopeTargetKey, folder, originalFactText)
    onClose()
  }

  const handleCommit = async (): Promise<void> => {
    const trimmed = draft.text.trim()
    if (!trimmed || !onCommit || saving) {
      return
    }
    if (!missingOnDisk && trimmed === originalFactText) {
      handleCancel()
      return
    }
    if (missingOnDisk) {
      await handleSaveAsNew()
      return
    }
    setSaving(true)
    try {
      const outcome = await onCommit(originalFactText, trimmed)
      if (outcome === 'conflict') {
        registerActiveFactEdit(scopeTargetKey, folder, originalFactText)
        onConflictDetected?.()
        return
      }
      if (outcome === 'pending' || outcome === 'error' || outcome === false) {
        return
      }
      draft.discard()
      unregisterActiveFactEdit(scopeTargetKey, folder, originalFactText)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveAsNew = async (): Promise<void> => {
    const trimmed = draft.text.trim()
    if (!trimmed || !onSaveAsNew || saving) {
      return
    }
    setSaving(true)
    try {
      const saved = await onSaveAsNew(trimmed)
      if (saved) {
        draft.discard()
        unregisterActiveFactEdit(scopeTargetKey, folder, originalFactText)
        onClose()
      }
    } finally {
      setSaving(false)
    }
  }

  const isDirty = draft.dirty || (missingOnDisk && draft.text.trim().length > 0)

  return (
    <div
      ref={containerRef}
      data-pelago-unsaved-dirty={isDirty ? 'true' : undefined}
      className="flex flex-col gap-2"
    >
      <div className="flex items-center gap-1.5">
        <Input
          density="compact"
          value={draft.text}
          disabled={disabled || saving}
          aria-label={t('ztc.shared.memory.editInputAria', 'Edit shared memory fact')}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) {
              return
            }
            if (event.key === 'Enter') {
              event.preventDefault()
              void handleCommit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              handleCancel()
            }
          }}
          className="min-w-0 flex-1"
          autoFocus
        />
        {!missingOnDisk ? (
          <Button
            type="button"
            variant="secondary"
            size="icon-xs"
            aria-label={t('ztc.shared.memory.saveEditAria', 'Save fact')}
            disabled={disabled || saving || !draft.text.trim()}
            onClick={() => void handleCommit()}
          >
            <Check className="size-3.5" aria-hidden />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('pelago.common.cancel', 'Cancel')}
          disabled={saving}
          onClick={handleCancel}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>

      <PelagoDraftStatusBanner
        compact
        conflict={
          missingOnDisk ? { diskText: originalFactText, diskSignature: 'missing-on-disk' } : null
        }
        draftText={draft.text}
        restored={missingOnDisk ? null : draft.restored}
        protection={draft.protection}
        dirty={isDirty}
        saving={saving}
        offline={disabled}
        conflictTitle={t(
          'pelago.drafts.factMissingTitle',
          'Original fact was modified or removed on disk'
        )}
        conflictDetail={t(
          'pelago.drafts.factMissingDetail',
          'Your edited draft was preserved. Save it as a new shared fact or discard the draft.'
        )}
        reloadLabel={t('pelago.drafts.discardDraft', 'Discard draft')}
        overwriteLabel={t('pelago.drafts.saveAsNewFact', 'Save as new fact')}
        onReloadDisk={handleCancel}
        onOverwriteMine={onSaveAsNew ? () => void handleSaveAsNew() : undefined}
        onDiscardRestored={handleCancel}
      />
    </div>
  )
}
