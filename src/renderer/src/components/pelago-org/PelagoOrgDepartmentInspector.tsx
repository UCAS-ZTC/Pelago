// Right-side Sheet Inspector for a selected Pelago Department (Info/Members + Department Memory tab).
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentAccent, PelagoDepartmentKind, PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { listSubtreeDepartmentIds, validateDepartmentUpsert } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { PelagoDepartmentChannelLinkField } from './PelagoDepartmentChannelLinkField'
import { PelagoDepartmentCharterField } from './PelagoDepartmentCharterField'
import { DepartmentAccentSwatches, DepartmentInspectorFooter, DepartmentInspectorHeader, DepartmentInspectorSelect, DepartmentMemberChipPicker, DepartmentOptionsSwitches } from './PelagoDepartmentFormControls'
import { clearScopedDraft } from '@/lib/drafts/encrypted-scoped-drafts'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { PelagoDepartmentMemoryTab } from './PelagoDepartmentMemoryTab'
import { PelagoModelPolicyOverrideSection } from './PelagoModelPolicyOverrideSection'
import { buildDeptInspectorBaseline, isDeptInspectorDirty, PelagoUnsavedDiscardBanner, usePelagoSheetUnsavedGuard } from './PelagoUnsavedDiscardGuard'
import { deletePelagoDepartment, syncPelagoDepartmentChannelRpc, upsertPelagoDepartment, type PelagoOrgRpcTarget } from './pelago-org-client'
import { defaultKindOptions } from './pelago-org-display'
import { emptyDepartmentMemberEdits, liveDepartmentMemberIds, resolveDepartmentMemberIds, toggleDepartmentMemberEdit, type DepartmentMemberEditDelta } from './pelago-department-member-edits'

const NONE_VALUE = '__none__'

export type DeptInspectorDirtyGuardHandle = { isDirty: () => boolean; isBusy: () => boolean; requestConfirm: () => void }

type PendingDeptAction = { kind: 'close' } | { kind: 'tab'; tab: 'info' | 'memory' } | { kind: 'addSubDept' } | { kind: 'addEmployee' }

