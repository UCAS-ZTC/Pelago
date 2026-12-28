// Action handlers (add, edit, forget, undo, history) with encrypted draft lifecycle for ZtcSharedMemoryTab.
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  clearScopedDraft,
  reconcileScopedDraftAfterSave,
  sha256Base64UrlSync
} from '@/lib/drafts/encrypted-scoped-drafts'
import { runWithFinally } from '@/lib/run-with-finally'
import type { BotMemoryHistoryRow } from '../../../../../../shared/bots/bot-memory-history'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import { unregisterActiveFactEdit } from './fact-edit-manifest'
import type { FactEditOutcome } from './ZtcSharedMemoryFactEditRow'
import {
  addZtcSharedMemory,
  editZtcSharedMemory,
  forgetZtcSharedMemory,
  readZtcSharedMemoryHistory,
  undoZtcSharedMemory,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'

const EMPTY_DISK_SIG = getDiskBaselineSignature('')

export function useZtcSharedMemoryActions({
  scopeKey,
  targetKey,
  folder,
  scopeParts,
  target,
  offline,
  onReload
}: {
  scopeKey: string
  targetKey: string
  folder: string
  scopeParts: readonly string[]
  target?: ZtcSharedRuntimeTarget
  offline: boolean
  onReload: () => Promise<void>
}) {
  const t = useTranslate()
  const [busyToken, setBusyToken] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [historyRows, setHistoryRows] = useState<BotMemoryHistoryRow[]>([])
  const mountedRef = useRef(true)
  const scopeKeyRef = useRef(scopeKey)
  scopeKeyRef.current = scopeKey

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const isCurrent = (callScope: string) => mountedRef.current && scopeKeyRef.current === callScope

  const refreshHistoryIfOpen = async (callScope: string): Promise<void> => {
    if (!showHistory) {
      return
    }
    try {
      const { rows } = await readZtcSharedMemoryHistory(target)
      if (isCurrent(callScope)) {
        setHistoryRows(rows)
      }
    } catch {
      // Non-fatal; existing rows stay visible until next toggle.
    }
  }

  const runAction = async (
    fallbackError: string,
    fn: (callScope: string) => Promise<void>
  ): Promise<void> => {
    if (offline) {
      return
    }
    const callScope = scopeKey
    setBusyToken(callScope)
    await runWithFinally(
      async () => {
        try {
          await fn(callScope)
        } catch (error: unknown) {
          if (isCurrent(callScope)) {
            toast.error(error instanceof Error ? error.message : fallbackError)
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setBusyToken((cur) => (cur === callScope ? null : cur))
        }
      }
    )
  }

  const notifyPending = () =>
    toast.info(
      t(
        'pelago.drafts.pendingApprovalPreserved',
        'Submitted for approval; your draft has been preserved.'
      )
    )

  const handleAdd = async (rawDraft: string): Promise<void> => {
    const trimmed = rawDraft.trim()
    if (!trimmed || offline) {
      return
    }
    await runAction(t('ztc.shared.memory.addFailed', 'Could not add shared memory'), async (callScope) => {
      const res = await addZtcSharedMemory(trimmed, target)
      if (res.pendingApproval) {
        if (isCurrent(callScope)) {
          notifyPending()
        }
        return
      }
      reconcileScopedDraftAfterSave('memory-add', scopeParts, rawDraft, '', EMPTY_DISK_SIG, EMPTY_DISK_SIG)
      if (!isCurrent(callScope)) {
        return
      }
      toast.success(
        res.alreadyInMemory
          ? t('ztc.shared.memory.alreadyExists', 'Already in shared memory')
          : t('ztc.shared.memory.added', 'Saved. Every employee uses it from the next reply on.')
      )
      await Promise.all([onReload(), refreshHistoryIfOpen(callScope)])
    })
  }

  const handleAddAsNewFact = async (nextText: string): Promise<boolean> => {
    const trimmed = nextText.trim()
    if (!trimmed || offline) {
      return false
    }
    let saved = false
    await runAction(t('ztc.shared.memory.addFailed', 'Could not add shared memory'), async (callScope) => {
      const res = await addZtcSharedMemory(trimmed, target)
      if (res.pendingApproval) {
        if (isCurrent(callScope)) {
          notifyPending()
        }
        return
      }
      saved = true
      if (!isCurrent(callScope)) {
        return
      }
      toast.success(
        res.alreadyInMemory
          ? t('ztc.shared.memory.alreadyExists', 'Already in shared memory')
          : t('ztc.shared.memory.added', 'Saved. Every employee uses it from the next reply on.')
      )
      await Promise.all([onReload(), refreshHistoryIfOpen(callScope)])
    })
    return saved
  }

  const handleEdit = async (factText: string, nextText: string): Promise<FactEditOutcome> => {
    if (offline) {
      return 'error'
    }
    let outcome: FactEditOutcome = 'error'
    const callScope = scopeKey
    setBusyToken(callScope)
    await runWithFinally(
      async () => {
        try {
          const res = await editZtcSharedMemory(factText, nextText, target)
          if (res && 'conflict' in res && res.conflict) {
            outcome = 'conflict'
            if (isCurrent(callScope)) {
              await onReload()
            }
            return
          }
          if (res && 'pendingApproval' in res && res.pendingApproval) {
            outcome = 'pending'
            if (isCurrent(callScope)) {
              notifyPending()
            }
            return
          }
          clearScopedDraft('fact-edit', [targetKey, folder, sha256Base64UrlSync(factText)])
          unregisterActiveFactEdit(targetKey, folder, factText)
          outcome = 'saved'
          if (!isCurrent(callScope)) {
            return
          }
          toast.success(t('ztc.shared.memory.edited', 'Updated shared memory fact'))
          await Promise.all([onReload(), refreshHistoryIfOpen(callScope)])
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : ''
          if (/changed meanwhile/i.test(message)) {
            outcome = 'conflict'
            if (isCurrent(callScope)) {
              await onReload()
            }
            return
          }
          if (isCurrent(callScope)) {
            toast.error(
              message || t('ztc.shared.memory.editFailed', 'Could not update shared memory fact')
            )
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setBusyToken((cur) => (cur === callScope ? null : cur))
        }
      }
    )
    return outcome
  }

  const handleForget = async (factText: string): Promise<void> => {
    await runAction(
      t('ztc.shared.memory.removeFailed', 'Could not remove shared memory'),
      async (callScope) => {
        const res = await forgetZtcSharedMemory(factText, target)
        if (res.pendingApproval) {
          if (isCurrent(callScope)) {
            notifyPending()
          }
          return
        }
        clearScopedDraft('fact-edit', [targetKey, folder, sha256Base64UrlSync(factText)])
        unregisterActiveFactEdit(targetKey, folder, factText)
        if (!isCurrent(callScope)) {
          return
        }
        toast.success(
          res.forgot
            ? t('ztc.shared.memory.removed', 'Removed from shared memory')
            : t('ztc.shared.memory.alreadyRemoved', 'Fact was already removed; refreshed list')
        )
        await Promise.all([onReload(), refreshHistoryIfOpen(callScope)])
      }
    )
  }

  const toggleHistory = async (): Promise<void> => {
    if (showHistory) {
      setShowHistory(false)
      return
    }
    await runAction(
      t('ztc.shared.memory.historyLoadFailed', 'Could not load shared memory history'),
      async (callScope) => {
        const { rows } = await readZtcSharedMemoryHistory(target)
        if (isCurrent(callScope)) {
          setHistoryRows(rows)
          setShowHistory(true)
        }
      }
    )
  }

  const handleUndo = async (id: string): Promise<void> => {
    await runAction(t('ztc.shared.memory.undoFailed', 'Could not undo change'), async (callScope) => {
      const { undone } = await undoZtcSharedMemory(id, target)
      if (!isCurrent(callScope)) {
        return
      }
      toast.success(
        undone
          ? t('ztc.shared.memory.undone', 'Change undone')
          : t('ztc.shared.memory.nothingToUndo', 'Nothing left to undo for that row')
      )
      const { rows } = await readZtcSharedMemoryHistory(target)
      if (isCurrent(callScope)) {
        setHistoryRows(rows)
        await onReload()
      }
    })
  }

  return {
    busy: busyToken === scopeKey,
    showHistory,
    historyRows,
    handleAdd,
    handleAddAsNewFact,
    handleEdit,
    handleForget,
    toggleHistory,
    handleUndo
  }
}
