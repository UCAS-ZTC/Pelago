// Regression test for D089:
// Edit trials must preserve once, sourceContext, runContext, launchSetupPatch, repo, workspace,
// and projectId inside pendingChanges instead of silently dropping them on save/accept.
import { describe, expect, it } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import { effectiveAutomationForRun, extractTrialPendingChanges } from './automation-trial'

const NOW = Date.parse('2026-12-01T10:00:00Z')

describe('edit-trial pendingChanges preserves all update fields (D089)', () => {
  it('retains once, sourceContext, runContext, launchSetupPatch, repo, workspace, and projectId', () => {
    const updates = {
      name: 'Updated Name',
      once: { by: NOW + 60_000 },
      sourceContext: {
        provider: 'linear' as const,
        hostId: 'local',
        accountId: 'acc-1'
      },
      runContext: {
        projectId: 'proj-2',
        hostId: 'local',
        projectHostSetupId: 'setup-2',
        repoId: 'repo-2',
        path: '/work/repo-2'
      },
      launchSetupPatch: { model: 'gpt-6.1-terra' },
      repo: 'name:repo-2',
      workspace: 'path:/work/repo-2',
      projectId: 'repo-2'
    }

    const pending = extractTrialPendingChanges(updates as never)
    expect(pending.once).toEqual(updates.once)
    expect(pending.sourceContext).toEqual(updates.sourceContext)
    expect(pending.runContext).toEqual(updates.runContext)
    expect(pending.launchSetupPatch).toEqual(updates.launchSetupPatch)
    expect(pending.repo).toBe('name:repo-2')
    expect(pending.workspace).toBe('path:/work/repo-2')
    expect(pending.projectId).toBe('repo-2')

    const baseAutomation: Automation = {
      id: 'auto-d089',
      name: 'Original',
      prompt: 'Run check',
      precheck: null,
      agentId: 'codex',
      projectId: 'repo-1',
      executionTargetType: 'local',
      executionTargetId: 'local',
      schedulerOwner: 'local_host_service',
      workspaceMode: 'existing',
      workspaceId: 'ws-1',
      baseBranch: null,
      reuseSession: false,
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: NOW,
      enabled: true,
      nextRunAt: NOW,
      missedRunPolicy: 'run_once_within_grace',
      missedRunGraceMinutes: 60,
      trial: {
        kind: 'edit',
        status: 'running',
        pendingChanges: pending,
        createdAt: NOW,
        updatedAt: NOW
      },
      createdAt: NOW,
      updatedAt: NOW
    }

    const effective = effectiveAutomationForRun(baseAutomation, {
      trial: true,
      trialKind: 'edit'
    })
    expect(effective.once).toEqual(updates.once)
    expect(effective.sourceContext).toEqual(updates.sourceContext)
    expect(effective.runContext).toEqual(updates.runContext)
    expect(effective.projectId).toBe('repo-2')
  })
})
