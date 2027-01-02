// Settings -> Bots -> Shared Bot Hub -> Skills & New Bot Defaults tab.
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
import { getRepoRoutingConnectionId } from '../../../../../../shared/execution-host/execution-host'
import type {
  ZtcSharedBotDefaults,
  ZtcSharedSkillSummary
} from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { saveZtcSharedDefaults, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'
import {
  formatRepoSkillLabel,
  ZtcSharedDefaultsProjectsSection
} from './ZtcSharedDefaultsProjectsSection'
import { ZtcToolEntranceSwitch } from './ZtcToolEntranceSwitch'
import { ZtcSharedDefaultsSkillsPool } from './ZtcSharedDefaultsSkillsPool'
import { ZtcSharedWebAccessSection } from './ZtcSharedWebAccessSection'

export { formatRepoSkillLabel }

const FOLLOW_HOST_VALUE = '__follow_host__'
const SAME_AS_CHATS_VALUE = '__same_as_chats__'

export function ZtcSharedDefaultsTab({
  folder,
  defaults,
  sharedSkills,
  target,
  offline = false,
  frameless = false,
  hideInheritanceToggles = false,
  onUpdated,
  onSkillsChanged
}: {
  folder: string
  defaults: ZtcSharedBotDefaults
  sharedSkills: readonly ZtcSharedSkillSummary[]
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  frameless?: boolean
  hideInheritanceToggles?: boolean
  onUpdated: (next: ZtcSharedBotDefaults) => void
  onSkillsChanged?: () => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const controlsDisabled = saving || offline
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
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <ZtcSharedDefaultsSkillsPool
        folder={folder}
        sharedSkills={sharedSkills}
        isLocalHost={isLocalHost}
        offline={offline}
        defaults={defaults}
        target={target}
        onUpdated={onUpdated}
        onSkillsChanged={onSkillsChanged}
      />

      <section
        className={
          frameless
            ? 'flex flex-col gap-4'
            : 'divide-y divide-border rounded-xl border border-border bg-card px-4 pelago-surface-card'
        }
      >
        <div
          className={
            frameless
              ? 'space-y-2.5 rounded-xl border border-border bg-card p-4 pelago-surface-card'
              : 'divide-y divide-border'
          }
        >
          {frameless ? (
            <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
              {t('pelago.shared.defaults.coreTitle', 'Agent & Permissions')}
            </h3>
          ) : null}
          <div className="grid grid-cols-1 divide-y divide-border @[72rem]/team-pane:grid-cols-2 @[72rem]/team-pane:gap-x-8 @[72rem]/team-pane:divide-y-0">
          <SettingsRow
            className={
              frameless
                ? 'gap-x-8 py-1.5'
                : 'gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border'
            }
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
            className={
              frameless
                ? 'gap-x-8 py-1.5'
                : 'gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border'
            }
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
        </div>
        </div>

        <div
          className={
            frameless
              ? 'space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card'
              : 'divide-y divide-border'
          }
        >
          {frameless ? (
            <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
              {t('pelago.shared.defaults.integrationsTitle', 'Team Context & Integrations')}
            </h3>
          ) : null}
          <div
            className={
              frameless
                ? 'grid grid-cols-1 gap-2.5 @[72rem]/team-pane:grid-cols-2'
                : 'grid grid-cols-1 divide-y divide-border @[72rem]/team-pane:grid-cols-2 @[72rem]/team-pane:gap-x-8 @[72rem]/team-pane:divide-y-0'
            }
          >
          <SettingsSwitchRow
            className={
              frameless
                ? 'rounded-lg border border-border/70 bg-muted/20 px-3.5 py-2.5 pelago-inset-well'
                : 'gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border/70'
            }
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
            className={
              frameless
                ? 'rounded-lg border border-border/70 bg-muted/20 px-3.5 py-2.5 pelago-inset-well'
                : 'gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border/70'
            }
            label={t('ztc.shared.defaults.hostMcp', 'Share Host MCP Servers by default')}
            description={t(
              'ztc.shared.defaults.hostMcpDesc',
              'New employees can use every connected tool that is on under Automations → Integrations → Connected Tools. You can turn tools off for a single employee.'
            )}
            checked={defaults.defaultHostMcpEnabled !== false}
            disabled={controlsDisabled}
            onChange={() =>
              void patch({ defaultHostMcpEnabled: defaults.defaultHostMcpEnabled === false })
            }
          />

          <ZtcToolEntranceSwitch
            frameless={frameless}
            checked={defaults.toolEntranceEnabled === true}
            disabled={controlsDisabled}
            onChange={(toolEntranceEnabled) => void patch({ toolEntranceEnabled })}
          />

          <SettingsSwitchRow
            className={
              frameless
                ? 'rounded-lg border border-border/70 bg-muted/20 px-3.5 py-2.5 pelago-inset-well'
                : 'gap-x-8'
            }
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
            className={
              frameless
                ? 'rounded-lg border border-border/70 bg-muted/20 px-3.5 py-2.5 pelago-inset-well'
                : 'gap-x-8'
            }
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

          {!hideInheritanceToggles ? (
            <>
              <SettingsSwitchRow
                className="gap-x-8 @[72rem]/team-pane:border-t @[72rem]/team-pane:border-border/70"
                label={t(
                  'ztc.shared.defaults.inheritSoulMemory',
                  'New employees follow company rules and shared memory'
                )}
                description={t(
                  'ztc.shared.defaults.inheritSoulMemoryDesc',
                  'New employees automatically follow company rules and read shared memories.'
                )}
                checked={
                  defaults.defaultInheritSharedSoul !== false &&
                  defaults.defaultInheritSharedMemory !== false
                }
                disabled={controlsDisabled}
                onChange={() => {
                  const next = !(
                    defaults.defaultInheritSharedSoul !== false &&
                    defaults.defaultInheritSharedMemory !== false
                  )
                  void patch({
                    defaultInheritSharedSoul: next,
                    defaultInheritSharedMemory: next
                  })
                }}
              />

              <SettingsSwitchRow
                className="gap-x-8 @[72rem]/team-pane:border-t @[72rem]/team-pane:border-border/70"
                label={t(
                  'ztc.shared.defaults.inheritSkills',
                  'Inherit Shared Global Skills by default'
                )}
                description={t(
                  'ztc.shared.defaults.inheritSkillsDesc',
                  'New employees automatically use the company skills that are meant for them.'
                )}
                checked={defaults.defaultInheritSharedSkills !== false}
                disabled={controlsDisabled}
                onChange={() =>
                  void patch({
                    defaultInheritSharedSkills: defaults.defaultInheritSharedSkills === false
                  })
                }
              />
            </>
          ) : null}
        </div>
        </div>

        <ZtcSharedWebAccessSection
          defaults={defaults}
          frameless={frameless}
          disabled={controlsDisabled}
          isLocalHost={isLocalHost}
          onPatch={patch}
        />

        {!defaults.linkAllLocalProjects && localRepos.length > 0 ? (
          <ZtcSharedDefaultsProjectsSection
            repos={localRepos}
            selectedProjects={selectedProjects}
            frameless={frameless}
            disabled={controlsDisabled}
            onToggle={toggleProject}
          />
        ) : null}
      </section>
    </div>
  )
}
