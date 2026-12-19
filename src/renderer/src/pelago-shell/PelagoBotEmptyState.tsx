// Editorial empty-state greeting for an AI Employee's Desk in Pelago Company Desk mode (zero fake data).
import { useMemo } from 'react'
import { BookOpen, ClipboardList, LayoutGrid, ListChecks, Users } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useBotDescription } from '@/components/bots/bot-chat-persona'
import { useBotForChatTab } from '@/components/bots/bot-workspace'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { appendToNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '@/components/native-chat/drafts/native-chat-draft-views'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import {
  deduplicatedBotMeta,
  usePelagoOrgTerminology
} from '@/components/pelago-org/pelago-org-display'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import { cn } from '@/lib/class-names'
import { useScrollEdgeFades } from '@/lib/list-interaction/use-scroll-edge-fades'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import { botMentionToken } from '../../../shared/bots/bot-mention-context'
import { listDirectReports, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { usePelagoHostDepartments } from './pelago-topbar-context'

export function usePelagoDeskEmptyTarget(
  tabId: string,
  worktreeId: string | null,
  explicitSessionId?: string
) {
  const tabMeta = useAppStore(
    useShallow((state) => {
      if (!worktreeId) {
        return { entityId: null, isStructured: false, hostId: undefined }
      }
      const tab = state.unifiedTabsByWorktree[worktreeId]?.find((entry) => entry.id === tabId)
      return {
        entityId: tab?.entityId ?? null,
        isStructured: tab?.contentType === 'agent-session',
        hostId: tab?.executionHostId
      }
    })
  )
  const bot = useBotForChatTab(worktreeId, tabMeta.hostId)
  const resolvedSessionId =
    explicitSessionId ?? (tabMeta.isStructured && tabMeta.entityId ? tabMeta.entityId : null)
  const draftScopeKey = resolvedSessionId
    ? structuredAgentSessionDraftScopeKey(resolvedSessionId)
    : null
  return { bot, draftScopeKey, tabHostId: tabMeta.hostId }
}

type StarterCard = {
  id: string
  icon: React.ReactNode
  title: string
  description: string
  prompt: string
}

export function PelagoBotEmptyState({
  bot,
  tabId,
  draftScopeKey,
  composerShown = true
}: {
  bot: Bot
  tabId: string
  draftScopeKey: string | null
  composerShown?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const {
    ref: scrollRef,
    className: fadeClassName,
    scrollable
  } = useScrollEdgeFades<HTMLDivElement>()
  const botsEnabled = useAppStore(selectBotsEnabled)
  const offline = useBotHostOffline(bot.hostId)
  const description = useBotDescription(bot)
  const allBots = useBots(botsEnabled)
  const departments = usePelagoHostDepartments(bot.hostId)
  const terms = usePelagoOrgTerminology(undefined, bot.hostId)
  const org = normalizeBotOrg(bot)
  const canInsert = Boolean(draftScopeKey) && composerShown && !offline

  const departmentName = useMemo(() => {
    if (org.department) {
      return org.department
    }
    if (!org.departmentId) {
      return null
    }
    return departments.find((entry) => entry.deptId === org.departmentId)?.name ?? null
  }, [departments, org.department, org.departmentId])

  const meta = deduplicatedBotMeta(bot, terms, { departmentName })

  const directReports = useMemo(() => {
    const sameHost = allBots.filter((entry) => entry.hostId === bot.hostId)
    return listDirectReports(sameHost, bot.id, departments.length > 0 ? departments : undefined)
  }, [allBots, bot.hostId, bot.id, departments])

  const insertMention = (report: Bot) => {
    if (!canInsert || !draftScopeKey) {
      return
    }
    const current = readNativeChatDraftCache(draftScopeKey)
    const needsSpace = current.length > 0 && !/\s$/u.test(current)
    writeNativeChatDraftCache(
      draftScopeKey,
      `${current}${needsSpace ? ' ' : ''}${botMentionToken(report)} `
    )
    requestNativeChatComposerFocus(tabId, { revealDraft: true })
  }

  const insertStarter = (text: string) => {
    if (!canInsert || !draftScopeKey) {
      return
    }
    appendToNativeChatComposerDraft(draftScopeKey, { text }, undefined, undefined, true)
    requestNativeChatComposerFocus(tabId, { revealDraft: true })
  }

  const isLeader = org.role === 'chief' || org.role === 'lead' || directReports.length > 0

  const starters: StarterCard[] = isLeader
    ? [
        {
          id: 'delegate',
          icon: <ClipboardList className="size-4 text-primary" aria-hidden />,
          title: t('pelago.desk.starter.delegateTitle', 'Delegate team task'),
          description: t(
            'pelago.desk.starter.delegateDesc',
            'Break down a goal and coordinate the right teammates.'
          ),
          prompt: t(
            'pelago.desk.starter.delegatePrompt',
            'Break down the following objective into clear subtasks, recommend owners from the team, and wait for my confirmation before dispatching: '
          )
        },
        {
          id: 'memory',
          icon: <BookOpen className="size-4 text-ztc-chart-2" aria-hidden />,
          title: t('pelago.desk.starter.reviewMemoryTitle', 'Review shared memory'),
          description: t(
            'pelago.desk.starter.reviewMemoryDesc',
            'Summarize recent decisions and open items to confirm.'
          ),
          prompt: t(
            'pelago.desk.starter.reviewMemoryPrompt',
            'Review our recent shared memory and ongoing work, then summarize key conclusions, risks, and decisions waiting for me.'
          )
        },
        {
          id: 'card',
          icon: <LayoutGrid className="size-4 text-ztc-chart-3" aria-hidden />,
          title: t('pelago.desk.starter.liveCardTitle', 'Publish live card'),
          description: t(
            'pelago.desk.starter.liveCardDesc',
            'Turn verified progress into a visual briefing card.'
          ),
          prompt: t(
            'ztc.promptChips.createCardPrompt',
            'Summarize progress into an interactive chart and metrics card via bot card upsert.'
          )
        }
      ]
    : [
        {
          id: 'plan',
          icon: <ListChecks className="size-4 text-primary" aria-hidden />,
          title: t('pelago.desk.starter.planTitle', 'Plan a task'),
          description: t(
            'pelago.desk.starter.planDesc',
            'Clarify scope, milestones, and deliverables first.'
          ),
          prompt: t(
            'pelago.desk.starter.planPrompt',
            'Help me scope the following task into concrete steps, risks, and expected deliverables before we start executing: '
          )
        },
        {
          id: 'save-memory',
          icon: <BookOpen className="size-4 text-ztc-chart-2" aria-hidden />,
          title: t('pelago.desk.starter.saveMemoryTitle', 'Record convention'),
          description: t(
            'pelago.desk.starter.saveMemoryDesc',
            'Save a durable rule to team shared memory.'
          ),
          prompt: t(
            'ztc.promptChips.saveMemoryPrompt',
            'Save this team convention into shared memory for all teammates (via bot shared-memory add): '
          )
        },
        {
          id: 'handoff',
          icon: <Users className="size-4 text-ztc-chart-4" aria-hidden />,
          title: t('pelago.desk.starter.handoffTitle', 'Team handoff'),
          description: t(
            'pelago.desk.starter.handoffDesc',
            'Package current context and @mention a teammate.'
          ),
          prompt: t(
            'ztc.promptChips.teamHandoffPrompt',
            'Check the team roster, summarize the next handoff cleanly, and @mention the best teammate.'
          )
        }
      ]

  const charter =
    description ??
    t(
      'pelago.desk.emptyCharterFallback',
      'Give {{name}} an instruction. Important context is remembered across conversations.',
      { name: bot.name }
    )

  return (
    <div
      data-pelago-bot-empty-state=""
      className="@container h-full min-h-0 w-full overflow-hidden"
    >
      <div
        ref={scrollRef}
        role={scrollable ? 'region' : undefined}
        aria-label={scrollable ? bot.name : undefined}
        tabIndex={scrollable ? 0 : -1}
        className={cn(
          'scrollbar-sleek flex h-full min-h-0 w-full flex-col justify-center-safe overflow-y-auto px-6 py-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          fadeClassName
        )}
      >
        <div className="mx-auto flex w-full max-w-[min(56rem,100%)] shrink-0 flex-col gap-5">
          <div className="flex items-start gap-4">
            <BotAvatar
              bot={bot}
              size="large"
              className="size-14 shrink-0 rounded-2xl text-xl shadow-xs"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <h2 className="truncate text-xl font-semibold tracking-tight text-chat-foreground-strong">
                  {bot.name}
                </h2>
                {org.role === 'chief' ? <Badge variant="outline">L1</Badge> : null}
                {meta.roleBadge ? (
                  <Badge variant="secondary">
                    <span className="max-w-64 truncate">{meta.roleBadge}</span>
                  </Badge>
                ) : null}
                {departmentName ? (
                  <Badge variant="outline">
                    <span className="max-w-64 truncate">{departmentName}</span>
                  </Badge>
                ) : null}
              </div>
              <p className="line-clamp-2 text-xs leading-relaxed text-chat-foreground-faint">
                {charter}
              </p>
            </div>
          </div>

          {directReports.length > 0 ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="text-2xs font-medium text-chat-foreground-faint">
                {t('pelago.desk.directTeam', 'Direct reports:')}
              </span>
              {directReports.slice(0, 8).map((report) => (
                <Tooltip key={report.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      disabled={!canInsert}
                      onClick={() => insertMention(report)}
                      className="inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-card pr-2 pl-1 text-2xs font-medium text-card-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    >
                      <BotAvatar bot={report} className="size-4 shrink-0 rounded-full text-3xs" />
                      <span className="max-w-56 truncate">{report.name}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {t('pelago.desk.mentionHint', 'Insert @{{name}} in composer', {
                      name: report.name
                    })}
                  </TooltipContent>
                </Tooltip>
              ))}
              {directReports.length > 8 ? (
                <span className="text-3xs text-chat-foreground-faint tabular-nums">
                  {`+${directReports.length - 8}`}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-3">
            {starters.map((card) => (
              <button
                key={card.id}
                type="button"
                disabled={!canInsert}
                onClick={() => insertStarter(card.prompt)}
                className="group flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left text-card-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="inline-flex size-7 items-center justify-center rounded-lg border border-border/60 bg-background/70">
                  {card.icon}
                </span>
                <span className="text-xs font-semibold text-foreground">{card.title}</span>
                <span className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                  {card.description}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
