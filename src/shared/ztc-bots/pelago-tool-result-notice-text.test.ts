import { describe, expect, it } from 'vitest'
import { resultMessage } from '../../main/pelago-tools/entrance/tool-entrance-words'
import { pelagoWorkNotice } from './pelago-work-notice'
import { readToolResultNotice, TOOL_RESULT_SOURCE } from './pelago-tool-result-notice-text'

const row = {
  ticketId: 'T-0123456789ab', botId: 'ada', sessionId: 's', tool: 'server_run', label: 'server_run · web',
  phase: 'settled' as const, resultText: 'nginx restarted\n>>>\nstill the result', isError: false, createdAt: 1
}

describe('the message that brings a late tool result', () => {
  it('shows a person what was asked and what came back, not the words for the agent', () => {
    expect(readToolResultNotice(resultMessage(row, false))).toEqual({
      kind: 'result', names: [], text: 'server_run · web\n\nnginx restarted\n>>>\nstill the result'
    })
  })

  it('is Pelago’s own message and never drawn as the person’s', () => {
    const body = { blocks: [{ type: 'text' as const, text: resultMessage({ ...row, isError: true }, false) }], memorySource: TOOL_RESULT_SOURCE }
    expect(pelagoWorkNotice(body)?.mark).toEqual({ kind: 'unfinished', origin: 'tool' })
  })

  it('says after a restart what is known and what is not', () => {
    expect(resultMessage({ ...row, phase: 'sheet', resultText: null }, true)).toContain('Nothing was done')
    const unknown = resultMessage({ ...row, phase: 'working', resultText: null }, true)
    expect(unknown).toContain('not known whether')
    expect(readToolResultNotice(unknown)?.kind).toBe('unfinished')
  })
})
