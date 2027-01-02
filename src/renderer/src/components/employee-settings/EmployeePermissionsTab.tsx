// Permissions: what the employee may do in the company, who may ask them, how far their work goes without asking, and
// what was granted for good.
import { useContext } from 'react'
import { ChevronRight } from 'lucide-react'
import { ACCOUNT_CONNECTORS } from '@/components/bots/bot-connectors'
import { whoCanAskValue } from '@/components/bots/bot-settings-row-states'
import { pairedServerAsksOn } from '@/components/bots/paired-server-asks-on'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import type { EmployeeSettingsSubpage } from '@/components/bots/settings-view/bot-settings-place'
import { PelagoEmployeeStandingLink } from '@/components/pelago-org/PelagoEmployeeStandingLink'
import { useTranslate } from '@/i18n/use-translate'
import { useAccessRequests } from '@/lib/bot-access-requests'
import { botMembersFrom, type Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { EmployeeOperationPermission } from './EmployeeOperationPermission'
import {
  EmployeeSettingsErrors,
  EmployeeSettingsPart,
  EmployeeSettingsSwitch
} from './EmployeeSettingsParts'
import { EMPLOYEE_RIGHTS } from './employee-settings-drafts'
import type { EmployeeRightsForm } from './use-employee-rights-form'
import type { EmployeeSettingsOrg } from './use-employee-settings-org'

function useWhoCanAskValue(bot: Bot, cloudCompatEnabled: boolean): string | null {
  const requests = useAccessRequests().filter(
    (request) => request.botId === bot.id && request.hostId === bot.hostId
  ).length
  const people = ACCOUNT_CONNECTORS.filter((connector) => connector.id !== 'google').reduce(
    (sum, connector) => sum + botMembersFrom(bot.members, connector.id).length,
    0
  )
  return cloudCompatEnabled ? whoCanAskValue(people, requests) : null
}

export function EmployeePermissionsTab({
  bot,
  org,
  form,
  cloudCompatEnabled,
  update,
  open,
  onOpenGranted
}: {
  bot: Bot
  org: EmployeeSettingsOrg
  form: EmployeeRightsForm
  cloudCompatEnabled: boolean
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  open: (page: EmployeeSettingsSubpage) => void
  onOpenGranted: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const whoCanAsk = useWhoCanAskValue(bot, cloudCompatEnabled)
  const showWhoCanAsk =
    cloudCompatEnabled || (bot.hostId === LOCAL_EXECUTION_HOST_ID && pairedServerAsksOn())
  return (
    <>
      <EmployeeSettingsErrors errors={form.errors} />
      <EmployeeSettingsPart title={t('pelago.employeeSettings.rightsPart', 'Employee permissions')}>
        {EMPLOYEE_RIGHTS.map(({ key, labelKey, fallback }) => (
          <EmployeeSettingsSwitch
            key={key}
            label={t(labelKey, fallback)}
            checked={form.isOn(key)}
            disabled={form.saving || !org.ready}
            onChange={(on) => form.set(key, on)}
          />
        ))}
        {org.error ? (
          <p role="status" className="pt-1 text-xs leading-4 text-muted-foreground">
            {org.error}
          </p>
        ) : null}
      </EmployeeSettingsPart>
      <EmployeeSettingsPart section="permissions" separated className="gap-4">
        {showWhoCanAsk ? (
          <button
            type="button"
            data-settings-page="who-can-ask"
            onClick={() => open('who-can-ask')}
            className="flex min-h-9 w-full min-w-0 items-center justify-between gap-3 rounded-sm text-left text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('bots.settingsView.whoCanAsk', 'Who can ask')}
            <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-normal text-muted-foreground">
              <span className="truncate">{whoCanAsk}</span>
              <ChevronRight className="size-3.5 shrink-0" aria-hidden />
            </span>
          </button>
        ) : null}
        <EmployeeOperationPermission bot={bot} disabled={controlsOff} update={update} />
      </EmployeeSettingsPart>
      <PelagoEmployeeStandingLink
        botId={bot.id}
        target={org.target}
        offline={controlsOff}
        title={t('pelago.employeeSettings.granted', 'Permissions granted')}
        onOpen={onOpenGranted}
      />
    </>
  )
}
