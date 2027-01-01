// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { PELAGO_COMPANY_BLUEPRINTS } from './pelago-company-blueprints'

const mocks = vi.hoisted(() => ({
  createBot: vi.fn(),
  assignPelagoBotOrg: vi.fn(),
  savePelagoGovernanceSettings: vi.fn(),
  upsertPelagoDepartment: vi.fn(),
  applyPelagoCompanyBlueprint: vi.fn(),
  listModelFabricProviders: vi.fn(),
  callRuntimeRpc: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  toastInfo: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  createBot: (...args: unknown[]) => mocks.createBot(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  assignPelagoBotOrg: (...args: unknown[]) => mocks.assignPelagoBotOrg(...args),
  savePelagoGovernanceSettings: (...args: unknown[]) => mocks.savePelagoGovernanceSettings(...args),
  upsertPelagoDepartment: (...args: unknown[]) => mocks.upsertPelagoDepartment(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-display', () => ({
  departmentAccentBarClass: () => 'bg-primary',
  publishPelagoOrgTerminology: vi.fn()
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: (...args: unknown[]) => mocks.listModelFabricProviders(...args)
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))
vi.mock('./pelago-company-blueprint-runner', () => ({
  applyPelagoCompanyBlueprint: (...args: unknown[]) => mocks.applyPelagoCompanyBlueprint(...args)
}))
const storeState = vi.hoisted(() => ({
  settings: { uiLanguage: 'zh', pelagoOnboardingSeenVersion: '0' },
  activeModal: 'none' as string
}))
vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(
    (selector?: (s: typeof storeState) => unknown) =>
      selector ? selector(storeState) : storeState,
    { getState: () => storeState }
  )
}))

import { useLanguageReadiness } from '@/i18n/language-readiness'
import { deployBlueprintStarterRoles } from './pelago-blueprint-role-deployer'
import {
  PelagoWelcomeBlueprintPreview,
  selectBlueprintPreviewDepartments
} from './PelagoWelcomeBlueprintPreview'
import { PelagoWelcomeBlueprintStep } from './PelagoWelcomeBlueprintStep'
import { PelagoWelcomeWizardFooter, usePelagoAutoWelcomeState } from './PelagoWelcomeChrome'
import { PelagoWelcomeEnvironmentStep } from './PelagoWelcomeEnvironmentStep'
import { PelagoWelcomeLaunchStep } from './PelagoWelcomeLaunchStep'
import { PelagoWelcomeReadyStep } from './PelagoWelcomeSetupSteps'
import { PelagoWelcomeThemeStep } from './PelagoWelcomeThemeStep'
import { executeWelcomeLaunchOps, formatWelcomeBlueprintToast } from './pelago-welcome-setup-ops'
import {
  checkWelcomeModelFabricReady,
  getPelagoBlueprintStarterRoles,
  setPelagoBlueprintStarterRoles
} from './pelago-welcome-starter-options'
import { usePelagoWelcomeActions } from './use-pelago-welcome-actions'

function makeT(localeCode: 'zh' | 'zh-Hant' | 'en' = 'zh') {
  return (key: string, fallback: string, params?: Record<string, string | number>) => {
    if (key === 'pelago.meta.localeCode') {
      return localeCode
    }
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
      fallback
    )
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  setPelagoBlueprintStarterRoles(true)
})

afterEach(() => {
  cleanup()
})

