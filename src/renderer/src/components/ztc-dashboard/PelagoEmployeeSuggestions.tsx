// What employees found worth doing while they looked around: one list on Home, and each employee's own in their profile.
import { useEffect, useState } from 'react'
import { Lightbulb, X } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { dismissSuggestion, startSuggestion } from '@/components/bots/bot-up-next-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { markBotUpNextSeen } from '@/lib/bot-up-next-unseen'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useEmployeeSuggestions, type EmployeeSuggestion } from './use-employee-suggestions'

const SHOWN_AT_FIRST = 3

function SuggestionRow({
  suggestion: { bot, item },
  named
}: {
  suggestion: EmployeeSuggestion
  named: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0">
      <div className="flex min-w-[12rem] flex-1 items-start gap-2.5">
        {named ? <BotAvatar bot={bot} className="mt-0.5 size-6 shrink-0 rounded-lg text-3xs" /> : null}
        <div className="min-w-0 space-y-0.5">
          <p className="break-words text-xs font-medium text-foreground">{item.title}</p>
          <p className="break-words text-2xs leading-relaxed text-muted-foreground">
            {named ? <span className="font-medium">{`${bot.name} \u00b7 `}</span> : null}
            {item.why}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void startSuggestion(bot, item.id)}
        >
          {t('bots.upNext.start', 'Start')}
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={t('bots.upNext.dismiss', 'Dismiss')}
          title={t('bots.upNext.dismiss', 'Dismiss')}
          onClick={() => void dismissSuggestion(bot, item.id)}
        >
          <X aria-hidden />
        </Button>
      </div>
    </li>
  )
}

export function PelagoEmployeeSuggestions({
  hostId,
  bots,
  offline,
  className
}: {
  hostId: ExecutionHostId
  /** Whose suggestions to list; one employee's list leaves out their name. */
  bots: readonly Bot[]
  offline: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const suggestions = useEmployeeSuggestions(hostId, bots, offline)
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? suggestions : suggestions.slice(0, SHOWN_AT_FIRST)
  const seen = [...new Set(shown.map(({ bot }) => bot.id))].join(' ')
  const newest = suggestions[0]?.item.createdAt
  useEffect(() => {
    for (const id of seen ? seen.split(' ') : []) {
      void markBotUpNextSeen({ hostId, id })
    }
  }, [hostId, newest, seen])
  if (suggestions.length === 0) {
    return null
  }
  const title = t('pelago.suggestions.title', 'Suggestions from your employees')
  return (
    <section
      data-pelago-suggestions=""
      aria-label={title}
      className={cn(
        'space-y-2.5 rounded-xl border border-border/80 bg-card px-4 py-3.5 pelago-surface-card',
        className
      )}
    >
      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
            <Lightbulb className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate">{title}</span>
            <Badge variant="outline">
              <span className="tabular-nums">{suggestions.length}</span>
            </Badge>
          </h3>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => useAppStore.getState().openAutomationsPage()}
          >
            {t('pelago.suggestions.settings', 'When they look around')}
          </Button>
        </div>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.suggestions.desc',
            'They looked around and found this worth doing. Start writes the request into the chat; nothing happens until you send it.'
          )}
        </p>
      </div>
      <ul className="divide-y divide-border/60">
        {shown.map((suggestion) => (
          <SuggestionRow
            key={`${suggestion.bot.id}:${suggestion.item.id}`}
            suggestion={suggestion}
            named={bots.length > 1}
          />
        ))}
      </ul>
      {suggestions.length > SHOWN_AT_FIRST ? (
        <Button type="button" size="xs" variant="ghost" onClick={() => setShowAll((all) => !all)}>
          {showAll
            ? t('pelago.suggestions.less', 'Show fewer')
            : t('pelago.suggestions.more', 'Show all {{total}}', { total: suggestions.length })}
        </Button>
      ) : null}
    </section>
  )
}
