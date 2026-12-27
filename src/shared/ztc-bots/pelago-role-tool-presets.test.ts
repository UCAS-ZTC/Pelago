// Unit tests for Issue 5f: Role/Department-Based Least-Privilege Tool Presets & Backwards Compatibility.
import { describe, expect, it } from 'vitest'
import { newBotRecord } from '../../main/bots/bot-new-record'
import { applyZtcSharedDefaultsToDraft } from '../../main/bots/ztc-shared/ztc-shared-defaults-and-skills'
import {
  buildCreateBotToolPolicyFields,
  createToolPolicyDraftForPreset,
  getPelagoRoleToolPreset,
  inferPelagoRoleToolPreset,
  PELAGO_ROLE_TOOL_PRESET_IDS,
  resolveHostMcpWhitelistForPreset,
  type PelagoHostMcpCandidate
} from './pelago-role-tool-presets'

const SAMPLE_HOST_MCPS: readonly PelagoHostMcpCandidate[] = [
  { id: 'mcp-keenable', name: 'keenable', detail: 'web search & fetch' },
  { id: 'mcp-xhs', name: 'xiaohongshu-ops', detail: 'social content publishing' },
  { id: 'mcp-notion', name: 'notion', detail: 'team wiki' },
  { id: 'mcp-arxiv', name: 'arxiv-paper', detail: 'academic papers' },
  { id: 'mcp-consensus', name: 'consensus', detail: 'scientific literature search' },
  { id: 'mcp-sysctrl', name: 'desktop-control', detail: 'os-control win32 automation' },
  { id: 'mcp-github', name: 'github', detail: 'git repos and pull requests' },
  { id: 'mcp-postgres', name: 'postgres-prod', detail: 'database query' }
]

describe('pelago-role-tool-presets (Issue 5f)', () => {
  it('infers recommended role presets from Chinese/English names, departments, roles, and template categories', () => {
    expect(inferPelagoRoleToolPreset({ name: '小红书内容运营' })).toBe('content_ops')
    expect(inferPelagoRoleToolPreset({ departmentName: '社媒增长部' })).toBe('content_ops')
    expect(inferPelagoRoleToolPreset({ name: 'Frontend Engineer', departmentName: '研发部' })).toBe('engineering')
    expect(inferPelagoRoleToolPreset({ name: '后端测试专家' })).toBe('engineering')
    expect(inferPelagoRoleToolPreset({ name: '论文调研助手', departmentName: '科研组' })).toBe('research')
    expect(inferPelagoRoleToolPreset({ name: '总裁助理' })).toBe('chief_of_staff')
    expect(inferPelagoRoleToolPreset({ role: 'chief', name: 'Ada' })).toBe('chief_of_staff')
    expect(inferPelagoRoleToolPreset({ templateCategory: 'growth', name: 'Nova' })).toBe('content_ops')
    expect(inferPelagoRoleToolPreset({ templateCategory: 'research', name: 'Nova' })).toBe('research')
    expect(inferPelagoRoleToolPreset({ templateCategory: 'coding', name: 'Nova' })).toBe('engineering')
    expect(inferPelagoRoleToolPreset({ name: '行政客服支持' })).toBe('operations')
  })

  it('excludes academic paper, consensus, system-control, and low-level dev MCPs for content_ops by default', () => {
    const resolved = resolveHostMcpWhitelistForPreset('content_ops', SAMPLE_HOST_MCPS)
    expect(resolved.enabledIds).toEqual(['mcp-keenable', 'mcp-xhs', 'mcp-notion'])
    expect(resolved.disabledIds).toEqual([
      'mcp-arxiv',
      'mcp-consensus',
      'mcp-sysctrl',
      'mcp-github',
      'mcp-postgres'
    ])
  })

  it('includes paper/consensus/keenable for research and dev/git/db MCPs for engineering while blocking system-control', () => {
    const research = resolveHostMcpWhitelistForPreset('research', SAMPLE_HOST_MCPS)
    expect(research.enabledIds).toContain('mcp-arxiv')
    expect(research.enabledIds).toContain('mcp-consensus')
    expect(research.enabledIds).toContain('mcp-keenable')
    expect(research.disabledIds).toContain('mcp-sysctrl')
    expect(research.disabledIds).toContain('mcp-xhs')

    const eng = resolveHostMcpWhitelistForPreset('engineering', SAMPLE_HOST_MCPS)
    expect(eng.enabledIds).toContain('mcp-github')
    expect(eng.enabledIds).toContain('mcp-postgres')
    expect(eng.enabledIds).toContain('mcp-keenable')
    expect(eng.disabledIds).toContain('mcp-arxiv')
    expect(eng.disabledIds).toContain('mcp-consensus')
    expect(eng.disabledIds).toContain('mcp-sysctrl')
  })

  it('enables every host MCP server when custom_all (Inherit all) is selected', () => {
    const all = resolveHostMcpWhitelistForPreset('custom_all', SAMPLE_HOST_MCPS)
    expect(all.enabledIds).toHaveLength(SAMPLE_HOST_MCPS.length)
    expect(all.disabledIds).toEqual([])
  })

  it('applies creation-time least-privilege tool fields only to newly created bots without altering existing bots', async () => {
    const existingBot = newBotRecord({ name: 'Legacy Chief' }, 1_700_000_000_000)
    // Legacy bots have undefined google/hostMcpServers/disabledHostMcpIds (full backwards-compat inheritance).
    expect(existingBot.google).toBeUndefined()
    expect(existingBot.hostMcpServers).toBeUndefined()
    expect(existingBot.disabledHostMcpIds).toBeUndefined()

    const draftPreset = createToolPolicyDraftForPreset('content_ops', SAMPLE_HOST_MCPS)
    const createFields = buildCreateBotToolPolicyFields(draftPreset)
    const rawNewBot = newBotRecord({ name: '小红书运营', ...createFields }, 1_700_000_001_000)
    const applied = await applyZtcSharedDefaultsToDraft(
      rawNewBot,
      { name: '小红书运营', ...createFields },
      { fs: { readText: async () => null }, botsRoot: '/tmp/test-bots' }
    )

    expect(applied.google).toBe(false)
    expect(applied.hostMcpServers).toBe(true)
    expect(applied.webAccessEnabled).toBe(true)
    expect(applied.disabledHostMcpIds).toEqual([
      'mcp-arxiv',
      'mcp-consensus',
      'mcp-sysctrl',
      'mcp-github',
      'mcp-postgres'
    ])
    // Existing legacy bot remains completely untouched.
    expect(existingBot.google).toBeUndefined()
    expect(existingBot.disabledHostMcpIds).toBeUndefined()
  })

  it('keeps preset capabilities strictly aligned with fields applied by bots.create', () => {
    for (const id of PELAGO_ROLE_TOOL_PRESET_IDS) {
      const preset = getPelagoRoleToolPreset(id)
      expect(Object.keys(preset.capabilities).sort()).toEqual([
        'googleEnabled',
        'hostMcpEnabled',
        'webAccessEnabled'
      ])
      const draft = createToolPolicyDraftForPreset(id, SAMPLE_HOST_MCPS)
      const fields = buildCreateBotToolPolicyFields(draft)
      expect(fields.webAccessEnabled).toBe(preset.capabilities.webAccessEnabled)
      expect(fields.google).toBe(preset.capabilities.googleEnabled)
      expect(fields.hostMcpServers).toBe(preset.capabilities.hostMcpEnabled)
    }
  })
})
