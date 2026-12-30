// Compact search-and-jump bar & hook for locating employees and departments in large Pelago Org Charts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Building2, Search, User, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import {
  collectAncestorDeptIds,
  type PelagoOrgSearchJumpContextValue,
  type PelagoOrgSearchJumpTarget
} from './pelago-org-panel-state'
import { usePendingPelagoOrgRailNavigation } from './pelago-org-rail-navigation'

export type OrgJumpOption =
  | { kind: 'dept'; id: string; label: string; subtitle: string }
  | { kind: 'bot'; id: string; label: string; subtitle: string; deptId: string | null }

export function usePelagoOrgSearchJumpState({
  bots,
  departments,
  setCollapsedDeptIds
}: {
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | undefined
  setCollapsedDeptIds: React.Dispatch<React.SetStateAction<Set<string>>>
}): {
  searchQuery: string
  setSearchQuery: (next: string) => void
  deptNameById: ReadonlyMap<string, string>
  searchJumpContextValue: PelagoOrgSearchJumpContextValue
  handleSearchJump: (option: OrgJumpOption) => void
} {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedJump, setSelectedJump] = useState<PelagoOrgSearchJumpTarget | null>(null)
  const deptNameById = useMemo(
    () => new Map((departments ?? []).map((dept) => [dept.deptId, dept.name])),
    [departments]
  )
  const searchJumpContextValue = useMemo<PelagoOrgSearchJumpContextValue>(() => {
    const needle = searchQuery.trim().toLowerCase()
    const matchedBotIds = new Set<string>()
    const matchedDeptIds = new Set<string>()
    if (needle) {
      for (const dept of departments ?? []) {
        if (
          dept.name.toLowerCase().includes(needle) ||
          (dept.kindLabel?.toLowerCase().includes(needle) ?? false)
        ) {
          matchedDeptIds.add(dept.deptId)
        }
      }
      for (const bot of bots) {
        const deptName = bot.org?.departmentId ? (deptNameById.get(bot.org.departmentId) ?? '') : ''
        if (
          bot.name.toLowerCase().includes(needle) ||
          (bot.org?.title?.toLowerCase().includes(needle) ?? false) ||
          deptName.toLowerCase().includes(needle)
        ) {
          matchedBotIds.add(bot.id)
        }
      }
    }
    return { selectedJump, matchedBotIds, matchedDeptIds }
  }, [bots, departments, deptNameById, searchQuery, selectedJump])

  const handleSearchJump = useCallback(
    (option: OrgJumpOption) => {
      const targetDeptId = option.kind === 'dept' ? option.id : option.deptId
      const ancestorIds = collectAncestorDeptIds(targetDeptId, departments ?? [])
      if (ancestorIds.length > 0) {
        setCollapsedDeptIds((prev) => {
          let changed = false
          const next = new Set(prev)
          for (const id of ancestorIds) {
            if (next.delete(id)) {
              changed = true
            }
          }
          return changed ? next : prev
        })
      }
      setSelectedJump({ kind: option.kind, id: option.id, nonce: Date.now() })
    },
    [departments, setCollapsedDeptIds]
  )

  const pendingRailNav = usePendingPelagoOrgRailNavigation()
  const appliedJumpNonceRef = useRef<number | null>(null)
  useEffect(() => {
    const jump = pendingRailNav?.jump
    if (!jump || appliedJumpNonceRef.current === pendingRailNav.nonce) {
      return
    }
    appliedJumpNonceRef.current = pendingRailNav.nonce
    if (jump.kind === 'dept') {
      handleSearchJump({ kind: 'dept', id: jump.id, label: jump.id, subtitle: '' })
    } else {
      const bot = bots.find((entry) => entry.id === jump.id)
      handleSearchJump({
        kind: 'bot',
        id: jump.id,
        label: bot?.name ?? jump.id,
        subtitle: '',
        deptId: bot?.org?.departmentId ?? null
      })
    }
  }, [bots, handleSearchJump, pendingRailNav])

  return { searchQuery, setSearchQuery, deptNameById, searchJumpContextValue, handleSearchJump }
}

