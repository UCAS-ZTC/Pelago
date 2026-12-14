// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import pelagoEn from '../../../../../shared/i18n/pelago-en.json'
import pelagoZhHant from '../../../../../shared/i18n/pelago-zh-Hant.json'
import pelagoZh from '../../../../../shared/i18n/pelago-zh.json'
import { agentSendDisabledReasonLabel } from '@/lib/agent-session/messaging/agent-send-disabled-reason-label'
import { getExperimentalPaneSearchEntries } from '../advanced/experimental-search'
import { getSidebarEntries } from '../appearance/appearance-sidebar-search'
import { getGeneralCliSearchEntries } from '../general/general-search'
import { VoiceSpeechModelSection } from '../voice/VoiceSpeechModelSection'
import { buildRemoteSettingsSections } from './settings-navigation-remote-sections'

const identityTranslate = (_key: string, fallback?: string) => fallback ?? _key

afterEach(() => {
  cleanup()
})

describe('v0.1.18 Batch A ghost search removal & copy audit', () => {
  it('omits retired sidebar button search entries and retired experimental search entries', () => {
    const sidebarTitles = getSidebarEntries().map((entry) => entry.title)
    expect(sidebarTitles).not.toContain('Show tasks button')
    expect(sidebarTitles).not.toContain('Show automations button')
    expect(sidebarTitles).not.toContain('Show Orca Mobile button')

    const expTitles = getExperimentalPaneSearchEntries({
      agentDashboard: false,
      terminalAttention: false
    }).map((entry) => entry.title.toLowerCase())
    expect(expTitles.some((title) => title.includes('rail'))).toBe(false)
    expect(expTitles.some((title) => title.includes('activity'))).toBe(false)
  })

  it('uses pelago/Pelago branding in General CLI search and omits cliSkill when external agents are disabled', () => {
    const defaultCliEntries = getGeneralCliSearchEntries({ hasExternalAgents: false })
    expect(defaultCliEntries).toHaveLength(1)
    expect(defaultCliEntries[0]?.title).toContain('pelago')
    expect(defaultCliEntries[0]?.description).toContain('Pelago CLI')

    const externalCliEntries = getGeneralCliSearchEntries({ hasExternalAgents: true })
    expect(externalCliEntries).toHaveLength(2)
    expect(externalCliEntries[1]?.title).toContain('Pelago')

    const remoteSections = buildRemoteSettingsSections(
      {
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
      },
      { title: 'Servers' },
      identityTranslate as never
    )
    expect(remoteSections.find((s) => s.id === 'servers')?.title).toBe('Remote Pelago Servers')
    expect(remoteSections.find((s) => s.id === 'plugins')?.description).toContain('Pelago plugins')
  })

  it('removes false Deepgram/ElevenLabs claims from VoiceSpeechModelSection and i18n overlays', () => {
    render(
      <VoiceSpeechModelSection
        voiceSettings={{
          enabled: false,
          sttModel: 'openai-gpt-transcribe',
          modelsDir: '',
          dictationLanguage: 'auto',
          dictationMode: 'toggle',
          dictationHoldToRecord: false,
          removeFillerWords: false,
          terminalConfirmBeforeInsert: false,
          openAiApiKeyConfigured: false,
          microphoneDeviceId: null,
          microphoneDeviceLabel: null,
          unloadModelAfterMinutes: null
        }}
        catalog={[]}
        modelStates={[]}
        ratingLanguage="en"
        setUpModelId={undefined}
        setUpPending={false}
        onSetUp={vi.fn()}
        onUpdateVoiceSettings={vi.fn()}
        onOpenCloudSetup={vi.fn()}
        onRefreshModelStates={vi.fn()}
        cloudSettings={null}
      />
    )
    fireEvent.click(screen.getByRole('radio', { name: 'On this computer' }))
    const noticeText =
      document.querySelector('[data-pelago-unbundled-speech-notice]')?.textContent ?? ''
    expect(noticeText).not.toContain('Deepgram')
    expect(noticeText).not.toContain('ElevenLabs')
    expect(noticeText).toContain('OpenAI')

    for (const catalog of [pelagoEn, pelagoZh, pelagoZhHant]) {
      expect(catalog.pelago.voice.unbundledLocalDesc).not.toContain('Deepgram')
      expect(catalog.pelago.voice.unbundledLocalDesc).not.toContain('ElevenLabs')
      expect(catalog.pelago.feedback.description).not.toContain('orca.dev')
      expect(catalog.pelago.crashReport.localOnlyNote).not.toContain('orca.dev')
      expect(catalog.auto.web.WebConnect['27393856e4']).toBe('pelago://pair?code=...')
      expect(catalog.auto.components.sidebar.AddRemoteHostDialog.pairingCodePlaceholder).toBe(
        'pelago://pair?code=...'
      )
      expect(catalog.auto.components.settings.RuntimeHostAccessForm.accessLinkPlaceholder).toBe(
        'pelago://pair?code=...'
      )
      expect(catalog.runtime.remoteServerPairingErrors.invalidPairingCode).toContain(
        'pelago://pair?...'
      )
    }
  })

  it('localizes both Pelago and legacy Orca host-update sentinels in agentSendDisabledReasonLabel', () => {
    expect(
      agentSendDisabledReasonLabel(
        'Update Pelago on this host to send to this agent',
        identityTranslate as never
      )
    ).toBe('Update Pelago on this host to send to this agent')
    expect(
      agentSendDisabledReasonLabel(
        'Update Orca on this host to send to this agent',
        identityTranslate as never
      )
    ).toBe('Update Pelago on this host to send to this agent')
  })
})
