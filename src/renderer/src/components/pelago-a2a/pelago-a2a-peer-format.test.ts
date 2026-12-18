// Unit tests for zero-cost A2A Ping summary and Test Run result/artifact rendering.
import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoA2aTask } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import {
  formatA2aErrorMessage,
  formatA2aPingSummary,
  formatA2aTaskResultSummary,
  labelA2aTaskState
} from './pelago-a2a-peer-format'

const mockT: Translate = ((key: string, fallback: string, opts?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    'pelago.a2a.transportSse': 'SSE 流式',
    'pelago.a2a.pingSummary': '在线 · {{ms}}ms · {{skills}} 项技能 · {{transport}}',
    'pelago.a2a.taskState.completed': '已完成',
    'pelago.a2a.taskState.failed': '失败',
    'pelago.a2a.error.unauthorized': '认证失败（HTTP 401）',
    'pelago.a2a.error.notFound': '未找到 Agent Card（HTTP 404）',
    'pelago.a2a.error.unreachable': '无法连接到远端节点',
    'pelago.a2a.error.timeout': '请求超时'
  }
  const tpl = map[key] ?? fallback
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts?.[k] ?? ''))
}) as Translate

describe('pelago-a2a-peer-format', () => {
  it('formats zero-cost Ping summary and renders both status.message.parts and task.artifacts for Test Run', () => {
    const peer = {
      peerId: 'p1',
      name: 'Team A',
      cardUrl: 'https://a.example/.well-known/agent-card.json',
      endpointUrl: 'https://a.example/a2a',
      allowPrivateNetwork: false,
      authKind: 'none' as const,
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
    }
    const pingText = formatA2aPingSummary(peer, 42)
    expect(pingText).toContain('42ms')
    expect(pingText).toContain('0-cost')

    const localizedPing = formatA2aPingSummary(peer, 42, mockT)
    expect(localizedPing).toBe('在线 · 42ms · 1 项技能 · SSE 流式')
    expect(labelA2aTaskState('completed', mockT)).toBe('已完成')
    expect(labelA2aTaskState('failed', mockT)).toBe('失败')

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

  it('localizes common A2A errors while keeping raw technical detail (G-08)', () => {
    const err401 = formatA2aErrorMessage('Remote Agent Card probe failed with HTTP 401.', mockT)
    expect(err401.message).toBe('认证失败（HTTP 401）')
    expect(err401.detail).toContain('HTTP 401')

    const err404 = formatA2aErrorMessage('Remote Agent Card probe failed with HTTP 404.', mockT)
    expect(err404.message).toBe('未找到 Agent Card（HTTP 404）')

    const errNet = formatA2aErrorMessage('connect ECONNREFUSED 127.0.0.1:47835', mockT)
    expect(errNet.message).toBe('无法连接到远端节点')
    expect(errNet.detail).toContain('ECONNREFUSED')

    const errTimeout = formatA2aErrorMessage('Remote Agent Card probe timed out after 15000ms.', mockT)
    expect(errTimeout.message).toBe('请求超时')
  })
})
