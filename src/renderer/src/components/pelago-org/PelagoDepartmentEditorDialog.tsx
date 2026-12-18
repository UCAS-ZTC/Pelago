// Reusable dialog to create a new Pelago Department (or sub-department) with optional head, members & auto channel sync.
import { useState } from 'react'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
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
  DepartmentMemberChipPicker,
  DepartmentOptionsSwitches
} from './PelagoDepartmentFormControls'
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
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent size="form" scrollable busy={saving}>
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
            onSavingChange={setSaving}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function DepartmentCreateForm({
  initialParentDeptId,
  initialMemberIds,
  target,
  bots,
  departments,
  terms,
  saving,
  onSavingChange,
  onClose,
  onSaved
}: {
  initialParentDeptId: string | null
  initialMemberIds: readonly string[]
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  saving: boolean
  onSavingChange: (busy: boolean) => void
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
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
  const [memberIds, setMemberIds] = useState<string[]>(() =>
    initialMemberIds.filter((id) => {
      const bot = bots.find((b) => b.id === id)
      return bot && normalizeBotOrg(bot).role !== 'chief'
    })
  )

  const assignableBots = bots.filter((bot) => normalizeBotOrg(bot).role !== 'chief')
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
          onClose()
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Save failed.'))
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

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-dept-kind">{t('ztc.org.dept.kindLabel', 'Unit Type')}</Label>
          <Select
            value={kind}
            onValueChange={(v) => {
              const next = v as PelagoDepartmentKind
              setKind(next)
              if (next !== 'custom') {
                setKindLabel('')
              }
            }}
          >
            <SelectTrigger id="pelago-dept-kind" className="w-full" size="sm" density="compact">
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

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-dept-parent">{t('ztc.org.dept.parentLabel', 'Reports To')}</Label>
          <Select
            value={parentDeptId ?? NONE_VALUE}
            onValueChange={(v) => setParentDeptId(v === NONE_VALUE ? null : v)}
          >
            <SelectTrigger id="pelago-dept-parent" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>
                {t('ztc.org.dept.topLevel', 'Top-level ({{chief}} / {{owner}})', {
                  chief: terms.chiefLabel,
                  owner: terms.ownerLabel
                })}
              </SelectItem>
              {parentChoices.map((dept) => (
                <SelectItem key={dept.deptId} value={dept.deptId}>
                  {dept.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="pelago-dept-head">
            {t('ztc.org.dept.headLabel', '{{lead}} (Head)', { lead: terms.leadLabel })}
          </Label>
          <Select
            value={headBotId ?? NONE_VALUE}
            onValueChange={(v) => setHeadBotId(v === NONE_VALUE ? null : v)}
          >
            <SelectTrigger id="pelago-dept-head" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>{t('ztc.org.dept.vacantHead', 'Vacant')}</SelectItem>
              {assignableBots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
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
