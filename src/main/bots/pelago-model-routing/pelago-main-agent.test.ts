// An employee is its main agent: whatever the work, the program and model its owner chose do it. Only the
// models of the sub-agents it starts are picked by kind of work and tier.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoModelCatalogEntry,
  PelagoModelPolicy,
  PelagoModelTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

const world = vi.hoisted(() => ({
  company: null as unknown,
  hardLocked: false,
  entries: [] as unknown[],
  sees: false
}))
vi.mock('./pelago-model-registry-store', () => ({
  readCompanyModelPolicy: async () => world.company,
  readModelCatalogOverrides: async () => []
}))
vi.mock('./pelago-model-catalog-aggregator', () => ({
  buildPelagoModelCatalog: async () => ({ entries: world.entries })
}))
vi.mock('./pelago-layered-budget', () => ({
  evaluateLayeredBotBudgetStatus: async () => ({ hardLocked: world.hardLocked })
}))
vi.mock('../../model-fabric/model-fabric-runtime-service', () => ({
  getHostModelFabricService: () => ({ store: {} })
}))
vi.mock('../../pelago-direct/pelago-direct-vision-gate', () => ({
  resolveDirectModelSupportsVision: async () => world.sees
}))

import { resolvePelagoDelegationRetry, resolvePelagoDelegationRoute } from '../pelago-org/pelago-delegation-routing'
import { resolveTaskRouteForBot, type PelagoTaskRouteRequest } from './pelago-auto-routing'

function entry(
  agent: Bot['agent'],
  modelId: string,
  tier: PelagoModelTier,
  over: Partial<PelagoModelCatalogEntry> = {}
): PelagoModelCatalogEntry {
  return {
    key: `${agent}::${modelId}`,
    agent,
    modelId,
    displayName: modelId,
    tier,
    specialties: ['tool_use'],
    billingKind: 'api',
    quotaWeight: 1,
    pricingSource: 'estimated',
    source: 'default',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: tier,
    defaultSpecialties: [],
    defaultBillingKind: 'api',
    defaultQuotaWeight: 1,
    botToolsOff: false,
    installed: true,
    health: 'healthy',
    ...over
  }
}
const fabric = (modelId: string, tier: PelagoModelTier, over: Partial<PelagoModelCatalogEntry> = {}) =>
  entry('pelago-direct', modelId, tier, { providerId: 'ztc-fuse', ...over })

const bot = (over: Partial<Bot>): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
  ({ id: 'b1', name: 'Tester', permissionMode: 'accept-edits', ...over }) as Bot
const antigravity = bot({ agent: 'antigravity' })
const direct = bot({
  agent: 'pelago-direct',
  modelFabric: { providerId: 'ztc-fuse', modelId: 'main-strong' }
})
const codex = bot({ agent: 'codex', modelFabric: { providerId: 'ztc-fuse', modelId: 'main-strong' } })

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these services are read.
const runtime = {
  bots: { list: () => [antigravity, direct, codex] },
  pelagoOrg: { listDepartments: async () => [] }
} as never as OrcaRuntimeService

const route = (who: Bot, req: Partial<PelagoTaskRouteRequest> = {}) =>
  resolveTaskRouteForBot(runtime, who, {
    role: 'main',
    taskKind: 'delegation_general',
    actsForOwner: true,
    requiresTools: true,
    ...req
  })

beforeEach(() => {
  world.company = null
  world.hardLocked = false
  world.sees = false
  world.entries = [
    fabric('cheap', 'economy'),
    fabric('middle', 'balanced', { specialties: ['tool_use', 'vision'] }),
    fabric('main-strong', 'frontier'),
    entry('antigravity', 'gemini-cheap', 'economy'),
    entry('antigravity', 'gemini-pro', 'frontier')
  ]
})

