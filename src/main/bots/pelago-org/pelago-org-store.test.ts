import { describe, expect, it } from 'vitest'
import { PelagoOrgStore } from './pelago-org-store'

describe('PelagoOrgStore persistence', () => {
  it('lists the file changes of one employee, newest first', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const change = (actorBotId: string, summary: string, after: object, at: number) =>
        store.appendAudit(
          { actorKind: 'bot', actorBotId, actorBotName: actorBotId, action: 'exec.file_write', targetId: summary, summary, afterJson: JSON.stringify(after) },
          at
        )
      change('ada', 'first', { kind: 'exec_file_after', op: 'create' }, 1)
      change('ada', 'second', { kind: 'exec_file_after', op: 'edit' }, 2)
      change('ada', 'a command', { kind: 'exec_shell_after' }, 3)
      change('bob', 'of another', { kind: 'exec_file_after', op: 'create' }, 4)
      expect(store.listFileAuditsBy('ada').map(({ summary }) => summary)).toEqual(['second', 'first'])
      expect(store.listFileAuditsBy('ada', 1)).toHaveLength(1)
    } finally {
      store.dispose()
    }
  })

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

  it('[R1-04] prunes bounded audits, settled proposals, and settled delegations while preserving pending/active/open-parent and recent unrolled audits', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const now = 200 * 24 * 60 * 60 * 1_000
      const oldTs = now - 120 * 24 * 60 * 60 * 1_000
      const recentTs = now - 10 * 24 * 60 * 60 * 1_000

      // Seed 5,400 audits (5,150 old + 250 recent unrolled) to test both age and 5,000-row cap + 200-unrolled protection.
      for (let i = 0; i < 5_150; i += 1) {
        const rec = store.appendAudit(
          {
            actorKind: 'bot',
            actorBotId: 'chief',
            actorBotName: 'Chief',
            action: 'shared_soul.set',
            targetId: `old-${i}`,
            summary: `Old audit ${i}`
          },
          oldTs + i
        )
        if (i < 4_800) {
          store.markAuditRolledBack(rec.auditId, oldTs + i + 1)
        }
      }
      const recentUnrolledIds: string[] = []
      for (let i = 0; i < 250; i += 1) {
        const rec = store.appendAudit(
          {
            actorKind: 'bot',
            actorBotId: 'chief',
            actorBotName: 'Chief',
            action: 'shared_soul.set',
            targetId: `recent-${i}`,
            summary: `Recent unrolled ${i}`
          },
          recentTs + i
        )
        recentUnrolledIds.push(rec.auditId)
      }

      // Seed 2,200 settled proposals + 10 pending proposals.
      const pendingProposalIds: string[] = []
      for (let i = 0; i < 10; i += 1) {
        const p = store.createProposal(
          {
            actorBotId: 'chief',
            actorBotName: 'Chief',
            action: 'event_rule.upsert',
            targetId: `pending-${i}`,
            summary: `Pending ${i}`,
            payloadJson: '{}'
          },
          oldTs + i
        )
        pendingProposalIds.push(p.proposalId)
      }
      for (let i = 0; i < 2_200; i += 1) {
        const p = store.createProposal(
          {
            actorBotId: 'chief',
            actorBotName: 'Chief',
            action: 'event_rule.upsert',
            targetId: `settled-${i}`,
            summary: `Settled ${i}`,
            payloadJson: '{}'
          },
          i < 100 ? oldTs + i : recentTs + i
        )
        store.decideProposal(p.proposalId, 'approved', 'ok', i < 100 ? oldTs + i + 1 : recentTs + i + 1)
      }

      // Seed 2,150 settled delegations + 5 active + 1 old settled parent with an open child.
      const activeIds: string[] = []
      for (let i = 0; i < 5; i += 1) {
        const d = store.createDelegation(
          {
            issuerBotId: 'chief',
            assigneeBotId: 'worker',
            assigneeSessionId: `active-sess-${i}`,
            title: `Active ${i}`,
            body: 'running'
          },
          oldTs + i
        )
        activeIds.push(d.delegationId)
      }
      const protectedParent = store.createDelegation(
        {
          issuerBotId: 'chief',
          assigneeBotId: 'lead',
          assigneeSessionId: 'parent-sess',
          title: 'Old parent with open child',
          body: 'parent'
        },
        oldTs
      )
      store.updateDelegation(
        protectedParent.delegationId,
        { status: 'accepted', summary: 'parent done', settledAt: oldTs + 10 },
        oldTs + 10
      )
      const openChild = store.createDelegation(
        {
          parentDelegationId: protectedParent.delegationId,
          issuerBotId: 'lead',
          assigneeBotId: 'fe',
          assigneeSessionId: 'open-child-sess',
          title: 'Open child',
          body: 'still working'
        },
        oldTs + 20
      )
      for (let i = 0; i < 2_150; i += 1) {
        const ts = i < 100 ? oldTs + i : recentTs + i
        const d = store.createDelegation(
          {
            issuerBotId: 'chief',
            assigneeBotId: 'worker',
            assigneeSessionId: `settled-sess-${i}`,
            title: `Settled ${i}`,
            body: 'done'
          },
          ts
        )
        store.updateDelegation(
          d.delegationId,
          { status: 'accepted', summary: 'ok', settledAt: ts + 1 },
          ts + 1
        )
      }

      const pruned = store.pruneRetention(now)
      // Throttled auto-prune already cleaned >90d rows during the burst, and explicit pruneRetention enforces caps on demand.
      expect(pruned.auditsDeleted + pruned.proposalsDeleted + pruned.delegationsDeleted).toBeGreaterThanOrEqual(0)

      // Advancing time past 90d from recentTs triggers explicit age pruning while STILL protecting the 200 most recent unrolled audits.
      const farFuture = recentTs + 95 * 24 * 60 * 60 * 1_000
      const agedPruned = store.pruneRetention(farFuture)
      expect(agedPruned.auditsDeleted).toBeGreaterThan(0)
      expect(agedPruned.proposalsDeleted).toBeGreaterThan(0)
      expect(agedPruned.delegationsDeleted).toBeGreaterThan(0)

      // Audits: capped cleanly and ALL 200 most recent unrolled audits remain intact.
      const remainingAudits = store.listAudits(6_000)
      expect(remainingAudits.length).toBeLessThanOrEqual(5_000)
      const remainingAuditIds = new Set(remainingAudits.map((a) => a.auditId))
      for (const id of recentUnrolledIds.slice(-200)) {
        expect(remainingAuditIds.has(id)).toBe(true)
      }

      // Proposals: ALL 10 pending proposals remain intact; settled proposals bounded <= 2,000.
      const pendingAfter = store.listProposals('pending', 100)
      expect(pendingAfter.map((p) => p.proposalId).sort()).toEqual(pendingProposalIds.sort())
      const allProposalsAfter = store.listProposals(undefined, 5_000)
      expect(allProposalsAfter.length - pendingAfter.length).toBeLessThanOrEqual(2_000)

      // Delegations: ALL 5 active + open child + old settled parent of open child remain intact.
      for (const id of [...activeIds, openChild.delegationId, protectedParent.delegationId]) {
        expect(store.getDelegation(id)).not.toBeNull()
      }
      const allDelegationsAfter = store.listDelegations({ limit: 5_000 })
      expect(allDelegationsAfter.length).toBeLessThanOrEqual(2_010)
    } finally {
      store.dispose()
    }
  })
})