describe('Pelago Welcome Onboarding & Blueprint Starter Deployment', () => {
  it('defaults starter-roles toggle to checked on PelagoWelcomeBlueprintStep and allows toggling', () => {
    const onToggle = vi.fn()
    render(
      <PelagoWelcomeBlueprintStep
        selectedBlueprintId="indie-studio"
        onSelectBlueprint={vi.fn()}
        terminologyPreset="pragmatic"
        onSelectTerminology={vi.fn()}
        onCreateStarterRolesChange={onToggle}
        busy={false}
      />
    )
    const toggle = screen.getByRole('switch', {
      name: /Also hire the first employees and team leads/i
    })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(getPelagoBlueprintStarterRoles()).toBe(true)

    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledWith(false)
    expect(getPelagoBlueprintStarterRoles()).toBe(false)
  })

  it('draws every department or an explicit overflow pill so diagram count always matches the badge across all 3 blueprints', () => {
    render(
      <PelagoWelcomeBlueprintStep
        selectedBlueprintId={null}
        onSelectBlueprint={vi.fn()}
        terminologyPreset="pragmatic"
        onSelectTerminology={vi.fn()}
        busy={false}
      />
    )
    const cards = screen.getAllByRole('radio').slice(0, PELAGO_COMPANY_BLUEPRINTS.length)
    expect(cards).toHaveLength(3)
    for (let i = 0; i < PELAGO_COMPANY_BLUEPRINTS.length; i += 1) {
      const bp = PELAGO_COMPANY_BLUEPRINTS[i]!
      const card = cards[i]!
      const drawn = card.querySelectorAll('[data-pelago-blueprint-dept]').length
      const moreText = card.querySelector('[data-pelago-blueprint-more]')?.textContent ?? ''
      const overflow = moreText ? Number(moreText.match(/\d+/)?.[0] ?? 0) : 0
      expect(drawn + overflow, bp.id).toBe(bp.departments.length)
      expect(card.textContent, bp.id).toContain(`${bp.departments.length} Department`)
    }
    // Indie Software Studio has 2 root departments + 3 squads = 5 total; DevOps & Efficiency Dept must not be dropped.
    expect(cards[1]!.querySelector('[data-pelago-blueprint-dept="bp-studio-ops"]')).not.toBeNull()

    cleanup()
    // When a template has more departments than the preview can show, the remainder appears as "N more".
    const manyDepts = [
      ...PELAGO_COMPANY_BLUEPRINTS[1]!.departments,
      {
        ...PELAGO_COMPANY_BLUEPRINTS[1]!.departments[1]!,
        deptId: 'extra-1',
        nameFallback: 'Mobile Squad'
      },
      {
        ...PELAGO_COMPANY_BLUEPRINTS[1]!.departments[1]!,
        deptId: 'extra-2',
        nameFallback: 'Security Squad'
      }
    ]
    const selected = selectBlueprintPreviewDepartments(manyDepts)
    expect(selected.visibleRoots.length + selected.visibleChildren.length + selected.hiddenCount).toBe(7)
    expect(selected.hiddenCount).toBe(2)

    const { container } = render(
      <PelagoWelcomeBlueprintPreview chiefShortLabel="Chief" departments={manyDepts} />
    )
    expect(container.querySelectorAll('[data-pelago-blueprint-dept]')).toHaveLength(5)
    expect(container.querySelector('[data-pelago-blueprint-more]')?.textContent).toBe('2 more')
  })

  it('replaces obsolete 3-step quick-start bar copy in PelagoWelcomeReadyStep', () => {
    render(
      <PelagoWelcomeReadyStep
        focus="both"
        mode="simple"
        onSelectMode={vi.fn()}
        chiefName="Chief"
        repoCount={1}
      />
    )
    expect(screen.queryByText(/compact 3-step quick-start bar/i)).toBeNull()
    expect(screen.queryByText(/12-provider model quota dock/i)).toBeNull()
    expect(screen.getByText(/Employees and tasks on the left/i)).toBeTruthy()
    expect(screen.getByText(/work on the Briefing page/i)).toBeTruthy()
  })

  it('shows built-in Nebula Aura Light & Violet defaults without promising unloaded plugin variants', () => {
    render(
      <PelagoWelcomeThemeStep
        settings={
          {
            theme: 'dark',
            uiLanguage: 'en',
            pluginSystemEnabled: false,
            terminalThemeDark: 'Nebula Aura Violet',
            terminalThemeLight: 'Nebula Aura Light',
            terminalUseSeparateLightTheme: true
          } as never
        }
        baseline={
          {
            theme: 'dark',
            pluginAppThemeDark: null,
            pluginAppThemeLight: null,
            terminalThemeDark: 'Nebula Aura Violet',
            terminalThemeLight: 'Nebula Aura Light',
            terminalUseSeparateLightTheme: true,
            terminalColorOverrides: undefined,
            terminalColorOverridesLight: undefined,
            terminalPluginPalettes: []
          } as never
        }
        busy={false}
        onApplySettings={vi.fn()}
        onSelectLanguage={vi.fn()}
      />
    )
    expect(screen.getByRole('radio', { name: /Nebula Aura Light/i })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /Nebula Aura Violet/i })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /Nebula Aura Midnight/i })).toBeNull()
    expect(screen.getByText(/change this later in Settings → Appearance/i)).toBeTruthy()
  })

  it('invokes onSkipStep on step 3 and uses real Settings paths on step 2 (P2-54c)', () => {
    const onSkipStep = vi.fn()
    const onGoToStep = vi.fn()
    render(
      <PelagoWelcomeWizardFooter
        step={3}
        busy={false}
        primaryCtaLabel="Launch Company"
        onSkipAll={vi.fn()}
        onSkipStep={onSkipStep}
        onGoToStep={onGoToStep}
        onFinish={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Skip step/i }))
    expect(onSkipStep).toHaveBeenCalledTimes(1)
    expect(onGoToStep).not.toHaveBeenCalled()

    cleanup()
    render(
      <PelagoWelcomeEnvironmentStep
        detectedAgents={[]}
        detectingAgents={false}
        detectionFailed={false}
        onRetryDetect={vi.fn()}
        uiLanguage="en"
        onSelectLanguage={vi.fn()}
        hideLanguageBar
        focus="both"
        onSelectFocus={vi.fn()}
        hasReadyFabric={false}
      />
    )
    expect(screen.queryByText(/Settings → AI Engine/i)).toBeNull()
    expect(screen.getByText(/Model Routing Center on the left/i)).toBeTruthy()
    expect(screen.getByText(/Settings → Agents/i)).toBeTruthy()
  })

  it('deploys blueprint starter roles by default without creating a duplicate generic Chief', async () => {
    const bp = PELAGO_COMPANY_BLUEPRINTS[0]!
    mocks.listModelFabricProviders.mockResolvedValue({
      providers: [
        {
          id: 'p1',
          enabled: true,
          authHeaderMode: 'none',
          keys: [],
          models: [{ id: 'm1', enabled: true }]
        }
      ],
      routeGroups: []
    })
    mocks.applyPelagoCompanyBlueprint.mockResolvedValue({
      createdCount: 3,
      skippedCount: 0,
      createdBotsCount: 3,
      skippedBotsCount: 0
    })
    const onClearBlueprint = vi.fn()

    const outcome = await executeWelcomeLaunchOps({
      t: makeT('zh') as never,
      hostId: 'local',
      target: { kind: 'local' },
      isSameHost: () => true,
      chiefBot: null,
      chiefName: 'Chief of Staff',
      defaultChiefName: 'Chief of Staff',
      existingCompanyName: '',
      defaultBotAgent: 'pelago-direct',
      selectedBlueprint: bp,
      terminologyPreset: 'pragmatic',
      terminologyDirty: false,
      pendingRef: { current: null },
      onClearBlueprint,
      onClearTerminologyDirty: vi.fn()
    })

    expect(outcome).toBe('ok')
    expect(mocks.createBot).not.toHaveBeenCalled()
    expect(mocks.applyPelagoCompanyBlueprint).toHaveBeenCalledWith(
      bp,
      { kind: 'local' },
      expect.any(Function),
      expect.any(Function),
      { createStarterRoles: true, createStarterPipelines: true, hostId: 'local' }
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('3 units, 3 employees'))
    expect(onClearBlueprint).toHaveBeenCalledTimes(1)
  })

  it('auto-creates 1 Chief with botLanguage in blank mode and warns gracefully when Model Fabric is not ready', async () => {
    mocks.listModelFabricProviders.mockResolvedValue({ providers: [] })
    mocks.createBot.mockResolvedValue({
      id: 'bot-chief-1',
      name: '总助',
      org: { role: 'chief', title: 'Chief of Staff' }
    } as unknown as Bot)

    const outcome = await executeWelcomeLaunchOps({
      t: makeT('zh-Hant') as never,
      hostId: 'local',
      target: { kind: 'local' },
      isSameHost: () => true,
      chiefBot: null,
      chiefName: '总助',
      defaultChiefName: 'Chief of Staff',
      existingCompanyName: '',
      defaultBotAgent: 'pelago-direct',
      selectedBlueprint: null,
      terminologyPreset: 'pragmatic',
      terminologyDirty: false,
      pendingRef: { current: null },
      onClearBlueprint: vi.fn(),
      onClearTerminologyDirty: vi.fn()
    })

    expect(outcome).toBe('ok')
    expect(mocks.createBot).toHaveBeenCalledWith(
      'local',
      expect.objectContaining({
        name: '总助',
        agent: 'pelago-direct',
        botLanguage: 'zh-Hant',
        skipFirstRun: true,
        org: { role: 'chief', title: 'Chief of Staff' }
      })
    )
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      expect.stringContaining('No AI model is connected yet')
    )
  })

  it('propagates botLanguage matching active UI language in deployBlueprintStarterRoles', async () => {
    const bp = PELAGO_COMPANY_BLUEPRINTS[1]!
    mocks.callRuntimeRpc.mockResolvedValue({ defaultAgent: 'pelago-direct' })
    mocks.createBot.mockImplementation(
      async (_hostId: string, params: Record<string, unknown>) => ({
        id: `bot-${String(params.name)}`,
        name: String(params.name),
        org: params.org
      })
    )
    mocks.upsertPelagoDepartment.mockResolvedValue({})

    const res = await deployBlueprintStarterRoles({
      blueprint: bp,
      hostId: 'local',
      target: { kind: 'local' },
      serverBots: [],
      idBySpecId: new Map([
        ['bp-studio-eng', 'bp-studio-eng'],
        ['bp-studio-fe', 'bp-studio-fe'],
        ['bp-studio-qa', 'bp-studio-qa']
      ]),
      existingById: new Map(),
      t: makeT('zh'),
      isSameHost: () => true
    })

    expect(res.createdBotsCount).toBe(4)
    for (const call of mocks.createBot.mock.calls) {
      expect(call[1]).toMatchObject({ botLanguage: 'zh', skipFirstRun: true })
    }
  })

  it('uses isModelFabricReady in checkWelcomeModelFabricReady (rejecting 0-model providers, accepting runnable route groups) and checks readiness in handleCreateChief (BUG-M1)', async () => {
    mocks.listModelFabricProviders.mockResolvedValueOnce({
      providers: [{ id: 'p-empty', enabled: true, authHeaderMode: 'none', keys: [], models: [] }],
      routeGroups: []
    })
    expect(await checkWelcomeModelFabricReady({ kind: 'local' })).toBe(false)

    mocks.listModelFabricProviders.mockResolvedValueOnce({
      providers: [
        {
          id: 'p-auth',
          enabled: true,
          authHeaderMode: 'bearer',
          keys: [{ id: 'k1', enabled: true }],
          models: []
        }
      ],
      routeGroups: [
        {
          id: 'rg-1',
          enabled: true,
          targets: [{ providerId: 'p-auth', modelId: 'gpt-4o', enabled: true }]
        }
      ]
    })
    expect(await checkWelcomeModelFabricReady({ kind: 'local' })).toBe(true)

    // Step 4 handleCreateChief passes skipFirstRun: true & emits warning toast when Model Fabric is not ready.
    mocks.listModelFabricProviders.mockResolvedValueOnce({ providers: [], routeGroups: [] })
    mocks.createBot.mockResolvedValue({
      id: 'bot-chief-step4',
      name: 'Chief Alpha',
      org: { role: 'chief', title: 'Chief of Staff' }
    } as unknown as Bot)

    function Harness() {
      const actions = usePelagoWelcomeActions({
        t: makeT('en') as never,
        resolvedHostId: 'local',
        resolvedTarget: { kind: 'local' },
        hostBots: [],
        chiefBot: null,
        chiefName: 'Chief Alpha',
        defaultChiefName: 'Chief of Staff',
        existingCompanyName: '',
        defaultBotAgent: 'pelago-direct',
        primaryFocus: 'both',
        selectedBlueprint: null,
        terminologyPreset: 'pragmatic',
        terminologyDirty: false,
        onboardingVersion: '1',
        onClearBlueprint: vi.fn(),
        onClearTerminologyDirty: vi.fn(),
        onPersistSeenVersion: vi.fn(),
        onOpenChange: vi.fn()
      })
      return (
        <button type="button" onClick={() => void actions.handleCreateChief()}>
          Create Chief
        </button>
      )
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Create Chief' }))
    await waitFor(() => {
      expect(mocks.createBot).toHaveBeenCalledWith(
        'local',
        expect.objectContaining({
          name: 'Chief Alpha',
          agent: 'pelago-direct',
          skipFirstRun: true
        })
      )
    })
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      expect.stringContaining('No AI model is connected yet')
    )
  })

  it('uses Step 3 terminology chiefLabel in Step 4 and formats singular blueprint toasts (P2 B-10/B-16)', () => {
    render(
      <PelagoWelcomeLaunchStep
        focus="both"
        mode="simple"
        onSelectMode={vi.fn()}
        themeLabel="Nebula Aura Light"
        blueprintLabel="Blank (1 COO)"
        terminologyLabel="Modern Corporate"
        chiefLabel="COO"
        bots={[]}
        chiefBot={null}
        repoCount={0}
        defaultBotAgent="pelago-direct"
        modelServiceLabel="DeepSeek"
        chiefName="COO"
        onChiefNameChange={vi.fn()}
        busy={false}
        error={null}
        onCreateChief={vi.fn()}
        onPromoteChief={vi.fn()}
        onBrowseTemplates={vi.fn()}
        onAddProject={vi.fn()}
      />
    )
    expect(screen.getByText('Create or assign your COO')).toBeTruthy()
    // The service just connected, not the name of the engine inside Pelago.
    expect(screen.getByText('DeepSeek')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Pelago Direct')
    expect(screen.getByRole('textbox', { name: 'COO name' }).getAttribute('placeholder')).toBe(
      'COO'
    )

    const t = makeT('en') as never
    expect(formatWelcomeBlueprintToast(t, 'Studio', 1, 1)).toBe(
      'Deployed “Studio” (1 unit, 1 employee).'
    )
    expect(formatWelcomeBlueprintToast(t, 'Studio', 0, 1)).toBe(
      'Created 1 starter employee for “Studio”.'
    )
    expect(formatWelcomeBlueprintToast(t, 'Studio', 1, 0)).toBe('Deployed “Studio” (1 unit).')
  })

  it('restores Step 4 when suspended for bot-templates and Templates closes (P2 B-12)', async () => {
    const prevReady = useLanguageReadiness.getState().ready
    useLanguageReadiness.setState({ ready: true })
    storeState.activeModal = 'none'
    storeState.settings.pelagoOnboardingSeenVersion = '0'

    function AutoHarness() {
      const auto = usePelagoAutoWelcomeState()
      return (
        <div>
          <span data-testid="auto-open">{String(auto.isOpen)}</span>
          <span data-testid="auto-step">{String(auto.step)}</span>
          <button type="button" onClick={() => auto.setStep(4)}>
            Go Step 4
          </button>
          <button type="button" onClick={() => auto.suspendForChildModal(4)}>
            Suspend For Templates
          </button>
        </div>
      )
    }

    const { rerender } = render(<AutoHarness />)
    expect(screen.getByTestId('auto-open').textContent).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Go Step 4' }))
    expect(screen.getByTestId('auto-step').textContent).toBe('4')

    fireEvent.click(screen.getByRole('button', { name: 'Suspend For Templates' }))
    expect(screen.getByTestId('auto-open').textContent).toBe('false')

    storeState.activeModal = 'bot-templates'
    rerender(<AutoHarness />)
    expect(screen.getByTestId('auto-open').textContent).toBe('false')

    storeState.activeModal = 'none'
    rerender(<AutoHarness />)
    await waitFor(() => {
      expect(screen.getByTestId('auto-open').textContent).toBe('true')
      expect(screen.getByTestId('auto-step').textContent).toBe('4')
    })
    useLanguageReadiness.setState({ ready: prevReady })
  })
})
