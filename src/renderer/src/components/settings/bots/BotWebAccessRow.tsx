// Per-bot controlled web search & webpage reader override row for Bot Settings -> Tools.
import React, { useState } from 'react'
import { Globe } from 'lucide-react'
import { toast } from 'sonner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { botTarget } from '@/lib/bot-hosts'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import type { Bot } from '../../../../../shared/bot-types'

type WebAccessChoice = 'inherit' | 'enabled' | 'disabled'

function toChoice(value: boolean | undefined): WebAccessChoice {
  if (value === true) {
    return 'enabled'
  }
  if (value === false) {
    return 'disabled'
  }
  return 'inherit'
}

export function BotWebAccessRow({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const isLocal = botTarget(bot).kind === 'local'
  const choice = toChoice(bot.webAccessEnabled)

  const handleChange = (next: string): void => {
    const webAccessEnabled = next === 'enabled' ? true : next === 'disabled' ? false : null
    setSaving(true)
    void updateBot(bot, { webAccessEnabled })
      .then(() => {
        toast.success(t('pelago.webAccess.botSaved', 'Employee web-access setting saved'))
      })
      .catch((error: unknown) => toast.error(botToolErrorMessage(error)))
      .finally(() => setSaving(false))
  }

  return (
    <div
      className="flex flex-wrap items-center gap-3 px-4 py-3"
      data-pelago-bot-web-access-row=""
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-primary">
        <Globe className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-foreground">
          {t('pelago.webAccess.botRowTitle', 'Built-in web search & webpage reader')}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'pelago.webAccess.botRowDesc',
            'Zero-plugin controlled public web search & page extraction with SSRF/intranet blocking and evidence snapshots.'
          )}
        </p>
        {bot.agent === 'codex' ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              'pelago.webAccess.botRowNoteCodex',
              'With web access off, or with website rules set, Codex\'s own web search is off too in chats started from then on. Searching and reading through Pelago follow this at once.'
            )}
          </p>
        ) : bot.agent === 'antigravity' ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              'pelago.webAccess.botRowNoteAntigravity',
              'Holds for searching and reading through Pelago, and for web calls Antigravity asks about first. Antigravity\'s own web search sometimes runs without asking; Pelago cannot stop that.'
            )}
          </p>
        ) : null}
      </div>
      <div
        className="max-w-full"
        title={
          isLocal
            ? undefined
            : t(
                'pelago.webAccess.remoteHostDisabled',
                'Web search settings can only be changed on this computer.'
              )
        }
      >
        <Select disabled={saving || !isLocal} value={choice} onValueChange={handleChange}>
          <SelectTrigger
            size="sm"
            aria-label={t('pelago.webAccess.botRowTitle', 'Built-in web search & webpage reader')}
            className="min-w-48 max-w-full w-auto shrink-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="inherit">
              {t('pelago.webAccess.modeInherit', 'Follow company default')}
            </SelectItem>
            <SelectItem value="enabled">{t('pelago.webAccess.modeEnabled', 'Enabled')}</SelectItem>
            <SelectItem value="disabled">{t('pelago.webAccess.modeDisabled', 'Disabled')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
