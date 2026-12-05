// Inline topic file viewer/editor for ~/.orca/bots/_shared/memory/<topic>.md.
import React, { useState } from 'react'
import { FileText, Loader2, Save, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  readZtcSharedTopic,
  saveZtcSharedTopic,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'

export function ZtcSharedTopicEditor({
  topics,
  target,
  onSaved
}: {
  topics: readonly string[]
  target?: ZtcSharedRuntimeTarget
  onSaved: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [activeTopic, setActiveTopic] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  if (topics.length === 0) {
    return null
  }

  const openTopic = async (name: string): Promise<void> => {
    setActiveTopic(name)
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          const res = await readZtcSharedTopic(name, target)
          setDraft(res.content ?? '')
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.memory.topicLoadFailed', 'Could not load topic file')
          )
          setActiveTopic(null)
        }
      },
      () => setLoading(false)
    )
  }

  const handleSave = async (): Promise<void> => {
    if (!activeTopic) {
      return
    }
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await saveZtcSharedTopic(activeTopic, draft, target)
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

  return (
    <div className="space-y-2">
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
            onClick={() => void openTopic(topic)}
          >
            <FileText className="size-3" />
            memory/{topic}
          </Button>
        ))}
      </div>
      {activeTopic ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-2xs font-medium text-foreground">
              memory/{activeTopic}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                disabled={saving || loading}
                onClick={() => void handleSave()}
              >
                {saving ? <Loader2 className="size-3 animate-spin" /> : <Save className="size-3" />}
                {t('ztc.shared.memory.saveTopic', 'Save topic')}
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('ztc.shared.memory.closeTopicAria', 'Close topic editor')}
                onClick={() => setActiveTopic(null)}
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
