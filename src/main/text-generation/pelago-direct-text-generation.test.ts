// Verifies Pelago Direct zero-CLI resolution & in-process execution across all Source Control AI & Dictation operations [一.11].
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveSourceControlAiForOperation } from '../../shared/source-control/ai/source-control-ai-operation-resolution'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { runGenerationRequest } from './agent-generation-request'
import { prepareLocalCommitMessageAgentEnv } from './execution/commit-message-agent-environment'
import { discoverModelsLocal } from './models/commit-message-model-discovery'
import { generatePullRequestFields } from './requests/source-control-text-generation-requests'
import type { SpawnSourceControlAgent } from './source-control-text-generation-types'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Pelago Direct AI text generation parity [一.11]', () => {
  it('resolves pelago-direct as default fallback for all operations when external CLIs are not opted in or Model Fabric default is set', () => {
    const ops = [
      'commitMessage',
      'pullRequest',
      'branchName',
      'conversationName',
      'dictationCleanup'
    ] as const
    for (const operation of ops) {
      const zeroCli = resolveSourceControlAiForOperation({
        settings: {
          pelagoEnabledExternalAgents: []
        },
        operation
      })
      expect(zeroCli.ok).toBe(true)
      if (zeroCli.ok) {
        expect(zeroCli.value.params.agentId).toBe('pelago-direct')
      }

      const withFabricDefault = resolveSourceControlAiForOperation({
        settings: {
          pelagoDefaultModelFabric: { providerId: 'openai-main', modelId: 'gpt-4o-mini' }
        },
        operation
      })
      expect(withFabricDefault.ok).toBe(true)
      if (withFabricDefault.ok) {
        expect(withFabricDefault.value.params.agentId).toBe('pelago-direct')
      }
    }
  })

  it('executes pelago-direct in-process via Model Fabric completeIrText with zero CLI spawns', async () => {
    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        {
          id: 'openai-main',
          label: 'OpenAI',
          presetId: 'openai',
          protocol: 'openai-chat',
          baseUrl: 'https://api.openai.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [
            {
              keyId: 'k1',
              label: 'main',
              maskedTail: '…1111',
              enabled: true,
              order: 0,
              addedAt: 1
            }
          ],
          models: [{ id: 'gpt-5-mini', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })

    const completeSpy = vi.spyOn(getHostModelFabricService(), 'completeIrText').mockResolvedValue({
      providerId: 'openai-main',
      modelId: 'gpt-5-mini',
      protocol: 'openai-chat',
      text: 'feat(direct): wire Model Fabric into source control text generation',
      response: {
        id: 'resp-text-1',
        model: 'gpt-5-mini',
        parts: [
          {
            kind: 'text',
            text: 'feat(direct): wire Model Fabric into source control text generation'
          }
        ],
        stopReason: 'end_turn',
        usage: { inputTokens: 80, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 }
      },
      usage: { inputTokens: 80, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 }
    })

    const spawnSpy = vi.fn() as unknown as SpawnSourceControlAgent

    const envRes = await prepareLocalCommitMessageAgentEnv('pelago-direct', undefined)
    expect(envRes).toEqual({ ok: true })

    const discovered = await discoverModelsLocal({
      agentId: 'pelago-direct',
      env: undefined,
      options: {},
      backslash: 'escape',
      spawnAgent: spawnSpy
    })
    expect(discovered.success).toBe(true)
    if (discovered.success) {
      expect(discovered.models.map((m) => m.id)).toContain('openai-main/gpt-5-mini')
    }

    const result = await runGenerationRequest({
      params: {
        agentId: 'pelago-direct',
        model: 'openai-main/gpt-5-mini',
        thinkingLevel: 'low'
      },
      prompt: 'Generate a commit message for staged changes',
      target: { kind: 'local', cwd: '/tmp/repo' },
      operation: 'commit-message',
      spawnAgent: spawnSpy
    })

    expect(spawnSpy).not.toHaveBeenCalled()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.rawOutput).toBe(
        'feat(direct): wire Model Fabric into source control text generation'
      )
      expect(result.agentLabel).toBe('Pelago Direct')
    }
    expect(completeSpy).toHaveBeenCalledTimes(1)
    expect(completeSpy.mock.calls[0]![1].reasoningEffort).toBe('low')
  })

  it('[P1-19b] strips prefilled and paired <think> reasoning blocks during pelago-direct PR generation', async () => {
    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        {
          id: 'deepseek-main',
          label: 'DeepSeek',
          presetId: 'deepseek',
          protocol: 'openai-chat',
          baseUrl: 'https://api.deepseek.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [
            { keyId: 'k1', label: 'k', maskedTail: '…1', enabled: true, order: 0, addedAt: 1 }
          ],
          models: [{ id: 'deepseek-reasoner', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })

    const prContext = {
      branch: 'feat/fix-pr',
      base: 'main',
      branchChangedByPreparation: false,
      currentTitle: '',
      currentBody: '',
      currentDraft: false,
      commitSummary: 'fix: strip think tags',
      changeSummary: '1 file changed',
      patch: '+const ok = true'
    }
    const spawnSpy = vi.fn() as unknown as SpawnSourceControlAgent

    vi.spyOn(getHostModelFabricService(), 'completeIrText').mockResolvedValueOnce({
      providerId: 'deepseek-main',
      modelId: 'deepseek-reasoner',
      protocol: 'openai-chat',
      text: 'Let me analyze {code} changes carefully.</think>\n{"base":"main","title":"Strip reasoning tags in PR output","body":"## Problem\\nThink tags broke JSON.\\n## Solution\\nStrip reasoning preamble.","draft":false}',
      response: {
        id: 'resp-pr-1',
        model: 'deepseek-reasoner',
        parts: [],
        stopReason: 'end_turn',
        usage: { inputTokens: 50, outputTokens: 30, cacheReadTokens: 0, cacheCreationTokens: 0 }
      },
      usage: { inputTokens: 50, outputTokens: 30, cacheReadTokens: 0, cacheCreationTokens: 0 }
    })

    const res = await generatePullRequestFields({
      context: prContext,
      params: { agentId: 'pelago-direct', model: 'deepseek-main/deepseek-reasoner' },
      target: { kind: 'local', cwd: '/tmp/repo' },
      spawnAgent: spawnSpy
    })
    expect(res.success).toBe(true)
    if (res.success) {
      expect(res.fields.title).toBe('Strip reasoning tags in PR output')
      expect(res.fields.base).toBe('main')
    }
  })
})