describe('the main agent stays who it is', () => {
  it.each([antigravity, codex, direct])('for every kind of work ($agent)', async (who) => {
    for (const taskKind of [
      'direct_chat',
      'group_triage',
      'report_upward',
      'delegation_code',
      'delegation_general'
    ] as const) {
      expect(await route(who, { taskKind, textHint: 'debug this crash, stack trace' })).toBeNull()
    }
  })

  it('takes a task on its own program and model, whatever the task sounds like', async () => {
    const taken = await resolvePelagoDelegationRoute(runtime, antigravity, {
      title: 'Summarize',
      body: 'a quick summary, translate it',
      tier: 'economy'
    })
    expect(taken.bot).toBe(antigravity)
    expect(taken).not.toHaveProperty('modelFabric')
    expect(taken.meta).toEqual({
      taskKind: 'delegation_general',
      requestedTier: 'economy',
      agent: 'antigravity',
      routingSource: 'main-agent',
      escalationCount: 0
    })
  })

  it('tries a failed task once more itself, and not a second time', async () => {
    const { meta } = await resolvePelagoDelegationRoute(runtime, codex, { title: 'Fix', body: 'it' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
    const record = { title: 'Fix', body: 'it', routing: meta } as never
    const again = await resolvePelagoDelegationRetry(runtime, codex, record, 'it broke')
    expect(again?.bot).toBe(codex)
    expect(again?.meta).toMatchObject({ agent: 'codex', model: 'main-strong', escalationCount: 1 })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: as above.
    const twice = { title: 'Fix', body: 'it', routing: again!.meta } as never
    expect(await resolvePelagoDelegationRetry(runtime, codex, twice, 'it broke')).toBeNull()
    expect(await resolvePelagoDelegationRetry(runtime, codex, record, 'HTTP status 401')).toBeNull()
  })

  it('answers outside people on its own model unless the owner set a cap for them', async () => {
    expect(await route(direct, { actsForOwner: false })).toBeNull()
    expect(await route(antigravity, { actsForOwner: false })).toBeNull()
    world.company = { externalMaxTier: 'balanced' } satisfies PelagoModelPolicy
    const capped = await route(direct, { actsForOwner: false })
    expect(capped?.decision).toMatchObject({ agent: 'pelago-direct', model: 'middle' })
    expect(capped?.routingHint.routingSource).toBe('policy')
  })
})

describe('what does move it', () => {
  it('the owner\u2019s /tier, within the same program', async () => {
    const asked = { allowSlashTier: true, textHint: '/tier economy hello' }
    expect((await route(direct, asked))?.turnModelId).toBe('ztc-fuse/cheap')
    expect((await route(antigravity, asked))?.decision).toMatchObject({
      agent: 'antigravity',
      model: 'gemini-cheap'
    })
    expect(await route(direct, { textHint: '/tier economy hello' })).toBeNull()
    expect(await route(direct, { ...asked, actsForOwner: false })).toBeNull()
  })

  it('a spent budget, and only when its own model is above the limit', async () => {
    world.hardLocked = true
    expect((await route(direct))?.decision.model).toBe('cheap')
    const cheap = bot({
      agent: 'pelago-direct',
      modelFabric: { providerId: 'ztc-fuse', modelId: 'cheap' }
    })
    expect(await route(cheap)).toBeNull()
    world.entries = [fabric('cheap', 'economy'), entry('antigravity', 'gemini-pro', 'frontier')]
    await expect(route(antigravity)).rejects.toThrow()
  })

  it('a picture its model cannot see, for that turn', async () => {
    expect((await route(direct, { hasImages: true }))?.decision.model).toBe('middle')
    world.entries = [
      fabric('cheap', 'economy', { compatibleAgents: ['pelago-direct', 'codex'] }),
      fabric('middle', 'balanced', {
        specialties: ['tool_use', 'vision'],
        compatibleAgents: ['pelago-direct', 'codex']
      }),
      fabric('main-strong', 'frontier', { compatibleAgents: ['pelago-direct', 'codex'] }),
      entry('antigravity', 'gemini-pro', 'frontier')
    ]
    const codexVision = await route(codex, { hasImages: true })
    expect(codexVision?.decision).toMatchObject({ agent: 'codex', model: 'middle' })
    world.sees = true
    expect(await route(direct, { hasImages: true })).toBeNull()
    expect(await route(codex, { hasImages: true })).toBeNull()
    expect(await route(antigravity, { hasImages: true })).toBeNull()
    world.sees = false
    world.entries = [fabric('cheap', 'economy'), fabric('main-strong', 'frontier')]
    expect(await route(direct, { hasImages: true })).toBeNull()
  })
})

it('a sub-agent still gets its model by the kind of work', async () => {
  const worker = await route(direct, {
    role: 'sub-agent',
    taskKind: 'delegation_code',
    activeAgent: 'pelago-direct'
  })
  expect(worker?.decision).toMatchObject({ model: 'main-strong', tier: 'frontier' })
  const reader = await route(direct, {
    role: 'sub-agent',
    taskKind: 'tidy_up',
    activeAgent: 'pelago-direct'
  })
  expect(reader?.decision.model).toBe('cheap')
})
