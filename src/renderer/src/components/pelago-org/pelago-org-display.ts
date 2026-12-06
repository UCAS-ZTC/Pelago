// Reactive org terminology store, role/department display labels, accent token classes, and label deduplication.
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind,
  PelagoDepartmentRecord,
  PelagoGroupKind,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import {
  deduplicateOrgLabels,
  normalizeOrgTerminology,
  resolvePelagoOrgTerminology,
  type PelagoOrgTerminology,
  type ResolvedPelagoOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg, type OrgBotLike } from '../../../../shared/ztc-bots/pelago-org-tree'

const terminologyByHost = new Map<string, PelagoOrgTerminology>()
const listeners = new Set<() => void>()
const DEFAULT_HOST_KEY = '__default__'

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function publishPelagoOrgTerminology(
  hostKey: string | null | undefined,
  raw: PelagoOrgTerminology | null | undefined
): void {
  const key = hostKey?.trim() || DEFAULT_HOST_KEY
  const normalized = normalizeOrgTerminology(raw)
  const prev = terminologyByHost.get(key)
  if (prev && JSON.stringify(prev) === JSON.stringify(normalized)) {
    return
  }
  terminologyByHost.set(key, normalized)
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRawPelagoOrgTerminology(
  hostKey?: string | null
): PelagoOrgTerminology | undefined {
  const trimmedKey = hostKey?.trim() || null
  return useSyncExternalStore(
    subscribe,
    () =>
      trimmedKey ? terminologyByHost.get(trimmedKey) : terminologyByHost.get(DEFAULT_HOST_KEY),
    () => undefined
  )
}

export function usePelagoOrgTerminology(
  explicit?: PelagoOrgTerminology | null,
  hostKey?: string | null
): ResolvedPelagoOrgTerminology {
  const { i18n } = useTranslation()
  const cached = useRawPelagoOrgTerminology(hostKey)
  return resolvePelagoOrgTerminology(explicit ?? cached, i18n.resolvedLanguage ?? i18n.language)
}

export function roleDisplayLabel(role: PelagoOrgRole, terms: ResolvedPelagoOrgTerminology): string {
  if (role === 'chief') {
    return terms.chiefLabel
  }
  if (role === 'lead') {
    return terms.leadLabel
  }
  return terms.memberLabel
}

/** Returns deduplicated secondary badges/subtitle so `幕僚长 [幕僚长] 幕僚长` never occurs. */
export function deduplicatedBotMeta(
  bot: Pick<OrgBotLike, 'name' | 'org'>,
  terms: ResolvedPelagoOrgTerminology,
  options?: { departmentName?: string | null; includeRole?: boolean }
): {
  roleBadge: string | null
  titleLabel: string | null
  levelLabel: string | null
  subtitle: string
} {
  const org = normalizeBotOrg(bot)
  const rawRole = roleDisplayLabel(org.role, terms)
  const deptName = options?.departmentName ?? org.department
  const roleMatchesName = rawRole.trim().toLowerCase() === bot.name.trim().toLowerCase()
  const roleBadge = options?.includeRole !== false && !roleMatchesName ? rawRole : null
  const [titleLabel = null] = deduplicateOrgLabels([org.title], [bot.name, rawRole])
  const [levelLabel = null] = deduplicateOrgLabels([org.level], [bot.name, rawRole, titleLabel])
  const subtitleParts = deduplicateOrgLabels([titleLabel, levelLabel, deptName], [bot.name])
  return {
    roleBadge,
    titleLabel,
    levelLabel,
    subtitle: subtitleParts.join(' · ')
  }
}

export function departmentKindDisplayLabel(
  dept: Pick<PelagoDepartmentRecord, 'kind' | 'kindLabel'>,
  terms: ResolvedPelagoOrgTerminology,
  t: (key: string, fallback: string) => string
): string {
  if (dept.kindLabel?.trim()) {
    return dept.kindLabel.trim()
  }
  switch (dept.kind) {
    case 'office':
      return t('ztc.org.deptKind.office', 'Executive Office')
    case 'division':
      return t('ztc.org.deptKind.division', 'Division')
    case 'squad':
      return terms.squadLabel
    case 'department':
    case 'custom':
      return terms.departmentLabel
  }
}

export function groupKindDisplayLabel(
  meta: Pick<PelagoGroupMetaRecord, 'kind' | 'customKindLabel'> | null | undefined,
  terms: ResolvedPelagoOrgTerminology,
  t: (key: string, fallback: string) => string
): string {
  if (meta?.customKindLabel?.trim()) {
    return meta.customKindLabel.trim()
  }
  const kind: PelagoGroupKind = meta?.kind ?? 'squad'
  switch (kind) {
    case 'department':
      return terms.departmentLabel
    case 'committee':
      return t('ztc.org.groupKind.committee', 'Committee')
    case 'squad':
    case 'custom':
      return terms.squadLabel
  }
}

export function departmentAccentBarClass(token: PelagoDepartmentAccent): string {
  switch (token) {
    case 'chart-1':
      return 'bg-ztc-chart-1'
    case 'chart-2':
      return 'bg-ztc-chart-2'
    case 'chart-3':
      return 'bg-ztc-chart-3'
    case 'chart-4':
      return 'bg-ztc-chart-4'
    case 'chart-5':
      return 'bg-ztc-chart-5'
    case 'muted':
      return 'bg-muted-foreground/50'
    case 'primary':
      return 'bg-primary'
  }
}

export function defaultKindOptions(
  terms: ResolvedPelagoOrgTerminology,
  t: (key: string, fallback: string) => string
): { value: PelagoDepartmentKind; label: string }[] {
  return [
    { value: 'division', label: t('ztc.org.deptKind.division', 'Division') },
    { value: 'department', label: terms.departmentLabel },
    { value: 'squad', label: terms.squadLabel },
    { value: 'office', label: t('ztc.org.deptKind.office', 'Executive Office') },
    { value: 'custom', label: t('ztc.org.deptKind.custom', 'Custom') }
  ]
}
