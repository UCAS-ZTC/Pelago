import { describe, expect, it } from 'vitest'
import { PelagoOrgStore } from './pelago-org-store'

describe('PelagoOrgStore persistence', () => {
  it('stores audits, pending proposals, and delegations with stall and child tracking', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const audit = store.appendAudit({
        actorKind: 'bot',
        actorBotId: 'chief',
        actorBotName: 'Chief',
        action: 'shared_soul.set',
        targetId: '_shared/SOUL.md',
        summary: 'Updated global SOUL',
        beforeJson: JSON.stringify({ text: 'old' }),
        afterJson: JSON.stringify({ text: 'new' })
      })
      expect(store.listAudits(10)).toHaveLength(1)
      expect(store.markAuditRolledBack(audit.auditId)?.rolledBackAt).not.toBeNull()

      const proposal = store.createProposal({
        actorBotId: 'chief',
        actorBotName: 'Chief',
        action: 'event_rule.upsert',
        targetId: 'rule-shell',
        summary: 'Add shell rule',
        payloadJson: JSON.stringify({ name: 'Shell' })
      })
      expect(store.listProposals('pending')).toHaveLength(1)
      expect(store.decideProposal(proposal.proposalId, 'approved', 'ok')?.status).toBe('approved')
      expect(store.listProposals('pending')).toHaveLength(0)

      const parent = store.createDelegation(
        {
          issuerBotId: 'chief',
          assigneeBotId: 'lead',
          assigneeSessionId: 'sess-lead',
          title: 'Ship V1.2',
          body: 'Coordinate FE and BE',
          timeoutMs: 60_000
        },
        1_000
      )
      const child = store.createDelegation(
        {
          batchId: 'batch-1',
          parentDelegationId: parent.delegationId,
          issuerBotId: 'lead',
          assigneeBotId: 'fe',
          assigneeSessionId: 'sess-fe',
          title: 'Build UI',
          body: 'Create org tree',
          notifyPolicy: 'batch_all',
          grantScopes: ['manage_own_rules'],
          timeoutMs: 60_000
        },
        1_000
      )

      expect(store.findActiveDelegationBySession('sess-fe')?.delegationId).toBe(child.delegationId)
      expect(store.hasOpenChildDelegations(parent.delegationId)).toBe(true)
      expect(store.listStallCandidates(30_000)).toHaveLength(0)
      expect(store.listStallCandidates(65_000)).toHaveLength(2)

      store.updateDelegation(child.delegationId, {
        status: 'submitted',
        autoCaptured: true,
        summary: 'Done',
        settledAt: 10_000
      })
      expect(store.hasOpenChildDelegations(parent.delegationId)).toBe(false)
    } finally {
      store.dispose()
    }
  })

  it('persists departments and group metadata, promotes child departments on delete, and cleans dangling refs', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const root = store.upsertDepartment({
        deptId: 'dept-growth',
        name: '内容增长中心',
        kind: 'division',
        headBotId: 'bot-vp',
        charter: '负责全渠道增长'
      })
      const mid = store.upsertDepartment({
        name: '新媒体运营部',
        parentDeptId: root.deptId,
        headBotId: 'bot-lead',
        linkedGroupId: 'grp-social'
      })
      const leaf = store.upsertDepartment({
        name: 'X运营小组',
        kind: 'squad',
        parentDeptId: mid.deptId
      })
      store.upsertGroupMeta({
        groupId: 'grp-social',
        kind: 'department',
        leaderBotId: 'bot-lead',
        purpose: '日常选题协作',
        syncedDeptBotIds: ['bot-lead', 'bot-writer', 'bot-lead']
      })
      expect(store.listDepartments()).toHaveLength(3)
      expect(store.getGroupMeta('grp-social')?.leaderBotId).toBe('bot-lead')
      expect(store.getGroupMeta('grp-social')?.syncedDeptBotIds).toEqual([
        'bot-lead',
        'bot-writer'
      ])

      // Editing purpose/leader without syncedDeptBotIds must preserve existing syncedDeptBotIds.
      store.upsertGroupMeta({
        groupId: 'grp-social',
        purpose: '更新频道职责'
      })
      expect(store.getGroupMeta('grp-social')?.syncedDeptBotIds).toEqual([
        'bot-lead',
        'bot-writer'
      ])

      store.clearDepartmentHeadBot('bot-lead')
      expect(store.getDepartment(mid.deptId)?.headBotId).toBeNull()
      expect(store.getGroupMeta('grp-social')?.leaderBotId).toBeNull()

      store.unlinkDepartmentGroup('grp-social')
      expect(store.getDepartment(mid.deptId)?.linkedGroupId).toBeNull()
      expect(store.getGroupMeta('grp-social')).toBeNull()

      const deleted = store.deleteDepartment(mid.deptId)
      expect(deleted.promotedChildIds).toEqual([leaf.deptId])
      expect(store.getDepartment(leaf.deptId)?.parentDeptId).toBe(root.deptId)
    } finally {
      store.dispose()
    }
  })
})
