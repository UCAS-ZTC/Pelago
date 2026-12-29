// Standalone Channel Working Agreement (`groupMeta.purpose`) editor with unified encrypted drafts, pre-CAS fallback & CAS.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { BookOpen, Loader2, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import { PelagoDraftStatusBanner } from '@/components/pelago-drafts/PelagoDraftStatusBanner'
import {
  setPelagoGroupMeta,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  isRemoteHostPreCas,
  isUnrecognizedExpectedSigError,
  markRemoteHostPreCas
} from '@/lib/drafts/cas-compat'
import {
  normalizeLineEndings,
  reconcileScopedDraftAfterSave
} from '@/lib/drafts/encrypted-scoped-drafts'
import { useEncryptedDraft } from '@/lib/drafts/use-encrypted-draft'
import { runWithFinally } from '@/lib/run-with-finally'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import {
  PELAGO_GROUP_PURPOSE_MAX_CHARS,
  type PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'

const trimmedEqual = (a: string, b: string): boolean =>
  normalizeLineEndings(a).trim() === normalizeLineEndings(b).trim()

export function ChannelPurposeEditor({
  group,
  groupMeta,
  groupMetaLoaded = true,
  target,
  offline
}: {
  group: BotGroup
  groupMeta: PelagoGroupMetaRecord | null
  groupMetaLoaded?: boolean
  target: PelagoOrgRpcTarget | null
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const textareaId = useId()
  const serverPurpose = groupMeta?.purpose ?? ''
  // Track the locally persisted value + server baseline seen at save time so any later push supersedes it.
  const [optimistic, setOptimistic] = useState<{ saved: string; serverAtSave: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const containerRef = useRef<HTMLElement>(null)

  const clearStaleOptimistic = (latestServer: string) => {
    setOptimistic((prev) => (prev !== null && latestServer !== prev.serverAtSave ? null : prev))
  }
  useEffect(() => {
    clearStaleOptimistic(serverPurpose)
  }, [serverPurpose])

  const baselinePurpose =
    optimistic !== null && serverPurpose === optimistic.serverAtSave
      ? optimistic.saved
      : serverPurpose
  const baselineSignature = getDiskBaselineSignature(baselinePurpose)
  const scopeParts = useMemo(() => [group.hostId, group.id], [group.hostId, group.id])

  const purposeDraft = useEncryptedDraft({
    kind: 'channel-purpose',
    scopeParts,
    diskText: baselinePurpose,
    diskSignature: baselineSignature,
    loaded: groupMetaLoaded,
    saving,
    entityLabel: group.name,
    isEqualToDisk: trimmedEqual,
    discardContainerRef: containerRef
  })

  const trimmedLen = purposeDraft.text.trim().length
  const overLimit = trimmedLen > PELAGO_GROUP_PURPOSE_MAX_CHARS

  const savePurpose = async (rawSubmitted: string, expectedSig: string): Promise<void> => {
    const trimmed = rawSubmitted.trim()
    if (offline || !target || !groupMetaLoaded || saving || trimmed.length > PELAGO_GROUP_PURPOSE_MAX_CHARS) {
      return
    }
    const serverSnapshot = serverPurpose
    const draftBaseSig = purposeDraft.expectedSignature
    const remoteEnvId = target.kind === 'environment' ? target.environmentId : null
    const shouldSendCas = remoteEnvId === null || !isRemoteHostPreCas('channel-purpose', remoteEnvId)
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          // Send partial update with `purpose` ONLY so `kind`, `customKindLabel`, and `leaderBotId` are never clobbered.
          const callSetMeta = (includeCas: boolean) =>
            setPelagoGroupMeta(
              {
                groupId: group.id,
                purpose: trimmed || null,
                ...(includeCas ? { expectedPurposeSignature: expectedSig } : {})
              },
              target
            )
          let res: Awaited<ReturnType<typeof setPelagoGroupMeta>>
          try {
            res = await callSetMeta(shouldSendCas)
          } catch (err) {
            if (
              shouldSendCas &&
              remoteEnvId !== null &&
              isUnrecognizedExpectedSigError(err, 'expectedPurposeSignature')
            ) {
              markRemoteHostPreCas('channel-purpose', remoteEnvId)
              res = await callSetMeta(false)
            } else {
              throw err
            }
          }
          if (res && 'conflict' in res && res.conflict) {
            const diskPurpose = res.groupMeta?.purpose ?? ''
            const diskSig = res.purposeSignature ?? getDiskBaselineSignature(diskPurpose)
            setOptimistic({ saved: diskPurpose, serverAtSave: serverSnapshot })
            purposeDraft.handleSaveConflict(diskPurpose, diskSig)
            toast.error(
              t(
                'pelago.drafts.conflictToast',
                'This content changed elsewhere. Your draft is safe — compare, load the latest version, or overwrite it.'
              )
            )
            return
          }
          if (res && 'pendingApproval' in res && res.pendingApproval) {
            toast.info(
              t(
                'pelago.drafts.pendingApprovalPreserved',
                'Submitted for approval; your draft has been preserved.'
              )
            )
            return
          }
          const persisted = res.groupMeta?.purpose ?? trimmed
          const nextSig =
            res && 'purposeSignature' in res && res.purposeSignature
              ? res.purposeSignature
              : getDiskBaselineSignature(persisted)
          reconcileScopedDraftAfterSave(
            'channel-purpose',
            scopeParts,
            rawSubmitted,
            persisted,
            [draftBaseSig, expectedSig],
            nextSig,
            trimmedEqual
          )
          setOptimistic({ saved: persisted, serverAtSave: serverSnapshot })
          purposeDraft.clearOnSaved(persisted, nextSig)
          toast.success(t('pelago.warroom.purposeSaved', 'Channel purpose saved.'))
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
        }
      },
      () => setSaving(false)
    )
  }

  const handleReloadConflict = (): void => {
    if (purposeDraft.conflict) {
      setOptimistic({ saved: purposeDraft.conflict.diskText, serverAtSave: serverPurpose })
    }
    purposeDraft.acceptDisk()
  }

  const handleOverwriteConflict = (): void => {
    const { text, expectedSignature } = purposeDraft.keepMine()
    void savePurpose(text, expectedSignature)
  }

  return (
    <section
      ref={containerRef}
      data-pelago-warroom-channel-purpose-section=""
      data-pelago-unsaved-dirty={purposeDraft.dirty ? 'true' : undefined}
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
            {groupMetaLoaded ? (
              <PelagoDraftStatusBanner
                compact
                conflict={purposeDraft.conflict}
                draftText={purposeDraft.text}
                restored={purposeDraft.restored}
                protection={purposeDraft.protection}
                dirty={purposeDraft.dirty}
                saving={saving}
                offline={offline}
                onReloadDisk={handleReloadConflict}
                onOverwriteMine={handleOverwriteConflict}
                onDiscardRestored={purposeDraft.discard}
              />
            ) : null}
            <Label htmlFor={textareaId} className="sr-only">
              {t('pelago.warroom.channelPurposeTitle', 'Channel Working Agreement')}
            </Label>
            <Textarea
              id={textareaId}
              data-pelago-warroom-channel-purpose=""
              rows={6}
              disabled={!target || !groupMetaLoaded || saving}
              value={purposeDraft.text}
              onChange={(event) => purposeDraft.setText(event.target.value)}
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
                {purposeDraft.dirty ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={purposeDraft.discard}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    <span>{t('pelago.warroom.resetShort', 'Reset')}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  data-pelago-warroom-purpose-save=""
                  disabled={!target || !groupMetaLoaded || saving || !purposeDraft.dirty || overLimit}
                  onClick={() => void savePurpose(purposeDraft.text, purposeDraft.expectedSignature)}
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
