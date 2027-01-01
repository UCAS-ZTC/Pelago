// Regression test for D105:
// formatAutomationList must distinguish failed trial runs from ready/pending trials for both
// newly created tasks and staged edit trials.
import { describe, expect, it } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import { formatAutomationList } from './automation-format'

const NOW = Date.parse('2026-12-01T10:00:00Z')

function makeAuto(id: string, overrides: Partial<Automation>): Automation {
  return {
    id,
    name: `Task ${id}`,
    prompt: 'Check status',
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
    enabled: false,
    nextRunAt: NOW,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 60,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

describe('formatAutomationList renders failed trial states distinctly (D105)', () => {
  it('shows trial failed instead of ready/pending for failed new and edit trials', () => {
    const out = formatAutomationList({
      automations: [
        makeAuto('auto-new-failed', {
          enabled: false,
          trial: { kind: 'new', status: 'failed', createdAt: NOW, updatedAt: NOW }
        }),
        makeAuto('auto-edit-failed', {
          enabled: true,
          trial: { kind: 'edit', status: 'failed', createdAt: NOW, updatedAt: NOW }
        }),
        makeAuto('auto-new-ready', {
          enabled: false,
          trial: { kind: 'new', status: 'ready', createdAt: NOW, updatedAt: NOW }
        }),
        makeAuto('auto-edit-ready', {
          enabled: true,
          trial: { kind: 'edit', status: 'ready', createdAt: NOW, updatedAt: NOW }
        })
      ]
    })

    expect(out).toContain('auto-new-failed  Task auto-new-failed  [Owner: Workspace]  codex  trial failed (not enabled)')
    expect(out).toContain('auto-edit-failed  Task auto-edit-failed  [Owner: Workspace]  codex  enabled (edit trial failed)')
    expect(out).toContain('auto-new-ready  Task auto-new-ready  [Owner: Workspace]  codex  tried, not enabled yet')
    expect(out).toContain('auto-edit-ready  Task auto-edit-ready  [Owner: Workspace]  codex  enabled (edit trial pending)')
  })
})
