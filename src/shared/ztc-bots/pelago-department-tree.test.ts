// Invariant tests for Pelago Department hierarchy, effective manager derivation, dynamic targets & terminology.
import { describe, expect, it } from 'vitest'
import {
  isValidPelagoDepartmentId,
  PelagoDepartmentUpsertParams,
  type PelagoDepartmentRecord
} from './pelago-department-schema'
import {
  projectBotsWithEffectiveManagers,
  resolveEffectiveManager
} from './pelago-department-manager-resolution'
import {
  buildDepartmentTreeNodes,
  planDepartmentDeletePromotions,
  validateDepartmentUpsert
} from './pelago-department-tree'
import { deduplicateOrgLabels, resolvePelagoOrgTerminology } from './pelago-org-terminology'
import {
  isOrgAncestor,
  resolveDynamicOrgBotTarget,
  resolveEscalationTargetBot,
  type OrgBotLike
} from './pelago-org-tree'
import { validateBotOrgAssignment } from './pelago-org-tree-validation'

function dept(
  partial: Partial<PelagoDepartmentRecord> & { deptId: string; name: string }
): PelagoDepartmentRecord {
  return {
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: true,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
    ...partial
  }
}

const DEPTS: PelagoDepartmentRecord[] = [
  dept({
    deptId: 'growth',
    name: '内容增长中心',
    kind: 'division',
    headBotId: 'vp-growth',
    sortOrder: 1
  }),
  dept({
    deptId: 'social',
    name: '新媒体运营部',
    parentDeptId: 'growth',
    headBotId: 'lead-social',
    sortOrder: 1
  }),
  dept({
    deptId: 'data',
    name: '数据分析组',
    kind: 'squad',
    parentDeptId: 'growth',
    headBotId: null,
    sortOrder: 2
  }),
  dept({ deptId: 'infra', name: '基础效能部', headBotId: null, sortOrder: 2 })
]

const BOTS: OrgBotLike[] = [
  { id: 'chief', name: '林澜', org: { role: 'chief' } },
  { id: 'vp-growth', name: '增长总监', org: { role: 'lead', departmentId: 'growth' } },
  { id: 'lead-social', name: '社媒Leader', org: { role: 'lead', departmentId: 'social' } },
  { id: 'x-ops', name: 'X运营专员', org: { role: 'member', departmentId: 'social' } },
  { id: 'data-ic', name: '数据分析师', org: { role: 'member', departmentId: 'data' } },
  { id: 'infra-ic', name: '系统控制专员', org: { role: 'member', departmentId: 'infra' } },
  {
    id: 'audit-ic',
    name: '直管监察员',
    org: { role: 'member', departmentId: 'social', managerBotId: 'chief' }
  }
]

