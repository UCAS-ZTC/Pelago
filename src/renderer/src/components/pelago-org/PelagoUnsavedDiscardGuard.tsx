// Shared unsaved-edit discard confirmation banner, Dialog/Sheet close guards, and dirty-check helpers for Pelago Org editors.
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind,
  PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoBotAuthority, PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import { cleanBotAuthorityOverrides } from './PelagoOrgBotAuthorityList'

const FLOATING_PORTAL_SELECTOR =
  '[data-slot="select-content"], [data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="dialog-content"], [data-radix-popper-content-wrapper]'

export function PelagoUnsavedDiscardBanner({
  onKeepEditing,
  onDiscard
}: {
  onKeepEditing: () => void
  onDiscard: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="alert"
      data-pelago-unsaved-confirm=""
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-foreground"
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
        <span>
          {t('ztc.org.unsaved.prompt', 'You have unsaved changes. Discard them?')}
        </span>
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button type="button" size="xs" variant="ghost" onClick={onKeepEditing}>
          {t('ztc.org.unsaved.keepEditing', 'Keep Editing')}
        </Button>
        <Button type="button" size="xs" variant="destructive" onClick={onDiscard}>
          {t('ztc.org.unsaved.discard', 'Discard')}
        </Button>
      </div>
    </div>
  )
}

export function usePelagoDirtyDialogGuard({
  saving,
  onClose
}: {
  saving: boolean
  onClose: () => void
}) {
  const [dirty, setDirty] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const handleRequestClose = useCallback(() => {
    if (saving) {
      return
    }
    if (dirty) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    onClose()
  }, [dirty, onClose, saving])

  const handleForceClose = useCallback(() => {
    setDirty(false)
    setConfirmDiscard(false)
    onClose()
  }, [onClose])

  const blockDirtyDismiss = useCallback(
    (event: { preventDefault: () => void }) => {
      if (dirty && !saving) {
        event.preventDefault()
        setConfirmDiscard(true)
      }
    },
    [dirty, saving]
  )

  return {
    dirty,
    setDirty,
    confirmDiscard: confirmDiscard && dirty,
    keepEditing: () => setConfirmDiscard(false),
    handleRequestClose,
    handleForceClose,
    blockDirtyDismiss
  }
}

export function usePelagoSheetUnsavedGuard({
  rootRef,
  dirty,
  disabled = false,
  onRequestConfirm
}: {
  rootRef: React.RefObject<HTMLElement | null>
  dirty: boolean
  disabled?: boolean
  onRequestConfirm: () => void
}): void {
  useEffect(() => {
    if (!dirty || disabled) {
      return
    }
    const getSheetEl = (): HTMLElement | null =>
      rootRef.current?.closest<HTMLElement>('[data-slot="sheet-content"]') ?? null

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      if (!getSheetEl() || document.querySelector(FLOATING_PORTAL_SELECTOR)) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      onRequestConfirm()
    }

    const handlePointerDown = (event: PointerEvent) => {
      const sheetEl = getSheetEl()
      const target = event.target instanceof HTMLElement ? event.target : null
      if (!sheetEl || !target) {
        return
      }
      if (sheetEl.contains(target) || target.closest(FLOATING_PORTAL_SELECTOR)) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      onRequestConfirm()
    }

    const handleClick = (event: MouseEvent) => {
      const sheetEl = getSheetEl()
      const target = event.target instanceof HTMLElement ? event.target : null
      if (!sheetEl || !target) {
        return
      }
      const closeBtn = target.closest<HTMLElement>('[data-slot="sheet-close"]')
      if (closeBtn && sheetEl.contains(closeBtn)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        onRequestConfirm()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('click', handleClick, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('click', handleClick, true)
    }
  }, [dirty, disabled, onRequestConfirm, rootRef])
}

export function setsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  const setA = new Set(a)
  return b.every((item) => setA.has(item))
}

export type BotInspectorBaseline = {
  role: PelagoOrgRole
  title: string
  level: string
  departmentId: string | null
  managerBotId: string | null
  authorityJson: string
}

export function buildBotInspectorBaseline(input: {
  role: PelagoOrgRole
  title?: string | null
  level?: string | null
  departmentId: string | null
  managerBotId: string | null
  authority: PelagoBotAuthority
}): BotInspectorBaseline {
  return {
    role: input.role,
    title: (input.title ?? '').trim(),
    level: (input.level ?? '').trim(),
    departmentId: input.role === 'chief' ? null : input.departmentId,
    managerBotId: input.role === 'chief' ? null : input.managerBotId,
    authorityJson: JSON.stringify(cleanBotAuthorityOverrides(input.authority))
  }
}

export function isBotInspectorDirty(
  baseline: BotInspectorBaseline,
  current: Parameters<typeof buildBotInspectorBaseline>[0]
): boolean {
  const next = buildBotInspectorBaseline(current)
  return (
    next.role !== baseline.role ||
    next.title !== baseline.title ||
    next.level !== baseline.level ||
    next.departmentId !== baseline.departmentId ||
    next.managerBotId !== baseline.managerBotId ||
    next.authorityJson !== baseline.authorityJson
  )
}

export type DeptInspectorBaseline = {
  name: string
  kind: PelagoDepartmentKind
  kindLabel: string
  parentDeptId: string | null
  headBotId: string | null
  accentToken: PelagoDepartmentAccent
  autoSyncChannel: boolean
}

export function buildDeptInspectorBaseline(
  dept: Pick<
    PelagoDepartmentRecord,
    'name' | 'kind' | 'kindLabel' | 'parentDeptId' | 'headBotId' | 'accentToken' | 'autoSyncChannel'
  >
): DeptInspectorBaseline {
  return {
    name: dept.name.trim(),
    kind: dept.kind,
    kindLabel: dept.kind === 'custom' ? (dept.kindLabel ?? '').trim() : '',
    parentDeptId: dept.parentDeptId,
    headBotId: dept.headBotId,
    accentToken: dept.accentToken,
    autoSyncChannel: dept.autoSyncChannel
  }
}

export function isDeptInspectorDirty(params: {
  baseline: DeptInspectorBaseline
  name: string
  kind: PelagoDepartmentKind
  kindLabel: string
  parentDeptId: string | null
  headBotId: string | null
  accentToken: PelagoDepartmentAccent
  autoSyncChannel: boolean
  linkedGroupIdDraft: string | null | undefined
  departmentLinkedGroupId: string | null
  charterDraft: string | null
  departmentCharter: string | null
  memberIds: readonly string[]
  liveMemberIds: readonly string[]
}): boolean {
  const cur = buildDeptInspectorBaseline({
    name: params.name,
    kind: params.kind,
    kindLabel: params.kindLabel,
    parentDeptId: params.parentDeptId,
    headBotId: params.headBotId,
    accentToken: params.accentToken,
    autoSyncChannel: params.autoSyncChannel
  })
  return (
    cur.name !== params.baseline.name ||
    cur.kind !== params.baseline.kind ||
    cur.kindLabel !== params.baseline.kindLabel ||
    cur.parentDeptId !== params.baseline.parentDeptId ||
    cur.headBotId !== params.baseline.headBotId ||
    cur.accentToken !== params.baseline.accentToken ||
    cur.autoSyncChannel !== params.baseline.autoSyncChannel ||
    (params.linkedGroupIdDraft !== undefined &&
      params.linkedGroupIdDraft !== params.departmentLinkedGroupId) ||
    (params.charterDraft !== null && params.charterDraft !== (params.departmentCharter ?? '')) ||
    !setsEqual(params.memberIds, params.liveMemberIds)
  )
}
