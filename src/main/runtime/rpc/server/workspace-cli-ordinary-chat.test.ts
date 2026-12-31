// An ordinary code chat must be told apart from an employee's with the real runtime and the real group tables:
// a fake that said "no member" hid that every chat counted as a group member.
import { describe, expect, it, onTestFinished } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BotGroupStore } from '../../../bots/bot-group-store'
import { OrcaRuntimeService } from '../../orca-runtime'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { isRestrictedNonWorkspaceSession } from './workspace-cli-session-guard'

const CHAT = '0d0688cd-f60e-4ea8-8dfd-4c3779004413'
const MEMBER = '7a3a5a52-5c5e-4c0f-9d43-3f8f0a5b1c11'

const GROUP: BotGroup = {
  id: 'room-1',
  name: 'Release',
  hostId: 'local',
  revision: 1,
  folder: '/work/release',
  folderWorkspaceId: 'folder:release',
  createdAt: 0,
  members: [{ botId: 'bot-0', sessionId: MEMBER }],
  replyMode: { kind: 'all' }
}

class TestRuntime extends OrcaRuntimeService {
  countsAsEmployeeChat(sessionId: string): boolean {
    const { isBotSession } = this.botStructuredSessionHostDeps(() => {
      throw new Error('no store in this test')
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only these fields.
    return isBotSession({
      sessionId,
      location: { executionHostId: 'local', wslDistro: null, workspaceId: 'repo-1::/work/shop' }
    } as AgentSessionRecord)
  }
}

function runtimeWithOneGroup(): { runtime: TestRuntime; db: OrchestrationDb } {
  const db = new OrchestrationDb(':memory:')
  onTestFinished(() => db.close())
  new BotGroupStore(db).put(GROUP)
  const runtime = new TestRuntime(null)
  runtime.setOrchestrationDb(db)
  return { runtime, db }
}

describe('an ordinary code chat beside a company with a group', () => {
  it('is no employee chat, so that it gets the rights of a workspace chat', () => {
    const { runtime } = runtimeWithOneGroup()
    expect(runtime.countsAsEmployeeChat(CHAT)).toBe(false)
    expect(isRestrictedNonWorkspaceSession(runtime as never, CHAT)).toBe(false)
  })

  it('stays apart from the chat of a group member', () => {
    const { runtime } = runtimeWithOneGroup()
    expect(runtime.countsAsEmployeeChat(MEMBER)).toBe(true)
    expect(isRestrictedNonWorkspaceSession(runtime as never, MEMBER)).toBe(true)
  })

  it('gets no more than an employee when the groups cannot be read', () => {
    const { runtime, db } = runtimeWithOneGroup()
    db.listBotGroups = () => {
      throw new Error('unreadable')
    }
    // Any later write makes the index read the groups again.
    db.recordBotConversationActsFor('other', { actsFor: [] })
    expect(runtime.countsAsEmployeeChat(CHAT)).toBe(true)
    expect(isRestrictedNonWorkspaceSession(runtime as never, CHAT)).toBe(true)
  })
})
