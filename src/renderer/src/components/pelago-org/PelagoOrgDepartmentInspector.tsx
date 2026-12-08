// Right-side Sheet Inspector for a selected Pelago Department (Info/Members + Department Memory tab).
import { useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind,
  PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import {
  listSubtreeDepartmentIds,
  validateDepartmentUpsert
} from '../../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  DepartmentAccentSwatches,
  DepartmentInspectorFooter,
  DepartmentInspectorHeader,
  DepartmentMemberChipPicker
} from './PelagoDepartmentFormControls'
import { PelagoDepartmentMemoryTab } from './PelagoDepartmentMemoryTab'
import { PelagoModelPolicyOverrideSection } from './PelagoModelPolicyOverrideSection'
import {
  deletePelagoDepartment,
  syncPelagoDepartmentChannelRpc,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'
import { defaultKindOptions } from './pelago-org-display'

const NONE_VALUE = '__none__'

export function PelagoOrgDepartmentInspector({
  department,
  bots,
  departments,
  terms,
  target,
  onOpenChannel,
  onAddSubDept,
  onChanged,
  onClose
}: {
  department: PelagoDepartmentRecord
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  target: PelagoOrgRpcTarget
  onOpenChannel: (groupId: string) => void
  onAddSubDept: (parentDeptId: string) => void
  onChanged: () => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [name, setName] = useState(department.name)
  const [nameInvalid, setNameInvalid] = useState(false)
  const [kind, setKind] = useState<PelagoDepartmentKind>(department.kind)
  const [kindLabel, setKindLabel] = useState(department.kindLabel ?? '')
  const [parentDeptId, setParentDeptId] = useState<string | null>(department.parentDeptId)
  const [headBotId, setHeadBotId] = useState<string | null>(department.headBotId)
  const [promoteHeadToLead, setPromoteHeadToLead] = useState(true)
  const [accentToken, setAccentToken] = useState<PelagoDepartmentAccent>(department.accentToken)
  const [autoSyncChannel, setAutoSyncChannel] = useState(department.autoSyncChannel)
  const [charter, setCharter] = useState(department.charter ?? '')
  const [memberIds, setMemberIds] = useState<string[]>(() =>
    bots
      .filter(
        (b) =>
          normalizeBotOrg(b).departmentId === department.deptId &&
          normalizeBotOrg(b).role !== 'chief'
      )
      .map((b) => b.id)
  )
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteChannel, setDeleteChannel] = useState(false)

  const blockedParents = new Set([
    department.deptId,
    ...listSubtreeDepartmentIds(departments, department.deptId)
  ])
  const parentChoices = departments.filter(
    (entry) =>
      !blockedParents.has(entry.deptId) &&
      validateDepartmentUpsert(departments, bots, {
        deptId: department.deptId,
        name: name || department.name,
        parentDeptId: entry.deptId
      }).ok
  )
  const canAddSubDept = validateDepartmentUpsert(departments, bots, {
    name: 'tmp',
    parentDeptId: department.deptId
  }).ok
  const assignableBots = bots.filter((bot) => normalizeBotOrg(bot).role !== 'chief')
  const selectedHeadBot = headBotId ? (bots.find((b) => b.id === headBotId) ?? null) : null
  const showPromoteHead =
    selectedHeadBot !== null &&
    normalizeBotOrg(selectedHeadBot).role === 'member' &&
    headBotId !== department.headBotId
  const kindOptions = defaultKindOptions(terms, t)

  const runAction = async (fn: () => Promise<void>, setBusy = setSaving) => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Save failed.'))
        }
      },
      () => setBusy(false)
    )
  }

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setNameInvalid(true)
      toast.error(t('ztc.org.dept.nameRequired', 'Enter a department name.'))
      return
    }
    setNameInvalid(false)
    void runAction(async () => {
      await upsertPelagoDepartment(
        {
          deptId: department.deptId,
          name: name.trim(),
          kind,
          kindLabel: kind === 'custom' ? kindLabel.trim() || null : null,
          parentDeptId,
          headBotId,
          promoteHeadToLead: showPromoteHead ? promoteHeadToLead : false,
          accentToken,
          autoSyncChannel,
          charter: charter.trim() || null,
          memberBotIds: memberIds
        },
        target
      )
      toast.success(t('ztc.org.dept.saved', 'Department updated.'))
      await onChanged()
    })
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <DepartmentInspectorHeader
        department={department}
        accentToken={accentToken}
        terms={terms}
        syncing={syncing}
        canAddSubDept={canAddSubDept}
        onOpenChannel={onOpenChannel}
        onSyncChannel={() =>
          void runAction(async () => {
            const { channelSync } = await syncPelagoDepartmentChannelRpc(department.deptId, target)
            toast.success(
              channelSync.groupId
                ? t('ztc.org.dept.channelSynced', 'Department channel synced.')
                : (channelSync.reason ??
                    t('ztc.org.dept.channelNeedTwo', 'Add 2+ bots to activate channel.'))
            )
            await onChanged()
          }, setSyncing)
        }
        onAddSubDept={() => onAddSubDept(department.deptId)}
      />

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
        <Tabs defaultValue="info">
          <TabsList>
            <TabsTrigger value="info">{t('ztc.org.dept.tabInfo', 'Profile & Members')}</TabsTrigger>
            <TabsTrigger value="memory">
              {t('ztc.org.dept.tabMemory', 'Department Memory')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="info">
            <form onSubmit={handleSave} className="@container flex flex-col gap-3 pt-3">
              <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="pelago-di-name">{t('ztc.org.dept.nameLabel', 'Name')}</Label>
                  <Input
                    id="pelago-di-name"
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
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="pelago-di-kind">{t('ztc.org.dept.kindLabel', 'Unit Type')}</Label>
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
                    <SelectTrigger
                      id="pelago-di-kind"
                      className="w-full"
                      size="xs"
                      density="compact"
                    >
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
                  <Label htmlFor="pelago-di-kind-label">
                    {t('ztc.org.dept.customKindLabel', 'Custom Badge Label')}
                  </Label>
                  <Input
                    id="pelago-di-kind-label"
                    density="compact"
                    maxLength={24}
                    value={kindLabel}
                    onChange={(e) => setKindLabel(e.target.value)}
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="pelago-di-parent">
                    {t('ztc.org.dept.parentLabel', 'Reports To')}
                  </Label>
                  <Select
                    value={parentDeptId ?? NONE_VALUE}
                    onValueChange={(v) => setParentDeptId(v === NONE_VALUE ? null : v)}
                  >
                    <SelectTrigger
                      id="pelago-di-parent"
                      className="w-full"
                      size="xs"
                      density="compact"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE_VALUE}>
                        {t('ztc.org.dept.topLevelShort', 'Top-level')}
                      </SelectItem>
                      {parentChoices.map((d) => (
                        <SelectItem key={d.deptId} value={d.deptId}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="pelago-di-head">{terms.leadLabel}</Label>
                  <Select
                    value={headBotId ?? NONE_VALUE}
                    onValueChange={(v) => setHeadBotId(v === NONE_VALUE ? null : v)}
                  >
                    <SelectTrigger
                      id="pelago-di-head"
                      className="w-full"
                      size="sm"
                      density="compact"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE_VALUE}>
                        {t('ztc.org.dept.vacantHead', 'Vacant')}
                      </SelectItem>
                      {bots.map((bot) => (
                        <SelectItem key={bot.id} value={bot.id}>
                          {bot.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <DepartmentAccentSwatches value={accentToken} onChange={setAccentToken} />

              <DepartmentMemberChipPicker
                bots={assignableBots}
                memberIds={memberIds}
                headBotId={headBotId}
                onToggle={(botId) =>
                  setMemberIds((prev) =>
                    prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId]
                  )
                }
              />

              <div className="flex flex-col gap-1">
                <Label htmlFor="pelago-di-charter">
                  {t('ztc.org.dept.charterLabel', 'Charter / Mission')}
                </Label>
                <Textarea
                  id="pelago-di-charter"
                  rows={3}
                  maxLength={4000}
                  value={charter}
                  onChange={(e) => setCharter(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-muted/15 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="pelago-di-autosync" variant="control">
                    {t('ztc.org.dept.autoSyncChannel', 'Auto-sync linked channel')}
                  </Label>
                  <Switch
                    id="pelago-di-autosync"
                    checked={autoSyncChannel}
                    onCheckedChange={setAutoSyncChannel}
                  />
                </div>
                {showPromoteHead ? (
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="pelago-di-promote" variant="control">
                      {t('ztc.org.dept.promoteHead', 'Promote appointed head to {{lead}}', {
                        lead: terms.leadLabel
                      })}
                    </Label>
                    <Switch
                      id="pelago-di-promote"
                      checked={promoteHeadToLead}
                      onCheckedChange={setPromoteHeadToLead}
                    />
                  </div>
                ) : null}
              </div>

              <DepartmentInspectorFooter
                hasLinkedChannel={Boolean(department.linkedGroupId)}
                confirmDelete={confirmDelete}
                deleteChannel={deleteChannel}
                saving={saving}
                onStartDelete={() => setConfirmDelete(true)}
                onCancelDelete={() => setConfirmDelete(false)}
                onDeleteChannelChange={setDeleteChannel}
                onConfirmDelete={() =>
                  void runAction(async () => {
                    await deletePelagoDepartment(
                      { deptId: department.deptId, deleteLinkedChannel: deleteChannel },
                      target
                    )
                    toast.success(t('ztc.org.dept.deleted', 'Department deleted.'))
                    onClose()
                    await onChanged()
                  })
                }
              />
            </form>
            <div className="mt-3">
              <PelagoModelPolicyOverrideSection
                scope="department"
                deptId={department.deptId}
                initialPolicy={department.modelPolicy}
                target={target}
                disabled={saving}
                onSaved={() => onChanged()}
              />
            </div>
          </TabsContent>

          <TabsContent value="memory">
            <PelagoDepartmentMemoryTab
              deptId={department.deptId}
              deptName={department.name}
              target={target}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