export function PelagoOrgSearchJumpBar({
  query,
  bots,
  departments,
  deptNameById,
  terms,
  onQueryChange,
  onJump
}: {
  query: string
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  deptNameById: ReadonlyMap<string, string>
  terms: ResolvedPelagoOrgTerminology
  onQueryChange: (next: string) => void
  onJump: (option: OrgJumpOption) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [focused, setFocused] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  const matches = useMemo<OrgJumpOption[]>(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) {
      return []
    }
    const deptMatches: OrgJumpOption[] = departments
      .filter(
        (d) =>
          d.name.toLowerCase().includes(needle) ||
          (d.kindLabel?.toLowerCase().includes(needle) ?? false)
      )
      .map((d) => ({
        kind: 'dept',
        id: d.deptId,
        label: d.name,
        subtitle: terms.departmentLabel
      }))
    const botMatches: OrgJumpOption[] = bots
      .filter((b) => {
        const deptName = b.org?.departmentId ? (deptNameById.get(b.org.departmentId) ?? '') : ''
        return (
          b.name.toLowerCase().includes(needle) ||
          (b.org?.title?.toLowerCase().includes(needle) ?? false) ||
          deptName.toLowerCase().includes(needle)
        )
      })
      .map((b) => ({
        kind: 'bot',
        id: b.id,
        label: b.name,
        subtitle:
          (b.org?.departmentId ? deptNameById.get(b.org.departmentId) : null) ??
          b.org?.title ??
          terms.memberLabel,
        deptId: b.org?.departmentId ?? null
      }))
    return [...deptMatches, ...botMatches].slice(0, 12)
  }, [bots, departments, deptNameById, query, terms.departmentLabel, terms.memberLabel])

  const safeIndex = matches.length > 0 ? Math.min(activeIndex, matches.length - 1) : 0
  const showMenu = focused && query.trim().length > 0

  const selectOption = (option: OrgJumpOption) => {
    onJump(option)
    setFocused(false)
  }

  return (
    <div className="relative flex items-center gap-2">
      <div className="relative min-w-0 flex-1 max-w-sm">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          type="text"
          data-pelago-org-search=""
          value={query}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            window.setTimeout(() => setFocused(false), 120)
          }}
          onChange={(event) => {
            onQueryChange(event.target.value)
            setActiveIndex(0)
            setFocused(true)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              onQueryChange('')
              setFocused(false)
              return
            }
            if (matches.length === 0) {
              return
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActiveIndex((idx) => (idx + 1) % matches.length)
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActiveIndex((idx) => (idx - 1 + matches.length) % matches.length)
            } else if (
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault()
              const chosen = matches[safeIndex]
              if (chosen) {
                selectOption(chosen)
              }
            }
          }}
          aria-label={t('ztc.org.searchJumpAria', 'Jump to employee or department')}
          placeholder={t('ztc.org.searchJumpPlaceholder', 'Jump to employee or {{unit}}…', {
            unit: terms.departmentLabel
          })}
          className="h-8 w-full rounded-lg border border-border bg-card pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-ring/40"
        />
        {query ? (
          <button
            type="button"
            aria-label={t('ztc.org.clearSearchAria', 'Clear search')}
            onClick={() => {
              onQueryChange('')
              setActiveIndex(0)
            }}
            className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" aria-hidden />
          </button>
        ) : null}

        {showMenu ? (
          <div
            role="listbox"
            className="scrollbar-sleek absolute top-full right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md"
          >
            {matches.length === 0 ? (
              <div className="px-2.5 py-2 text-2xs text-muted-foreground">
                {t('ztc.org.searchNoMatches', 'No matching employees or departments')}
              </div>
            ) : (
              matches.map((option, idx) => (
                <button
                  key={`${option.kind}:${option.id}`}
                  type="button"
                  role="option"
                  aria-selected={idx === safeIndex}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    selectOption(option)
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                    idx === safeIndex
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-accent/60'
                  )}
                >
                  {option.kind === 'dept' ? (
                    <Building2 className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : (
                    <User className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate font-medium">{option.label}</span>
                  <span className="max-w-28 shrink-0 truncate text-3xs text-muted-foreground">
                    {option.subtitle}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>
      {query.trim() ? (
        <span className="text-3xs text-muted-foreground tabular-nums">
          {t('ztc.org.searchMatchCount', '{{count}} matches', { count: matches.length })}
        </span>
      ) : null}
    </div>
  )
}
