// Actionable self-reply refusal tests for both native `teammate_reply` and CLI `orchestration.reply`.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../../shared/bot-types'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { replyCollabTeammateMessage } from '../../../../../pelago-direct/pelago-direct-collab-teammate-ops'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { RpcContext } from '../../../core'
import { ORCHESTRATION_REPLY_METHOD } from './reply-method'

function makeBot(id: string, name: string, chatSessionId: string): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('Self-sent message reply refusal guides to the real colleague reply ID or new send', () => {
  const openDbs: OrchestrationDb[] = []
  const cleanupFns: (() => void)[] = []

  afterEach(() => {
    while (cleanupFns.length > 0) {
      cleanupFns.pop()?.()
    }
    while (openDbs.length > 0) {
      openDbs.pop()?.close()
    }
  })

  function createFixture() {
    const db = new OrchestrationDb(':memory:')
    openDbs.push(db)
    const runtime = new OrcaRuntimeService(null)
    vi.spyOn(runtime, 'getTerminalHandleForPaneKey').mockReturnValue(null)
    vi.spyOn(runtime, 'getLiveTerminalPaneKey').mockReturnValue(null)
    vi.spyOn(runtime, 'getTerminalPaneKey').mockReturnValue(null)
    runtime.setOrchestrationDb(db)

    const lead = makeBot('lead', 'OpsLead', 'sess-lead')
    const colleague = makeBot('colleague', 'TestAgy', 'sess-colleague')
    const bystander = makeBot('other', 'FinancePeer', 'sess-other')
    const bots = [lead, colleague, bystander]
    const sessionToBot = new Map<string, Bot>([
      ['sess-lead', lead],
      ['sess-colleague', colleague],
      ['sess-other', bystander]
    ])
    const prevHost = getStructuredAgentSessionHost()
    const toConv = (sid: string) => {
      const b = sessionToBot.get(sid)
      return b
        ? {
            sessionId: sid,
            location: { executionHostId: 'local', workspaceId: `folder:${b.folderWorkspaceId}` },
            ownerObservation: { claimStatus: 'claimed' },
            lifecycle: { status: 'active' }
          }
        : undefined
    }
    setStructuredAgentSessionHost({
      publishBackgroundTasks: () => {},
      observeConversationPublications: () => () => {},
      deps: {
        store: {
          getConversation: toConv,
          getRecord: toConv,
          listConversations: () => [...sessionToBot.keys()].map((sid) => toConv(sid)!),
          getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
        }
      }
    } as never)
    cleanupFns.push(() => setStructuredAgentSessionHost(prevHost))
    Object.defineProperty(runtime, 'bots', {
      value: {
        enabled: () => true,
        list: () => bots,
        ofSession: (sid: string) => sessionToBot.get(sid) ?? null
      },
      configurable: true
    })
    const callCliReply = (
      sessionId: string,
      workspaceId: string,
      params: { id: string; body: string }
    ) =>
      ORCHESTRATION_REPLY_METHOD.handler(
        { ...params, from: `orca_session_id:${sessionId}` },
        {
          runtime,
          orchestrationCaller: {
            address: `orca_session_id:${sessionId}`,
            terminalHandle: null,
            paneKey: null,
            orcaSessionId: sessionId,
            sessionId,
            workspaceId
          }
        } as RpcContext
      )

    const admitted = db.admitBotRequest({
      rootKey: 'root-handoff',
      fromBotId: lead.id,
      toBotId: colleague.id,
      purpose: 'handoff',
      depth: 1,
      record: JSON.stringify({
        fromBotId: lead.id,
        fromBotName: lead.name,
        toBotId: colleague.id,
        toBotName: colleague.name,
        purpose: 'handoff',
        depth: 1,
        askers: [{ kind: 'owner' }],
        request: 'Make table',
        conversation: null
      }),
      message: {
        from: 'orca_session_id:sess-lead',
        to: 'orca_session_id:sess-colleague',
        subject: 'Make price table',
        body: 'Please build prices.xlsx',
        type: 'handoff'
      }
    })
    if (admitted.kind !== 'sent') {
      throw new Error('Expected handoff admission to succeed')
    }
    return { db, runtime, callCliReply, lead, colleague, bystander, sentMsg: admitted.message }
  }

  it('tells caller the exact colleague reply ID and teammate_send / orchestration send when replying to own sent message', async () => {
    const f = createFixture()

    // Before colleague replies: both teammate_reply and CLI orchestration.reply explain it was sent by you.
    await expect(
      replyCollabTeammateMessage(
        f.runtime,
        f.lead,
        { sessionId: 'sess-lead', initialBotId: f.lead.id },
        { messageId: f.sentMsg.id, body: 'Following up' }
      )
    ).rejects.toThrow(/was sent by you.*teammate_send/i)

    let cliBeforeErr = ''
    try {
      await f.callCliReply('sess-lead', 'folder:fw-lead', {
        id: f.sentMsg.id,
        body: 'Following up'
      })
    } catch (err) {
      cliBeforeErr = err instanceof Error ? err.message : String(err)
    }
    expect(cliBeforeErr).toContain('was sent by you')
    expect(cliBeforeErr).toContain('pelago orchestration send --to bot:TestAgy')
    expect(cliBeforeErr).not.toContain('bot:OpsLead')

    // Colleague replies to the handoff -> creates replyMsg addressed to OpsLead.
    const colleagueReply = (await f.callCliReply('sess-colleague', 'folder:fw-colleague', {
      id: f.sentMsg.id,
      body: 'Done: prices.xlsx'
    })) as { message?: { id?: string } }
    const realReplyId = colleagueReply.message?.id ?? ''
    expect(realReplyId).toBeTruthy()

    // Now OpsLead mistakenly calls teammate_reply with its OWN sentMsg.id -> refusal gives realReplyId + teammate_send!
    await expect(
      replyCollabTeammateMessage(
        f.runtime,
        f.lead,
        { sessionId: 'sess-lead', initialBotId: f.lead.id },
        { messageId: f.sentMsg.id, body: 'Thanks, please adjust column B' }
      )
    ).rejects.toThrow(
      new RegExp(`was sent by you.*${realReplyId}.*teammate_send`, 'i')
    )

    // Same for CLI orchestration.reply with own sentMsg.id -> refusal gives realReplyId + pelago orchestration send!
    let cliAfterErr = ''
    try {
      await f.callCliReply('sess-lead', 'folder:fw-lead', {
        id: f.sentMsg.id,
        body: 'Thanks, please adjust column B'
      })
    } catch (err) {
      cliAfterErr = err instanceof Error ? err.message : String(err)
    }
    expect(cliAfterErr).toContain('was sent by you')
    expect(cliAfterErr).toContain(realReplyId)
    expect(cliAfterErr).toContain(`pelago orchestration reply --id ${realReplyId}`)
    expect(cliAfterErr).toContain('pelago orchestration send --to bot:TestAgy')

    // Following the hint and replying with realReplyId succeeds!
    const okReply = await replyCollabTeammateMessage(
      f.runtime,
      f.lead,
      { sessionId: 'sess-lead', initialBotId: f.lead.id },
      { messageId: realReplyId, body: 'Thanks, looks good!' }
    )
    expect(okReply).toMatchObject({ ok: true, inReplyTo: realReplyId })

    // Unrelated bystander bot does NOT get told "was sent by you" or leaked realReplyId.
    await expect(
      replyCollabTeammateMessage(
        f.runtime,
        f.bystander,
        { sessionId: 'sess-other', initialBotId: f.bystander.id },
        { messageId: f.sentMsg.id, body: 'Snooping' }
      )
    ).rejects.toThrow(/not addressed to your session/i)
  })
})
