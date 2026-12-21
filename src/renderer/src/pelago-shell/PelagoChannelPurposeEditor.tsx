// Standalone Channel Working Agreement (`groupMeta.purpose`) editor for non-department War Room channels.
import { useId, useRef, useState } from 'react'
import { BookOpen, Loader2, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import {
  setPelagoGroupMeta,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { BotGroup } from '../../../shared/bots/bot-group'
import {
  PELAGO_GROUP_PURPOSE_MAX_CHARS,
  type PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'

export function ChannelPurposeEditor({
  group,
  groupMeta,
  target,
  offline
}: {
  group: BotGroup
  groupMeta: PelagoGroupMetaRecord | null
  target: PelagoOrgRpcTarget | null
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const textareaId = useId()
  const serverPurpose = groupMeta?.purpose ?? ''
  // Track both the saved value and the server value observed at save time so any later
  // server push (`serverPurpose !== serverAtSave`) immediately supersedes the optimistic cache.
  const [optimistic, setOptimistic] = useState<{ saved: string; serverAtSave: string } | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const draftRef = useRef<string | null>(null)
  draftRef.current = draft

  const baselinePurpose =
    optimistic !== null && serverPurpose === optimistic.serverAtSave
      ? optimistic.saved
      : serverPurpose
  const currentValue = draft ?? baselinePurpose
  const trimmedLen = currentValue.trim().length
  const overLimit = trimmedLen > PELAGO_GROUP_PURPOSE_MAX_CHARS
  const dirty = draft !== null && currentValue.trim() !== baselinePurpose.trim()

  const handleSave = async () => {
    if (offline || !target || saving || overLimit) {
      return
    }
    const rawSubmitted = currentValue
    const trimmed = rawSubmitted.trim()
    const serverSnapshot = serverPurpose
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          // Send partial update with `purpose` ONLY so `kind`, `customKindLabel`, and `leaderBotId` are never clobbered.
          const res = await setPelagoGroupMeta(
            {
              groupId: group.id,
              purpose: trimmed || null
            },
            target
          )
          const persisted = res.groupMeta?.purpose ?? trimmed
          setOptimistic({ saved: persisted, serverAtSave: serverSnapshot })
          if (draftRef.current === rawSubmitted) {
            setDraft(null)
          }
          toast.success(t('pelago.warroom.purposeSaved', 'Channel purpose saved.'))
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Save failed.'))
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <section
      data-pelago-warroom-channel-purpose-section=""
      data-pelago-unsaved-dirty={dirty ? 'true' : undefined}
      className="space-y-2"
    >
      <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <BookOpen className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.warroom.channelPurposeTitle', 'Channel Working Agreement')}
          </span>
        </span>
      </div>
      <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.warroom.channelPurposeDesc',
            'This channel is not bound to a specific department. Record shared goals, rules, or handoff conventions injected into every member here.'
          )}
        </p>
        {offline ? (
          <p className="rounded-md bg-muted/45 px-2.5 py-2 text-2xs text-muted-foreground">
            {t(
              'pelago.warroom.memoryOffline',
              'Host is offline. Reconnect to view or edit department memory.'
            )}
          </p>
        ) : (
          <>
            <Label htmlFor={textareaId} className="sr-only">
              {t('pelago.warroom.channelPurposeTitle', 'Channel Working Agreement')}
            </Label>
            <Textarea
              id={textareaId}
              data-pelago-warroom-channel-purpose=""
              rows={6}
              disabled={!target || saving}
              value={currentValue}
              onChange={(event) => setDraft(event.target.value)}
              className="min-h-[7rem] resize-y"
              placeholder={t(
                'pelago.warroom.channelPurposePlaceholder',
                'e.g. Objective of this squad, deliverable format, review expectations…'
              )}
            />
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn(
                  'text-3xs tabular-nums',
                  overLimit ? 'font-medium text-destructive' : 'text-muted-foreground'
                )}
              >
                {trimmedLen} / {PELAGO_GROUP_PURPOSE_MAX_CHARS}
              </span>
              <div className="flex items-center gap-1.5">
                {dirty ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setDraft(null)}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    <span>{t('pelago.warroom.resetShort', 'Reset')}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  data-pelago-warroom-purpose-save=""
                  disabled={!target || saving || !dirty || overLimit}
                  onClick={() => void handleSave()}
                >
                  {saving ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden />
                  ) : (
                    <Save className="size-3" aria-hidden />
                  )}
                  <span>{t('pelago.warroom.savePurposeShort', 'Save agreement')}</span>
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
