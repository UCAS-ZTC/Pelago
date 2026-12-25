// Unified React hook for encrypted scoped drafts with crash restore, disk conflict detection, and Esc discard.
import { useCallback, useEffect, useRef, useState } from 'react'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import {
  draftScopeKey,
  getScopedDraftStore,
  isLineEndingNormalizedEqual,
  useDraftProtectionMode,
  type DraftKind,
  type DraftProtectionMode,
  type ScopedDraftPayload
} from './encrypted-scoped-drafts'

export type DraftConflictState = {
  diskText: string
  diskSignature: string
}

export type UseEncryptedDraftOptions = {
  kind: DraftKind
  scopeParts: readonly string[] | null
  diskText: string
  diskSignature?: string
  loaded: boolean
  saving?: boolean
  entityLabel?: string
  isEqualToDisk?: (draftText: string, diskText: string) => boolean
  discardContainerRef?: React.RefObject<HTMLElement | null>
  legacyKey?: string
}

export type UseEncryptedDraftResult = {
  text: string
  setText: (next: string) => void
  dirty: boolean
  restored: { savedAt: number } | null
  conflict: DraftConflictState | null
  protection: DraftProtectionMode
  expectedSignature: string
  hydrated: boolean
  clearOnSaved: (savedText: string, newSignature?: string) => void
  discard: () => void
  acceptDisk: () => void
  keepMine: () => { text: string; expectedSignature: string }
  handleSaveConflict: (diskText: string, diskSignature: string) => void
}

