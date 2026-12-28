// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

const mocks = vi.hoisted(() => ({
  listPelagoPipelines: vi.fn(),
  upsertPelagoPipeline: vi.fn(),
  startPelagoPipelineRun: vi.fn(),
  applyPelagoCompanyBlueprint: vi.fn(),
  requestFocusPipelineRun: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))
vi.mock('../pelago-pipelines/pelago-pipelines-client', () => ({
  isLegacyPipelinesRpcError: () => false,
  listPelagoPipelines: (...args: unknown[]) => mocks.listPelagoPipelines(...args),
  upsertPelagoPipeline: (...args: unknown[]) => mocks.upsertPelagoPipeline(...args),
  startPelagoPipelineRun: (...args: unknown[]) => mocks.startPelagoPipelineRun(...args)
}))
vi.mock('../pelago-pipelines/pelago-pipeline-run-focus', () => ({
  requestFocusPipelineRun: (...args: unknown[]) => mocks.requestFocusPipelineRun(...args)
}))
vi.mock('./pelago-company-blueprint-runner', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    applyPelagoCompanyBlueprint: (...args: unknown[]) => mocks.applyPelagoCompanyBlueprint(...args)
  }
})

import { deployBlueprintStarterPipelines } from './pelago-blueprint-pipeline-deployer'
import { BLUEPRINT_STARTER_PIPELINES } from './pelago-blueprint-starter-pipelines'
import { PELAGO_COMPANY_BLUEPRINTS } from './pelago-company-blueprints'
import { PelagoCompanyBlueprintsSection } from './PelagoCompanyBlueprintsSection'
import { PelagoDigestCardFooter } from './PelagoDigestControls'
import { PelagoStarterPipelinesStrip } from './PelagoStarterPipelinesStrip'
import { usePelagoStarterPipelinesRunner } from './use-pelago-starter-pipelines-runner'
import { renderSafeJsonTemplate } from '../../../../shared/ztc-events/ztc-json-path-evaluator'