describe('pelago department hierarchy invariants', () => {
  it('rejects self-parenting, cycles, missing parents/heads, and depth > 5', () => {
    expect(
      validateDepartmentUpsert(DEPTS, BOTS, { deptId: 'growth', name: 'X', parentDeptId: 'growth' })
        .ok
    ).toBe(false)
    expect(
      validateDepartmentUpsert(DEPTS, BOTS, { deptId: 'growth', name: 'X', parentDeptId: 'social' })
        .ok
    ).toBe(false)
    expect(validateDepartmentUpsert(DEPTS, BOTS, { name: 'New', parentDeptId: 'missing' }).ok).toBe(
      false
    )
    expect(validateDepartmentUpsert(DEPTS, BOTS, { name: 'New', headBotId: 'ghost' }).ok).toBe(
      false
    )

    const chain = [
      dept({ deptId: 'd1', name: 'D1' }),
      dept({ deptId: 'd2', name: 'D2', parentDeptId: 'd1' }),
      dept({ deptId: 'd3', name: 'D3', parentDeptId: 'd2' }),
      dept({ deptId: 'd4', name: 'D4', parentDeptId: 'd3' }),
      dept({ deptId: 'd5', name: 'D5', parentDeptId: 'd4' })
    ]
    expect(validateDepartmentUpsert(chain, BOTS, { name: 'D6', parentDeptId: 'd5' }).ok).toBe(false)
    // Moving a subtree of height 1 under d4 reaches depth 6 -> rejected.
    const reparent = [
      ...chain.slice(0, 4),
      dept({ deptId: 'sub-root', name: 'SR' }),
      dept({ deptId: 'sub-leaf', name: 'SL', parentDeptId: 'sub-root' })
    ]
    expect(
      validateDepartmentUpsert(reparent, BOTS, {
        deptId: 'sub-root',
        name: 'SR',
        parentDeptId: 'd4'
      }).ok
    ).toBe(false)
  })

  it('promotes child departments to deleted parent department', () => {
    const deep = [...DEPTS, dept({ deptId: 'x-sub', name: 'X小组', parentDeptId: 'social' })]
    expect(planDepartmentDeletePromotions(deep, 'social')).toEqual([
      { deptId: 'x-sub', nextParentDeptId: 'growth' }
    ])
    expect(planDepartmentDeletePromotions(deep, 'growth')).toEqual([
      { deptId: 'social', nextParentDeptId: null },
      { deptId: 'data', nextParentDeptId: null }
    ])
  })

  it('derives single solid-line effective manager from dept head, ancestor head, chief fallback & explicit override', () => {
    expect(resolveEffectiveManager(BOTS[0], BOTS, DEPTS)).toEqual({
      managerBotId: null,
      source: 'owner'
    })
    expect(resolveEffectiveManager(BOTS[1], BOTS, DEPTS)).toEqual({
      managerBotId: 'chief',
      source: 'chief_fallback'
    })
    expect(resolveEffectiveManager(BOTS[2], BOTS, DEPTS)).toEqual({
      managerBotId: 'vp-growth',
      source: 'parent_department_head'
    })
    expect(resolveEffectiveManager(BOTS[3], BOTS, DEPTS)).toEqual({
      managerBotId: 'lead-social',
      source: 'department_head'
    })
    // Vacant squad head inherits nearest ancestor department head (`vp-growth`).
    expect(resolveEffectiveManager(BOTS[4], BOTS, DEPTS)).toEqual({
      managerBotId: 'vp-growth',
      source: 'parent_department_head'
    })
    // Vacant top-level department head falls back to active chief.
    expect(resolveEffectiveManager(BOTS[5], BOTS, DEPTS)).toEqual({
      managerBotId: 'chief',
      source: 'chief_fallback'
    })
    // Explicit override takes precedence (dotted/direct report exception).
    expect(resolveEffectiveManager(BOTS[6], BOTS, DEPTS)).toEqual({
      managerBotId: 'chief',
      source: 'explicit'
    })
  })

  it('integrates department hierarchy into ancestor checks, escalation, $dept_head & dept: targets', () => {
    expect(isOrgAncestor(BOTS, 'chief', 'x-ops', DEPTS)).toBe(true)
    expect(isOrgAncestor(BOTS, 'vp-growth', 'x-ops', DEPTS)).toBe(true)
    expect(isOrgAncestor(BOTS, 'lead-social', 'audit-ic', DEPTS)).toBe(false)

    const pausedSocialLead = BOTS.map((b) => (b.id === 'lead-social' ? { ...b, paused: true } : b))
    expect(resolveEscalationTargetBot(pausedSocialLead, 'x-ops', DEPTS)?.id).toBe('vp-growth')
    expect(resolveDynamicOrgBotTarget(pausedSocialLead, '$dept_head', 'x-ops', DEPTS)?.id).toBe(
      'vp-growth'
    )
    expect(resolveDynamicOrgBotTarget(BOTS, 'dept:新媒体运营部', null, DEPTS)?.id).toBe(
      'lead-social'
    )
    expect(resolveDynamicOrgBotTarget(BOTS, 'dept:data', null, DEPTS)?.id).toBe('vp-growth')
    expect(resolveDynamicOrgBotTarget(BOTS, 'dept:infra', null, DEPTS)?.id).toBe('chief')

    // Reject explicit manager assignment that creates a cross-cycle with department head line.
    expect(
      validateBotOrgAssignment(BOTS, 'lead-social', { role: 'lead', managerBotId: 'x-ops' }, DEPTS)
        .ok
    ).toBe(false)

    // Corrupt cross-cycle breaks safely without looping forever.
    const corrupt = BOTS.map((b) =>
      b.id === 'lead-social' ? { ...b, org: { ...b.org, managerBotId: 'x-ops' } } : b
    )
    const projected = projectBotsWithEffectiveManagers(corrupt, DEPTS)
    expect(projected.find((b) => b.id === 'lead-social')?.org?.managerBotId).toBeNull()
  })

  it('builds department tree counts and unassigned bot list cleanly', () => {
    const withUnassigned: OrgBotLike[] = [...BOTS, { id: 'free', name: '待分配同学' }]
    const built = buildDepartmentTreeNodes(DEPTS, withUnassigned)
    expect(built.roots.map((n) => n.department.deptId)).toEqual(['growth', 'infra'])
    const growth = built.roots.find((n) => n.department.deptId === 'growth')!
    expect(growth.totalBotCount).toBe(5)
    expect(built.unassignedBotIds).toEqual(['free'])
  })

  it('resolves pragmatic default terminology and deduplicates repeated role/title labels', () => {
    const pragmatic = resolvePelagoOrgTerminology(undefined, 'zh-CN')
    expect(pragmatic.ownerLabel).toBe('创始人')
    expect(pragmatic.chiefLabel).toBe('总裁助理')
    expect(pragmatic.chiefShortLabel).toBe('总助')

    const custom = resolvePelagoOrgTerminology(
      { preset: 'corporate', chiefLabel: '一号位' },
      'zh-CN'
    )
    expect(custom.ownerLabel).toBe('董事长 / CEO')
    expect(custom.chiefLabel).toBe('一号位')
    expect(custom.chiefShortLabel).toBe('一号位')

    expect(deduplicateOrgLabels(['幕僚长', '幕僚长', '新媒体部'], ['幕僚长'])).toEqual(['新媒体部'])
  })

  it('rejects control chars in dept names, Windows reserved IDs, null-manager cycles, and paused chief routing', () => {
    expect(isValidPelagoDepartmentId('con')).toBe(false)
    expect(isValidPelagoDepartmentId('nul')).toBe(false)
    expect(isValidPelagoDepartmentId('dept-growth')).toBe(true)
    expect(PelagoDepartmentUpsertParams.safeParse({ name: 'Bad\nName' }).success).toBe(false)

    // Clearing explicit managerBotId into a dept headed by one's own subordinate must reject cycle.
    const cyclicBots: OrgBotLike[] = [
      { id: 'mgr', name: 'Mgr', org: { role: 'lead', managerBotId: null } },
      { id: 'sub', name: 'Sub', org: { role: 'lead', managerBotId: 'mgr' } }
    ]
    const subDept = [dept({ deptId: 'd-sub', name: 'SubDept', headBotId: 'sub' })]
    expect(
      validateBotOrgAssignment(
        cyclicBots,
        'mgr',
        { role: 'lead', departmentId: 'd-sub', managerBotId: null },
        subDept
      ).ok
    ).toBe(false)

    // Paused chief is skipped when resolving `$dept_head` and `dept:infra` (falls through to active member).
    const pausedChief = BOTS.map((b) => (b.id === 'chief' ? { ...b, paused: true } : b))
    expect(resolveDynamicOrgBotTarget(pausedChief, '$dept_head', 'infra-ic', DEPTS)).toBeNull()
    expect(resolveDynamicOrgBotTarget(pausedChief, 'dept:infra', null, DEPTS)?.id).toBe('infra-ic')

    // Bot heading two nested departments is counted once in ancestor totalBotCount.
    const dualDepts = [
      dept({ deptId: 'top', name: 'Top', headBotId: 'lead-social' }),
      dept({ deptId: 'child', name: 'Child', parentDeptId: 'top', headBotId: 'lead-social' })
    ]
    const dualTree = buildDepartmentTreeNodes(dualDepts, BOTS)
    expect(dualTree.roots[0].totalBotCount).toBe(1)
  })
})
