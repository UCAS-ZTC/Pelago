import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { validateDepartmentUpsert } from '../../../../shared/ztc-bots/pelago-department-tree'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'

const mocks = vi.hoisted(() => ({
  createBot: vi.fn(),
  assignPelagoBotOrg: vi.fn(),
  upsertPelagoDepartment: vi.fn(),
  callRuntimeRpc: vi.fn()
}))

vi.mock('@/lib/bot-catalog', () => ({
  createBot: (...args: unknown[]) => mocks.createBot(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  assignPelagoBotOrg: (...args: unknown[]) => mocks.assignPelagoBotOrg(...args),
  upsertPelagoDepartment: (...args: unknown[]) => mocks.upsertPelagoDepartment(...args)
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))

import { deployBlueprintStarterRoles } from './pelago-blueprint-role-deployer'
import { PELAGO_COMPANY_BLUEPRINTS, type PelagoCompanyBlueprint } from './pelago-company-blueprints'

const makeT =
  () =>
  (key: string, fallback: string): string =>
    key === 'pelago.meta.localeCode' ? 'en' : fallback

function buildBlueprintDepartments(bp: PelagoCompanyBlueprint): {
  idBySpecId: Map<string, string>
  existingById: Map<string, PelagoDepartmentRecord>
} {
  const idBySpecId = new Map<string, string>()
  const existingById = new Map<string, PelagoDepartmentRecord>()
  for (const spec of bp.departments) {
    idBySpecId.set(spec.deptId, spec.deptId)
    existingById.set(spec.deptId, {
      deptId: spec.deptId,
      name: spec.nameFallback,
      kind: spec.kind,
      kindLabel: null,
      parentDeptId: spec.parentDeptId,
      headBotId: null,
      linkedGroupId: null,
      autoSyncChannel: true,
      charter: spec.charterFallback,
      accentToken: spec.accentToken,
      sortOrder: spec.sortOrder,
      modelPolicy: null,
      createdAt: 1,
      updatedAt: 1
    })
  }
  return { idBySpecId, existingById }
}

describe('deployBlueprintStarterRoles across all 3 built-in blueprints (P0 B-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.callRuntimeRpc.mockResolvedValue({ defaultAgent: 'pelago-direct' })
  })

  it.each(PELAGO_COMPANY_BLUEPRINTS)(
    'deploys "$id" with starter roles when no Chief exists without assigning Chief to any department',
    async (bp) => {
      const { idBySpecId, existingById } = buildBlueprintDepartments(bp)
      const liveBots: Bot[] = []

      mocks.createBot.mockImplementation(
        async (_hostId: string, params: { name: string; org?: Bot['org'] }) => {
          // Enforce the real backend guard from bots-create.ts & pelago-department-mutations.ts.
          if (params.org?.role === 'chief' && params.org.departmentId) {
            throw new Error(
              `Cannot assign Chief "${params.name}" as a regular department member.`
            )
          }
          const created = {
            id: `bot-${liveBots.length + 1}`,
            name: params.name,
            hostId: 'local',
            agent: 'pelago-direct',
            org: params.org
          } as unknown as Bot
          liveBots.push(created)
          return created
        }
      )

      mocks.upsertPelagoDepartment.mockImplementation(
        async (input: { deptId: string; name: string; headBotId?: string | null }) => {
          const check = validateDepartmentUpsert([...existingById.values()], liveBots, {
            deptId: input.deptId,
            name: input.name,
            parentDeptId: existingById.get(input.deptId)?.parentDeptId ?? null,
            headBotId: input.headBotId ?? null
          })
          if (!check.ok) {
            throw new Error(check.message)
          }
          const prev = existingById.get(input.deptId)!
          const updated = { ...prev, headBotId: input.headBotId ?? null }
          existingById.set(input.deptId, updated)
          return { department: updated }
        }
      )

      const result = await deployBlueprintStarterRoles({
        blueprint: bp,
        hostId: 'local',
        target: { kind: 'local' },
        serverBots: [],
        idBySpecId,
        existingById,
        t: makeT(),
        isSameHost: () => true
      })

      expect(result.createdBotsCount).toBe(4)
      expect(result.skippedBotsCount).toBe(0)

      const chiefs = liveBots.filter((b) => normalizeBotOrg(b).role === 'chief')
      expect(chiefs).toHaveLength(1)
      expect(chiefs[0]?.org?.departmentId ?? null).toBeNull()
      // Chief must never be set as any department head (would duplicate on Org Chart).
      for (const dept of existingById.values()) {
        expect(dept.headBotId).not.toBe(chiefs[0]?.id)
      }
      // Every non-chief starter role belongs to a valid blueprint department, and at least one
      // core sub-department has a paired collaborative squad (>= 2 bots + head) so War Rooms form immediately.
      const countByDept = new Map<string, number>()
      for (const bot of liveBots.filter((b) => normalizeBotOrg(b).role !== 'chief')) {
        expect(bot.org?.departmentId).toBeTruthy()
        expect(existingById.has(bot.org!.departmentId!)).toBe(true)
        countByDept.set(bot.org!.departmentId!, (countByDept.get(bot.org!.departmentId!) ?? 0) + 1)
      }
      expect(Math.max(...countByDept.values())).toBeGreaterThanOrEqual(2)
    }
  )

  it.each(PELAGO_COMPANY_BLUEPRINTS)(
    'demotes "$id" Chief starter role to top-level department Lead reporting to existing Chief',
    async (bp) => {
      const { idBySpecId, existingById } = buildBlueprintDepartments(bp)
      const existingChief = {
        id: 'chief-existing',
        name: 'Existing Chief',
        hostId: 'local',
        agent: 'pelago-direct',
        org: { role: 'chief', departmentId: null, managerBotId: null }
      } as unknown as Bot
      const liveBots: Bot[] = [existingChief]

      mocks.createBot.mockImplementation(
        async (_hostId: string, params: { name: string; org?: Bot['org'] }) => {
          const created = {
            id: `bot-${liveBots.length + 1}`,
            name: params.name,
            hostId: 'local',
            agent: 'pelago-direct',
            org: params.org
          } as unknown as Bot
          liveBots.push(created)
          return created
        }
      )
      mocks.upsertPelagoDepartment.mockImplementation(
        async (input: { deptId: string; name: string; headBotId?: string | null }) => {
          const prev = existingById.get(input.deptId)!
          const updated = { ...prev, headBotId: input.headBotId ?? null }
          existingById.set(input.deptId, updated)
          return { department: updated }
        }
      )

      const result = await deployBlueprintStarterRoles({
        blueprint: bp,
        hostId: 'local',
        target: { kind: 'local' },
        serverBots: [existingChief],
        idBySpecId,
        existingById,
        t: makeT(),
        isSameHost: () => true
      })

      expect(result.createdBotsCount).toBe(4)
      const demotedLead = liveBots[1]!
      expect(demotedLead.org?.role).toBe('lead')
      expect(demotedLead.org?.departmentId).toBe(bp.departments[0]!.deptId)
      expect(demotedLead.org?.managerBotId).toBe(existingChief.id)
      expect(existingById.get(bp.departments[0]!.deptId)?.headBotId).toBe(demotedLead.id)
    }
  )
})
