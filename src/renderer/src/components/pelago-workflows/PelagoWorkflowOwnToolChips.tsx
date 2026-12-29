// The tools the owner added, to be named in a request with one click; without any, the way to add one.
import { Plug, Sparkles } from 'lucide-react'
import { useBotTools } from '@/components/bots/bot-tool-checks'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'

type OwnTool = { kind: 'mcp' | 'skill'; name: string }

const MAX_SHOWN = 12

/** What this employee can use of the owner's own; null until its host has said so. */
export function useOwnToolsOf(bot: Bot | null, skills: readonly string[] | null): OwnTool[] | null {
  const { view } = useBotTools(bot, 'none')
  if (view.status !== 'ready') {
    return null
  }
  const { tools } = view
  const own = 'own' in tools ? tools.own : []
  const shared = tools.hostMcpServers === false ? [] : (tools.hostShared ?? [])
  const names = [
    ...own.map((tool) => tool.name),
    ...shared.filter((tool) => !tool.disabled).map((tool) => tool.name)
  ]
  return [
    ...[...new Set(names)].map((name) => ({ kind: 'mcp' as const, name })),
    ...[...new Set(skills ?? [])].map((name) => ({ kind: 'skill' as const, name }))
  ]
}

export function PelagoWorkflowOwnToolChips({
  tools,
  disabled,
  onPick,
  onAddTools
}: {
  tools: readonly OwnTool[]
  disabled: boolean
  onPick: (name: string) => void
  onAddTools: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (tools.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t('pelago.workflows.request.noOwnTools', 'You have not added any tools of your own yet.')}{' '}
        <Button
          type="button"
          size="inlineText"
          variant="link"
          disabled={disabled}
          onClick={onAddTools}
        >
          {t('pelago.workflows.request.addTools', 'Add tools')}
        </Button>
      </p>
    )
  }
  const title = t('pelago.workflows.request.ownTools', 'Tools you added; click one to name it:')
  return (
    <div role="group" aria-label={title} className="flex min-w-0 flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">{title}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {tools.slice(0, MAX_SHOWN).map((tool) => {
          const Icon = tool.kind === 'mcp' ? Plug : Sparkles
          return (
            <Button
              key={`${tool.kind}:${tool.name}`}
              type="button"
              size="pill"
              variant="secondary"
              disabled={disabled}
              data-workflow-own-tool={tool.name}
              // Keeps the place in the text, where the name goes.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(tool.name)}
            >
              <Icon aria-hidden />
              <span className="max-w-48 truncate">{tool.name}</span>
            </Button>
          )
        })}
        {tools.length > MAX_SHOWN ? (
          <span className="text-xs text-muted-foreground">
            {t('pelago.workflows.request.moreTools', '{{count}} more', {
              count: tools.length - MAX_SHOWN
            })}
          </span>
        ) : null}
      </div>
    </div>
  )
}
