import { describe, expect, it } from 'vitest'
import { BOT_MEMORY_METHODS } from '../../runtime/rpc/methods/bots-memory'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'
import { applyApprovedDepartmentProposal } from './pelago-department-proposal-apply'

const synth = (...parts: string[]) => parts.join('')

describe('memory secret guard across shared, department, and private memory', () => {
  it('blocks Chinese and English secrets with a plain-language Shared Brain Vault hint', async () => {
    const cnPassword = synth('\u5bc6\u7801\uff1a', 'Abc123', '!@#')
    const cnKey = synth('\u79d8\u94a5=', 'k9m8x7', '_q2p')
    const cnOtp = synth('\u9a8c\u8bc1\u7801\uff1a', '582', '910')
    const enPassword = synth('password=', 'Hunter', '2026!')

    for (const sample of [cnPassword, cnKey, cnOtp, enPassword]) {
      await expect(assertNoSecretsInStagedWrite(sample, '_shared/MEMORY.md', [])).rejects.toThrow(
        /password or key.*Shared Brain.*Passwords and keys/i
      )
    }
  })

  it('allows all safe Chinese descriptions and placeholders without false positives', async () => {
    const safeNotes = [
      '\u767b\u5f55\u9875\u51fa\u73b0\u5bc6\u7801\uff1a\u7531\u4e3b\u4eba\u4eb2\u81ea\u8f93\u5165',
      '\u5bc6\u7801\uff1a\u8bf7\u5230\u4fdd\u9669\u7bb1\u91cc\u53d6',
      '\u5bc6\u7801\u957f\u5ea6\uff1a8 \u4f4d\u4ee5\u4e0a',
      '\u5bc6\u94a5\uff1a\u89c1 1Password',
      '\u4ee4\u724c\uff1a<TOKEN>',
      '\u5bc6\u7801\uff1a******',
      'API \u5bc6\u94a5\uff1a\u5df2\u653e\u8fdb\u5bc6\u94a5\u5e93'
    ]
    for (const note of safeNotes) {
      await expect(assertNoSecretsInStagedWrite(note, '_shared/MEMORY.md', [])).resolves.toBeUndefined()
    }
  })

  it('blocks Chinese secrets in bots.memory.edit and approved department.memory.set proposals', async () => {
    const cnSecret = synth('\u5bc6\u7801\uff1a', 'Sec9988', '!x')
    const editMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.memory.edit')!
    const fakeBot = { id: 'b1', name: 'Ada', folder: 'ada' }
    const fakeRuntime = {
      bots: {
        assertEnabled: () => {},
        list: () => [fakeBot],
        memory: { change: async () => ({ added: [], removed: [] }) }
      },
      pelagoOrg: {
        getDepartment: async () => ({ deptId: 'd1', name: 'Ops' })
      }
    }

    await expect(
      editMethod.handler(
        { botId: 'b1', text: cnSecret } as never,
        { runtime: fakeRuntime, caller: { kind: 'desktop' } } as never
      )
    ).rejects.toThrow(/password or key/i)

    await expect(
      applyApprovedDepartmentProposal(
        fakeRuntime as never,
        'department.memory.set',
        'd1',
        { op: 'append', text: cnSecret }
      )
    ).rejects.toThrow(/password or key/i)
  })
})
