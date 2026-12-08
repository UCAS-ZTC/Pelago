// Identity header and quick-action bar inside PelagoOrgBotInspector.
import { Crown, MessageSquare, Pause, Play, Send } from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { resolveEffectiveManager } from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import type { PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { roleDisplayLabel } from './pelago-org-display'

export function PelagoOrgBotInspectorHeader({
  bot,
  role,
  terms,
  effective,
  effectiveMgrName,
  saving,
  onDispatch,
  onSetChief,
  onTogglePause,
  onClose
}: {
  bot: Bot
  role: PelagoOrgRole
  terms: ResolvedPelagoOrgTerminology
  effective: ReturnType<typeof resolveEffectiveManager>
  effectiveMgrName: string
  saving: boolean
  onDispatch: (target: { id: string; name: string }) => void
  onSetChief: () => void
  onTogglePause: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const sourceSuffix =
    effective.source === 'explicit'
      ? ` · ${t('ztc.org.inspector.sourceExplicit', 'explicit override')}`
      : effective.source === 'department_head' || effective.source === 'parent_department_head'
        ? ` · ${t('ztc.org.inspector.sourceDept', 'via {{unit}} line', {
            unit: terms.departmentLabel
          })}`
        : effective.source === 'chief_fallback'
          ? ` · ${t('ztc.org.inspector.sourceChief', 'default executive line')}`
          : ''

  return (
    <>
      <div className="flex items-start gap-3 border-b border-border pr-10 pb-3">
        <BotAvatar bot={bot} className="size-10 shrink-0 rounded-lg text-sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold text-foreground">{bot.name}</h3>
            <Badge variant={role === 'chief' ? 'default' : 'secondary'}>
              {roleDisplayLabel(role, terms)}
            </Badge>
            {bot.paused ? <Badge variant="outline">{t('ztc.org.paused', 'Paused')}</Badge> : null}
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {t('ztc.org.inspector.effectiveLine', 'Reports to: {{manager}}', {
              manager: effectiveMgrName
            })}
            {sourceSuffix}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={saving}
          onClick={() => {
            const failMsg = t('ztc.org.inspector.openChatFailed', 'Could not open direct chat.')
            void openBotHomeTab(bot)
              .then((ok) => (ok === false ? toast.error(failMsg) : onClose()))
              .catch((err: unknown) => toast.error(err instanceof Error ? err.message : failMsg))
          }}
        >
          <MessageSquare className="size-3" />
          <span>{t('ztc.org.inspector.openChat', 'Direct Chat')}</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={bot.paused || saving}
          onClick={() => onDispatch({ id: bot.id, name: bot.name })}
        >
          <Send className="size-3" />
          <span>{t('ztc.org.dispatchAction', 'Dispatch')}</span>
        </Button>
        {role !== 'chief' ? (
          <Button type="button" size="xs" variant="outline" disabled={saving} onClick={onSetChief}>
            <Crown className="size-3" />
            <span>
              {t('ztc.org.setAsChiefNamed', 'Set as {{label}}', { label: terms.chiefLabel })}
            </span>
          </Button>
        ) : null}
        <Button type="button" size="xs" variant="ghost" disabled={saving} onClick={onTogglePause}>
          {bot.paused ? <Play className="size-3" /> : <Pause className="size-3" />}
          <span>
            {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
          </span>
        </Button>
      </div>
    </>
  )
}