export function PelagoOrgDepartmentInspector({
  department, bots, departments, terms, target, dirtyGuardRef,
  onOpenChannel, onAddSubDept, onAddEmployee, onChanged, onClose
}: {
  department: PelagoDepartmentRecord
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  target: PelagoOrgRpcTarget
  dirtyGuardRef?: React.MutableRefObject<DeptInspectorDirtyGuardHandle | null>
  onOpenChannel: (groupId: string) => void
  onAddSubDept: (parentDeptId: string) => void
  onAddEmployee?: () => void
  onChanged: () => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [baseline, setBaseline] = useState(() => buildDeptInspectorBaseline(department))
  const [name, setName] = useState(department.name)
  const [nameInvalid, setNameInvalid] = useState(false)
  const [kind, setKind] = useState<PelagoDepartmentKind>(department.kind)
  const [kindLabel, setKindLabel] = useState(department.kindLabel ?? '')
  const [parentDeptId, setParentDeptId] = useState<string | null>(department.parentDeptId)
  const [headBotId, setHeadBotId] = useState<string | null>(department.headBotId)
  const [promoteHeadToLead, setPromoteHeadToLead] = useState(true)
  const [accentToken, setAccentToken] = useState<PelagoDepartmentAccent>(department.accentToken)
  const [linkedGroupIdDraft, setLinkedGroupIdDraft] = useState<string | null | undefined>(undefined)
  const linkedGroupId =
    linkedGroupIdDraft !== undefined ? linkedGroupIdDraft : department.linkedGroupId
  const [autoSyncChannel, setAutoSyncChannel] = useState(department.autoSyncChannel)
  const [charterDraft, setCharterDraft] = useState<string | null>(null)
  const charter = charterDraft ?? department.charter ?? ''
  const setCharter = (next: string) => setCharterDraft(next)
  const [memberEdits, setMemberEdits] = useState<DepartmentMemberEditDelta>(() =>
    emptyDepartmentMemberEdits(department.deptId)
  )
  const liveMemberIds = liveDepartmentMemberIds(bots, department.deptId)
  const [activeTab, setActiveTab] = useState<'info' | 'memory'>('info')
  const [memoryDirty, setMemoryDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteChannel, setDeleteChannel] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingDeptAction | null>(null)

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
  const effectiveHeadBotId =
    headBotId && assignableBots.some((bot) => bot.id === headBotId) ? headBotId : null
  const memberIds = resolveDepartmentMemberIds(liveMemberIds, assignableBots, memberEdits, department.deptId)
  const selectedHeadBot = effectiveHeadBotId ? (assignableBots.find((b) => b.id === effectiveHeadBotId) ?? null) : null
  const showPromoteHead =
    selectedHeadBot !== null &&
    normalizeBotOrg(selectedHeadBot).role === 'member' &&
    effectiveHeadBotId !== department.headBotId
  const kindOptions = defaultKindOptions(terms, t)
  const isDirty = isDeptInspectorDirty({
    baseline, name, kind, kindLabel, parentDeptId, headBotId: effectiveHeadBotId,
    accentToken, autoSyncChannel, linkedGroupIdDraft, departmentLinkedGroupId: department.linkedGroupId,
    charterDraft, departmentCharter: department.charter, memberIds, liveMemberIds
  })
  const anyDirty = isDirty || memoryDirty
  const requestConfirmDiscard = useCallback(() => setPendingAction({ kind: 'close' }), [])
  usePelagoSheetUnsavedGuard({
    rootRef, dirty: anyDirty, disabled: saving || syncing, onRequestConfirm: requestConfirmDiscard
  })
  useEffect(() => {
    if (!dirtyGuardRef) {
      return
    }
    dirtyGuardRef.current = {
      isDirty: () => anyDirty,
      isBusy: () => saving || syncing,
      requestConfirm: requestConfirmDiscard
    }
    return () => {
      dirtyGuardRef.current = null
    }
  }, [anyDirty, dirtyGuardRef, requestConfirmDiscard, saving, syncing])

  const resetProfileDraft = () => {
    setName(baseline.name); setNameInvalid(false); setKind(baseline.kind)
    setKindLabel(baseline.kindLabel); setParentDeptId(baseline.parentDeptId)
    setHeadBotId(baseline.headBotId); setAccentToken(baseline.accentToken)
    setAutoSyncChannel(baseline.autoSyncChannel); setLinkedGroupIdDraft(undefined)
    setCharterDraft(null); setMemberEdits(emptyDepartmentMemberEdits(department.deptId))
  }

  const handleTabChange = (next: string) => {
    const nextTab = next === 'memory' ? 'memory' : 'info'
    if (nextTab === activeTab || saving || syncing) {
      return
    }
    if ((activeTab === 'info' && isDirty) || (activeTab === 'memory' && memoryDirty)) {
      setPendingAction({ kind: 'tab', tab: nextTab })
      return
    }
    setPendingAction(null)
    setActiveTab(nextTab)
  }

  const guardHeaderAction = (
    action: { kind: 'addSubDept' } | { kind: 'addEmployee' },
    run: () => void
  ) => {
    if (saving || syncing) {
      return
    }
    if (anyDirty) {
      setPendingAction(action)
      return
    }
    run()
  }

  const handleConfirmPending = () => {
    const action = pendingAction
    setPendingAction(null)
    const shouldClearMemoryDraft =
      memoryDirty && (!action || action.kind !== 'tab' || action.tab === 'info')
    if (shouldClearMemoryDraft) {
      clearScopedDraft('dept-memory', [getRuntimeTargetHostId(target), department.deptId])
      setMemoryDirty(false)
    }
    if (!action || action.kind === 'close') {
      onClose()
      return
    }
    if (action.kind === 'tab') {
      if (action.tab === 'memory') {
        resetProfileDraft()
      }
      setActiveTab(action.tab)
      return
    }
    if (action.kind === 'addSubDept') {
      onAddSubDept(department.deptId)
      return
    }
    onAddEmployee?.()
  }

  const handleChannelLinkChange = (nextGroupId: string | null) => {
    setLinkedGroupIdDraft(nextGroupId)
    if (nextGroupId === null) { setAutoSyncChannel(false) }
  }

  const runAction = async (fn: () => Promise<void>, setBusy = setSaving) => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
        } catch (err) {
          toast.error(err instanceof Error ? err.message : t('ztc.org.saveFailed', 'Could not save the settings.'))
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
          deptId: department.deptId, name: name.trim(), kind,
          kindLabel: kind === 'custom' ? kindLabel.trim() || null : null,
          parentDeptId, headBotId: effectiveHeadBotId,
          promoteHeadToLead: showPromoteHead ? promoteHeadToLead : false,
          accentToken, autoSyncChannel, charter: charter.trim() || null, memberBotIds: memberIds,
          ...(linkedGroupId !== department.linkedGroupId ? { linkedGroupId } : {})
        },
        target
      )
      setBaseline(
        buildDeptInspectorBaseline({
          name, kind, kindLabel, parentDeptId, headBotId: effectiveHeadBotId, accentToken, autoSyncChannel
        })
      )
      setPendingAction(null)
      toast.success(t('ztc.org.dept.saved', 'Department updated.'))
      await onChanged()
      setMemberEdits(emptyDepartmentMemberEdits(department.deptId))
      setCharterDraft(null)
      setLinkedGroupIdDraft(undefined)
    })
  }

  const handleSyncChannel = () =>
    void runAction(async () => {
      const { channelSync } = await syncPelagoDepartmentChannelRpc(department.deptId, target)
      toast.success(
        channelSync.groupId
          ? t('ztc.org.dept.channelSynced', 'Department channel synced.')
          : (channelSync.reason ??
              t('ztc.org.dept.channelNeedTwo', 'Add 2+ bots to activate channel.'))
      )
      await onChanged()
      setLinkedGroupIdDraft(undefined)
    }, setSyncing)

  const handleConfirmDelete = () =>
    void runAction(async () => {
      const res = await deletePelagoDepartment(
        { deptId: department.deptId, deleteLinkedChannel: deleteChannel },
        target
      )
      if (!('pendingApproval' in res && res.pendingApproval)) {
        clearScopedDraft('dept-memory', [getRuntimeTargetHostId(target), department.deptId])
      }
      toast.success(t('ztc.org.dept.deleted', 'Department deleted.'))
      onClose()
      await onChanged()
    })

  const guardedAddEmployee = onAddEmployee
    ? () => guardHeaderAction({ kind: 'addEmployee' }, onAddEmployee)
    : undefined

  return (
    <div ref={rootRef} className="flex h-full flex-col overflow-hidden">
      <DepartmentInspectorHeader
        department={department} accentToken={accentToken} terms={terms} syncing={syncing}
        canAddSubDept={canAddSubDept} onOpenChannel={onOpenChannel} onSyncChannel={handleSyncChannel}
        onAddSubDept={() => guardHeaderAction({ kind: 'addSubDept' }, () => onAddSubDept(department.deptId))}
        onAddEmployee={guardedAddEmployee}
      />
      {pendingAction && anyDirty ? (
        <div className="shrink-0 px-4 pt-3">
          <PelagoUnsavedDiscardBanner
            onKeepEditing={() => setPendingAction(null)}
            onDiscard={handleConfirmPending}
          />
        </div>
      ) : null}

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsList>
            <TabsTrigger value="info">{t('ztc.org.dept.tabInfo', 'Profile & Members')}</TabsTrigger>
            <TabsTrigger value="memory">{t('ztc.org.dept.tabMemory', 'Department Memory')}</TabsTrigger>
          </TabsList>

          <TabsContent value="info">
            <form onSubmit={handleSave} className="@container flex flex-col gap-3 pt-3">
              <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="pelago-di-name">{t('ztc.org.dept.nameLabel', 'Name')}</Label>
                  <Input
                    id="pelago-di-name" density="compact" maxLength={48}
                    aria-invalid={nameInvalid} value={name}
                    onChange={(e) => {
                      setName(e.target.value)
                      if (nameInvalid && e.target.value.trim()) { setNameInvalid(false) }
                    }}
                  />
                </div>
                <DepartmentInspectorSelect
                  id="pelago-di-kind" label={t('ztc.org.dept.kindLabel', 'Unit Type')}
                  value={kind} options={kindOptions}
                  onValueChange={(v) => {
                    const next = v as PelagoDepartmentKind
                    setKind(next)
                    if (next !== 'custom') { setKindLabel('') }
                  }}
                />
              </div>

              {kind === 'custom' ? (
                <div className="flex flex-col gap-1">
                  <Label htmlFor="pelago-di-kind-label">
                    {t('ztc.org.dept.customKindLabel', 'Custom Badge Label')}
                  </Label>
                  <Input
                    id="pelago-di-kind-label" density="compact" maxLength={24}
                    value={kindLabel} onChange={(e) => setKindLabel(e.target.value)}
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
                <DepartmentInspectorSelect
                  id="pelago-di-parent" label={t('ztc.org.dept.parentLabel', 'Reports To')}
                  value={parentDeptId ?? NONE_VALUE}
                  options={[
                    { value: NONE_VALUE, label: t('ztc.org.dept.topLevelShort', 'Top-level') },
                    ...parentChoices.map((d) => ({ value: d.deptId, label: d.name }))
                  ]}
                  onValueChange={(v) => setParentDeptId(v === NONE_VALUE ? null : v)}
                />
                <DepartmentInspectorSelect
                  id="pelago-di-head" label={terms.leadLabel} size="sm"
                  value={effectiveHeadBotId ?? NONE_VALUE}
                  options={[
                    { value: NONE_VALUE, label: t('ztc.org.dept.vacantHead', 'Vacant') },
                    ...assignableBots.map((bot) => ({ value: bot.id, label: bot.name }))
                  ]}
                  onValueChange={(v) => setHeadBotId(v === NONE_VALUE ? null : v)}
                />
              </div>

              <DepartmentAccentSwatches value={accentToken} onChange={setAccentToken} />

              <DepartmentMemberChipPicker
                bots={assignableBots} memberIds={memberIds} headBotId={effectiveHeadBotId}
                onAddEmployee={guardedAddEmployee}
                onToggle={(botId) =>
                  setMemberEdits((prev) =>
                    toggleDepartmentMemberEdit(prev, department.deptId, botId, liveMemberIds, memberIds)
                  )
                }
              />

              <PelagoDepartmentCharterField
                id="pelago-di-charter" deptName={name} kind={kind} kindLabel={kindLabel}
                parentName={parentDeptId ? (departments.find((d) => d.deptId === parentDeptId)?.name ?? null) : null}
                memberNames={assignableBots.filter((b) => memberIds.includes(b.id) || b.id === effectiveHeadBotId).map((b) => b.name)}
                value={charter} rows={4} disabled={saving} target={target} onChange={setCharter}
              />

              <PelagoDepartmentChannelLinkField
                departmentId={department.deptId} departments={departments} target={target}
                linkedGroupId={linkedGroupId} initialLinkedGroupId={department.linkedGroupId}
                disabled={saving} onChange={handleChannelLinkChange}
              />

              <DepartmentOptionsSwitches
                idPrefix="pelago-di" leadLabel={terms.leadLabel}
                autoSyncChannel={autoSyncChannel} onAutoSyncChannelChange={setAutoSyncChannel}
                showPromoteHead={showPromoteHead} promoteHeadToLead={promoteHeadToLead}
                onPromoteHeadToLeadChange={setPromoteHeadToLead}
              />

              <DepartmentInspectorFooter
                hasLinkedChannel={Boolean(department.linkedGroupId)}
                confirmDelete={confirmDelete} deleteChannel={deleteChannel} saving={saving}
                onStartDelete={() => setConfirmDelete(true)}
                onCancelDelete={() => setConfirmDelete(false)}
                onDeleteChannelChange={setDeleteChannel}
                onConfirmDelete={handleConfirmDelete}
              />
            </form>
            <div className="mt-3">
              <PelagoModelPolicyOverrideSection
                scope="department" deptId={department.deptId}
                initialPolicy={department.modelPolicy} target={target}
                disabled={saving} onSaved={() => onChanged()}
              />
            </div>
          </TabsContent>

          <TabsContent value="memory">
            <PelagoDepartmentMemoryTab
              deptId={department.deptId} deptName={department.name}
              target={target} onDirtyChange={setMemoryDirty}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
