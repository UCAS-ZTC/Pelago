// State & CAS/draft action hook for ZtcSharedTopicEditor with pre-CAS remote fallback and conflict baseline sync.
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  isRemoteHostPreCas,
  isUnrecognizedExpectedSigError,
  markRemoteHostPreCas
} from '@/lib/drafts/cas-compat'
import {
  clearScopedDraft,
  reconcileScopedDraftAfterSave
} from '@/lib/drafts/encrypted-scoped-drafts'
import { useEncryptedDraft } from '@/lib/drafts/use-encrypted-draft'
import { runWithFinally } from '@/lib/run-with-finally'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import {
  deleteZtcSharedTopic,
  readZtcSharedTopic,
  saveZtcSharedTopic,
  type SaveZtcSharedTopicResult,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import { isValidTopicFilename, normalizeTopicFilename } from './ztc-shared-topic-filename'

const PENDING_APPROVAL_MSG = 'Submitted for approval; your draft has been preserved.'
const CONFLICT_TOAST_MSG =
  'Content changed on disk. Your draft was preserved — compare, reload, or overwrite.'
const EMPTY_SIG = getDiskBaselineSignature('')

export function useZtcSharedTopicEditor({
  topics, folder, targetKey, target, offline, onSaved, containerRef
}: {
  topics: readonly string[]; folder: string; targetKey: string
  target?: ZtcSharedRuntimeTarget; offline: boolean
  onSaved: () => Promise<void>; containerRef: React.RefObject<HTMLDivElement | null>
}) {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const remoteEnvId = target?.kind === 'environment' ? target.environmentId : null
  const [activeTopic, setActiveTopic] = useState<string | null>(null)
  const [savedContent, setSavedContent] = useState('')
  const [savedSignature, setSavedSignature] = useState(EMPTY_SIG)
  const [casSupported, setCasSupported] = useState(
    () => remoteEnvId === null || !isRemoteHostPreCas('topic', remoteEnvId)
  )
  const [creating, setCreating] = useState(false)
  const [newTopicInput, setNewTopicInput] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const loadSeqRef = useRef(0)

  const scopeParts = useMemo(
    () => (activeTopic ? [targetKey, folder, activeTopic.toLowerCase()] : null),
    [activeTopic, folder, targetKey]
  )
  const topicDraft = useEncryptedDraft({
    kind: 'topic',
    scopeParts,
    diskText: savedContent,
    diskSignature: savedSignature,
    loaded: activeTopic !== null && !loading,
    saving,
    entityLabel: activeTopic ? `memory/${activeTopic}` : undefined,
    discardContainerRef: containerRef
  })

  const confirmLeaveDirtyTopic = async (): Promise<boolean> => {
    if (!topicDraft.dirty) {
      return true
    }
    const ok = await confirmDiscard({
      title: t('ztc.shared.memory.discardTopicTitle', 'Discard unsaved topic edits?'),
      description: t(
        'ztc.shared.memory.discardTopicDesc',
        'You have unsaved edits in topic "{{topic}}". Discard them to continue?',
        { topic: activeTopic ?? '' }
      )
    })
    if (ok) {
      topicDraft.discard()
    }
    return ok
  }

  const loadTopicContent = async (name: string): Promise<void> => {
    const seq = ++loadSeqRef.current
    setActiveTopic(name)
    setConfirmDelete(false)
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          const res = await readZtcSharedTopic(name, target)
          if (seq !== loadSeqRef.current) {
            return
          }
          if (remoteEnvId !== null) {
            const supported = res.signature !== undefined
            if (!supported) {
              markRemoteHostPreCas('topic', remoteEnvId)
            }
            setCasSupported(supported)
          }
          const content = res.content ?? ''
          setSavedContent(content)
          setSavedSignature(res.signature ?? getDiskBaselineSignature(content))
        } catch (error: unknown) {
          if (seq !== loadSeqRef.current) {
            return
          }
          toast.error(error instanceof Error ? error.message : t('ztc.shared.memory.topicLoadFailed', 'Could not open this topic'))
          setActiveTopic(null)
          setSavedContent('')
          setSavedSignature(EMPTY_SIG)
        }
      },
      () => {
        if (seq === loadSeqRef.current) {
          setLoading(false)
        }
      }
    )
  }

  const openTopic = async (name: string): Promise<void> => {
    if (!offline && name !== activeTopic && (await confirmLeaveDirtyTopic())) {
      await loadTopicContent(name)
    }
  }

  const handleCloseTopic = async (): Promise<void> => {
    if (saving || !(await confirmLeaveDirtyTopic())) {
      return
    }
    loadSeqRef.current += 1
    setActiveTopic(null); setSavedContent(''); setSavedSignature(EMPTY_SIG); setConfirmDelete(false)
  }

  const writeTopicWithPreCasFallback = async (
    name: string,
    content: string,
    expectedSig: string | undefined
  ): Promise<SaveZtcSharedTopicResult> => {
    const shouldSendCas = expectedSig !== undefined && casSupported && (remoteEnvId === null || !isRemoteHostPreCas('topic', remoteEnvId))
    try {
      return await saveZtcSharedTopic(name, content, target, shouldSendCas ? expectedSig : undefined)
    } catch (err) {
      if (shouldSendCas && remoteEnvId !== null && isUnrecognizedExpectedSigError(err, 'expectedSignature')) {
        markRemoteHostPreCas('topic', remoteEnvId)
        setCasSupported(false)
        return saveZtcSharedTopic(name, content, target)
      }
      throw err
    }
  }

  const handleCreateTopic = async (): Promise<void> => {
    if (offline) {
      return
    }
    const filename = normalizeTopicFilename(newTopicInput)
    if (!filename || !isValidTopicFilename(filename)) {
      toast.error(t('ztc.shared.memory.topicNameInvalid', 'Topic name cannot be empty or contain path separators or invalid filename characters.'))
      return
    }
    const existing = topics.find((item) => item.toLowerCase() === filename.toLowerCase())
    if (existing) {
      if (existing !== activeTopic && !(await confirmLeaveDirtyTopic())) {
        return
      }
      setCreating(false)
      setNewTopicInput('')
      toast.info(t('ztc.shared.memory.topicAlreadyExists', 'Topic "{{topic}}" already exists — opened it.', { topic: existing }))
      if (existing !== activeTopic) {
        await loadTopicContent(existing)
      }
      return
    }
    if (!(await confirmLeaveDirtyTopic())) {
      return
    }
    const seq = ++loadSeqRef.current
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const title = filename.replace(/\.md$/i, '')
          const seed = `# ${title}\n\n`
          const res = await writeTopicWithPreCasFallback(filename, seed, EMPTY_SIG)
          if (seq !== loadSeqRef.current) {
            return
          }
          setCreating(false)
          setNewTopicInput('')
          if (res && 'conflict' in res && res.conflict) {
            setActiveTopic(filename)
            setSavedContent(res.content)
            setSavedSignature(res.signature)
            setConfirmDelete(false)
            toast.info(t('ztc.shared.memory.topicAlreadyExists', 'Topic "{{topic}}" already exists — opened it.', { topic: filename }))
            await onSaved()
            return
          }
          if (res && 'pendingApproval' in res && res.pendingApproval) {
            toast.info(t('pelago.drafts.pendingApprovalPreserved', PENDING_APPROVAL_MSG))
            return
          }
          const nextSig = res && 'signature' in res && res.signature ? res.signature : getDiskBaselineSignature(seed)
          setActiveTopic(filename); setSavedContent(seed); setSavedSignature(nextSig); setConfirmDelete(false)
          toast.success(t('ztc.shared.memory.topicCreated', 'Created topic "{{topic}}"', { topic: filename }))
          await onSaved()
        } catch (error: unknown) {
          toast.error(error instanceof Error ? error.message : t('ztc.shared.memory.topicSaveFailed', 'Could not save this topic'))
        }
      },
      () => setSaving(false)
    )
  }

  const saveContent = async (contentToSave: string, expectedSig: string): Promise<void> => {
    if (!activeTopic || offline) {
      return
    }
    const topicName = activeTopic
    const parts = [targetKey, folder, topicName.toLowerCase()]
    const draftBaseSig = topicDraft.expectedSignature
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const res = await writeTopicWithPreCasFallback(topicName, contentToSave, expectedSig)
          if (res && 'conflict' in res && res.conflict) {
            setSavedContent(res.content)
            setSavedSignature(res.signature)
            topicDraft.handleSaveConflict(res.content, res.signature)
            toast.error(t('pelago.drafts.conflictToast', CONFLICT_TOAST_MSG))
            return
          }
          if (res && 'pendingApproval' in res && res.pendingApproval) {
            toast.info(t('pelago.drafts.pendingApprovalPreserved', PENDING_APPROVAL_MSG))
            return
          }
          const nextSig = res && 'signature' in res && res.signature ? res.signature : getDiskBaselineSignature(contentToSave)
          reconcileScopedDraftAfterSave('topic', parts, contentToSave, contentToSave, [draftBaseSig, expectedSig], nextSig)
          setSavedContent(contentToSave)
          setSavedSignature(nextSig)
          topicDraft.clearOnSaved(contentToSave, nextSig)
          toast.success(t('ztc.shared.memory.topicSaved', 'Saved topic "{{topic}}"', { topic: topicName }))
          await onSaved()
        } catch (error: unknown) {
          toast.error(error instanceof Error ? error.message : t('ztc.shared.memory.topicSaveFailed', 'Could not save this topic'))
        }
      },
      () => setSaving(false)
    )
  }

  const handleReloadConflict = (): void => {
    if (topicDraft.conflict) {
      setSavedContent(topicDraft.conflict.diskText)
      setSavedSignature(topicDraft.conflict.diskSignature)
    }
    topicDraft.acceptDisk()
  }

  const handleOverwriteConflict = (): void => {
    const { text, expectedSignature } = topicDraft.keepMine()
    void saveContent(text, expectedSignature)
  }

  const handleDelete = async (): Promise<void> => {
    if (!activeTopic || offline) {
      return
    }
    const targetName = activeTopic
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const res = await deleteZtcSharedTopic(targetName, target)
          if (res?.pendingApproval) {
            toast.info(t('pelago.drafts.pendingApprovalPreserved', PENDING_APPROVAL_MSG))
            return
          }
          clearScopedDraft('topic', [targetKey, folder, targetName.toLowerCase()])
          setActiveTopic(null); setSavedContent(''); setSavedSignature(EMPTY_SIG); setConfirmDelete(false)
          toast.success(t('ztc.shared.memory.topicDeleted', 'Deleted topic "{{topic}}"', { topic: targetName }))
          await onSaved()
        } catch (error: unknown) {
          toast.error(error instanceof Error ? error.message : t('ztc.shared.memory.topicDeleteFailed', 'Could not delete this topic'))
        }
      },
      () => setSaving(false)
    )
  }

  return {
    activeTopic, creating, setCreating, newTopicInput, setNewTopicInput, confirmDelete, setConfirmDelete,
    loading, saving, topicDraft, openTopic, handleCloseTopic, handleCreateTopic, saveContent,
    handleReloadConflict, handleOverwriteConflict, handleDelete
  }
}