export function useEncryptedDraft({
  kind,
  scopeParts,
  diskText,
  diskSignature,
  loaded,
  saving = false,
  entityLabel,
  isEqualToDisk = isLineEndingNormalizedEqual,
  discardContainerRef,
  legacyKey
}: UseEncryptedDraftOptions): UseEncryptedDraftResult {
  const store = getScopedDraftStore(kind)
  const scopeKey = scopeParts ? draftScopeKey(scopeParts) : null
  const scopePartsRef = useRef(scopeParts)
  scopePartsRef.current = scopeParts

  const draft: ScopedDraftPayload | undefined = store.useDrafts((map) =>
    scopeKey ? map.get(scopeKey) : undefined
  )
  const protection = useDraftProtectionMode()
  const effectiveDiskSig = diskSignature ?? getDiskBaselineSignature(diskText)

  const [hydratedKey, setHydratedKey] = useState<string | null>(null)
  const [restoredState, setRestoredState] = useState<{
    scopeKey: string
    savedAt: number
  } | null>(null)
  const [serverConflict, setServerConflict] = useState<{
    scopeKey: string
    diskText: string
    diskSignature: string
  } | null>(null)

  const isEqualRef = useRef(isEqualToDisk)
  isEqualRef.current = isEqualToDisk
  const diskTextRef = useRef(diskText)
  diskTextRef.current = diskText
  const effectiveDiskSigRef = useRef(effectiveDiskSig)
  effectiveDiskSigRef.current = effectiveDiskSig
  const savingRef = useRef(saving)
  savingRef.current = saving
  const entityLabelRef = useRef(entityLabel)
  entityLabelRef.current = entityLabel
  const editedScopesInMountRef = useRef<Set<string>>(new Set())

  // Hydrate persisted draft from IndexedDB whenever scopeKey changes.
  useEffect(() => {
    if (!scopeKey) {
      return
    }
    let live = true
    const parts = scopePartsRef.current ?? undefined
    const existingInMemory = store.get(scopeKey)
    if (existingInMemory && !editedScopesInMountRef.current.has(scopeKey)) {
      setRestoredState({ scopeKey, savedAt: existingInMemory.savedAt })
    }
    void store
      .restore(scopeKey, { scopeParts: parts, legacyKey })
      .then((found) => {
        if (!live) {
          return
        }
        setHydratedKey(scopeKey)
        if (found && !editedScopesInMountRef.current.has(scopeKey)) {
          setRestoredState({ scopeKey, savedAt: found.savedAt })
        }
      })
    return () => {
      live = false
    }
  }, [legacyKey, scopeKey, store])

  // Auto-clear redundant draft when disk already matches draft text (and no save is in flight).
  useEffect(() => {
    if (!loaded || !scopeKey || !draft || saving) {
      return
    }
    if (isEqualRef.current(draft.text, diskText)) {
      store.delete(scopeKey, scopePartsRef.current ?? undefined)
    }
  }, [diskText, draft, loaded, saving, scopeKey, store])

  const activeServerConflict =
    serverConflict && serverConflict.scopeKey === scopeKey ? serverConflict : null

  let conflict: DraftConflictState | null = null
  if (loaded && scopeKey && draft) {
    if (activeServerConflict && !isEqualToDisk(draft.text, activeServerConflict.diskText)) {
      conflict = {
        diskText: activeServerConflict.diskText,
        diskSignature: activeServerConflict.diskSignature
      }
    } else if (
      !saving &&
      draft.baselineSignature !== effectiveDiskSig &&
      !isEqualToDisk(draft.text, diskText)
    ) {
      conflict = { diskText, diskSignature: effectiveDiskSig }
    }
  }

  const text = draft !== undefined ? draft.text : diskText
  const dirty =
    loaded &&
    scopeKey !== null &&
    draft !== undefined &&
    (conflict ? !isEqualToDisk(draft.text, conflict.diskText) : !isEqualToDisk(draft.text, diskText))

  const restored =
    dirty && !conflict && restoredState && restoredState.scopeKey === scopeKey
      ? { savedAt: restoredState.savedAt }
      : null

  const expectedSignature = draft ? draft.baselineSignature : effectiveDiskSig

  const setText = useCallback(
    (next: string) => {
      if (!scopeKey) {
        return
      }
      editedScopesInMountRef.current.add(scopeKey)
      const currentDraft = store.get(scopeKey)
      const baseSig = currentDraft?.baselineSignature ?? effectiveDiskSigRef.current
      const baseText = currentDraft?.baselineText ?? diskTextRef.current
      const hasExternalConflict =
        (serverConflict?.scopeKey === scopeKey &&
          !isEqualRef.current(next, serverConflict.diskText)) ||
        (!savingRef.current && baseSig !== effectiveDiskSigRef.current)
      if (!savingRef.current && !hasExternalConflict && isEqualRef.current(next, diskTextRef.current)) {
        store.delete(scopeKey, scopePartsRef.current ?? undefined)
        setRestoredState((prev) => (prev?.scopeKey === scopeKey ? null : prev))
        setServerConflict((prev) => (prev?.scopeKey === scopeKey ? null : prev))
        return
      }
      store.set(
        scopeKey,
        {
          text: next,
          baselineSignature: baseSig,
          baselineText: baseText,
          savedAt: Date.now(),
          ...(entityLabelRef.current ? { entityLabel: entityLabelRef.current } : {})
        },
        scopePartsRef.current ?? undefined
      )
      setRestoredState((prev) => (prev?.scopeKey === scopeKey ? null : prev))
    },
    [scopeKey, serverConflict, store]
  )

  const discard = useCallback(() => {
    if (!scopeKey) {
      return
    }
    editedScopesInMountRef.current.delete(scopeKey)
    store.delete(scopeKey, scopePartsRef.current ?? undefined)
    setRestoredState((prev) => (prev?.scopeKey === scopeKey ? null : prev))
    setServerConflict((prev) => (prev?.scopeKey === scopeKey ? null : prev))
  }, [scopeKey, store])

  const acceptDisk = discard

  // Never mutate baselineSignature or clear serverConflict until the overwrite RPC actually settles.
  const keepMine = useCallback((): { text: string; expectedSignature: string } => {
    const latestSig =
      serverConflict?.scopeKey === scopeKey
        ? serverConflict.diskSignature
        : effectiveDiskSigRef.current
    const currentDraft = scopeKey ? store.get(scopeKey) : undefined
    const nextText = currentDraft?.text ?? diskTextRef.current
    return { text: nextText, expectedSignature: latestSig }
  }, [scopeKey, serverConflict, store])

  const clearOnSaved = useCallback(
    (savedText: string, newSignature?: string) => {
      if (!scopeKey) {
        return
      }
      const nextSig = newSignature ?? getDiskBaselineSignature(savedText)
      const currentDraft = store.get(scopeKey)
      if (currentDraft) {
        if (isEqualRef.current(currentDraft.text, savedText)) {
          store.delete(scopeKey, scopePartsRef.current ?? undefined)
        } else {
          store.set(
            scopeKey,
            { ...currentDraft, baselineSignature: nextSig, baselineText: savedText },
            scopePartsRef.current ?? undefined
          )
        }
      }
      setRestoredState((prev) => (prev?.scopeKey === scopeKey ? null : prev))
      setServerConflict((prev) => (prev?.scopeKey === scopeKey ? null : prev))
    },
    [scopeKey, store]
  )

  const handleSaveConflict = useCallback(
    (conflictDiskText: string, conflictDiskSignature: string) => {
      if (!scopeKey) {
        return
      }
      setServerConflict({
        scopeKey,
        diskText: conflictDiskText,
        diskSignature: conflictDiskSignature
      })
    },
    [scopeKey]
  )

  const discardRef = useRef(discard)
  discardRef.current = discard
  useEffect(() => {
    const el = discardContainerRef?.current
    if (!el) {
      return
    }
    const onDiscardEvent = () => {
      if (!savingRef.current) {
        discardRef.current()
      }
    }
    el.addEventListener('pelago-discard-confirmed', onDiscardEvent)
    return () => el.removeEventListener('pelago-discard-confirmed', onDiscardEvent)
  }, [discardContainerRef])

  return {
    text,
    setText,
    dirty,
    restored,
    conflict,
    protection,
    expectedSignature,
    hydrated: scopeKey === null || hydratedKey === scopeKey,
    clearOnSaved,
    discard,
    acceptDisk,
    keepMine,
    handleSaveConflict
  }
}
