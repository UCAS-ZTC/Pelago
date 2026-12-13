// Splits Settings' 39+ sections into on-demand route chunks so opening Settings loads only the active section group.
import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsRenderContext } from './settings-render-context'
import { isBotsSettingsSection } from '../bots/bot-settings-section-ids'

type SettingsGroupProps = {
  context: SettingsRenderContext
  t: Translate
}

const CAPABILITY_SECTIONS = new Set([
  'models',
  'agents',
  'mcp-servers',
  'accounts',
  'orchestration',
  'linear',
  'computer-use',
  'voice'
])

const SETUP_WORKFLOW_SECTIONS = new Set([
  'orca-account',
  'setup-guide',
  'general',
  'workspace-cleanup',
  'integrations',
  'mobile',
  'automations',
  'artifacts',
  'share-skills',
  'shared-links',
  'session-history'
])

const GIT_TASK_SECTIONS = new Set(['git', 'tasks'])

const INTERFACE_PRIMARY_SECTIONS = new Set([
  'terminal',
  'quick-commands',
  'browser',
  'mobile-emulator',
  'floating-workspace'
])

const INTERFACE_SECONDARY_SECTIONS = new Set([
  'appearance',
  'chat',
  'input',
  'notifications',
  'shortcuts',
  'stats'
])

const REMOTE_SECURITY_SECTIONS = new Set(['servers', 'ssh', 'developer-permissions', 'privacy'])

const ADVANCED_SECTIONS = new Set(['advanced', 'dev', 'experimental', 'plugins'])

const CapabilitySettingsGroup = lazy(() =>
  import('./settings-capability-section-renderers').then((m) => ({
    default: function CapabilitySettingsGroupInner({ context, t }: SettingsGroupProps) {
      const id = context.model.activeSectionId
      if (id === 'models') {
        return m.renderModelsSettingsSection(context, t)
      }
      if (id === 'agents') {
        return m.renderAgentsSettingsSection(context, t)
      }
      if (id === 'mcp-servers') {
        return m.renderMcpServersSettingsSection(context, t)
      }
      if (id === 'accounts') {
        return m.renderAccountsSettingsSection(context, t)
      }
      if (id === 'orchestration') {
        return m.renderOrchestrationSettingsSection(context, t)
      }
      if (id === 'linear') {
        return m.renderLinearSettingsSection(context, t)
      }
      return m.renderDesktopCapabilitySettingsSections(context, t)
    }
  }))
)

const SetupWorkflowSettingsGroup = lazy(() =>
  import('./settings-setup-workflow-section-renderers').then((m) => ({
    default: function SetupWorkflowSettingsGroupInner({ context, t }: SettingsGroupProps) {
      const id = context.model.activeSectionId
      if (id === 'orca-account') {
        return m.renderOrcaAccountSettingsSection(context, t)
      }
      if (id === 'setup-guide') {
        return m.renderSetupGuideSettingsSection(context, t)
      }
      if (id === 'general') {
        return m.renderGeneralSettingsSection(context, t)
      }
      if (id === 'workspace-cleanup') {
        return m.renderWorkspaceCleanupSettingsSection(context, t)
      }
      if (id === 'integrations') {
        return m.renderIntegrationsSettingsSection(context, t)
      }
      if (id === 'mobile') {
        return m.renderMobileSettingsSection(context, t)
      }
      if (id === 'automations') {
        return m.renderAutomationsSettingsSection(context, t)
      }
      if (id === 'artifacts') {
        return m.renderArtifactsSettingsSection(context, t)
      }
      if (id === 'share-skills') {
        return m.renderShareSkillsSettingsSection(context, t)
      }
      if (id === 'shared-links') {
        return m.renderSharedLinksSettingsSection(context, t)
      }
      return m.renderSessionHistorySettingsSection(context, t)
    }
  }))
)

const GitTaskSettingsGroup = lazy(() =>
  import('./settings-git-task-section-renderers').then((m) => ({
    default: function GitTaskSettingsGroupInner({ context, t }: SettingsGroupProps) {
      const { activeSectionId, hasUnsavedCommitPromptChanges, hasUnsavedBranchPromptChanges } =
        context.model
      const showGit =
        activeSectionId === 'git' || hasUnsavedCommitPromptChanges || hasUnsavedBranchPromptChanges
      return (
        <>
          {showGit ? m.renderGitSettingsSection(context, t) : null}
          {activeSectionId === 'tasks' ? m.renderTasksSettingsSection(context, t) : null}
        </>
      )
    }
  }))
)

const InterfacePrimarySettingsGroup = lazy(() =>
  import('./settings-interface-primary-section-renderers').then((m) => ({
    default: function InterfacePrimarySettingsGroupInner({ context, t }: SettingsGroupProps) {
      const id = context.model.activeSectionId
      if (id === 'terminal') {
        return m.renderTerminalSettingsSection(context, t)
      }
      if (id === 'quick-commands') {
        return m.renderQuickCommandsSettingsSection(context, t)
      }
      if (id === 'browser') {
        return m.renderBrowserSettingsSection(context, t)
      }
      if (id === 'mobile-emulator') {
        return m.renderMobileEmulatorSettingsSection(context, t)
      }
      return m.renderFloatingWorkspaceSettingsSection(context, t)
    }
  }))
)

