import { describe, expect, it } from 'vitest'
import {
  filterCloudCompatCmdJActions,
  filterCloudCompatSettingsSections,
  PELAGO_CLOUD_ONLY_SETTINGS_SECTION_IDS
} from './pelago-cloud-compat-settings-quarantine'
import { buildCapabilitySettingsSections } from './settings-navigation-capability-sections'
import { getAppearancePaneSearchEntries, getTitlebarEntries } from '../appearance/appearance-search'
import { getMobileSettingsPaneSearchEntries } from '../mobile/mobile-settings-search'
import { getAutomationsSettingsSearchEntries } from '../automations/automations-settings-search'
import { getArtifactsSettingsSearchEntries } from '../artifacts/artifacts-settings-search'
import { getPrivacyPaneSearchEntries } from '../privacy/privacy-search'

describe('pelago cloud-compat settings quarantine', () => {
  const sampleSections = [
    { id: 'models' },
    { id: 'general' },
    { id: 'orca-account' },
    { id: 'automations' },
    { id: 'artifacts' },
    { id: 'share-skills' },
    { id: 'shared-links' },
    { id: 'privacy' },
    { id: 'plugins' }
  ]

  it('excludes cloud-only settings panes when pelagoCloudCompatEnabled is false', () => {
    const filtered = filterCloudCompatSettingsSections(sampleSections, false)
    const ids = filtered.map((section) => section.id)

    expect(ids).toEqual(['models', 'general', 'automations', 'privacy'])
    for (const quarantinedId of PELAGO_CLOUD_ONLY_SETTINGS_SECTION_IDS) {
      expect(ids).not.toContain(quarantinedId)
    }
  })

  it('retains all settings panes when pelagoCloudCompatEnabled is true', () => {
    const filtered = filterCloudCompatSettingsSections(sampleSections, true)
    expect(filtered.map((section) => section.id)).toEqual(
      sampleSections.map((section) => section.id)
    )
  })

  it('filters cloud-only Ctrl+K quick actions while preserving local artifacts', () => {
    const actions = [
      { id: 'pelago-open-home' },
      { id: 'pelago-open-artifacts' },
      { id: 'pelago-open-plugins' }
    ]

    expect(filterCloudCompatCmdJActions(actions, false).map((action) => action.id)).toEqual([
      'pelago-open-home',
      'pelago-open-artifacts'
    ])
    expect(filterCloudCompatCmdJActions(actions, true).map((action) => action.id)).toEqual([
      'pelago-open-home',
      'pelago-open-artifacts',
      'pelago-open-plugins'
    ])
  })

  it('[E-P2-7] filters Cloud VM (ephemeral-vms) and OpenAI transcription (voice-speech-model) targets when pelagoCloudCompatEnabled is false', () => {
    const sections = [
      {
        id: 'experimental',
        searchEntries: [
          { title: 'Cloud VM', targetSectionId: 'ephemeral-vms' },
          { title: 'WSL hosts', targetSectionId: 'wsl-hosts' }
        ]
      },
      {
        id: 'voice',
        searchEntries: [
          { title: 'Dictation mode', targetSectionId: 'voice-dictation-mode' },
          { title: 'OpenAI transcription', targetSectionId: 'voice-speech-model' }
        ]
      }
    ]
    const standalone = filterCloudCompatSettingsSections(sections, false)
    expect(standalone[0]?.searchEntries?.map((e) => e.targetSectionId)).toEqual(['wsl-hosts'])
    expect(standalone[1]?.searchEntries?.map((e) => e.targetSectionId)).toEqual([
      'voice-dictation-mode'
    ])

    const cloudEnabled = filterCloudCompatSettingsSections(sections, true)
    expect(cloudEnabled[0]?.searchEntries?.map((e) => e.targetSectionId)).toEqual([
      'ephemeral-vms',
      'wsl-hosts'
    ])
    expect(cloudEnabled[1]?.searchEntries?.map((e) => e.targetSectionId)).toEqual([
      'voice-dictation-mode',
      'voice-speech-model'
    ])
  })
})

describe('buildCapabilitySettingsSections voice copy', () => {
  it('describes voice dictation honestly without promising on-device local speech models', () => {
    const sections = buildCapabilitySettingsSections({
      isMac: false,
      isWindows: true,
      isLocalWindowsHost: true,
      isWindowsTerminalHost: true,
      isWebClient: false,
      botsEnabled: true,
      hostQueuesMessages: false,
      typedChatPermissions: false,
      managedBrowserCreationEnabled: true,
      mobileEmulatorCreationEnabled: true,
      showWorkspaceCardLayout: true,
      worktreeCardStyleInSettings: false,
      floatingWorkspaceInSettings: false,
      floatingWorkspaceShortcutsActive: false,
      isDev: false,
      optInOnlyExperiments: { agentDashboard: false, terminalAttention: false },
      isLinearConnected: false,
      accountSelfDeleteAvailable: false,
      mcpServersAvailable: false,
      repos: [],
      bots: []
    })

    const voice = sections.find((section) => section.id === 'voice')
    expect(voice).toBeDefined()
    expect(voice?.description).toBe('Voice dictation using configured speech API endpoints.')
    expect(voice?.description.toLowerCase()).not.toContain('on-device')
  })
})

describe('cleaned up settings search descriptors', () => {
  it('omits deleted Classic Rail switch entries from appearance, mobile, automations, and artifacts search', () => {
    expect(getTitlebarEntries()).toEqual([])
    expect(
      getAppearancePaneSearchEntries().some((entry) => /titlebar app name/i.test(entry.title))
    ).toBe(false)
    expect(
      getMobileSettingsPaneSearchEntries().some((entry) =>
        /show (orca|pelago) mobile button/i.test(entry.title)
      )
    ).toBe(false)
    expect(
      getAutomationsSettingsSearchEntries().some((entry) =>
        /show automations button/i.test(entry.title)
      )
    ).toBe(false)
    expect(
      getArtifactsSettingsSearchEntries().some((entry) =>
        /show artifacts button/i.test(entry.title)
      )
    ).toBe(false)
  })

  it('replaces stale telemetry opt-in/env search descriptors with honest local privacy entries', () => {
    const entries = getPrivacyPaneSearchEntries()
    const titles = entries.map((entry) => entry.title)
    const allKeywords = entries
      .flatMap((entry) => entry.keywords ?? [])
      .map((kw) => kw.toLowerCase())

    expect(titles).not.toContain('Share anonymous usage data')
    expect(titles).not.toContain('Telemetry environment variables')
    expect(allKeywords).not.toContain('opt in')
    expect(allKeywords).not.toContain('opt out')
    expect(allKeywords).not.toContain('posthog')
    expect(titles).toContain('Anonymous usage telemetry')
    expect(titles).toContain('Diagnostics')
  })
})
