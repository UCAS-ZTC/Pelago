import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ModelCatalog from '../../pelago-direct/pelago-direct-model-catalog'

const mocks = vi.hoisted(() => ({
  listPelagoDirectModelOptions: vi.fn(),
  readHostGlobalDefaultModelFabric: vi.fn(),
  collectActiveModelFabricVaultSecrets: vi.fn(),
  completeIrText: vi.fn()
}))

vi.mock('../../pelago-direct/pelago-direct-model-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof ModelCatalog>()
  return {
    ...actual,
    listPelagoDirectModelOptions: (...args: unknown[]) => mocks.listPelagoDirectModelOptions(...args),
    readHostGlobalDefaultModelFabric: () => mocks.readHostGlobalDefaultModelFabric(),
    collectActiveModelFabricVaultSecrets: () => mocks.collectActiveModelFabricVaultSecrets()
  }
})

vi.mock('../../model-fabric/model-fabric-runtime-service', () => ({
  getHostModelFabricService: () => ({
    completeIrText: (...args: unknown[]) => mocks.completeIrText(...args)
  })
}))

import {
  generatePelagoDepartmentCharter,
  resolveCharterModelSelection
} from './pelago-department-charter-ai'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readHostGlobalDefaultModelFabric.mockReturnValue(null)
  mocks.collectActiveModelFabricVaultSecrets.mockResolvedValue([])
})

describe('pelago-department-charter-ai', () => {
  it('auto-selects a ready model from catalog.models even when defaultSelection is null and enriches prompt with memberNames', async () => {
    mocks.listPelagoDirectModelOptions.mockResolvedValue({
      defaultSelection: null,
      defaultModelId: null,
      models: [
        { id: 'custom-provider/experimental-x', label: 'Experimental X', description: 'Custom' },
        { id: 'openai/gpt-5-mini', label: 'GPT-5 Mini', description: 'OpenAI' }
      ]
    })
    mocks.completeIrText.mockResolvedValue({
      text: '1. 核心职责：统筹增长与获客实验。\n2. 协作与汇报：小美负责文案，小强负责数据复盘。\n3. 质量红线：发布前须经审核。'
    })

    const res = await generatePelagoDepartmentCharter({
      name: '增长运营部',
      kind: 'department',
      parentName: '商业化中心',
      memberNames: ['小美', '小强'],
      locale: 'zh'
    })

    expect(res.source).toBe('ai')
    expect(res.modelLabel).toBe('GPT-5 Mini')
    expect(res.fallbackReason).toBeNull()
    expect(res.charter).toContain('小美')

    const [dispatchCtx, irReq] = mocks.completeIrText.mock.calls[0] as [
      { selection: { providerId: string; modelId: string } },
      { messages: { parts: { text: string }[] }[]; maxTokens: number }
    ]
    expect(dispatchCtx.selection).toEqual({ providerId: 'openai', modelId: 'gpt-5-mini' })
    expect(irReq.maxTokens).toBeGreaterThanOrEqual(800)
    expect(irReq.messages[0]?.parts[0]?.text).toContain('小美')
    expect(irReq.messages[0]?.parts[0]?.text).toContain('小强')
    expect(irReq.messages[0]?.parts[0]?.text).toContain('商业化中心')
  })

  it('returns fallbackReason=no_model only when catalog has zero ready models', async () => {
    mocks.listPelagoDirectModelOptions.mockResolvedValue({
      defaultSelection: null,
      defaultModelId: null,
      models: []
    })

    const res = await generatePelagoDepartmentCharter({ name: '研发部', locale: 'zh' })
    expect(res.source).toBe('default')
    expect(res.fallbackReason).toBe('no_model')
    expect(res.fallbackDetail).toBeNull()
    expect(mocks.completeIrText).not.toHaveBeenCalled()
  })

  it('returns fallbackReason=timeout when upstream request aborts/times out', async () => {
    mocks.listPelagoDirectModelOptions.mockResolvedValue({
      defaultSelection: { providerId: 'openai', modelId: 'gpt-5' },
      defaultModelId: 'openai/gpt-5',
      models: [{ id: 'openai/gpt-5', label: 'GPT-5', description: 'OpenAI' }]
    })
    const abortErr = new Error('Request timed out')
    abortErr.name = 'AbortError'
    mocks.completeIrText.mockRejectedValue(abortErr)

    const res = await generatePelagoDepartmentCharter({ name: 'Product', locale: 'en' })
    expect(res.source).toBe('default')
    expect(res.fallbackReason).toBe('timeout')
    expect(res.fallbackDetail).toBeNull()
  })

  it('returns fallbackReason=error with secret-scrubbed detail and fallbackReason=empty on blank output', async () => {
    const fakeSecret = ['sk', 'live', 'secret1234567890'].join('-')
    mocks.collectActiveModelFabricVaultSecrets.mockResolvedValue([fakeSecret])
    mocks.listPelagoDirectModelOptions.mockResolvedValue({
      defaultSelection: { providerId: 'openai', modelId: 'gpt-5' },
      defaultModelId: 'openai/gpt-5',
      models: [{ id: 'openai/gpt-5', label: 'GPT-5', description: 'OpenAI' }]
    })
    mocks.completeIrText.mockRejectedValueOnce(new Error(`401 rejected token ${fakeSecret}`))

    const errRes = await generatePelagoDepartmentCharter({ name: 'Ops', locale: 'en' })
    expect(errRes.source).toBe('default')
    expect(errRes.fallbackReason).toBe('error')
    expect(errRes.fallbackDetail).toBeTruthy()
    expect(errRes.fallbackDetail).not.toContain(fakeSecret)

    mocks.completeIrText.mockResolvedValueOnce({ text: '   ' })
    const emptyRes = await generatePelagoDepartmentCharter({ name: 'Ops', locale: 'en' })
    expect(emptyRes.source).toBe('default')
    expect(emptyRes.fallbackReason).toBe('empty')
  })

  it('prefers catalog.defaultSelection over fallback scan when present', () => {
    const resolved = resolveCharterModelSelection({
      defaultSelection: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
      models: [
        { id: 'openai/gpt-5-mini', label: 'GPT-5 Mini', isDefault: false, efforts: [] },
        { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', isDefault: true, efforts: [] }
      ]
    })
    expect(resolved).toEqual({
      selection: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
      modelLabel: 'Claude Sonnet 4'
    })
  })
})
