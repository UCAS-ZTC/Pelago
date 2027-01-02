// "Policies & Knowledge > New employee defaults": what a new employee starts with, and how employees search the web.
import React, { useState } from 'react'
import { toast } from 'sonner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  SettingsRow,
  SettingsSwitchRow
} from '@/components/settings/form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store'
import { filterBotAgentsByPelagoPolicy } from '../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { tuiAgentDisplayName } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import {
  AGENT_CHAT_PERMISSION_MODES,
  type AgentChatPermissionMode
} from '../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS } from '../../../../../../shared/bots/bot-record-schemas'
import type { Bot } from '../../../../../../shared/bot-types'
import { getRepoRoutingConnectionId } from '../../../../../../shared/execution-host/execution-host'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { saveZtcSharedDefaults, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'
import {
  formatRepoSkillLabel,
  ZtcSharedDefaultsProjectsSection
} from './ZtcSharedDefaultsProjectsSection'
import { ZtcToolEntranceSwitch } from './ZtcToolEntranceSwitch'
import { ZtcSharedWebAccessSection } from './ZtcSharedWebAccessSection'
import { useNewEmployeeInheritance } from './use-new-employee-inheritance'

export { formatRepoSkillLabel }

const FOLLOW_HOST_VALUE = '__follow_host__'
const SAME_AS_CHATS_VALUE = '__same_as_chats__'

/** One group of settings: a name and rows with a line between them. */
function DefaultsCard({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card px-5 pt-4 pb-1.5 pelago-surface-card">
      <h2 className="pb-1 text-[15px] font-semibold text-foreground">{title}</h2>
      <div className="divide-y divide-border/70">{children}</div>
    </section>
  )
}

export function ZtcSharedDefaultsTab({
  defaults,
  bots,
  target,
  offline = false,
  onUpdated
}: {
  defaults: ZtcSharedBotDefaults
  bots?: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onUpdated: (next: ZtcSharedBotDefaults) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const inheritance = useNewEmployeeInheritance({ target, bots, defaults, onUpdated })
  const controlsDisabled = saving || inheritance.isSaving || offline
  const isLocalHost = !target || target.kind === 'local'
  const repos = useAppStore((s) => s.repos)
  const enabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const visibleBotAgents = filterBotAgentsByPelagoPolicy(BOT_AGENTS, enabledExternalAgents ?? [], [
    defaults.defaultAgent
  ])
  const localRepos = repos.filter(
    (repo) => !getRepoRoutingConnectionId(repo) && repo.displayName !== '~'
  )
  const selectedProjects = new Set(defaults.defaultSkillProjects ?? [])

  const permissionLabel = (mode: AgentChatPermissionMode): string => {
    switch (mode) {
      case 'ask':
        return t('ztc.shared.defaults.permAsk', 'Ask for approval')
      case 'accept-edits':
        return t('ztc.shared.defaults.permAcceptEdits', 'Accept edits')
      case 'auto':
        return t('ztc.shared.defaults.permAuto', 'Auto')
      case 'full-access':
        return t('ztc.shared.defaults.permFullAccess', 'Full access')
    }
  }

  const patch = async (updates: Partial<ZtcSharedBotDefaults>): Promise<boolean> => {
    setSaving(true)
    let ok = false
    await runWithFinally(
      async () => {
        try {
          const saved = await saveZtcSharedDefaults(updates, target)
          onUpdated(saved.defaults)
          toast.success(t('ztc.shared.defaults.saved', 'Default settings for new employees saved'))
          ok = true
        } catch (error: unknown) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.shared.defaults.saveFailed', 'Could not save defaults')
          )
        }
      },
      () => setSaving(false)
    )
    return ok
  }

  const toggleProject = (repoId: string, checked: boolean): void => {
    const next = new Set(selectedProjects)
    if (checked) { next.add(repoId) } else { next.delete(repoId) }
    void patch({ defaultSkillProjects: [...next] })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="grid grid-cols-1 items-start gap-5 @[58rem]/team-pane:grid-cols-2">
        <DefaultsCard title={t('pelago.shared.defaults.startTitle', 'New employees')}>
          <SettingsRow
            className="gap-x-6"
            label={t('ztc.shared.defaults.defaultAgent', 'Default engine for new employees')}
            description={t(
              'ztc.shared.defaults.defaultAgentDesc',
              'Used automatically when creating a new employee. You can change it for any employee later.'
            )}
            control={
              <Select
                disabled={controlsDisabled}
                value={defaults.defaultAgent ?? FOLLOW_HOST_VALUE}
                onValueChange={(value) => {
                  const nextAgent =
                    value === FOLLOW_HOST_VALUE
                      ? null
                      : (BOT_AGENTS.find((agent) => agent === value) ?? null)
                  void patch({ defaultAgent: nextAgent })
                }}
              >
                <SelectTrigger
                  aria-label={t('ztc.shared.defaults.defaultAgent', 'Default engine for new employees')}
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={FOLLOW_HOST_VALUE}>
                    {t('ztc.shared.defaults.followHost', 'Follow host default')}
                  </SelectItem>
                  {visibleBotAgents.map((agent) => (
                    <SelectItem key={agent} value={agent}>
                      {tuiAgentDisplayName(agent)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsRow
            className="gap-x-6"
            label={t('ztc.shared.defaults.defaultPermission', 'Default permission mode')}
            description={t(
              'ztc.shared.defaults.defaultPermissionDesc',
              'Applied automatically when a new employee has no custom permission override.'
            )}
            control={
              <Select
                disabled={controlsDisabled}
                value={defaults.defaultPermissionMode ?? SAME_AS_CHATS_VALUE}
                onValueChange={(value) => {
                  const nextMode =
                    value === SAME_AS_CHATS_VALUE
                      ? null
                      : (AGENT_CHAT_PERMISSION_MODES.find((mode) => mode === value) ?? null)
                  void patch({ defaultPermissionMode: nextMode })
                }}
              >
                <SelectTrigger
                  aria-label={t('ztc.shared.defaults.defaultPermission', 'Default permission mode')}
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SAME_AS_CHATS_VALUE}>
                    {t('ztc.shared.defaults.sameAsChats', 'Same as chats')}
                  </SelectItem>
                  {AGENT_CHAT_PERMISSION_MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {permissionLabel(mode)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          {inheritance.rows.map((row) => (
            <SettingsSwitchRow
              key={row.key}
              className="gap-x-6"
              label={row.label}
              description={t('pelago.shared.defaults.inUse', 'Employees who use it now: {{inUse}}', {
                inUse: row.inUse
              })}
              checked={row.checked}
              disabled={controlsDisabled}
              onChange={row.toggle}
            />
          ))}
        </DefaultsCard>
        <DefaultsCard title={t('pelago.shared.defaults.teamTitle', 'Team and tools')}>
          <SettingsSwitchRow
            className="gap-x-6"
            label={t('ztc.shared.defaults.teamRoster', 'Tell every employee who is on the team')}
            description={t(
              'ztc.shared.defaults.teamRosterDesc',
              'Helps every employee know teammate names and specialties for @mentions and handoffs.'
            )}
            checked={defaults.injectTeamRoster !== false}
            disabled={controlsDisabled}
            onChange={() => void patch({ injectTeamRoster: defaults.injectTeamRoster === false })}
          />
          <SettingsSwitchRow
            className="gap-x-6"
            label={t('ztc.shared.defaults.hostMcp', 'Use the tools of this computer')}
            description={t(
              'ztc.shared.defaults.hostMcpDesc',
              'New employees can use every tool service that is on under Models & Tools → Tools. You can turn tools off for a single employee.'
            )}
            checked={defaults.defaultHostMcpEnabled !== false}
            disabled={controlsDisabled}
            onChange={() =>
              void patch({ defaultHostMcpEnabled: defaults.defaultHostMcpEnabled === false })
            }
          />
          <ZtcToolEntranceSwitch
            checked={defaults.toolEntranceEnabled === true}
            disabled={controlsDisabled}
            onChange={(toolEntranceEnabled) => void patch({ toolEntranceEnabled })}
          />
          <SettingsSwitchRow
            className="gap-x-6"
            label={t('ztc.shared.defaults.googleDefault', 'Share Host Google accounts by default')}
            description={t(
              'ztc.shared.defaults.googleDefaultDesc',
              'New employees automatically share signed-in local Google services (Gmail / Calendar / Drive).'
            )}
            checked={defaults.defaultGoogleEnabled !== false}
            disabled={controlsDisabled}
            onChange={() =>
              void patch({ defaultGoogleEnabled: defaults.defaultGoogleEnabled === false })
            }
          />
          <SettingsSwitchRow
            className="gap-x-6"
            label={t(
              'ztc.shared.defaults.linkAllProjects',
              'Auto-link all local projects’ skills on new bots'
            )}
            description={t(
              'ztc.shared.defaults.linkAllProjectsDesc',
              'New employees automatically use skills found in your local projects.'
            )}
            checked={defaults.linkAllLocalProjects === true}
            disabled={controlsDisabled}
            onChange={() =>
              void patch({ linkAllLocalProjects: defaults.linkAllLocalProjects !== true })
            }
          />
        </DefaultsCard>
      </div>

      <ZtcSharedWebAccessSection
        defaults={defaults}
        disabled={controlsDisabled}
        isLocalHost={isLocalHost}
        onPatch={patch}
      />

      {!defaults.linkAllLocalProjects && localRepos.length > 0 ? (
        <ZtcSharedDefaultsProjectsSection
          repos={localRepos}
          selectedProjects={selectedProjects}
          disabled={controlsDisabled}
          onToggle={toggleProject}
        />
      ) : null}
    </div>
  )
}
