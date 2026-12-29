// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PelagoTopBarMountedContext } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import { localizeMcpProblemDetail, mcpServerStatus } from '@/components/settings/mcp-servers/mcp-server-words'
import type { McpServer } from '../../../../shared/mcp-servers/mcp-servers'
import SkillsPage from './SkillsPage'

const mocks = vi.hoisted(() => ({
  discoverSkills: vi.fn(),
  listOwnedShares: vi.fn(),
  readZtcSharedHub: vi.fn(),
  runtimeTarget: { kind: 'local' } as { kind: 'local' } | null
}))

vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', () => ({
  readZtcSharedHub: (...args: unknown[]) => mocks.readZtcSharedHub(...args)
}))
vi.mock('@/runtime/skills/configuration/runtime-skills-client', () => ({
  discoverSkillsForRuntimeTarget: (...args: unknown[]) => mocks.discoverSkills(...args)
}))
vi.mock('@/hooks/skills/discovery/use-active-skill-discovery-runtime-target', () => ({
  useActiveSkillDiscoveryRuntimeTarget: () => mocks.runtimeTarget
}))
vi.mock('./catalog/use-skill-discovery-host-label', () => ({
  useSkillDiscoveryHostLabel: () => null
}))
vi.mock('./deletion/use-skill-delete-flow', () => ({
  useSkillDeleteFlow: () => ({
    supported: true,
    unsupportedReason: null,
    running: false,
    result: null,
    reprobe: vi.fn(),
    requestDelete: vi.fn(),
    dismissResult: vi.fn()
  })
}))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

beforeEach(() => {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: false }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: false } as unknown as typeof state.settings)
  }))
  mocks.discoverSkills.mockResolvedValue({
    skills: [
      {
        id: 'skill-1',
        name: 'deploy-checklist',
        description: 'Pre-release deploy verification steps.',
        providers: ['agent-skills'],
        sourceKind: 'home',
        sourceLabel: '~/.codex/skills',
        rootPath: '/home/dev/.codex/skills',
        directoryPath: '/home/dev/.codex/skills/deploy-checklist',
        skillFilePath: '/home/dev/.codex/skills/deploy-checklist/SKILL.md',
        installed: true,
        updatedAt: 1700000000000
      },
      {
        id: 'skill-2',
        name: 'repo-lint-helper',
        description: 'Workspace lint automation.',
        providers: ['claude'],
        sourceKind: 'repo',
        sourceLabel: '.claude/skills',
        rootPath: '/repo/.claude/skills',
        directoryPath: '/repo/.claude/skills/repo-lint-helper',
        skillFilePath: '/repo/.claude/skills/repo-lint-helper/SKILL.md',
        installed: true,
        updatedAt: 1700000000000
      }
    ],
    sources: [],
    roots: []
  })
  mocks.readZtcSharedHub.mockResolvedValue({
    sharedSkills: [
      {
        name: 'daily-briefing',
        description: 'Team metrics briefing.',
        folder: 'daily-briefing'
      }
    ]
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload stub.
  window.api = {
    ...window.api,
    agents: { detectAgents: vi.fn(async () => []) },
    skills: {
      listOwnedShares: mocks.listOwnedShares,
      revokeShare: vi.fn(),
      onInstallProgress: () => () => {}
    }
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
})

describe('SkillsPage Company Desk hub canvas unification & MCP lost-login localization', () => {
  it('renders borderless Company Desk hub canvas without RailPage frame, double header, or redundant Close button when topbar is mounted', async () => {
    render(
      <PelagoTopBarMountedContext.Provider value={true}>
        <TooltipProvider>
          <SkillsPage />
        </TooltipProvider>
      </PelagoTopBarMountedContext.Provider>
    )

    await waitFor(() => {
      expect(screen.getByText('deploy-checklist')).toBeTruthy()
    })

    // Unified borderless hub canvas: no legacy RailPage box, no RailPageHeader band, no redundant Close button.
    expect(document.querySelector('[data-skills-page-hub-canvas="true"]')).not.toBeNull()
    expect(document.querySelector('[data-skills-hub-toolbar]')).not.toBeNull()
    expect(document.querySelector('[data-rail-page]')).toBeNull()
    expect(document.querySelector('[data-rail-page-header]')).toBeNull()
    expect(document.querySelector('[data-rail-page-close]')).toBeNull()

    // Shared skills card & discovered skills list are both visible and searchable.
    expect(screen.getByText('daily-briefing')).toBeTruthy()
    expect(screen.getByText('repo-lint-helper')).toBeTruthy()

    const search = screen.getByRole('textbox', { name: /Search skills/i })
    fireEvent.change(search, { target: { value: 'deploy' } })
    expect(screen.getByText('deploy-checklist')).toBeTruthy()
    expect(screen.queryByText('repo-lint-helper')).toBeNull()

    // New skill & refresh buttons remain present; universal skill provider uses plain wording.
    expect(screen.getByRole('button', { name: /Refresh/i })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /New Skill/i }).length).toBeGreaterThan(0)
    expect(screen.queryByText('Agent Skills')).toBeNull()
    expect(screen.getAllByText('General').length).toBeGreaterThan(0)
    const sharedDesc = screen.getByText(/A skill is a set of instructions/i)
    expect(sharedDesc.getAttribute('title')).toContain('skills')
  })

  it('localizes lost-login and unreadable-login MCP errors without leaking legacy brand names', () => {
    const t = ((key: string, fallback: string) => {
      if (key === 'pelago.mcp.lostLoginDetail') {
        return 'Pelago 在本机未找到该工具已保存的登录信息或密钥，请在 Pelago 中重新登录或重新填写密钥。'
      }
      if (key === 'pelago.mcp.unreadableLoginDetail') {
        return 'Pelago 无法在本机读取该服务器已保存的登录信息或密钥，请在 Pelago 的 MCP 服务器设置中重新登录或重新填写密钥。'
      }
      return fallback
    }) as Parameters<typeof localizeMcpProblemDetail>[1]

    const legacyLost =
      'Orca can’t find this tool’s saved sign-in or key on this computer. Sign in again, or enter its key again, in Orca.'
    const pelagoLost =
      'Pelago can’t find this tool’s saved sign-in or key on this computer. Sign in again, or enter its key again, in Pelago.'
    expect(localizeMcpProblemDetail(legacyLost, t)).toBe(
      'Pelago 在本机未找到该工具已保存的登录信息或密钥，请在 Pelago 中重新登录或重新填写密钥。'
    )
    expect(localizeMcpProblemDetail(pelagoLost, t)).toBe(
      'Pelago 在本机未找到该工具已保存的登录信息或密钥，请在 Pelago 中重新登录或重新填写密钥。'
    )

    const server: McpServer = {
      id: 's1',
      name: 'notion',
      transport: 'http',
      detail: 'https://mcp.notion.com/mcp',
      remote: true,
      sharedProcess: false,
      agentsOff: [],
      workspaces: { later: true, on: [], off: [] }
    }
    const status = mcpServerStatus(server, { kind: 'failed', detail: legacyLost }, 'Local', t)
    expect(status?.tone).toBe('failed')
    expect(status?.label).toContain('Pelago')
    expect(status?.label).not.toContain('Orca')
  })
})
