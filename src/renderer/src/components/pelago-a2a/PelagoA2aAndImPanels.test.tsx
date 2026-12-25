// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getDefaultWorkspaceCleanupRules } from '../../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type * as ImBridgeClient from '../pelago-im-bridge/pelago-im-bridge-client'

const mocks = vi.hoisted(() => ({
  a2aSnapshot: {
    snapshot: null as unknown,
    loading: false,
    unsupported: false,
    error: null as string | null,
    refresh: vi.fn(async () => undefined)
  },
  imRpc: vi.fn()
}))

vi.mock('./pelago-a2a-client', () => ({
  usePelagoA2aSnapshot: () => mocks.a2aSnapshot
}))
vi.mock('../pelago-pipelines/pelago-pipelines-client', () => ({
  usePelagoPipelinesData: () => ({
    pipelines: [],
    runs: [],
    loading: false,
    refresh: vi.fn(async () => undefined)
  })
}))
vi.mock('../pelago-im-bridge/pelago-im-bridge-client', async (importOriginal) => {
  const actual = await importOriginal<typeof ImBridgeClient>()
  return {
    ...actual,
    fetchImBridgeSnapshot: (...args: unknown[]) => mocks.imRpc(...args)
  }
})
vi.mock('@/lib/bot-catalog', () => ({
  useHostBots: () => []
}))
vi.mock('@/runtime/hosts/capabilities/windows-terminal-capabilities', () => ({
  useWindowsTerminalCapabilities: () => ({
    wslAvailable: true,
    wslDistros: [],
    pwshAvailable: true,
    gitBashAvailable: true,
    hostPlatform: 'win32',
    isLoading: false
  })
}))

import { PelagoA2aPanel } from './PelagoA2aPanel'
import { PelagoA2aPeersCard } from './PelagoA2aPeersCard'
import { PelagoA2aTokensSection } from './PelagoA2aTokensSection'
import { PelagoImBridgePanel } from '../pelago-im-bridge/PelagoImBridgePanel'
import { PelagoImFeishuCard } from '../pelago-im-bridge/PelagoImFeishuCard'
import { PelagoImTelegramCard } from '../pelago-im-bridge/PelagoImTelegramCard'
import { PelagoModelTierSlotsSection } from '../settings/bots/ztc-shared/PelagoModelTierSlotsSection'
import { CsvTableToolbar } from '../editor/csv/editing/CsvTableToolbar'
import { WslCliRegistration } from '../settings/cli/install/WslCliRegistration'
import { WorkspaceCleanupAutomaticSection } from '../settings/workspace-cleanup/workspace-cleanup-automatic-section'
import {
  defaultImBridgePushSubscriptions,
  type ImBridgeSnapshot
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { PelagoModelPolicy } from '../../../../shared/ztc-bots/pelago-model-registry-schema'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.a2aSnapshot = {
    snapshot: null,
    loading: false,
    unsupported: false,
    error: null,
    refresh: vi.fn(async () => undefined)
  }
})

afterEach(() => {
  cleanup()
})

describe('[R1-52] A2A & IM Bridge local_desktop_only banners & scoped cleanup badge', () => {
  it('shows graceful local_desktop_only notice and offline refresh tooltip in PelagoA2aPanel', () => {
    mocks.a2aSnapshot.error = 'local_desktop_only: manage on host desktop'
    render(
      <PelagoA2aPanel
        hostId={LOCAL_EXECUTION_HOST_ID}
        target={{ kind: 'environment', environmentId: 'env-1' }}
        offline
      />
    )

    expect(document.querySelector('[data-pelago-local-desktop-only-banner]')).not.toBeNull()
    const refreshBtn = screen.getByRole('button', { name: /Refresh/i }) as HTMLButtonElement
    expect(refreshBtn.disabled).toBe(true)
    expect(refreshBtn.title).toMatch(/offline/i)
  })

  it('shows graceful local_desktop_only notice in PelagoImBridgePanel', async () => {
    mocks.imRpc.mockRejectedValueOnce(new Error('local_desktop_only'))
    render(
      <PelagoImBridgePanel
        hostId={LOCAL_EXECUTION_HOST_ID}
        target={{ kind: 'environment', environmentId: 'env-1' }}
      />
    )
    expect(
      await screen.findByText(/only be managed directly on that desktop machine/i)
    ).toBeTruthy()
    expect(document.querySelector('[data-pelago-local-desktop-only-banner]')).not.toBeNull()
  })

  it('shows scoped automatic cleanup badge when primary rules are off and only automation workers are on', () => {
    const defaults = getDefaultWorkspaceCleanupRules()
    const scopedOnlyRules = {
      ...defaults,
      merged: { ...defaults.merged, enabled: false },
      unchanged: { ...defaults.unchanged, enabled: false },
      inactive: { ...defaults.inactive, enabled: false },
      automationRuns: { ...defaults.automationRuns, enabled: true },
      orchestrationWorkers: { ...defaults.orchestrationWorkers, enabled: false },
      botWorkspaces: { ...defaults.botWorkspaces, enabled: false }
    }

    render(
      <WorkspaceCleanupAutomaticSection
        anyRuleOn
        rules={scopedOnlyRules}
        report={null}
        readAt={Date.now()}
        cleaningUp={false}
        showRules
        onCleanUpNow={vi.fn()}
      >
        <div />
      </WorkspaceCleanupAutomaticSection>
    )
    expect(screen.getByText('On (automation workers only)')).toBeTruthy()
  })
})