const InterfaceSecondarySettingsGroup = lazy(() =>
  import('./settings-interface-secondary-section-renderers').then((m) => ({
    default: function InterfaceSecondarySettingsGroupInner({ context, t }: SettingsGroupProps) {
      const { activeSectionId: id, hasUnsavedChatPromptChanges } = context.model
      // Keep ChatSettingsSection in fixed child slot 0 while dirty so deep links cannot drop unsaved drafts.
      const showChat = id === 'chat' || hasUnsavedChatPromptChanges
      return (
        <>
          {showChat ? m.renderChatSettingsSection(context) : null}
          {id === 'appearance' ? m.renderAppearanceSettingsSection(context, t) : null}
          {id === 'input' ? m.renderInputSettingsSection(context, t) : null}
          {id === 'notifications' ? m.renderNotificationsSettingsSection(context, t) : null}
          {id === 'shortcuts' ? m.renderShortcutsSettingsSection(context, t) : null}
          {id === 'stats' ? m.renderStatsSettingsSection(context, t) : null}
        </>
      )
    }
  }))
)

const RemoteSecuritySettingsGroup = lazy(() =>
  import('./settings-remote-security-section-renderers').then((m) => ({
    default: function RemoteSecuritySettingsGroupInner({ context, t }: SettingsGroupProps) {
      const id = context.model.activeSectionId
      if (id === 'servers') {
        return m.renderServersSettingsSection(context, t)
      }
      if (id === 'ssh') {
        return m.renderSshSettingsSection(context, t)
      }
      if (id === 'developer-permissions') {
        return m.renderDeveloperPermissionsSettingsSection(context, t)
      }
      return m.renderPrivacySettingsSection(context, t)
    }
  }))
)

const AdvancedSettingsGroup = lazy(() =>
  import('./settings-advanced-section-renderers').then((m) => ({
    default: function AdvancedSettingsGroupInner({ context, t }: SettingsGroupProps) {
      const id = context.model.activeSectionId
      if (id === 'advanced') {
        return m.renderAdvancedSettingsSection(context, t)
      }
      if (id === 'dev') {
        return m.renderDevSettingsSection(context, t)
      }
      if (id === 'experimental') {
        return m.renderExperimentalSettingsSection(context, t)
      }
      return m.renderPluginsSettingsSection(context)
    }
  }))
)

const BotsSettingsGroup = lazy(() =>
  import('../bots/settings-bots-section-renderer').then((m) => ({
    default: function BotsSettingsGroupInner({ context }: SettingsGroupProps) {
      return <>{m.renderBotsSettingsSections(context)}</>
    }
  }))
)

const ProjectSettingsGroup = lazy(() =>
  import('./settings-project-section-renderer').then((m) => ({
    default: function ProjectSettingsGroupInner({ context, t }: SettingsGroupProps) {
      return <>{m.renderProjectSettingsSections(context, t)}</>
    }
  }))
)

export function ActiveSettingsSectionContent({
  context,
  t
}: SettingsGroupProps): React.JSX.Element {
  const {
    activeSectionId,
    hasUnsavedCommitPromptChanges,
    hasUnsavedBranchPromptChanges,
    hasUnsavedChatPromptChanges
  } = context.model

  // Fixed sibling slots + isolated Suspense boundaries keep dirty Git/Chat drafts mounted across deep links.
  const mountGitTaskGroup =
    GIT_TASK_SECTIONS.has(activeSectionId) ||
    hasUnsavedCommitPromptChanges ||
    hasUnsavedBranchPromptChanges
  const mountInterfaceSecondaryGroup =
    INTERFACE_SECONDARY_SECTIONS.has(activeSectionId) || hasUnsavedChatPromptChanges

  let otherActiveGroup: React.JSX.Element | null = null
  if (CAPABILITY_SECTIONS.has(activeSectionId)) {
    otherActiveGroup = <CapabilitySettingsGroup context={context} t={t} />
  } else if (SETUP_WORKFLOW_SECTIONS.has(activeSectionId)) {
    otherActiveGroup = <SetupWorkflowSettingsGroup context={context} t={t} />
  } else if (INTERFACE_PRIMARY_SECTIONS.has(activeSectionId)) {
    otherActiveGroup = <InterfacePrimarySettingsGroup context={context} t={t} />
  } else if (REMOTE_SECURITY_SECTIONS.has(activeSectionId)) {
    otherActiveGroup = <RemoteSecuritySettingsGroup context={context} t={t} />
  } else if (ADVANCED_SECTIONS.has(activeSectionId)) {
    otherActiveGroup = <AdvancedSettingsGroup context={context} t={t} />
  } else if (isBotsSettingsSection(activeSectionId)) {
    otherActiveGroup = <BotsSettingsGroup context={context} t={t} />
  } else if (activeSectionId.startsWith('repo-') || activeSectionId.startsWith('group-')) {
    otherActiveGroup = <ProjectSettingsGroup context={context} t={t} />
  }

  return (
    <>
      <Suspense fallback={null}>
        {mountGitTaskGroup ? <GitTaskSettingsGroup context={context} t={t} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountInterfaceSecondaryGroup ? (
          <InterfaceSecondarySettingsGroup context={context} t={t} />
        ) : null}
      </Suspense>
      <Suspense fallback={null}>{otherActiveGroup}</Suspense>
    </>
  )
}
