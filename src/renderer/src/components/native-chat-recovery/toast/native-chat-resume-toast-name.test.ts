import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { resumeToastChatName } from './native-chat-resume-toast-name'

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-1',
    name: '林小舟',
    hostId: 'local',
    folder: 'lin-xiaozhou',
    folderWorkspaceId: 'folder-bot-1',
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    permissionMode: 'ask',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: 'sess-home',
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('resumeToastChatName', () => {
  const bot = makeBot()
  const botWorkspace = folderWorkspaceKey(bot.folderWorkspaceId)

  it('shows the employee name alone for their Home Chat instead of "Home"', () => {
    expect(
      resumeToastChatName({
        sessionId: 'sess-home',
        workspaceId: botWorkspace,
        hostId: 'local',
        shownName: 'Home',
        fallback: '帮我写周报',
        bots: [bot]
      })
    ).toBe('林小舟')
  })

  it('shows the employee name alone for their Home Chat even before naming loads', () => {
    expect(
      resumeToastChatName({
        sessionId: 'sess-home',
        workspaceId: botWorkspace,
        hostId: 'local',
        shownName: null,
        fallback: '帮我写周报',
        bots: [bot]
      })
    ).toBe('林小舟')
  })

  it('shows "employee · chat title" for another chat owned by the employee', () => {
    expect(
      resumeToastChatName({
        sessionId: 'sess-side',
        workspaceId: botWorkspace,
        hostId: 'local',
        shownName: '周五发布检查',
        fallback: 'fallback',
        bots: [bot]
      })
    ).toBe('林小舟 · 周五发布检查')

    expect(
      resumeToastChatName({
        sessionId: 'sess-side-unnamed',
        workspaceId: botWorkspace,
        hostId: 'local',
        shownName: null,
        fallback: '整理客户反馈',
        bots: [bot]
      })
    ).toBe('林小舟 · 整理客户反馈')
  })

  it('leaves project chats unchanged and isolates bots by execution host', () => {
    expect(
      resumeToastChatName({
        sessionId: 'sess-proj',
        workspaceId: 'repo-1::wt-1',
        hostId: 'local',
        shownName: 'Fix login redirect',
        fallback: 'Untitled agent',
        bots: [bot]
      })
    ).toBe('Fix login redirect')

    expect(
      resumeToastChatName({
        sessionId: 'sess-home',
        workspaceId: botWorkspace,
        hostId: 'runtime:remote-1',
        shownName: 'Remote task',
        fallback: 'Untitled agent',
        bots: [bot]
      })
    ).toBe('Remote task')
  })
})
