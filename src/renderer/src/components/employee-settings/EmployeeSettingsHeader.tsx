// The head of an employee's settings: picture, name, position and reporting line as saved, and what can be done at once.
import { useContext, useState } from 'react'
import { Crown, MessageSquare, Pause, Pencil, Play, Send, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { BotPictureButton } from '@/components/bots/BotPictureButton'
import { BotSharedFromLine } from '@/components/bots/settings-view/BotSharedFromLine'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import { BotShareFlow } from '@/components/bots/sharing/BotShareFlow'
import { assignPelagoBotOrg } from '@/components/pelago-org/pelago-org-client'
import { roleDisplayLabel } from '@/components/pelago-org/pelago-org-display'
import { PelagoDispatchDialog } from '@/components/pelago-org/PelagoDispatchDialog'
import { useBotPictureSetting } from '@/components/settings/bots/use-bot-picture-setting'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { resolveEffectiveManager } from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { readEmployeeDrafts, setEmployeeDrafts } from './employee-settings-drafts'
import { EmployeeSettingsClose } from './EmployeeSettingsChrome'
import { managerLabel, type EmployeeSettingsOrg } from './use-employee-settings-org'

function StandingLine({ bot, org }: { bot: Bot; org: EmployeeSettingsOrg }): React.JSX.Element {
  const t = useTranslate()
  const { role, departmentId, department } = normalizeBotOrg(bot)
  const departmentName =
    org.departments.find((dept) =>
      departmentId ? dept.deptId === departmentId : dept.headBotId === bot.id
    )?.name ?? department
  const managerId = resolveEffectiveManager(bot, org.bots, org.departments).managerBotId
  const manager = org.bots.find((entry) => entry.id === managerId)
  const reportsTo = t('pelago.employeeSettings.reportsTo', 'Reports to {{manager}}', {
    manager: manager ? managerLabel(manager, org.terms) : org.terms.ownerLabel
  })
  return (
    <p className="mt-1 text-[13px] leading-[18px] break-words text-muted-foreground">
      {role !== 'chief' && departmentName ? `${departmentName} · ${reportsTo}` : reportsTo}
    </p>
  )
}

export function EmployeeSettingsHeader({
  bot,
  org,
  cloudCompatEnabled,
  saving,
  update,
  askLeave,
  onLeave,
  onClose
}: {
  bot: Bot
  org: EmployeeSettingsOrg
  cloudCompatEnabled: boolean
  /** A tab is being saved. */
  saving: boolean
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  /** Asks about unsaved changes; true when the view may be left. */
  askLeave: () => Promise<boolean>
  /** Leaves the view for another page, already asked. */
  onLeave: () => void
  /** The drawer's close button; Settings has none. */
  onClose?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const picture = useBotPictureSetting(bot, update)
  const [working, setWorking] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [sharing, setSharing] = useState(false)
  const busy = working || saving
  const { role } = normalizeBotOrg(bot)

  const openChat = async (): Promise<void> => {
    if (!(await askLeave())) {
      return
    }
    const failed = t('ztc.org.inspector.openChatFailed', 'Could not open direct chat.')
    try {
      if (await openBotHomeTab(bot)) {
        onLeave()
      } else {
        toast.error(failed)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : failed)
    }
  }
  const setAsChief = async (): Promise<void> => {
    setWorking(true)
    try {
      await assignPelagoBotOrg(
        {
          botId: bot.id,
          role: 'chief',
          managerBotId: null,
          departmentId: null,
          demoteExistingChief: true
        },
        org.target
      )
      await org.refresh()
      // An unsaved older position must not take the new one back at the next save.
      const { name, level, title } = readEmployeeDrafts(bot).profile
      setEmployeeDrafts(bot, {
        profile: {
          ...(name === undefined ? {} : { name }),
          ...(level === undefined ? {} : { level }),
          ...(title === undefined ? {} : { title })
        }
      })
      toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
    } catch (error) {
      toast.error(botErrorMessage(error))
    }
    setWorking(false)
  }
  const togglePause = async (): Promise<void> => {
    setWorking(true)
    await update({ paused: !bot.paused })
    setWorking(false)
  }

  return (
    <header className="relative shrink-0">
      <div className="flex min-w-0 items-center gap-4 pr-10">
        <fieldset disabled={busy || controlsOff} className="contents">
          <BotPictureButton
            bot={bot}
            picture={picture}
            avatarClassName="size-14 shrink-0 rounded-full text-xl"
            className="rounded-full"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute right-0 bottom-0 flex size-5 items-center justify-center rounded-full border border-border bg-card text-primary"
            >
              <Pencil className="size-3" />
            </span>
          </BotPictureButton>
        </fieldset>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="max-w-full min-w-0 truncate text-[21px] leading-7 font-semibold text-foreground">
              {bot.name}
            </h2>
            <Badge variant={role === 'chief' ? 'default' : 'secondary'}>
              {roleDisplayLabel(role, org.terms)}
            </Badge>
            {bot.paused ? <Badge variant="outline">{t('ztc.org.paused', 'Paused')}</Badge> : null}
          </div>
          <StandingLine bot={bot} org={org} />
          {cloudCompatEnabled ? <BotSharedFromLine bot={bot} /> : null}
        </div>
      </div>

      <div
        data-slot="employee-settings-actions"
        className="mt-4 -ml-1 flex flex-wrap items-center gap-1.5"
      >
        <Button
          type="button"
          size="sm"
          variant="accent"
          disabled={busy}
          onClick={() => void openChat()}
        >
          <MessageSquare />
          {t('ztc.org.inspector.openChat', 'Direct Chat')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={bot.paused || busy || controlsOff}
          onClick={() => setDispatching(true)}
        >
          <Send />
          {t('ztc.org.dispatchAction', 'Assign a task')}
        </Button>
        {role === 'chief' ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy || controlsOff || !org.ready}
            onClick={() => void setAsChief()}
          >
            <Crown />
            {t('ztc.org.setAsChiefNamed', 'Set as {{label}}', { label: org.terms.chiefLabel })}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || controlsOff}
          onClick={() => void togglePause()}
        >
          {bot.paused ? <Play /> : <Pause />}
          {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
        </Button>
        {cloudCompatEnabled ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={controlsOff}
            onClick={() => setSharing(true)}
          >
            <Share2 />
            {t('bots.settingsView.shareAction', 'Share')}
          </Button>
        ) : null}
      </div>
      {onClose ? (
        <EmployeeSettingsClose className="absolute -top-1 -right-2.5" onClose={onClose} />
      ) : null}
      {cloudCompatEnabled && sharing ? (
        <BotShareFlow bot={bot} onClose={() => setSharing(false)} />
      ) : null}
      <PelagoDispatchDialog
        bot={dispatching ? { id: bot.id, name: bot.name } : null}
        target={org.target}
        onClose={() => setDispatching(false)}
        onDispatched={org.refresh}
      />
    </header>
  )
}
