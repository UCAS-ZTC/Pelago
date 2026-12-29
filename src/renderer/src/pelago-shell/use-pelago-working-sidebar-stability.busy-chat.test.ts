import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { busyChatOf } from './use-pelago-working-sidebar-stability'

const HOME = '00000000-0000-4000-8000-000000000001'
const RUN = '00000000-0000-4000-8000-000000000002'
const LATER = '00000000-0000-4000-8000-000000000003'
const bot = { chatSessionId: HOME, folderWorkspaceId: 'f1' }

function chats(...rows: [sessionId: string, state: string, startedAt: number, folder?: string][]) {
  const agentStatusByPaneKey = new Map(
    rows.map(([sessionId, state, stateStartedAt, folder = 'f1']) => [
      chatPaneKey(sessionId),
      { state, stateStartedAt, worktreeId: folderWorkspaceKey(folder) }
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
  return { agentStatusByPaneKey } as unknown as Parameters<typeof busyChatOf>[0]
}

describe('the chat an employee is busy in', () => {
  it('is the one that started last when the main chat is quiet', () => {
    expect(busyChatOf(chats([HOME, 'done', 9], [RUN, 'working', 1], [LATER, 'working', 2]), bot)).toBe(LATER)
  })

  it('is the main chat as soon as work runs there', () => {
    expect(busyChatOf(chats([LATER, 'working', 5], [HOME, 'working', 1]), bot)).toBe(HOME)
  })

  it('is unknown when nothing runs or only another employee works', () => {
    expect(busyChatOf(chats([RUN, 'done', 1]), bot)).toBeNull()
    expect(busyChatOf(chats([RUN, 'working', 1, 'f2']), bot)).toBeNull()
  })
})
