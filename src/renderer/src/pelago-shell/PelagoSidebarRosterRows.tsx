// Department grouping & rich 2-line / 64px-rail employee roster rows for PelagoCompanySidebar.
import { Crown, Plus } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { deduplicatedBotMeta } from '@/components/pelago-org/pelago-org-display'
import { useWorktreeActivityStatus } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-status'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import { foldBotStatus, type BotRowStatus } from '../../../shared/bots/bot-row-status'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'

export type PelagoRosterGroup = {
  id: string
  label: string | null
  bots: Bot[]
}

const ROLE_ORDER: Record<string, number> = { chief: 0, lead: 1, member: 2 }

function sortBotsInGroup(bots: readonly Bot[]): Bot[] {
  return [...bots].toSorted((a, b) => {
    const ra = ROLE_ORDER[normalizeBotOrg(a).role] ?? 2
    const rb = ROLE_ORDER[normalizeBotOrg(b).role] ?? 2
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name)
  })
}

export function groupPelagoRosterBots(
  bots: readonly Bot[],
  labels: { leadership: string; unassigned: string },
  deptNameById?: ReadonlyMap<string, string>
): PelagoRosterGroup[] {
  if (bots.length === 0 && (!deptNameById || deptNameById.size === 0)) {
    return []
  }
  const chiefs: Bot[] = []
  const byDept = new Map<string, { label: string; bots: Bot[] }>()
  const unassigned: Bot[] = []

  if (deptNameById) {
    for (const [deptId, rawName] of deptNameById.entries()) {
      const trimmed = rawName.trim()
      if (trimmed) {
        byDept.set(`id:${deptId}`, { label: trimmed, bots: [] })
      }
    }
  }

  for (const bot of bots) {
    const org = normalizeBotOrg(bot)
    if (org.role === 'chief') {
      chiefs.push(bot)
      continue
    }
    const mappedDept = org.departmentId ? deptNameById?.get(org.departmentId) : undefined
    const deptLabel = (mappedDept ?? org.department ?? '').trim()
    if (deptLabel) {
      const key = org.departmentId ? `id:${org.departmentId}` : `name:${deptLabel.toLowerCase()}`
      const bucket = byDept.get(key)
      if (bucket) {
        bucket.bots.push(bot)
      } else {
        byDept.set(key, { label: deptLabel, bots: [bot] })
      }
    } else {
      unassigned.push(bot)
    }
  }

  const groups: PelagoRosterGroup[] = []
  if (chiefs.length > 0) {
    groups.push({ id: 'leadership', label: labels.leadership, bots: sortBotsInGroup(chiefs) })
  }
  const sortedDepts = [...byDept.entries()].toSorted((a, b) => a[1].label.localeCompare(b[1].label))
  for (const [key, entry] of sortedDepts) {
    groups.push({ id: `dept:${key}`, label: entry.label, bots: sortBotsInGroup(entry.bots) })
  }
  if (unassigned.length > 0) {
    groups.push({
      id: 'unassigned',
      label: groups.length > 0 ? labels.unassigned : null,
      bots: sortBotsInGroup(unassigned)
    })
  }
  return groups
}

export function useBotLiveStatus(bot: Bot): BotRowStatus {
  const workspaceKey = bot.folderWorkspaceId ? folderWorkspaceKey(bot.folderWorkspaceId) : ''
  const raw = useWorktreeActivityStatus(workspaceKey)
  return foldBotStatus(raw, bot.paused)
}

function buildRoleSubtitle(bot: Bot, terms: ResolvedPelagoOrgTerminology): string {
  const meta = deduplicatedBotMeta(bot, terms)
  const agentLabel = getAgentLabel(bot.agent)
  const roleText = meta.roleBadge || meta.titleLabel || terms.memberLabel
  return roleText === bot.name ? agentLabel : `${roleText} · ${agentLabel}`
}

