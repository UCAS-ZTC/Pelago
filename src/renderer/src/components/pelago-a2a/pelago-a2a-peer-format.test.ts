// Unit tests for zero-cost A2A Ping summary and Test Run result/artifact rendering.
import { describe, expect, it } from 'vitest'
import type { PelagoA2aTask } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import { formatA2aPingSummary, formatA2aTaskResultSummary } from './pelago-a2a-peer-format'

describe('pelago-a2a-peer-format', () => {
  it('formats zero-cost Ping summary and renders both status.message.parts and task.artifacts for Test Run', () => {
    const pingText = formatA2aPingSummary(
      {
        peerId: 'p1',
        name: 'Team A',
        cardUrl: 'https://a.example/.well-known/agent-card.json',
        endpointUrl: 'https://a.example/a2a',
        allowPrivateNetwork: false,
        authKind: 'none',
        hasToken: false,
        enabled: true,
        cachedCard: {
          name: 'Team A',
          description: '',
          url: 'https://a.example/a2a',
          version: '1.0',
          protocolVersion: '0.2',
          capabilities: { streaming: true, pushNotifications: false, stateTransitionHistory: false },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [{ id: 's1', name: 'S1', description: '' }]
        },
        lastProbedAt: 1,
        lastProbeError: null,
        createdAt: 1,
        updatedAt: 1
      },
      42
    )
    expect(pingText).toContain('42ms')
    expect(pingText).toContain('0-cost')

    const task: PelagoA2aTask = {
      id: 't1',
      contextId: 'c1',
      status: {
        state: 'completed',
        timestamp: '2026-01-01T00:00:00Z',
        message: { role: 'agent', parts: [{ kind: 'text', text: 'Pipeline completed.' }] }
      },
      artifacts: [
        {
          artifactId: 'art-1',
          name: 'Q4 Audit',
          parts: [{ kind: 'text', text: 'Verified ARR: 2.4M' }]
        }
      ]
    }
    const rendered = formatA2aTaskResultSummary(task)
    expect(rendered).toContain('Pipeline completed.')
    expect(rendered).toContain('[Artifact: Q4 Audit]')
    expect(rendered).toContain('Verified ARR: 2.4M')
  })
})
