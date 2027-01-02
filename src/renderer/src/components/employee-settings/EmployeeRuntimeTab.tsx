// Runtime: the model and program the employee works with, the limits on them, and the computer they work on.
import { useContext } from 'react'
import { BotComputerPage } from '@/components/bots/settings-view/BotComputerPage'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import { BotAgentSettings } from '@/components/settings/bots/BotGeneralSettings'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { EmployeeSettingsPart } from './EmployeeSettingsParts'

export function EmployeeRuntimeTab({
  bot,
  folderPath,
  update,
  onPolicySaved
}: {
  bot: Bot
  folderPath: string | null
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
  onPolicySaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  return (
    <>
      <EmployeeSettingsPart
        title={t('pelago.employeeSettings.modelAndProgram', 'Model and program')}
        section="agent"
      >
        <fieldset disabled={controlsOff} className="min-w-0">
          <BotAgentSettings bot={bot} update={update} onPolicySaved={onPolicySaved} />
        </fieldset>
      </EmployeeSettingsPart>
      <EmployeeSettingsPart
        title={t('pelago.employeeSettings.computer', 'Computer they work on')}
        section="computer"
        separated
      >
        <BotComputerPage bot={bot} folderPath={folderPath} />
      </EmployeeSettingsPart>
    </>
  )
}
