// The record of a chat is opened the same way on every engine: as a tool, or as the command Codex and Antigravity type.
// Through the real dispatch with all its gates, in an ordinary turn, in a look around and when somebody else wrote.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_HANDLERS } from '../../cli/bots/pelago-employee-tools'
import { ChatScript, openChats } from '../pelago-direct/chat-folding/chat-folding.test-fixture'
import { isOwnCliRead } from '../pelago-direct/pelago-direct-own-cli-read'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
let chats: ReturnType<typeof openChats>

beforeEach(async () => {
  bench = await createEngineBench()
  const { sessionId } = bench.context()
  chats = openChats({
    [sessionId]: new ChatScript().errand('Order forty chairs.', 'order.md', 'Forty chairs for 174.40 are ordered.')
  })
})
afterEach(() => {
  chats.close()
  return bench.dispose()
})

const read = async (path: string, more: object = {}) => {
  const outcome = await dispatchDirectToolCall(
    { callId: 'read', name: 'read_file', argsJson: JSON.stringify({ path }) },
    { ...bench.context(), ...more }
  )
  return outcome.kind === 'result' && outcome.part.kind === 'tool_result' ? outcome.part : null
}

describe('a path into the record', () => {
  it.each([{}, { readOnlyMode: 'look-around' as const }, { actsForOwner: false }])(
    'opens without anybody being asked (%o)',
    async (turn) => {
      for (const path of ['chat:M1', 'chat:find chairs', 'chat:find .env password chairs']) {
        const result = await read(path, turn)
        expect(result?.isError, path).toBeFalsy()
        expect(result?.text, path).toContain('Forty chairs for 174.40')
      }
    }
  )

  it('reaches the tool as it was typed, not as a file of the folder', async () => {
    const calls: { args: Record<string, unknown> }[] = []
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    try {
      await PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc read']!({
        client: {
          call: async (_method: string, params: { args: Record<string, unknown> }) => {
            calls.push(params)
            return { result: { text: 'ok', isError: false } }
          }
        },
        cwd: bench.home,
        positionals: [],
        flags: new Map<string, string | boolean>([['file', 'chat:find forty chairs']])
      } as never)
    } finally {
      write.mockRestore()
    }
    expect(calls[0]?.args.path).toBe('chat:find forty chairs')
  })

  it('is a mere look when typed as a command, and carries nothing else with it', () => {
    const isLook = (command: string, platform: 'win32' | 'linux'): boolean =>
      isOwnCliRead(command, {
        actsForOwner: true,
        readOnlyMode: null,
        platform,
        launchDirectory: bench.home
      })
    for (const platform of ['win32', 'linux'] as const) {
      for (const path of ['"chat:M1"', 'chat:list', '"chat:find forty chairs"']) {
        expect(isLook(`pelago bot doc read --file ${path}`, platform), `${platform} ${path}`).toBe(true)
      }
      for (const path of ['"chat:find $(del x)"', 'chat:M1; del x', '"chat:M1" > x.ps1', '.env']) {
        expect(isLook(`pelago bot doc read --file ${path}`, platform), `${platform} ${path}`).toBe(false)
      }
    }
  })
})