const emptyImSnapshot: ImBridgeSnapshot = {
  feishu: {
    enabled: false,
    domain: 'feishu',
    appId: '',
    hasSecret: false,
    allowPrivateNetwork: false,
    useSystemProxy: true,
    briefingTime: '09:00',
    pushSubscriptions: defaultImBridgePushSubscriptions(),
    pairedOwner: null
  },
  telegram: {
    enabled: false,
    hasSecret: false,
    allowPrivateNetwork: false,
    useSystemProxy: true,
    briefingTime: '09:00',
    pushSubscriptions: defaultImBridgePushSubscriptions(),
    pairedOwner: null
  },
  statuses: {
    feishu: {
      channel: 'feishu',
      enabled: false,
      configured: false,
      state: 'disabled',
      pairedOwner: null,
      activePairing: null
    },
    telegram: {
      channel: 'telegram',
      enabled: false,
      configured: false,
      state: 'disabled',
      pairedOwner: null,
      activePairing: null
    }
  },
  vaultProtected: false,
  recoveredFromBackup: false
}

describe('[R2-33] A2A 3-row reflow & disabled-control hover Tooltips across core views', () => {
  it('reflows PelagoA2aPeersCard into 3 rows (full-width Bearer Token) and adds hover Tooltip on disabled Add Peer', () => {
    render(
      <PelagoA2aPeersCard
        peers={[]}
        target={{ kind: 'local' }}
        offline={false}
        onChanged={vi.fn()}
      />
    )

    const tokenInput = screen.getByPlaceholderText(/Bearer Token/i)
    expect(tokenInput.className).toContain('w-full')
    expect(tokenInput.parentElement?.querySelector('button')).toBeNull()

    const addPeerBtn = screen.getByRole('button', { name: /Add Peer/i }) as HTMLButtonElement
    expect(addPeerBtn.disabled).toBe(true)
    expect(addPeerBtn.closest('span[title]')?.getAttribute('title')).toBe(
      'Enter both the peer name and Agent Card URL first.'
    )
  })

  it('adds hover Tooltip on disabled Mint Token in PelagoA2aTokensSection', () => {
    render(
      <PelagoA2aTokensSection
        tokens={[]}
        tokenLabel=""
        visibleMintedToken={null}
        cardUrl={null}
        endpointUrl={null}
        exposedSkills={[]}
        busy={false}
        offline={false}
        onTokenLabelChange={vi.fn()}
        onMintToken={vi.fn()}
        onDismissMinted={vi.fn()}
        onCopyText={vi.fn()}
        onRevokeToken={vi.fn()}
      />
    )

    const mintBtn = screen.getByRole('button', { name: /Mint Token/i }) as HTMLButtonElement
    expect(mintBtn.disabled).toBe(true)
    expect(mintBtn.closest('span[title]')?.getAttribute('title')).toBe(
      'Enter a token label and select at least one allowed skill.'
    )
  })

  it('adds hover Tooltips on disabled Feishu and Telegram enable switches', () => {
    render(
      <>
        <PelagoImFeishuCard
          snapshot={emptyImSnapshot}
          bots={[]}
          activePairing={null}
          busy={false}
          onUpdate={vi.fn(async () => true)}
          onStartPairing={vi.fn()}
          onRevokePairing={vi.fn()}
          onTestSend={vi.fn()}
          onSendBriefingNow={vi.fn()}
          onReconnect={vi.fn()}
        />
        <PelagoImTelegramCard
          snapshot={emptyImSnapshot}
          bots={[]}
          activePairing={null}
          busy={false}
          onUpdate={vi.fn(async () => true)}
          onStartPairing={vi.fn()}
          onRevokePairing={vi.fn()}
          onTestSend={vi.fn()}
          onSendBriefingNow={vi.fn()}
          onReconnect={vi.fn()}
        />
      </>
    )

    const feishuSwitch = screen.getByRole('switch', { name: /Enable Feishu channel/i })
    expect(feishuSwitch.closest('span[title]')?.getAttribute('title')).toBe(
      'Save valid channel credentials before enabling this IM channel.'
    )
    expect(feishuSwitch.className).toContain('disabled:pointer-events-none')

    const telegramSwitch = screen.getByRole('switch', { name: /Enable Telegram channel/i })
    expect(telegramSwitch.closest('span[title]')?.getAttribute('title')).toBe(
      'Save valid channel credentials before enabling this IM channel.'
    )
    expect(telegramSwitch.className).toContain('disabled:pointer-events-none')
  })

  it('adds hover Tooltip on disabled Reset defaults in PelagoModelTierSlotsSection', () => {
    const emptyPolicy: PelagoModelPolicy = {
      tierChains: {},
      specialtyChains: {}
    }
    render(
      <PelagoModelTierSlotsSection
        entries={[]}
        policy={emptyPolicy}
        busy={false}
        hasOverrides={false}
        onUpdatePolicy={vi.fn()}
        onAutoRecommend={vi.fn()}
        onExportJson={vi.fn()}
        onImportJson={vi.fn()}
        onRequestResetAll={vi.fn()}
      />
    )

    const resetBtn = screen.getByRole('button', { name: /Reset defaults/i }) as HTMLButtonElement
    expect(resetBtn.disabled).toBe(true)
    expect(resetBtn.closest('span[title]')?.getAttribute('title')).toBe(
      'All model tiers are already using default routing policies.'
    )
  })

  it('adds hover Tooltips on disabled CSV toolbar cell buttons when no cell is selected', () => {
    render(
      <CsvTableToolbar
        selection={null}
        getSelectedRows={() => []}
        sourceRow={0}
        sourceRowCount={2}
        columnCount={3}
        filter=""
        sort={null}
        saving={false}
        canEdit
        canSave={false}
        onFilter={vi.fn()}
        onSort={vi.fn()}
        onApply={() => true}
        onEdit={vi.fn()}
        onSave={vi.fn()}
        onCopy={vi.fn()}
        onPaste={vi.fn()}
      />
    )

    for (const label of [/Edit cell/i, /^Copy$/i, /^Paste$/i]) {
      const btn = screen.getByRole('button', { name: label }) as HTMLButtonElement
      expect(btn.disabled).toBe(true)
      expect(btn.closest('span[title]')?.getAttribute('title')).toBe('Select a table cell first.')
    }
  })

  it('adds hover Tooltip on disabled WSL CLI switch when WSL is unsupported', async () => {
    Object.assign(window, {
      api: {
        ...window.api,
        cli: {
          getWslInstallStatus: vi.fn(async () => ({
            state: 'unsupported',
            supported: false,
            commandName: 'pelago',
            commandPath: null,
            launcherPath: null,
            currentTarget: null,
            detail: 'No WSL distribution is available.'
          }))
        },
        terminal: {
          getWindowsCapabilities: vi.fn(async () => ({
            wslAvailable: true,
            wslDistros: [],
            shells: []
          }))
        }
      }
    })

    render(<WslCliRegistration currentPlatform="win32" />)
    await vi.waitFor(() => {
      const wslSwitch = screen.getByRole('switch', { name: /WSL shell command/i })
      expect(wslSwitch.closest('span[title]')?.getAttribute('title')).toBe(
        'No available WSL distribution was detected on this host.'
      )
    })
  })
})
