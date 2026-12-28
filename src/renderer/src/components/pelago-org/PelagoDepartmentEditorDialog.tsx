// Reusable dialog to create a new Pelago Department (or sub-department) with optional head, members & auto channel sync.
import { useEffect, useState } from 'react'
import { Building2, Loader2 } from 'lucide-react'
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
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind,
  PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import { validateDepartmentUpsert } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  PelagoDepartmentCharterField,
  refineBlankDepartmentCharterAsync,
  resolveInitialDepartmentCharter
} from './PelagoDepartmentCharterField'
import {
  DepartmentAccentSwatches,
  DepartmentInspectorSelect,
  DepartmentMemberChipPicker,
  DepartmentOptionsSwitches
} from './PelagoDepartmentFormControls'
import {
  PelagoUnsavedDiscardBanner,
  setsEqual,
  usePelagoDirtyDialogGuard
} from './PelagoUnsavedDiscardGuard'
import { upsertPelagoDepartment, type PelagoOrgRpcTarget } from './pelago-org-client'
import { defaultKindOptions } from './pelago-org-display'

const NONE_VALUE = '__none__'

export function PelagoDepartmentEditorDialog({
  open,
  hostId,
  initialParentDeptId,
  initialMemberIds,
  target,
  bots,
  departments,
  terms,
  onClose,
  onSaved
}: {
  open: boolean
  hostId?: string
  initialParentDeptId?: string | null
  initialMemberIds?: readonly string[]
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  const guard = usePelagoDirtyDialogGuard({ saving, onClose })
  return (
    <Dialog open={open} onOpenChange={(next) => !next && guard.handleRequestClose()}>
      <DialogContent
        size="form"
        scrollable
        busy={saving}
        onEscapeKeyDown={guard.blockDirtyDismiss}
        onPointerDownOutside={guard.blockDirtyDismiss}
        className="@container"
      >
        {open ? (
          <DepartmentCreateForm
            key={`${hostId ?? 'default'}:${initialParentDeptId ?? 'root'}:${(initialMemberIds ?? []).join(',')}`}
            initialParentDeptId={initialParentDeptId ?? null}
            initialMemberIds={initialMemberIds ?? []}
            target={target}
            bots={bots}
            departments={departments}
            terms={terms}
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

function DepartmentCreateForm(props: {
  initialParentDeptId: string | null
  initialMemberIds: readonly string[]
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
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
    initialParentDeptId, initialMemberIds, target, bots, departments, terms, saving,
    confirmDiscard, onDirtyChange, onKeepEditing, onSavingChange, onRequestClose,
    onForceClose, onSaved
  } = props
  const t = useTranslate()
  const parentChoices = departments.filter(
    (dept) =>
      validateDepartmentUpsert(departments, bots, { name: 'tmp', parentDeptId: dept.deptId }).ok
  )
  const safeInitialParent =
    initialParentDeptId && parentChoices.some((d) => d.deptId === initialParentDeptId)
      ? initialParentDeptId
      : null

  const [name, setName] = useState('')
  const [nameInvalid, setNameInvalid] = useState(false)
  const [kind, setKind] = useState<PelagoDepartmentKind>('department')
  const [kindLabel, setKindLabel] = useState('')
  const [parentDeptId, setParentDeptId] = useState<string | null>(safeInitialParent)
  const [headBotId, setHeadBotId] = useState<string | null>(null)
  const [accentToken, setAccentToken] = useState<PelagoDepartmentAccent>('primary')
  const [autoSyncChannel, setAutoSyncChannel] = useState(true)
  const [promoteHeadToLead, setPromoteHeadToLead] = useState(true)
  const [autoCharterWhenBlank, setAutoCharterWhenBlank] = useState(true)
  const [charter, setCharter] = useState('')
  const parentDeptName = parentDeptId
    ? (departments.find((d) => d.deptId === parentDeptId)?.name ?? null)
    : null
  const [initialMembers] = useState<string[]>(() =>
    initialMemberIds.filter((id) => {
      const bot = bots.find((b) => b.id === id)
      return bot && normalizeBotOrg(bot).role !== 'chief'
    })
  )
  const [memberIds, setMemberIds] = useState<string[]>(initialMembers)
  const isDirty =
    name.trim() !== '' ||
    kind !== 'department' ||
    kindLabel.trim() !== '' ||
    parentDeptId !== safeInitialParent ||
    headBotId !== null ||
    accentToken !== 'primary' ||
    !autoSyncChannel ||
    !promoteHeadToLead ||
    !autoCharterWhenBlank ||
    charter.trim() !== '' ||
    !setsEqual(memberIds, initialMembers)

  useEffect(() => {
    onDirtyChange(isDirty)
    return () => onDirtyChange(false)
  }, [isDirty, onDirtyChange])

  const assignableBots = bots.filter((bot) => normalizeBotOrg(bot).role !== 'chief')
  const selectedMemberNames = assignableBots
    .filter((bot) => memberIds.includes(bot.id) || bot.id === headBotId)
    .map((bot) => bot.name)
  const kindOptions = defaultKindOptions(terms, t)

  const toggleMember = (botId: string) => {
    setMemberIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId]
    )
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setNameInvalid(true)
      toast.error(t('ztc.org.dept.nameRequired', 'Enter a department name.'))
      return
    }
    setNameInvalid(false)
    onSavingChange(true)
    const customLabel = kind === 'custom' ? kindLabel.trim() || null : null
    const resolved = resolveInitialDepartmentCharter({
      name: trimmed,
      kind,
      kindLabel: customLabel,
      parentName: parentDeptName,
      userCharter: charter,
      autoCharterWhenBlank
    })
    await runWithFinally(
      async () => {
        try {
          const res = await upsertPelagoDepartment(
            {
              name: trimmed,
              kind,
              kindLabel: customLabel,
              parentDeptId,
              headBotId,
              accentToken,
              autoSyncChannel,
              promoteHeadToLead,
              charter: resolved.charter,
              ...(memberIds.length > 0 ? { memberBotIds: memberIds } : {})
            },
            target
          )
          await onSaved()
          if (resolved.autoDefaultCharter && res.department?.deptId) {
            refineBlankDepartmentCharterAsync({
              deptId: res.department.deptId,
              name: trimmed,
              kind,
              kindLabel: customLabel,
              parentName: parentDeptName,
              memberNames: selectedMemberNames,
              fallbackCharter: resolved.autoDefaultCharter,
              locale: resolved.locale,
              target,
              onUpdated: onSaved
            })
          }
          toast.success(
            res.channelSync?.status === 'created'
              ? t('ztc.org.dept.createdWithChannel', 'Department and linked channel created.')
              : t('ztc.org.dept.created', 'Department created.')
          )
          onForceClose()
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
        }
      },
      () => onSavingChange(false)
    )
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-1.5">
            <Building2 className="size-4 text-primary" />
            <span>
              {safeInitialParent
                ? t('ztc.org.dept.newSubTitle', 'Create Sub-{{unit}}', {
                    unit: terms.departmentLabel
                  })
                : t('ztc.org.dept.newTitle', 'Create {{unit}}', { unit: terms.departmentLabel })}
            </span>
          </span>
        </DialogTitle>
        <DialogDescription>
          {t(
            'ztc.org.dept.newDesc',
            'Group bots into an organizational unit. Members automatically report to the unit head and sync to a shared channel once 2+ bots join.'
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-dept-name">{t('ztc.org.dept.nameLabel', 'Name')}</Label>
          <Input
            id="pelago-dept-name"
            autoFocus
            density="compact"
            maxLength={48}
            aria-invalid={nameInvalid}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (nameInvalid && e.target.value.trim()) {
                setNameInvalid(false)
              }
            }}
            placeholder={t('ztc.org.dept.namePlaceholder', 'e.g. Growth & Media')}
          />
        </div>
        <DepartmentInspectorSelect
          id="pelago-dept-kind"
          label={t('ztc.org.dept.kindLabel', 'Unit Type')}
          size="sm"
          value={kind}
          options={kindOptions}
          onValueChange={(v) => {
            const next = v as PelagoDepartmentKind
            setKind(next)
            if (next !== 'custom') { setKindLabel('') }
          }}
        />
      </div>

      {kind === 'custom' ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-dept-kind-custom">
            {t('ztc.org.dept.customKindLabel', 'Custom Badge Label')}
          </Label>
          <Input
            id="pelago-dept-kind-custom"
            density="compact"
            maxLength={24}
            value={kindLabel}
            onChange={(e) => setKindLabel(e.target.value)}
            placeholder={t('ztc.org.dept.customKindPlaceholder', 'e.g. Lab / Guild / Task Force')}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2">
        <DepartmentInspectorSelect
          id="pelago-dept-parent"
          label={t('ztc.org.dept.parentLabel', 'Reports To')}
          size="sm"
          value={parentDeptId ?? NONE_VALUE}
          options={[
            {
              value: NONE_VALUE,
              label: t('ztc.org.dept.topLevel', 'Top-level ({{chief}} / {{owner}})', {
                chief: terms.chiefLabel,
                owner: terms.ownerLabel
              })
            },
            ...parentChoices.map((dept) => ({ value: dept.deptId, label: dept.name }))
          ]}
          onValueChange={(v) => setParentDeptId(v === NONE_VALUE ? null : v)}
        />
        <DepartmentInspectorSelect
          id="pelago-dept-head"
          label={t('ztc.org.dept.headLabel', '{{lead}} (Head)', { lead: terms.leadLabel })}
          size="sm"
          value={headBotId ?? NONE_VALUE}
          options={[
            { value: NONE_VALUE, label: t('ztc.org.dept.vacantHead', 'Vacant') },
            ...assignableBots.map((bot) => ({ value: bot.id, label: bot.name }))
          ]}
          onValueChange={(v) => setHeadBotId(v === NONE_VALUE ? null : v)}
        />
      </div>

      <DepartmentAccentSwatches value={accentToken} onChange={setAccentToken} />

      {assignableBots.length > 0 ? (
        <DepartmentMemberChipPicker
          bots={assignableBots}
          memberIds={memberIds}
          headBotId={headBotId}
          onToggle={toggleMember}
        />
      ) : null}

      <PelagoDepartmentCharterField
        id="pelago-dept-charter"
        deptName={name}
        kind={kind}
        kindLabel={kindLabel}
        parentName={parentDeptName}
        memberNames={selectedMemberNames}
        value={charter}
        rows={3}
        disabled={saving}
        target={target}
        onChange={setCharter}
      />

      <DepartmentOptionsSwitches
        idPrefix="pelago-dept"
        leadLabel={terms.leadLabel}
        autoSyncChannel={autoSyncChannel}
        onAutoSyncChannelChange={setAutoSyncChannel}
        showPromoteHead={Boolean(headBotId)}
        promoteHeadToLead={promoteHeadToLead}
        onPromoteHeadToLeadChange={setPromoteHeadToLead}
        showAutoCharter={!charter.trim()}
        autoCharterWhenBlank={autoCharterWhenBlank}
        onAutoCharterWhenBlankChange={setAutoCharterWhenBlank}
      />

      {confirmDiscard ? (
        <PelagoUnsavedDiscardBanner onKeepEditing={onKeepEditing} onDiscard={onForceClose} />
      ) : null}

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={saving} onClick={onRequestClose}>
          {t('ztc.cards.cancel', 'Cancel')}
        </Button>
        <Button type="submit" disabled={saving || !name.trim()}>
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{t('ztc.org.dept.createBtn', 'Create')}</span>
        </Button>
      </DialogFooter>
    </form>
  )
}
