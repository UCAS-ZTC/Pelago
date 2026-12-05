// Sleek Pelago capability quick-prompt chips displayed strictly on Bot chat composers.
import { BarChart3, Brain, Users, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotForWorkspace } from './bot-workspace'
import { requestNativeChatComposerFocus } from '../native-chat/composer/focus/native-chat-composer-focus-intent'
import { appendToNativeChatComposerDraft } from '../native-chat/drafts/native-chat-composer-draft-store'
import { useNativeChatVisualOwner } from '../native-chat/media/visuals/native-chat-visual-owner'

export function PelagoBotPromptChips({
  draftScopeKey,
  terminalTabId,
  worktreeId
}: {
  draftScopeKey: string
  terminalTabId: string
  worktreeId?: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const visualOwner = useNativeChatVisualOwner()
  const bot = useBotForWorkspace(worktreeId ?? visualOwner?.worktreeId ?? null)

  if (!bot) {
    return null
  }

  const insertPrompt = (text: string) => {
    appendToNativeChatComposerDraft(draftScopeKey, { text })
    requestNativeChatComposerFocus(terminalTabId)
  }

  const chips = [
    {
      id: 'card',
      icon: <BarChart3 className="size-3 text-primary" />,
      label: t('ztc.promptChips.createCard', 'Live Card'),
      prompt: t(
        'ztc.promptChips.createCardPrompt',
        'Summarize progress into an interactive chart and metrics card via orca bot card upsert.'
      )
    },
    {
      id: 'memory',
      icon: <Brain className="size-3 text-ztc-chart-2" />,
      label: t('ztc.promptChips.saveMemory', 'Shared Memory'),
      prompt: t(
        'ztc.promptChips.saveMemoryPrompt',
        'Save this team convention into shared memory for all bots (via orca bot shared-memory add): '
      )
    },
    {
      id: 'return',
      icon: <Zap className="size-3 text-ztc-chart-3" />,
      label: t('ztc.promptChips.returnJson', 'Return JSON'),
      prompt: t(
        'ztc.promptChips.returnJsonPrompt',
        'After finishing, output structured JSON via orca bot return (including status, ok, and key metrics) for downstream event rules.'
      )
    },
    {
      id: 'handoff',
      icon: <Users className="size-3 text-ztc-chart-4" />,
      label: t('ztc.promptChips.teamHandoff', 'Team Handoff'),
      prompt: t(
        'ztc.promptChips.teamHandoffPrompt',
        'Check the team roster, summarize the next handoff cleanly, and @mention the best teammate.'
      )
    }
  ]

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
