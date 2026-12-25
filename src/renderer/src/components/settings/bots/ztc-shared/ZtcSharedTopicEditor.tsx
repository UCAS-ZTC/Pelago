// Inline topic file viewer/creator/editor/deleter for ~/.orca/bots/_shared/memory/<topic>.md with encrypted drafts & CAS.
import React, { useRef } from 'react'
import { FileText, Loader2, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useZtcSharedTopicEditor } from './use-ztc-shared-topic-editor'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'
import { isValidTopicFilename, normalizeTopicFilename } from './ztc-shared-topic-filename'
import { ZtcSharedTopicActivePanel } from './ZtcSharedTopicActivePanel'

export { isValidTopicFilename, normalizeTopicFilename }

type ZtcSharedTopicEditorProps = {
  topics: readonly string[]
  folder?: string
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onSaved: () => Promise<void>
}

export function ZtcSharedTopicEditor(props: ZtcSharedTopicEditorProps): React.JSX.Element {
  const targetKey =
    props.target?.kind === 'environment' ? `env:${props.target.environmentId}` : 'local'
  return (
    <ZtcSharedTopicEditorInner
      key={`${targetKey}:${props.folder ?? ''}`}
      targetKey={targetKey}
      {...props}
    />
  )
}

function ZtcSharedTopicEditorInner({
  topics,
  folder = '',
  targetKey,
  target,
  offline = false,
  onSaved
}: ZtcSharedTopicEditorProps & { targetKey: string }): React.JSX.Element {
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement>(null)
  const editor = useZtcSharedTopicEditor({
    topics,
    folder,
    targetKey,
    target,
    offline,
    onSaved,
    containerRef
  })

  return (
    <div
      ref={containerRef}
      data-pelago-unsaved-dirty={editor.topicDraft.dirty ? 'true' : undefined}
      className="space-y-2"
    >
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="font-semibold tracking-wider uppercase">
          {t('ztc.shared.memory.topicsLabel', 'Shared topics:')}
        </span>
        {topics.map((topic) => (
          <Button
            key={topic}
            type="button"
            variant={editor.activeTopic === topic ? 'secondary' : 'outline'}
            size="xs"
            className="max-w-full min-w-0"
            disabled={offline || editor.saving}
            onClick={() => void editor.openTopic(topic)}
            title={`memory/${topic}`}
          >
            <FileText className="size-3 shrink-0" />
            <span className="truncate">memory/{topic}</span>
          </Button>
        ))}
        {!editor.creating ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={offline || editor.saving}
            onClick={() => editor.setCreating(true)}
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
              disabled={offline || editor.saving}
              value={editor.newTopicInput}
              onChange={(e) => editor.setNewTopicInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  return
                }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void editor.handleCreateTopic()
                } else if (e.key === 'Escape') {
                  editor.setCreating(false)
                  editor.setNewTopicInput('')
                }
              }}
              placeholder={t('ztc.shared.memory.newTopicPlaceholder', 'e.g. architecture')}
              aria-label={t('ztc.shared.memory.newTopic', 'New topic')}
            />
            <Button
              type="button"
              size="xs"
              disabled={offline || editor.saving || !editor.newTopicInput.trim()}
              onClick={() => void editor.handleCreateTopic()}
            >
              {editor.saving ? <Loader2 className="size-3 animate-spin" /> : null}
              {t('pelago.common.create', 'Create')}
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={editor.saving}
              aria-label={t('pelago.common.cancel', 'Cancel')}
              onClick={() => {
                editor.setCreating(false)
                editor.setNewTopicInput('')
              }}
            >
              <X className="size-3" />
            </Button>
          </div>
        )}
      </div>
      {editor.activeTopic ? (
        <ZtcSharedTopicActivePanel
          activeTopic={editor.activeTopic}
          text={editor.topicDraft.text}
          dirty={editor.topicDraft.dirty}
          loading={editor.loading}
          saving={editor.saving}
          offline={offline}
          confirmDelete={editor.confirmDelete}
          conflict={editor.topicDraft.conflict}
          restored={editor.topicDraft.restored}
          protection={editor.topicDraft.protection}
          onChange={editor.topicDraft.setText}
          onSave={() =>
            void editor.saveContent(editor.topicDraft.text, editor.topicDraft.expectedSignature)
          }
          onReloadDisk={editor.handleReloadConflict}
          onOverwriteMine={editor.handleOverwriteConflict}
          onDiscardRestored={editor.topicDraft.discard}
          onRequestDelete={() => editor.setConfirmDelete(true)}
          onConfirmDelete={() => void editor.handleDelete()}
          onClose={() => void editor.handleCloseTopic()}
        />
      ) : null}
    </div>
  )
}
