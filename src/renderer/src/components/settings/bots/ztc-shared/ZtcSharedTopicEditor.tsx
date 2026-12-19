// Inline topic file viewer/creator/editor/deleter for ~/.orca/bots/_shared/memory/<topic>.md.
import React, { useRef, useState } from 'react'
import { FileText, Loader2, Plus, Save, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import {
  deleteZtcSharedTopic,
  readZtcSharedTopic,
  saveZtcSharedTopic,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import { isValidTopicFilename, normalizeTopicFilename } from './ztc-shared-topic-filename'

export { isValidTopicFilename, normalizeTopicFilename }

type ZtcSharedTopicEditorProps = {
  topics: readonly string[]
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onSaved: () => Promise<void>
}

export function ZtcSharedTopicEditor(props: ZtcSharedTopicEditorProps): React.JSX.Element {
  const targetKey =
    props.target?.kind === 'environment' ? `env:${props.target.environmentId}` : 'local'
  return <ZtcSharedTopicEditorInner key={targetKey} {...props} />
}

function ZtcSharedTopicEditorInner({
  topics,
  target,
  offline = false,
  onSaved
}: ZtcSharedTopicEditorProps): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const [activeTopic, setActiveTopic] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [creating, setCreating] = useState(false)
  const [newTopicInput, setNewTopicInput] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const loadSeqRef = useRef(0)

  const dirty = activeTopic !== null && !loading && draft !== savedContent

  const confirmLeaveDirtyTopic = async (): Promise<boolean> => {
    if (!dirty) {
      return true
    }
    return confirmDiscard({
      title: t('ztc.shared.memory.discardTopicTitle', 'Discard unsaved topic edits?'),
      description: t(
        'ztc.shared.memory.discardTopicDesc',
        'You have unsaved edits in memory/{{topic}}. Discard them to continue?',
        { topic: activeTopic ?? '' }
      )
    })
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
          const content = res.content ?? ''
          setDraft(content)
          setSavedContent(content)
        } catch (error: unknown) {
          if (seq !== loadSeqRef.current) {
            return
          }
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.topicLoadFailed', 'Could not load topic file')
          )
          setActiveTopic(null)
          setDraft('')
          setSavedContent('')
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
    if (offline || name === activeTopic) {
      return
    }
    if (!(await confirmLeaveDirtyTopic())) {
      return
    }
    await loadTopicContent(name)
  }

  const handleCloseTopic = async (): Promise<void> => {
    if (saving || !(await confirmLeaveDirtyTopic())) {
      return
    }
    loadSeqRef.current += 1
    setActiveTopic(null)
    setDraft('')
    setSavedContent('')
    setConfirmDelete(false)
  }

  const handleCreateTopic = async (): Promise<void> => {
    if (offline) {
      return
    }
    const filename = normalizeTopicFilename(newTopicInput)
    if (!filename || !isValidTopicFilename(filename)) {
      toast.error(
        t(
          'ztc.shared.memory.topicNameInvalid',
          'Topic name cannot be empty or contain invalid filename characters.'
        )
      )
      return
    }
    const existing = topics.find((item) => item.toLowerCase() === filename.toLowerCase())
    if (existing) {
      if (existing !== activeTopic && !(await confirmLeaveDirtyTopic())) {
        return
      }
      setCreating(false)
      setNewTopicInput('')
      toast.info(
        t('ztc.shared.memory.topicAlreadyExists', 'memory/{{topic}} already exists — opened it.', {
          topic: existing
        })
      )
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
          await saveZtcSharedTopic(filename, seed, target)
          if (seq !== loadSeqRef.current) {
            return
          }
          setCreating(false)
          setNewTopicInput('')
          setActiveTopic(filename)
          setDraft(seed)
          setSavedContent(seed)
          setConfirmDelete(false)
          toast.success(
            t('ztc.shared.memory.topicCreated', 'Created memory/{{topic}}', { topic: filename })
          )
          await onSaved()
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.topicSaveFailed', 'Could not save topic file')
          )
        }
      },
      () => setSaving(false)
    )
  }

  const handleSave = async (): Promise<void> => {
    if (!activeTopic || offline) {
      return
    }
    const contentToSave = draft
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await saveZtcSharedTopic(activeTopic, contentToSave, target)
          setSavedContent(contentToSave)
          toast.success(
            t('ztc.shared.memory.topicSaved', 'Saved memory/{{topic}}', { topic: activeTopic })
          )
          await onSaved()
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.topicSaveFailed', 'Could not save topic file')
          )
        }
      },
      () => setSaving(false)
    )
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
          await deleteZtcSharedTopic(targetName, target)
          setActiveTopic(null)
          setDraft('')
          setSavedContent('')
          setConfirmDelete(false)
          toast.success(
            t('ztc.shared.memory.topicDeleted', 'Deleted memory/{{topic}}', { topic: targetName })
          )
          await onSaved()
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.topicDeleteFailed', 'Could not delete topic file')
          )
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <div data-pelago-unsaved-dirty={dirty ? 'true' : undefined} className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="font-semibold tracking-wider uppercase">
          {t('ztc.shared.memory.topicsLabel', 'Shared topics:')}
        </span>
        {topics.map((topic) => (
          <Button
            key={topic}
            type="button"
            variant={activeTopic === topic ? 'secondary' : 'outline'}
            size="xs"
            className="max-w-full min-w-0"
            disabled={offline || saving}
            onClick={() => void openTopic(topic)}
            title={`memory/${topic}`}
          >
            <FileText className="size-3 shrink-0" />
            <span className="truncate">memory/{topic}</span>
          </Button>
        ))}
        {!creating ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={offline || saving}
            onClick={() => setCreating(true)}
          >
            <Plus className="size-3" />
            {t('ztc.shared.memory.newTopic', 'New topic')}
          </Button>
        ) : (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
            <Input
              density="compact"
              variant="code"
              className="h-6 w-full max-w-52"
              disabled={offline || saving}
              value={newTopicInput}
              onChange={(e) => setNewTopicInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleCreateTopic()
                } else if (e.key === 'Escape') {
                  setCreating(false)
                  setNewTopicInput('')
                }
              }}
              placeholder={t('ztc.shared.memory.newTopicPlaceholder', 'e.g. architecture')}
              aria-label={t('ztc.shared.memory.newTopic', 'New topic')}
            />
            <Button
              type="button"
              size="xs"
              disabled={offline || saving || !newTopicInput.trim()}
              onClick={() => void handleCreateTopic()}
            >
              {saving ? <Loader2 className="size-3 animate-spin" /> : null}
              {t('pelago.common.create', 'Create')}
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={saving}
              aria-label={t('pelago.common.cancel', 'Cancel')}
              onClick={() => {
                setCreating(false)
                setNewTopicInput('')
              }}
            >
              <X className="size-3" />
            </Button>
          </div>
        )}
      </div>
      {activeTopic ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="min-w-0 max-w-full truncate font-mono text-2xs font-medium text-foreground"
              title={`memory/${activeTopic}`}
            >
              memory/{activeTopic}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                disabled={offline || saving || loading || !dirty}
                onClick={() => void handleSave()}
              >
                {saving ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
                {t('ztc.shared.memory.saveTopic', 'Save topic')}
              </Button>
              {confirmDelete ? (
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  disabled={offline || saving || loading}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 className="size-3" />
                  {t('ztc.shared.memory.confirmDeleteTopic', 'Confirm delete')}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={offline || saving || loading}
                  aria-label={t('ztc.shared.memory.deleteTopicAria', 'Delete topic')}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                </Button>
              )}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={saving}
                aria-label={t('ztc.shared.memory.closeTopicAria', 'Close topic editor')}
                onClick={() => void handleCloseTopic()}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
          {loading ? (
            <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {t('ztc.shared.memory.loadingTopic', 'Loading topic…')}
            </div>
          ) : (
            <Textarea
              variant="code"
              rows={6}
              disabled={offline || saving}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              aria-label={`memory/${activeTopic}`}
            />
          )}
        </div>
      ) : null}
    </div>
  )
}
