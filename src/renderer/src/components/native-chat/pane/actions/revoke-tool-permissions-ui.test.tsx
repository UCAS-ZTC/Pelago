// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import * as runtimeRpc from '@/runtime/rpc/calls/runtime-rpc-call'
import * as botWorkspace from '@/components/bots/bot-workspace'
import { PelagoTopBarMountedContext } from '@/pelago-shell/pelago-topbar-context'
import {
  PelagoDeskPaneActions,
  PelagoDeskSessionPill
} from '@/pelago-shell/PelagoDeskTopBarControls'
import { NativeChatPaneHeader } from './NativeChatPaneHeader'
import { NativeChatStructuredPaneMenuItems } from './NativeChatStructuredPaneMenuItems'
import { supportsSessionToolPermissionRevoke } from './use-revoke-tool-permissions'
import type { Bot } from '../../../../../../shared/bot-types'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

describe('W0-05 Revoke Tool Permissions provider gating & single-leaf Bot Desk TopBar discoverability', () => {
  it('supports pelago-direct and external ACP providers while excluding Claude, Codex, and Pi', () => {
    expect(supportsSessionToolPermissionRevoke('pelago-direct')).toBe(true)
    expect(supportsSessionToolPermissionRevoke('opencode')).toBe(true)
    expect(supportsSessionToolPermissionRevoke('opencode2')).toBe(true)
    expect(supportsSessionToolPermissionRevoke('grok')).toBe(true)
    expect(supportsSessionToolPermissionRevoke('cursor')).toBe(true)
    expect(supportsSessionToolPermissionRevoke('aug')).toBe(true)
    expect(supportsSessionToolPermissionRevoke('mimo-code')).toBe(true)

    expect(supportsSessionToolPermissionRevoke('claude')).toBe(false)
    expect(supportsSessionToolPermissionRevoke('codex')).toBe(false)
    expect(supportsSessionToolPermissionRevoke('pi')).toBe(false)
    expect(supportsSessionToolPermissionRevoke(undefined)).toBe(false)
    expect(supportsSessionToolPermissionRevoke(null)).toBe(false)
  })

  it('shows Revoke Tool Permissions in NativeChatPaneHeader only for supported providers', () => {
    const renderHeader = (agent: string) => {
      act(() => {
        root.render(
          <TooltipProvider>
            <PelagoTopBarMountedContext.Provider value={false}>
              <NativeChatPaneHeader
                tabId="tab-1"
                worktreeId="wt-1"
                groupId="grp-1"
                nativeChat={{ sessionId: 'sess-1', agent }}
                focused={true}
                colorScheme="light"
              />
            </PelagoTopBarMountedContext.Provider>
          </TooltipProvider>
        )
      })
    }

    renderHeader('pelago-direct')
    expect(container.querySelector('button[aria-label="Revoke Tool Permissions"]')).not.toBeNull()

    renderHeader('opencode')
    expect(container.querySelector('button[aria-label="Revoke Tool Permissions"]')).not.toBeNull()

    renderHeader('claude')
    expect(container.querySelector('button[aria-label="Revoke Tool Permissions"]')).toBeNull()

    renderHeader('codex')
    expect(container.querySelector('button[aria-label="Revoke Tool Permissions"]')).toBeNull()
  })

  it('gates Revoke Tool Permissions in NativeChatStructuredPaneMenuItems by provider support', () => {
    const renderMenu = (agent: string) => {
      act(() => {
        root.render(
          <DropdownMenu open>
            <DropdownMenuContent forceMount>
              <NativeChatStructuredPaneMenuItems
                pane={{
                  tabId: 'tab-menu-1',
                  worktreeId: 'wt-menu-1',
                  groupId: 'grp-menu-1',
                  sessionId: 'sess-menu-1',
                  agent
                }}
                leadingSeparator={false}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        )
      })
    }

    renderMenu('pelago-direct')
    expect(document.body.textContent).toContain('Revoke Tool Permissions')

    renderMenu('claude')
    expect(document.body.textContent).not.toContain('Revoke Tool Permissions')
  })

  it('surfaces Revoke Tool Permissions directly in single-leaf Bot Desk TopBar controls when supported and hides it for unsupported providers', async () => {
    const rpcSpy = vi.spyOn(runtimeRpc, 'callRuntimeRpc').mockResolvedValue({
      ok: true,
      sessionId: 'bot-sess-1',
      revokedCount: 2,
      supported: true
    } as never)

    const worktreeId = 'wt-bot-desk-revoke'
    const groupId = 'grp-bot-desk-1'
    const makeBot = (agent: Bot['agent']): Bot =>
      ({
        id: 'bot-1',
        hostId: 'local',
        name: 'Analyst',
        agent,
        folderWorkspaceId: 'folder-bot-revoke',
        chatSessionId: 'bot-sess-1',
        createdAt: Date.now(),
        updatedAt: Date.now()
      }) as Bot

    let currentBot = makeBot('pelago-direct')
    vi.spyOn(botWorkspace, 'useBotForChatTab').mockImplementation(() => currentBot)

    const setupDeskStore = (agent: string) => {
      currentBot = makeBot(agent as Bot['agent'])
      useAppStore.setState({
        groupsByWorktree: {
          [worktreeId]: [{ id: groupId, tabOrder: ['tab-bot-1'], activeTabId: 'tab-bot-1' } as never]
        },
        unifiedTabsByWorktree: {
          [worktreeId]: [
            {
              id: 'tab-bot-1',
              groupId,
              contentType: 'agent-session',
              entityId: 'bot-sess-1',
              agentSessionAgent: agent
            } as never
          ]
        }
      })
    }

    // Supported provider (`pelago-direct`): Revoke Tool Permissions button is visible & clickable in TopBar!
    setupDeskStore('pelago-direct')
    act(() => {
      root.render(
        <TooltipProvider>
          <PelagoDeskPaneActions activeBot={makeBot('pelago-direct')} worktreeId={worktreeId} />
        </TooltipProvider>
      )
    })
    const revokeBtn = container.querySelector<HTMLButtonElement>(
      '[data-pelago-desk-revoke-permissions]'
    )
    expect(revokeBtn).not.toBeNull()
    await act(async () => {
      revokeBtn!.click()
      await Promise.resolve()
    })
    expect(rpcSpy).toHaveBeenCalledWith(
      { kind: 'local' },
      'agentSession.revokeToolPermissions',
      { sessionId: 'bot-sess-1' }
    )

    // Unsupported provider (`claude`): button is cleanly hidden in TopBar!
    setupDeskStore('claude')
    act(() => {
      root.render(
        <TooltipProvider>
          <PelagoDeskPaneActions activeBot={makeBot('claude')} worktreeId={worktreeId} />
        </TooltipProvider>
      )
    })
    expect(container.querySelector('[data-pelago-desk-revoke-permissions]')).toBeNull()

    // Session pill (`PelagoDeskSessionPill`) also renders cleanly for both supported & unsupported bots.
    setupDeskStore('pelago-direct')
    act(() => {
      root.render(
        <PelagoDeskSessionPill
          activeBot={makeBot('pelago-direct')}
          activeGroup={null}
          worktreeId={worktreeId}
        />
      )
    })
    expect(container.querySelector('[data-pelago-desk-session-pill]')).not.toBeNull()
  })
})
