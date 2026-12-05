import { describe, expect, it } from 'vitest'
import { canIssuerDelegateGrant, effectiveBotAuthority } from './pelago-org-authority'
import {
  buildOrgTreeNodes,
  orgRelationBetween,
  resolveDynamicOrgBotTarget,
  type OrgBotLike
} from './pelago-org-tree'
import { planOrphanPromotions, validateBotOrgAssignment } from './pelago-org-tree-validation'

const TEAM: OrgBotLike[] = [
  { id: 'chief', name: 'Chief', org: { role: 'chief', title: '幕僚长', managerBotId: null } },
  {
    id: 'eng-lead',
    name: 'EngLead',
    org: { role: 'lead', title: '研发主管', managerBotId: 'chief' }
  },
  {
    id: 'ops-lead',
    name: 'OpsLead',
    org: { role: 'lead', title: '运维主管', managerBotId: 'chief' }
  },
  { id: 'fe', name: 'Frontend', org: { role: 'member', managerBotId: 'eng-lead' } },
  { id: 'be', name: 'Backend', org: { role: 'member', managerBotId: 'eng-lead' } }
]

describe('pelago-org-tree invariants', () => {
  it('rejects self-parenting, cycles, missing managers, and excessive depth', () => {
    expect(validateBotOrgAssignment(TEAM, 'fe', { managerBotId: 'fe' }).ok).toBe(false)
    expect(validateBotOrgAssignment(TEAM, 'chief', { managerBotId: 'fe' }).ok).toBe(false)
    expect(validateBotOrgAssignment(TEAM, 'eng-lead', { managerBotId: 'be' }).ok).toBe(false)
    expect(validateBotOrgAssignment(TEAM, 'fe', { managerBotId: 'ghost' }).ok).toBe(false)

    // Deep chain: owner -> b1 -> b2 -> b3 -> b4 -> b5 (depth 5 allowed), b6 under b5 rejected
    const deep: OrgBotLike[] = [
      { id: 'b1', name: 'B1', org: { managerBotId: null } },
      { id: 'b2', name: 'B2', org: { managerBotId: 'b1' } },
      { id: 'b3', name: 'B3', org: { managerBotId: 'b2' } },
      { id: 'b4', name: 'B4', org: { managerBotId: 'b3' } },
      { id: 'b5', name: 'B5', org: { managerBotId: 'b4' } },
      { id: 'b6', name: 'B6', org: { managerBotId: null } }
    ]
    expect(validateBotOrgAssignment(deep, 'b6', { managerBotId: 'b5' }).ok).toBe(false)
    expect(validateBotOrgAssignment(deep, 'b6', { managerBotId: 'b4' })).toEqual({
      ok: true,
      depth: 5
    })
  })

  it('classifies superior, subordinate, peer, and cross-branch relations accurately', () => {
    expect(orgRelationBetween(TEAM, 'chief', 'fe')).toBe('superior')
    expect(orgRelationBetween(TEAM, 'fe', 'chief')).toBe('subordinate')
    expect(orgRelationBetween(TEAM, 'fe', 'be')).toBe('peer')
    expect(orgRelationBetween(TEAM, 'fe', 'ops-lead')).toBe('cross_branch')
    expect(orgRelationBetween(TEAM, 'fe', 'fe')).toBe('self')
  })

  it('promotes direct reports to grandparent when a middle manager is deleted', () => {
    expect(planOrphanPromotions(TEAM, 'eng-lead')).toEqual([
      { botId: 'fe', nextManagerBotId: 'chief' },
      { botId: 'be', nextManagerBotId: 'chief' }
    ])
    expect(planOrphanPromotions(TEAM, 'chief')).toEqual([
      { botId: 'eng-lead', nextManagerBotId: null },
      { botId: 'ops-lead', nextManagerBotId: null }
    ])
  })

  it('resolves $manager and $chief dynamically while skipping paused intermediate managers', () => {
    const pausedLead = TEAM.map((bot) => (bot.id === 'eng-lead' ? { ...bot, paused: true } : bot))
    expect(resolveDynamicOrgBotTarget(TEAM, '$manager', 'fe')?.id).toBe('eng-lead')
    expect(resolveDynamicOrgBotTarget(pausedLead, '$manager', 'fe')?.id).toBe('chief')
    expect(resolveDynamicOrgBotTarget(TEAM, '$manager', 'chief')).toBeNull()
    expect(resolveDynamicOrgBotTarget(TEAM, '$manager')).toBeNull()
    expect(resolveDynamicOrgBotTarget(TEAM, '$chief')?.id).toBe('chief')
  })

  it('derives role authorities cleanly across balanced, autonomous, and approval policies', () => {
    const chief = TEAM[0]!
    const lead = TEAM[1]!
    const member = TEAM[3]!

    const balanced = effectiveBotAuthority(chief, 'balanced')
    expect(balanced.manageSharedHub).toBe(true)
    expect(balanced.manageEventRules).toBe(true)
    expect(balanced.allowShellEventRules).toBe(false)
    expect(balanced.requiresOwnerApprovalForGlobalConfig).toBe(false)

    const autonomous = effectiveBotAuthority(chief, 'autonomous')
    expect(autonomous.allowShellEventRules).toBe(true)
    expect(autonomous.allowAutoCreateSubordinates).toBe(true)

    const approval = effectiveBotAuthority(chief, 'approval')
    expect(approval.requiresOwnerApprovalForGlobalConfig).toBe(true)
    expect(approval.requiresOwnerApprovalForShellRules).toBe(true)

    // Principle of Attenuation: Lead can delegate own rules/soul, never global shared hub.
    expect(canIssuerDelegateGrant(lead, 'manage_own_rules', 'balanced')).toBe(true)
    expect(canIssuerDelegateGrant(lead, 'manage_shared_hub', 'balanced')).toBe(false)
    expect(canIssuerDelegateGrant(chief, 'manage_shared_hub', 'balanced')).toBe(true)
    expect(canIssuerDelegateGrant(member, 'manage_own_rules', 'balanced')).toBe(false)
  })

  it('builds a nested org tree sorted by role then name', () => {
    const tree = buildOrgTreeNodes(TEAM)
    expect(tree).toHaveLength(1)
    expect(tree[0]?.botId).toBe('chief')
    expect(tree[0]?.children.map((node) => node.botId)).toEqual(['eng-lead', 'ops-lead'])
    expect(tree[0]?.children[0]?.children.map((node) => node.botId)).toEqual(['be', 'fe'])
  })
})
