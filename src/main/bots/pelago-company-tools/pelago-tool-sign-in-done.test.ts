import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { pelagoWorkNotice, pelagoWorkNoticeText } from '../../../shared/ztc-bots/pelago-work-notice'
import { TOOL_RESULT_SOURCE } from '../../../shared/ztc-bots/pelago-tool-result-notice-text'
import { botToolRelay } from '../tool-relay/bot-tool-relay'
import { forgetLateSignInAnswersForTests, giveLateSignIns } from '../tool-oauth/bot-tool-late-sign-in'
import { companyToolStates } from './pelago-company-tool-state'
import { tryCompanyTool } from './pelago-company-tool-try'
import { followToolSignIns, signedInMessage } from './pelago-tool-sign-in-done'
import { tellChatAboutTool } from './pelago-tool-chat-notice'
import { idOf, nextRound, openToolReachBench, startHttpToolServer, type ToolReachBench } from './pelago-tool-reach.test-fixture'

let bench: ToolReachBench
beforeEach(() => {
  nextRound()
  forgetLateSignInAnswersForTests()
  bench = openToolReachBench()
})
afterEach(() => {
  botToolRelay.close()
  bench.close()
})

describe('after the owner signed in', () => {
  it('the tool is tried and the chat that asked goes on, once', async () => {
    const notion = await startHttpToolServer('read_page', { wantsSignIn: true })
    try {
      await bench.list([{ name: 'notion', url: notion.url, transport: 'http' }])
      await giveLateSignIns(bench.listFolder)
      const id = idOf('notion')
      const tryTool = () => tryCompanyTool({ id, kind: 'tool_server' }, bench.context)
      expect(await tryTool()).toMatchObject({ ok: false, words: expect.stringContaining('sign in') })
      const [reach] = await companyToolStates().reachOf([{ kind: 'tool_server', id }])
      await tellChatAboutTool(
        { sessionId: 'chat-1', botId: bench.bot.id },
        { name: 'notion', title: 'Notion', serverId: id, reach: reach!, okAt: null },
        async () => true
      )
      const send = vi.fn(async (..._given: unknown[]) => ({ sessionId: 'chat-1', delivered: true, fingerprint: '' }))
      const runtime = {
        bots: { list: () => [bench.bot] },
        store: { getSettings: () => ({ uiLanguage: 'en' }) }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
      } as unknown as OrcaRuntimeService
      const follow = () => followToolSignIns(runtime, { tryTool, send: send as never })

      await follow()
      expect(send).not.toHaveBeenCalled()
      await bench.signIn('notion')
      await followToolSignIns(runtime, { tryTool: async () => ({ ok: false }), send: send as never })
      expect(send).not.toHaveBeenCalled()
      await follow()
      await follow()
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]!.slice(1, 4)).toEqual([bench.bot, 'chat-1', expect.stringContaining('mcp__notion__')])
      expect(await companyToolStates().reachOf([{ kind: 'tool_server', id }])).toMatchObject([{ state: 'works' }])
    } finally {
      await notion.stop()
    }
  })

  it('reads as a message of Pelago, in the words for a person only', () => {
    const text = signedInMessage({ name: 'notion', title: 'Notion' }, 'zh')
    const body = { blocks: [{ type: 'text' as const, text }], memorySource: TOOL_RESULT_SOURCE }
    const notice = pelagoWorkNotice(body)
    expect(notice?.mark).toEqual({ kind: 'result', origin: 'tool' })
    expect(pelagoWorkNoticeText(body.blocks, notice!.mark)).toBe('Notion 已登录，可以用了。')
  })
})
