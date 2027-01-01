// Sleek Pelago capability quick-prompt chips (expanded row for Classic Rail, compact dropdown pill for Company Desk).
import { useRef } from 'react'
import { BarChart3, Brain, ChevronDown, FileSearch2, Sparkles, Users, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { useBotForChatTab } from './bot-workspace'
import { requestNativeChatComposerFocus } from '../native-chat/composer/focus/native-chat-composer-focus-intent'
import { appendToNativeChatComposerDraft } from '../native-chat/drafts/native-chat-composer-draft-store'
import { useNativeChatVisualOwner } from '../native-chat/media/visuals/native-chat-visual-owner'

export function PelagoBotPromptChips({
  draftScopeKey,
  terminalTabId,
  worktreeId,
  hostId,
  mode = 'chips',
  bot: resolvedBot
}: {
  draftScopeKey: string
  terminalTabId: string
  worktreeId?: string | null
  hostId?: ExecutionHostId
  mode?: 'chips' | 'menu'
  bot?: Bot | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const pickedRef = useRef(false)
  const visualOwner = useNativeChatVisualOwner()
  const ownerWorktreeId =
    resolvedBot === undefined ? (worktreeId ?? visualOwner?.worktreeId ?? null) : null
  const tabHostId = useAppStore((state) => {
    if (!ownerWorktreeId || hostId) {
      return undefined
    }
    return state.unifiedTabsByWorktree[ownerWorktreeId]?.find((entry) => entry.id === terminalTabId)
      ?.executionHostId
  })
  const visualHostId: ExecutionHostId | undefined =
    visualOwner?.target?.kind === 'environment'
      ? `runtime:${visualOwner.target.environmentId}`
      : visualOwner?.target?.kind === 'local'
        ? LOCAL_EXECUTION_HOST_ID
        : undefined
  const queriedBot = useBotForChatTab(ownerWorktreeId, hostId ?? visualHostId ?? tabHostId)
  const bot = resolvedBot === undefined ? queriedBot : resolvedBot

  if (!bot) {
    return null
  }

  const insertPrompt = (text: string) => {
    appendToNativeChatComposerDraft(draftScopeKey, { text }, undefined, undefined, true)
    requestNativeChatComposerFocus(terminalTabId, { revealDraft: true })
  }

  const chips = [
    {
      id: 'card',
      icon: <BarChart3 className="size-3.5 text-primary" aria-hidden />,
      label: t('ztc.promptChips.createCard', 'Live Card'),
      prompt: t(
        'ztc.promptChips.createCardPrompt',
        'Summarize progress into an interactive chart and metrics card via bot card upsert.'
      )
    },
    {
      id: 'memory',
      icon: <Brain className="size-3.5 text-ztc-chart-2" aria-hidden />,
      label: t('ztc.promptChips.saveMemory', 'Shared Memory'),
      prompt: t(
        'ztc.promptChips.saveMemoryPrompt',
        'Save this team convention into shared memory for all teammates (via bot shared-memory add): '
      )
    },
    {
      id: 'return',
      icon: <Zap className="size-3.5 text-ztc-chart-3" aria-hidden />,
      label: t('ztc.promptChips.returnJson', 'Return JSON'),
      prompt: t(
        'ztc.promptChips.returnJsonPrompt',
        'After finishing, output structured JSON via bot return (including status, ok, and key metrics) for downstream event rules.'
      )
    },
    {
      id: 'grounded-extract',
      icon: <FileSearch2 className="size-3.5 text-status-success" aria-hidden />,
      label: t('ztc.promptChips.groundedExtract', 'Key facts with sources'),
      prompt: t(
        'ztc.promptChips.groundedExtractPrompt',
        'Extract key facts grounded to exact source character offsets (use extract_grounded or bot artifact verify), flag any claims that are not in the source, and link the artifact ID to your card or shared memory: '
      )
    },
    {
      id: 'handoff',
      icon: <Users className="size-3.5 text-ztc-chart-4" aria-hidden />,
      label: t('ztc.promptChips.teamHandoff', 'Team Handoff'),
      prompt: t(
        'ztc.promptChips.teamHandoffPrompt',
        'Check the team roster, summarize the next handoff cleanly, and @mention the best teammate.'
      )
    }
  ]

  if (mode === 'menu') {
    return (
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open) {
            pickedRef.current = false
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="h-5.5"
            data-pelago-quick-actions-trigger=""
            aria-label={t('pelago.desk.quickActions', 'Quick actions')}
          >
            <Sparkles className="size-3 text-primary" aria-hidden />
            <span>{t('pelago.desk.quickActions', 'Quick actions')}</span>
            <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="top"
          onCloseAutoFocus={(event) => {
            // Why: prevent Radix's delayed close animation (~150ms) from stealing focus back out of the composer.
            if (pickedRef.current) {
              pickedRef.current = false
              event.preventDefault()
            }
          }}
        >
          <DropdownMenuLabel>
            {t('pelago.desk.quickActionsTitle', 'Capabilities')}
          </DropdownMenuLabel>
          {chips.map((chip) => (
            <DropdownMenuItem
              key={chip.id}
              onSelect={() => {
                pickedRef.current = true
                insertPrompt(chip.prompt)
              }}
            >
              {chip.icon}
              <span>{chip.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1 px-3">
      <span className="text-2xs text-muted-foreground">
        {t('ztc.promptChips.label', 'Pelago:')}
      </span>
      {chips.map((chip) => (
        <Button
          key={chip.id}
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => insertPrompt(chip.prompt)}
        >
          {chip.icon}
          <span>{chip.label}</span>
        </Button>
      ))}
    </div>
  )
}
