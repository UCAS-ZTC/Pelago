// Modal to configure a Department/Squad channel's type badge, triage leader, purpose, or atomically promote a squad to a formal department.
import { useEffect, useState } from 'react'
import { Building2, Loader2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import type {
  PelagoDepartmentRecord,
  PelagoGroupKind,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  PelagoUnsavedDiscardBanner,
  usePelagoDirtyDialogGuard
} from './PelagoUnsavedDiscardGuard'
import {
  setPelagoGroupMeta,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

const AUTO_LEADER = '__auto__'
const MAX_PURPOSE_CHARS = 500
const MAX_DEPT_NAME_CHARS = 48

export function PelagoChannelMetaDialog({
  group,
  meta,
  linkedDepartment,
  departments,
  bots,
  terms,
  target,
  onClose,
  onSaved
}: {
  group: BotGroup | null
  meta: PelagoGroupMetaRecord | null
  linkedDepartment: PelagoDepartmentRecord | null
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  terms: ResolvedPelagoOrgTerminology
  target: PelagoOrgRpcTarget
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  const guard = usePelagoDirtyDialogGuard({ saving, onClose })
  return (
    <Dialog open={group !== null} onOpenChange={(next) => !next && guard.handleRequestClose()}>
      <DialogContent
        size="form"
        scrollable
        busy={saving}
        onEscapeKeyDown={guard.blockDirtyDismiss}
        onPointerDownOutside={guard.blockDirtyDismiss}
        className="@container"
      >
        {group ? (
          <ChannelMetaForm
            key={`${group.hostId}:${group.id}`}
            group={group}
            meta={meta}
            linkedDepartment={linkedDepartment}
            departments={departments}
            bots={bots}
            terms={terms}
            target={target}
            saving={saving}
            confirmDiscard={guard.confirmDiscard}
            onDirtyChange={guard.setDirty}
            onKeepEditing={guard.keepEditing}
            onSavingChange={setSaving}
            onRequestClose={guard.handleRequestClose}
            onForceClose={guard.handleForceClose}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ChannelMetaForm(props: {
  group: BotGroup
  meta: PelagoGroupMetaRecord | null
  linkedDepartment: PelagoDepartmentRecord | null
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  terms: ResolvedPelagoOrgTerminology
  target: PelagoOrgRpcTarget
  saving: boolean
  confirmDiscard: boolean
  onDirtyChange: (dirty: boolean) => void
  onKeepEditing: () => void
  onSavingChange: (busy: boolean) => void
  onRequestClose: () => void
  onForceClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const {
    group, meta, linkedDepartment, departments, bots, terms, target,
    saving, confirmDiscard, onDirtyChange, onKeepEditing, onSavingChange,
    onRequestClose, onForceClose, onSaved
  } = props
  const t = useTranslate()
  const memberBots = botGroupMemberBots(group, bots)
  const initialKind: PelagoGroupKind = meta?.kind ?? (linkedDepartment ? 'department' : 'squad')
  const initialCustomLabel = meta?.customKindLabel ?? ''
  const initialLeaderBotId =
    meta?.leaderBotId && memberBots.some((b) => b.id === meta.leaderBotId) ? meta.leaderBotId : null
  const initialPurpose = (meta?.purpose ?? '').slice(0, MAX_PURPOSE_CHARS)
  const [kind, setKind] = useState<PelagoGroupKind>(initialKind)
  const [customKindLabel, setCustomKindLabel] = useState(initialCustomLabel)
  const [leaderBotId, setLeaderBotId] = useState<string | null>(initialLeaderBotId)
  const [purpose, setPurpose] = useState(initialPurpose)

  const isDirty =
    kind !== initialKind ||
    customKindLabel !== initialCustomLabel ||
    leaderBotId !== initialLeaderBotId ||
    purpose !== initialPurpose

  useEffect(() => {
    onDirtyChange(isDirty)
    return () => onDirtyChange(false)
  }, [isDirty, onDirtyChange])

  const chiefMember = memberBots.find((b) => normalizeBotOrg(b).role === 'chief') ?? null
  const headCandidate =
    leaderBotId ??
    chiefMember?.id ??
    memberBots.find((b) => normalizeBotOrg(b).role === 'lead')?.id ??
    null
  const preservesManualRoster =
    (chiefMember !== null && headCandidate !== chiefMember.id) ||
    memberBots.some((b) => departments.some((d) => d.headBotId === b.id))

  const kindOptions: { value: PelagoGroupKind; label: string }[] = [
    { value: 'squad', label: terms.squadLabel },
    { value: 'department', label: terms.departmentLabel },
    { value: 'committee', label: t('ztc.org.groupKind.committee', 'Committee') },
    { value: 'custom', label: t('ztc.org.deptKind.custom', 'Custom') }
  ]

  const runAction = async (fn: () => Promise<void>) => {
    onSavingChange(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
        }
      },
      () => onSavingChange(false)
    )
  }

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault()
    void runAction(async () => {
      await setPelagoGroupMeta(
        {
          groupId: group.id,
          kind,
          customKindLabel: kind === 'custom' ? customKindLabel.trim() || null : null,
          leaderBotId,
          purpose: purpose.trim().slice(0, MAX_PURPOSE_CHARS) || null
        },
        target
      )
      await onSaved()
      toast.success(t('ztc.org.channelMeta.saved', 'Channel settings updated.'))
      onForceClose()
    })
  }

  const handlePromoteToDept = () => {
    void runAction(async () => {
      // Single atomic RPC: upsertPelagoDepartment already updates linked pelago_group_meta when autoSyncChannel runs.
      const clampedName = Array.from(group.name.trim())
        .slice(0, MAX_DEPT_NAME_CHARS)
        .join('')
        .trim()
      const existingHeadIds = new Set(departments.map((d) => d.headBotId).filter(Boolean))
      const assignableIds = memberBots
        .filter((b) => normalizeBotOrg(b).role !== 'chief' && !existingHeadIds.has(b.id))
        .map((b) => b.id)
      const safePurpose = purpose.trim().slice(0, MAX_PURPOSE_CHARS) || null
      await upsertPelagoDepartment(
        {
          name: clampedName || group.id,
          kind: 'department',
          linkedGroupId: group.id,
          // Keep existing group roster intact if promoting would otherwise evict Chief or another department's head.
          autoSyncChannel: !preservesManualRoster,
          headBotId: headCandidate,
          promoteHeadToLead:
            headCandidate !== null &&
            normalizeBotOrg(memberBots.find((b) => b.id === headCandidate)).role === 'member',
          charter: safePurpose,
          ...(assignableIds.length > 0 ? { memberBotIds: assignableIds } : {})
        },
        target
      )
      await onSaved()
      toast.success(
        t('ztc.org.channelMeta.promoted', 'Promoted "{{name}}" to a formal {{unit}}.', {
          name: clampedName || group.name,
          unit: terms.departmentLabel
        })
      )
      onForceClose()
    })
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-3">
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-1.5">
            <Users className="size-4 text-primary" />
            <span className="truncate">{group.name}</span>
          </span>
        </DialogTitle>
        <DialogDescription>
          {t(
            'ztc.org.channelMeta.desc',
            'Customize this channel’s badge label, first-responder triage leader, and shared purpose.'
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-cm-kind">
            {t('ztc.org.channelMeta.kindLabel', 'Channel Type')}
          </Label>
          <Select
            value={kind}
            onValueChange={(v) => {
              const next = v as PelagoGroupKind
              setKind(next)
              if (next !== 'custom') {
                setCustomKindLabel('')
              }
            }}
            disabled={saving}
          >
            <SelectTrigger id="pelago-cm-kind" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kindOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-cm-leader">
            {t('ztc.org.channelMeta.leaderLabel', 'Triage {{lead}}', { lead: terms.leadLabel })}
          </Label>
          <Select
            value={leaderBotId ?? AUTO_LEADER}
            onValueChange={(v) => setLeaderBotId(v === AUTO_LEADER ? null : v)}
            disabled={saving}
          >
            <SelectTrigger id="pelago-cm-leader" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO_LEADER}>
                {t('ztc.org.channelMeta.autoLeader', 'Auto ({{unit}} head / {{chief}})', {
                  unit: terms.departmentLabel,
                  chief: terms.chiefLabel
                })}
              </SelectItem>
              {memberBots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {kind === 'custom' ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-cm-custom-label">
            {t('ztc.org.dept.customKindLabel', 'Custom Badge Label')}
          </Label>
          <Input
            id="pelago-cm-custom-label"
            density="compact"
            maxLength={24}
            value={customKindLabel}
            disabled={saving}
            onChange={(e) => setCustomKindLabel(e.target.value)}
            placeholder={t('ztc.org.dept.customKindPlaceholder', 'e.g. Lab / Guild / Task Force')}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <Label htmlFor="pelago-cm-purpose">
          {t('ztc.org.channelMeta.purposeLabel', 'Channel Purpose (optional)')}
        </Label>
        <Textarea
          id="pelago-cm-purpose"
          rows={2}
          maxLength={MAX_PURPOSE_CHARS}
          value={purpose}
          disabled={saving}
          onChange={(e) => setPurpose(e.target.value)}
          placeholder={t(
            'ztc.org.channelMeta.purposePlaceholder',
            'e.g. Cross-functional launch coordination for Q2 release.'
          )}
        />
      </div>

      {!linkedDepartment ? (
        <div className="flex flex-col gap-1.5 rounded-md border border-border/80 bg-muted/20 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-foreground">
                {t('ztc.org.channelMeta.promoteTitle', 'Promote to Formal {{unit}}', {
                  unit: terms.departmentLabel
                })}
              </div>
              <div className="text-3xs text-muted-foreground">
                {t(
                  'ztc.org.channelMeta.promoteDesc',
                  'Adds this {{squad}} to the organisation chart, with its own reporting line and {{unit}} memory.',
                  { squad: terms.squadLabel, unit: terms.departmentLabel }
                )}
              </div>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={saving}
              onClick={handlePromoteToDept}
            >
              <Building2 className="size-3" />
              <span>
                {t('ztc.org.channelMeta.promoteBtn', 'Convert to {{unit}}', {
                  unit: terms.departmentLabel
                })}
              </span>
            </Button>
          </div>
          {preservesManualRoster ? (
            <p className="text-3xs text-muted-foreground">
              {t(
                'ztc.org.channelMeta.preserveRosterNote',
                'Existing cross-{{unit}} leads or {{chief}} stay in this channel; auto-sync will start off so no one is removed.',
                { unit: terms.departmentLabel, chief: terms.chiefLabel }
              )}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-3xs text-muted-foreground">
          {t('ztc.org.channelMeta.linkedDeptNote', 'Linked to {{unit}}: {{name}}.', {
            unit: terms.departmentLabel,
            name: linkedDepartment.name
          })}
        </p>
      )}

      {confirmDiscard ? (
        <PelagoUnsavedDiscardBanner onKeepEditing={onKeepEditing} onDiscard={onForceClose} />
      ) : null}

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={saving} onClick={onRequestClose}>
          {t('ztc.cards.cancel', 'Cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{t('ztc.org.edit.save', 'Save')}</span>
        </Button>
      </DialogFooter>
    </form>
  )
}
