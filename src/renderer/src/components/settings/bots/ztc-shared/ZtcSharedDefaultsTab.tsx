// Settings -> Bots -> Shared Bot Hub -> Skills & New Bot Defaults tab.
import React, { useState } from 'react'
import { toast } from 'sonner'
import { Checkbox } from '@/components/ui/checkbox'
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
import { ZtcSharedDefaultsSkillsPool } from './ZtcSharedDefaultsSkillsPool'

const FOLLOW_HOST_VALUE = '__follow_host__'
const SAME_AS_CHATS_VALUE = '__same_as_chats__'

function isDegenerateRepoLabel(value: string | undefined): boolean {
  const trimmed = value?.trim() ?? ''
  return !trimmed || trimmed === '.' || trimmed === '..'
}

export function formatRepoSkillLabel(repo: { id: string; displayName?: string; path: string }): string {
  if (!isDegenerateRepoLabel(repo.displayName)) {
    return repo.displayName!.trim()
  }
  const lastSegment = repo.path
    .split(/[\\/]+/)
    .findLast((segment) => segment && segment !== '.' && segment !== '..')
  if (lastSegment) {
    const cleaned = lastSegment.endsWith('.git') ? lastSegment.slice(0, -4) : lastSegment
    return isDegenerateRepoLabel(cleaned) ? lastSegment : cleaned
  }
  return repo.id
}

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

  const patch = async (updates: Partial<ZtcSharedBotDefaults>): Promise<void> => {
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const saved = await saveZtcSharedDefaults(updates, target)
          onUpdated(saved.defaults)
          toast.success(t('ztc.shared.defaults.saved', 'Shared bot defaults saved'))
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
  }

  const toggleProject = (repoId: string, checked: boolean): void => {
    const next = new Set(selectedProjects)
    if (checked) { next.add(repoId) } else { next.delete(repoId) }
    void patch({ defaultSkillProjects: [...next] })
  }

  return (
    <div className="space-y-5">
      <ZtcSharedDefaultsSkillsPool
        folder={folder}
        sharedSkills={sharedSkills}
        isLocalHost={isLocalHost}
        offline={offline}
        onSkillsChanged={onSkillsChanged}
      />

      <div
        className={
          frameless
            ? 'divide-y divide-border border-t border-border pt-1'
            : 'divide-y divide-border rounded-lg border border-border bg-background px-3'
        }
      >
        <div className="grid grid-cols-1 divide-y divide-border @[72rem]/team-pane:grid-cols-2 @[72rem]/team-pane:gap-x-8 @[72rem]/team-pane:divide-y-0">
          <SettingsRow
            className="gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border"
            label={t('ztc.shared.defaults.defaultAgent', 'Default agent for new bots')}
            description={t(
              'ztc.shared.defaults.defaultAgentDesc',
              'Used when creating bots via dialog, templates, proposals, or CLI without an explicit agent.'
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
                  aria-label={t('ztc.shared.defaults.defaultAgent', 'Default agent for new bots')}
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
            className="gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border"
            label={t('ztc.shared.defaults.defaultPermission', 'Default permission mode')}
            description={t(
              'ztc.shared.defaults.defaultPermissionDesc',
              'Applied to newly created bots when no explicit mode is selected.'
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

        <div className="grid grid-cols-1 divide-y divide-border @[72rem]/team-pane:grid-cols-2 @[72rem]/team-pane:gap-x-8 @[72rem]/team-pane:divide-y-0">
          <SettingsSwitchRow
            className="gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border/70"
            label={t('ztc.shared.defaults.teamRoster', 'Inject compact Team Roster into every bot')}
            description={t(
              'ztc.shared.defaults.teamRosterDesc',
              'Includes active teammate names and specialties in each bot’s prompt for effortless @mention & handoff collaboration.'
            )}
            checked={defaults.injectTeamRoster !== false}
            disabled={controlsDisabled}
            onChange={() => void patch({ injectTeamRoster: defaults.injectTeamRoster === false })}
          />

          <SettingsSwitchRow
            className="gap-x-8 @[72rem]/team-pane:border-b @[72rem]/team-pane:border-border/70"
            label={t('ztc.shared.defaults.hostMcp', 'Share Host MCP Servers by default')}
            description={t(
              'ztc.shared.defaults.hostMcpDesc',
              'Newly created bots inherit all enabled Settings -> MCP Servers (can still mute per bot).'
            )}
            checked={defaults.defaultHostMcpEnabled !== false}
            disabled={controlsDisabled}
            onChange={() =>
              void patch({ defaultHostMcpEnabled: defaults.defaultHostMcpEnabled === false })
            }
          />

          <SettingsSwitchRow
            className="gap-x-8"
            label={t('ztc.shared.defaults.googleDefault', 'Share Host Google accounts by default')}
            description={t(
              'ztc.shared.defaults.googleDefaultDesc',
              'Newly created bots inherit signed-in host Google accounts (Gmail, Calendar, Drive).'
            )}
            checked={defaults.defaultGoogleEnabled !== false}
            disabled={controlsDisabled}
            onChange={() =>
              void patch({ defaultGoogleEnabled: defaults.defaultGoogleEnabled === false })
            }
          />

          <SettingsSwitchRow
            className="gap-x-8"
            label={t(
              'ztc.shared.defaults.linkAllProjects',
              'Auto-link all local projects’ skills on new bots'
            )}
            description={t(
              'ztc.shared.defaults.linkAllProjectsDesc',
              'Automatically attach every local repo’s .agents/skills and .claude/skills to newly created bots.'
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
                  'Inherit Shared Global Instructions & Memory by default'
                )}
                description={t(
                  'ztc.shared.defaults.inheritSoulMemoryDesc',
                  'Newly created bots automatically load shared SOUL.md and MEMORY.md.'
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
                  'Newly created bots automatically link skills placed in the shared skills pool.'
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

        {!defaults.linkAllLocalProjects && localRepos.length > 0 ? (
          <div className="space-y-2 py-3">
            <div>
              <p className="text-sm font-medium text-foreground">
                {t('ztc.shared.defaults.defaultSkillProjects', 'Default skill projects')}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  'ztc.shared.defaults.defaultSkillProjectsDesc',
                  'Specific local projects whose skills are attached to every newly created bot.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {localRepos.map((repo) => {
                const checked = selectedProjects.has(repo.id)
                return (
                  <label
                    key={repo.id}
                    title={repo.path}
                    className={
                      checked
                        ? 'flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-lg border border-primary/50 bg-accent/60 px-2.5 py-1.5 text-xs font-medium text-accent-foreground transition-colors'
                        : 'flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-lg border border-input bg-muted/30 px-2.5 py-1.5 text-xs text-foreground transition-colors hover:bg-muted/55'
                    }
                  >
                    <Checkbox
                      checked={checked}
                      disabled={controlsDisabled}
                      onCheckedChange={(value) => toggleProject(repo.id, value === true)}
                    />
                    <span className="truncate">{formatRepoSkillLabel(repo)}</span>
                  </label>
                )
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