export function PelagoSidebarRosterGroupHeader({
  groupId,
  label,
  isEmpty = false,
  onAddEmployee
}: {
  groupId: string
  label: string
  isEmpty?: boolean
  onAddEmployee?: (deptId: string, deptName: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const deptId = groupId.startsWith('dept:id:') ? groupId.slice('dept:id:'.length) : null
  const addLabel = t('pelago.dept.newEmployeeTooltip', 'Create employee in {{dept}}', {
    dept: label
  })
  return (
    <div className="flex flex-col gap-0.5">
      <div className="group/dept flex items-center justify-between px-2 pb-0.5 text-3xs font-medium text-sidebar-foreground/70">
        <span className="truncate">{label}</span>
        {!isEmpty && deptId && onAddEmployee ? (
          <button
            type="button"
            aria-label={addLabel}
            title={addLabel}
            onClick={() => onAddEmployee(deptId, label)}
            className="rounded p-0.5 opacity-0 transition-opacity group-hover/dept:opacity-100 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Plus className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>
      {isEmpty && deptId && onAddEmployee ? (
        <button
          type="button"
          data-pelago-empty-dept-add={deptId}
          aria-label={addLabel}
          onClick={() => onAddEmployee(deptId, label)}
          className="mx-0.5 flex items-center gap-1.5 rounded-lg border border-dashed border-sidebar-border/80 px-2 py-1 text-left text-3xs text-sidebar-foreground/70 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Plus className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{t('pelago.dept.emptyAddEmployee', 'Create employee')}</span>
        </button>
      ) : null}
    </div>
  )
}

export function PelagoSidebarBotRow({
  bot,
  terms,
  isActive,
  needsYouCount,
  isUnread,
  onOpen
}: {
  bot: Bot
  terms: ResolvedPelagoOrgTerminology
  isActive: boolean
  needsYouCount: number
  isUnread: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const status = useBotLiveStatus(bot)
  const isChief = normalizeBotOrg(bot).role === 'chief'
  const subtitle = buildRoleSubtitle(bot, terms)

  return (
    <button
      type="button"
      data-pelago-employee-row={bot.id}
      aria-current={isActive ? 'page' : undefined}
      onClick={onOpen}
      className={cn(
        'group flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        isActive
          ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/80'
          : 'text-sidebar-foreground hover:bg-sidebar-accent/60'
      )}
    >
      <span className="relative shrink-0">
        <BotAvatar bot={bot} className="size-7 rounded-lg text-xs" />
        <span
          aria-hidden
          data-pelago-status-dot={status}
          className={cn(
            'absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-[1.5px]',
            isActive ? 'ring-sidebar-accent' : 'ring-sidebar',
            status === 'working' && 'animate-pulse motion-reduce:animate-none'
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 flex-1 truncate text-xs leading-tight font-medium">
            {bot.name}
          </span>
          {isChief ? <Crown className="size-3 shrink-0 text-primary" aria-hidden /> : null}
          {needsYouCount > 0 ? (
            <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 font-mono text-3xs font-semibold text-primary-foreground tabular-nums">
              {needsYouCount}
              <span className="sr-only">
                {` ${t('pelago.sidebar.needsAttentionSr', 'needs attention')}`}
              </span>
            </span>
          ) : isUnread && !isActive ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
          ) : null}
        </span>
        <span
          className={cn(
            'truncate text-3xs leading-tight',
            isActive ? 'text-sidebar-accent-foreground/90' : 'text-sidebar-foreground/75'
          )}
        >
          {subtitle}
        </span>
      </span>
    </button>
  )
}

export function PelagoSidebarRailBotButton({
  bot,
  terms,
  isActive,
  needsYouCount,
  isUnread,
  onOpen
}: {
  bot: Bot
  terms: ResolvedPelagoOrgTerminology
  isActive: boolean
  needsYouCount: number
  isUnread: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const status = useBotLiveStatus(bot)
  const subtitle = buildRoleSubtitle(bot, terms)
  const baseLabel = `${bot.name} · ${subtitle}`
  const ariaLabel =
    needsYouCount > 0
      ? `${baseLabel} · ${needsYouCount} ${t('pelago.sidebar.needsAttentionSr', 'needs attention')}`
      : baseLabel

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-pelago-employee-row={bot.id}
          aria-label={ariaLabel}
          aria-current={isActive ? 'page' : undefined}
          onClick={onOpen}
          className={cn(
            'relative flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
            isActive
              ? 'bg-sidebar-accent shadow-2xs ring-2 ring-primary/70'
              : 'hover:bg-sidebar-accent/70'
          )}
        >
          <BotAvatar bot={bot} className="size-8 rounded-lg text-xs" />
          <span
            aria-hidden
            data-pelago-status-dot={status}
            className={cn(
              'absolute right-0.5 bottom-0.5 size-2 rounded-full ring-[1.5px]',
              isActive ? 'ring-sidebar-accent' : 'ring-sidebar',
              status === 'working' && 'animate-pulse motion-reduce:animate-none'
            )}
          />
          {needsYouCount > 0 ? (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-3xs font-semibold text-primary-foreground tabular-nums"
            >
              {needsYouCount}
            </span>
          ) : isUnread && !isActive ? (
            <span
              aria-hidden
              className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary"
            />
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {baseLabel}
      </TooltipContent>
    </Tooltip>
  )
}