const makeT = () => (_key: string, fallback: string) => fallback

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('P2-1 Company Blueprints starter pipelines, unified defaults & Home 1-click trial', () => {
  it.each(PELAGO_COMPANY_BLUEPRINTS)(
    'deploys 2 ready-to-run starter pipelines idempotently for "$id"',
    async (bp) => {
      mocks.listPelagoPipelines.mockResolvedValue({ pipelines: [] })
      mocks.upsertPelagoPipeline.mockImplementation(async (input: { pipelineId: string }) => ({
        pipeline: { ...input, version: 1 },
        proposed: false
      }))
      const liveBots: Bot[] = [
        { id: 'bot-chief', name: 'Chief', org: { role: 'chief' } } as unknown as Bot,
        { id: 'bot-a', name: 'A', org: { role: 'lead' } } as unknown as Bot,
        { id: 'bot-b', name: 'B', org: { role: 'lead' } } as unknown as Bot
      ]

      const res = await deployBlueprintStarterPipelines({
        blueprint: bp,
        target: { kind: 'local' },
        liveBots,
        botIdByRoleId: {
          'media-script-writer': 'bot-a',
          'media-social-ops': 'bot-b',
          'studio-builder': 'bot-a',
          'studio-qa': 'bot-b',
          'lab-lit-scout': 'bot-a',
          'lab-exp-eng': 'bot-b'
        },
        t: makeT(),
        isSameHost: () => true
      })

      expect(res.createdPipelinesCount).toBe(2)
      expect(res.skippedPipelinesCount).toBe(0)
      expect(mocks.upsertPelagoPipeline).toHaveBeenCalledTimes(2)
      const secondCall = mocks.upsertPelagoPipeline.mock.calls[1]?.[0] as {
        rootNode: {
          steps: {
            botTarget: string
            promptTemplate: string
            sinks?: { kind: string; shared?: boolean; markdownTemplate?: string }[]
          }[]
        }
      }
      expect(secondCall.rootNode.steps[0]?.botTarget).toBe('bot-a')
      expect(secondCall.rootNode.steps[1]?.botTarget).toBe('bot-b')
      expect(secondCall.rootNode.steps[1]?.sinks?.[0]?.kind).toBe('upsert_card')
      expect(secondCall.rootNode.steps[1]?.sinks?.[0]?.shared).toBe(true)
      // Verify P0-1 & P0-2 template variables resolve cleanly against real pipeline evalRoot ({ prev: { summary, text } }).
      expect(secondCall.rootNode.steps[1]?.promptTemplate).toContain('{{prev.summary}}')
      expect(secondCall.rootNode.steps[1]?.promptTemplate).not.toContain('{{prev.output}}')
      expect(secondCall.rootNode.steps[1]?.sinks?.[0]?.markdownTemplate).toBe('{{prev.summary}}')
      const evalRoot = { prev: { summary: '## Real Step 1 Markdown', text: '## Real Step 1 Markdown' }, output: { summary: '## Real Step 1 Markdown', text: '## Real Step 1 Markdown' } }
      expect(renderSafeJsonTemplate(secondCall.rootNode.steps[1]!.promptTemplate, evalRoot)).toContain('## Real Step 1 Markdown')
      expect(renderSafeJsonTemplate(secondCall.rootNode.steps[1]!.sinks![0]!.markdownTemplate!, evalRoot)).toBe('## Real Step 1 Markdown')

      // Re-deploying skips already-installed starter pipelines without overwriting edits.
      const installedIds = BLUEPRINT_STARTER_PIPELINES[bp.id].map((p) => ({
        pipelineId: p.pipelineId
      }))
      mocks.listPelagoPipelines.mockResolvedValueOnce({ pipelines: installedIds })
      const second = await deployBlueprintStarterPipelines({
        blueprint: bp,
        target: { kind: 'local' },
        liveBots,
        botIdByRoleId: {},
        t: makeT(),
        isSameHost: () => true
      })
      expect(second.createdPipelinesCount).toBe(0)
      expect(second.skippedPipelinesCount).toBe(2)
    }
  )

  it('Playbooks blueprint deploy defaults BOTH starter roles and starter pipelines to checked', async () => {
    mocks.applyPelagoCompanyBlueprint.mockResolvedValue({
      createdCount: 5,
      skippedCount: 0,
      createdBotsCount: 4,
      skippedBotsCount: 0,
      createdPipelinesCount: 2,
      skippedPipelinesCount: 0,
      deployedPipelineIds: ['starter-a', 'starter-b']
    })

    render(
      <PelagoCompanyBlueprintsSection
        hostId="local"
        target={{ kind: 'local' }}
        bots={[]}
        departments={[]}
        orgReady
        onOrgChanged={vi.fn(async () => {})}
        onOpenOrgChart={vi.fn()}
      />
    )

    const deployBtns = screen.getAllByRole('button', { name: /Deploy Blueprint/i })
    fireEvent.click(deployBtns[1]!)

    const rolesCb = await screen.findByRole('checkbox', { name: /Also create starter employee roles/i })
    const pipesCb = await screen.findByRole('checkbox', { name: /Also install 2 ready-to-run starter workflow/i })
    expect(rolesCb.getAttribute('aria-checked')).toBe('true')
    expect(pipesCb.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: /Deploy now/i }))
    await waitFor(() => {
      expect(mocks.applyPelagoCompanyBlueprint).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'indie-studio' }),
        { kind: 'local' },
        expect.any(Function),
        expect.any(Function),
        expect.objectContaining({
          createStarterRoles: true,
          createStarterPipelines: true,
          hostId: 'local'
        })
      )
    })
  })

  it('PelagoStarterPipelinesStrip launches 1-click trial with defaultState and refreshes cards on settle', async () => {
    mocks.startPelagoPipelineRun.mockResolvedValue({
      run: { runId: 'run-123', pipelineId: 'bp-indie-studio-daily-briefing', status: 'working' }
    })
    const onRefreshCards = vi.fn(async () => {})
    const onRefreshPipelines = vi.fn(async () => {})
    const pipeline = {
      pipelineId: 'bp-indie-studio-daily-briefing',
      name: 'Engineering Executive Briefing',
      description: 'Synthesize sprint priorities onto Briefing.',
      enabled: true,
      defaultState: { focus: 'Release readiness' },
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [{ id: 's1', kind: 'agent_step', title: 'Brief', botTarget: '$chief', promptTemplate: '{{input.focus}}' }]
      }
    } as unknown as PelagoPipelineDefinition

    function Harness({
      runs
    }: {
      runs: readonly { runId: string; pipelineId: string; status: string; createdAt: number }[]
    }) {
      const runner = usePelagoStarterPipelinesRunner({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        pipelines: [pipeline],
        runs: runs as never,
        onOpenPipelines: vi.fn(),
        onRefreshCards,
        onRefreshPipelines
      })
      return (
        <PelagoStarterPipelinesStrip
          offline={false}
          pipelines={runner.featuredPipelines}
          runs={runs as never}
          startingIds={runner.startingIds}
          onRunOneClick={runner.handleRunOneClick}
          onFocusRun={runner.handleFocusRun}
          onOpenPipelines={vi.fn()}
        />
      )
    }

    const { rerender } = render(<Harness runs={[]} />)

    fireEvent.click(screen.getByRole('button', { name: /Try now/i }))
    await waitFor(() => {
      expect(mocks.startPelagoPipelineRun).toHaveBeenCalledWith(
        expect.objectContaining({
          pipelineId: 'bp-indie-studio-daily-briefing',
          input: { focus: 'Release readiness' }
        }),
        { kind: 'local' }
      )
    })

    // Transition run from working -> completed triggers onRefreshCards automatically.
    rerender(
      <Harness
        runs={[{ runId: 'run-123', pipelineId: 'bp-indie-studio-daily-briefing', status: 'working', createdAt: 10 }]}
      />
    )
    rerender(
      <Harness
        runs={[{ runId: 'run-123', pipelineId: 'bp-indie-studio-daily-briefing', status: 'completed', createdAt: 10 }]}
      />
    )
    await waitFor(() => {
      expect(onRefreshCards).toHaveBeenCalledTimes(1)
    })
  })

  it('PelagoDigestCardFooter allows switching between AI summary and 0-Token counts', () => {
    const onRegenerateWithMode = vi.fn()
    render(
      <PelagoDigestCardFooter
        period="daily"
        busy={false}
        hasChief
        offline={false}
        cardMode="zero_token"
        onRegenerate={vi.fn()}
        onRegenerateWithMode={onRegenerateWithMode}
        onAskChief={vi.fn()}
        onScheduleRoutine={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /AI summary/i }))
    expect(onRegenerateWithMode).toHaveBeenCalledWith('ai')
  })
})
